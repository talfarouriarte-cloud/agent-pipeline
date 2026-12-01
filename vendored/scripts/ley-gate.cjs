'use strict';
// ley-gate — puerta de armado de ley (AP-150, central#471, ruling mensual
// 2026-12-01 posición 30; origen finplan ADR-373 D31 y decisión del propietario
// del 2026-11-30: el software se desarrolla contra la ley).
//
// QUÉ DECIDE. Un arm del Creator sobre un issue con label `cambia-calculo` (la
// pone el Architect del consumidor) que cite `ADR-NNN` con NNN ≥ `ley.desde`
// (título, body o sentinels `epic-audit`/`launch-next` del body) solo arranca
// si la ley de la rama por defecto recoge ese ADR: aparece en algún
// `<ley.dir>/temas/*.md` FUERA de la sección «Dudas abiertas», o en
// `<ley.dir>/derogaciones.md`. Sin la clave `ley` en `adr-lint.config.json`,
// sin `cambia-calculo` o con PR abierto `claude/issue-<N>-*` (trabajo empezado)
// ⇒ arma. La forma de la clave (`dir`, `desde`) es la de AP-150/#469.
//
// QUIÉN LO USA.
//  - `claude-code.yml`, gate `check_critica`: tras la decisión de crítica y solo
//    si deja pasar (cualquier exención). Corre ANTES del checkout y no puede
//    hacer `require`: lleva una COPIA LITERAL de la sección delimitada por
//    `ley-gate-copia:inicio` / `ley-gate-copia:fin`; `scripts/check-ley-gate.mjs`
//    compara el texto de las dos. Si no arma: `blocked`, label `ley-pendiente` y
//    un comentario con `ley-gate` + `arm-retenido` (cada uno en su línea:
//    `RETENIDO_RE` de `critica.cjs` está anclado a línea). Fallo de lectura ⇒
//    arma con `core.warning` (fail-open, decisión del propietario 2026-10-13).
//  - `watchdog.yml`, step `scan`, delante del Gate 0 (checkout sparse
//    `.cola-central/vendored/scripts`): para cada issue con `ley-pendiente`,
//    `leyEvaluar` contra la rama por defecto; si ya arma, re-emite el último
//    `arm-retenido` (`critica.armRetenido`) con `textoReemisionLey` y quita la
//    label. Fallo de lectura ⇒ nada en ese tick.
//
// MARCADORES (fila en `protocol.md` § Marcadores):
//  - `<!-- ley-gate: ADR-NNN[ ADR-MMM…] -->` (gate, en cada retención: el
//    conjunto de faltantes; la deduplicación del texto lo compara).
//  - `<!-- arm-retenido: <origen> -->` (el de AP-128, en cada retención).
//  - `<!-- ley-gate-reemitido -->` (Watchdog, en el arm re-emitido, junto a
//    `arm-reemitido: <origen>`: no gasta cap de re-arms).

// ── ley-gate-copia:inicio ── (copia LITERAL en `check_critica` de claude-code.yml; el banco compara el texto)
const LEY_LABEL = 'cambia-calculo';
const LEY_PENDIENTE = 'ley-pendiente';
const LEY_CONFIG = 'adr-lint.config.json';
const LEY_TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const LEY_GATE_RE = /^[ \t]*<!--\s*ley-gate:\s*([^>]*?)\s*-->[ \t]*$/m;
const LEY_RETENIDO_RE = /^[ \t]*<!--\s*arm-retenido:\s*([a-z][a-z-]*)\s*-->[ \t]*$/m;
// ADRs citados con NNN ≥ `desde`. `ADR-NNN·R·k` cuenta como ADR-NNN (el sufijo
// queda fuera del número). Deduplicados y ordenados.
const adrsCitados = (texto, desde) => [...new Set([...String(texto || '').matchAll(/ADR-0*(\d+)(?!\d)/g)]
  .map((m) => Number(m[1])).filter((n) => n >= Number(desde)))].sort((a, b) => a - b);
// Texto de un tema sin la sección «Dudas abiertas» (de su encabezado al
// siguiente encabezado de nivel igual o mayor).
const leySinDudas = (texto) => {
  const out = [];
  let corte = 0;
  for (const l of String(texto || '').split('\n')) {
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h && corte && h[1].length <= corte) corte = 0;
    if (h && !corte && /dudas abiertas/i.test(h[2])) corte = h[1].length;
    if (!corte) out.push(l);
  }
  return out.join('\n');
};
// `ficheros`: [{ nombre, texto }] con `nombre` relativo a `<ley.dir>`
// (`temas/x.md` o `derogaciones.md`).
const recogido = (n, ficheros) => {
  const re = new RegExp(`ADR-0*${Number(n)}(?!\\d)`);
  return (ficheros || []).some((f) => re.test(/(^|\/)derogaciones\.md$/.test(f.nombre) ? String(f.texto || '') : leySinDudas(f.texto)));
};
const decidir = ({ labels, cfgLey, citados, recogidos, prAbierto }) => {
  if (!cfgLey) return { arma: true, faltan: [], motivo: 'sin-clave-ley' };
  if (!(labels || []).includes(LEY_LABEL)) return { arma: true, faltan: [], motivo: 'sin-cambia-calculo' };
  if (prAbierto) return { arma: true, faltan: [], motivo: 'pr-abierto' };
  const ok = new Set((recogidos || []).map(Number));
  const faltan = (citados || []).map(Number).filter((n) => !ok.has(n)).map((n) => `ADR-${n}`);
  return { arma: faltan.length === 0, faltan, motivo: faltan.length ? 'ley-no-recoge' : 'ley-recoge' };
};
// Marcadores en líneas PROPIAS. `completo: false` (mismo conjunto que la última
// retención) ⇒ solo los dos marcadores, sin el párrafo.
const comentarioRetencion = (faltan, origen, completo = true) => [
  ...(completo ? [`**claude-code · puerta de ley (ADR-373 D31)**: la ley no recoge ${faltan.join(', ')}; no se arma. Se re-arma solo cuando la ley de la rama por defecto lo recoja.`, ''] : []),
  `<!-- ley-gate: ${faltan.join(' ')} -->`,
  `<!-- arm-retenido: ${origen || 'manual'} -->`,
].join('\n');
const marcadoresDe = (texto) => {
  const g = String(texto || '').match(LEY_GATE_RE);
  const r = String(texto || '').match(LEY_RETENIDO_RE);
  return { faltan: g ? g[1].split(/[\s,]+/).filter(Boolean) : null, origen: r ? r[1] : null };
};
// ¿Comentario completo? Solo si el último `ley-gate` de confianza tiene otro conjunto.
const leyTextoCompleto = (comentarios, faltan) => {
  let ult = null;
  for (const c of comentarios || []) {
    if (!LEY_TRUSTED.has(c && c.author_association)) continue;
    const m = marcadoresDe(c.body);
    if (m.faltan) ult = m.faltan;
  }
  return !ult || [...ult].sort().join(' ') !== [...faltan].sort().join(' ');
};
// Lectura por la API de contenidos de la rama por defecto (sin `ref`). 404 ⇒
// null; cualquier otro fallo lanza (el llamante decide: el gate arma, el
// Watchdog no hace nada).
const leyLeer = async (github, owner, repo, path) => {
  let data;
  try { ({ data } = await github.rest.repos.getContent({ owner, repo, path })); }
  catch (e) { if (e && e.status === 404) return null; throw e; }
  if (Array.isArray(data)) return data;
  if (!data || typeof data.content !== 'string' || (data.encoding && data.encoding !== 'base64')) throw new Error(`${path}: contenido no legible por la API (${data && data.encoding})`);
  return Buffer.from(data.content, 'base64').toString('utf8');
};
// Clave `ley` del config de la base, o null si no hay config o clave. Config
// ilegible o clave mal formada ⇒ lanza.
const leyConfig = async (github, owner, repo) => {
  const raw = await leyLeer(github, owner, repo, LEY_CONFIG);
  if (raw == null) return null;
  const ley = JSON.parse(raw).ley;
  if (ley == null) return null;
  if (typeof ley.dir !== 'string' || !ley.dir || !Number.isInteger(ley.desde)) throw new Error(`${LEY_CONFIG}: clave ley sin dir o desde válidos`);
  return { dir: ley.dir.replace(/\/+$/, ''), desde: ley.desde };
};
// Evalúa la puerta sobre un issue (`{ number, title, body }`) y sus labels.
// Lee solo lo necesario: sin `cambia-calculo`, nada; sin clave, solo el config.
const leyEvaluar = async ({ github, owner, repo, issue, labels }) => {
  if (!(labels || []).includes(LEY_LABEL)) return decidir({ labels, cfgLey: {} });
  const cfgLey = await leyConfig(github, owner, repo);
  if (!cfgLey) return decidir({ labels, cfgLey });
  const prs = await github.paginate(github.rest.pulls.list, { owner, repo, state: 'open', per_page: 100 });
  const prAbierto = prs.some((p) => String(p.head && p.head.ref).startsWith(`claude/issue-${issue.number}-`));
  const citados = adrsCitados(`${issue.title || ''}\n${issue.body || ''}`, cfgLey.desde);
  if (prAbierto || !citados.length) return decidir({ labels, cfgLey, citados, recogidos: [], prAbierto });
  const lista = await leyLeer(github, owner, repo, `${cfgLey.dir}/temas`);
  if (!Array.isArray(lista)) throw new Error(`${cfgLey.dir}/temas no es un directorio legible`);
  const ficheros = [];
  for (const f of lista.filter((x) => x.type === 'file' && /\.md$/.test(x.name))) {
    ficheros.push({ nombre: `temas/${f.name}`, texto: await leyLeer(github, owner, repo, `${cfgLey.dir}/temas/${f.name}`) });
  }
  const der = await leyLeer(github, owner, repo, `${cfgLey.dir}/derogaciones.md`);
  if (typeof der === 'string') ficheros.push({ nombre: 'derogaciones.md', texto: der });
  return decidir({ labels, cfgLey, citados, recogidos: citados.filter((n) => recogido(n, ficheros)), prAbierto });
};
// ── ley-gate-copia:fin ──

// Arm que re-emite el Watchdog al aterrizar la ley. Mismo formato que
// `critica.textoReemision`: marcador de origen (si no es `manual`) y
// `arm-reemitido: <origen>`, que `cuentaComoRearm` excluye del cap.
function textoReemisionLey(origen) {
  const o = origen || 'manual';
  const lineas = ['@claude', '',
    `Arm tras la puerta de ley (AP-150): la ley de la rama por defecto ya recoge los ADR citados; el Watchdog re-emite el arm que la puerta retuvo (origen: \`${o}\`).`, ''];
  if (o !== 'manual') lineas.push(`<!-- ${o} -->`);
  lineas.push(`<!-- arm-reemitido: ${o} -->`, '<!-- ley-gate-reemitido -->');
  return lineas.join('\n');
}

module.exports = {
  LEY_LABEL, LEY_PENDIENTE, LEY_CONFIG, LEY_GATE_RE,
  adrsCitados, leySinDudas, recogido, decidir, comentarioRetencion, marcadoresDe,
  leyTextoCompleto, leyLeer, leyConfig, leyEvaluar, textoReemisionLey,
};
