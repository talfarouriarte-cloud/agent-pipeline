'use strict';
// ci-head — estado de CI del head de un PR, materializado en fichero para el
// Reviewer (AP-137, central#399, ruling mensual 2026-11-01, posición 16).
//
// El PAT fino no tiene el permiso Checks (los tokens finos de GitHub no lo
// ofrecen): `gh pr checks` y `check-runs/<job>/annotations` daban 403 con él
// (AP-134, 10/10 paneles del lote finplan 2026-11-01). El `GITHUB_TOKEN` del job
// sí admite `checks: read`; con él, un step determinista de `reviewer.yml` lee el
// CI del head y escribe `.pipeline/ci-head.md`, fuente primaria del ítem «Estado
// de CI en el momento del veredicto» de `docs/agents/reviewer.md`.
//
// Llamador: `reviewer.yml`, step «Estado de CI del head (AP-137)», que carga
// `${GITHUB_WORKSPACE}/scripts/ci-head.cjs` (graft-vendored). NUNCA lanza:
// cualquier error se devuelve como texto `lectura de CI falló: <status> <message>`
// (fail-open — el Reviewer corre igual y dice literal que no pudo leer).
//
// POR QUÉ VIVE AQUÍ (AP-068): el JS embebido en `.github/workflows/**` no lo
// ejecuta un banco; este sí. Banco: `scripts/check-ci-head.mjs`.

const MAX_ANOTACIONES = 20;
const MAX_MENSAJE = 300;
const CONCLUSIONES_CON_ANOTACIONES = new Set(['failure', 'timed_out']);

// Lo que NO es CI (crítica del Reviewer en #402, 🟡): `listForRef` devuelve TODOS
// los check-runs del head, también los jobs de agentes del pipeline, que el stub
// llama desde su job `call` (`call / Reviewer`, `call / claude`…). Un `call /
// Reviewer` muerto por presupuesto (AP-025) queda en `failure` sobre el head y,
// leído como CI, haría al Reviewer re-armado emitir REVIEW contra un Creator sin
// nada que arreglar. Nombres = `name` (o clave) de los jobs de los reusables
// `workflow_call`; el banco comprueba que la lista no se desfasa del árbol.
//
// `hayCiRojo` (AP-158, central#448): el veredicto «¿hay CI en rojo en el head?»
// que exige el cap de convergencia NITS (AP-053) antes de su LGTM determinista.
// Excluye lo que no es CI (`esDelPipeline`, `CONTEXTOS_PIPELINE`): un Reviewer o
// un `epic-merge` muertos sobre el head no son CI y no deben apagar el cap. Rojo =
// check run `completed` con `conclusion` en `failure`, `timed_out` o
// `startup_failure`, o status cuyo ÚLTIMO `state` por contexto es `failure` o
// `error`; `cancelled`, `action_required`, `neutral`, `skipped` y lo que está en
// curso no lo son. La sección entre las marcas se copia LITERAL en el step
// `nitscap_pre` de `reviewer.yml` (corre antes del graft y no puede hacer
// `require`); `scripts/check-nitscap.mjs` compara los dos textos.
// ── copia-nitscap:inicio ── (copia LITERAL en `nitscap_pre` de reviewer.yml; el banco compara el texto)
const JOBS_PIPELINE = new Set(['claude', 'Crítica del issue', 'epic-merge', 'Process review', 'Reviewer', 'Revisor de ley', 'detect', 'architect', 'detect-failure-belt', 'Métricas de la suite', 'Suite steward']);
const CONTEXTOS_PIPELINE = new Set(['epic-merge / gate', 'watchdog / turno']);
const esDelPipeline = (nombre) => {
  const m = /^call \/ (.+)$/.exec(String(nombre || ''));
  return !!m && JOBS_PIPELINE.has(m[1]);
};
const CONCLUSIONES_ROJAS = new Set(['failure', 'timed_out', 'startup_failure']);
const ESTADOS_ROJOS = new Set(['failure', 'error']);
function hayCiRojo(checkRuns, statuses) {
  const runRojo = (checkRuns || []).some(r => !esDelPipeline(r.name) && r.status === 'completed' && CONCLUSIONES_ROJAS.has(r.conclusion));
  // Último `state` por contexto: el de `updated_at` (o `created_at`) mayor; a
  // igualdad, el primero (la API los da del más nuevo al más viejo).
  const ultimo = new Map();
  for (const s of statuses || []) {
    if (CONTEXTOS_PIPELINE.has(s.context)) continue;
    const t = Date.parse(s.updated_at || s.created_at || '') || 0;
    const prev = ultimo.get(s.context);
    if (!prev || t > prev.t) ultimo.set(s.context, { t, state: s.state });
  }
  return runRojo || [...ultimo.values()].some(u => ESTADOS_ROJOS.has(u.state));
}
// ── copia-nitscap:fin ──

// Mensaje de una anotación en una línea y como mucho MAX_MENSAJE caracteres
// (el último es `…` si se cortó).
function truncar(msg) {
  const s = String(msg == null ? '' : msg).replace(/\s*\n\s*/g, ' ').trim();
  return s.length > MAX_MENSAJE ? `${s.slice(0, MAX_MENSAJE - 1)}…` : s;
}

function fallo(e) {
  const status = (e && (e.status ?? (e.response && e.response.status))) || 'sin-status';
  const message = String((e && e.message) || e || 'error desconocido').replace(/\s*\n\s*/g, ' ').trim();
  return `lectura de CI falló: ${status} ${message}`;
}

function cabecera(ahora, sha) {
  return `<!-- ci-head --> Lectura de CI: ${ahora.toISOString()} · SHA ${sha || 'desconocido'}`;
}

// Lee check-runs, estado combinado y anotaciones de los check-runs fallidos del
// `sha`. Devuelve el markdown completo (primera línea: hora y SHA).
async function leerCiHead({ github, owner, repo, sha, ahora = new Date() }) {
  const lineas = [cabecera(ahora, sha), ''];
  try {
    const { data: cr } = await github.rest.checks.listForRef({ owner, repo, ref: sha, per_page: 100 });
    const runs = (cr && cr.check_runs) || [];
    const parcial = cr && cr.total_count > runs.length ? ` de ${cr.total_count}; solo la primera página` : '';
    const ci = runs.filter(r => !esDelPipeline(r.name));
    const pipeline = runs.filter(r => esDelPipeline(r.name));
    const fila = r => `- \`${r.name}\` — status: ${r.status}, conclusion: ${r.conclusion == null ? '(pendiente)' : r.conclusion}`;
    lineas.push(`## Check-runs del CI (${ci.length}${parcial})`, '');
    if (!ci.length) lineas.push('- (ninguno)');
    for (const r of ci) {
      lineas.push(fila(r));
      if (!CONCLUSIONES_CON_ANOTACIONES.has(r.conclusion)) continue;
      const { data: an } = await github.rest.checks.listAnnotations({ owner, repo, check_run_id: r.id, per_page: MAX_ANOTACIONES });
      const todas = an || [];
      for (const a of todas.slice(0, MAX_ANOTACIONES)) {
        lineas.push(`  - ${a.path}:${a.start_line} — ${truncar(a.message)}`);
      }
    }
    // Sin anotaciones: no son CI y su rojo no es hallazgo contra el Creator.
    lineas.push('', `## Check-runs del pipeline — jobs de agentes, NO son CI (${pipeline.length})`, '');
    if (!pipeline.length) lineas.push('- (ninguno)');
    for (const r of pipeline) lineas.push(fila(r));
    const { data: cs } = await github.rest.repos.getCombinedStatusForRef({ owner, repo, ref: sha, per_page: 100 });
    const statuses = (cs && cs.statuses) || [];
    const ctx = s => `- \`${s.context}\` — ${s.state}${s.description ? ` (${truncar(s.description)})` : ''}`;
    const sCi = statuses.filter(s => !CONTEXTOS_PIPELINE.has(s.context));
    const sPipe = statuses.filter(s => CONTEXTOS_PIPELINE.has(s.context));
    lineas.push('', `## Estado combinado: ${(cs && cs.state) || '(desconocido)'}${sPipe.length ? ' (GitHub lo calcula incluyendo los contextos del pipeline)' : ''}`, '');
    if (!sCi.length) lineas.push('- (sin contextos de CI)');
    for (const s of sCi) lineas.push(ctx(s));
    if (sPipe.length) {
      lineas.push('', '### Contextos del pipeline — NO son CI', '');
      for (const s of sPipe) lineas.push(ctx(s));
    }
    return `${lineas.join('\n')}\n`;
  } catch (e) {
    return `${cabecera(ahora, sha)}\n\n${fallo(e)}\n`;
  }
}

// Variante del step: resuelve el head REAL en este instante (`pulls.get`; el SHA
// del payload puede ser viejo tras un relabel `needs-review`) y lee su CI. Un
// fallo de `pulls.get` lleva su propio `<status> <message>`, no se rotula como
// módulo ausente (crítica ronda 3, no bloqueante).
async function leerCiHeadPr({ github, owner, repo, pull_number, ahora = new Date() }) {
  let sha;
  try {
    const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number });
    sha = pr && pr.head && pr.head.sha;
    if (!sha) throw Object.assign(new Error(`pulls.get #${pull_number} sin head.sha`), { status: 'sin-sha' });
  } catch (e) {
    return `${cabecera(ahora, null)}\n\n${fallo(e)}\n`;
  }
  return leerCiHead({ github, owner, repo, sha, ahora });
}

module.exports = { leerCiHead, leerCiHeadPr, truncar, hayCiRojo, CONCLUSIONES_ROJAS, ESTADOS_ROJOS, esDelPipeline, JOBS_PIPELINE, CONTEXTOS_PIPELINE, MAX_ANOTACIONES, MAX_MENSAJE };
