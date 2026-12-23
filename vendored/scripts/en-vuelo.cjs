'use strict';
// en-vuelo — Gate 0 POR ÍTEM del scan del Watchdog (AP-149, central#443, ruling
// corregido 2026-11-10, posición 28, pieza 1).
//
// El Gate 0 era global: bastaba un run vivo del pipeline sobre CUALQUIER ítem para
// que el scan no evaluara nada (asesoramiento, 2026-11-10: 40 de 40 runs `success`
// del Watchdog salieron por el gate; el draft de asesoramiento#3758 quedó 27 min
// parado sin que el backstop de AP-047 llegara a verlo). Este módulo calcula el
// CONJUNTO de ítems (issues y PRs) con un run vivo; el scan salta solo esos.
//
// Identidad run ↔ ítem: la de `check_flight` (`claude-code.yml`, AP-100 §1) y
// `merge-mecanico.cjs`. Un run vale para un ítem si (i) el número está en
// `pull_requests[]`; (ii) comparte `head_branch` con el PR; (iii) su rama es
// `claude/issue-N-*` (⇒ N y el PR de esa rama); (iv) su `display_title` es el
// título del PR o del issue. Un PR y el issue de su rama `claude/issue-N-*` van
// siempre juntos.
//
// Run sin ítem identificable: del Creator o del Reviewer ⇒ `global: true` (gate
// global como hoy: no se arriesga un `markReady` ni un relanzamiento a mitad de
// una sesión que no sabemos ubicar); de otro workflow (p. ej. `Epic Merge` por
// `workflow_run`) ⇒ no cierra el gate para nadie (anti-carrera: `LIVENESS_MIN`).
// Lectura de runs o de issues caída ⇒ `global: true` (fail-closed, statu quo).
//
// Vive en `.cjs` porque el scan (`actions/github-script@v7`) carga con `require`
// desde el checkout sparse `.cola-central`. Banco: `scripts/check-en-vuelo.mjs`
// (módulo) y `scripts/check-watchdog-gate0.mjs` (integración).

const RAMA_ISSUE_RE = /^claude\/issue-(\d+)-/;
// Mismos filtros que el Gate 0 de siempre (runs fantasma y cascarones, AP-081).
const MAX_RUN_AGE_H = 6;
const QUEUED_GRACE_MIN = 2;
// Tope de páginas de runs por estado: la lista va por creación descendente y se
// corta en `MAX_RUN_AGE_H`; si aun así se llenan todas, el conjunto podría quedar
// truncado ⇒ fail-closed (`global: true`).
const MAX_PAGINAS = 5;
const POR_PAGINA = 100;

const issueDeRama = ref => {
  const m = String(ref || '').match(RAMA_ISSUE_RE);
  return m ? Number(m[1]) : null;
};

// Pura. `runs`: runs VIVOS ya filtrados (workflow del pipeline, edad, cascarones).
// `prs`: [{ number, title, head: { ref } }]; `issues`: [{ number, title }];
// `workflows`: { creator, reviewer } (nombres de workflow).
// ⇒ { items: Set<number>, global, motivo, creatorVivo }.
function itemsEnVuelo(runs, { prs = [], issues = [], workflows = {} } = {}) {
  const items = new Set();
  const creatorVivo = (runs || []).some(r => r && r.name === workflows.creator);
  const prsDeIssue = n => prs.filter(p => issueDeRama(p.head && p.head.ref) === n);
  const addPr = p => { items.add(p.number); const n = issueDeRama(p.head && p.head.ref); if (n) items.add(n); };
  const addIssue = n => { items.add(n); for (const p of prsDeIssue(n)) items.add(p.number); };
  for (const r of runs || []) {
    if (!r) continue;
    let hit = false;
    for (const x of r.pull_requests || []) {
      const num = x && x.number;
      if (!num) continue;
      const p = prs.find(q => q.number === num);
      if (p) addPr(p); else items.add(num);
      hit = true;
    }
    if (r.head_branch) {
      for (const p of prs) if (p.head && p.head.ref === r.head_branch) { addPr(p); hit = true; }
      const n = issueDeRama(r.head_branch);
      if (n) { addIssue(n); hit = true; }
    }
    if (r.display_title) {
      for (const p of prs) if (p.title === r.display_title) { addPr(p); hit = true; }
      for (const i of issues) if (i.title === r.display_title) { addIssue(i.number); hit = true; }
    }
    if (!hit && (r.name === workflows.creator || r.name === workflows.reviewer)) {
      return { items, global: true, motivo: `run ${r.id} de «${r.name}» sin ítem identificable`, creatorVivo };
    }
  }
  return { items, global: false, motivo: null, creatorVivo };
}

// Filtro anti-fantasma del Gate 0 (AP-081), extraído para reutilizarlo (AP-160,
// post-step de auditoría de `claude-code.yml`): fuera los runs con más de
// `MAX_RUN_AGE_H` y, entre los `queued`, los que pasada `QUEUED_GRACE_MIN` tienen
// 0 jobs (cascarones). `status` fuerza el estado de todos los `runs` (el listado
// por estado); sin él, se usa `r.status`. Jobs ilegibles ⇒ cuenta como vivo.
async function runsVivos({ github, O, runs = [], status = null, ahoraMs = Date.now() }) {
  const ageMin = iso => (ahoraMs - new Date(iso).getTime()) / 60000;
  const vivos = [];
  for (const r of runs || []) {
    if (!r || !(ageMin(r.created_at) < MAX_RUN_AGE_H * 60)) continue;
    if ((status || r.status) !== 'queued' || ageMin(r.created_at) < QUEUED_GRACE_MIN) { vivos.push(r); continue; }
    let jobs = 1;   // ilegible ⇒ cuenta como vivo
    try { jobs = Number((await github.rest.actions.listJobsForWorkflowRun({ ...O, run_id: r.id, per_page: 1 })).data.total_count) || 0; }
    catch (e) { jobs = 1; }
    if (jobs > 0) vivos.push(r);
  }
  return vivos;
}

// Lee runs vivos e issues y calcula el conjunto. `pipeline`: nombres de workflow
// del pipeline; `prs`: los PRs abiertos que ya leyó el scan. Nunca lanza.
async function enVueloDelRepo({ github, O, pipeline = [], workflows = {}, prs = [], ahoraMs = Date.now(), warn = () => {} }) {
  const fallo = motivo => { warn(`Gate 0 por ítem: ${motivo} — gate global (fail-closed, statu quo).`); return { items: new Set(), global: true, motivo, creatorVivo: true }; };
  const ageMin = iso => (ahoraMs - new Date(iso).getTime()) / 60000;
  const vivos = [];
  for (const status of ['in_progress', 'queued']) {
    let candidatos = [];
    try {
      let completa = false;
      for (let page = 1; page <= MAX_PAGINAS; page++) {
        const { data } = await github.rest.actions.listWorkflowRunsForRepo({ ...O, status, per_page: POR_PAGINA, page });
        const rs = (data && data.workflow_runs) || [];
        candidatos.push(...rs.filter(r => pipeline.includes(r.name) && ageMin(r.created_at) < MAX_RUN_AGE_H * 60));
        if (rs.length < POR_PAGINA || rs.some(r => !(ageMin(r.created_at) < MAX_RUN_AGE_H * 60))) { completa = true; break; }
      }
      if (!completa) return fallo(`más de ${MAX_PAGINAS * POR_PAGINA} runs \`${status}\` en ${MAX_RUN_AGE_H} h (lista posiblemente truncada)`);
    } catch (e) { return fallo(`runs \`${status}\` ilegibles (${e.message})`); }
    vivos.push(...await runsVivos({ github, O, runs: candidatos, status, ahoraMs }));
  }
  if (!vivos.length) return { items: new Set(), global: false, motivo: null, creatorVivo: false };
  let issues;
  try {
    issues = (await github.paginate(github.rest.issues.listForRepo, { ...O, state: 'open', per_page: 100 }))
      .filter(i => !i.pull_request).map(i => ({ number: i.number, title: i.title }));
  } catch (e) { return fallo(`issues abiertos ilegibles (${e.message})`); }
  // Issue de la rama de un PR de agente fuera del listado (cerrado, p. ej.): su
  // título se lee aparte. 404 ⇒ no hay título que casar; otro error ⇒ el PR y su
  // issue cuentan como en vuelo (fail-closed POR ÍTEM).
  const forzados = new Set();
  const conocidos = new Set(issues.map(i => i.number));
  for (const p of prs) {
    const n = issueDeRama(p.head && p.head.ref);
    if (!n || conocidos.has(n)) continue;
    conocidos.add(n);
    try {
      const { data } = await github.rest.issues.get({ ...O, issue_number: n });
      if (data && data.title) issues.push({ number: n, title: data.title });
    } catch (e) {
      if (e && e.status === 404) continue;
      forzados.add(n); forzados.add(p.number);
      warn(`Gate 0 por ítem: issue #${n} de la rama de PR #${p.number} ilegible (${e.message}) — el par cuenta como en vuelo.`);
    }
  }
  const r = itemsEnVuelo(vivos, { prs, issues, workflows });
  for (const n of forzados) r.items.add(n);
  return r;
}

// ── Dedupe de arm por ítem (AP-169, central#505; ruling mensual 2026-12-23,
// posición 47, punto 1 y enmienda del Architect a la ronda 3). Lo llama el guard
// serial de `claude-code.yml` ANTES del bloque de pausa y de la salida por
// `serial-ok`: un arm desde el issue N es NO-OP con rastro (`arm-duplicado`) si
// hay OTRO run del workflow del Creator `in_progress`/`queued` cuyo ítem es N
// (la identidad de `itemsEnVuelo`), con `run_id` MENOR que el propio y con su
// sesión aún posible. Ganador = el de menor id (AP-033 Change B): de dos runs
// vivos de N, todos calculan el mismo y solo ese sigue.
//
// Qué run NO es contendiente (regla de vida de `check_flight`, AP-100 §1 y
// AP-108 (b2)):
//   · su job del Creator está entero `skipped`, o su step `Run Claude Code` está
//     `completed` — con `skipped` (un guard lo encoló o lo retuvo: nunca hubo
//     sesión) o con cualquier otra conclusión (la sesión ya terminó: lo que
//     queda son post-steps `always()`, que no abren otra sesión sobre la rama;
//     un re-arm que ellos mismos publican —`audit-rearm-auto` AP-127,
//     `rearm-enmienda` central#327— no se traga);
//   · ya pasó su step de entrega de diferidos (AP-100 §1, central#327);
//   · es el run que el disparador exime con `rearm-enmienda-run: <id>`;
//   · está `queued` sin jobs pasada la gracia de `QUEUED_GRACE_MIN` (cascarón).
// `serial-activo` NO entra aquí (crítica ronda 1 [D]): el lock huérfano sigue
// yendo a la liveness del holder de AP-049. FAIL-OPEN en toda la cadena: runs o
// jobs ilegibles ⇒ no hay duplicado (el arm sigue al guard de siempre).
// ⇒ { duplicado, ganador, url, motivo, sinSesion }. `sinSesion`: ids de los runs
// de N de id menor descartados por la regla de vida; el guard serial los saca
// también de los contendientes del cinturón mismo-issue (AP-033 Change B), que
// si no cedería ante un run retenido (caso (o) del banco).
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const REARM_RUN_RE = /^[ \t]*<!--\s*rearm-enmienda-run:\s*(\d+)\s*-->[ \t]*$/m;
const SESION_STEP = 'Run Claude Code';
const ENTREGA_STEP_RE = /^Entregar enmiendas y disparos diferidos/;

// Pura: ¿el run, con sus `jobs`, puede tener (o tener aún) una sesión viva?
function sesionPosible(run, jobs, { ahoraMs = Date.now() } = {}) {
  const js = jobs || [];
  if (!js.length) {
    const edadMin = (ahoraMs - new Date(run && run.created_at).getTime()) / 60000;
    return !(run && run.status === 'queued' && edadMin >= QUEUED_GRACE_MIN);
  }
  const creator = js.filter(j => j && (j.name === 'claude' || / \/ claude$/.test(j.name || '')));
  const pool = creator.length ? creator : js;
  if (pool.every(j => j.conclusion === 'skipped')) return false;
  const pasos = pool.flatMap(j => j.steps || []);
  const sesion = pasos.find(st => st.name === SESION_STEP);
  if (sesion && sesion.status === 'completed') return false;
  const entrega = pasos.find(st => ENTREGA_STEP_RE.test(st.name || ''));
  if (entrega && entrega.status === 'completed') return false;
  return true;
}

async function armDuplicado({ github, owner, repo, issue, runId, workflow, trigger = null, ahoraMs = Date.now(), warn = () => {} }) {
  const n = Number(issue && issue.number);
  const sinSesion = [];
  const nada = motivo => ({ duplicado: false, ganador: null, url: null, motivo, sinSesion });
  if (!n || !runId || !workflow) return nada('sin ítem, run o workflow');
  const runs = [];
  try {
    for (const status of ['in_progress', 'queued']) {
      const { data } = await github.rest.actions.listWorkflowRunsForRepo({ owner, repo, status, per_page: 100 });
      runs.push(...((data && data.workflow_runs) || []).filter(r => r && r.name === workflow && r.id < runId
        && (ahoraMs - new Date(r.created_at).getTime()) < MAX_RUN_AGE_H * 3600000)
        .map(r => ({ ...r, status: r.status || status })));
    }
  } catch (e) {
    warn(`arm duplicado: runs ilegibles (${e.message}) — fail-open, guard de siempre.`);
    return nada('runs ilegibles');
  }
  if (!runs.length) return nada('sin otro run del Creator de id menor');
  let prs = [];
  try { prs = ((await github.rest.pulls.list({ owner, repo, state: 'open', per_page: 100 })).data || []).filter(p => issueDeRama(p.head && p.head.ref) === n); }
  catch (e) { warn(`arm duplicado: pulls.list falló (${e.message}); identidad solo por rama y título del issue.`); }
  let exento = null;
  if (trigger && TRUSTED.has(trigger.author_association)) {
    const mx = String(trigger.body || '').match(REARM_RUN_RE);
    if (mx) exento = Number(mx[1]);
  }
  const deN = runs.filter(r => r.id !== exento
    && itemsEnVuelo([r], { prs, issues: [{ number: n, title: issue.title }] }).items.has(n))
    .sort((a, b) => a.id - b.id);
  for (const r of deN) {
    let jobs;
    try { jobs = ((await github.rest.actions.listJobsForWorkflowRun({ owner, repo, run_id: r.id, per_page: 50 })).data || {}).jobs || []; }
    catch (e) { warn(`arm duplicado: jobs del run ${r.id} ilegibles (${e.message}) — no cuenta (fail-open).`); continue; }
    if (sesionPosible(r, jobs, { ahoraMs })) {
      return { duplicado: true, ganador: r.id, url: r.html_url || null, motivo: `run ${r.id} (${r.status}) vivo para #${n}`, sinSesion };
    }
    sinSesion.push(r.id);
  }
  return nada('ningún run de id menor con sesión posible');
}

module.exports = { itemsEnVuelo, enVueloDelRepo, runsVivos, issueDeRama, MAX_RUN_AGE_H, QUEUED_GRACE_MIN, sesionPosible, armDuplicado };
