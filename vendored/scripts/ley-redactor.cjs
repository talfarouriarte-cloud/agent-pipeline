'use strict';
// ley-redactor — redactor de ley sobre la rama del PR del ADR y resumen al merge
// de nivel 2 (AP-153, central#473, ruling mensual 2026-12-01 posición 32,
// «470b»; origen finplan ADR-373 D31 y decisión del propietario del 2026-11-30).
// Cierra la parte del redactor del régimen manual: el Architect del consumidor
// deja de redactar la ley a mano en N1/N2; pone `ley:nN` y el pipeline redacta,
// revisa (AP-152) y mergea.
//
// Solo actúa en consumidores con la clave `ley` en `adr-lint.config.json` de la
// rama base (AP-151). Sin la clave, nada cambia: el Creator corre como hoy y
// `epic-merge` ignora `ley:n1|n2` y `ley-revision:hallazgos`.
//
// QUIÉN LO USA.
//  - `claude-code.yml`, step `ley_ruta` (checkout sparse `.cola-central`):
//    `decidirRuta` — en un PR con `ley:n1|n2` y la clave, TODO arm (mención,
//    `ping-creator`, re-arm de `entrega_enmiendas`, de architect-resolve)
//    arranca el redactor en lugar del Creator; `promptRedactor` conmuta el
//    prompt del MISMO step `Run Claude Code` (el que `check_flight` reconoce
//    como sesión viva).
//  - `claude-code.yml`, post-step «Materializar el terminal del redactor de
//    ley»: `decidirPostStep` convierte el terminal en labels (PAT).
//  - `epic-merge.yml` (checkout sparse `.epic-merge-central`): `decidirArm`
//    (arm inicial único por PR, arm de corrección por `(modo, sha)`,
//    convivencia con la redacción manual) y `resumenN2` (camino `ley`, tras
//    mergear un `ley:n2`).
//
// MARCADORES (fila en `protocol.md` § Marcadores):
//  - `<!-- ley-redactor-arm: modo=inicial|correccion sha=<sha40> -->` — ping de
//    `epic-merge` (PAT), junto a `<!-- ping-creator -->` (sin él el job de
//    `claude-code.yml` no arranca). Trazabilidad y deduplicación; NO enruta (el
//    enrutado es por label).
//  - `<!-- ley-redactor: hecho nivel=N -->`, `<!-- ley-redactor:
//    correccion-hecha nivel=N -->`, `<!-- ley-redactor: bloqueado — <motivo> -->` —
//    terminal del redactor, en línea propia de su comentario de cierre. N = el
//    efectivo final de la línea `ADR-LEY` del lint (el máximo si hay varias).
//  - `<!-- ley-redaccion-manual -->` — `epic-merge`, cuando la primera label
//    `ley:nN` llega con `<ley.dir>/temas/` ya tocado: redacta el Architect; ni
//    arm inicial ni de corrección, y el enrutado no arranca nada.
//  - `<!-- ley-redactor-no-interviene -->` — aviso único del enrutado en un PR
//    con redacción manual.
//  - `<!-- ley-resumen-n2 -->` — resumen del camino `ley` tras mergear un N2.
//
// POR QUÉ VIVE AQUÍ (AP-068): banco `scripts/check-ley-redactor.mjs`.

const LR = require('./ley-revision.cjs');

const NIVELES_REDACTOR = { 'ley:n1': 1, 'ley:n2': 2 };
const REV = LR.REV;
const ESPERANDO = 'estado:esperando-architect';
// `labeled` que arman al redactor en `epic-merge`.
const DISPARADORES_ARM = ['ley:n1', 'ley:n2', REV.hallazgos];
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const BOT = 'claude[bot]';

const ARM_RE = /^[ \t]*<!--\s*ley-redactor-arm:\s*modo=(inicial|correccion)\s+sha=([0-9a-f]{40})\s*-->[ \t]*$/gm;
const MANUAL_RE = /^[ \t]*<!--\s*ley-redaccion-manual\s*-->[ \t]*$/m;
const NO_INTERVIENE_RE = /^[ \t]*<!--\s*ley-redactor-no-interviene\s*-->[ \t]*$/m;
// `bloqueado — <motivo>` (literal del ruling); el motivo no puede contener `>`.
const TERMINAL_RE = /^[ \t]*<!--\s*ley-redactor:\s*(hecho|correccion-hecha|bloqueado)(?:\s+nivel=([012]))?(?:\s*[—–-]+\s*([^>]*?))?\s*-->[ \t]*$/m;
const MARCA_MANUAL = '<!-- ley-redaccion-manual -->';
const MARCA_NO_INTERVIENE = '<!-- ley-redactor-no-interviene -->';
const MARCA_RESUMEN = '<!-- ley-resumen-n2 -->';
const marcaArm = (modo, sha) => `<!-- ley-redactor-arm: modo=${modo} sha=${sha} -->`;

const nombres = (labels) => (labels || []).map((l) => (typeof l === 'string' ? l : l && l.name)).filter(Boolean);
// Código citado fuera: un marcador en un bloque cercado no es un marcador.
const sinBloques = (raw) => String(raw || '').replace(/```[\s\S]*?```/g, ' ');
const deConfianza = (c) => !!c && TRUSTED.has(c.author_association);
// El terminal lo publica la sesión con el token de la App (`claude[bot]`).
const delRedactor = (c) => deConfianza(c) || (!!c && c.user && c.user.login === BOT);

// Nivel del redactor por label: el mayor de `ley:n1|n2` (null sin ninguna).
function nivelRedactor(labels) {
  const ns = nombres(labels).filter((l) => l in NIVELES_REDACTOR).map((l) => NIVELES_REDACTOR[l]);
  return ns.length ? Math.max(...ns) : null;
}

// Arms del redactor de confianza, en orden: `[{ modo, sha, created_at }]`.
function armsDe(comments) {
  const out = [];
  for (const c of comments || []) {
    if (!deConfianza(c)) continue;
    for (const m of sinBloques(c.body).matchAll(ARM_RE)) out.push({ modo: m[1], sha: m[2], created_at: c.created_at });
  }
  return out;
}
const hayManual = (comments) => (comments || []).some((c) => deConfianza(c) && MANUAL_RE.test(sinBloques(c.body)));

// Terminales del redactor en orden: `[{ terminal, nivel, created_at, url }]`.
function terminales(comments) {
  const out = [];
  for (const c of comments || []) {
    if (!delRedactor(c)) continue;
    const m = sinBloques(c.body).match(TERMINAL_RE);
    if (m) out.push({ terminal: m[1], nivel: m[2] != null ? Number(m[2]) : null, motivo: (m[3] || '').trim(), created_at: c.created_at, url: c.html_url || '' });
  }
  return out;
}

// Modo de la sesión, deducido del PR (ruling § 2): `correccion` si hay un
// veredicto `ley-revision: hallazgos` posterior al último terminal del
// redactor y es el último veredicto real del hilo; si no, `inicial`. Solo
// cuentan los terminales que cierran trabajo (`hecho`, `correccion-hecha`):
// un `bloqueado` no consume el `hallazgos` pendiente, y el re-arm del
// Architect tras rectificar el ADR vuelve en modo corrección.
function modoDe(comments) {
  const ts = terminales(comments).filter((t) => t.terminal !== 'bloqueado');
  const tUlt = ts.length ? Date.parse(ts[ts.length - 1].created_at) : -Infinity;
  const vs = LR.veredictos(comments).filter((v) => !v.failOpen);
  const v = vs[vs.length - 1];
  return v && v.veredicto === 'hallazgos' && Date.parse(v.created_at) > tUlt ? 'correccion' : 'inicial';
}

// ¿El PR toca ya los temas de la ley? (convivencia con la redacción manual)
const tocaTemas = (ficheros, dir) => (ficheros || []).some((f) =>
  [f && f.filename, f && f.previous_filename].some((p) => p && p.startsWith(`${dir}/temas/`)));

// ── Enrutado de `claude-code.yml` (por label, no por marcador) ────────────────
// `cfgLey`: la clave de la base (`null` sin clave; `undefined` = ilegible).
// Rutas: `creator` (como hoy), `redactor` (con `modo`) o `nada` (no corre
// ninguna sesión; `comentario` opcional, a publicar una vez).
function decidirRuta({ labels, cfgLey, comments, pausaCola }) {
  const ls = nombres(labels);
  const nivel = nivelRedactor(ls);
  if (nivel === null) return { ruta: 'creator', motivo: 'PR sin `ley:n1|n2`' };
  if (cfgLey === null) return { ruta: 'creator', motivo: 'sin clave `ley` en la config de la base' };
  // En un PR `ley:n1|n2` nunca corre el Creator: sin config legible no se sabe
  // si la clave está, y un Creator sobre el PR del ADR es justo lo que se evita.
  if (cfgLey === undefined) return { ruta: 'nada', motivo: 'config de ley de la base ilegible: ni Creator ni redactor (repite el ping)' };
  if (hayManual(comments)) {
    const yaAvisado = (comments || []).some((c) => NO_INTERVIENE_RE.test(sinBloques(c && c.body)));
    return { ruta: 'nada', motivo: 'redacción manual', comentario: yaAvisado ? null : textoNoInterviene() };
  }
  if (ls.includes('human-needed')) return { ruta: 'nada', motivo: '`human-needed`: decide el Architect' };
  if (pausaCola) return { ruta: 'nada', motivo: '`pausa-cola` abierta' };
  return { ruta: 'redactor', modo: modoDe(comments), nivel, motivo: `PR \`ley:n${nivel}\` con clave \`ley\`` };
}
const textoNoInterviene = () =>
  `**claude-code · redactor de ley** (AP-153): redacción manual: el agente no interviene. Este PR lleva \`ley-redaccion-manual\`: la ley y sus correcciones las redacta el Architect (flujo de AP-152).\n\n${MARCA_NO_INTERVIENE}`;

// Prompt del redactor (modo agent de la action). El mandato manda; esto solo
// inyecta el contexto que la sesión no puede deducir sola.
function promptRedactor({ repo, pr, headRef, headSha, baseRef, leyDir, modo, nivel }) {
  const corr = modo === 'correccion';
  return [
    `REPO: ${repo}`,
    `PR NUMBER: ${pr}`,
    `RAMA DEL PR: ${headRef}`,
    `PR HEAD SHA: ${headSha}`,
    `RAMA BASE: ${baseRef}`,
    `DIRECTORIO DE LA LEY: ${leyDir}`,
    `NIVEL DE LA LABEL: ${nivel}`,
    `MODO: ${modo}`,
    '',
    'Eres el redactor de ley del repo, NO el Creator: las reglas del Creator de `CLAUDE.md`',
    '(PR, draft, tags de cierre, `related-tests`) no son tuyas. Tu mandato completo está en',
    '`docs/agents/ley-redactor.md`: léelo ENTERO antes de nada; si algo de aquí lo contradice,',
    'gana el mandato.',
    '',
    `1. El árbol de trabajo es la rama del PR (\`${headRef}\`). Trabaja y empuja SOLO en ella:`,
    `   \`git push origin HEAD:${headRef}\`. Nunca en la rama base ni en la rama por defecto.`,
    corr
      ? `2. Modo corrección: lee el ÚLTIMO veredicto \`ley-revision: hallazgos\` del hilo (\`gh pr view ${pr} --json comments\`) y corrige solo lo que señala.`
      : `2. Modo inicial: \`gh pr diff ${pr}\` y el ADR (o su rectificación) del PR; redacta la ley en \`${leyDir}/\` según el mandato.`,
    `3. Antes de cerrar: \`node scripts/adr-lint.mjs --ley-vs origin/${baseRef}\` en verde. Si la línea \`ADR-LEY\``,
    '   da `calculado` mayor que el declarado, sube (nunca bajes) la línea `**Nivel de ley:**` del ADR o de su `·R·k`.',
    '4. Commit y push a la rama del PR.',
    `5. Un solo comentario de cierre con \`gh pr comment ${pr} --body-file <fichero>\` (ficheros de trabajo en el`,
    '   workspace, no en `/tmp`), con el terminal en línea propia:',
    corr ? '   `<!-- ley-redactor: correccion-hecha nivel=N -->`' : '   `<!-- ley-redactor: hecho nivel=N -->`',
    '   (N = el efectivo final de la línea `ADR-LEY`, el máximo si hay varias) o `<!-- ley-redactor: bloqueado — <motivo> -->`.',
    '',
    'Reglas absolutas: fuera de `' + leyDir + '/` solo puedes subir la línea de nivel del ADR; no lees código ni',
    'skills; nunca inventas lo que el ADR no decide (va a «Dudas abiertas»); no pones ni quitas labels (las pone el',
    'post-step); no abres PRs ni mergeas.',
  ].join('\n');
}

// ── Post-step de `claude-code.yml` (terminal → labels, PAT) ──────────────────
// `desde` = inicio de la sesión (ISO): solo cuenta un terminal de ESTA sesión.
// Devuelve `{ terminal, nivel, ops, comentario }`; `ops` en orden:
// `{ op: 'quitar', label }` | `{ op: 'poner', labels }`. El cambio de nivel va
// ANTES de nada (el job `ley-revision` lee el nivel de las labels del PR).
function decidirPostStep({ labels, comments, desde }) {
  const ls = nombres(labels);
  const nLabel = nivelRedactor(ls);
  const t0 = desde ? Date.parse(desde) : 0;
  const t = terminales(comments).filter((x) => Date.parse(x.created_at) >= t0).pop() || null;
  const ops = [];
  const quitar = (l) => { if (ls.includes(l)) ops.push({ op: 'quitar', label: l }); };
  if (!t || t.terminal === 'bloqueado') {
    if (!ls.includes(ESPERANDO)) ops.push({ op: 'poner', labels: [ESPERANDO] });
    return { terminal: t ? 'bloqueado' : null, nivel: nLabel, ops, comentario: textoBloqueado(t) };
  }
  const efectivo = Math.max(t.nivel ?? 0, nLabel ?? 0);
  if (nLabel !== null && efectivo > nLabel) {
    quitar(`ley:n${nLabel}`);
    ops.push({ op: 'poner', labels: [`ley:n${efectivo}`] });
  }
  const destino = t.terminal === 'correccion-hecha' && efectivo === 1 ? REV.corregido : REV.pendiente;
  quitar(ESPERANDO);
  if (t.terminal === 'correccion-hecha') quitar(REV.hallazgos);
  // remove+add: una label ya puesta no emite `labeled` (ni revisor ni merge).
  quitar(destino);
  ops.push({ op: 'poner', labels: [destino] });
  return { terminal: t.terminal, nivel: efectivo, ops, comentario: null };
}
function textoBloqueado(t) {
  const porque = t
    ? `el redactor se declaró bloqueado${t.motivo ? ` — ${t.motivo}` : ''}${t.url ? ` ([cierre](${t.url}))` : ''}`
    : 'la sesión del redactor terminó sin terminal `ley-redactor:`';
  return `**claude-code · redactor de ley** (AP-153): ${porque}. \`estado:esperando-architect\` (sin \`stalled\`): Architect, resuelve lo que falte en el ADR (o redacta tú) y re-arma con una mención al agente en este PR; el enrutado por label arranca otra vez al redactor.`;
}

// ── Arm de `epic-merge.yml` ───────────────────────────────────────────────────
// Acciones: `no-aplica` (el evento no es de este camino), `nada` (con motivo),
// `manual` (convivencia: comentario + `ley-revision:pendiente`) y `arm`
// (comentario con el ping).
function decidirArm({ trigger, labels, cfgLey, baseRef, defaultBranch, ficheros, comments, headSha }) {
  if (!DISPARADORES_ARM.includes(trigger)) return { accion: 'no-aplica', motivo: `label \`${trigger}\` no arma al redactor` };
  if (!cfgLey) return { accion: 'no-aplica', motivo: 'sin clave `ley` en la config de la base' };
  if (baseRef !== defaultBranch) return { accion: 'no-aplica', motivo: `PR contra \`${baseRef}\`, no contra la rama por defecto \`${defaultBranch}\`` };
  const fuera = LR.ficherosFuera(ficheros);
  if (fuera.length) return { accion: 'nada', motivo: `un PR de ley no lleva código (toca ${fuera.slice(0, 5).map((f) => '`' + f + '`').join(', ')}${fuera.length > 5 ? '…' : ''}): no armo al redactor` };
  const ls = nombres(labels);
  if (nivelRedactor(ls) === null) return { accion: 'nada', motivo: 'sin `ley:n1|n2` en el PR' };
  const arms = armsDe(comments);
  const manual = hayManual(comments);
  if (trigger !== REV.hallazgos) {
    // Arm inicial, una vez por PR: un `labeled ley:nN` posterior (el cambio
    // 1→2 del post-step incluido) no arma nada.
    if (arms.length || manual) return { accion: 'nada', motivo: 'arm inicial del redactor ya consumido en este PR' };
    if (tocaTemas(ficheros, cfgLey.dir)) return { accion: 'manual', poner: [REV.pendiente], comentario: textoManual(cfgLey.dir) };
    return { accion: 'arm', modo: 'inicial', comentario: textoArm('inicial', headSha) };
  }
  if (manual) return { accion: 'nada', motivo: 'redacción manual (`ley-redaccion-manual`): corrige el Architect' };
  if (ls.includes('human-needed')) return { accion: 'nada', motivo: '`human-needed`: decide el Architect' };
  if (arms.some((a) => a.modo === 'correccion' && a.sha === headSha)) return { accion: 'nada', motivo: `corrección ya armada sobre \`${String(headSha).slice(0, 7)}\`` };
  return { accion: 'arm', modo: 'correccion', comentario: textoArm('correccion', headSha) };
}
function textoArm(modo, sha) {
  return [
    `**epic-merge · redactor de ley** (AP-153): ${modo === 'inicial' ? 'redacta la ley de este PR' : 'corrige los hallazgos del último veredicto `ley-revision`'} (modo ${modo}, head \`${String(sha).slice(0, 7)}\`).`,
    '',
    '<!-- ping-creator -->',
    marcaArm(modo, sha),
  ].join('\n');
}
const textoManual = (dir) =>
  `**epic-merge · redactor de ley** (AP-153): la primera label \`ley:nN\` llegó con \`${dir}/temas/\` ya tocado: redacta el Architect y el pipeline revisa. Sin redactor (ni inicial ni de corrección); \`ley-revision:pendiente\` convoca al revisor. Las correcciones siguen el flujo de AP-152.\n\n${MARCA_MANUAL}`;

// ── Resumen N2 al merge (camino `ley` de `epic-merge`) ───────────────────────
// Viñeta y normalización: copia de `vinetasLey` de `adr-registro.mjs` (L4,
// AP-151; ESM, no se puede `require`): el banco compara las dos.
const esVineta = (t) => /^\s*[-*] /.test(t);
const normVineta = (t) => String(t).replace(/^\s*[-*] /, '').replace(/\([^()]*ADR-[^()]*\)/g, '').replace(/ADR-\d+(?:\s*·\s*R\s*·\s*\d+)?/g, '').replace(/\s+/g, ' ').trim();
const CITA_RE = /ADR-\d+(?:\s*·\s*R\s*·\s*\d+)?(?:\s*§\s*[\w-]+(?:\.[\w-]+)*)?/g;
const citaDe = (t) => [...new Set(String(t).match(CITA_RE) || [])].join(', ');
const textoVineta = (t) => String(t).replace(/^\s*[-*] /, '').trim();

// Diff unificado → `[{ filename, patch }]` (el mismo formato que
// `pulls.listFiles`). Para el banco y para un diff leído en bruto.
function parsearDiff(texto) {
  const out = [];
  let cur = null;
  for (const l of String(texto || '').split('\n')) {
    const g = l.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (g) { cur = { filename: g[2], lineas: [] }; out.push(cur); continue; }
    if (!cur) continue;
    const pp = l.match(/^\+\+\+ (?:b\/(.+)|\/dev\/null)$/);
    if (pp) { if (pp[1]) cur.filename = pp[1]; continue; }
    if (/^--- /.test(l) && !cur.lineas.length) continue;
    if (/^@@/.test(l) || cur.lineas.length) cur.lineas.push(l);
  }
  return out.map((f) => ({ filename: f.filename, patch: f.lineas.join('\n') }));
}
// Hunks de un patch: `[{ quitadas: [texto], añadidas: [texto] }]` (solo viñetas).
function hunks(patch) {
  const out = [];
  let h = null;
  for (const l of String(patch || '').split('\n')) {
    if (/^@@/.test(l)) { h = { quitadas: [], añadidas: [] }; out.push(h); continue; }
    if (!h) continue;
    if (l.startsWith('-') && esVineta(l.slice(1))) h.quitadas.push(l.slice(1));
    else if (l.startsWith('+') && esVineta(l.slice(1))) h.añadidas.push(l.slice(1));
  }
  return out;
}
const añadidasDe = (patch) => String(patch || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));

// Clasificación (ruling § 4), por cada fichero de `temas/`:
//  - sustituida: quitada y añadida del mismo hunk, emparejadas por orden;
//  - derogada: quitada sin pareja cuyo texto normalizado está en una línea
//    añadida de `anexo-derogado/<tema>.md` del mismo diff;
//  - retirada sin anexo: quitada sin pareja que no está en el anexo;
//  - añadida: añadida sin pareja.
function clasificar({ ficheros, leyDir }) {
  const dir = String(leyDir || '').replace(/\/+$/, '');
  const temasP = `${dir}/temas/`, anexoP = `${dir}/anexo-derogado/`;
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  const anexos = new Map();
  for (const f of ficheros || []) {
    if (f && f.filename && f.filename.startsWith(anexoP)) anexos.set(base(f.filename), añadidasDe(f.patch).map((l) => ({ crudo: l, norm: normVineta(l) })));
  }
  const temas = [];
  for (const f of ficheros || []) {
    if (!f || !f.filename || !f.filename.startsWith(temasP)) continue;
    const tema = { fichero: f.filename, sinPatch: typeof f.patch !== 'string', sustituidas: [], derogadas: [], retiradas: [], añadidas: [] };
    const anexo = anexos.get(base(f.filename)) || [];
    for (const h of hunks(f.patch)) {
      const k = Math.min(h.quitadas.length, h.añadidas.length);
      for (let i = 0; i < k; i++) tema.sustituidas.push({ antes: h.quitadas[i], despues: h.añadidas[i] });
      for (const q of h.quitadas.slice(k)) {
        const nq = normVineta(q);
        const enAnexo = nq ? anexo.find((a) => a.norm.includes(nq)) : null;
        if (enAnexo) tema.derogadas.push({ texto: q, anexo: enAnexo.crudo });
        else tema.retiradas.push({ texto: q });
      }
      for (const a of h.añadidas.slice(k)) tema.añadidas.push({ texto: a });
    }
    temas.push(tema);
  }
  return temas;
}
function resumenN2({ ficheros, leyDir, pr, sha }) {
  const temas = clasificar({ ficheros, leyDir });
  const cita = (t) => { const c = citaDe(t); return c ? ` (${c})` : ' (_sin cita_)'; };
  const out = [MARCA_RESUMEN,
    `**epic-merge · resumen de ley N2** (AP-153) del PR #${pr} mergeado (\`${String(sha || '').slice(0, 7)}\`), para el Architect del consumidor: resúmeselo al propietario en lenguaje llano. Sacado del diff, sin LLM. No espera OK.`];
  if (!temas.length) out.push('', `El diff no toca \`${leyDir}/temas/\`.`);
  const retiradas = [];
  for (const t of temas) {
    out.push('', `#### \`${t.fichero}\``);
    if (t.sinPatch) { out.push('- diff no disponible por la API (fichero grande): revísalo en el PR.'); continue; }
    for (const s of t.sustituidas) out.push(`- **Sustituida**${cita(s.despues)}: «${textoVineta(s.antes)}» → «${textoVineta(s.despues)}»`);
    for (const d of t.derogadas) out.push(`- **Derogada**${cita(citaDe(d.anexo) ? d.anexo : d.texto)}: «${textoVineta(d.texto)}»`);
    for (const a of t.añadidas) out.push(`- **Añadida**${cita(a.texto)}: «${textoVineta(a.texto)}»`);
    if (!t.sustituidas.length && !t.derogadas.length && !t.añadidas.length && !t.retiradas.length) out.push('- sin viñetas cambiadas.');
    for (const r of t.retiradas) retiradas.push(`- \`${t.fichero}\`${cita(r.texto)}: «${textoVineta(r.texto)}»`);
  }
  if (retiradas.length) out.push('', '#### Retiradas sin anexo', '(viñetas quitadas que no están en `anexo-derogado/`; el revisor debió marcarlas en R3)', ...retiradas);
  return out.join('\n');
}

module.exports = {
  NIVELES_REDACTOR, DISPARADORES_ARM, ESPERANDO, MARCA_MANUAL, MARCA_NO_INTERVIENE, MARCA_RESUMEN,
  ARM_RE, TERMINAL_RE, MANUAL_RE, marcaArm,
  nivelRedactor, armsDe, hayManual, terminales, modoDe, tocaTemas,
  decidirRuta, promptRedactor, decidirPostStep, decidirArm,
  textoArm, textoManual, textoNoInterviene, textoBloqueado,
  esVineta, normVineta, citaDe, parsearDiff, clasificar, resumenN2,
};
