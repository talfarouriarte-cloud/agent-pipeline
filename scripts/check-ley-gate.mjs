#!/usr/bin/env node
// check-ley-gate — banco de la puerta de armado de ley (AP-150, central#471,
// ruling mensual 2026-12-01 posición 30). Ejecuta el módulo
// `vendored/scripts/ley-gate.cjs`, el gate EMBEBIDO real `check_critica` de
// `claude-code.yml` (para producir las retenciones del caso encadenado) y el
// step EMBEBIDO real `scan` de `watchdog.yml` (vuelta de `ley-pendiente`)
// contra una API de GitHub en memoria (cargador compartido de AP-105).
//
// Casos del ruling: (a)–(j) del módulo; (j2) costura textual de la copia en
// `check_critica`; (n)–(t) del Watchdog, con (q) encadenado gate → gate →
// Watchdog. Los casos (k)–(m) del step del gate viven en `check-critica.mjs`.
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync, mkdtempSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const L = require(resolve('vendored/scripts/ley-gate.cjs'));
const C = require(resolve('vendored/scripts/critica.cjs'));

let fallos = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };

const stepDe = (f, pred, nombre) => {
  const wf = yaml.load(readFileSync(f, 'utf8'));
  for (const job of Object.values(wf.jobs || {})) for (const st of job.steps || []) if (pred(st)) return st.with.script;
  console.error(`CHECK-LEY-GATE ROJO: step ${nombre} no encontrado`); process.exit(1);
};
const gateSrc = stepDe('.github/workflows/claude-code.yml', (s) => s.id === 'check_critica', 'check_critica');
const scanSrc = stepDe('.github/workflows/watchdog.yml', (s) => s.id === 'scan', 'scan');
const gate = cargarStep(gateSrc, 'check_critica');
const scan = cargarStep(scanSrc, 'scan');

const CFG = { ley: { dir: 'docs/decisions/ley', desde: 374 } };
const TEMA = (cuerpo) => `# Tema\n\n## Reglas\n\n${cuerpo}\n`;
const DUDAS = '# Tema\n\n## Reglas\n\n- regla vieja (ADR-300)\n\n## Dudas abiertas\n\n- ¿encaja ADR-380?\n\n### Sub\n\n- ADR-381 sigue en dudas\n';

// ── (a)–(h) decidir / adrsCitados / recogido ─────────────────────────────────
{
  const d = (o) => L.decidir({ labels: ['cambia-calculo'], cfgLey: CFG.ley, citados: [380], recogidos: [], prAbierto: false, ...o });
  check(d({ cfgLey: null }).arma === true, '(a) sin clave ley ⇒ arma');
  check(d({ recogidos: [380] }).arma === true, '(b) cambia-calculo + ADR recogido ⇒ arma');
  const c = d({});
  check(c.arma === false && c.faltan.join() === 'ADR-380', '(c) cambia-calculo + ADR no recogido ⇒ no arma, faltan=[ADR-380]');
  check(d({ labels: [] }).arma === true, '(d) sin cambia-calculo ⇒ arma');
  const fDudas = [{ nombre: 'temas/motor.md', texto: DUDAS }];
  check(L.recogido(380, fDudas) === false && L.recogido(381, fDudas) === false && L.recogido(300, fDudas) === true,
    '(e) ADR solo en «Dudas abiertas» (y en su subsección) no cuenta; fuera sí');
  check(d({ recogidos: [380].filter((n) => L.recogido(n, fDudas)) }).arma === false, '(e) solo en «Dudas abiertas» ⇒ no arma');
  const fDudasYSig = [{ nombre: 'temas/m.md', texto: '## Dudas abiertas\n\n- ADR-380\n\n## Reglas\n\n- ahora sí (ADR-380)\n' }];
  check(L.recogido(380, fDudasYSig) === true, '(e) la sección de dudas termina en el siguiente encabezado de nivel igual');
  check(L.recogido(380, [{ nombre: 'derogaciones.md', texto: '## Dudas abiertas\n- ADR-380 deroga X\n' }]) === true, '(e) derogaciones.md cuenta entero');
  check(L.adrsCitados('Implementa ADR-373 y ADR-374; ver ADR-0380\n<!-- epic-audit: ADR-374, #1-#3 -->', 374).join() === '374,380', '(f) ADR < desde no cuenta; deduplicados y ordenados');
  check(L.recogido(38, [{ nombre: 'temas/x.md', texto: TEMA('- regla (ADR-380)') }]) === false, '(f) ADR-38 no casa con ADR-380');
  check(d({ prAbierto: true }).arma === true, '(g) prAbierto ⇒ arma');
  const citR = L.adrsCitados('Rectifica ADR-380·R·2', 374);
  check(citR.join() === '380' && L.recogido(380, [{ nombre: 'temas/x.md', texto: TEMA('- regla (ADR-380·R·2)') }]) === true
    && d({ citados: citR, recogidos: [380] }).arma === true, '(h) ADR-380·R·2 citado y recogido como ADR-380 ⇒ arma');
}

// ── (i) / (j) comentario y deduplicación ─────────────────────────────────────
{
  const t = L.comentarioRetencion(['ADR-380', 'ADR-381'], 'arm-de-cola');
  const lineas = t.split('\n');
  check(lineas.includes('<!-- ley-gate: ADR-380 ADR-381 -->') && lineas.includes('<!-- arm-retenido: arm-de-cola -->') && /puerta de ley \(ADR-373 D31\)/.test(t),
    '(i) comentarioRetencion: cada marcador en su propia línea');
  const ret = C.armRetenido([{ body: '@claude', author_association: 'OWNER' }, { body: t, author_association: 'OWNER' }]);
  check(ret && ret.origen === 'arm-de-cola', '(i) critica.armRetenido reconoce la retención de la puerta');
  const m = L.marcadoresDe(t);
  check(m.faltan.join() === 'ADR-380,ADR-381' && m.origen === 'arm-de-cola', '(i) marcadoresDe lee faltantes y origen');
  const previo = [{ body: t, author_association: 'OWNER' }];
  const solo = L.comentarioRetencion(['ADR-381', 'ADR-380'], 'manual', L.leyTextoCompleto(previo, ['ADR-381', 'ADR-380']));
  check(!/puerta de ley/.test(solo) && /^<!-- arm-retenido: manual -->$/m.test(solo) && /^<!-- ley-gate: /m.test(solo),
    '(j) mismo conjunto ⇒ comentario solo con los marcadores (con arm-retenido)');
  check(L.leyTextoCompleto(previo, ['ADR-380']) === true, '(j) conjunto distinto ⇒ comentario completo');
  check(L.leyTextoCompleto([{ body: t, author_association: 'NONE' }], ['ADR-380', 'ADR-381']) === true, '(j) un ley-gate de autor no TRUSTED no deduplica');
  const re = L.textoReemisionLey('watchdog-rearm');
  check(C.esArm(re) && /^<!-- watchdog-rearm -->$/m.test(re) && /^<!-- arm-reemitido: watchdog-rearm -->$/m.test(re) && !C.cuentaComoRearm(re) && C.origenArm(re) === 'watchdog-rearm',
    'textoReemisionLey: formato de critica.textoReemision, no gasta cap de re-arms');
}

// ── (j2) costura de la copia literal ─────────────────────────────────────────
{
  const mod = readFileSync('vendored/scripts/ley-gate.cjs', 'utf8');
  const tramo = (t) => { const a = t.indexOf('// ── ley-gate-copia:inicio'); const b = t.indexOf('// ── ley-gate-copia:fin ──'); return a >= 0 && b > a ? t.slice(a, b) : null; };
  check(tramo(mod) && tramo(mod) === tramo(gateSrc), '(j2) la sección ley-gate-copia de check_critica es literal a la de ley-gate.cjs');
  const iGate = gateSrc.indexOf('const ex = exencionGate('); const iLey = gateSrc.indexOf('await leyEvaluar(');
  check(iGate > 0 && iLey > iGate, '(j2) la puerta se evalúa después de la decisión de crítica');
  check(/\.cola-central\/vendored\/scripts\/ley-gate\.cjs/.test(scanSrc) && /LEY\.leyEvaluar\(/.test(scanSrc) && /CRITL\.armRetenido\(/.test(scanSrc),
    '(j2) el Watchdog carga ley-gate.cjs y usa leyEvaluar y armRetenido');
}

// ── Mundo compartido gate + Watchdog ─────────────────────────────────────────
const HACE = (min) => new Date(Date.now() - min * 60000).toISOString();
const b64 = (s) => Buffer.from(s).toString('base64');
function mundo({ n = 90, labels = ['cambia-calculo', 'critica:lgtm'], body = 'Implementa ADR-380.', comentarios = [], ley = {}, prs = [] } = {}) {
  const w = { n, issue: { number: n, title: `Issue ${n}`, body, labels: [...labels], created_at: HACE(600), updated_at: HACE(120) },
    comentarios: [...comentarios], ley: { 'temas/motor.md': TEMA('- regla (ADR-300)'), ...ley }, prs, fallaContent: false,
    añadidas: [], quitadas: [], fetches: [], notices: [], warnings: [], outputs: {} };
  return w;
}
let nid = 1;
const com = (body, extra = {}) => ({ id: nid++, body, author_association: 'OWNER', user: { login: 'talfarouriarte-cloud' }, created_at: HACE(100), ...extra });
const err = (status) => Object.assign(new Error(String(status)), { status });
const getContent = (w) => async (p) => {
  if (w.fallaContent) throw err(500);
  if (p.path === 'adr-lint.config.json') return { data: { content: b64(JSON.stringify(CFG)), encoding: 'base64' } };
  const pre = `${CFG.ley.dir}/`;
  if (p.path === `${pre}temas`) return { data: Object.keys(w.ley).filter((k) => k.startsWith('temas/')).map((k) => ({ type: 'file', name: k.slice(6) })) };
  const k = p.path.slice(pre.length);
  if (p.path.startsWith(pre) && k in w.ley) return { data: { content: b64(w.ley[k]), encoding: 'base64' } };
  throw err(404);
};
const issueApi = (w) => ({
  listComments: async () => ({ data: w.comentarios }),
  addLabels: async (p) => { for (const l of p.labels) if (!w.issue.labels.includes(l)) w.issue.labels.push(l); w.añadidas.push(...p.labels); return { data: [] }; },
  removeLabel: async (p) => { if (!w.issue.labels.includes(p.name)) throw err(404); w.issue.labels = w.issue.labels.filter((l) => l !== p.name); w.quitadas.push(p.name); return { data: [] }; },
  createComment: async (p) => { w.comentarios.push(com(p.body)); return { data: {} }; },
});

async function correrGate(w, armBody) {
  const out = {};
  const github = { paginate: async (fn, p) => (await fn(p)).data,
    rest: { issues: issueApi(w), repos: { getContent: getContent(w) }, pulls: { list: async () => ({ data: w.prs }) } } };
  const core = { setOutput: (k, v) => { out[k] = String(v); }, notice() {}, warning: (m) => w.warnings.push(m), info() {} };
  w.comentarios.push(com(armBody));
  await gate({ github, context: { repo: { owner: 'o', repo: 'r' },
    payload: { issue: { number: w.n, title: w.issue.title, body: w.issue.body, labels: w.issue.labels.map((name) => ({ name })) }, comment: { body: armBody } } }, core });
  return out;
}

// Doble del scan (patrón de check-watchdog-gate0.mjs): lo no doblado devuelve vacío.
const WS = mkdtempSync(join(tmpdir(), 'ley-ws-'));
symlinkSync(process.cwd(), join(WS, '.cola-central'));
const ENV = { GITHUB_WORKSPACE: WS, STATUS_TOKEN: 'x', ARM_PAT: 'x', IN_CREATOR_WF: 'Claude Code', IN_REVIEWER_WF: 'Opus Reviewer', IN_CI_WF: 'CI',
  IN_EPIC_MERGE_WF: 'Epic merge', IN_EXTRA_WFS: '', IN_LOOKBACK_MIN: '45', IN_SKIP_LABELS: 'human-needed,pause-agents', IN_AUTOMERGE: 'true', IN_DEFAULT_BRANCH: 'main' };
async function correrScan(w, { inFlight = true } = {}) {
  const enVuelo = { id: 500, name: 'Claude Code', status: 'in_progress', created_at: HACE(1) };
  const iss = () => ({ ...w.issue, labels: w.issue.labels.map((name) => ({ name })) });
  const conocidos = {
    pulls: { list: async () => ({ data: w.prs }), get: async (p) => ({ data: { number: p.pull_number, draft: false, mergeable_state: 'clean' } }) },
    repos: { getContent: getContent(w) },
    issues: { ...issueApi(w),
      get: async (p) => { if (p.issue_number !== w.n) throw err(404); return { data: { state: 'open', ...iss() } }; },
      listForRepo: async (p) => ({ data: [iss()].filter((i) => !p.labels || p.labels.split(',').every((x) => i.labels.some((l) => l.name === x))) }),
      createComment: async (p) => { w.comentarios.push(com(p.body, { user: { login: 'github-actions[bot]' }, author_association: 'NONE' })); return { data: {} }; } },
    actions: { listWorkflowRunsForRepo: async (p) => ({ data: { workflow_runs: inFlight && p.status === 'in_progress' ? [enVuelo] : [] } }),
      listJobsForWorkflowRun: async () => ({ data: { total_count: 1, jobs: [] } }), reRunWorkflowFailedJobs: async () => ({}) },
  };
  const vacio = async () => ({ data: [] });
  const rest = new Proxy({}, { get: (_, ns) => new Proxy({}, { get: (_, m) => (conocidos[ns] && conocidos[ns][m]) || vacio }) });
  const github = { rest, graphql: async () => ({}), paginate: async (fn, p) => { const r = await fn(p); return Array.isArray(r.data) ? r.data : (r.data && (r.data.workflow_runs || r.data.items)) || []; } };
  const fetch = async (url, o = {}) => {
    w.fetches.push(`${o.method || 'GET'} ${url}`);
    if ((o.method || 'GET') === 'POST' && /\/comments$/.test(url)) w.comentarios.push(com(JSON.parse(o.body).body));
    return { ok: true, status: 200, json: async () => ([]), text: async () => '' };
  };
  const core = { setOutput: (k, v) => { w.outputs[k] = String(v); }, notice: (m) => w.notices.push(String(m)), warning: (m) => w.warnings.push(String(m)), info() {} };
  await scan({ github, context: { repo: { owner: 'o', repo: 'r' }, eventName: 'schedule', payload: {}, runId: 1 }, core }, { env: ENV, globales: { fetch } });
  return w;
}
const reemitidos = (w) => w.comentarios.filter((c) => /<!-- ley-gate-reemitido -->/.test(c.body));
const retenido = (origen) => com(L.comentarioRetencion(['ADR-380'], origen));
const anomalias = (w) => JSON.parse(w.outputs.anomalies || '[]');

// ── (n)–(t) Watchdog ─────────────────────────────────────────────────────────
{
  // (n) la ley ya recoge el ADR ⇒ label fuera y arm re-emitido.
  let w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], comentarios: [com('@claude\n<!-- arm-de-cola -->'), retenido('arm-de-cola')],
    ley: { 'temas/motor.md': TEMA('- regla nueva (ADR-380)') } });
  await correrScan(w);
  const re = reemitidos(w);
  check(re.length === 1 && /^<!-- arm-de-cola -->$/m.test(re[0].body) && /^<!-- arm-reemitido: arm-de-cola -->$/m.test(re[0].body) && C.esArm(re[0].body)
    && !w.issue.labels.includes('ley-pendiente'), '(n) ley-pendiente con el ADR en la ley ⇒ label fuera y un arm re-emitido con su origen');

  // (o) sin el ADR ⇒ nada, sin sesión.
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], comentarios: [com('@claude'), retenido('manual')] });
  await correrScan(w);
  check(reemitidos(w).length === 0 && w.issue.labels.includes('ley-pendiente') && w.fetches.length === 0
    && !anomalias(w).some((a) => a.number === 90), '(o) la ley aún no recoge el ADR ⇒ nada (ni arm, ni label fuera, ni anomalía)');

  // (p) issue-armed-no-pr cede ante ley-pendiente (control sin la label).
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], comentarios: [com('@claude', { created_at: HACE(120) }), retenido('manual')] });
  await correrScan(w, { inFlight: false });
  const ctl = mundo({ labels: ['cambia-calculo', 'critica:lgtm'], comentarios: [com('@claude', { created_at: HACE(120) })] });
  await correrScan(ctl, { inFlight: false });
  check(!anomalias(w).some((a) => a.type === 'issue-armed-no-pr' && a.number === 90) && anomalias(ctl).some((a) => a.type === 'issue-armed-no-pr' && a.number === 90),
    '(p) issue-armed-no-pr no toma un issue con ley-pendiente (el control sin label sí)');

  // (q) encadenado: retención → segundo arm del mismo conjunto → la ley aterriza → un arm.
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm'] });
  const o1 = await correrGate(w, '@claude arranca');
  const o2 = await correrGate(w, '@claude re-ping del Architect');
  const rets = w.comentarios.filter((c) => L.marcadoresDe(c.body).faltan);
  check(o1.blocked === 'true' && o2.blocked === 'true' && rets.length === 2 && /puerta de ley/.test(rets[0].body) && !/puerta de ley/.test(rets[1].body)
    && rets.every((c) => /^<!-- arm-retenido: manual -->$/m.test(c.body)), '(q) dos retenciones del mismo conjunto: texto una vez, arm-retenido en las dos');
  w.ley['temas/motor.md'] = TEMA('- regla nueva (ADR-380)');
  await correrScan(w);
  await correrScan(w);
  check(reemitidos(w).length === 1 && !w.issue.labels.includes('ley-pendiente'), '(q) la ley aterriza ⇒ el Watchdog re-emite exactamente un arm y quita la label');
  const o3 = await correrGate(w, reemitidos(w)[0].body);
  check(o3.blocked === 'false', '(q) el arm re-emitido pasa el gate');

  // (r) ley recogida sin arm-retenido vigente ⇒ label fuera, sin arm.
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], comentarios: [com('@claude'), retenido('manual'), com('@claude otra vez')],
    ley: { 'temas/motor.md': TEMA('- (ADR-380)') } });
  await correrScan(w);
  check(reemitidos(w).length === 0 && w.fetches.length === 0 && !w.issue.labels.includes('ley-pendiente'), '(r) ley recogida sin arm-retenido vigente ⇒ label fuera, sin arm');

  // (s) hold vivo ⇒ nada y la label se queda.
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente', 'pausa-cola'], comentarios: [com('@claude'), retenido('manual')],
    ley: { 'temas/motor.md': TEMA('- (ADR-380)') } });
  await correrScan(w);
  check(reemitidos(w).length === 0 && w.issue.labels.includes('ley-pendiente'), '(s) hold (pausa-cola) ⇒ nada, ley-pendiente se queda');

  // (t) fallo de lectura ⇒ nada.
  w = mundo({ labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], comentarios: [com('@claude'), retenido('manual')], ley: { 'temas/motor.md': TEMA('- (ADR-380)') } });
  w.fallaContent = true;
  await correrScan(w);
  check(reemitidos(w).length === 0 && w.issue.labels.includes('ley-pendiente') && w.warnings.some((m) => /ley-pendiente, lectura fallida/.test(m)),
    '(t) fallo de lectura en el Watchdog ⇒ nada en este tick, con warning');
}

if (fallos) { console.error(`CHECK-LEY-GATE ROJO: ${fallos} caso(s).`); process.exit(1); }
console.log('check-ley-gate verde.');
