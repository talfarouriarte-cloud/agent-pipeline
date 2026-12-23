#!/usr/bin/env node
// check-credencial-claude — banco de AP-171 (central#509; enmienda AP-091):
// preflight de la credencial de Claude del modo activo, escalada
// `pipeline-credential-ausente`, retenidos `credencial-retenido`, recuperación
// `credencial-rearm` desde el Creator y desde el `detect` del Watchdog, y la
// etapa architect que termina en success sin sesión.
//
// Como `check-liveness-belts.mjs`, EXTRAE el `script:` real de cada step por
// nombre y lo ejecuta contra un doble de la API (el preflight escribe con el
// PAT por `fetch`; la recuperación, con el cliente `github` del step). Las
// costuras que el doble no ve van textuales: el `if` del post-step de
// auditoría, los gates de la etapa architect, el orden del step de
// recuperación y la ausencia de `require(` en el primer step del job.
//
// Casos del ruling: (a)–(l), con (h′) y (h″). Cuelga del piggyback de
// `check-embedded-js.mjs`.
import { readFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const fallos = [];
let casos = 0;
const j = x => JSON.stringify(x);
async function caso(nombre, f) {
  casos++;
  try { const r = await f(); if (r !== true) fallos.push(`${nombre}: ${r}`); }
  catch (e) { fallos.push(`${nombre}: lanzó ${e.message}`); }
}
const check = (nombre, ok) => { casos++; if (!ok) fallos.push(nombre); };

const CC = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
const WD = yaml.load(readFileSync('.github/workflows/watchdog.yml', 'utf8'));
const pasos = (doc, job) => (doc.jobs[job] || {}).steps || [];
const paso = (doc, job, name) => {
  const st = pasos(doc, job).find(s => s.name === name);
  if (!st) throw new Error(`step «${name}» no encontrado en job ${job}`);
  return st;
};

const PRE = 'Preflight de credencial (fail-fast, AP-091)';
const REC = 'Recuperar lo retenido por credencial de Claude ausente (AP-171)';
const ARCH = 'Preflight de la credencial de Claude (AP-171)';
const MOD = 'Módulos vendored del central (cola-prioridad)';
const AUDIT = 'Materializar auditoria-completa (post-step determinista)';

const preC = paso(CC, 'claude', PRE), preD = paso(WD, 'detect', PRE);
const recC = paso(CC, 'claude', REC), recD = paso(WD, 'detect', REC);
const archS = paso(WD, 'architect', ARCH);
const M = require('../vendored/scripts/credencial-claude.cjs');

// ── Costuras estáticas ───────────────────────────────────────────────────────
check('costura: scripts/credencial-claude.cjs idéntico a vendored/scripts/credencial-claude.cjs',
  readFileSync('scripts/credencial-claude.cjs', 'utf8') === readFileSync('vendored/scripts/credencial-claude.cjs', 'utf8'));
check('costura: el preflight de claude-code.yml y el de detect siguen IDÉNTICOS', preC.with.script === preD.with.script);
check('costura: el step de recuperación de claude-code.yml y el de detect son IDÉNTICOS', recC.with.script === recD.with.script);
check('costura: solo el Creator activa la comprobación (`PREFLIGHT_CLAUDE_CHECK`)',
  (preC.env || {}).PREFLIGHT_CLAUDE_CHECK === 'true' && !('PREFLIGHT_CLAUDE_CHECK' in (preD.env || {})));
const EXPR_MODO = "${{ vars.PIPELINE_CLAUDE_AUTH == 'api' && 'api' || 'max' }}";
check('costura: el modo se calcula con la expresión del switch de la action (Creator, recuperación ×2, architect)',
  preC.env.PREFLIGHT_CLAUDE_MODE === EXPR_MODO && recC.env.CRED_CLAUDE_MODE === EXPR_MODO
  && recD.env.CRED_CLAUDE_MODE === EXPR_MODO && archS.env.CRED_CLAUDE_MODE === EXPR_MODO);
for (const [f, job, ids] of [['claude-code.yml', 'claude', ['creator']], ['watchdog.yml', 'architect', ['architect']]]) {
  const doc = f === 'claude-code.yml' ? CC : WD;
  const st = pasos(doc, job).find(s => s.id === ids[0]);
  const w = (st && st.with) || {};
  check(`costura: ${f} job ${job} — el switch de la action sigue siendo api⇒ANTHROPIC_API_KEY, si no ⇒ CLAUDE_CODE_OAUTH_TOKEN`,
    /vars\.PIPELINE_CLAUDE_AUTH == 'api' && secrets\.ANTHROPIC_API_KEY/.test(w.anthropic_api_key || '')
    && /vars\.PIPELINE_CLAUDE_AUTH != 'api' && secrets\.CLAUDE_CODE_OAUTH_TOKEN/.test(w.claude_code_oauth_token || ''));
}
// (d) el post-step de auditoría se gatea con `dead`.
check('(d) el `if` del post-step de auditoría contiene `steps.preflight.outputs.dead != \'true\'`',
  /steps\.preflight\.outputs\.dead\s*!=\s*'true'/.test(String(paso(CC, 'claude', AUDIT).if || '')));
// (l) recuperación tras «Módulos vendored del central»; primer step sin `require(`.
{
  const ps = pasos(CC, 'claude');
  const iMod = ps.findIndex(s => s.name === MOD), iRec = ps.findIndex(s => s.name === REC);
  check(`(l) el step de recuperación va INMEDIATAMENTE después de «${MOD}» (mod=${iMod}, rec=${iRec})`, iMod >= 0 && iRec === iMod + 1);
  check('(l) el primer step del job del Creator es el preflight y no contiene `require(`', ps[0].name === PRE && !/require\(/.test(ps[0].with.script));
  check('(l) la recuperación se gatea con `dead` y escribe con el PAT',
    /steps\.preflight\.outputs\.dead\s*!=\s*'true'/.test(String(recC.if || '')) && /secrets\.REVIEWER_GITHUB_TOKEN/.test(recC.with['github-token'] || '')
    && /secrets\.REVIEWER_GITHUB_TOKEN/.test(recD.with['github-token'] || ''));
  const pd = pasos(WD, 'detect');
  const iModD = pd.findIndex(s => s.path === undefined && /^Módulos vendored del central/.test(s.name || ''));
  check('(h″) costura: en `detect`, la recuperación va después del checkout de `.cola-central` y gateada por `dead`',
    iModD >= 0 && pd.findIndex(s => s.name === REC) > iModD && /steps\.preflight\.outputs\.dead\s*!=\s*'true'/.test(String(recD.if || '')));
}
// (i) etapa architect: la action y TODOS los steps posteriores llevan el gate.
{
  const ps = pasos(WD, 'architect');
  const iA = ps.findIndex(s => s.name === ARCH), iRun = ps.findIndex(s => s.id === 'architect');
  const G = /steps\.cred_claude\.outputs\.dead\s*!=\s*'true'/;
  check(`(i) el step ${ARCH} (id cred_claude) va antes de la action`, iA >= 0 && archS.id === 'cred_claude' && iA < iRun);
  const sin = ps.slice(iRun).filter(s => !G.test(String(s.if || ''))).map(s => s.name);
  check(`(i) la action y los post-steps llevan \`steps.cred_claude.outputs.dead != 'true'\` (sin gate: ${j(sin)})`, sin.length === 0);
  check('(i) la comprobación de architect no aborta el job (sin setFailed)', !/setFailed/.test(archS.with.script));
}
// (k) costura con la cola mensual: el cuerpo del re-arm es el del arm de self-mensual-queue.yml.
{
  const q = readFileSync('.github/workflows/self-mensual-queue.yml', 'utf8');
  const arm = /const ARM = '([^']+)'/.exec(q);
  const cuerpo = M.cuerpoMensual(509);
  const primera = cuerpo.split('\n')[0].replace('#509', '#${next.n}');
  check('(k) costura: el re-arm mensual lleva la constante `ARM` de self-mensual-queue.yml', !!arm && cuerpo.includes(arm[1]));
  // En el YAML la línea vive dentro de un template literal: sus backticks van escapados.
  check('(k) costura: la primera línea del re-arm mensual es la del arm de self-mensual-queue.yml', q.includes(primera.replace(/`/g, '\\`')));
}

// ── Doble para el preflight (escritura por `fetch` con el PAT) ───────────────
function doblePre({ rate = 200, issues = [], comments = {}, falla = null } = {}) {
  const log = { outputs: {}, failed: null, warnings: [], created: [], commented: [], llamadas: [] };
  const fetch = async (url, o = {}) => {
    const method = o.method || 'GET';
    const path = url.replace(/^https:\/\/api\.github\.com(\/repos\/o\/r)?/, '');
    log.llamadas.push(`${method} ${path}`);
    if (path === '/rate_limit') return { status: rate, ok: rate === 200, json: async () => ({}) };
    if (falla && falla.test(`${method} ${path}`)) return { status: 502, ok: false, json: async () => ({}) };
    const body = o.body ? JSON.parse(o.body) : null;
    let data;
    if (method === 'GET' && path.startsWith('/issues?')) data = issues;
    else if (method === 'GET' && /^\/issues\/\d+\/comments/.test(path)) data = comments[Number(path.split('/')[2])] || [];
    else if (method === 'POST' && path === '/issues') { log.created.push(body); data = { number: 9000 + log.created.length }; }
    else if (method === 'POST' && /^\/issues\/\d+\/comments$/.test(path)) { log.commented.push({ n: Number(path.split('/')[2]), ...body }); data = {}; }
    else throw new Error(`doble: llamada inesperada ${method} ${path}`);
    return { status: 200, ok: true, json: async () => data };
  };
  const core = { info() {}, notice() {}, warning: m => log.warnings.push(String(m)), setOutput: (k, v) => { log.outputs[k] = String(v); }, setFailed: m => { log.failed = String(m); } };
  return { fetch, core, log, github: { paginate: async () => [], rest: { issues: {} } } };
}
async function correrPre(env, d) {
  const context = { repo: { owner: 'o', repo: 'r' }, runId: 1, eventName: 'issue_comment', payload: {} };
  await cargarStep(preC.with.script, PRE)({ github: d.github, context, core: d.core }, { env: { PREFLIGHT_PAT: 'p', PREFLIGHT_ROLE: 'creator', PREFLIGHT_WAIT_MS: '1', ...env }, globales: { fetch: d.fetch } });
  return d.log;
}
const AUS = '<!-- pipeline-credential-ausente -->';
const anclado = (txt, m) => new RegExp('^[ \\t]*' + m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[ \\t]*$', 'm').test(txt || '');
const ENV_API_SIN_KEY = { PREFLIGHT_CLAUDE_CHECK: 'true', PREFLIGHT_CLAUDE_MODE: 'api', PREFLIGHT_ANTHROPIC_API_KEY: '', PREFLIGHT_CLAUDE_CODE_OAUTH_TOKEN: 'tok', PREFLIGHT_ITEM: '42' };
const ESC = (extra = '') => ({ number: 70, body: `escalada\n\n${AUS}${extra}` });
const RET = (n, assoc = 'OWNER') => ({ author_association: assoc, body: `Retenido: #${n}\n\n<!-- credencial-retenido: #${n} -->` });
const REA = n => ({ author_association: 'OWNER', body: `#${n} re-armado\n\n<!-- credencial-rearm: #${n} -->` });

await caso('(a) modo api, key vacía ⇒ dead=true, setFailed, crea la escalada y anota credencial-retenido', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre());
  const c = l.created[0];
  return (l.outputs.dead === 'true' && !!l.failed && l.created.length === 1 && c.labels.includes('human-needed')
    && /Credencial de Claude ausente \(modo api\)/.test(c.title) && anclado(c.body, AUS) && /ANTHROPIC_API_KEY/.test(c.body)
    && !/watchdog-heartbeat-escalation/.test(c.body)
    && l.commented.length === 1 && l.commented[0].n === 9001 && anclado(l.commented[0].body, '<!-- credencial-retenido: #42 -->')) || j(l);
});
await caso('(b) segundo job con la escalada abierta ⇒ no crea otra; anota su N', async () => {
  const l = await correrPre({ ...ENV_API_SIN_KEY, PREFLIGHT_ITEM: '43' }, doblePre({ issues: [ESC()], comments: { 70: [RET(42)] } }));
  return (l.outputs.dead === 'true' && !l.created.length && l.commented.length === 1 && l.commented[0].n === 70
    && anclado(l.commented[0].body, '<!-- credencial-retenido: #43 -->')) || j(l);
});
await caso('(b-bis) mismo N ya retenido ⇒ ni escalada ni anotación nuevas (una vez por N)', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ issues: [ESC()], comments: { 70: [RET(42)] } }));
  return (l.outputs.dead === 'true' && !l.created.length && !l.commented.length) || j(l);
});
await caso('(b-ter) N re-armado antes y retenido otra vez ⇒ se anota de nuevo', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ issues: [ESC()], comments: { 70: [RET(42), REA(42)] } }));
  return (l.commented.length === 1 && anclado(l.commented[0].body, '<!-- credencial-retenido: #42 -->')) || j(l);
});
await caso('(b-quater) marcador CITADO en otro human-needed no cuenta como escalada (anclado, central#212)', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ issues: [{ number: 71, body: 'cita: `<!-- pipeline-credential-ausente -->` en prosa' }] }));
  return l.created.length === 1 || j(l);
});
await caso('(c) modo max (variable ausente), token presente y key vacía ⇒ pasa', async () => {
  const l = await correrPre({ ...ENV_API_SIN_KEY, PREFLIGHT_CLAUDE_MODE: '' }, doblePre());
  return (l.outputs.dead === 'false' && !l.failed && !l.created.length && l.llamadas.every(x => x === 'GET /rate_limit')) || j(l);
});
await caso('(c-bis) modo max con token vacío ⇒ aborta nombrando CLAUDE_CODE_OAUTH_TOKEN', async () => {
  const l = await correrPre({ ...ENV_API_SIN_KEY, PREFLIGHT_CLAUDE_MODE: 'max', PREFLIGHT_CLAUDE_CODE_OAUTH_TOKEN: '' }, doblePre());
  return (l.outputs.dead === 'true' && /CLAUDE_CODE_OAUTH_TOKEN/.test(l.failed) && /modo max/.test(l.created[0].title)) || j(l);
});
await caso('(c-ter) modo api con key presente ⇒ pasa, sin llamar a la API', async () => {
  const l = await correrPre({ ...ENV_API_SIN_KEY, PREFLIGHT_ANTHROPIC_API_KEY: 'k' }, doblePre());
  return (l.outputs.dead === 'false' && !l.failed && l.llamadas.length === 1) || j(l);
});
await caso('(c-quater) sin PREFLIGHT_CLAUDE_CHECK (copia del detect) ⇒ no comprueba aunque el secreto esté vacío', async () => {
  const { PREFLIGHT_CLAUDE_CHECK, ...env } = ENV_API_SIN_KEY;
  const l = await correrPre(env, doblePre());
  return (l.outputs.dead === 'false' && !l.failed) || j(l);
});
await caso('(h) key vacía y la creación de la escalada lanza ⇒ dead=true, setFailed y warning (aborto firme)', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ falla: /^POST \/issues$/ }));
  return (l.outputs.dead === 'true' && !!l.failed && l.warnings.some(w => /el aborto sigue en pie/.test(w))) || j(l);
});
await caso('(h-bis) key vacía y la búsqueda de la escalada lanza ⇒ dead=true igual', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ falla: /^GET \/issues\?/ }));
  return (l.outputs.dead === 'true' && !!l.failed && l.warnings.length === 1 && !l.created.length) || j(l);
});
await caso('(h-ter) key vacía y la anotación del retenido lanza ⇒ dead=true, escalada creada, warning', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ falla: /^POST \/issues\/\d+\/comments$/ }));
  return (l.outputs.dead === 'true' && !!l.failed && l.created.length === 1 && l.warnings.some(w => /aborto sigue/.test(w))) || j(l);
});
await caso('PAT 401 ⇒ camino AP-091 intacto; la credencial de Claude no se evalúa', async () => {
  const l = await correrPre(ENV_API_SIN_KEY, doblePre({ rate: 401 }));
  return (l.outputs.dead === 'true' && /PAT del pipeline inválido/.test(l.failed) && !l.llamadas.some(x => /^(GET|POST) \/issues/.test(x))) || j(l);
});

// ── Doble para la recuperación (cliente `github` del step, con el PAT) ───────
function dobleRec({ issues = [], comments = {}, items = {}, throwOn = null, falla = null } = {}) {
  const log = { comentados: [], cerrados: [], warnings: [], notices: [] };
  const lanza = n => { if (throwOn === n) throw new Error(`API caída (${n})`); };
  const github = {
    paginate: async (fn, p) => (await fn(p)).data,
    rest: { issues: {
      listForRepo: async () => { lanza('listForRepo'); return { data: issues }; },
      listComments: async p => { lanza('listComments'); return { data: comments[p.issue_number] || [] }; },
      get: async p => ({ data: items[p.issue_number] || { state: 'open', labels: [] } }),
      createComment: async p => {
        if (falla && falla(p)) throw new Error(`createComment #${p.issue_number} 502`);
        log.comentados.push({ n: p.issue_number, body: p.body }); return { data: {} };
      },
      update: async p => { log.cerrados.push(p.issue_number); return { data: {} }; },
    } },
  };
  const core = { info() {}, notice: m => log.notices.push(String(m)), warning: m => log.warnings.push(String(m)), setOutput() {}, setFailed: m => { log.failed = m; } };
  return { github, core, log };
}
const WS = process.cwd();
async function correrRec(step, env, d, ws = WS) {
  const context = { repo: { owner: 'o', repo: 'r' }, runId: 1, payload: {} };
  await cargarStep(step.with.script, REC)({ github: d.github, context, core: d.core },
    { env: { GITHUB_WORKSPACE: ws, CRED_CLAUDE_MODE: 'api', CRED_ANTHROPIC_API_KEY: 'k', CRED_CLAUDE_CODE_OAUTH_TOKEN: '', CRED_ORIGEN: 'creator', CRED_PROPIO: '', ...env } });
  return d.log;
}
const rearmEn = (l, n) => l.comentados.filter(c => c.n === n && /^@claude\b/.test(c.body));
const anotados = l => l.comentados.filter(c => c.n === 70 && /<!-- credencial-rearm: #\d+ -->/.test(c.body)).map(c => Number(/#(\d+) -->/.exec(c.body)[1]));

await caso('(e) comprobación verde con escalada abierta y dos retenidos ⇒ dos re-arms, dos credencial-rearm, escalada cerrada', async () => {
  const l = await correrRec(recC, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(42), RET(43)] } }));
  return (rearmEn(l, 42).length === 1 && rearmEn(l, 43).length === 1 && j(anotados(l)) === j([42, 43]) && j(l.cerrados) === j([70])
    && rearmEn(l, 42)[0].body.includes(M.RETOMA) && !/audit-rearm-auto/.test(rearmEn(l, 42)[0].body)) || j(l);
});
await caso('(f) uno de los retenidos es el ítem del propio run ⇒ un re-arm, ambos anotados, escalada cerrada', async () => {
  const l = await correrRec(recC, { CRED_PROPIO: '42' }, dobleRec({ issues: [ESC()], comments: { 70: [RET(42), RET(43)] } }));
  return (rearmEn(l, 42).length === 0 && rearmEn(l, 43).length === 1 && j(anotados(l)) === j([42, 43]) && j(l.cerrados) === j([70])) || j(l);
});
await caso('(g) re-ejecución con credencial-rearm ya anotado ⇒ ningún re-arm (cierra la escalada)', async () => {
  const l = await correrRec(recC, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(42), REA(42)] } }));
  return (!l.comentados.some(c => /^@claude/.test(c.body)) && j(l.cerrados) === j([70])) || j(l);
});
await caso('(g-bis) retenido escrito por un autor sin confianza ⇒ se ignora (repo público)', async () => {
  const l = await correrRec(recC, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(42, 'NONE')] } }));
  return (!l.comentados.some(c => /^@claude/.test(c.body))) || j(l);
});
await caso('(h′) key presente y la búsqueda de la escalada lanza ⇒ warning y el job sigue (sin dead)', async () => {
  const l = await correrRec(recC, {}, dobleRec({ throwOn: 'listForRepo' }));
  return (!l.failed && l.warnings.some(w => /fail-open/.test(w))) || j(l);
});
await caso('(h′-bis) módulo no cargable ⇒ warning, sin lanzar', async () => {
  const l = await correrRec(recC, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(42)] } }), mkdtempSync(join(tmpdir(), 'cred-')));
  return (!l.failed && !l.comentados.length && l.warnings.some(w => /no cargable/.test(w))) || j(l);
});
await caso('(h′-ter) secreto del modo aún vacío ⇒ la recuperación no re-arma ni cierra', async () => {
  const l = await correrRec(recC, { CRED_ANTHROPIC_API_KEY: '' }, dobleRec({ issues: [ESC()], comments: { 70: [RET(42)] } }));
  return (!l.comentados.length && !l.cerrados.length) || j(l);
});
await caso('(h″) detect del Watchdog: key presente, escalada abierta y un panel retenido ⇒ lo re-arma y cierra', async () => {
  const l = await correrRec(recD, { CRED_ORIGEN: 'watchdog-detect' }, dobleRec({ issues: [ESC()], comments: { 70: [RET(88)] }, items: { 88: { state: 'open', labels: [{ name: 'auditoria' }] } } }));
  return (rearmEn(l, 88).length === 1 && j(anotados(l)) === j([88]) && j(l.cerrados) === j([70])) || j(l);
});
await caso('(h″-bis) detect: un re-arm que falla ⇒ la escalada sigue abierta, el otro sí se anota', async () => {
  const l = await correrRec(recD, { CRED_ORIGEN: 'watchdog-detect' }, dobleRec({ issues: [ESC()], comments: { 70: [RET(88), RET(89)] }, falla: p => p.issue_number === 88 }));
  return (!l.cerrados.length && j(anotados(l)) === j([89]) && l.warnings.some(w => /#88/.test(w))) || j(l);
});
await caso('(h″-ter) retenido con `pause-agents` ⇒ re-arm diferido, escalada abierta', async () => {
  const l = await correrRec(recD, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(88)] }, items: { 88: { state: 'open', labels: [{ name: 'pause-agents' }] } } }));
  return (!l.comentados.length && !l.cerrados.length) || j(l);
});
await caso('(h″-quater) retenido ya cerrado ⇒ anotado sin re-arm, escalada cerrada', async () => {
  const l = await correrRec(recD, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(88)] }, items: { 88: { state: 'closed', labels: [] } } }));
  return (!rearmEn(l, 88).length && j(anotados(l)) === j([88]) && j(l.cerrados) === j([70])) || j(l);
});
await caso('(k) retenido con `mensual:aprobada` ⇒ el re-arm lleva `cola-mensual-arm` y la línea de retoma', async () => {
  const l = await correrRec(recD, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(509)] }, items: { 509: { state: 'open', labels: [{ name: 'process-proposal' }, { name: 'mensual:aprobada' }] } } }));
  const b = (rearmEn(l, 509)[0] || {}).body || '';
  return (/<!-- cola-mensual-arm -->/.test(b) && /Closes #509/.test(b) && b.includes(M.RETOMA)) || j(l);
});
await caso('(k-bis) retenido sin `mensual:aprobada` ⇒ re-arm simple sin `cola-mensual-arm`', async () => {
  const l = await correrRec(recD, {}, dobleRec({ issues: [ESC()], comments: { 70: [RET(42)] } }));
  const b = (rearmEn(l, 42)[0] || {}).body || '';
  return (b === M.cuerpoRearm() && !/cola-mensual-arm/.test(b)) || j(l);
});
await caso('sin escalada abierta ⇒ nada', async () => {
  const l = await correrRec(recC, {}, dobleRec({ issues: [{ number: 5, body: 'otro human-needed' }] }));
  return (!l.comentados.length && !l.cerrados.length && !l.warnings.length) || j(l);
});

// (i) etapa architect, ejecución real del step.
async function correrArch(env) {
  const log = { outputs: {}, warnings: [], failed: null };
  const core = { info() {}, notice() {}, warning: m => log.warnings.push(String(m)), setOutput: (k, v) => { log.outputs[k] = String(v); }, setFailed: m => { log.failed = m; } };
  await cargarStep(archS.with.script, ARCH)({ github: {}, context: { repo: { owner: 'o', repo: 'r' } }, core }, { env });
  return log;
}
await caso('(i) job architect: key vacía en modo api ⇒ dead=true, warning, sin setFailed', async () => {
  const l = await correrArch({ CRED_CLAUDE_MODE: 'api', CRED_ANTHROPIC_API_KEY: '', CRED_CLAUDE_CODE_OAUTH_TOKEN: 't' });
  return (l.outputs.dead === 'true' && !l.failed && l.warnings.length === 1 && /ANTHROPIC_API_KEY/.test(l.warnings[0])) || j(l);
});
await caso('(i-bis) job architect: modo max con token ⇒ dead=false', async () => {
  const l = await correrArch({ CRED_CLAUDE_MODE: 'max', CRED_ANTHROPIC_API_KEY: '', CRED_CLAUDE_CODE_OAUTH_TOKEN: 't' });
  return (l.outputs.dead === 'false' && !l.warnings.length) || j(l);
});

if (fallos.length) {
  console.error('CHECK-CREDENCIAL-CLAUDE ROJO:');
  fallos.forEach(f => console.error('  - ' + f));
  process.exit(1);
}
console.log(`check-credencial-claude verde: ${casos} casos (AP-171).`);
