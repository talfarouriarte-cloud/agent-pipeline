#!/usr/bin/env node
// check-doble-rebote — banco de AP-167 (central#516): el cortacircuito de doble
// rebote de los dos caminos de `stalled` del step `scan` de watchdog.yml (evento
// `labeled=stalled` y re-derivación por estado AP-038) mira el PROGRESO: con 2+
// `autonomous-decision`, un PR del ítem mergeado desde la última escalada es
// convergencia (anomalía, sin `human-needed`); sin merges, o con la lectura de PRs
// caída, cortacircuito como siempre.
//
// Ejecuta el script EMBEBIDO real (no una copia) con el cargador compartido
// `scripts/lib/github-script.mjs` (central#318) contra un doble de la API que
// pagina de verdad (`listComments` y `pulls.list` cerrados), siempre con un run
// `in_progress` del Creator: el scan termina en el Gate 0 y el doble no necesita
// el resto. Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
// Fixture real: asesoramiento#4988, disparo de 2026-12-22T20:28:42Z (4 decisiones
// autónomas, la última a las 14:24:01Z, #5030 mergeado entre medias).
import { mkdtempSync, readFileSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const wf = yaml.load(readFileSync('.github/workflows/watchdog.yml', 'utf8'));
let script = null;
for (const job of Object.values(wf.jobs || {})) {
  for (const st of job.steps || []) if (st.id === 'scan') script = st.with.script;
}
if (!script) { console.error('CHECK-DOBLE-REBOTE ROJO: step `scan` no encontrado en watchdog.yml'); process.exit(1); }
const run = cargarStep(script, 'scan');

const WS = mkdtempSync(join(tmpdir(), 'wd-dr-'));
symlinkSync(process.cwd(), join(WS, '.cola-central'));
const CREATOR_WF = 'Claude Code';
const ENV = {
  GITHUB_WORKSPACE: WS, STATUS_TOKEN: 'x', ARM_PAT: 'x',
  IN_CREATOR_WF: CREATOR_WF, IN_REVIEWER_WF: 'Opus Reviewer', IN_CI_WF: 'CI', IN_EPIC_MERGE_WF: 'Epic merge',
  IN_EXTRA_WFS: '', IN_LOOKBACK_MIN: '45', IN_SKIP_LABELS: 'human-needed,pause-agents',
  IN_AUTOMERGE: 'true', IN_DEFAULT_BRANCH: 'main',
};
const lbl = names => names.map(name => ({ name }));
const pagina = (xs, p) => { const pp = p.per_page || 30, pg = p.page || 1; return xs.slice((pg - 1) * pp, pg * pp); };

async function scan(world, { eventName = 'schedule', payload = {} } = {}) {
  const w = { added: [], comments: [], outputs: {}, warnings: [], notices: [], prReads: 0 };
  const comentarios = n => ((world.comments || {})[n] || []);
  const cerrados = [...(world.cerrados || [])].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const conocidos = {
    pulls: {
      list: async p => {
        if (p.state !== 'closed') return { data: world.prs || [] };
        w.prReads++;
        if (world.prsLanza) throw new Error('HttpError: 502 Bad Gateway');
        return { data: pagina(cerrados, p) };
      },
      get: async p => ({ data: (world.full || {})[p.pull_number] || { number: p.pull_number, draft: false, mergeable_state: 'clean', head: { ref: 'main' } } }),
    },
    issues: {
      get: async p => ({ data: { state: 'open', ...((world.issues || []).find(x => x.number === p.issue_number) || { number: p.issue_number, title: 'T' }) } }),
      listForRepo: async p => ({ data: (world.issues || []).filter(i => !p.labels
        || p.labels.split(',').every(n => i.labels.some(l => l.name === n))) }),
      listComments: async p => ({ data: pagina(comentarios(p.issue_number), p) }),
      addLabels: async p => { w.added.push(...p.labels.map(l => `${p.issue_number}:${l}`)); },
      removeLabel: async () => ({}),
      createComment: async p => {
        w.comments.push({ n: p.issue_number, body: p.body });
        (world.comments ||= {})[p.issue_number] = [...comentarios(p.issue_number), { body: p.body, created_at: new Date().toISOString() }];
      },
    },
    actions: {
      listWorkflowRunsForRepo: async p => ({ data: { workflow_runs: p.status === 'in_progress'
        ? [{ id: 500, name: CREATOR_WF, status: 'in_progress', created_at: new Date(Date.now() - 60000).toISOString() }] : [] } }),
      listJobsForWorkflowRun: async () => ({ data: { total_count: 1, jobs: [] } }),
      reRunWorkflowFailedJobs: async () => ({}),
    },
  };
  const vacio = async () => ({ data: [] });
  const rest = new Proxy({}, { get: (_, ns) => new Proxy({}, { get: (_, m) => (conocidos[ns] && conocidos[ns][m]) || vacio }) });
  // `paginate` de verdad: recorre páginas hasta una corta (como Octokit).
  const paginate = async (fn, p) => {
    const out = [];
    for (let page = 1; ; page++) {
      const r = await fn({ ...p, page });
      const d = Array.isArray(r.data) ? r.data : (r.data && (r.data.workflow_runs || r.data.items)) || [];
      out.push(...d);
      if (d.length < (p.per_page || 30)) return out;
    }
  };
  const github = { rest, graphql: async () => ({}), paginate };
  const fetch = async () => ({ ok: true, status: 200, json: async () => ([]), text: async () => '' });
  const context = { repo: { owner: 'o', repo: 'r' }, eventName, payload, runId: 1 };
  const core = { setOutput: (k, v) => { w.outputs[k] = String(v); }, notice: m => w.notices.push(String(m)),
    warning: m => w.warnings.push(String(m)), info: () => {} };
  await run({ github, context, core }, { env: ENV, globales: { fetch } });
  return w;
}
const anomalia = (w, n) => (JSON.parse(w.outputs.anomalies || '[]')).some(a => a.type === 'stalled-autonomous-resolve' && a.number === n);
const corta = (w, n) => w.added.includes(`${n}:human-needed`) && w.comments.some(c => c.n === n && /<!-- watchdog-circuit-breaker -->/.test(c.body)
  && c.body.startsWith('Doble rebote tras recuperación autónoma: cortacircuito. Requiere decisión humana.\n\n<!-- watchdog-circuit-breaker -->\n'));
const sinCorta = (w, n) => !w.added.includes(`${n}:human-needed`) && !w.comments.some(c => c.n === n);

// Fixture asesoramiento#4988 (horas reales del 2026-12-22).
const N = 4988;
const AUTO = t => ({ body: 'Decisión\n<!-- autonomous-decision -->', created_at: t });
const BREAKER = t => ({ body: 'Doble rebote …\n\n<!-- watchdog-circuit-breaker -->', created_at: t });
const RUIDO = (k, t = '2026-12-22T09:00:00Z') => Array.from({ length: k }, () => ({ body: 'progreso', created_at: t }));
const AUTOS_4988 = [AUTO('2026-12-22T09:30:00Z'), AUTO('2026-12-22T11:08:00Z'), AUTO('2026-12-22T12:38:48Z'), AUTO('2026-12-22T14:24:01Z')];
const MERGED = (number, merged_at, extra = {}) => ({ number, merged_at, updated_at: merged_at, head: { ref: `claude/issue-${N}-20261222-1500` }, body: '', ...extra });
const PR_5030 = MERGED(5030, '2026-12-22T19:40:00Z');
const PR_5014 = MERGED(5014, '2026-12-22T13:50:00Z');
const CERRADO_AJENO = { number: 5040, merged_at: '2026-12-22T19:00:00Z', updated_at: '2026-12-22T19:00:00Z', head: { ref: 'claude/issue-4999-x' }, body: 'Refs #49881\ntexto que cita Refs #4988 a mitad' };

// Los dos caminos: por evento (issue fuera del listado `stalled`) y por estado.
const CAMINOS = {
  evento: (world) => scan({ ...world, issues: [] }, { eventName: 'issues', payload: { action: 'labeled', label: { name: 'stalled' }, issue: { number: N } } }),
  estado: (world) => scan({ ...world, issues: [{ number: N, title: 'E1', labels: lbl(['stalled']) }] }),
};

const BANCO = [];
for (const [camino, scanC] of Object.entries(CAMINOS)) {
  const caso = (nombre, fn) => BANCO.push([`[${camino}] ${nombre}`, fn]);
  caso('(a) 1 autonomous-decision ⇒ anomalía, sin lectura de PRs', async () => {
    const w = await scanC({ comments: { [N]: [AUTO('2026-12-22T09:30:00Z')] } });
    return anomalia(w, N) && sinCorta(w, N) && w.prReads === 0;
  });
  caso('(b) 4 autonomous-decision y #5030 (`claude/issue-N-*`) mergeado tras la última ⇒ anomalía, sin human-needed, notice que nombra #5030', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [PR_5030, PR_5014, CERRADO_AJENO] });
    return anomalia(w, N) && sinCorta(w, N) && w.notices.some(m => /#5030/.test(m) && /convergencia/.test(m));
  });
  caso('(b′) merge identificado por body `Closes #N` a inicio de línea (rama ajena) ⇒ anomalía', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [MERGED(5031, '2026-12-22T19:40:00Z', { head: { ref: 'fix/x' }, body: 'Arregla\n  Closes #4988\n' })] });
    return anomalia(w, N) && sinCorta(w, N);
  });
  caso('(c) 4 autonomous-decision sin merges posteriores (solo PR ajeno y `Refs` a mitad de línea) ⇒ human-needed + watchdog-circuit-breaker', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [CERRADO_AJENO, { ...PR_5030, merged_at: null }] });
    return corta(w, N) && !anomalia(w, N);
  });
  caso('(d) merge anterior a la última decisión y ninguno posterior ⇒ human-needed', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [PR_5014] });
    return corta(w, N) && !anomalia(w, N);
  });
  caso('(d′) merge posterior a la última decisión pero anterior a un watchdog-circuit-breaker más reciente ⇒ human-needed', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988, BREAKER('2026-12-22T20:00:00Z')] }, cerrados: [PR_5030] });
    // t0 = breaker de 20:00 (posterior a la última decisión, 14:24): #5030 (19:40) queda antes.
    // Por evento se publica (sin guarda, como siempre); por estado la guarda lo silencia.
    return camino === 'evento' ? corta(w, N) : sinCorta(w, N) && !anomalia(w, N);
  });
  caso('(e) lectura de PRs que lanza ⇒ human-needed (fail-closed) + warning', async () => {
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [PR_5030], prsLanza: true });
    return corta(w, N) && !anomalia(w, N) && w.warnings.some(m => /fail-closed/.test(m));
  });
  caso('(f) 150 comentarios con las decisiones en la segunda página ⇒ se cuentan (human-needed sin merges)', async () => {
    const cs = [...RUIDO(110), AUTO('2026-12-22T12:38:48Z'), ...RUIDO(20), AUTO('2026-12-22T14:24:01Z'), ...RUIDO(18)];
    const w = await scanC({ comments: { [N]: cs } });
    return cs.length === 150 && corta(w, N) && !anomalia(w, N);
  });
  caso('(f′) 150 comentarios, decisiones en la segunda página y #5030 mergeado después ⇒ anomalía', async () => {
    const cs = [...RUIDO(110), AUTO('2026-12-22T12:38:48Z'), ...RUIDO(20), AUTO('2026-12-22T14:24:01Z'), ...RUIDO(18)];
    const w = await scanC({ comments: { [N]: cs }, cerrados: [PR_5030] });
    return anomalia(w, N) && sinCorta(w, N);
  });
  caso('(paginación de PRs) #5030 en la segunda página de cerrados ⇒ anomalía', async () => {
    const recientes = Array.from({ length: 100 }, (_, i) => ({ number: 6000 + i, merged_at: null, updated_at: '2026-12-22T20:27:00Z', head: { ref: 'otra' }, body: '' }));
    const w = await scanC({ comments: { [N]: [...AUTOS_4988] }, cerrados: [...recientes, PR_5030] });
    return anomalia(w, N) && sinCorta(w, N);
  });
}

// (g) camino por estado: cortacircuito viejo ya resuelto no silencia el siguiente.
BANCO.push(['[estado] (g) watchdog-circuit-breaker antiguo, autonomous-decision posterior y 0 merges ⇒ nuevo human-needed', async () => {
  const cs = [AUTO('2026-12-22T09:30:00Z'), AUTO('2026-12-22T11:08:00Z'), BREAKER('2026-12-22T12:07:30Z'), AUTO('2026-12-22T12:38:48Z')];
  const w = await CAMINOS.estado({ comments: { [N]: cs }, cerrados: [MERGED(5003, '2026-12-22T12:20:00Z')] });
  // #5003 se mergeó entre el cortacircuito viejo y la última decisión: no cuenta.
  return corta(w, N) && !anomalia(w, N);
}]);
BANCO.push(['[estado] (g) control: watchdog-circuit-breaker POSTERIOR a la última decisión y 0 merges ⇒ ni label ni comentario nuevo', async () => {
  const cs = [...AUTOS_4988, BREAKER('2026-12-22T14:30:00Z')];
  const w = await CAMINOS.estado({ comments: { [N]: cs } });
  return sinCorta(w, N) && !anomalia(w, N);
}]);

// Ítem = PR (solo el camino por evento procesa PRs con cortacircuito).
const PR_N = 5100;
const evPr = (world, ref) => scan({ ...world, issues: [] }, { eventName: 'pull_request',
  payload: { action: 'labeled', label: { name: 'stalled' }, pull_request: { number: PR_N, head: { ref } } } });
BANCO.push(['[evento PR] rama `claude/issue-N-*` y otro PR de N mergeado tras la última decisión ⇒ anomalía', async () => {
  const w = await evPr({ comments: { [PR_N]: [...AUTOS_4988] }, cerrados: [PR_5030] }, `claude/issue-${N}-20261222-2000`);
  return anomalia(w, PR_N) && sinCorta(w, PR_N);
}]);
BANCO.push(['[evento PR] rama sin forma `claude/issue-N-*`: `Refs #<PR>` a inicio de línea en un PR mergeado ⇒ anomalía', async () => {
  const w = await evPr({ comments: { [PR_N]: [...AUTOS_4988] }, cerrados: [MERGED(5101, '2026-12-22T19:40:00Z', { head: { ref: 'fix/y' }, body: `Refs #${PR_N}` })] }, 'feature/manual');
  return anomalia(w, PR_N) && sinCorta(w, PR_N);
}]);
BANCO.push(['[evento PR] rama sin forma y sin `Refs #<PR>` (PR de N mergeado no cuenta) ⇒ human-needed', async () => {
  const w = await evPr({ comments: { [PR_N]: [...AUTOS_4988] }, cerrados: [PR_5030] }, 'feature/manual');
  return corta(w, PR_N) && !anomalia(w, PR_N);
}]);

// Módulo puro: la guarda y `t0`.
{
  const DR = createRequire(import.meta.url)('../vendored/scripts/doble-rebote.cjs');
  BANCO.push(['módulo: leerEscaladas — t0 = máx(último auto, último breaker) y guarda posterior al último auto', async () => {
    const a = DR.leerEscaladas([AUTO('2026-12-22T10:00:00Z'), BREAKER('2026-12-22T11:00:00Z'), AUTO('2026-12-22T12:00:00Z')]);
    const b = DR.leerEscaladas([AUTO('2026-12-22T10:00:00Z'), AUTO('2026-12-22T12:00:00Z'), BREAKER('2026-12-22T13:00:00Z')]);
    return a.autos === 2 && a.t0 === Date.parse('2026-12-22T12:00:00Z') && !a.cortacircuitoVigente
      && b.t0 === Date.parse('2026-12-22T13:00:00Z') && b.cortacircuitoVigente;
  }]);
}

const rojos = [];
for (const [nombre, fn] of BANCO) {
  try { if (!(await fn())) rojos.push(nombre); } catch (e) { rojos.push(`${nombre}: excepción ${e.message}`); }
}
if (rojos.length) { console.error('CHECK-DOBLE-REBOTE ROJO:'); rojos.forEach(e => console.error('  - ' + e)); process.exit(1); }
console.log(`check-doble-rebote verde: ${BANCO.length} casos del cortacircuito sensible a progreso en los dos caminos de stalled (AP-167).`);
