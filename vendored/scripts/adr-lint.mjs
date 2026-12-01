#!/usr/bin/env node
// adr-lint — hook mecánico contra la clase de fallo «alucinación del
// Architect cae en un ADR» (decisión del propietario 2026-07-10; origen:
// drift-λ, cita «cero re-simulación» fabricada y propagada a 3 issues y
// 4 PRs). Verifica lo verificable; lo semántico queda para el bloque de
// decisión verbatim del propietario y la revisión humana.
// Reglas 1b/1c (índice↔volúmenes, sin duplicados): origen finplan 0e762ba
// (2026-09-07) — un commit repuso el volumen vivo desde un blob anterior,
// borró ADR-243 y la regla 1 (solo volumen→índice) dio verde. Portadas de
// finplan#2009 al fuente vendorizado (AP-084); banco: scripts/check-adr-lint.mjs.
// Modos y layouts nuevos (central#325, AP-106; origen central#322: truncado de
// 137 ADRs en asesoramiento-financiero@32be10a0 por un PUT sobre un volumen de MB):
//  · `--ids-vs <ref>`: multiconjunto de identificadores de ADR y rectificación
//    de TODO el registro en <ref> frente al árbol; rojo si falta alguno. Mover
//    entre volúmenes/ficheros o añadir no es pérdida. <ref> ilegible ⇒ exit 2.
//  · `layout: "dir"` en la config: un `ADR-NNN.md` por ADR con sus
//    rectificaciones dentro; mismas reglas + cabecera normalizada + cada
//    rectificación en el fichero de su ADR.
// Duplicados heredados y append-only (central#331, AP-109; origen: ensayo del
// corte de finplan, ADR-39/50/51/85/144 repetidas desde hace volúmenes):
//  · `duplicadosHeredados: number[]` en la config: la regla 1 (y 1c) no informa
//    esos números; cualquier otro duplicado sigue en rojo. En `dir`, un fichero
//    de número duplicado con rectificaciones sin override que las fije es rojo
//    (`"ADR-NNN·R·k": "ADR-NNN"` en los overrides): nunca se elige en silencio.
//  · `--append-only-vs <ref>` (solo `layout: "dir"`): cada `ADR-NNN.md` que
//    existía en <ref> conserva su contenido como PREFIJO byte a byte; solo se
//    añade al final. Override por commit en <ref>..HEAD con
//    `adr-append-override: ADR-NNN — <motivo>` (exime solo esa ADR).
//    Las líneas `**Estado:**` del tramo se comparan enmascaradas (central#334,
//    AP-110): cambiar su texto es libre; añadirlas, quitarlas o moverlas, no.
// Volumen recreado (central#336, AP-111): en `layout: "dir"` es rojo que exista
// en el árbol un fichero de los `volumes` configurados o cualquier
// `docs/decisions/decisions-<rango>.md`: lo que se escriba ahí queda fuera del registro.
// Ley por temas (central#469, AP-151; origen asesoramiento ADR-373 D31 y decisión
// del propietario del 2026-11-30: un ADR entra junto con la ley que lo recoge).
// Clave opcional `ley: { dir, desde, temasNivel2?, guardCheck? }`, solo con
// `layout: "dir"` (otro layout o clave mal formada ⇒ exit 2, en los dos caminos).
// Sin la clave, la salida es la de siempre. Con ella, en la ruta por defecto:
//  · estáticas, para cada ADR-NNN.md con NNN ≥ desde: (L1) `**Nivel de ley:** 0|1|2`
//    entre la cabecera de la ADR y su primer subencabezado; (L2) apartado
//    `## Qué retira, sustituye o modifica` con tabla (cero filas vale). Una
//    rectificación puede llevar línea y tabla (`####`) propias; sin línea hereda
//    el nivel de la ADR, sin tabla cuenta como vacía.
//  · de diff (`git diff <ref>..HEAD`, commits, nunca el working tree). Ref por
//    este orden: `--ley-vs <ref>` (ilegible ⇒ exit 2); `GITHUB_EVENT_NAME=pull_request`
//    + `GITHUB_BASE_REF` ⇒ merge-base con `origin/<base>` (ilegible ⇒ exit 2);
//    `push` ⇒ `before` de `GITHUB_EVENT_PATH` (`0000…` o fuera del clon ⇒ sin ref);
//    si no, sin ref (`ADR-LEY sin ref base: solo reglas estáticas`). Unidad = bloque
//    nuevo con NNN ≥ desde (la ADR si su fichero es nuevo, cada `·R·k` nueva).
//    (L3) unidades sin tocar `<dir>/temas/` ni `<dir>/derogaciones.md` ⇒ rojo.
//    (L4) calculado = 2 por «tabla con filas» (de la unidad), «dos temas» o
//    «tema <nombre>» (temasNivel2); 1 por «viñeta cambiada en <tema>.md»; si no 0.
//    El motivo es el primero que da el máximo, en ese orden. Declarado < calculado ⇒ rojo.
//    (L5) una línea por unidad, también en verde, en stdout (contrato de los
//    vehículos 31/32; no cambiar sin cambiarlos): `ADR-LEY <id> nivel=<max> declarado=<D> calculado=<C>`
//    (D = `?` si la unidad no declara: ya es rojo L1).
// Todo lo anterior carga `./adr-registro.mjs` (servido por el graft junto a este
// fichero); la ruta de siempre (volúmenes, sin --ids-vs) no lo necesita.
// Uso: node scripts/adr-lint.mjs [--ids-vs <ref> | --append-only-vs <ref> | --ley-vs <ref>]   (verde: exit 0; rojo: exit 1 + listado; error: exit 2)
import { readFileSync, readdirSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { basename, posix } from 'path';

// Parametrización por repo (2026-07-11, alta de what-money-cant-buy):
// adr-lint.config.json opcional en la raíz. Sin config, defaults = valores
// históricos del repo de origen (corpus con endurecimiento desde ADR-217).
// Un consumidor nuevo declara strictFrom: 1 — las reglas anti-alucinación
// aplican desde su primer ADR.
let cfg = {};
try { cfg = JSON.parse(readFileSync('adr-lint.config.json', 'utf8')); } catch {}

const VOLS = cfg.volumes ?? ['docs/decisions/decisions-001-075.md',
              'docs/decisions/decisions-076-149.md',
              'docs/decisions/decisions-150-current.md'];
const INDEX = cfg.index ?? 'decisions.md';
const LIVE = VOLS[VOLS.length - 1];
const STRICT_FROM = cfg.strictFrom ?? 217;
// Validada aquí y no solo en normalizeConfig: la ruta de volúmenes no carga
// el parser, y un valor que no sea lista de enteros sería un TypeError (exit 1)
// o se ignoraría sin aviso (mismo predicado y mensaje que adr-registro).
const DUP_RAW = cfg.duplicadosHeredados ?? [];
if (!Array.isArray(DUP_RAW) || !DUP_RAW.every(n => Number.isInteger(n) && n > 0)) {
  console.error(`ADR-LINT ERROR: adr-lint.config.json: duplicadosHeredados ${JSON.stringify(DUP_RAW)} no es una lista de números de ADR`);
  process.exit(2);
}
const DUP_H = new Set(DUP_RAW);
// Clave `ley` (AP-151): mismo predicado y texto que leyError de adr-registro,
// repetido aquí por la misma razón que duplicadosHeredados.
if (cfg.ley !== undefined) {
  const ley = cfg.ley, layout = cfg.layout ?? 'volumes', m = s => `adr-lint.config.json: ley${s}`;
  const e = ley === null || typeof ley !== 'object' || Array.isArray(ley) ? m(` ${JSON.stringify(ley)} no es un objeto { dir, desde, temasNivel2?, guardCheck? }`)
    : typeof ley.dir !== 'string' || !ley.dir.trim() ? m(`.dir ${JSON.stringify(ley.dir)} no es una ruta (cadena)`)
    : !Number.isInteger(ley.desde) || ley.desde <= 0 ? m(`.desde ${JSON.stringify(ley.desde)} no es un número de ADR (entero > 0)`)
    : ley.temasNivel2 !== undefined && (!Array.isArray(ley.temasNivel2) || !ley.temasNivel2.every(p => typeof p === 'string' && p)) ? m(`.temasNivel2 ${JSON.stringify(ley.temasNivel2)} no es una lista de patrones de tema`)
    : ley.guardCheck !== undefined && typeof ley.guardCheck !== 'string' ? m(`.guardCheck ${JSON.stringify(ley.guardCheck)} no es una cadena`)
    : layout !== 'dir' ? `adr-lint.config.json: la ley exige layout dir (la config declara «${layout}»)` : null;
  if (e) { console.error(`ADR-LINT ERROR: ${e}`); process.exit(2); }
}

// Patrones de cabecera de ADR (`adrHeader`, lista de regex con grupo `adr`).
// El default es el literal de siempre: sin config nueva, mismo comportamiento.
const ADR_RES = (cfg.adrHeader ?? ['^## ADR-(?<adr>\\d+)\\b']).map(src => new RegExp(src, 'gm'));
const adrHeads = text => [...new Map(ADR_RES.flatMap(re => [...text.matchAll(re)].map(m => [m.index, +m.groups.adr]))).entries()]
  .sort((a, b) => a[0] - b[0]).map(([index, n]) => ({ index, n }));
const blocksOf = text => adrHeads(text).map((h, i, hs) => ({ num: h.n, block: text.slice(h.index, hs[i + 1]?.index ?? text.length) }));

const errs = [];
const norm = s => s.replace(/\s+/g, ' ').trim();
const EXTRA = cfg.extraSources ?? ['spec.md', 'docs/conventions.md'];
const ANCHOR = /[\w./-]+\.[A-Za-z0-9]+:\d+(?:-\d+)?/;

const argv = process.argv.slice(2);
if (argv.includes('--ley-vs') && cfg.ley === undefined) { console.error('ADR-LINT ERROR: --ley-vs exige la clave «ley» en adr-lint.config.json'); process.exit(2); }
if (argv.includes('--ids-vs')) await idsVs(argv[argv.indexOf('--ids-vs') + 1]);
if (argv.includes('--append-only-vs')) await appendOnlyVs(argv[argv.indexOf('--append-only-vs') + 1]);
if ((cfg.layout ?? 'volumes') !== 'volumes') await lintDir();

const live = readFileSync(LIVE, 'utf8');
// Fuentes citables: los tres volúmenes + spec + convenciones. CRÍTICO:
// al verificar una cita, el bloque que la hace se EXCLUYE del corpus —
// sin esto, toda cita fabricada se auto-valida por existir en el propio
// ADR que la fabrica (agujero cazado en la prueba de fuego del hook).
const corpus = [...VOLS, ...EXTRA].map(v => { try { return readFileSync(v, 'utf8'); } catch { return ''; } }).join('\n');

// ── 1. Numeración: sin duplicados y sin huecos respecto al índice ──
const headers = adrHeads(live).map(h => h.n);
const dup = headers.filter((n, i) => headers.indexOf(n) !== i && !DUP_H.has(n));
if (dup.length) errs.push(`ADR duplicado(s) en el volumen vivo: ${[...new Set(dup)].join(', ')}`);
const allHeaders = new Set();
for (const v of VOLS) {
  try { for (const h of adrHeads(readFileSync(v, 'utf8'))) allHeaders.add(h.n); } catch {}
}
indexRules(headers, allHeaders, readFileSync(INDEX, 'utf8'), 'en ningún volumen');

function indexRules(headers, allHeaders, idx, donde) {
for (const n of new Set(headers)) {
  if (!new RegExp(`\\[ADR-0*${n}\\]`).test(idx)) errs.push(`ADR-${n} sin entrada en el índice (decisions.md)`);
}

// ── 1b. Índice → volúmenes: toda entrada del índice tiene cabecera ──
// Simétrica de la regla 1. Sin ella, un commit que reemplace un volumen por
// una copia vieja (blob stale) borra cabeceras que el índice conserva y el
// lint pasa (incidente 0e762ba: ADR-243 desaparecida del volumen vivo, índice
// intacto, regla 1 verde). Con ambas, ese commit falla el lint allí donde el
// lint CORRE (sesión de agente sobre la copia injertada; CI del consumidor
// solo en los caminos que lo invocan — ese gate es del consumidor, no de aquí).
const idxEntries = [...idx.matchAll(/^\s*-\s*\[ADR-(\d+)\][^\n]*$/gm)];
for (const n of new Set(idxEntries.map(m => +m[1]))) {
  if (!allHeaders.has(n)) errs.push(`ADR-${n} en el índice sin cabecera ${donde} (¿borrado por blob stale?)`);
}

// ── 1c. Índice sin duplicados: una entrada por ADR ──
// Una copia stale del índice, o un merge desafortunado, repite una entrada
// idéntica (incidente 0e762ba: ADR-224 dos veces en decisions.md). Se detecta
// la LÍNEA de entrada repetida byte a byte —la firma de la copia stale—. Una
// colisión de numeración entre dos ADR distintos que comparten N (títulos y
// anclas distintos, p.ej. la ADR-144 heredada en un volumen congelado) es otra
// clase de defecto, de contenido y fuera de esta regla mecánica.
const entryCount = new Map();
for (const m of idxEntries) {
  const key = norm(m[0]);
  const rec = entryCount.get(key) ?? { n: +m[1], count: 0 };
  rec.count++; entryCount.set(key, rec);
}
for (const n of [...new Set([...entryCount.values()].filter(r => r.count > 1 && !DUP_H.has(r.n)).map(r => r.n))].sort((a, b) => a - b))
  errs.push(`ADR-${n} duplicado en el índice`);
}

// ── 2. Citas atribuidas: deben grep-existir en el corpus ──
// Patrón: «...» en una línea que referencia ADR-NNN / spec / R·N.
// Normalización de espacios; se ignoran citas de <8 palabras (términos).
const adrBlocks = blocksOf(live);
rulesFrom2(adrBlocks, corpus);

// `citaBlocks`: los bloques de los que se excluye la cita (regla 2). En
// volúmenes, los de ADR; en `dir`, los del parser (ADR o rectificación): la
// rectificación que cita lo que rectifica, en el mismo fichero, no es circular.
function rulesFrom2(adrBlocks, corpus, citaBlocks = adrBlocks) {
for (const { num, block } of citaBlocks) {
  if (num < STRICT_FROM) continue;
  for (const m of block.matchAll(/«([^»]{40,})»/g)) {
    const line = block.slice(Math.max(0, m.index - 300), m.index);
    const attributed = /ADR-\d+|§\d|R·\d|spec\.md|verbatim/i.test(line.split('\n').slice(-3).join('\n'));
    if (!attributed) continue;
    const q = norm(m[1]);
    if (/decisión del propietario|propietario, verbatim/i.test(line.split('\n').slice(-4).join('\n'))) continue; // palabras del humano: no viven en el corpus
    const corpusSinBloque = norm(corpus.replace(block, ''));
    if (!corpusSinBloque.includes(q)) errs.push(`ADR-${num}: cita atribuida NO existe fuera del propio bloque: «${q.slice(0, 90)}…»`);
  }
}

// ── 3. Rectificaciones/derogaciones exigen la decisión del propietario verbatim ──
for (const { num, block } of adrBlocks) {
  if (num < STRICT_FROM) continue;
  if (/\*\*Deroga|\*\*Rectifica/.test(block) && !/propietario/i.test(block))
    errs.push(`ADR-${num}: deroga/rectifica sin bloque de decisión del propietario`);
}

// ── 4. Todo ADR nuevo declara Alternativas descartadas y Coste de revertir ──
for (const { num, block } of adrBlocks) {
  if (num < STRICT_FROM) continue;
  for (const sec of ['Alternativas descartadas', 'Coste de revertir'])
    if (!block.includes(sec)) errs.push(`ADR-${num}: falta sección «${sec}»`);
}

// ── 5. Claims de estado-de-árbol MARCADAS exigen ancla file:line ──
// (AP-034) Espejo docs-only de la disciplina de proceso-diseño §Fase 3.
// Toda afirmación sobre estado EXISTENTE del árbol que el Architect marque
// con el token anclado `estado-árbol: <claim> ⇐ <file:line>` debe portar un
// ancla file:line bien formada (`ruta.ext:NN` o rango `:NN-MM`). El lint es
// SINTÁCTICO: fuerza la PRESENCIA del ancla, no que la línea citada sustente
// la claim (eso lo re-verifica el Creator al arrancar; el Auditor es la red).
// Sin marca NO hay red mecánica —el marcado es del Architect (disciplina de
// chat)—; el lint materializa lo marcado, cazando en el CI docs-only lo que
// la disciplina de chat deje pasar (clase de fallo 4: el defecto nace en
// CHAT, invisible al repo hasta que cuesta un relanzamiento — ADR-228 «μ/σ/ρ
// ya se computaban en el loop mensual», FALSO). Anclado a inicio de línea,
// tolera sangría de lista/cita, jamás substring de prosa (clase 6).
for (const { num, block } of adrBlocks) {
  if (num < STRICT_FROM) continue;
  for (const m of block.matchAll(/^[ \t>*-]*estado-[aá]rbol:\s*(.+)$/gim)) {
    if (!ANCHOR.test(m[1])) errs.push(`ADR-${num}: claim «estado-árbol» sin ancla file:line: «${norm(m[1]).slice(0, 90)}…»`);
  }
}
}

if (errs.length) { console.error('ADR-LINT ROJO:\n' + errs.map(e => ' - ' + e).join('\n')); process.exit(1); }
console.log(`ADR-LINT verde (${headers.length} ADRs en volumen vivo, reglas estrictas desde ADR-${STRICT_FROM}).`);

// ── layout "dir": un ADR-NNN.md por ADR con sus rectificaciones dentro ──
// Mismas reglas 1/1b/1c (sobre TODO el directorio: no hay volumen vivo), 3–5
// (bloque = fichero) y 2 (bloque = el del parser, AP-109), más el formato del directorio: el fichero contiene la
// cabecera de SU ADR; cada rectificación lleva la cabecera normalizada
// `### ADR-NNN·R·k (fecha) — título`, nombra la ADR del fichero, no se repite y
// va en orden de k.
async function lintDir() {
  const R = await import('./adr-registro.mjs');
  let c;
  try { c = R.normalizeConfig(cfg); } catch (e) { console.error(`ADR-LINT ERROR: ${e.message}`); process.exit(2); }
  const files = R.dirFiles(c.dir);
  if (!files.length) errs.push(`${c.dir}: ningún ADR-NNN.md (layout "dir")`);
  const P = R.parseFiles(files, c);
  const heads = P.adrs.map(a => a.n);
  const dupD = [...new Set(heads.filter((n, i) => heads.indexOf(n) !== i && !DUP_H.has(n)))];
  let fix;
  try { fix = R.fijadas(R.loadResoluciones(c)); } catch (e) { console.error(`ADR-LINT ERROR: ${e.message}`); process.exit(2); }
  // Las que adr-migrate ya resolvió (por clave o renumerando) constan en el
  // informe de no atribuibles con su identificador final.
  let rep = { entradas: [] };
  try { rep = JSON.parse(readFileSync(c.report + '.json', 'utf8')); } catch {}
  for (const e of rep.entradas ?? []) {
    const g = e.resolucion != null && e.colocada && String(e.id ?? '').match(/^ADR-0*(\d+)·R·(\d+)$/);
    if (g) fix.set(`${+g[1]}·R·${+g[2]}`, e.resolucion);
  }
  if (dupD.length) errs.push(`ADR duplicado(s) en ${c.dir}: ${dupD.join(', ')}`);
  // Volumen recreado (central#336, AP-111): un Creator con el mandato de
  // volúmenes recrearía el volumen vivo de los defaults con una ADR dentro; con `dir`
  // ni este lint, ni el índice, ni los lectores lo miran: la ADR saldría del
  // registro en silencio.
  let sueltos = [];
  try { sueltos = readdirSync('docs/decisions').filter(f => /^decisions-.*\.md$/.test(f)).map(f => `docs/decisions/${f}`); } catch {}
  for (const v of [...new Set([...c.volumes.filter(v => existsSync(v)), ...sueltos])].sort())
    errs.push(`${v}: volumen en layout "dir" (el registro solo se lee de ${c.dir}/): una ADR nueva va en ${c.dir}/ADR-NNN.md y una rectificación al final del fichero de su ADR`);
  let idxText = '';
  try { idxText = readFileSync(c.index, 'utf8'); } catch { errs.push(`índice ${c.index} ilegible`); }
  indexRules(heads, new Set(heads), idxText, `en ${c.dir}`);
  for (const f of files) {
    const n = +f.path.match(/ADR-(\d+)\.md$/)[1];
    const own = P.adrs.filter(a => a.path === f.path);
    if (!own.some(a => a.n === n)) errs.push(`${f.path}: no contiene la cabecera de ADR-${R.pad(n)}`);
    for (const a of own) if (a.n !== n) errs.push(`${f.path}: contiene la cabecera de ADR-${a.n} (va en su propio fichero)`);
    const rs = P.rects.filter(r => r.path === f.path);
    const seen = new Set();
    let prevK = 0;
    for (const r of rs) {
      const id = `ADR-${r.explicit ?? r.host ?? '?'}·R·${r.k}`;
      if (!R.NORM_RECT.test(r.header)) errs.push(`${f.path}:${r.line}: cabecera de rectificación no normalizada «${r.header.trim()}» (formato: ### ADR-NNN·R·k (fecha) — título)`);
      if ((r.explicit ?? r.host) !== n) errs.push(`${f.path}:${r.line}: ${id} en el fichero de ADR-${R.pad(n)} (cada rectificación va en el fichero de su ADR)`);
      if (r.host == null) errs.push(`${f.path}:${r.line}: ${id} antes de la cabecera de la ADR`);
      if (seen.has(id)) errs.push(`${f.path}:${r.line}: ${id} duplicada`);
      if (r.k < prevK) errs.push(`${f.path}:${r.line}: ${id} fuera de orden (las rectificaciones van por k)`);
      seen.add(id); prevK = Math.max(prevK, r.k);
      if (DUP_H.has(n) && !fix.has(`${n}·R·${r.k}`))
        errs.push(`${f.path}:${r.line}: ${id} en el fichero de ADR-${R.pad(n)}, número duplicado declarado (duplicadosHeredados): atribución ambigua sin override que la fije («${`ADR-${R.pad(n)}·R·${r.k}`}» en ${c.overrides}, o resuelta en ${c.report}.json)`);
    }
  }
  const corpusD = [...files.map(f => f.text), ...EXTRA.map(v => { try { return readFileSync(v, 'utf8'); } catch { return ''; } })].join('\n');
  const numOf = p => +p.match(/ADR-(\d+)\.md$/)[1];
  rulesFrom2(files.map(f => ({ num: numOf(f.path), block: f.text })), corpusD,
    P.blocks.map(b => ({ num: numOf(b.path), block: b.headerRaw + R.bodyText(b) })));
  if (c.ley) leyRules(R, c, P);
  if (errs.length) { console.error('ADR-LINT ROJO:\n' + errs.map(e => ' - ' + e).join('\n')); process.exit(1); }
  console.log(`ADR-LINT verde (layout dir: ${files.length} ficheros, ${P.rects.length} rectificaciones en ${c.dir}, reglas estrictas desde ADR-${STRICT_FROM}).`);
  process.exit(0);
}

// ── ley por temas (central#469, AP-151): L1–L5, ver cabecera ──
// Las estáticas leen el árbol; las de diff, los commits (`git show HEAD:`).
function leyRules(R, c, P) {
  const L = c.ley, ld = posix.normalize(L.dir).replace(/\/+$/, ''), ad = posix.normalize(c.dir).replace(/\/+$/, '');
  const numOf = p => +p.match(/ADR-(\d+)\.md$/)[1];
  const idOf = (b, n) => b.tipo === 'adr' ? `ADR-${R.pad(n)}` : `ADR-${R.pad(n)}·R·${b.k}`;
  for (const b of P.blocks) {
    const n = numOf(b.path);
    if (n < L.desde) continue;
    const id = idOf(b, n), nv = R.nivelLey(b), tb = R.tablaLey(b);
    if (nv?.mal != null) errs.push(`${b.path}:${b.line}: [L1] ${id}: «**Nivel de ley:** ${nv.mal}» no es 0, 1 ni 2`);
    else if (!nv && b.tipo === 'adr') errs.push(`${b.path}:${b.line}: [L1] ${id} sin línea «**Nivel de ley:** 0|1|2» entre su cabecera y su primer subencabezado`);
    if (tb?.filas === null) errs.push(`${b.path}:${b.line}: [L2] ${id}: apartado «Qué retira, sustituye o modifica» sin tabla markdown (cabecera + separador)`);
    else if (!tb && b.tipo === 'adr') errs.push(`${b.path}:${b.line}: [L2] ${id} sin apartado «## Qué retira, sustituye o modifica» con tabla (vacía se permite)`);
  }
  const git = a => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
  const die = m => { console.error(`ADR-LINT ley ERROR: ${m}`); process.exit(2); };
  const commit = r => { try { return git(['rev-parse', '--verify', '--quiet', `${r}^{commit}`]).trim() || null; } catch { return null; } };
  let ref = null;
  const i = argv.indexOf('--ley-vs'), ev = process.env.GITHUB_EVENT_NAME;
  if (i >= 0) {
    const r = argv[i + 1];
    if (!r || r.startsWith('--')) die('falta <ref> (uso: adr-lint.mjs --ley-vs <ref>)');
    ref = commit(r) ?? die(`<ref> «${r}» ilegible (no resuelve a un commit)`);
  } else if (ev === 'pull_request' && process.env.GITHUB_BASE_REF) {
    const b = process.env.GITHUB_BASE_REF;
    try { ref = git(['merge-base', `origin/${b}`, 'HEAD']).trim(); } catch (e) { die(`merge-base de origin/${b} y HEAD ilegible (pull_request): ${String(e.stderr || e.message).trim()}`); }
  } else if (ev === 'push') {
    let before;
    try { before = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).before; } catch {}
    // `0000…` (rama nueva) o fuera del clon (push forzado): sin ref, nunca exit 2.
    if (typeof before === 'string' && !/^0+$/.test(before) && !before.startsWith('-')) ref = commit(before);
  }
  if (!ref) { console.log('ADR-LEY sin ref base: solo reglas estáticas'); return; }
  let ch;
  try {
    const z = git(['diff', '--name-status', '--no-renames', '-z', ref, 'HEAD']).split('\0');
    ch = [];
    for (let k = 0; k + 1 < z.length; k += 2) if (z[k]) ch.push({ st: z[k], path: z[k + 1] });
  } catch (e) { die(`no se puede leer el diff ${ref}..HEAD: ${String(e.stderr || e.message).trim()}`); }
  const at = (rev, p) => { try { return git(['show', `${rev}:${p}`]); } catch { return ''; } };
  const temas = ch.filter(x => x.path.startsWith(ld + '/temas/')).map(x => x.path).sort();
  const toca = temas.length > 0 || ch.some(x => x.path === ld + '/derogaciones.md');
  const nombre = p => basename(p).replace(/\.md$/, '');
  const n2 = temas.map(nombre).find(t => L.temasNivel2.some(g => R.casaTema(g, t)));
  const vin = temas.filter(p => p.endsWith('.md')).find(p => JSON.stringify(R.vinetasLey(at(ref, p))) !== JSON.stringify(R.vinetasLey(at('HEAD', p))));
  const unidades = [];
  for (const x of ch) {
    if (x.st === 'D' || posix.dirname(x.path) !== ad || !/^ADR-\d+\.md$/.test(basename(x.path))) continue;
    const n = numOf(x.path);
    if (n < L.desde) continue;
    const head = R.parseFiles([{ path: x.path, text: at('HEAD', x.path) }], c);
    const prev = x.st === 'A' ? null : R.parseFiles([{ path: x.path, text: at(ref, x.path) }], c);
    const viejas = new Set((prev?.rects ?? []).map(r => r.k));
    const adrB = head.adrs.find(a => a.n === n), declAdr = adrB ? R.nivelLey(adrB)?.valor : undefined;
    for (const b of head.blocks) {
      if (b.tipo === 'adr' ? (prev || b !== adrB) : viejas.has(b.k)) continue;
      const propio = b.tipo === 'rect' ? R.nivelLey(b) : null;
      unidades.push({ id: idOf(b, n), path: x.path, decl: propio ? propio.valor : declAdr, filas: R.tablaLey(b)?.filas ?? 0 });
    }
  }
  for (const u of unidades) {
    const [calc, motivo] = u.filas > 0 ? [2, 'tabla con filas'] : temas.length > 1 ? [2, 'dos temas'] : n2 ? [2, `tema ${n2}`]
      : vin ? [1, `viñeta cambiada en ${basename(vin)}`] : [0, ''];
    const d = u.decl ?? null;
    console.log(`ADR-LEY ${u.id} nivel=${Math.max(d ?? 0, calc)} declarado=${d ?? '?'} calculado=${calc}`);
    if (!toca) errs.push(`${u.path}: [L3] ${u.id} entra sin la ley que lo recoge (el diff no toca ${ld}/temas/ ni ${ld}/derogaciones.md)`);
    if (d != null && d < calc) errs.push(`${u.path}: [L4] ${u.id} declara nivel ${d}; corresponde ${calc} (${motivo})`);
  }
}

// ── --ids-vs <ref>: ningún identificador del registro se pierde ──
// (central#322) Un PUT/Contents sobre un volumen de MB que la sesión no leyó
// entero lo trunca (asesoramiento-financiero@32be10a0: 137 ADRs fuera) y las
// reglas 1/1b no lo ven si el índice cae con él. Esto compara el MULTICONJUNTO
// de identificadores (ADR-N y ADR-N·R·k) de todo el registro en <ref> —con la
// config que había en <ref>— contra el árbol actual. Solo falla lo que FALTA:
// mover entre volúmenes o a un ADR-NNN.md, o añadir, es verde.
async function idsVs(ref) {
  const R = await import('./adr-registro.mjs');
  const die = m => { console.error(`ADR-LINT --ids-vs ERROR: ${m}`); process.exit(2); };
  if (!ref || ref.startsWith('--')) die('falta <ref> (uso: adr-lint.mjs --ids-vs <ref>)');
  const git = a => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
  try { git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); } catch { die(`<ref> «${ref}» ilegible (no resuelve a un commit)`); }
  let rawRef = cfg;
  try { rawRef = JSON.parse(git(['show', `${ref}:adr-lint.config.json`])); } catch {}
  let cRef, cNow;
  try { cRef = R.normalizeConfig(rawRef); cNow = R.normalizeConfig(cfg); } catch (e) { die(e.message); }
  const at = c => c.layout === 'dir'
    ? git(['ls-tree', '--name-only', ref, '--', c.dir + '/']).split('\n').filter(p => /\/ADR-\d+\.md$/.test(p)).sort()
    : c.volumes;
  const refFiles = [];
  for (const p of at(cRef)) { try { refFiles.push({ path: p, text: git(['show', `${ref}:${p}`]) }); } catch {} }
  if (!refFiles.length) die(`el registro no se puede leer en «${ref}» (${cRef.layout === 'dir' ? cRef.dir : cRef.volumes.join(', ')})`);
  const nowFiles = cNow.layout === 'dir' ? R.dirFiles(cNow.dir)
    : cNow.volumes.flatMap(p => { try { return [{ path: p, text: readFileSync(p, 'utf8') }]; } catch { return []; } });
  // Los overrides de adr-migrate (árbol actual) valen para los dos lados: una
  // «Rectificación R·k» resuelta a otra ADR no es pérdida.
  let res;
  try { res = R.loadResoluciones(cNow); } catch (e) { die(e.message); }
  const before = R.idsOf(R.parseFiles(refFiles, cRef), res), after = R.idsOf(R.parseFiles(nowFiles, cNow), res);
  const lost = [...before].filter(([id, n]) => (after.get(id) ?? 0) < n)
    .map(([id, n]) => (after.get(id) ?? 0) ? `${id} (${n} → ${after.get(id)})` : id)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const tot = m => [...m.values()].reduce((a, b) => a + b, 0);
  if (lost.length) {
    console.error(`ADR-LINT --ids-vs ${ref} ROJO: ${lost.length} identificador(es) del registro perdidos (${tot(before)} en ${ref}, ${tot(after)} en el árbol):\n` +
      lost.map(i => ' - ' + i).join('\n') + `\nRestaura el registro desde ${ref} y avisa al humano (protocol.md § Escritura del registro de decisiones).`);
    process.exit(1);
  }
  console.log(`ADR-LINT --ids-vs ${ref} verde: ningún identificador perdido (${tot(before)} en ${ref}, ${tot(after)} en el árbol).`);
  process.exit(0);
}

// ── --append-only-vs <ref>: tras el corte, el registro solo crece al final ──
// (central#331, AP-109) Cierra la clase «rectificación insertada a mitad de
// bloque» (finplan: ADR-210·R·28 dentro de R·27, ADR-155·R·1 y ADR-286·R·1
// dentro de su ADR), que adr-equiv no ve porque certifica fidelidad, no
// corrección. Cada `ADR-NNN.md` de <ref> debe seguir siendo PREFIJO byte a
// byte del fichero del árbol; ficheros nuevos, libres; borrado ⇒ rojo. Override
// auditable: un commit de <ref>..HEAD con `adr-append-override: ADR-NNN — <motivo>`.
// Exención de las líneas de estado (central#334, AP-110): los Creators
// actualizan `**Estado:**` al implementar la ADR, y esa línea está arriba del
// fichero. Si el prefijo literal falla, se compara ENMASCARADO: cada línea del
// tramo de <ref> que empieza por `**Estado:**` casa con cualquier línea `Estado`
// en la misma posición, y el resto sigue siendo prefijo byte a byte. Añadir,
// quitar o mover una línea `Estado`, o convertir otra en `Estado`, es rojo.
// Devuelve null si solo cambió texto de `Estado`; si no, { linea, estado }.
// `latin1`: decodificación sin pérdida byte↔carácter (el marcador es ASCII).
// La regex va dentro: los modos corren por top-level await antes de esta línea.
function estadoDiverge(antes, ahora) {
  const ESTADO = /^\*\*Estado:\*\*/;
  const A = antes.toString('latin1').split('\n'), H = ahora.toString('latin1').split('\n');
  for (let i = 0; i < A.length; i++) {
    const a = A[i], h = H[i], ultima = i === A.length - 1;
    if (h === undefined) return { linea: i + 1, estado: false }; // también: \n final de <ref> quitado
    if (ultima && a === '') return null;                        // <ref> acababa en \n y se conserva: el resto es añadido
    const ea = ESTADO.test(a), eh = ESTADO.test(h);
    if (ea !== eh) return { linea: i + 1, estado: true };
    if (ea) continue;                                           // texto de Estado: libre
    if (ultima ? !h.startsWith(a) : h !== a) return { linea: i + 1, estado: false };
  }
  return null;
}
async function appendOnlyVs(ref) {
  const R = await import('./adr-registro.mjs');
  const die = m => { console.error(`ADR-LINT --append-only-vs ERROR: ${m}`); process.exit(2); };
  if (!ref || ref.startsWith('--')) die('falta <ref> (uso: adr-lint.mjs --append-only-vs <ref>)');
  let c;
  try { c = R.normalizeConfig(cfg); } catch (e) { die(e.message); }
  if (c.layout !== 'dir') die(`solo aplica con layout "dir" (la config declara «${c.layout}»)`);
  const git = (a, enc = 'utf8') => execFileSync('git', a, { encoding: enc, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
  try { git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); } catch { die(`<ref> «${ref}» ilegible (no resuelve a un commit)`); }
  let refPaths, msgs;
  try {
    refPaths = git(['ls-tree', '--name-only', ref, '--', c.dir + '/']).split('\n').filter(p => /\/ADR-\d+\.md$/.test(p)).sort();
    msgs = git(['log', '--format=%B', `${ref}..HEAD`]);
  } catch (e) { die(`no se puede leer «${ref}»: ${String(e.stderr || e.message).trim()}`); }
  const overrides = new Map();
  for (const m of msgs.matchAll(/^\s*adr-append-override:\s*ADR-0*(\d+)\s*[—–-]+\s*(\S.*)$/gm)) overrides.set(+m[1], m[2].trim());
  const bad = [], eximidas = [];
  let estados = 0;
  const now = new Map(R.dirFiles(c.dir).map(f => [f.path, f]));
  for (const p of refPaths) {
    const n = +p.match(/ADR-(\d+)\.md$/)[1];
    const antes = git(['show', `${ref}:${p}`], 'buffer');
    let fallo = null;
    if (!now.has(p)) fallo = `${p}: borrado (existía en ${ref})`;
    else {
      const ahora = readFileSync(p);
      if (ahora.length < antes.length || !ahora.subarray(0, antes.length).equals(antes)) {
        const e = estadoDiverge(antes, ahora);
        if (e === null) estados++;
        else if (e.estado) fallo = `${p}:${e.linea}: línea **Estado:** añadida, quitada o movida en el tramo de ${ref} (solo se admite cambiar el texto de una existente)`;
        else fallo = `${p}:${e.linea}: el contenido de ${ref} ya no es prefijo (solo se admite añadir al final; una rectificación nueva va al final del fichero de su ADR)`;
      }
    }
    if (!fallo) continue;
    if (overrides.has(n)) eximidas.push(`ADR-${R.pad(n)} — ${overrides.get(n)}`);
    else bad.push(fallo);
  }
  const ex = eximidas.length ? `\nEximidas por «adr-append-override:» en ${ref}..HEAD:\n` + eximidas.map(e => ' - ' + e).join('\n') : '';
  if (bad.length) {
    console.error(`ADR-LINT --append-only-vs ${ref} ROJO: ${bad.length} fichero(s) del registro reescritos fuera del final:\n` + bad.map(b => ' - ' + b).join('\n') +
      `\nSi la edición es deliberada, el commit lleva «adr-append-override: ADR-NNN — <motivo>».` + ex);
    process.exit(1);
  }
  const est = estados ? ` ${estados} con cambio de texto en una línea **Estado:** (exento, AP-110).` : '';
  console.log(`ADR-LINT --append-only-vs ${ref} verde: ${refPaths.length} fichero(s) de ${ref} conservados como prefijo (${now.size} en el árbol).` + est + ex);
  process.exit(0);
}
