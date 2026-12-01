#!/usr/bin/env node
// check-issue-body-lint — banco del lint determinista del body (AP-159,
// central#431, ruling mensual 2026-12-01 posición 38).
//
// Casos del ruling sobre `vendored/scripts/issue-body-lint.mjs`:
//  (a) `I1` sin `⇐` ⇒ R1; (b) tres `I<N>` y dos `pre-épica:` ⇒ R2;
//  (c) bloque «al final de `ADR-NNN.md`» con una línea `**Estado:**` que
//      `adr-lint` rechaza (regla 2: cita atribuida fuera del corpus) ⇒ R3 con el
//      error citado; el mismo bloque válido ⇒ verde;
//  (d) repo sin `adr-lint.config.json` ⇒ R3 no aplica;
//  (e) DoD «≤ 5 %» sin `verificador:` ⇒ aviso; (f) grep con `:123` ⇒ aviso;
//  (g) `invariantes-na` ⇒ verde; (h) body bien formado ⇒ verde sin avisos;
//  (i) registro ya en rojo por otra causa y bloque válido ⇒ R3 verde;
//  (j) bloque con cabecera de ADR, o destinado a un fichero inexistente ⇒ R3 no
//      aplica; tras R3 el fichero del ADR queda como estaba.
// Costura del step «Lint del body» de `critic.yml` (ejecutado con el cargador
// compartido, el script real como subproceso y una API de GitHub en memoria):
// rojo ⇒ `critica:hallazgos`, un comentario con `critica-lint`, 0 marcadores de
// ronda y la condición combinada de los steps de sesión en falso; segundo rojo
// seguido ⇒ sesión, 0 labels y el prompt con los rojos y `lint: rojos-sin-corregir`;
// marcador en mitad de una frase ⇒ no cuenta; verde ⇒ `lint: verde`; avisos sin
// rojos ⇒ sesión, 0 labels y el prompt con los avisos; `mensual:aprobada` ⇒ el
// lint no corre; error del script ⇒ `lint: no-ejecutado` y la sesión corre.
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const L = await import(resolve('vendored/scripts/issue-body-lint.mjs'));
const C = require(resolve('vendored/scripts/critica.cjs'));
const ADR_LINT = resolve('vendored/scripts/adr-lint.mjs');

let fallos = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };
const reglas = (xs, r) => xs.filter((x) => x.startsWith(`[${r}]`));

// ── Fixtures de body ──────────────────────────────────────────────────────────
const BIEN = [
  '## Alcance', 'Entrega X.', '',
  '## Invariantes funcionales',
  '- I1 ⇐ D3: `node scripts/x.mjs` sale 0 con la entrada A',
  'pre-épica: rojo — hoy sale 1 con la entrada A',
  '- I2 ⇐ Alcance: el campo B aparece en la salida',
  'pre-épica: verde — ya aparece', '',
  '## DoD', '- banco verde', '- latencia ≤ 5 s — verificador: CI', '',
].join('\n');

// ── Registro en layout dir (temporal) ─────────────────────────────────────────
const ADRD = 'docs/decisions/adr';
const CITA = 'esta frase atribuida existe en el registro porque la escribe la propia ADR-1 aquí';
const adr = (n, t, extra = '') => `## ADR-${n} — ${t}\n\nTexto. ${extra}\n\n**Alternativas descartadas.** Ninguna.\n\n**Coste de revertir.** Bajo.\n`;
function registro({ conConfig = true, indice = [1, 2] } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'issue-body-lint-'));
  mkdirSync(join(d, ADRD), { recursive: true });
  writeFileSync(join(d, ADRD, 'ADR-001.md'), adr(1, 'Uno', CITA));
  writeFileSync(join(d, ADRD, 'ADR-002.md'), adr(2, 'Dos'));
  writeFileSync(join(d, 'decisions.md'), indice.map((n) => `- [ADR-${n}](${ADRD}/ADR-00${n}.md) — ADR ${n}`).join('\n') + '\n');
  if (conConfig) writeFileSync(join(d, 'adr-lint.config.json'), JSON.stringify({ layout: 'dir', dir: ADRD, index: 'decisions.md', strictFrom: 1, extraSources: [] }));
  return d;
}
const bloqueAdr = (destino, lineas) => ['## Alcance', `Añadir al final de \`${destino}\`:`, '', '```markdown', ...lineas, '```', ''].join('\n');
const RECT = '### ADR-002·R·1 (2026-12-01) — precisa el texto';
const MALO = bloqueAdr(`${ADRD}/ADR-002.md`, [RECT, '', 'Según ADR-1:', '**Estado:** vigente. «esta cita atribuida a ADR-1 no existe en ningún lugar del registro de decisiones»']);
const BUENO = bloqueAdr(`${ADRD}/ADR-002.md`, [RECT, '', 'Según ADR-1:', `**Estado:** vigente. «${CITA}»`]);
const conRepo = (opts, fn) => { const d = registro(opts); try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };
const lintEn = (d, body) => L.lint(body, { adrLint: L.crearAdrLint({ cwd: d, script: ADR_LINT }) });

console.log('issue-body-lint · reglas');
{
  const r = L.lint(BIEN.replace('- I1 ⇐ D3:', '- I1:'));
  check(reglas(r.rojos, 'R1').length === 1 && /I1:/.test(r.rojos[0]), '(a) `I1` sin `⇐` ⇒ R1');
  const sinTexto = L.lint(BIEN.replace('- I1 ⇐ D3: `node scripts/x.mjs` sale 0 con la entrada A', '- I1 ⇐   '));
  check(reglas(sinTexto.rojos, 'R1').length === 1, '(a) `⇐` sin texto detrás ⇒ R1');
  const conNegrita = L.lint(BIEN.replace('- I1 ⇐ D3:', '**I1**:'));
  check(reglas(conNegrita.rojos, 'R1').length === 1, '(a) `**I1**` sin viñeta y sin `⇐` ⇒ R1');
}
{
  const body = BIEN.replace('pre-épica: verde — ya aparece', 'pre-épica: verde — ya aparece\n- I3 ⇐ D4: otro');
  const r = L.lint(body);
  check(reglas(r.rojos, 'R2').length === 1 && /3 invariante/.test(r.rojos[0]) && /2 línea/.test(r.rojos[0]), '(b) tres `I<N>` y dos `pre-épica:` ⇒ R2');
  const enViñeta = L.lint(BIEN.replace('pre-épica: rojo', '- pre-épica: rojo'));
  check(reglas(enViñeta.rojos, 'R2').length === 1, '(b) `pre-épica:` tras viñeta no cuenta (mismo literal anclado que el guard de horneado)');
}
conRepo({}, (d) => {
  const antes = readFileSync(join(d, ADRD, 'ADR-002.md'));
  const r = lintEn(d, MALO);
  check(reglas(r.rojos, 'R3').length === 1 && /cita atribuida NO existe/.test(r.rojos[0]) && /ADR-2/.test(r.rojos[0]), '(c) bloque con `**Estado:**` y cita atribuida fuera del corpus ⇒ R3 con el error de adr-lint citado');
  check(readFileSync(join(d, ADRD, 'ADR-002.md')).equals(antes), '(j) tras R3 (rojo) el fichero del ADR queda como estaba');
  const v = lintEn(d, BUENO);
  check(v.rojos.length === 0 && v.avisos.length === 0, '(c) el mismo bloque válido ⇒ verde');
  check(readFileSync(join(d, ADRD, 'ADR-002.md')).equals(antes), '(j) tras R3 (verde) el fichero del ADR queda como estaba');
  const cab = bloqueAdr(`${ADRD}/ADR-002.md`, ['## ADR-2 — Dos (otra)', '', 'Según ADR-1:', '«esta cita atribuida a ADR-1 no existe en ningún lugar del registro de decisiones»']);
  check(lintEn(d, cab).rojos.length === 0, '(j) bloque que abre con cabecera de ADR ⇒ R3 no aplica');
  check(lintEn(d, MALO.replace('ADR-002.md', 'ADR-009.md')).rojos.length === 0, '(j) bloque destinado a un fichero inexistente ⇒ R3 no aplica');
  check(lintEn(d, MALO.replace('Añadir al final de', 'Véase')).rojos.length === 0, '(c) sin «al final de» en la línea anterior ⇒ R3 no aplica');
});
conRepo({ conConfig: false }, (d) => {
  check(L.crearAdrLint({ cwd: d, script: ADR_LINT }) === null && lintEn(d, MALO).rojos.length === 0, '(d) repo sin `adr-lint.config.json` ⇒ R3 no aplica');
});
conRepo({ indice: [1] }, (d) => {
  const base = lintEn(d, BUENO);
  check(base.rojos.length === 0, '(i) registro ya en rojo (ADR-2 sin índice) y bloque válido ⇒ R3 verde');
  const r = lintEn(d, MALO);
  check(reglas(r.rojos, 'R3').length === 1 && !r.rojos.some((x) => /sin entrada en el índice/.test(x)), '(i) con el registro en rojo, R3 cita solo los errores nuevos del bloque');
});
{
  const r = L.lint(BIEN.replace('- banco verde', '- cobertura ≤ 5 %'));
  check(r.rojos.length === 0 && reglas(r.avisos, 'A1').length === 1, '(e) DoD «≤ 5 %» sin `verificador:` ⇒ aviso, no rojo');
  const cont = L.lint(BIEN.replace('- banco verde', '- cobertura ≤ 5 %\n  verificador: Auditor'));
  check(reglas(cont.avisos, 'A1').length === 0, '(e) `verificador:` en la continuación del mismo ítem ⇒ sin aviso');
  const sub = L.lint(BIEN.replace('- banco verde', '- cobertura ≤ 5 %\n  - verificador: Auditor'));
  check(reglas(sub.avisos, 'A1').length === 0, '(e) `verificador:` en una sub-viñeta del mismo ítem ⇒ sin aviso');
}
{
  const r = L.lint(BIEN.replace('pre-épica: verde — ya aparece', 'pre-épica: verde — `grep -n campo src/a.ts:123` lo muestra'));
  check(r.rojos.length === 0 && reglas(r.avisos, 'A2').length === 1, '(f) grep con `:123` ⇒ aviso');
}
{
  const na = '## Alcance\nDoc.\n\n## Invariantes funcionales\n<!-- invariantes-na --> doc-only\n- I1: sin cláusula\n';
  check(L.lint(na).rojos.length === 0, '(g) body con `invariantes-na` ⇒ verde');
  check(L.lint('## Alcance\nSin bloque.\n').rojos.length === 0, '(g) body sin bloque de invariantes ⇒ R1/R2 no aplican (lo juzga el Critic, fila A)');
  const citado = L.lint(na.replace('<!-- invariantes-na -->', '`<!-- invariantes-na -->`'));
  check(reglas(citado.rojos, 'R1').length === 1, '(g) `invariantes-na` citado entre backticks no cuenta');
}
{
  const r = L.lint(BIEN);
  check(r.rojos.length === 0 && r.avisos.length === 0, '(h) body bien formado ⇒ verde, sin avisos');
  const cercado = L.lint(`${BIEN}\n\`\`\`\n## Invariantes funcionales\n- I9: dentro de un bloque de código\n\`\`\`\n`);
  check(cercado.rojos.length === 0, '(h) cabecera e invariantes dentro de un bloque cercado no cuentan');
}

// ── Costura del step ──────────────────────────────────────────────────────────
console.log('issue-body-lint · costura del step de critic.yml');
const wf = yaml.load(readFileSync('.github/workflows/critic.yml', 'utf8'));
const steps = Object.values(wf.jobs)[0].steps;
const idx = (pred) => steps.findIndex(pred);
const iLint = idx((s) => s.id === 'lint'), iRonda = idx((s) => s.id === 'ronda'), iBin = idx((s) => /Asegurar ~\/\.local\/bin/.test(s.name || ''));
check(iLint > iRonda && iLint < iBin, 'el step de lint va tras «Ronda y gate» y antes de instalar nada');
const SL = steps[iLint] || {};
check(SL['continue-on-error'] === true, 'el step de lint lleva `continue-on-error` (un fallo no tumba el job: fail-open)');
const SESION = ['Asegurar ~/.local/bin (instalador nativo de Claude Code)', 'Bun desde npm (AP-147)', 'Run critic', 'Verificación de presencia del resultado'];
const sesion = SESION.map((n) => steps.find((s) => s.name === n));
check(sesion.every((s) => s && /steps\.lint\.outputs\.bloquea != 'true'/.test(s.if) && /steps\.ronda\.outputs\.run == 'true'/.test(s.if)), 'los cuatro steps de sesión combinan `run` con `steps.lint.outputs.bloquea`');
const prompt = (steps.find((s) => s.name === 'Run critic') || { with: {} }).with.prompt || '';
const EXPR_ESTADO = "${{ steps.lint.outputs.estado || 'no-ejecutado' }}", EXPR_CTX = '${{ steps.lint.outputs.contexto }}';
check(prompt.includes(`lint: ${EXPR_ESTADO}`) && prompt.includes(EXPR_CTX), 'el prompt del Critic recibe el estado del lint y su contexto');

// Evaluador mínimo de las condiciones `if:` que usa este job.
function evalIf(expr, { outputs, labels = [] }) {
  return String(expr).split('&&').map((t) => t.trim()).every((t) => {
    if (t === 'always()') return true;
    let m = t.match(/^steps\.(\w+)\.outputs\.(\w+) (==|!=) '([^']*)'$/);
    if (m) { const v = ((outputs[m[1]] || {})[m[2]]) ?? ''; return m[3] === '==' ? v === m[4] : v !== m[4]; }
    m = t.match(/^!contains\(github\.event\.issue\.labels\.\*\.name, '([^']+)'\)$/);
    if (m) return !labels.includes(m[1]);
    throw new Error(`evalIf: término no soportado «${t}»`);
  });
}
const render = (lint) => prompt.replace(EXPR_ESTADO, lint.estado || 'no-ejecutado').replace(EXPR_CTX, lint.contexto || '');

const run = cargarStep(SL.with && SL.with.script, 'critic-lint');
const tmp = mkdtempSync(join(tmpdir(), 'lint-step-'));
let nextId = 1;
const com = (body, assoc = 'OWNER') => ({ id: nextId++, body, author_association: assoc });
async function step({ body, labels = ['critica:pendiente'], comentarios = [], ws = process.cwd() }) {
  const w = { labels: [...labels], comentarios: [...comentarios], creados: [], añadidas: [], quitadas: [], out: {}, warnings: [] };
  const github = {
    paginate: async (fn, p) => (await fn(p)).data,
    rest: { issues: {
      get: async () => ({ data: { body, labels: w.labels.map((name) => ({ name })) } }),
      listComments: async () => ({ data: w.comentarios }),
      createComment: async (p) => { const c = com(p.body); w.comentarios.push(c); w.creados.push(p.body); return { data: c }; },
      addLabels: async (p) => { w.añadidas.push(...p.labels); w.labels.push(...p.labels); return { data: [] }; },
      removeLabel: async (p) => { if (!w.labels.includes(p.name)) throw new Error('404'); w.labels = w.labels.filter((l) => l !== p.name); w.quitadas.push(p.name); return { data: [] }; },
    } },
  };
  const core = { setOutput: (k, v) => { w.out[k] = String(v); }, warning: (m) => w.warnings.push(m), notice: () => {}, info: () => {} };
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 431, labels: labels.map((name) => ({ name })) } } };
  const outputs = { ronda: { run: 'true', ronda: '1' }, lint: {} };
  if (evalIf(SL.if, { outputs, labels })) {
    await run({ github, context, core }, { env: { GITHUB_WORKSPACE: ws, RUNNER_TEMP: tmp, RUN_URL: 'https://x/run' } });
    outputs.lint = w.out;
  } else w.saltado = true;
  w.sesion = sesion.map((s) => evalIf(s.if, { outputs, labels }));
  w.prompt = render(outputs.lint);
  return w;
}
const ROJO = BIEN.replace('- I1 ⇐ D3:', '- I1:');
const marcasRonda = (w) => w.creados.filter((b) => /critica:\s*ronda=/.test(b)).length;
try {
  let w = await step({ body: ROJO });
  check(w.añadidas.join() === 'critica:hallazgos' && w.quitadas.join() === 'critica:pendiente', 'rojo ⇒ `critica:hallazgos` (y fuera `critica:pendiente`)');
  check(w.creados.length === 1 && C.LINT_RE.test(w.creados[0]) && w.creados[0].startsWith('**Crítica · lint del body (sin sesión)**') && /\[R1\]/.test(w.creados[0]), 'rojo ⇒ un comentario con `critica-lint` y los rojos');
  check(marcasRonda(w) === 0, 'rojo ⇒ 0 marcadores de ronda (no consume ronda, AP-119)');
  check(w.sesion.every((x) => x === false), 'rojo ⇒ condición combinada falsa en los cuatro steps de sesión (sin sesión ni post-step)');

  const previo = w.comentarios;
  w = await step({ body: ROJO, comentarios: previo });
  check(w.añadidas.length === 0 && w.quitadas.length === 0 && w.creados.length === 0, 'segundo rojo seguido ⇒ 0 labels cambiadas y sin comentario');
  check(w.sesion.every(Boolean) && w.prompt.includes('lint: rojos-sin-corregir') && w.prompt.includes('[R1]'), 'segundo rojo seguido ⇒ sesión y el prompt con los rojos y `lint: rojos-sin-corregir`');

  w = await step({ body: ROJO, comentarios: [...previo, com('**Crítica · ronda 1/3 · BLOQUEANTE**\n<!-- critica: ronda=1 veredicto=bloqueante -->')] });
  check(w.añadidas.join() === 'critica:hallazgos' && w.sesion.every((x) => x === false), 'rojo tras una crítica de sesión ⇒ vuelve a bloquear (el último comentario de crítica no es del lint)');

  w = await step({ body: ROJO, comentarios: [com('Nota: el marcador <!-- critica-lint: rojo --> se cita aquí en mitad de una frase.')] });
  check(w.añadidas.join() === 'critica:hallazgos', 'marcador del lint en mitad de una frase ⇒ no cuenta como rojo previo');
  w = await step({ body: ROJO, comentarios: [com(C.textoLint({ rojos: ['x'] }), 'NONE')] });
  check(w.añadidas.join() === 'critica:hallazgos', 'marcador del lint de un autor sin confianza ⇒ no cuenta');

  w = await step({ body: BIEN });
  check(w.sesion.every(Boolean) && w.añadidas.length === 0 && w.creados.length === 0 && w.prompt.includes('lint: verde'), 'lint verde ⇒ sesión, 0 labels y el prompt con `lint: verde`');

  w = await step({ body: BIEN.replace('- banco verde', '- cobertura ≤ 5 %') });
  check(w.sesion.every(Boolean) && w.añadidas.length === 0 && w.quitadas.length === 0 && w.prompt.includes('lint: verde') && /\[A1\]/.test(w.prompt), 'avisos sin rojos ⇒ sesión, 0 labels y el prompt con los avisos');

  w = await step({ body: ROJO, labels: ['critica:pendiente', 'mensual:aprobada'] });
  check(w.saltado === true && w.creados.length === 0 && w.sesion.every(Boolean) && w.prompt.includes('lint: no-ejecutado'), '`mensual:aprobada` ⇒ el lint no corre (sesión con `lint: no-ejecutado`)');

  w = await step({ body: ROJO, ws: tmp });
  check(w.out.bloquea === 'false' && w.sesion.every(Boolean) && w.prompt.includes('lint: no-ejecutado') && w.warnings.length === 1 && w.añadidas.length === 0, 'error del script ⇒ `core.warning`, `lint: no-ejecutado` y la sesión corre');

  check(sesion.every((s) => evalIf(s.if, { outputs: { ronda: { run: 'true' }, lint: {} } })), 'step de lint caído sin salidas (continue-on-error) ⇒ la sesión corre');
} finally { rmSync(tmp, { recursive: true, force: true }); }

// ── Costuras de copia ─────────────────────────────────────────────────────────
for (const f of ['issue-body-lint.mjs', 'critica.cjs']) {
  check(readFileSync(`scripts/${f}`, 'utf8') === readFileSync(`vendored/scripts/${f}`, 'utf8'), `costura: scripts/${f} idéntico a vendored/scripts/${f}`);
}

if (fallos) { console.error(`CHECK-ISSUE-BODY-LINT ROJO: ${fallos} caso(s).`); process.exit(1); }
console.log('check-issue-body-lint verde.');
