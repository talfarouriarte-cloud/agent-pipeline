'use strict';
// credencial-claude — recuperación de lo retenido por credencial de Claude
// ausente (AP-171, central#509; enmienda AP-091).
//
// La COMPROBACIÓN (secreto del modo activo vacío ⇒ `dead=true`, escalada
// `pipeline-credential-ausente` y anotación `credencial-retenido: #N`) vive en
// línea en el primer step del job del Creator («Preflight de credencial»): ahí
// no hay checkout y no se puede requerir este módulo. Aquí vive la mitad que
// corre con el módulo en disco: la RECUPERACIÓN, que llaman dos sitios —
// el step «Recuperar lo retenido por credencial de Claude ausente» de
// `claude-code.yml` (tras «Módulos vendored del central») y el del job
// `detect` de `watchdog.yml` en cada tick, para que un panel retenido se
// recoja aunque nadie arme nada.
//
// Lógica (ruling de #509, punto 4 y enmienda del Architect): con el secreto
// del modo activo presente y una escalada abierta, por cada
// `credencial-retenido: #N` sin `credencial-rearm: #N` posterior, publica en N
// UN re-arm con el PAT del cliente y anota `credencial-rearm: #N` en la
// escalada. N = ítem del propio run ⇒ se anota sin re-armar (ya corre).
// `mensual:aprobada` ⇒ el re-arm lleva el cuerpo de `self-mensual-queue.yml`
// con `cola-mensual-arm` (AP-121 (3): otro ping se ignora). Con todos los
// retenidos anotados, cierra la escalada; si un re-arm falla o un ítem está en
// `pause-agents`, la deja abierta y el siguiente tick lo reintenta. Fail-open:
// el llamador captura cualquier excepción (warning, el job sigue).
//
// Sin dependencias: solo el cliente `github` de actions/github-script.

const MARK = '<!-- pipeline-credential-ausente -->';
const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
// Holds del ítem que difieren el re-arm (el kill-switch lo abortaría y el arm
// se perdería). La escalada queda abierta; quien retire el hold lo recibe.
const HOLDS = ['pause-agents'];
const MENSUAL = 'mensual:aprobada';
const RETOMA = 'Retoma: la sesión anterior no arrancó por credencial ausente.';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Marcador ANCLADO a línea propia, jamás substring (central#212).
const anclado = (txt, m) => new RegExp('^[ \\t]*' + esc(m) + '[ \\t]*$', 'm').test(txt || '');
const RE_RETENIDO = /^[ \t]*<!--\s*credencial-retenido:\s*#(\d+)\s*-->[ \t]*$/gm;
const RE_REARM = /^[ \t]*<!--\s*credencial-rearm:\s*#(\d+)\s*-->[ \t]*$/gm;

// Igual que la action: `api` si la variable vale `api`; si no (ausente incluida), `max`.
const modo = v => (v === 'api' ? 'api' : 'max');
const secretoDelModo = m => (m === 'api' ? 'ANTHROPIC_API_KEY' : 'CLAUDE_CODE_OAUTH_TOKEN');
const credencialPresente = ({ modo: m, apiKey = '', oauthToken = '' }) => (m === 'api' ? apiKey : oauthToken) !== '';

// Pendientes de re-arm: N cuyo último `credencial-retenido` es posterior a su
// último `credencial-rearm`. Solo comentarios de confianza (el PAT sale OWNER):
// en un repo público cualquiera puede comentar el marcador en la escalada.
function pendientes(comentarios) {
  const ultimo = new Map();
  comentarios.forEach((c, i) => {
    if (!TRUSTED.has(c.author_association)) return;
    const b = c.body || '';
    for (const m of b.matchAll(RE_RETENIDO)) {
      const n = Number(m[1]); const x = ultimo.get(n) || { ret: -1, rearm: -1 }; x.ret = i; ultimo.set(n, x);
    }
    for (const m of b.matchAll(RE_REARM)) {
      const n = Number(m[1]); const x = ultimo.get(n) || { ret: -1, rearm: -1 }; x.rearm = i; ultimo.set(n, x);
    }
  });
  return [...ultimo].filter(([, x]) => x.ret > x.rearm).map(([n]) => n);
}

// Cuerpo del arm de la cola mensual: el MISMO de `self-mensual-queue.yml`
// (constante `ARM`), más la línea de retoma (enmienda del Architect, [D]).
function cuerpoMensual(n) {
  return [
    `@claude Ejecuta el **ruling de la revisión mensual** publicado en este issue (comentario que empieza por «Ruling de la revisión mensual» y contiene «APROBADA»). El ruling PREVALECE sobre la propuesta original donde difieran. Un solo PR contra \`main\`; en su body pon \`Closes #${n}\` y \`Closes #<n>\` por cada issue que el ruling funde. Si tocas \`.github/workflows/**\`, commitea en local: el post-step publica la rama.`,
    '',
    '<!-- cola-mensual-arm --> (re-arm por credencial de Claude ausente, AP-171)',
    '',
    RETOMA,
    '<!-- credencial-rearm -->',
  ].join('\n');
}
const cuerpoRearm = () => `@claude ${RETOMA}\n\n<!-- credencial-rearm -->`;

async function recuperar({ github, O, core, propio = null, modo: m, presente, origen = 'pipeline' }) {
  if (!presente) {
    core.notice(`credencial-claude (${origen}): \`${secretoDelModo(m)}\` vacío en modo ${m} — sin recuperación.`);
    return { estado: 'sin-credencial', rearmados: [] };
  }
  const abiertas = await github.paginate(github.rest.issues.listForRepo, { ...O, labels: 'human-needed', state: 'open', per_page: 100 });
  const escalada = abiertas.find(i => !i.pull_request && anclado(i.body, MARK));
  if (!escalada) return { estado: 'sin-escalada', rearmados: [] };
  const E = escalada.number;
  const comentarios = await github.paginate(github.rest.issues.listComments, { ...O, issue_number: E, per_page: 100 });
  const anotar = (n, nota) => github.rest.issues.createComment({ ...O, issue_number: E,
    body: `Credencial de Claude de vuelta (${origen}): #${n} ${nota}.\n\n<!-- credencial-rearm: #${n} -->` });
  const rearmados = [], diferidos = [], fallidos = [];
  for (const n of pendientes(comentarios)) {
    try {
      if (propio !== null && n === Number(propio)) { await anotar(n, 'es el ítem de este run (ya en curso): sin re-arm'); continue; }
      const { data: it } = await github.rest.issues.get({ ...O, issue_number: n });
      const labels = (it.labels || []).map(l => (typeof l === 'string' ? l : l.name));
      if (it.state === 'closed') { await anotar(n, 'está cerrado: sin re-arm'); continue; }
      const hold = HOLDS.find(h => labels.includes(h));
      if (hold) { diferidos.push(n); core.notice(`credencial-claude: #${n} con \`${hold}\` — re-arm diferido, la escalada #${E} sigue abierta.`); continue; }
      await github.rest.issues.createComment({ ...O, issue_number: n, body: labels.includes(MENSUAL) ? cuerpoMensual(n) : cuerpoRearm() });
      rearmados.push(n);
      await anotar(n, 're-armado');
    } catch (e) {
      fallidos.push(n);
      core.warning(`credencial-claude: re-arm de #${n} falló (${e.message}) — la escalada #${E} sigue abierta; el siguiente tick lo reintenta.`);
    }
  }
  if (fallidos.length || diferidos.length) return { estado: 'abierta', escalada: E, rearmados, diferidos, fallidos };
  await github.rest.issues.createComment({ ...O, issue_number: E,
    body: `Credencial de Claude de vuelta (modo ${m}, ${origen}): todos los retenidos tienen su \`credencial-rearm\`; cierro la escalada.` });
  await github.rest.issues.update({ ...O, issue_number: E, state: 'closed', state_reason: 'completed' });
  core.notice(`credencial-claude: escalada #${E} cerrada (${rearmados.length} re-arm(s)).`);
  return { estado: 'cerrada', escalada: E, rearmados, diferidos, fallidos };
}

module.exports = { MARK, RETOMA, modo, secretoDelModo, credencialPresente, pendientes, cuerpoMensual, cuerpoRearm, recuperar };
