#!/usr/bin/env node
// check-audit-postep — banco del post-step «Materializar auditoria-completa
// (post-step determinista)» de claude-code.yml, rama `informe-no-publicado`
// (AP-127, central#356: un único re-arm automático por panel).
//
// Ejecuta el script EMBEBIDO real (no una copia) contra mocks de `github`,
// `context` y `core`, y comprueba el desenlace de cada caso: re-arm con
// marcador `audit-rearm-auto`, `stalled` + `informe-no-publicado`, o camino
// «publicado» (veredicto derivado + `auditoria-completa`). Los casos de cadena
// re-alimentan el comentario que el propio step publicó en la sesión siguiente:
// fijan que ningún texto del post-step satisface `HAS_REPORT` (crítica ronda 3
// de #356). Desde AP-160 (central#467 + #459) fija además la exclusión por run
// vivo sobre el panel: desempate por antigüedad, espera acotada con reloj
// simulado (`setTimeout` doblado), filtro anti-fantasma del Gate 0 y fallo de
// lectura o de carga de `en-vuelo.cjs` ⇒ comportamiento de antes. Desde AP-161
// (central#429) fija la definición de informe publicado: los tres bloques fijos
// (métricas, ledger, matriz) con su encabezado anclado en UN mismo comentario;
// métricas sin alguno de los otros ⇒ informe incompleto (re-arm / `stalled`). Cuelga del piggyback de `check-embedded-js.mjs` por la misma razón
// que sus hermanos: su paso propio de `ci.yml` sería un cambio de workflow.
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const NOMBRE = 'Materializar auditoria-completa (post-step determinista)';
const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
let step = null;
for (const job of Object.values(wf.jobs || {})) {
  for (const st of job.steps || []) if (st.name === NOMBRE) step = st;
}
if (!step) { console.error(`CHECK-AUDIT-POSTEP ROJO: step «${NOMBRE}» no encontrado en claude-code.yml`); process.exit(1); }
if (!/steps\.llm_exec\.outputs\.kind/.test(String((step.env || {}).LLM_EXEC_KIND || ''))) {
  console.error('CHECK-AUDIT-POSTEP ROJO: el step no recibe `LLM_EXEC_KIND` desde `steps.llm_exec.outputs.kind` (AP-091)'); process.exit(1);
}
const run = cargarStep(step.with.script, NOMBRE);

const TALLA_PRE = { body: '#10 · M <!-- talla-pre: M --> · 1·1·1·1·1 = 5 — x' };
const PARCIAL_METRICAS = { body: '<!-- audit-parcial: metricas -->\n### Parcial · métricas de proceso\n(a) PRs por issue: 1\n' };
const PARCIAL_BACKTICKS = { body: '<!-- audit-parcial: metricas -->\n### Parcial\nirá en el bloque `## Métricas de proceso` del informe final\n' };
const METRICAS = '## Métricas de proceso\n(a) 1\n\n## Análisis de repescas (5 whys)\nSin repescas.';
const LEDGER = '## Ledger de valor por proceso\n| actor | clase |\n';
const MATRIZ = '## Matriz de calidad\nfuga 0, rework 0\n';
// AP-161: el informe publicado lleva los tres bloques fijos en un mismo comentario.
const INFORME = { body: [METRICAS, LEDGER, MATRIZ].join('\n\n') };
// Informe cortado por el tracking comment tras las métricas (asesoramiento#3561/#3603).
const INFORME_SOLO_METRICAS = { body: METRICAS };
// Informe final que, al reensamblar, arrastró la línea del marcador del parcial de métricas.
const INFORME_CON_MARCADOR = { body: '<!-- audit-parcial: metricas -->\n' + INFORME.body };
// Texto literal del comentario `informe-no-publicado` previo a AP-127 (citaba la cadena de HAS_REPORT).
const INFORME_NO_PUBLICADO_ANTIGUO = { body: '**claude-code · post-step de auditoría**: la sesión del Auditor terminó SIN informe publicado (ningún comentario contiene el bloque `## Métricas de proceso`). NO se aplica `auditoria-completa` — el process-review no debe correr contra un panel vacío (clase informe-no-publicado, finplan#1296/#1295). Escalado vía `stalled`.\n\n<!-- informe-no-publicado -->' };
const REARM = { body: '@claude retoma\n\n<!-- audit-rearm-auto -->' };

// Workspaces del step: con el módulo en `.cola-central` (como en el runner), sin
// módulo, y con un módulo anterior a AP-160 (sin `runsVivos`).
const EN_VUELO = resolve('vendored/scripts/en-vuelo.cjs');
const WS = mkdtempSync(join(tmpdir(), 'audit-postep-'));
mkdirSync(join(WS, '.cola-central/vendored/scripts'), { recursive: true });
copyFileSync(EN_VUELO, join(WS, '.cola-central/vendored/scripts/en-vuelo.cjs'));
const WS_SIN = mkdtempSync(join(tmpdir(), 'audit-postep-sin-'));
const WS_VIEJO = mkdtempSync(join(tmpdir(), 'audit-postep-viejo-'));
mkdirSync(join(WS_VIEJO, 'scripts'), { recursive: true });
writeFileSync(join(WS_VIEJO, 'scripts/en-vuelo.cjs'), `module.exports = { itemsEnVuelo: require(${JSON.stringify(EN_VUELO)}).itemsEnVuelo };\n`);

const WF = 'Claude Code';
const TITULO = 'Auditoría épica #1–#5';
const PROPIO = 500;
const hace = min => new Date(Date.now() - min * 60000).toISOString();
const vivo = (id, extra = {}) => ({ id, name: WF, display_title: TITULO, head_branch: 'main', status: 'in_progress', created_at: hace(5), ...extra });

// `runs`: array fijo o `lectura => array` (lectura 0, 1, … por cada listado del step).
async function caso({ comments, kind = 'alive', runs = [], runId = PROPIO, jobs = {}, listFail = false, ws = WS }) {
  const calls = { labels: [], comments: [], sleeps: 0, lecturas: 0, warnings: [] };
  const estado = () => (typeof runs === 'function' ? runs(calls.lecturas) : runs);
  const github = {
    paginate: async (fn, args) => (await fn(args)).data,
    rest: { actions: {
      listWorkflowRunsForRepo: async ({ status }) => {
        if (listFail) throw new Error('500');
        const rs = estado().filter(r => r.status === status);
        if (status === 'queued') calls.lecturas++;
        return { data: { workflow_runs: rs } };
      },
      listJobsForWorkflowRun: async ({ run_id }) => ({ data: { total_count: run_id in jobs ? jobs[run_id] : 1 } }),
    }, issues: {
      listComments: async () => ({ data: comments }),
      listEventsForTimeline: async () => ({ data: [] }),
      get: async () => ({ data: { labels: [] } }),
      addLabels: async a => { calls.labels.push(...a.labels); },
      createComment: async a => { calls.comments.push(a.body); },
    } },
  };
  const context = { repo: { owner: 'o', repo: 'r' }, workflow: WF, runId, payload: { issue: { number: 7, title: TITULO } } };
  const core = { setOutput() {}, setFailed: m => { calls.failed = m; }, notice() {}, warning: m => { calls.warnings.push(m); }, info() {} };
  const setTimeout = (fn, ms) => { calls.sleeps++; if (ms !== 20000) throw new Error(`espera de ${ms} ms`); fn(); };
  await run({ github, context, core }, { env: { LLM_EXEC_KIND: kind, GITHUB_WORKSPACE: ws }, globales: { setTimeout } });
  const rearm = calls.comments.find(c => /<!--\s*audit-rearm-auto\s*-->/.test(c));
  return {
    rearm: !!rearm && /^@claude\b/.test(rearm),
    stalled: calls.labels.includes('stalled'),
    noPublicado: calls.comments.some(c => /<!--\s*informe-no-publicado\s*-->/.test(c)),
    published: calls.labels.includes('auditoria-completa'),
    comments: calls.comments,
    labels: calls.labels,
    sleeps: calls.sleeps,
    warnings: calls.warnings,
  };
}

const soloRearm = r => r.rearm && !r.stalled && !r.noPublicado && !r.published;
const soloStall = r => !r.rearm && r.stalled && r.noPublicado && !r.published;
// Copia del detector (AP-161), solo para el aserto de cadena: ningún texto del step casa NINGUNO.
const DETECTOR = [/^ {0,3}##[ \t]+Métricas de proceso/m, /^ {0,3}##[ \t]+Ledger de valor por proceso/m, /^ {0,3}##[ \t]+Matriz de calidad/m];
const casaDetector = c => DETECTOR.some(re => re.test(c));

const BANCO = [
  ['(a) [talla-pre] y sesión viva ⇒ re-arm con marcador, sin stalled',
    { comments: [TALLA_PRE] }, soloRearm],
  ['(a-bis) panel sin ningún comentario y sesión viva ⇒ re-arm',
    { comments: [] }, soloRearm],
  ['(b) [parcial de métricas con ### y sin la cadena] ⇒ published=false ⇒ re-arm',
    { comments: [TALLA_PRE, PARCIAL_METRICAS] }, soloRearm],
  ['(b-bis) parcial que cita `## Métricas de proceso` entre backticks ⇒ el marcador audit-parcial lo excluye ⇒ re-arm',
    { comments: [TALLA_PRE, PARCIAL_BACKTICKS] }, soloRearm],
  ['(f-bis) comentario `informe-no-publicado` anterior a AP-127 (cita la cadena literal) ⇒ published=false ⇒ re-arm',
    { comments: [TALLA_PRE, INFORME_NO_PUBLICADO_ANTIGUO] }, soloRearm],
  ['(c) [parcial, audit-rearm-auto] ⇒ stalled, sin segundo re-arm',
    { comments: [PARCIAL_METRICAS, REARM] }, soloStall],
  ['(d) kind=instant ⇒ stalled sin re-arm',
    { comments: [TALLA_PRE], kind: 'instant' }, soloStall],
  ['(d-bis) kind=ilegible ⇒ re-arm (solo la firma instantánea completa lo impide)',
    { comments: [TALLA_PRE], kind: 'ilegible' }, soloRearm],
  ['(e) informe con los tres encabezados (AP-161) ⇒ published=true, camino actual',
    { comments: [TALLA_PRE, INFORME] }, r => r.published && !r.rearm && !r.stalled
      && r.comments.some(c => /<!--\s*audit-verdict:\s*clean\s*-->/.test(c))],
  ['(j) informe con los tres encabezados que arrastra el marcador audit-parcial ⇒ no publicado ⇒ re-arm (el informe final no lo lleva)',
    { comments: [TALLA_PRE, INFORME_CON_MARCADOR] }, soloRearm],
];

// AP-160 (central#467 + #459): exclusión por run vivo sobre el panel.
const nada = r => r.comments.length === 0 && r.labels.length === 0;
const publicado = r => r.published && !r.rearm && !r.stalled;
const SIEMPRE_9 = r => r.sleeps === 9;
const BANCO_VIVOS = [
  ['AP-160 (a) sin informe y un anterior vivo sobre el panel ⇒ 0 comentarios, 0 labels',
    { comments: [TALLA_PRE], runs: [vivo(400)] }, r => nada(r) && r.sleeps === 0],
  ['AP-160 (a-bis) sin informe y un anterior `queued` dentro de la gracia ⇒ 0 comentarios, 0 labels',
    { comments: [TALLA_PRE], runs: [vivo(400, { status: 'queued', created_at: hace(1) })], jobs: { 400: 0 } }, nada],
  ['AP-160 (b) sin informe y sin otros runs ⇒ re-arm (asesoramiento#4052)',
    { comments: [TALLA_PRE], runs: [] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (c) con informe y un anterior vivo ⇒ 0 labels',
    { comments: [TALLA_PRE, INFORME], runs: [vivo(400)] }, nada],
  ['AP-160 (d) con informe y sin otros runs ⇒ auditoria-completa',
    { comments: [TALLA_PRE, INFORME], runs: [] }, publicado],
  ['AP-160 (e) el propio run (vivo en la lista) no cuenta ⇒ re-arm sin espera',
    { comments: [TALLA_PRE], runs: [vivo(PROPIO)] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (f) fallo al listar runs ⇒ comportamiento de antes (re-arm) con warning',
    { comments: [TALLA_PRE], listFail: true }, r => soloRearm(r) && r.warnings.some(w => /AP-160/.test(w))],
  ['AP-160 (f-bis) en-vuelo.cjs no cargable ⇒ comportamiento de antes (re-arm) con warning',
    { comments: [TALLA_PRE], runs: [vivo(400)], ws: WS_SIN }, r => soloRearm(r) && r.warnings.some(w => /no cargable/.test(w))],
  ['AP-160 (f-ter) en-vuelo.cjs sin `runsVivos` (desfase de versión) ⇒ comportamiento de antes con warning',
    { comments: [TALLA_PRE], runs: [vivo(400)], ws: WS_VIEJO }, r => soloRearm(r) && r.warnings.some(w => /runsVivos/.test(w))],
  ['AP-160 (f-quater) fallo al listar con informe ⇒ auditoria-completa como antes',
    { comments: [TALLA_PRE, INFORME], listFail: true }, publicado],
  ['AP-160 (g) sin informe, un posterior vivo que termina durante la espera ⇒ re-arm',
    { comments: [TALLA_PRE], runs: l => (l < 1 ? [vivo(600)] : []) }, r => soloRearm(r) && r.sleeps === 1],
  ['AP-160 (h) sin informe, un posterior que sigue vivo tras la espera ⇒ 0 comentarios, 0 labels',
    { comments: [TALLA_PRE], runs: [vivo(600)] }, r => nada(r) && SIEMPRE_9(r)],
  ['AP-160 (i) con informe, un posterior que sigue vivo tras la espera ⇒ auditoria-completa',
    { comments: [TALLA_PRE, INFORME], runs: [vivo(600)] }, r => publicado(r) && SIEMPRE_9(r)],
  ['AP-160 (k) un run vivo de OTRO issue ⇒ no cuenta',
    { comments: [TALLA_PRE], runs: [vivo(400, { display_title: 'Otro issue' })] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (k-bis) un run no ubicable (`global`) ⇒ no cuenta',
    { comments: [TALLA_PRE], runs: [vivo(400, { display_title: WF })] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (k-ter) un run de otro workflow con el título del panel ⇒ no cuenta',
    { comments: [TALLA_PRE], runs: [vivo(400, { name: 'CI' })] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (l) un anterior fantasma (más viejo que MAX_RUN_AGE_H) ⇒ no cuenta: re-arm',
    { comments: [TALLA_PRE], runs: [vivo(400, { status: 'queued', created_at: hace(7 * 60) })] }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (m) un posterior cascarón (`queued`, 0 jobs, pasada la gracia) ⇒ no cuenta: re-arm sin agotar la espera',
    { comments: [TALLA_PRE], runs: [vivo(600, { status: 'queued', created_at: hace(10) })], jobs: { 600: 0 } }, r => soloRearm(r) && r.sleeps === 0],
  ['AP-160 (n) un posterior `queued` dentro de la gracia ⇒ cuenta (sin informe: espera y no actúa)',
    { comments: [TALLA_PRE], runs: [vivo(600, { status: 'queued', created_at: hace(1) })], jobs: { 600: 0 } }, r => nada(r) && SIEMPRE_9(r)],
];
BANCO.push(...BANCO_VIVOS);

// AP-161 (central#429): informe publicado = tres bloques anclados en UN comentario.
const rearmTxt = r => r.comments.find(c => /<!--\s*audit-rearm-auto\s*-->/.test(c)) || '';
const stallTxt = r => r.comments.find(c => /<!--\s*informe-no-publicado\s*-->/.test(c)) || '';
const nombraFaltan = (t, ...bloques) => bloques.every(b => t.includes(b));
const LEDGER_N = 'el ledger de valor por proceso';
const MATRIZ_N = 'la matriz de calidad';
const BANCO_AP161 = [
  ['AP-161 (a) un comentario con los tres encabezados ⇒ publicado',
    { comments: [TALLA_PRE, INFORME] }, publicado],
  ['AP-161 (b) solo `## Métricas de proceso` ⇒ incompleto ⇒ re-arm que nombra ledger y matriz y pide `gh api`',
    { comments: [TALLA_PRE, INFORME_SOLO_METRICAS] }, r => soloRearm(r)
      && nombraFaltan(rearmTxt(r), 'incompleto', LEDGER_N, MATRIZ_N) && /gh api/.test(rearmTxt(r)) && /no en el tracking comment/.test(rearmTxt(r))],
  ['AP-161 (b-bis) métricas y ledger sin matriz ⇒ re-arm que nombra solo la matriz',
    { comments: [TALLA_PRE, { body: METRICAS + '\n\n' + LEDGER }] }, r => soloRearm(r)
      && nombraFaltan(rearmTxt(r), MATRIZ_N) && !rearmTxt(r).includes(LEDGER_N)],
  ['AP-161 (c) los tres encabezados repartidos en dos comentarios ⇒ incompleto ⇒ re-arm',
    { comments: [TALLA_PRE, INFORME_SOLO_METRICAS, { body: LEDGER + '\n\n' + MATRIZ }] }, r => soloRearm(r)
      && nombraFaltan(rearmTxt(r), LEDGER_N, MATRIZ_N)],
  ['AP-161 (c-bis) «los que faltan» salen del ÚLTIMO comentario con métricas',
    { comments: [TALLA_PRE, { body: METRICAS + '\n\n' + LEDGER }, INFORME_SOLO_METRICAS] }, r => soloRearm(r)
      && nombraFaltan(rearmTxt(r), LEDGER_N, MATRIZ_N)],
  ['AP-161 (d) un `audit-parcial` con los tres encabezados no cuenta (ni para publicado ni para «faltan») ⇒ re-arm de «sin informe»',
    { comments: [TALLA_PRE, { body: '<!-- audit-parcial: metricas -->\n' + INFORME.body }] }, r => soloRearm(r)
      && /sin informe/.test(rearmTxt(r)) && !/incompleto/.test(rearmTxt(r))],
  ['AP-161 (d-bis) parcial con los tres tras un informe incompleto ⇒ «faltan» calculado sobre el informe, no sobre el parcial',
    { comments: [TALLA_PRE, INFORME_SOLO_METRICAS, { body: '<!-- audit-parcial: final -->\n' + INFORME.body }] }, r => soloRearm(r)
      && nombraFaltan(rearmTxt(r), LEDGER_N, MATRIZ_N)],
  ['AP-161 (e) encabezados citados en mitad de línea ⇒ no cuentan ⇒ re-arm de «sin informe»',
    { comments: [TALLA_PRE, { body: 'El informe lleva `## Métricas de proceso`, `## Ledger de valor por proceso` y `## Matriz de calidad`.' }] },
    r => soloRearm(r) && /sin informe/.test(rearmTxt(r))],
  ['AP-161 (e-bis) métricas ancladas y ledger/matriz solo en mitad de línea ⇒ incompleto',
    { comments: [TALLA_PRE, { body: METRICAS + '\nVer `## Ledger de valor por proceso` y ## Matriz de calidad abajo.' }] },
    r => soloRearm(r) && nombraFaltan(rearmTxt(r), LEDGER_N, MATRIZ_N)],
  ['AP-161 (f) incompleto con `audit-rearm-auto` ya gastado ⇒ stalled',
    { comments: [TALLA_PRE, REARM, INFORME_SOLO_METRICAS] }, r => soloStall(r)],
  ['AP-161 (h) el `stalled` por informe incompleto dice «informe incompleto: falta …», no «sin informe»',
    { comments: [TALLA_PRE, REARM, INFORME_SOLO_METRICAS] }, r => soloStall(r)
      && /informe incompleto: falta el ledger de valor por proceso y la matriz de calidad/.test(stallTxt(r))
      && !/sin informe/i.test(stallTxt(r))],
  ['AP-161 (h-bis) incompleto y kind=instant ⇒ stalled con texto de incompleto',
    { comments: [TALLA_PRE, INFORME_SOLO_METRICAS], kind: 'instant' }, r => soloStall(r) && /informe incompleto/.test(stallTxt(r))],
  ['AP-161 (i) incompleto con un anterior vivo sobre el panel ⇒ no se evalúa (AP-160)',
    { comments: [TALLA_PRE, INFORME_SOLO_METRICAS], runs: [vivo(400)] }, nada],
];
BANCO.push(...BANCO_AP161);

// AP-171 (central#509, punto 6; caso (j) del ruling): un `informe-no-publicado`
// por panel por arm. Dos sesiones sin informe con un solo arm ⇒ un aviso; con un
// arm entre medias ⇒ dos. `stalled` se re-asegura siempre.
const AVISO = { body: '**claude-code · post-step de auditoría**: sin informe. Escalado vía `stalled`.\n\n<!-- informe-no-publicado -->' };
const ARM_HUMANO = { body: '@claude retoma la auditoría' };
const stallSinAviso = r => !r.rearm && r.stalled && !r.noPublicado && !r.published;
const BANCO_AP171 = [
  ['AP-171 (j) [re-arm, aviso] y otra sesión sin informe ⇒ stalled sin segundo aviso',
    { comments: [TALLA_PRE, REARM, AVISO] }, stallSinAviso],
  ['AP-171 (j-bis) [re-arm, aviso, arm humano] y otra sesión sin informe ⇒ segundo aviso',
    { comments: [TALLA_PRE, REARM, AVISO, ARM_HUMANO] }, soloStall],
  ['AP-171 (j-ter) kind=instant con aviso ya publicado tras el último arm ⇒ sin segundo aviso',
    { comments: [ARM_HUMANO, TALLA_PRE, AVISO], kind: 'instant' }, stallSinAviso],
];
BANCO.push(...BANCO_AP171);

const rojos = [];
for (const [nombre, input, ok] of BANCO) {
  let r;
  try { r = await caso(input); } catch (e) { rojos.push(`${nombre}: excepción ${e.message}`); continue; }
  if (!ok(r)) rojos.push(`${nombre}: obtenido ${JSON.stringify(r)}`);
}

// Cadena (crítica ronda 3 de #356): el comentario que el propio post-step deja
// NO cuenta como informe en la sesión siguiente.
try {
  // (f) instant ⇒ stalled; re-arm humano; la 2.ª sesión vive y muere sin informe ⇒ su re-arm automático.
  const d = await caso({ comments: [TALLA_PRE], kind: 'instant' });
  const tras = await caso({ comments: [TALLA_PRE, ...d.comments.map(body => ({ body }))] });
  if (!soloRearm(tras)) rojos.push(`(f) panel con [informe-no-publicado] y sin informe ⇒ debía re-armar (published=false): obtenido ${JSON.stringify(tras)}`);
  // (g) re-arm automático ⇒ la retoma muere sin informe ⇒ stalled, nunca auditoria-completa.
  const a = await caso({ comments: [TALLA_PRE] });
  const seg = await caso({ comments: [TALLA_PRE, ...a.comments.map(body => ({ body }))] });
  if (!soloStall(seg)) rojos.push(`(g) [talla-pre, re-arm del step] sin informe ⇒ debía stallear: obtenido ${JSON.stringify(seg)}`);
  // (h) tras el stall del 2.º fallo, un re-arm humano que muere sin informe sigue sin auditoria-completa.
  const ter = await caso({ comments: [TALLA_PRE, ...a.comments.map(body => ({ body })), ...seg.comments.map(body => ({ body }))] });
  if (ter.published || !ter.stalled) rojos.push(`(h) panel con [re-arm, informe-no-publicado] sin informe ⇒ debía stallear sin auditoria-completa: obtenido ${JSON.stringify(ter)}`);
  // AP-161 (g): ni el re-arm ni el `stalled` del camino «incompleto» casan el detector, y re-alimentados no publican.
  const inc = await caso({ comments: [TALLA_PRE, INFORME_SOLO_METRICAS] });
  const inc2 = await caso({ comments: [TALLA_PRE, INFORME_SOLO_METRICAS, ...inc.comments.map(body => ({ body }))] });
  if (!soloStall(inc2)) rojos.push(`AP-161 (g) [incompleto, re-arm del step] ⇒ debía stallear: obtenido ${JSON.stringify(inc2)}`);
  const inst = await caso({ comments: [TALLA_PRE, INFORME_SOLO_METRICAS], kind: 'instant' });
  const emitidos = [...d.comments, ...a.comments, ...seg.comments, ...inc.comments, ...inc2.comments, ...inst.comments];
  const fuga = emitidos.filter(casaDetector);
  if (fuga.length) rojos.push(`(i)/AP-161 (g) un comentario del post-step casa el detector: ${JSON.stringify(fuga)}`);
} catch (e) { rojos.push(`cadena: excepción ${e.message}`); }

// AP-171 (j) en cadena: dos sesiones sin informe tras un solo arm ⇒ un aviso en total.
try {
  const base = [TALLA_PRE, REARM];
  const s1 = await caso({ comments: base });
  const s2 = await caso({ comments: [...base, ...s1.comments.map(body => ({ body }))] });
  const avisos = [...s1.comments, ...s2.comments].filter(c => /<!--\s*informe-no-publicado\s*-->/.test(c)).length;
  if (avisos !== 1 || !s2.stalled) rojos.push(`AP-171 (j) cadena: dos sesiones y un arm debían dar 1 aviso: dieron ${avisos} (${JSON.stringify(s2)})`);
  const s3 = await caso({ comments: [...base, ...s1.comments.map(body => ({ body })), ARM_HUMANO] });
  if (!s3.noPublicado) rojos.push(`AP-171 (j) cadena: con un arm entre medias debía publicarse el segundo aviso (${JSON.stringify(s3)})`);
} catch (e) { rojos.push(`AP-171 (j) cadena: excepción ${e.message}`); }

// AP-160 (j): dos runs en el post-step a la vez sobre el mismo estado ⇒ exactamente uno actúa.
try {
  const actua = r => r.comments.length > 0 || r.labels.length > 0;
  // Con informe y el estado congelado (los dos siguen vivos durante todo el step).
  const dos = [vivo(PROPIO), vivo(600)];
  const comoAnterior = await caso({ comments: [TALLA_PRE, INFORME], runs: dos, runId: PROPIO });
  const comoPosterior = await caso({ comments: [TALLA_PRE, INFORME], runs: dos, runId: 600 });
  if ([comoAnterior, comoPosterior].filter(actua).length !== 1 || !comoAnterior.published) {
    rojos.push(`AP-160 (j) con informe: debía actuar solo el anterior: anterior=${JSON.stringify(comoAnterior)} posterior=${JSON.stringify(comoPosterior)}`);
  }
  // Sin informe: el posterior se abstiene y termina; el anterior lo espera y re-arma.
  const vivos = new Set([PROPIO, 600]);
  const estado = () => [...vivos].map(id => vivo(id));
  const post = await caso({ comments: [TALLA_PRE], runs: estado, runId: 600 });
  vivos.delete(600);
  const ant = await caso({ comments: [TALLA_PRE], runs: estado, runId: PROPIO });
  if (actua(post) || !soloRearm(ant)) {
    rojos.push(`AP-160 (j) sin informe: debía re-armar solo el anterior: posterior=${JSON.stringify(post)} anterior=${JSON.stringify(ant)}`);
  }
} catch (e) { rojos.push(`AP-160 (j): excepción ${e.message}`); }

if (rojos.length) { console.error('CHECK-AUDIT-POSTEP ROJO:'); rojos.forEach(e => console.error('  - ' + e)); process.exit(1); }
console.log(`check-audit-postep verde: ${BANCO.length} casos + 6 de cadena + 2 de concurrencia del post-step de auditoría (AP-127, AP-160, AP-161, AP-171).`);
