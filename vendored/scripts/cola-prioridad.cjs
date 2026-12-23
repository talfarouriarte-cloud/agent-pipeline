'use strict';
// cola-prioridad — orden de salida de la cola serial (`en-cola`) y cesión
// entre eslabones a una `prioridad:urgente` (central#313, ruling mensual
// 2026-10-05). Lo consumen, con `require`, los CUATRO puntos de cola que el
// protocolo obliga a mantener en espejo —`armQueue` y `sweepQueueAtExit`
// (`epic-merge.yml`), `popQueue` y «Barrido de cola al cierre»
// (`claude-code.yml`)— y los consumidores de `launch-next` (camino de merge y
// cierre por estado AP-031 de `epic-merge.yml`, step `launch_next` de
// `claude-code.yml`). Una sola función de orden en vez de cuatro copias.
//
// ORDEN (ruling, punto 2): (1) `prioridad:urgente`, (2) eslabón suspendido
// (comentario de confianza con el marcador `eslabon-suspendido` en línea propia),
// (3) `prioridad:alta`, (4) resto. Marcador del ruling, con el número del PR
// mergeado que liberó el turno (en un cierre por estado, el del issue cerrado):
// `<!-- eslabon-suspendido: #<PR> -->`. Desempate por antigüedad (`created_at`,
// luego número). Sin etiquetas ni marcador, todo cae en (4) y el orden es el
// FIFO de siempre (caso (d) del banco).
//
// QUÉ NO CAMBIA. CUÁNDO se consulta la cola (`prioridad:alta` espera al fin de
// la épica: solo el orden). La serialidad: la cesión no arma en paralelo, arma
// el urgente EN LUGAR del eslabón siguiente, en el límite entre eslabones. Sin
// preempción a mitad de eslabón (el re-arm de un parcial no cede).
//
// POR QUÉ VIVE AQUÍ (AP-068): el cuerpo embebido en `.github/workflows/**` no
// lo puede pushear un agente ni lo ejecuta un banco; aquí lo gatea el CI del
// central (`scripts/check-cola-prioridad.mjs`). Zona de rigor `vendored/`:
// todo diff despliega a los DOS consumidores en su siguiente run.
//
// AP-169 (central#505): dos motivos más para que un candidato no salga. El
// filtro de candidatos (`sinDependenciasAbiertas`) salta también el ítem
// encolado por un panel EN VUELO (`panel-en-vuelo`), y los cinco emisores de
// `arm-de-cola` releen las labels del elegido justo antes de publicar
// (`primerVigente`): sin `en-cola` o con `serial-activo`, pasan al siguiente.

const { despojarCodigo } = require('./resolve-cross-issue-failsafe.cjs');

const URGENTE = 'prioridad:urgente';
const ALTA = 'prioridad:alta';
const EN_COLA = 'en-cola';
const marcaSuspendido = (origen) => (Number.isInteger(Number(origen)) && Number(origen) > 0
  ? `<!-- eslabon-suspendido: #${Number(origen)} -->`
  : '<!-- eslabon-suspendido -->');
// Línea propia del cuerpo despojado de código: citar el marcador entre
// backticks o en un bloque cercado no suspende nada (clase AP-063). El número
// es opcional al LEER (un marcador sin él sigue siendo una suspensión); al
// escribir va siempre.
const SUSPENDIDO_RE = /^[ \t]*<!--\s*eslabon-suspendido(?::\s*#?\d+)?\s*-->[ \t]*$/m;
// Mismo gate de actor que `panel-ok`/`epic-auto-launch` en los guards de
// `claude-code.yml`: el marcador lo postea el PAT del propietario.
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const NIVELES = { 1: 'urgente', 2: 'eslabón suspendido', 3: 'alta', 4: 'normal' };

const nombresLabels = (issue) => ((issue && issue.labels) || []).map((l) => (typeof l === 'string' ? l : l.name));

// ¿Algún comentario de confianza declara el issue como eslabón suspendido?
function esSuspendido(comentarios) {
  return (comentarios || []).some((c) => c && TRUSTED.has(c.author_association)
    && SUSPENDIDO_RE.test(despojarCodigo(c.body)));
}

// Nivel de un issue en la cola: 1 urgente, 2 eslabón suspendido, 3 alta, 4 resto.
function nivel(issue, suspendido) {
  const ls = nombresLabels(issue);
  if (ls.includes(URGENTE)) return 1;
  if (suspendido) return 2;
  if (ls.includes(ALTA)) return 3;
  return 4;
}

const antiguedad = (i) => {
  const t = Date.parse(i.created_at || '');
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
};

// Orden puro: issues (sin PRs) anotados con `nivelCola`, ordenados por nivel y
// antigüedad. `suspendidos`: Set de números con el marcador de suspensión.
function ordenarCola(items, suspendidos) {
  const sus = suspendidos || new Set();
  return (items || [])
    .filter((i) => i && !i.pull_request)
    .map((i) => ({ ...i, nivelCola: nivel(i, sus.has(i.number)) }))
    .sort((a, b) => (a.nivelCola - b.nivelCola) || (antiguedad(a) - antiguedad(b)) || (a.number - b.number));
}

// Orden con I/O: lee los comentarios de los no-urgentes para detectar la
// suspensión (los urgentes ya son nivel 1: leerlos no cambiaría nada). Un
// fallo de lectura degrada ESE ítem a su nivel por labels (nunca bloquea la
// cola: el peor caso es el FIFO de antes).
// AP-126 (central#375/#338): ANTES de ordenar, `sinDependenciasAbiertas` saca
// del array a los candidatos con una dependencia `depende-de` abierta o con
// `pause-agents` (se saltan, no se reordenan: siguen `en-cola`). Cada ítem
// devuelto lleva `saltados` (la misma lista en todos) para que `describir`
// los cite en el comentario de arm. Todos saltados ⇒ `[]` y la lista por
// `warn` (único canal del módulo).
async function ordenarConSuspension({ github, owner, repo, items, warn, ahora }) {
  const filtro = await sinDependenciasAbiertas({ github, owner, repo, items, warn, ahora });
  const issues = filtro.items;
  const { saltados } = filtro;
  if (!issues.length && saltados.length && warn) {
    warn(`cola: ${saltados.length} candidatos saltados — ${saltados.map((x) => `#${x.number} (${motivoSaltado(x, false)})`).join(', ')}`);
  }
  const suspendidos = new Set();
  for (const i of issues) {
    if (nombresLabels(i).includes(URGENTE)) continue;
    try {
      let cs = filtro.comentarios && filtro.comentarios.get(i.number);
      if (cs === null) throw new Error('lectura fallida');
      if (cs === undefined) ({ data: cs } = await github.rest.issues.listComments({ owner, repo, issue_number: i.number, per_page: 100 }));
      if (esSuspendido(cs)) suspendidos.add(i.number);
    } catch (e) {
      if (warn) warn(`cola-prioridad: comentarios de #${i.number} ilegibles (${e.message}) — se ordena por sus labels.`);
    }
  }
  return ordenarCola(issues, suspendidos).map((i) => ({ ...i, saltados }));
}

// Lectura de la cola completa (la de los cuatro puntos): `per_page` 100, no 5 —
// con prioridades la cabeza ya no es necesariamente el más antiguo.
async function leerCola({ github, owner, repo }) {
  const { data } = await github.rest.issues.listForRepo({
    owner, repo, state: 'open', labels: EN_COLA, sort: 'created', direction: 'asc', per_page: 100 });
  return data;
}

// Cesión entre eslabones (ruling, punto 4): el urgente encolado más antiguo
// que NO sea el propio eslabón siguiente, o null (⇒ comportamiento de hoy).
function urgenteParaCeder(items, siguiente) {
  const urg = (items || []).filter((i) => i && !i.pull_request && i.number !== Number(siguiente)
    && nombresLabels(i).includes(URGENTE));
  return ordenarCola(urg)[0] || null;
}

function cuerpoSuspension({ siguiente, urgente, origen, origenNum }) {
  return `**cola · eslabón suspendido** (central#313): al llegar el turno de este eslabón (${origen}) había un \`${URGENTE}\` en cola, #${urgente}. La urgente se cuela en el límite entre eslabones —nunca en paralelo—: este issue NO se arma ahora; queda \`${EN_COLA}\` con nivel 2 (sale el primero en cuanto la serie quede libre, solo detrás de otra urgente). El sentinel \`launch-next: #${siguiente}\` cuenta como CONSUMIDO: el arranque llega por la cola (\`arm-de-cola\`), no por un re-arm de cadena.\n\n${marcaSuspendido(origenNum)}`;
}

// La cesión con I/O, compartida por los consumidores de `launch-next`
// (`cederAUrgente` de epic-merge — merge y cierre por estado — y el step
// `launch_next` de claude-code). Devuelve el número de la urgente a la que se
// cede, o null si no hay (⇒ el llamante arma #N como siempre). `origenNum`:
// el PR mergeado (o el issue cerrado por estado) que va en el marcador. Etiqueta ANTES
// que comentario: si el comentario falla, #N queda en cola como normal (vivo,
// solo peor ordenado), nunca perdido. Los errores se propagan: el llamante
// decide (hoy: aviso y arm por la cadena, el comportamiento de antes).
// AP-126: la cola se filtra con `sinDependenciasAbiertas` antes de elegir la
// urgente — una urgente con dependencia abierta o con `pause-agents` no
// provoca suspensión (los pops la saltarían: suspensión espuria). `warn`
// opcional (sin él, el aviso de lectura fallida se descarta).
async function cederEslabon({ github, owner, repo, siguiente, origen, origenNum, warn }) {
  const urg = urgenteParaCeder((await sinDependenciasAbiertas({ github, owner, repo, items: await leerCola({ github, owner, repo }), warn })).items, siguiente);
  if (!urg) return null;
  await github.rest.issues.addLabels({ owner, repo, issue_number: Number(siguiente), labels: [EN_COLA] });
  await github.rest.issues.createComment({ owner, repo, issue_number: Number(siguiente),
    body: cuerpoSuspension({ siguiente, urgente: urg.number, origen, origenNum }) });
  return urg.number;
}

// ¿El eslabón siguiente ya está SUSPENDIDO por el OTRO consumidor del mismo
// `launch-next`? (review #315, 🟡 1). Con el merge del Creator (ADR-193 opción
// A) consumen el sentinel DOS workflows —`postMerge` de epic-merge y el step
// `launch_next` de claude-code—: si uno cedió y la urgente ya salió de la cola,
// `cederEslabon` del otro devuelve null y, sin esta lectura, armaría #N por su
// cadena EN PARALELO con la urgente. La suspensión cuenta como `launch-next`
// CONSUMIDO (igual que en `targetAlreadyArmed`): el llamante no arma. Los
// errores se propagan (el llamante avisa y sigue como antes).
async function yaSuspendido({ github, owner, repo, siguiente }) {
  const { data: cs } = await github.rest.issues.listComments({ owner, repo, issue_number: Number(siguiente), per_page: 100 });
  return esSuspendido(cs);
}

// ── Interruptor global `pausa-cola` (central#314, ruling mensual 2026-10-05,
// posición 2). El repo está EN PAUSA mientras exista al menos un ISSUE abierto
// con la label `pausa-cola` (la pone el humano). En pausa nada nuevo se arma:
// los cuatro puntos de cola no hacen pop, los consumidores de `launch-next`
// RETIENEN el eslabón siguiente en la cola (mismo mecanismo que la cesión a
// una urgente) y el guard del Creator deja `en-cola` todo arm desde issue.
// Lo que está en vuelo termina su turno (las rondas sobre un PR abierto pasan).
// Al no quedar issues abiertos con la label, la cola se arma sola: barrido de
// cierre de cualquier job (el `closed` del issue de pausa ya dispara
// epic-merge) o, en su defecto, el primer tick del Watchdog (`liberarCola`).
//
// UNA sola función de lectura (`leerPausa`), compartida por todos los puntos.
// FAIL-OPEN (ruling, punto 1): si la consulta falla, aviso y comportamiento
// de antes — un 5xx no congela la serie.
const PAUSA = 'pausa-cola';
// Marcador del ítem retenido por la pausa. Con número (`#<PR mergeado>` o el
// issue cerrado por estado) lo escribe el consumidor de `launch-next`; sin
// número, el guard del Creator. Mismas reglas de lectura que el de
// suspensión: línea propia, fuera de código, autor de confianza.
const marcaRetenido = (origen) => (Number.isInteger(Number(origen)) && Number(origen) > 0
  ? `<!-- pausa-cola-retenido: #${Number(origen)} -->`
  : '<!-- pausa-cola-retenido -->');
const RETENIDO_RE = /^[ \t]*<!--\s*pausa-cola-retenido(?::\s*#?\d+)?\s*-->[ \t]*$/m;
const ARM_DE_COLA_RE = /<!--\s*arm-de-cola\s*-->/;

async function leerPausa({ github, owner, repo, warn }) {
  try {
    const { data } = await github.rest.issues.listForRepo({ owner, repo, state: 'open', labels: PAUSA, per_page: 100 });
    const issues = (data || []).filter((i) => i && !i.pull_request).map((i) => i.number);
    return { pausado: issues.length > 0, issues, error: null };
  } catch (e) {
    if (warn) warn(`pausa-cola: la consulta \`issues?labels=${PAUSA}&state=open\` falló (${e.message}) — fail-open: la serie sigue como siempre.`);
    return { pausado: false, issues: [], error: e.message };
  }
}

const describirPausa = (p) => `\`${PAUSA}\` abierta en ${(p && p.issues && p.issues.length) ? p.issues.map((n) => `#${n}`).join(', ') : '(?)'}`;

function esRetenido(comentarios) {
  return (comentarios || []).some((c) => c && TRUSTED.has(c.author_association)
    && RETENIDO_RE.test(despojarCodigo(c.body)));
}

// Consumidor de `launch-next` en pausa (ruling, punto 3): el eslabón siguiente
// NO se arma; pasa a `en-cola` con el marcador de retención Y el de
// suspensión (mismo mecanismo que la cesión a urgente): así sale de la cola
// en nivel 2, los guards de cadena y de panel lo reconocen como reanudación y
// `targetAlreadyArmed`/`yaSuspendido` cuentan el `launch-next` como CONSUMIDO.
// Etiqueta antes que comentario (si el comentario falla, #N sigue en cola).
// Idempotente: con el merge del Creator (ADR-193 opción A) consumen el MISMO
// `launch-next` dos workflows; si el otro ya lo retuvo o suspendió, solo se
// re-asegura la etiqueta. Devuelve true si comentó. Los errores se propagan:
// el llamante decide.
async function retenerEslabon({ github, owner, repo, siguiente, origen, origenNum, pausa }) {
  await github.rest.issues.addLabels({ owner, repo, issue_number: Number(siguiente), labels: [EN_COLA] });
  if (await yaSuspendido({ github, owner, repo, siguiente })) return false;
  await github.rest.issues.createComment({ owner, repo, issue_number: Number(siguiente),
    body: `**cola · eslabón retenido por \`${PAUSA}\`** (central#314): al llegar el turno de este eslabón (${origen}) el repo estaba EN PAUSA (${describirPausa(pausa)}). Este issue NO se arma ahora; queda \`${EN_COLA}\` con nivel 2 (eslabón suspendido). El sentinel \`launch-next: #${siguiente}\` cuenta como CONSUMIDO: el arranque llega por la cola (\`arm-de-cola\`) cuando no quede ningún issue abierto con \`${PAUSA}\`.\n\n${marcaRetenido(origenNum)}\n${marcaSuspendido(origenNum)}` });
  return true;
}

// Guard del Creator en pausa (ruling, punto 4): un arm desde ISSUE no arranca
// sesión; el issue queda `en-cola` con un comentario `pausa-cola-retenido`,
// deduplicado por marcador DENTRO del episodio (un retenido posterior al
// último `arm-de-cola`: la doble entrada `issues`+`issue_comment` de un mismo
// arm, o varios arms durante la misma pausa, comentan una sola vez).
// `cadena`: el arm era un re-arm de cadena (el guard de cadena lo eximió); se
// añade el marcador de suspensión para que la salida por la cola conserve esa
// exención. Devuelve true si comentó.
async function retenerArm({ github, owner, repo, issue, cadena, pausa, comentarios }) {
  await github.rest.issues.addLabels({ owner, repo, issue_number: Number(issue), labels: [EN_COLA] });
  const cs = comentarios || [];
  let ultimoArmCola = -1;
  let ultimoRetenido = -1;
  cs.forEach((c, i) => {
    if (!c) return;
    if (ARM_DE_COLA_RE.test(c.body || '')) ultimoArmCola = i;
    if (TRUSTED.has(c.author_association) && RETENIDO_RE.test(despojarCodigo(c.body))) ultimoRetenido = i;
  });
  if (ultimoRetenido > ultimoArmCola) return false;
  await github.rest.issues.createComment({ owner, repo, issue_number: Number(issue),
    body: `**claude-code · pausa de cola** (central#314): el repo está EN PAUSA (${describirPausa(pausa)}). Mientras quede un issue abierto con \`${PAUSA}\` nada nuevo se arma: este arm NO arranca sesión y el issue queda \`${EN_COLA}\`. Al retirar la pausa, la cola se arma sola por su orden (urgente → eslabón suspendido → alta → normal), sin intervención. Lo que está en vuelo (rondas sobre un PR ya abierto) sigue.\n\n${marcaRetenido()}${cadena ? `\n${marcaSuspendido()}` : ''}` });
  return true;
}

// ── Dependencias entre issues sueltos y pausa POR ÍTEM (AP-126, central#375,
// funde #338; ruling mensual 2026-11-01, posición 5). La dependencia se
// declara en el BODY del issue con `<!-- depende-de: #N -->`, en línea propia
// y fuera de código (misma lectura que `eslabon-suspendido`); varias, una por
// línea (se tolera `#N, #M` en una). Una dependencia está ABIERTA si y solo si
// `issues.get(N).state === 'open'` (issue o PR: un PR cerrado sin merge o un
// issue `not_planned` cuentan como cerrados; para mantener el bloqueo, el
// Architect re-apunta el marcador). El salto es por ESTADO, no por marcador:
// nada lo retira al cerrarse #N. Lectura fallida ⇒ FAIL-OPEN por dependencia
// (cerrada + `warn`): la cola nunca se bloquea por un 5xx; el guard serial
// (`retenerPorDependencia`) hace su propia lectura como cinturón.
const PAUSE_AGENTS = 'pause-agents';
const DEPENDE_RE = /^[ \t]*<!--\s*depende-de:\s*(#?\d+(?:\s*,\s*#?\d+)*)\s*-->[ \t]*$/gm;
// Rastro del guard serial, con las dependencias abiertas: `<!-- depende-de-retenido: #N -->`
// (`#N, #M` si son varias). Al leer, la lista es opcional.
const marcaRetenidoDependencia = (abiertas) => ((abiertas || []).length
  ? `<!-- depende-de-retenido: ${abiertas.map((n) => `#${n}`).join(', ')} -->`
  : '<!-- depende-de-retenido -->');
const RETENIDO_DEP_RE = /^[ \t]*<!--\s*depende-de-retenido(?::\s*#?\d+(?:\s*,\s*#?\d+)*)?\s*-->[ \t]*$/m;

// Números declarados con `depende-de` en un body (sin duplicados ni el propio).
function dependenciasDeclaradas(body, propio) {
  const out = [];
  for (const mt of despojarCodigo(body || '').matchAll(DEPENDE_RE)) {
    for (const n of mt[1].split(',').map((x) => Number(x.trim().replace(/^#/, '')))) {
      if (n > 0 && n !== Number(propio) && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

// Las dependencias ABIERTAS de un issue. `cache`: Map número→abierta, para
// leer cada #N una sola vez por llamada.
async function dependenciasAbiertas({ github, owner, repo, issue, warn, cache }) {
  const memo = cache || new Map();
  const abiertas = [];
  for (const n of dependenciasDeclaradas(issue && issue.body, issue && issue.number)) {
    if (!memo.has(n)) {
      try {
        const { data } = await github.rest.issues.get({ owner, repo, issue_number: n });
        memo.set(n, data.state === 'open');
      } catch (e) {
        if (warn) warn(`cola-prioridad: dependencia #${n} de #${issue.number} ilegible (${e.message}) — fail-open: cuenta como cerrada.`);
        memo.set(n, false);
      }
    }
    if (memo.get(n)) abiertas.push(n);
  }
  return abiertas;
}

// Filtro de candidatos de la cola: fuera los que tienen alguna dependencia
// abierta o la label `pause-agents` (la pausa por ítem es del humano; al
// retirarla, la cola lo arma por su orden). `pausa-cola` NO se mira aquí: es
// el interruptor GLOBAL y los puntos de cola lo leen antes de llegar al orden.
// AP-169: fuera también el encolado por un panel en vuelo cuyo `#P` (solo los
// del marcador) sigue en vuelo (`panelesEnVuelo`). Este filtro lo usan
// `ordenarConSuspension` (los cuatro puntos de cola y `liberarCola`) y
// `cederEslabon` (sin suspensión espuria por una urgente que los pops saltarían).
async function sinDependenciasAbiertas({ github, owner, repo, items, warn, ahora }) {
  const cache = new Map();
  const cachePaneles = new Map();
  const comentarios = new Map();
  const keep = [];
  const saltados = [];
  for (const i of (items || []).filter((x) => x && !x.pull_request)) {
    if (nombresLabels(i).includes(PAUSE_AGENTS)) { saltados.push({ number: i.number, motivo: PAUSE_AGENTS, dependeDe: [] }); continue; }
    const abiertas = await dependenciasAbiertas({ github, owner, repo, issue: i, warn, cache });
    if (abiertas.length) { saltados.push({ number: i.number, motivo: 'depende-de', dependeDe: abiertas }); continue; }
    // Una sola lectura de comentarios por candidato, reusada por
    // `ordenarConSuspension` (suspensión). Fallida ⇒ `null`: sin salto por
    // panel y el aviso lo da el orden (el de siempre).
    let cs = null;
    try { cs = (await github.rest.issues.listComments({ owner, repo, issue_number: i.number, per_page: 100 })).data || []; }
    catch (e) { cs = null; }
    comentarios.set(i.number, cs);
    const paneles = cs ? await panelesEnVuelo({ github, owner, repo, issue: i, comentarios: cs, warn, ahora, cache: cachePaneles }) : [];
    if (paneles.length) { saltados.push({ number: i.number, motivo: PANEL_EN_VUELO, dependeDe: [], paneles }); continue; }
    keep.push(i);
  }
  return { items: keep, saltados, comentarios };
}

function motivoSaltado(x, conAbierto = true) {
  if (x.motivo === PAUSE_AGENTS) return PAUSE_AGENTS;
  if (x.motivo === PANEL_EN_VUELO) return `panel en vuelo ${(x.paneles || []).map((n) => `#${n}`).join(', ')}`;
  return `depende de ${x.dependeDe.map((n) => `#${n}`).join(', ')}${conAbierto ? ' abierto' : ''}`;
}
const describirSaltados = (saltados) => (saltados || []).map((x) => `#${x.number} (${motivoSaltado(x)})`).join(', ');

// ── Panel en vuelo (AP-169, central#505; ruling mensual 2026-12-23, posición
// 47, puntos 3 y 4). El guard de panel (`check_panel` de `claude-code.yml`),
// cuando TODOS los paneles que bloquean son auditorías abiertas sin
// `audit-verdict` y con menos de `PANEL_EN_VUELO_MAX_H`, no pone `stalled`:
// deja el issue `en-cola` con un comentario que lleva un marcador por panel,
// `<!-- panel-en-vuelo: #P -->`, en línea propia (la regex del step es copia de
// esta: costura en `check-panel-al-encolar.mjs`). La cola SALTA el ítem
// mientras ALGUNO de los `#P` del ÚLTIMO comentario de confianza con el marcador
// siga abierto, sin `audit-verdict` y con menos de 6 h —solo esos: una auditoría
// abierta después no lo retiene—. Con todos consumidos, cerrados o pasados de
// 6 h sale como cualquier otro, y `check_panel` no lo re-evalúa (Exención 5,
// AP-104). Lectura fallida de un `#P` (o de los comentarios del ítem) ⇒ no se
// salta (fail-open hacia armar: el comportamiento de antes).
const PANEL_EN_VUELO = 'panel-en-vuelo';
const PANEL_EN_VUELO_MAX_H = 6;
const PANEL_EN_VUELO_RE = /^[ \t]*<!--\s*panel-en-vuelo:\s*#?(\d+)\s*-->[ \t]*$/gm;
const marcaPanelEnVuelo = (p) => `<!-- panel-en-vuelo: #${Number(p)} -->`;
const AUDIT_VERDICT_RE = /<!--\s*audit-verdict:\s*(clean|findings)\s*-->/;

// Los `#P` del último comentario de confianza con el marcador (sin duplicados),
// menos los que un comentario de confianza POSTERIOR fuerza: `panel-ok` los
// anula todos y `panel-consumido: #P` anula ese P (los forzados del guard de
// panel, AP-018 §3/AP-019, que el aviso `panel-en-vuelo` ofrece); un
// `arm-de-cola` posterior cierra el episodio (el ítem ya salió de la cola: un
// re-encolado por la serie no vuelve a esperar a ese panel, AP-104). Fuera de
// código: citar un marcador entre backticks no fuerza nada.
const PANEL_OK_RE = /<!--\s*panel-ok\s*-->/;
const PANEL_CONSUMIDO_RE = /<!--\s*panel-consumido:\s*#?(\d+)\s*-->/g;
function panelesDeclarados(comentarios) {
  let ultimo = [];
  for (const c of comentarios || []) {
    if (!c || !TRUSTED.has(c.author_association)) continue;
    const txt = despojarCodigo(c.body);
    const ns = [...txt.matchAll(PANEL_EN_VUELO_RE)].map((mt) => Number(mt[1])).filter((n) => n > 0);
    if (ns.length) { ultimo = [...new Set(ns)]; continue; }
    if (!ultimo.length) continue;
    if (PANEL_OK_RE.test(txt) || ARM_DE_COLA_RE.test(txt)) { ultimo = []; continue; }
    const consumidos = new Set([...txt.matchAll(PANEL_CONSUMIDO_RE)].map((mt) => Number(mt[1])));
    if (consumidos.size) ultimo = ultimo.filter((n) => !consumidos.has(n));
  }
  return ultimo;
}

// ¿El panel #P sigue en vuelo? Abierto, creado hace menos de 6 h y sin
// `audit-verdict` (misma regex que el guard de panel). Error ⇒ false.
async function panelSigueEnVuelo({ github, owner, repo, panel, ahora, warn }) {
  try {
    const { data: p } = await github.rest.issues.get({ owner, repo, issue_number: Number(panel) });
    if (!p || p.state !== 'open') return false;
    const t = Date.parse(p.created_at || '');
    if (!Number.isFinite(t) || ((ahora || Date.now()) - t) >= PANEL_EN_VUELO_MAX_H * 3600000) return false;
    const cs = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: Number(panel), per_page: 100 });
    return !(cs || []).some((c) => AUDIT_VERDICT_RE.test((c && c.body) || ''));
  } catch (e) {
    if (warn) warn(`cola-prioridad: panel #${panel} ilegible (${e.message}) — fail-open: no retiene.`);
    return false;
  }
}

// Los paneles del marcador que siguen en vuelo para `issue`. `comentarios`
// opcional (si falta, se leen; lectura fallida ⇒ []). `cache`: Map panel→bool.
async function panelesEnVuelo({ github, owner, repo, issue, comentarios, warn, ahora, cache }) {
  let cs = comentarios;
  if (!cs) {
    try { cs = (await github.rest.issues.listComments({ owner, repo, issue_number: Number(issue.number), per_page: 100 })).data; }
    catch (e) { if (warn) warn(`cola-prioridad: comentarios de #${issue.number} ilegibles (${e.message}) — sin salto por panel en vuelo.`); return []; }
  }
  const memo = cache || new Map();
  const out = [];
  for (const p of panelesDeclarados(cs)) {
    if (!memo.has(p)) memo.set(p, await panelSigueEnVuelo({ github, owner, repo, panel: p, ahora, warn }));
    if (memo.get(p)) out.push(p);
  }
  return out;
}

// ── Relectura del candidato antes de publicar el arm (AP-169, punto 2). La
// lista de la cola es una foto: entre leerla y publicar el `arm-de-cola`, el
// candidato pudo salir de la cola por otro camino (un arm con `serial-ok`, que
// desde AP-169 retira `en-cola`; otro emisor). `primerVigente` relee con
// `issues.get` cada candidato en orden y devuelve el primero que sigue `en-cola`
// sin `serial-activo`; los demás se saltan. Relectura fallida ⇒ vale
// (fail-open: el arm de antes). ⇒ { next, descartados: [{ number, motivo }] }.
async function candidatoVigente({ github, owner, repo, numero, warn }) {
  try {
    const { data } = await github.rest.issues.get({ owner, repo, issue_number: Number(numero) });
    const ls = nombresLabels(data);
    if (data && data.state && data.state !== 'open') return { vigente: false, motivo: 'cerrado' };
    if (!ls.includes(EN_COLA)) return { vigente: false, motivo: `sin \`${EN_COLA}\`` };
    if (ls.includes('serial-activo')) return { vigente: false, motivo: 'con `serial-activo`' };
    return { vigente: true, motivo: null };
  } catch (e) {
    if (warn) warn(`cola-prioridad: relectura de #${numero} fallida (${e.message}) — fail-open: se arma.`);
    return { vigente: true, motivo: 'relectura fallida' };
  }
}

async function primerVigente({ github, owner, repo, items, warn }) {
  const descartados = [];
  for (const i of items || []) {
    if (!i) continue;
    const v = await candidatoVigente({ github, owner, repo, numero: i.number, warn });
    if (v.vigente) return { next: i, descartados };
    descartados.push({ number: i.number, motivo: v.motivo });
    if (warn) warn(`cola: #${i.number} ya no es candidato (${v.motivo}) — se salta y pasa al siguiente (AP-169).`);
  }
  return { next: null, descartados };
}

// Guard serial del Creator (ruling, pieza 3): un arm desde ISSUE cuyo body
// declara una dependencia ABIERTA no arranca sesión; el issue queda `en-cola`
// con `<!-- depende-de-retenido: #N -->` (UNA vez por episodio: retenido posterior
// al último `arm-de-cola`), sin `stalled` y sin tocar `serial-activo`. Calcada
// de `retenerArm`, incluido `cadena`: un re-arm de cadena retenido lleva además
// `eslabon-suspendido`, para que su salida por `arm-de-cola` conserve la
// exención de los guards de cadena y de panel (crítica ronda 3, central#375).
// Pasa sin retener el trabajo EN VUELO: `serial-activo` o PR
// `claude/issue-N-*` abierto (o `pulls.list` fallida: en vuelo desconocido,
// decide el guard serial). `comentarios` opcional (si falta, se leen; si la
// lectura falla, sin dedup). Devuelve { retenido, abiertas, comentado, motivo }.
async function retenerPorDependencia({ github, owner, repo, issue, cadena, comentarios, warn }) {
  if (!issue || !dependenciasDeclaradas(issue.body, issue.number).length) return { retenido: false, abiertas: [], comentado: false, motivo: 'sin depende-de' };
  if (nombresLabels(issue).includes('serial-activo')) return { retenido: false, abiertas: [], comentado: false, motivo: 'en vuelo (serial-activo)' };
  try {
    const { data: prs } = await github.rest.pulls.list({ owner, repo, state: 'open', per_page: 100 });
    const propio = (prs || []).find((p) => ((p.head && p.head.ref) || '').startsWith(`claude/issue-${issue.number}-`));
    if (propio) return { retenido: false, abiertas: [], comentado: false, motivo: `en vuelo (PR #${propio.number} abierto)` };
  } catch (e) {
    if (warn) warn(`depende-de: pulls.list falló (${e.message}); en vuelo desconocido, pasa al guard serial.`);
    return { retenido: false, abiertas: [], comentado: false, motivo: 'en vuelo desconocido' };
  }
  const abiertas = await dependenciasAbiertas({ github, owner, repo, issue, warn });
  if (!abiertas.length) return { retenido: false, abiertas, comentado: false, motivo: 'dependencias cerradas' };
  await github.rest.issues.addLabels({ owner, repo, issue_number: Number(issue.number), labels: [EN_COLA] });
  let cs = comentarios;
  if (!cs) {
    try { cs = (await github.rest.issues.listComments({ owner, repo, issue_number: Number(issue.number), per_page: 100 })).data; }
    catch (e) { if (warn) warn(`depende-de: comentarios de #${issue.number} ilegibles (${e.message}); sin dedup.`); cs = []; }
  }
  let ultimoArmCola = -1;
  let ultimoRetenido = -1;
  (cs || []).forEach((c, i) => {
    if (!c) return;
    if (ARM_DE_COLA_RE.test(c.body || '')) ultimoArmCola = i;
    if (TRUSTED.has(c.author_association) && RETENIDO_DEP_RE.test(despojarCodigo(c.body))) ultimoRetenido = i;
  });
  if (ultimoRetenido > ultimoArmCola) return { retenido: true, abiertas, comentado: false, motivo: 'ya retenido en este episodio' };
  const lista = abiertas.map((n) => `#${n}`).join(', ');
  await github.rest.issues.createComment({ owner, repo, issue_number: Number(issue.number),
    body: `**claude-code · dependencia abierta** (central#375): el body de este issue declara \`depende-de\` y sigue abierto: ${lista}. Este arm NO arranca sesión y el issue queda \`${EN_COLA}\` (sin \`stalled\`): la cola lo salta mientras la dependencia siga abierta y lo arma sola, por su orden, cuando se cierre. Si la dependencia ya no aplica, re-apunta o retira el marcador del body.\n\n${marcaRetenidoDependencia(abiertas)}${cadena ? `\n${marcaSuspendido()}` : ''}` });
  return { retenido: true, abiertas, comentado: true, motivo: `depende de ${lista} abierto` };
}

// Titularidad de la serie simétrica con `serial-ok` (AP-143, central#421).
// `serial-ok` saca al issue del régimen serial de ENTRADA (el guard sale antes)
// y, desde AP-143, también del de SALIDA: su PR `claude/issue-N-*` no cuenta
// como titular de la serie para los demás. Lo leen los cinco lectores de
// titularidad: guard serial, barrido de cola al cierre, barrido de
// `epic-merge`, `liberarCola` y `cola-huerfana` del Watchdog.
// `excluirSerialOk` es la parte pura: saca de `claudePRs` los PRs cuya rama es
// `claude/issue-N-*` con N en `serialOk`; el resto (otras ramas, ramas que no
// son `claude/issue-N-*`) se queda.
const SERIAL_OK = 'serial-ok';
const RAMA_ISSUE_RE = /^claude\/issue-(\d+)-/;
function excluirSerialOk({ claudePRs, serialOk }) {
  const ok = new Set([...(serialOk || [])].map(Number));
  return (claudePRs || []).filter((p) => {
    const mm = RAMA_ISSUE_RE.exec((p && p.head && p.head.ref) || '');
    return !(mm && ok.has(Number(mm[1])));
  });
}

// Filtra los PRs `claude/*` de `prs` (los abiertos de `pulls.list`), lista UNA
// vez los issues abiertos con `serial-ok` y excluye sus PRs. Devuelve
// { prs: <los claude/* que cuentan>, excluidos: [números], fallo }. Listado
// fallido ⇒ `warn`, `fallo: true` y no se excluye nada (fail-closed: el
// bloqueo de antes de AP-143).
async function titularesSerie({ github, owner, repo, prs, warn }) {
  const claudePRs = (prs || []).filter((p) => ((p && p.head && p.head.ref) || '').startsWith('claude/'));
  if (!claudePRs.length) return { prs: claudePRs, excluidos: [], fallo: false };
  let serialOk;
  try {
    const { data } = await github.rest.issues.listForRepo({ owner, repo, state: 'open', labels: SERIAL_OK, per_page: 100 });
    serialOk = (data || []).filter((i) => i && !i.pull_request).map((i) => i.number);
  } catch (e) {
    if (warn) warn(`titularidad de la serie: no se pudo listar \`${SERIAL_OK}\` (${e.message}); fail-closed, cuentan todos los \`claude/*\`.`);
    return { prs: claudePRs, excluidos: [], fallo: true };
  }
  const quedan = excluirSerialOk({ claudePRs, serialOk });
  const excluidos = claudePRs.filter((p) => !quedan.includes(p)).map((p) => p.number);
  return { prs: quedan, excluidos, fallo: false };
}

// Barrido de LIBERACIÓN del Watchdog (ruling, punto 6): determinista, sin LLM.
// Arma la cabeza de la cola (orden de central#313) con el `arm-de-cola` normal
// SOLO con identificación positiva de: pausa LEÍDA y ausente (consulta
// fallida ⇒ no barre: el Watchdog sigue con su detector de siempre, caso (f)),
// cola no vacía, cero PRs `claude/*` abiertos, cero `serial-activo` y ningún
// arm reciente de otro emisor (misma ventana de 5 min que los barridos de
// cierre, AP-062). `armar(next)` escribe el arm (en el Watchdog, con el PAT:
// un comentario del GITHUB_TOKEN no dispararía al Creator). Devuelve
// { accion, numero?, motivo }.
const ARM_MARKERS = ['arm-de-cola', 'epic-auto-launch', 'epic-partial-relaunch', 'watchdog-rearm'];
async function liberarCola({ github, owner, repo, armar, warn, ahora }) {
  const pausa = await leerPausa({ github, owner, repo, warn });
  if (pausa.error) return { accion: 'no-op', motivo: 'consulta de pausa fallida (fail-open: detector de siempre)' };
  if (pausa.pausado) return { accion: 'retenido', motivo: describirPausa(pausa) };
  const queued = await leerCola({ github, owner, repo });
  if (!(queued || []).some((i) => i && !i.pull_request)) return { accion: 'no-op', motivo: 'cola vacía' };
  const { data: prs } = await github.rest.pulls.list({ owner, repo, state: 'open', per_page: 100 });
  // AP-143: los PRs de issues `serial-ok` no son titulares (fail-closed si el listado falla).
  const { prs: held } = await titularesSerie({ github, owner, repo, prs, warn });
  if (held.length) return { accion: 'no-op', motivo: `serie ocupada por ${held.map((p) => `#${p.number}`).join(', ')}` };
  const { data: flagged } = await github.rest.issues.listForRepo({ owner, repo, state: 'open', labels: 'serial-activo', per_page: 20 });
  if ((flagged || []).length) return { accion: 'no-op', motivo: `serie ocupada por serial-activo en ${flagged.map((i) => `#${i.number}`).join(', ')}` };
  const corte = (ahora || Date.now()) - 5 * 60000;
  const { data: recientes } = await github.rest.issues.listCommentsForRepo({
    owner, repo, sort: 'created', direction: 'desc', since: new Date(corte).toISOString(), per_page: 100 });
  const reciente = (recientes || []).find((c) => /\/issues\/\d+/.test(c.html_url || '')
    && new Date(c.created_at).getTime() >= corte
    && ARM_MARKERS.some((mk) => (c.body || '').includes(`<!-- ${mk} -->`)));
  if (reciente) return { accion: 'no-op', motivo: `arm reciente de otro emisor (${reciente.html_url})` };
  const orden = await ordenarConSuspension({ github, owner, repo, items: queued, warn, ahora });
  // AP-169: relectura de labels del candidato justo antes de publicar.
  const { next } = await primerVigente({ github, owner, repo, items: orden, warn });
  if (!next) return { accion: 'no-op', motivo: 'cola sin issues' };
  await armar(next);
  return { accion: 'armado', numero: next.number, motivo: describir(next) };
}

// Texto de la razón de un arm de cola según el nivel del elegido.
// AP-126: con candidatos saltados (dependencia abierta, `pause-agents`), los lista.
function describir(issue) {
  if (!issue || !issue.nivelCola) return 'Eras el más antiguo en `en-cola`.';
  const sal = (issue.saltados && issue.saltados.length) ? ` Saltados: ${describirSaltados(issue.saltados)}.` : '';
  return `Eras el primero de \`en-cola\` (nivel ${issue.nivelCola}: ${NIVELES[issue.nivelCola]}; orden urgente → eslabón suspendido → alta → normal, por antigüedad dentro de cada nivel).${sal}`;
}

module.exports = {
  URGENTE, ALTA, EN_COLA, NIVELES, SUSPENDIDO_RE, marcaSuspendido,
  esSuspendido, nivel, ordenarCola, ordenarConSuspension, leerCola,
  urgenteParaCeder, cuerpoSuspension, cederEslabon, yaSuspendido, describir,
  PAUSA, RETENIDO_RE, marcaRetenido, leerPausa, describirPausa, esRetenido,
  retenerEslabon, retenerArm, liberarCola,
  PAUSE_AGENTS, DEPENDE_RE, RETENIDO_DEP_RE, marcaRetenidoDependencia, dependenciasDeclaradas,
  dependenciasAbiertas, sinDependenciasAbiertas, describirSaltados, retenerPorDependencia,
  SERIAL_OK, excluirSerialOk, titularesSerie,
  PANEL_EN_VUELO, PANEL_EN_VUELO_MAX_H, PANEL_EN_VUELO_RE, AUDIT_VERDICT_RE, marcaPanelEnVuelo, panelesDeclarados,
  panelSigueEnVuelo, panelesEnVuelo, candidatoVigente, primerVigente,
};
