#!/usr/bin/env node
// issue-body-lint — lint DETERMINISTA del body de un issue, antes de la sesión
// del Critic (AP-159, central#431, ruling mensual 2026-12-01 posición 38).
//
// EL HUECO. En los sueltos de asesoramiento el Critic pesaba del 49 al 68 % del
// coste ponderado (aud. #3560…#3581) y, en 5 de 6, su ronda 1 bloqueaba por
// defectos de FORMA que un script detecta (invariante sin cláusula, líneas
// `pre-épica:` que faltan, literal de ADR que no pasa `adr-lint`); la ronda 2 se
// gastaba en volver a verificarlos. El único que se le escapó (#3581, un literal
// de ADR-261·R·5 que no casaba con la regla 2 de `adr-lint`) costó 28 min de
// `human-needed`.
//
// REGLAS.
//  Rojos:
//   R1 — en `## Invariantes funcionales` (o «… de la épica»), toda línea `I<N>`
//        (con o sin viñeta) lleva `⇐` seguido de texto.
//   R2 — en ese bloque, si hay líneas `I<N>`, hay al menos tantas líneas
//        ancladas `pre-épica: rojo|verde` (mismo literal que el guard de
//        horneado) como líneas `I<N>`.
//   R3 — un bloque ```markdown cuya línea anterior nombra «al final de» +
//        `ADR-NNN.md`, con ese fichero ya en el registro, no AÑADE errores de
//        `adr-lint` (pasada de referencia, bloque añadido al final del fichero,
//        segunda pasada, fichero restaurado; rojo = líneas de error nuevas).
//        Solo con `adr-lint.config.json` de `layout: "dir"`. Fuera de R3: un
//        bloque que abre con una cabecera de ADR y uno destinado a un fichero
//        que no existe.
//  Avisos (no bloquean):
//   A1 — ítem de `## DoD` con una comparación numérica (≤ ≥ < > o % con cifra)
//        sin `verificador:` en el mismo ítem.
//   A2 — en el bloque de invariantes, un `grep` anclado a `:<número de línea>`.
//  Sin bloque de invariantes, o con `invariantes-na`, R1 y R2 no aplican (la
//  ausencia la juzga el Critic, fila A).
//
// QUIÉN LO USA. El step «Lint del body» de `critic.yml` (CLI `--json`) y el
// Architect, en su checklist de pre-publicación (`architect.md` § 7).
//
// Uso: node scripts/issue-body-lint.mjs (--body-file <ruta> | --issue <N>) [--json]
//   verde: exit 0; rojos: exit 1; error: exit 2. Con `--json`, la salida es
//   `{ "rojos": [...], "avisos": [...] }` en stdout también con rojos.
// Banco: scripts/check-issue-body-lint.mjs.
import { readFileSync, writeFileSync, readdirSync } from 'fs';
import { spawnSync, execFileSync } from 'child_process';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const INV_HEAD = /^(#{1,6})\s+Invariantes funcionales(?:\s+de la [ée]pica)?\b/i;
const DOD_HEAD = /^(#{1,6})\s+.*\bDoD\b/;
const HEAD = /^(#{1,6})\s/;
const INV_LINE = /^[ \t]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?(?:\*\*|__)?I(\d+)\b/;
const PRE_EPICA = /^[ \t]*pre-[eé]pica:\s*(rojo|verde)\b/i;
const NA = /<!--\s*invariantes-na\b[^>]*-->/;
const ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+/;
const NUMERICA = /(?:[≤≥]|<=?|>=?)\s*[-−]?\d|\d\s*%/;
const ANCLA_LINEA = /[\w./-]+\.\w+:\d+\b|(?:^|[\s`'"(])(?::\d+)\b/;
const FIN_DE_ADR = /al final de/i;
const FICHERO_ADR = /ADR-0*(\d+)\.md\b/;

const cita = (l) => { const t = l.trim(); return t.length > 160 ? `${t.slice(0, 160)}…` : t; };

// Líneas con su estado de cercado: `fence` = la línea está dentro de un bloque
// cercado o es su apertura/cierre. Los cierres exigen el mismo carácter y una
// longitud ≥ la de la apertura (un ```` envuelve ``` dentro).
function lineas(body) {
  const ls = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let abierto = null;
  for (let i = 0; i < ls.length; i++) {
    const t = ls[i];
    const m = t.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
    if (!abierto && m) { abierto = { marca: m[1], info: m[2].trim(), desde: i }; out.push({ t, i, fence: true, apertura: abierto }); continue; }
    if (abierto && m && m[1][0] === abierto.marca[0] && m[1].length >= abierto.marca.length && !m[2].trim()) {
      out.push({ t, i, fence: true, cierre: abierto }); abierto = null; continue;
    }
    out.push({ t, i, fence: !!abierto });
  }
  return out;
}

// Tramo de una sección (cabecera fuera de cercado) hasta la siguiente cabecera
// de nivel ≤ el suyo.
function secciones(L, re) {
  const out = [];
  for (let k = 0; k < L.length; k++) {
    if (L[k].fence) continue;
    const m = L[k].t.match(re);
    if (!m) continue;
    const nivel = m[1].length;
    let fin = L.length;
    for (let j = k + 1; j < L.length; j++) {
      const h = !L[j].fence && L[j].t.match(HEAD);
      if (h && h[1].length <= nivel) { fin = j; break; }
    }
    out.push(L.slice(k + 1, fin));
  }
  return out;
}

// Fuera de código (cercado o entre backticks): una mención citada no cuenta.
const despojar = (raw) => String(raw || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');

// `adrLint` (opcional): { esCabecera(linea) → bool, probar(n, bloque) → null | string[] }.
// `probar` devuelve null si `ADR-n.md` no existe en el registro (R3 no aplica) y
// la lista de errores NUEVOS de `adr-lint` si existe. Sin `adrLint`, R3 no aplica.
export function lint(body, { adrLint = null } = {}) {
  const rojos = [], avisos = [];
  const L = lineas(body);
  const na = NA.test(despojar(body));

  for (const bloque of secciones(L, INV_HEAD)) {
    const invs = bloque.filter((x) => !x.fence && INV_LINE.test(x.t));
    if (!na) {
      for (const x of invs) if (!/⇐\s*\S/.test(x.t)) rojos.push(`[R1] línea ${x.i + 1}: invariante sin «⇐ <cláusula>»: «${cita(x.t)}»`);
      const pre = bloque.filter((x) => !x.fence && PRE_EPICA.test(x.t)).length;
      if (invs.length && pre < invs.length) rojos.push(`[R2] ${invs.length} invariante(s) \`I<N>\` y ${pre} línea(s) anclada(s) \`pre-épica: rojo|verde\` en el bloque de invariantes (falta(n) ${invs.length - pre})`);
    }
    for (const x of bloque) if (/\bgrep\b/.test(x.t) && ANCLA_LINEA.test(x.t)) avisos.push(`[A2] línea ${x.i + 1}: \`grep\` anclado a un número de línea (se mueve con cualquier edición): «${cita(x.t)}»`);
  }

  for (const sec of secciones(L, DOD_HEAD)) {
    let item = null;
    const cerrar = () => {
      if (!item) return;
      const txt = item.ls.map((x) => x.t).join('\n');
      if (NUMERICA.test(txt) && !/verificador:/i.test(txt)) avisos.push(`[A1] línea ${item.ls[0].i + 1}: ítem de DoD con umbral numérico sin \`verificador:\`: «${cita(item.ls[0].t)}»`);
      item = null;
    };
    for (const x of sec) {
      if (x.fence) { if (item) item.ls.push(x); continue; }
      const m = x.t.match(ITEM);
      // Una sub-viñeta (más sangría que su ítem) es parte del mismo ítem.
      if (m && item && m[1].length > item.sangria) { item.ls.push(x); continue; }
      if (m) { cerrar(); item = { sangria: m[1].length, ls: [x] }; continue; }
      if (item && (/^[ \t]+\S/.test(x.t) || !x.t.trim())) { item.ls.push(x); continue; }
      cerrar();
    }
    cerrar();
  }

  if (adrLint) {
    for (let k = 0; k < L.length; k++) {
      const ap = L[k].apertura;
      if (!ap || !/^markdown\b/i.test(ap.info)) continue;
      let p = k - 1;
      while (p >= 0 && !L[p].t.trim()) p--;
      const previa = p >= 0 ? L[p].t : '';
      const f = previa.match(FICHERO_ADR);
      if (!f || !FIN_DE_ADR.test(previa)) continue;
      let fin = k + 1;
      while (fin < L.length && L[fin].cierre !== ap) fin++;
      const contenido = L.slice(k + 1, fin).map((x) => x.t);
      const primera = contenido.find((t) => t.trim()) || '';
      if (adrLint.esCabecera(primera)) continue;
      const n = Number(f[1]);
      const nuevos = adrLint.probar(n, contenido.join('\n'));
      if (nuevos === null) continue;
      for (const e of nuevos) rojos.push(`[R3] línea ${k + 1}: el bloque destinado al final de ADR-${n} añade un error de \`adr-lint\`: ${e}`);
    }
  }
  return { rojos, avisos };
}

// Errores de una pasada de `adr-lint`: las líneas ` - …` de stderr. Exit 2 ⇒ lanza.
function pasada(script, cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GITHUB_')));
  const r = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', env, maxBuffer: 1 << 26 });
  if (r.status !== 0 && r.status !== 1) throw new Error(`adr-lint salió con ${r.status}: ${String(r.stderr || r.error || '').trim().slice(0, 300)}`);
  return String(r.stderr || '').split('\n').filter((l) => l.startsWith(' - ')).map((l) => l.slice(3).trim());
}

// `adrLint` real sobre el checkout `cwd` (desechable: el fichero se restaura
// igual). null si no hay `adr-lint.config.json` con `layout: "dir"`.
export function crearAdrLint({ cwd = process.cwd(), script = join(dirname(fileURLToPath(import.meta.url)), 'adr-lint.mjs') } = {}) {
  let cfg;
  try { cfg = JSON.parse(readFileSync(join(cwd, 'adr-lint.config.json'), 'utf8')); } catch { return null; }
  if (!cfg || cfg.layout !== 'dir') return null;
  const dir = join(cwd, cfg.dir ?? 'docs/decisions/adr');
  const cabeceras = (cfg.adrHeader ?? ['^## ADR-(?<adr>\\d+)\\b']).map((s) => new RegExp(s));
  let referencia = null;
  return {
    esCabecera: (linea) => cabeceras.some((re) => re.test(linea)),
    probar(n, bloque) {
      let nombre;
      try { nombre = readdirSync(dir).find((f) => /^ADR-\d+\.md$/.test(f) && Number(f.match(/\d+/)[0]) === n); } catch { return null; }
      if (!nombre) return null;
      const ruta = join(dir, nombre);
      if (referencia === null) referencia = new Set(pasada(script, cwd));
      const original = readFileSync(ruta);
      const txt = original.toString('utf8');
      try {
        writeFileSync(ruta, `${txt}${txt.endsWith('\n') ? '' : '\n'}\n${bloque.replace(/\n*$/, '')}\n`);
        return [...new Set(pasada(script, cwd))].filter((e) => !referencia.has(e));
      } finally { writeFileSync(ruta, original); }
    },
  };
}

// Lint sobre el repo `cwd` (R3 con su registro, si aplica).
export function lintRepo(body, { cwd = process.cwd(), script } = {}) {
  return lint(body, { adrLint: crearAdrLint({ cwd, ...(script ? { script } : {}) }) });
}

export function formatear({ rojos, avisos }) {
  const out = [];
  if (rojos.length) out.push('Rojos:', ...rojos.map((r) => `- ${r}`));
  if (avisos.length) out.push(...(out.length ? [''] : []), 'Avisos (no bloquean):', ...avisos.map((a) => `- ${a}`));
  return out.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const json = argv.includes('--json');
  try {
    let body;
    if (val('--body-file')) body = readFileSync(val('--body-file'), 'utf8');
    else if (val('--issue')) body = execFileSync('gh', ['issue', 'view', String(val('--issue')), '--json', 'body', '--jq', '.body'], { encoding: 'utf8' });
    else throw new Error('uso: issue-body-lint.mjs (--body-file <ruta> | --issue <N>) [--json]');
    const r = lintRepo(body);
    if (json) process.stdout.write(`${JSON.stringify(r)}\n`);
    else if (r.rojos.length || r.avisos.length) console.log(`ISSUE-BODY-LINT ${r.rojos.length ? 'ROJO' : 'verde con avisos'}:\n${formatear(r)}`);
    else console.log('ISSUE-BODY-LINT verde.');
    process.exit(r.rojos.length ? 1 : 0);
  } catch (e) {
    console.error(`ISSUE-BODY-LINT ERROR: ${e.message}`);
    process.exit(2);
  }
}
