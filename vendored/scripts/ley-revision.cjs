'use strict';
// ley-revision — revisor de ley y camino `ley` de merge del PR del ADR (AP-152,
// central#470, ruling mensual 2026-12-01 posición 31 «470a»; origen finplan
// ADR-373 D31 y decisión del propietario del 2026-11-30: ADR y ley entran
// juntos, por PR, revisados por nivel y sin OK del propietario).
//
// Solo actúa en consumidores con la clave `ley` en `adr-lint.config.json` de la
// rama base (la de AP-151: `{ dir, desde, temasNivel2?, guardCheck? }`). Sin la
// clave, ningún camino cambia: el Reviewer de código convoca como hoy y
// `epic-merge` ignora las labels `ley:*`/`ley-revision:*`.
//
// QUIÉN LO USA.
//  - `reviewer.yml`, job `ley-revision`, post-step (checkout sparse
//    `.ley-central/vendored/scripts`): `decidirPostStep` convierte el veredicto
//    de la sesión en labels (PAT).
//  - `epic-merge.yml`, camino `ley` (checkout sparse `.epic-merge-central`):
//    `decidirMerge` y `estadoGuard`.
//  - El gate del job `review` de `reviewer.yml` corre ANTES de cualquier
//    checkout y no puede hacer `require`: lleva su propia lectura de la clave
//    (`esPrLey` + config de la base); el banco la ejercita sobre el step real.
//
// MARCADORES (fila en `protocol.md` § Marcadores):
//  - `<!-- ley-revision: lgtm|hallazgos ronda=N sha=<sha40> -->` — PRIMERA línea
//    del veredicto del revisor de ley (literal del ruling); `<sha40>` es el
//    `pull_request.head.sha` del evento del job y `N` la ronda, que el workflow
//    inyecta en el prompt; el post-step comprueba el SHA (como AP-139
//    Decisión 1). La ronda que cuenta es la del hilo (veredictos previos + 1),
//    no la declarada.
//  - `<!-- ley-revision-no-realizada -->` (literal del ruling) + `<!--
//    ley-revision-no-realizada-sha: <sha40> -->`, cada uno en su línea —
//    post-step, sesión sin veredicto para ese head: fail-open a
//    `ley-revision:lgtm` (como el Critic). El camino `ley` lo cuenta como un
//    `lgtm` sobre `<sha40>`.
//  - `<!-- ley-merge-bloqueado: <sha40> -->` — camino `ley` de `epic-merge`,
//    una vez por head, cuando no mergea. Sin labels: se reintenta re-poniendo la
//    label de merge.
//
// POR QUÉ VIVE AQUÍ (AP-068): banco `scripts/check-ley-revision.mjs`.

const NIVELES = { 'ley:n0': 0, 'ley:n1': 1, 'ley:n2': 2 };
const REV = {
  pendiente: 'ley-revision:pendiente',
  hallazgos: 'ley-revision:hallazgos',
  lgtm: 'ley-revision:lgtm',
  corregido: 'ley-revision:corregido',
};
// Labels cuyo `labeled` dispara el camino `ley` de `epic-merge`.
const DISPARADORES_MERGE = [REV.lgtm, REV.corregido, 'ley:n0'];
const HOLDS = ['pause-agents', 'human-needed', 'estado:esperando-architect'];
const RONDAS_N2 = 3;
const GUARD_SONDEO_MS = 10 * 60 * 1000;
const LEY_CONFIG = 'adr-lint.config.json';
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const VEREDICTO_RE = /^[ \t]*<!--\s*ley-revision:\s*(lgtm|hallazgos)(?:\s+ronda=(\d+))?\s+sha=([0-9a-f]{40})\s*-->[ \t]*$/;
const NO_REALIZADA_RE = /^[ \t]*<!--\s*ley-revision-no-realizada\s*-->[ \t]*$/m;
const NO_REALIZADA_SHA_RE = /^[ \t]*<!--\s*ley-revision-no-realizada-sha:\s*([0-9a-f]{40})\s*-->[ \t]*$/m;
const marcaBloqueo = (sha) => `<!-- ley-merge-bloqueado: ${sha} -->`;

const nombres = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l && l.name)).filter(Boolean);
const esPrLey = (labels) => nombres(labels).some((l) => l in NIVELES);

// Nivel por label. Más de una label `ley:nN` ⇒ ambiguo (no se adivina).
function nivelDe(labels) {
  const ns = [...new Set(nombres(labels).filter((l) => l in NIVELES).map((l) => NIVELES[l]))];
  return { nivel: ns.length === 1 ? ns[0] : null, ambiguo: ns.length > 1 };
}

// Clave `ley` del texto de `adr-lint.config.json`, o null sin clave. JSON
// ilegible ⇒ lanza (el llamante decide). `guardCheck` por defecto `registro`
// (AP-151 §1).
function cfgLeyDe(texto) {
  if (texto == null) return null;
  const ley = JSON.parse(texto).ley;
  if (ley == null || typeof ley !== 'object') return null;
  return { dir: String(ley.dir || '').replace(/\/+$/, ''), desde: ley.desde, guardCheck: typeof ley.guardCheck === 'string' && ley.guardCheck ? ley.guardCheck : 'registro' };
}
// Lectura por la API de contenidos en `ref`. 404 ⇒ null; otro fallo lanza.
async function cargarCfgLey({ github, owner, repo, ref }) {
  let data;
  try { ({ data } = await github.rest.repos.getContent({ owner, repo, path: LEY_CONFIG, ...(ref ? { ref } : {}) })); }
  catch (e) { if (e && e.status === 404) return null; throw e; }
  if (!data || typeof data.content !== 'string') throw new Error(`${LEY_CONFIG}: contenido no legible por la API`);
  return cfgLeyDe(Buffer.from(data.content, 'base64').toString('utf8'));
}

// Veredicto anclado a la PRIMERA línea no vacía del comentario.
function veredictoDe(body) {
  const primera = String(body || '').split('\n').find((l) => l.trim()) || '';
  const m = primera.match(VEREDICTO_RE);
  return m ? { veredicto: m[1], ronda: m[2] ? Number(m[2]) : null, sha: m[3] } : null;
}
// Veredictos de confianza en orden cronológico. El fail-open cuenta como `lgtm`
// sobre su SHA (`failOpen: true`): no es una ronda de revisión.
function veredictos(comments) {
  const out = [];
  for (const c of comments || []) {
    if (!c || !TRUSTED.has(c.author_association)) continue;
    const v = veredictoDe(c.body);
    if (v) { out.push({ ...v, created_at: c.created_at, failOpen: false }); continue; }
    const f = NO_REALIZADA_RE.test(String(c.body || '')) && String(c.body || '').match(NO_REALIZADA_SHA_RE);
    if (f) out.push({ veredicto: 'lgtm', sha: f[1], created_at: c.created_at, failOpen: true });
  }
  return out;
}

// Post-step del job `ley-revision`. `desde` = inicio del job (ISO): solo cuenta
// el veredicto publicado en ESTA ejecución y sobre el head del evento.
// Devuelve labels a poner/quitar, si hay `human-needed` y el comentario a
// publicar (fail-open o tope de rondas), o null.
// Ronda que toca a la convocatoria actual: veredictos reales del hilo + 1.
const rondaSiguiente = (comments) => veredictos(comments).filter((v) => !v.failOpen).length + 1;

function decidirPostStep({ labels, comments, headSha, desde }) {
  const { nivel } = nivelDe(labels);
  const vs = veredictos(comments).filter((v) => !v.failOpen);
  const t0 = desde ? Date.parse(desde) : 0;
  const idx = vs.map((v, i) => [v, i]).filter(([v]) => v.sha === headSha && Date.parse(v.created_at) >= t0).map(([, i]) => i).pop();
  const quitar = (...ls) => [REV.pendiente, ...ls];
  if (idx === undefined) {
    return { veredicto: null, ronda: vs.length, nivel, failOpen: true, humanNeeded: false,
      poner: [REV.lgtm], quitar: quitar(REV.hallazgos, REV.corregido), comentario: textoFailOpen(headSha) };
  }
  const v = vs[idx];
  const ronda = idx + 1;   // la del hilo; `v.ronda` (declarada) solo informa
  if (v.veredicto === 'lgtm') {
    return { veredicto: 'lgtm', ronda, nivel, failOpen: false, humanNeeded: false,
      poner: [REV.lgtm], quitar: quitar(REV.hallazgos, REV.corregido), comentario: null };
  }
  // hallazgos: N1 es una sola pasada (corrige el redactor y su post-step pone
  // `corregido`, AP-153; el Architect solo en redacción manual);
  // N2, hasta 3 rondas; la 3.ª con hallazgos ⇒ `human-needed` (sin `stalled`:
  // architect-resolve no gobierna PRs de ley).
  const humanNeeded = nivel === 2 && ronda >= RONDAS_N2;
  return { veredicto: 'hallazgos', ronda, nivel, failOpen: false, humanNeeded,
    poner: humanNeeded ? [REV.hallazgos, 'human-needed'] : [REV.hallazgos], quitar: quitar(REV.lgtm, REV.corregido),
    comentario: humanNeeded ? textoTope(headSha, ronda) : null };
}

function textoFailOpen(sha) {
  return [
    `**reviewer · revisor de ley sin veredicto** (AP-152): la sesión no publicó el veredicto \`ley-revision\` para \`${String(sha).slice(0, 7)}\`. Fail-open, como el Critic: \`ley-revision:lgtm\` sobre este head. Architect: la ley de este PR entra sin revisión; si la quieres, quita \`ley-revision:lgtm\` y vuelve a poner \`ley-revision:pendiente\` antes de que se mergee.`,
    '',
    '<!-- ley-revision-no-realizada -->',
    `<!-- ley-revision-no-realizada-sha: ${sha} -->`,
  ].join('\n');
}
function textoTope(sha, ronda) {
  return `**reviewer · revisor de ley, ronda ${ronda} con hallazgos** (AP-152): nivel 2 sin LGTM en ${RONDAS_N2} rondas sobre \`${String(sha).slice(0, 7)}\`. \`human-needed\`: decide el Architect del consumidor (sin \`stalled\`).`;
}

// ¿Solo ficheros de la ley y del registro? `docs/decisions/**` y cualquier
// `decisions.md`. Un renombrado cuenta por sus dos rutas.
const esRutaLey = (p) => /^docs\/decisions\//.test(p) || /(^|\/)decisions\.md$/.test(p);
function ficherosFuera(ficheros) {
  const fuera = [];
  for (const f of ficheros || []) {
    for (const p of [f && f.filename, f && f.previous_filename]) if (p && !esRutaLey(p)) fuera.push(p);
  }
  return [...new Set(fuera)];
}

// Eventos de la timeline del PR (`issues.listEventsForTimeline`), en orden.
// Último push: el máximo entre la fecha de committer de cada `committed`, el
// `created_at` de cada `head_ref_force_pushed` y `pushHead` (ISO: el `created_at`
// del primer run de Actions sobre el head, que nace con el push; la fecha de
// committer puede ser anterior al push: commit local a T0, label a T1, push a
// T2). Sin nada ⇒ null.
function ultimoPush(eventos, pushHead) {
  let t = pushHead && Number.isFinite(Date.parse(pushHead)) ? Date.parse(pushHead) : null;
  for (const e of eventos || []) {
    const s = e && e.event === 'committed' ? (e.committer && e.committer.date) : e && e.event === 'head_ref_force_pushed' ? e.created_at : null;
    const ms = s ? Date.parse(s) : NaN;
    if (Number.isFinite(ms) && (t === null || ms > t)) t = ms;
  }
  return t;
}
function labelPuestaEn(eventos, nombre) {
  let t = null;
  for (const e of eventos || []) {
    if (e && e.event === 'labeled' && e.label && e.label.name === nombre) {
      const ms = Date.parse(e.created_at);
      if (Number.isFinite(ms) && (t === null || ms > t)) t = ms;
    }
  }
  return t;
}
const posteriorAlPush = (eventos, nombre, pushHead) => {
  const l = labelPuestaEn(eventos, nombre);
  const p = ultimoPush(eventos, pushHead);
  return l !== null && (p === null || l > p);
};

// Estado del check del ADR guard sobre el head, desde los jobs de los runs de
// Actions de ese SHA (`[{ name, status, conclusion, started_at }]`). El nombre
// del check run es el del job; en un workflow llamado puede venir como
// `<llamante> / <job>`. Varios ⇒ el más reciente.
function estadoGuard(jobs, nombre) {
  const js = (jobs || []).filter((j) => j && (j.name === nombre || String(j.name || '').endsWith(` / ${nombre}`)))
    .sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0));
  if (!js.length) return 'ausente';
  const j = js[0];
  if (j.status !== 'completed') return 'en-curso';
  return j.conclusion === 'success' ? 'success' : 'rojo';
}

// Decisión del camino `ley` de `epic-merge`. `guard` es el estado de
// `estadoGuard` (o `vencido` tras agotar el sondeo). Acciones:
//  - `no-aplica`: el evento no es del camino `ley` (sin clave, otra base, otra
//    label); el llamante sale sin tocar nada.
//  - `hold`: kill-switch o escalada abierta (AP-136 § 4); sin marcador.
//  - `bloqueado`: no mergea; marcador `ley-merge-bloqueado` una vez por head.
//  - `esperar-guard`: guard en curso; el llamante sondea hasta 10 min.
//  - `merge`.
function decidirMerge({ cfgLey, trigger, labels, pausaCola, baseRef, defaultBranch, ficheros, comments, headSha, eventos, pushHead, guard }) {
  if (!cfgLey) return { accion: 'no-aplica', motivo: 'sin clave `ley` en la config de la base' };
  if (baseRef !== defaultBranch) return { accion: 'no-aplica', motivo: `PR contra \`${baseRef}\`, no contra la rama por defecto \`${defaultBranch}\`` };
  if (!DISPARADORES_MERGE.includes(trigger)) return { accion: 'no-aplica', motivo: `label \`${trigger}\` no dispara el camino ley` };
  const ls = nombres(labels);
  const hold = HOLDS.filter((h) => ls.includes(h));
  if (hold.length || pausaCola) return { accion: 'hold', motivo: `${[...hold, ...(pausaCola ? ['pausa-cola'] : [])].map((h) => '`' + h + '`').join(', ')}: no mergeo` };
  const fuera = ficherosFuera(ficheros);
  if (fuera.length) return { accion: 'bloqueado', motivo: `un PR de ley no lleva código: toca ${fuera.slice(0, 10).map((f) => '`' + f + '`').join(', ')}${fuera.length > 10 ? ` y ${fuera.length - 10} más` : ''}` };
  const { nivel, ambiguo } = nivelDe(ls);
  if (ambiguo) return { accion: 'bloqueado', motivo: 'varias labels `ley:nN`: nivel ambiguo' };
  if (trigger === REV.lgtm) {
    if (!ls.includes(REV.lgtm)) return { accion: 'bloqueado', motivo: '`ley-revision:lgtm` ya no está puesta' };
    const v = veredictos(comments).pop();
    if (!v || v.veredicto !== 'lgtm') return { accion: 'bloqueado', motivo: `el último veredicto de ley no es \`lgtm\` (${v ? v.veredicto : 'ninguno'})` };
    if (v.sha !== headSha) return { accion: 'bloqueado', motivo: `lgtm sobre otro head (\`${v.sha.slice(0, 7)}\`, head vivo \`${String(headSha).slice(0, 7)}\`): vuelve a pedir revisión con \`ley-revision:pendiente\`` };
  } else if (trigger === REV.corregido) {
    if (nivel !== 1) return { accion: 'bloqueado', motivo: '`ley-revision:corregido` solo vale en nivel 1 (`ley:n1`)' };
    if (!ls.includes(REV.corregido)) return { accion: 'bloqueado', motivo: '`ley-revision:corregido` ya no está puesta' };
    if (!posteriorAlPush(eventos, REV.corregido, pushHead)) return { accion: 'bloqueado', motivo: '`ley-revision:corregido` anterior al último push: quítala y vuelve a ponerla' };
  } else {
    if (nivel !== 0) return { accion: 'bloqueado', motivo: '`ley:n0` con otro nivel declarado' };
    if (!posteriorAlPush(eventos, 'ley:n0', pushHead)) return { accion: 'bloqueado', motivo: '`ley:n0` anterior al último push: quítala y vuelve a ponerla' };
  }
  if (guard === 'success') return { accion: 'merge', motivo: `guard \`${cfgLey.guardCheck}\` verde` };
  if (guard === 'en-curso') return { accion: 'esperar-guard', motivo: `guard \`${cfgLey.guardCheck}\` en curso` };
  return { accion: 'bloqueado', motivo: `guard \`${cfgLey.guardCheck}\` ${guard || 'ausente'} sobre el head` };
}

// Una vez por head: ¿ya hay un `ley-merge-bloqueado` de confianza para `sha`?
const yaBloqueado = (comments, sha) => (comments || []).some((c) => c && TRUSTED.has(c.author_association) && String(c.body || '').includes(marcaBloqueo(sha)));
const textoBloqueo = (sha, motivo) =>
  `**epic-merge · camino ley: no mergeo** (AP-152) sobre \`${String(sha).slice(0, 7)}\`: ${motivo}. Sin labels: se reintenta re-poniendo la label de merge (\`ley:n0\`, \`ley-revision:corregido\` o \`ley-revision:lgtm\`).\n\n${marcaBloqueo(sha)}`;

module.exports = {
  NIVELES, REV, DISPARADORES_MERGE, HOLDS, RONDAS_N2, GUARD_SONDEO_MS, LEY_CONFIG,
  VEREDICTO_RE, NO_REALIZADA_RE, NO_REALIZADA_SHA_RE, marcaBloqueo,
  esPrLey, nivelDe, cfgLeyDe, cargarCfgLey, veredictoDe, veredictos, rondaSiguiente, decidirPostStep,
  textoFailOpen, textoTope, esRutaLey, ficherosFuera, ultimoPush, labelPuestaEn, posteriorAlPush,
  estadoGuard, decidirMerge, yaBloqueado, textoBloqueo,
};
