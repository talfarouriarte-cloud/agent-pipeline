#!/usr/bin/env node
// check-serial-guard — banco del guard serial (step `check_serial` de
// claude-code.yml), centrado en el cinturón CRUZADO de AP-097 (central#267):
// dos arms simultáneos de issues DISTINTOS deben dejar EXACTAMENTE un
// `serial-activo`. AP-122 (central#343/#373): el perdedor queda `en-cola` (no
// `stalled`), la relectura de un candidato con guard pasado es por NÚMERO
// (`issues.get`, no el listado filtrado) y el ganador post-verifica a los 5 s.
//
// Ejecuta el script EMBEBIDO real (no una copia) contra un doble de la API. Un
// arranque simultáneo se modela como N runs que leen TODOS la misma foto (nadie
// ha escrito aún el flag) y se ejecutan uno tras otro contra esa foto; lo que se
// cuenta son las escrituras de cada uno. Cuelga del piggyback de
// `check-embedded-js.mjs` por la misma razón que sus hermanos.
import { existsSync, readFileSync } from 'fs';
import { createRequire } from 'module';
import { resolve } from 'path';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

// AP-143: el guard carga `cola-prioridad.cjs` (titularidad de la serie) por
// `GITHUB_WORKSPACE`; el banco inyecta el módulo FUENTE, como
// check-panel-al-encolar. Sin módulo, el guard cuenta todos los `claude/*`.
const requireLocal = createRequire(import.meta.url);
let COLA = null;
for (const f of ['vendored/scripts/cola-prioridad.cjs', 'scripts/cola-prioridad.cjs']) {
  if (existsSync(f)) { COLA = requireLocal(resolve(f)); break; }
}
// AP-169: también `en-vuelo.cjs` (dedupe de arm, primer bloque del guard) resuelve al FUENTE.
const EV = existsSync('vendored/scripts/en-vuelo.cjs') ? requireLocal(resolve('vendored/scripts/en-vuelo.cjs')) : null;
const reqInyectado = p => (String(p).endsWith('cola-prioridad.cjs') && COLA ? COLA : (String(p).endsWith('en-vuelo.cjs') && EV ? EV : requireLocal(p)));

const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
let script = null;
for (const job of Object.values(wf.jobs || {})) {
  for (const st of job.steps || []) if (st.id === 'check_serial') script = st.with.script;
}
if (!script) { console.error('CHECK-SERIAL-GUARD ROJO: step `check_serial` no encontrado en claude-code.yml'); process.exit(1); }
const run = cargarStep(script, 'check_serial');

const WF = 'Claude Code';
const GUARD_STEP = 'Guard serial — un solo Creator en vuelo (solo issues)';
const T0 = Date.now() - 30 * 1000;
const at = s => new Date(T0 + s * 1000).toISOString();
const iss = (number, title, labels = [], extra = {}) => ({ number, title, labels: labels.map(name => ({ name })), ...extra });
const armRun = (id, title, s = 0, extra = {}) => ({ id, name: WF, event: 'issue_comment', display_title: title, head_branch: 'main', created_at: at(s), ...extra });

// Ejecuta el guard para UN run contra la foto compartida `world`.
async function guard(world, runId, issue) {
  const w = { added: [], removed: [], comments: [], outputs: {}, warnings: [], notices: [], esperas: [] };
  let flagReads = 0;
  // `issues.get` lee `world.issuesById` (y, tras la espera de la post-
  // verificación, `world.issuesByIdTras`); si no, la foto de `world.issues`.
  let trasEspera = false;
  const getIssue = async p => {
    if ((world.getDown || []).includes(p.issue_number)) throw new Error('API caída (issues.get)');
    const tabla = (trasEspera && world.issuesByIdTras) || world.issuesById || {};
    const i = tabla[p.issue_number] || (world.issues || []).find(x => x.number === p.issue_number);
    if (!i) throw new Error('404');
    return { data: i };
  };
  // Doble del global `setTimeout` (la post-verificación espera 5 s): no
  // espera, registra la duración y conmuta la foto de `issues.get`.
  const setTimeout = (fn, ms) => { w.esperas.push(ms); trasEspera = true; fn(); return 0; };
  const listForRepo = async p => {
    if (p.labels === 'serial-activo') {
      if (flagReads++ > 0 && world.flaggedFresh) return { data: world.flaggedFresh };
      return { data: world.flagged || [] };
    }
    // Con el cargador fiel `require` existe y el guard carga cola-prioridad.cjs
    // (pausa AP-103, orden AP-102): el doble respeta el filtro por label.
    if (p.labels === 'pausa-cola') return { data: world.pausa || [] };
    // AP-143: titularidad de la serie (`titularesSerie` lista `serial-ok`).
    if (p.labels === 'serial-ok') return { data: world.serialOk || [] };
    if (world.issuesDown) throw new Error('API caída (issues)');
    return { data: world.issues || [] };
  };
  const github = {
    paginate: async (fn, p) => (await fn(p)).data,
    rest: {
      pulls: { list: async () => ({ data: world.prs || [] }) },
      issues: {
        listForRepo,
        get: getIssue,
        listComments: async p => ({ data: (world.comments || {})[p.issue_number] || [] }),
        addLabels: async p => { w.added.push(...p.labels.map(l => `${p.issue_number}:${l}`)); },
        removeLabel: async p => { w.removed.push(`${p.issue_number}:${p.name}`); },
        createComment: async p => { w.comments.push({ n: p.issue_number, body: p.body }); },
      },
      actions: {
        // Por defecto el guard de cada run está EN CURSO (arranque simultáneo);
        // `world.guardDone` lista los runs que ya lo pasaron.
        listJobsForWorkflowRun: async p => {
          if ((world.jobsDown || []).includes(p.run_id)) throw new Error('API caída (jobs)');
          // AP-169: jobs explícitos por run (dedupe de arm: regla de vida).
          if (world.jobs && world.jobs[p.run_id]) return { data: { jobs: world.jobs[p.run_id] } };
          const status = (world.guardDone || []).includes(p.run_id) ? 'completed' : 'in_progress';
          return { data: { jobs: [{ steps: [{ name: GUARD_STEP, status }] }] } };
        },
        listWorkflowRunsForRepo: async p => {
          if (world.runsDown) throw new Error('API caída (runs)');
          return { data: { workflow_runs: (world.runs || []).filter(r => (r.status || 'in_progress') === p.status) } };
        },
      },
    },
  };
  const context = { repo: { owner: 'o', repo: 'r' }, runId, workflow: WF, payload: { issue, ...(world.trigger ? { comment: world.trigger } : {}) } };
  const core = { setOutput: (k, v) => { w.outputs[k] = String(v); }, notice: m => w.notices.push(String(m)), warning: m => w.warnings.push(String(m)), info() {} };
  await run({ github, context, core, require: reqInyectado }, { globales: { setTimeout } });
  return w;
}

const A = iss(10, 'Correctivo A');
const B = iss(11, 'Correctivo B');
const AUD = iss(12, 'Auditoría épica X', ['auditoria']);
const has = (w, re) => w.comments.some(c => re.test(c.body));
const serialCount = ws => ws.reduce((n, w) => n + w.added.filter(l => l.endsWith(':serial-activo')).length, 0);

const BANCO = [
  ['dos arms de issues DISTINTOS a 2 s ⇒ exactamente un serial-activo (el más antiguo); el otro en-cola + marcador (AP-122)',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issues: [A, B] };
      const [wa, wb] = [await guard(world, 100, A), await guard(world, 101, B)];
      return serialCount([wa, wb]) === 1 && wa.added.includes('10:serial-activo') && wa.outputs.blocked === 'false'
        && wb.outputs.blocked === 'true' && wb.added.includes('11:en-cola') && !wb.added.includes('11:stalled') && !wb.added.includes('11:serial-activo')
        && has(wb, /<!-- serial-toctou-cruzado -->/) && has(wb, /run `100`/);
    }],
  ['orden de ejecución inverso (el perdedor corre primero) ⇒ mismo desenlace',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issues: [A, B] };
      const [wb, wa] = [await guard(world, 101, B), await guard(world, 100, A)];
      return serialCount([wa, wb]) === 1 && wa.added.includes('10:serial-activo') && wb.added.includes('11:en-cola');
    }],
  ['tres arms simultáneos ⇒ un serial-activo, dos en-cola',
    async () => {
      const C = iss(13, 'Correctivo C');
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 1), armRun(102, C.title, 2)], issues: [A, B, C] };
      const ws = [await guard(world, 100, A), await guard(world, 101, B), await guard(world, 102, C)];
      const encola = ws.reduce((n, w) => n + w.added.filter(l => l.endsWith(':en-cola')).length, 0);
      return serialCount(ws) === 1 && encola === 2;
    }],
  ['el ganador sólo ve al perdedor (id mayor) ⇒ toma el mutex',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issues: [A, B] };
      const w = await guard(world, 100, A);
      return w.added.includes('10:serial-activo') && w.comments.length === 0;
    }],
  ['el perdedor no ve al ganador (API rancia) ⇒ statu quo: toma (no empeora)',
    async () => {
      const world = { runs: [armRun(101, B.title, 2)], issues: [A, B] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo');
    }],
  ['run anterior de un issue de AUDITORÍA ⇒ no es contendiente',
    async () => {
      const world = { runs: [armRun(100, AUD.title, 0), armRun(101, B.title, 2)], issues: [AUD, B] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo') && !w.added.includes('11:en-cola');
    }],
  ['run anterior del loop de un PR abierto ⇒ no es contendiente',
    async () => {
      const world = { runs: [armRun(100, 'Mi PR', 0), armRun(101, B.title, 2)], issues: [B, iss(20, 'Mi PR', [], { pull_request: {} })],
        prs: [{ number: 20, title: 'Mi PR', head: { ref: 'feature/x' } }] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo');
    }],
  ['run anterior de otro workflow ⇒ no es contendiente',
    async () => {
      const world = { runs: [armRun(100, A.title, 0, { name: 'Epic merge' }), armRun(101, B.title, 2)], issues: [A, B] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo');
    }],
  ['run cruzado fuera de la ventana TOCTOU (15 min antes) ⇒ no es contendiente',
    async () => {
      const world = { runs: [armRun(100, A.title, -15 * 60), armRun(101, B.title, 2)], issues: [A, B] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo');
    }],
  ['POP DE COLA: holder A creado hace 3 min, serie ya liberada, run aún in_progress con su guard pasado ⇒ B toma serial-activo',
    async () => {
      const world = { runs: [armRun(100, A.title, -180), armRun(101, B.title, 2)], issues: [A, B], guardDone: [100] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo') && !w.added.includes('11:en-cola') && w.outputs.blocked === 'false';
    }],
  ['guard del cruzado pasado y su flag escrito tras la lectura ⇒ cuenta: B cede (en-cola)',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issues: [A, B], guardDone: [100],
        flaggedFresh: [A], issuesById: { 10: iss(10, A.title, ['serial-activo']) } };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && !w.added.includes('11:serial-activo');
    }],
  ['jobs del cruzado ilegibles ⇒ fail-closed: cuenta como contendiente',
    async () => {
      const world = { runs: [armRun(100, A.title, -180), armRun(101, B.title, 2)], issues: [A, B], guardDone: [100], jobsDown: [100] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && !w.added.includes('11:serial-activo');
    }],
  ['lista de issues caída ⇒ sin cinturón cruzado (statu quo) y aviso',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issuesDown: true };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo') && w.warnings.some(m => /cinturón cruzado/.test(m));
    }],
  ['lista de runs caída ⇒ toma sin cinturón (degradación pre-Change-B)',
    async () => {
      const world = { runsDown: true, issues: [A, B] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:serial-activo');
    }],
  ['marcador ya emitido ⇒ re-asegura en-cola sin comentario nuevo (dedup)',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, B.title, 2)], issues: [A, B],
        comments: { 11: [{ body: 'x\n<!-- serial-toctou-cruzado -->' }] } };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && w.comments.length === 0;
    }],
  // AP-169 (b): el dedupe por ítem va ANTES del cinturón TOCTOU; el desenlace
  // de AP-033 Change B se conserva (un `serial-activo`, sin re-etiquetar) y el
  // rastro del perdedor es ahora `arm-duplicado`.
  ['regresión AP-033 Change B / AP-169 (b): dos runs vivos del MISMO issue (100 y 101) ⇒ pasa exactamente uno, el 100; el 101 es arm-duplicado sin labels',
    async () => {
      const world = { runs: [armRun(100, A.title, 0), armRun(101, A.title, 1)], issues: [A] };
      const [w1, w2] = [await guard(world, 100, A), await guard(world, 101, A)];
      return serialCount([w1, w2]) === 1 && w1.outputs.blocked === 'false' && w1.added.includes('10:serial-activo')
        && w2.outputs.blocked === 'true' && w2.added.length === 0 && w2.removed.length === 0
        && has(w2, /<!-- arm-duplicado: #\d+ -->/) && has(w2, /Run vivo: \[100\]/);
    }],
  ['regresión: serie ocupada por otro serial-activo ⇒ en-cola (no stalled)',
    async () => {
      const world = { runs: [armRun(90, A.title, -300), armRun(101, B.title, 2)], issues: [A, B], flagged: [A] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && !w.added.includes('11:stalled') && w.outputs.blocked === 'true';
    }],
  // ── AP-122 (central#343/#373) ──
  ['#373: candidato con guard pasado, listado filtrado SIN el flag pero issues.get CON él ⇒ el run mayor cede (en-cola + marcador)',
    async () => {
      const world = { runs: [armRun(100, A.title, -3), armRun(101, B.title, 0)], issues: [A, B], guardDone: [100],
        flaggedFresh: [], issuesById: { 10: iss(10, A.title, ['serial-activo']) } };
      const w = await guard(world, 101, B);
      return w.outputs.blocked === 'true' && w.added.includes('11:en-cola') && !w.added.includes('11:serial-activo')
        && has(w, /<!-- serial-toctou-cruzado -->/) && w.notices.some(m => /run 100 \(#10\) → contendiente/.test(m));
    }],
  ['pop de cola: candidato con guard pasado e issues.get SIN flag ⇒ no cede; traza guard-pasado-sin-flag',
    async () => {
      const world = { runs: [armRun(100, A.title, -180), armRun(101, B.title, 2)], issues: [A, B], guardDone: [100] };
      const w = await guard(world, 101, B);
      return w.outputs.blocked === 'false' && w.added.includes('11:serial-activo') && !w.removed.includes('11:serial-activo')
        && w.notices.some(m => /run 100 \(#10\) → guard-pasado-sin-flag/.test(m));
    }],
  ['post-verificación: a los 5 s el candidato menor lleva serial-activo ⇒ cede, retira su flag, en-cola, marcador',
    async () => {
      const world = { runs: [armRun(100, A.title, -2), armRun(101, B.title, 0)], issues: [A, B], guardDone: [100],
        issuesByIdTras: { 10: iss(10, A.title, ['serial-activo']) } };
      const w = await guard(world, 101, B);
      return w.esperas.length === 1 && w.esperas[0] === 5000
        && w.added.includes('11:serial-activo') && w.removed.includes('11:serial-activo')
        && w.added.includes('11:en-cola') && w.outputs.blocked === 'true'
        && has(w, /post-verificación: el issue #10 \(run 100, menor\) escribió el flag; este run cede y queda en-cola/) && has(w, /<!-- serial-toctou-cruzado -->/);
    }],
  ['sin runs evaluados con id menor ⇒ no hay espera (setTimeout no se invoca)',
    async () => {
      const world = { runs: [armRun(101, B.title, 0), armRun(102, A.title, 2)], issues: [A, B] };
      const w = await guard(world, 101, B);
      return w.esperas.length === 0 && w.added.includes('11:serial-activo') && w.outputs.blocked === 'false';
    }],
  ['issues.get del candidato falla ⇒ cuenta como contendiente',
    async () => {
      const world = { runs: [armRun(100, A.title, -180), armRun(101, B.title, 2)], issues: [A, B], guardDone: [100], getDown: [10] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && !w.added.includes('11:serial-activo') && w.warnings.some(m => /relectura de #10/.test(m));
    }],
  ['título del candidato sin número en recent ⇒ contendiente (fail-closed)',
    async () => {
      const world = { runs: [armRun(100, 'Issue fuera del listado', -180), armRun(101, B.title, 2)], issues: [B], guardDone: [100] };
      const w = await guard(world, 101, B);
      return w.added.includes('11:en-cola') && !w.added.includes('11:serial-activo')
        && w.notices.some(m => /run 100 \(sin número\) → contendiente/.test(m));
    }],
  // AP-143 (central#421): `serial-ok` simétrico — el PR de un suelto
  // `serial-ok` no es titular de la serie; con otro PR sin `serial-ok`, sí.
  ['AP-143: el único PR abierto es de un issue `serial-ok` ⇒ el eslabón pasa (no queda en-cola)',
    async () => {
      const world = { runs: [armRun(101, B.title, 2)], issues: [B], serialOk: [iss(3558, 'Limpieza suite', ['serial-ok'])],
        prs: [{ number: 3562, head: { ref: 'claude/issue-3558-20261104-1100' } }] };
      const w = await guard(world, 101, B);
      return w.outputs.blocked === 'false' && w.added.includes('11:serial-activo') && !w.added.includes('11:en-cola')
        && w.notices.some(m => /serial-ok fuera de la titularidad \(AP-143\): #3562/.test(m));
    }],
  ['AP-143: PR `serial-ok` + PR de otro issue sin `serial-ok` ⇒ en-cola, titular solo el segundo',
    async () => {
      const world = { runs: [armRun(101, B.title, 2)], issues: [B], serialOk: [iss(3558, 'Limpieza suite', ['serial-ok'])],
        prs: [{ number: 3562, head: { ref: 'claude/issue-3558-x' } }, { number: 3570, head: { ref: 'claude/issue-3497-x' } }] };
      const w = await guard(world, 101, B);
      return w.outputs.blocked === 'true' && w.added.includes('11:en-cola')
        && has(w, /ya hay un Creator en vuelo \(#3570 \(claude\/issue-3497-x\)\)/);
    }],
  // ── AP-169 (central#505): dedupe de arm por ítem, independiente de `serial-ok` ──
  ['AP-169 (a) arm con `serial-ok` sobre N con otro run vivo de N de id menor ⇒ no-op con `arm-duplicado`, sin labels nuevas',
    async () => {
      const N = iss(10, A.title, ['serial-ok', 'en-cola']);
      const world = { runs: [armRun(100, A.title, -23), armRun(101, A.title, 0)], issues: [N] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'true' && w.added.length === 0 && w.removed.length === 0
        && w.comments.length === 1 && has(w, /^<!-- arm-duplicado: #10 -->$/m) && has(w, /Run vivo: \[100\]/) && !has(w, /<!-- serial-guard -->/);
    }],
  ['AP-169 (a-bis) el run vivo es un turno del Creator en el PR de N (rama `claude/issue-N-*`) ⇒ también es duplicado',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, 'Mi PR de A', -60, { event: 'pull_request_review', head_branch: 'claude/issue-10-20261205-1831' }), armRun(101, A.title, 0)],
        issues: [N], prs: [{ number: 20, title: 'Mi PR de A', head: { ref: 'claude/issue-10-20261205-1831' } }] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'true' && has(w, /<!-- arm-duplicado: #\d+ -->/) && w.added.length === 0;
    }],
  // Enmienda del Architect a la ronda 3: (c) no depende de que el run que encoló haya terminado.
  ['AP-169 (c) arm de N encolado por `serial-guard` y re-arm con `serial-ok` a los 20 s ⇒ pasa y N pierde `en-cola`, haya terminado o no el run que encoló',
    async () => {
      const encolo = { 100: [{ name: 'claude', status: 'in_progress', conclusion: null, steps: [
        { name: GUARD_STEP, status: 'completed', conclusion: 'success' },
        { name: 'Run Claude Code', status: 'completed', conclusion: 'skipped' }] }] };
      for (const sigue of [false, true]) {
        const N = iss(10, A.title, ['serial-ok', 'en-cola']);
        const world = { runs: sigue ? [armRun(100, A.title, -20), armRun(101, A.title, 0)] : [armRun(101, A.title, 0)], issues: [N],
          ...(sigue ? { jobs: encolo } : {}),
          comments: { 10: [{ body: 'ya hay un Creator en vuelo\n\n<!-- serial-guard -->', author_association: 'OWNER' }] } };
        const w = await guard(world, 101, N);
        if (!(w.outputs.blocked === 'false' && w.removed.includes('10:en-cola') && !has(w, /<!-- arm-duplicado: #\d+ -->/))) return false;
      }
      return true;
    }],
  ['AP-169 (n) run 100 de N `in_progress` con `Run Claude Code` `skipped` (lo encoló `check_serial`) y re-arm 101 con `serial-ok` ⇒ pasa y N pierde `en-cola`',
    async () => {
      const N = iss(10, A.title, ['serial-ok', 'en-cola']);
      const world = { runs: [armRun(100, A.title, -20), armRun(101, A.title, 0)], issues: [N],
        jobs: { 100: [{ name: 'claude', status: 'in_progress', conclusion: null, steps: [
          { name: GUARD_STEP, status: 'completed', conclusion: 'success' },
          { name: 'Run Claude Code', status: 'completed', conclusion: 'skipped' },
          { name: 'Barrido de cola al cierre del job (segunda lectura, AP-062)', status: 'in_progress', conclusion: null }] }] } };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && w.removed.includes('10:en-cola') && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 run 100 de N con el job del Creator entero `skipped` ⇒ no es contendiente',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -20), armRun(101, A.title, 0)], issues: [N],
        jobs: { 100: [{ name: 'claude', status: 'completed', conclusion: 'skipped', steps: [] }] } };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 run 100 de N con su sesión ya terminada (post-steps en curso) y re-arm `audit-rearm-auto`/`rearm-enmienda` del propio run ⇒ el re-arm pasa',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -900), armRun(101, A.title, 0)], issues: [N],
        jobs: { 100: [{ name: 'claude', status: 'in_progress', conclusion: null, steps: [
          { name: 'Run Claude Code', status: 'completed', conclusion: 'success' },
          { name: 'Materializar auditoria-completa (post-step determinista)', status: 'in_progress', conclusion: null }] }] } };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 disparador de confianza con `rearm-enmienda-run: 100` ⇒ el run 100 no cuenta (exención de `check_flight`)',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -60), armRun(101, A.title, 0)], issues: [N],
        trigger: { body: '@claude entrega\n\n<!-- rearm-enmienda-run: 100 -->', author_association: 'OWNER' } };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 (d) N con `serial-activo` y SIN run vivo, arm con `serial-ok` ⇒ pasa (no es `arm-duplicado`)',
    async () => {
      const N = iss(10, A.title, ['serial-ok', 'serial-activo']);
      const world = { runs: [armRun(101, A.title, 0)], issues: [N], flagged: [N] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 (d-bis) N con `serial-activo` huérfano y sin run vivo, arm SIN `serial-ok` ⇒ liveness del holder de AP-049 (no `arm-duplicado`)',
    async () => {
      const N = iss(10, A.title, ['serial-activo']);
      const world = { runs: [armRun(101, A.title, 0)], issues: [N], flagged: [N] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && w.removed.includes('10:serial-activo') && has(w, /<!-- serial-holder-muerto -->/) && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 (m) `serial-ok` sobre N con OTRO issue en vuelo ⇒ pasa, como hoy',
    async () => {
      const N = iss(11, B.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -60), armRun(101, B.title, 0)], issues: [A, N], flagged: [A],
        prs: [{ number: 900, title: 'PR de A', head: { ref: 'claude/issue-10-x' } }] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['AP-169 fail-open: jobs del run de N ilegibles ⇒ no es duplicado (guard de siempre) y aviso',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -20), armRun(101, A.title, 0)], issues: [N], jobsDown: [100] };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/) && w.warnings.some(m => /arm duplicado: jobs del run 100 ilegibles/.test(m));
    }],
  ['AP-169 un run `queued` de N sin jobs pasada la gracia (cascarón) ⇒ no es contendiente',
    async () => {
      const N = iss(10, A.title, ['serial-ok']);
      const world = { runs: [armRun(100, A.title, -600, { status: 'queued' }), armRun(101, A.title, 0)], issues: [N], jobs: { 100: [] } };
      const w = await guard(world, 101, N);
      return w.outputs.blocked === 'false' && !has(w, /<!-- arm-duplicado: #\d+ -->/);
    }],
  ['traza: cada run menor evaluado deja notice con su motivo (exento, fuera-de-ventana)',
    async () => {
      const world = { runs: [armRun(90, A.title, -15 * 60), armRun(100, AUD.title, 0), armRun(101, B.title, 2)], issues: [A, B, AUD] };
      const w = await guard(world, 101, B);
      return w.notices.some(m => /run 90 \(#10\) → fuera-de-ventana/.test(m)) && w.notices.some(m => /run 100 \(#12\) → exento/.test(m));
    }],
];

const rojos = [];
for (const [nombre, fn] of BANCO) {
  try { if (!(await fn())) rojos.push(nombre); } catch (e) { rojos.push(`${nombre}: excepción ${e.message}`); }
}
if (rojos.length) { console.error('CHECK-SERIAL-GUARD ROJO:'); rojos.forEach(e => console.error('  - ' + e)); process.exit(1); }
console.log(`check-serial-guard verde: ${BANCO.length} casos del guard serial (AP-033 Change B + cinturón cruzado AP-097 + AP-122 + dedupe por ítem AP-169).`);
