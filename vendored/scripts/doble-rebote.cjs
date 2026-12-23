'use strict';
// doble-rebote — cortacircuito de doble rebote del Watchdog SENSIBLE A PROGRESO
// (AP-167, central#516, ruling mensual 2026-12-23, posición 45).
//
// Los dos caminos de `stalled` del scan (`watchdog.yml`: evento `labeled=stalled`
// y re-derivación por estado AP-038) contaban los `autonomous-decision` de TODA la
// vida del ítem y con 2+ ponían `human-needed`. El contrato de `watchdog.md`
// («Cortacircuito final único — sensible a progreso») pide otra cosa: con merges
// verdes de la cadena entre dos escaladas es convergencia y se sigue sin humano.
// Medido: asesoramiento#4988 (E1 de la épica ADR-391), 3 `human-needed` sobre una
// cadena con 6 merges verdes entre escaladas, ~63 min parada.
//
// Criterio (único para los dos caminos):
//   - comentarios del ítem paginados (antes, `per_page: 100` sin paginar);
//   - `autos` < 2 ⇒ anomalía `stalled-autonomous-resolve`, como siempre;
//   - `autos` >= 2 ⇒ `t0` = el más reciente entre el último `autonomous-decision`
//     y el último `watchdog-circuit-breaker`; se cuentan los PRs MERGEADOS con
//     `merged_at > t0` que pertenecen al ítem;
//   - ≥ 1 merge ⇒ convergencia (anomalía); 0 ⇒ cortacircuito; lectura de PRs
//     fallida o truncada sin merge ⇒ cortacircuito (fail-closed).
//
// Identidad PR ↔ ítem N: rama `claude/issue-N-*` (`issueDeRama` de `en-vuelo.cjs`)
// o body con `Closes #N` / `Refs #N` A INICIO DE LÍNEA. Ítem = PR: N es el issue de
// su rama `claude/issue-N-*`; sin esa forma, PRs cuyo body diga `Refs #<PR>` a
// inicio de línea; el título NO identifica (a diferencia de `check_flight`).
//
// Vive en `.cjs` porque el scan (`actions/github-script@v7`) carga con `require`
// desde el checkout sparse `.cola-central`. Banco: `scripts/check-doble-rebote.mjs`.

const { issueDeRama } = require('./en-vuelo.cjs');

const MARCA_AUTO = '<!-- autonomous-decision -->';
const MARCA_CORTA = '<!-- watchdog-circuit-breaker -->';
// Páginas de PRs cerrados (por `updated` descendente) antes de declarar la lectura
// truncada. `merged_at > t0` implica `updated_at > t0`: se para al cruzar `t0`.
const MAX_PAGINAS = 5;
const POR_PAGINA = 100;

// Fecha sin parsear ⇒ +∞: ningún merge queda «después» (fail-closed).
const ts = x => { const t = Date.parse(x || ''); return Number.isNaN(t) ? Infinity : t; };
const ultimo = (cs, marca) => cs.filter(c => (c.body || '').includes(marca))
  .reduce((m, c) => Math.max(m, ts(c.created_at)), -Infinity);

// Pura. ⇒ { autos, t0, cortacircuitoVigente }. `cortacircuitoVigente`: hay un
// `watchdog-circuit-breaker` POSTERIOR al último `autonomous-decision` (la guarda
// del camino por estado; uno viejo ya resuelto no silencia el siguiente).
function leerEscaladas(comentarios) {
  const cs = comentarios || [];
  const autos = cs.filter(c => (c.body || '').includes(MARCA_AUTO)).length;
  const tAuto = ultimo(cs, MARCA_AUTO);
  const tCorta = ultimo(cs, MARCA_CORTA);
  return { autos, t0: Math.max(tAuto, tCorta), cortacircuitoVigente: tCorta > tAuto };
}

// Pura. Predicado de pertenencia de un PR al ítem. `numero`: el ítem; `ramaItem`:
// la rama del ítem si es un PR (null si es un issue).
function perteneceA({ numero, ramaItem = null, esPr = false }) {
  const n = esPr ? issueDeRama(ramaItem) : numero;
  if (n) {
    const body = new RegExp(`^\\s*(Closes|Refs)\\s+#${n}\\b`, 'm');
    return p => issueDeRama(p && p.head && p.head.ref) === n || body.test((p && p.body) || '');
  }
  if (esPr) {
    const body = new RegExp(`^\\s*Refs\\s+#${numero}\\b`, 'm');
    return p => body.test((p && p.body) || '');
  }
  return () => false;
}

// Pura. PRs del ítem mergeados después de `t0`.
function mergesTras(prs, t0, pertenece) {
  return (prs || []).filter(p => p && p.merged_at && ts(p.merged_at) > t0 && ts(p.merged_at) !== Infinity && pertenece(p));
}

// PRs cerrados con `updated_at > t0`, paginando por `updated` descendente.
// ⇒ { prs, truncado }. Lanza si la API lanza.
async function prsCerradosTras({ github, O, t0 }) {
  const prs = [];
  for (let page = 1; page <= MAX_PAGINAS; page++) {
    const { data } = await github.rest.pulls.list({ ...O, state: 'closed', sort: 'updated', direction: 'desc', per_page: POR_PAGINA, page });
    const lote = data || [];
    prs.push(...lote);
    if (lote.length < POR_PAGINA) return { prs, truncado: false };
    if (lote.some(p => ts(p.updated_at) <= t0)) return { prs, truncado: false };
  }
  return { prs, truncado: true };
}

// Decisión del scan para un ítem `stalled`.
// ⇒ { accion: 'anomalia' | 'cortacircuito', autos, merges: [números],
//     cortacircuitoVigente, motivo }.
// Lanza solo si falla la lectura de COMENTARIOS (el llamador conserva su
// `try/catch` de siempre: sin comentarios no hay decisión).
async function decidirDobleRebote({ github, O, numero, esPr = false, ramaItem = null, warn = () => {} }) {
  const cs = await github.paginate(github.rest.issues.listComments, { ...O, issue_number: numero, per_page: 100 });
  const { autos, t0, cortacircuitoVigente } = leerEscaladas(cs);
  if (autos < 2) return { accion: 'anomalia', autos, merges: [], cortacircuitoVigente, motivo: 'menos de 2 decisiones autónomas' };
  if (t0 === Infinity) return { accion: 'cortacircuito', autos, merges: [], cortacircuitoVigente, motivo: 'fecha de la última escalada ilegible (fail-closed)' };
  let rama = ramaItem;
  let lectura;
  try {
    if (esPr && !rama) {
      const { data } = await github.rest.pulls.get({ ...O, pull_number: numero });
      rama = (data && data.head && data.head.ref) || null;
    }
    lectura = await prsCerradosTras({ github, O, t0 });
  } catch (e) {
    warn(`#${numero}: lectura de PRs para el doble rebote falló (${e.message}) ⇒ cortacircuito (fail-closed, AP-167).`);
    return { accion: 'cortacircuito', autos, merges: [], cortacircuitoVigente, motivo: 'lectura de PRs fallida (fail-closed)' };
  }
  const merges = mergesTras(lectura.prs, t0, perteneceA({ numero, ramaItem: rama, esPr })).map(p => p.number);
  if (merges.length) return { accion: 'anomalia', autos, merges, cortacircuitoVigente, motivo: 'convergencia' };
  if (lectura.truncado) warn(`#${numero}: lectura de PRs truncada (${MAX_PAGINAS} páginas) sin merge posterior ⇒ cortacircuito (fail-closed, AP-167).`);
  return { accion: 'cortacircuito', autos, merges: [], cortacircuitoVigente, motivo: lectura.truncado ? 'lectura de PRs truncada (fail-closed)' : 'sin merges desde la última escalada' };
}

module.exports = { decidirDobleRebote, leerEscaladas, perteneceA, mergesTras, prsCerradosTras, MARCA_AUTO, MARCA_CORTA, MAX_PAGINAS };
