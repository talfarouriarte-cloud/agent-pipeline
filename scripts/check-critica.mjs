#!/usr/bin/env node
// check-critica — banco de las transiciones del gate de crítica por estado
// (AP-128, central#359, ruling mensual 2026-11-01 posición 7). Ejecuta el módulo
// `vendored/scripts/critica.cjs`, el gate EMBEBIDO real `check_critica` de
// `claude-code.yml` y el post-step real «Verificación de presencia del
// resultado» de `critic.yml` (cargador compartido de AP-105) contra una API de
// GitHub en memoria.
//
// Casos del ruling:
//  pieza 1 — bloqueante r1 con `critica-cubre` ⇒ solo la épica cambia; r3 con
//    `critica-cubre` ⇒ `critica-na` en épica y cubiertos; lgtm con y sin
//    `critica-cubre`; sin marcador en épica ⇒ `critica-na` en la cadena
//    parseada; sin marcador y cadena ilegible ⇒ solo la épica.
//  pieza 2 — arm retenido + lgtm ⇒ un arm con el marcador de origen; arm
//    posterior en línea propia ⇒ no re-emite; cita entre backticks ⇒ sí; hold
//    ⇒ no; `correctivo` con marcador ⇒ exento; sin marcador ⇒ retenido;
//    `watchdog-rearm` con `critica:hallazgos` ⇒ retenido, labels intactas,
//    `arm-retenido: watchdog-rearm`; ping sin marcador con `critica:hallazgos`
//    ⇒ ronda nueva (como hoy).
//  pieza 7 — `cedeAlCritic`, `esArm` (con el fixture del falso positivo del
//    2026-10-30 en central#359) y el contador de re-arms con `arm-reemitido`.
// Costuras: la copia `copia-gate` del gate es literal a la del módulo;
// `scripts/critica.cjs` idéntico a `vendored/scripts/critica.cjs`; el detector
// del Watchdog carga el módulo y usa las tres funciones.
// AP-172 (central#506): output `modo` del step «Ronda y gate» (ronda 3 ⇒
// `verificacion`, si no `completa`) y su costura con el prompt de «Run critic».
// AP-150 (central#471): casos (k)–(m) de la puerta de ley sobre el gate real
// (retención, orden tras la crítica, fallo de lectura ⇒ arma, `critica-na`).
// AP-173 (central#525): casos (a)–(d) de la label `talla:xl` sobre el post-step
// real (XL ⇒ la pone; L ⇒ no; eslabón cubierto XL de una épica L; ronda que baja).
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const C = require(resolve('vendored/scripts/critica.cjs'));

let fallos = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };

const stepsDe = (f) => {
  const wf = yaml.load(readFileSync(f, 'utf8'));
  const out = [];
  for (const job of Object.values(wf.jobs || {})) for (const st of job.steps || []) out.push(st);
  return out;
};
const need = (st, nombre) => { if (!st) { console.error(`CHECK-CRITICA ROJO: step ${nombre} no encontrado`); process.exit(1); } return st; };
const gateSrc = need(stepsDe('.github/workflows/claude-code.yml').find((s) => s.id === 'check_critica'), 'check_critica').with.script;
const postSrc = need(stepsDe('.github/workflows/critic.yml').find((s) => s.name === 'Verificación de presencia del resultado'), 'critic/Verificación').with.script;
const gate = cargarStep(gateSrc, 'check_critica');
const post = cargarStep(postSrc, 'critic-post');
const reemSrc = need(stepsDe('.github/workflows/watchdog.yml').find((s) => s.name === 'Re-emitir el arm tras el acuse de los escalados (post-architect, AP-170)'), 'watchdog/Re-emitir').with.script;
const reem = cargarStep(reemSrc, 'watchdog-reemision');

// ── Mundo en memoria ──────────────────────────────────────────────────────────
let nextId = 1;
const com = (body, { assoc = 'OWNER', login = 'propietario' } = {}) => ({ id: nextId++, body, author_association: assoc, user: { login } });
function mundo({ issues = {}, comentarios = [], contenidos = {}, prs = [] } = {}) {
  // issues: { [n]: { labels: [...], body } }; contenidos: { [ruta]: texto | [entradas] } (API de contenidos, AP-150)
  const w = { issues: JSON.parse(JSON.stringify(issues)), comentarios: [...comentarios], creados: [], añadidas: [], quitadas: [], fallaGet: new Set(), contenidos, prs, fallaContenido: false, warnings: [] };
  const get = (n) => { if (w.fallaGet.has(n) || !w.issues[n]) throw new Error(`404 #${n}`); return w.issues[n]; };
  w.github = {
    // Las funciones marcadas `paginada` sirven páginas de `per_page`: paginate las recorre todas.
    paginate: async (fn, p) => {
      if (!fn.paginada) return (await fn(p)).data;
      const todo = [];
      for (let page = 1; ; page++) { const { data } = await fn({ ...p, page }); if (!data.length) return todo; todo.push(...data); }
    },
    rest: {
      issues: {
        listComments: async () => ({ data: w.comentarios }),
        get: async (p) => { const i = get(p.issue_number); return { data: { number: p.issue_number, state: 'open', body: i.body || '', labels: i.labels.map((name) => ({ name })) } }; },
        listCommentsForRepo: Object.assign(async (p) => {
          const tam = p.per_page || 30, desde = ((p.page || 1) - 1) * tam;
          return { data: w.comentarios.slice(desde, desde + tam).map((c) => ({ ...c, issue_url: `https://api/x/issues/${c.n || w.n || 0}` })) };
        }, { paginada: true }),
        addLabels: async (p) => { const i = get(p.issue_number); for (const l of p.labels) if (!i.labels.includes(l)) i.labels.push(l); w.añadidas.push(...p.labels.map((l) => `${p.issue_number}:${l}`)); return { data: [] }; },
        removeLabel: async (p) => { const i = get(p.issue_number); if (!i.labels.includes(p.name)) throw new Error('404 label'); i.labels = i.labels.filter((l) => l !== p.name); w.quitadas.push(`${p.issue_number}:${p.name}`); return { data: [] }; },
        createComment: async (p) => { const c = com(p.body); w.comentarios.push(c); w.creados.push({ n: p.issue_number, body: p.body }); return { data: c }; },
      },
      repos: {
        getContent: async (p) => {
          if (w.fallaContenido) throw Object.assign(new Error('500'), { status: 500 });
          const v = w.contenidos[p.path];
          if (v === undefined) throw Object.assign(new Error('404'), { status: 404 });
          return { data: Array.isArray(v) ? v : { content: Buffer.from(v).toString('base64'), encoding: 'base64' } };
        },
      },
      pulls: { list: async () => ({ data: w.prs }) },
    },
  };
  return w;
}
const coreDe = (out, w = null) => ({ setOutput: (k, v) => { out[k] = String(v); }, notice() {}, warning: (m) => { if (w) w.warnings.push(String(m)); }, info() {}, setFailed: (m) => { out.failed = m; } });
const O = { owner: 'o', repo: 'r' };

async function correrGate(w, n, armBody) {
  const out = {};
  const i = w.issues[n];
  await gate({ github: w.github, context: { repo: O, payload: { issue: { number: n, body: i.body, labels: i.labels.map((name) => ({ name })) }, comment: { body: armBody } } }, core: coreDe(out, w) });
  return out;
}
async function correrPost(w, n, ronda) {
  const out = {};
  const i = w.issues[n];
  await post({ github: w.github, context: { repo: O, payload: { issue: { number: n, labels: i.labels.map((name) => ({ name })) } } }, core: coreDe(out) },
    { env: { RONDA: String(ronda), RUN_URL: 'https://x/run/1', GITHUB_WORKSPACE: process.cwd() } });
  return out;
}
const veredicto = (ronda, v, { cubre = null, extra = '' } = {}) => com(`**Crítica · ronda ${ronda}/3 · ${v === 'lgtm' ? 'LGTM' : 'BLOQUEANTE'}**\n<!-- critica: ronda=${ronda} veredicto=${v} -->\n${cubre ? `<!-- critica-cubre: ${cubre.map((x) => `#${x}`).join(' ')} -->\n` : ''}${extra}`);
const gateCom = (origen) => com(`**claude-code · gate de crítica**: …\n\n<!-- critica-gate -->\n<!-- arm-retenido: ${origen} -->`);
const arms = (w) => w.creados.filter((c) => C.esArm(c.body));
async function correrReem(w, n) {
  w.n = n;
  const out = {};
  await reem({ github: w.github, context: { repo: O, eventName: 'schedule', payload: {} }, core: coreDe(out, w) }, { env: { GITHUB_WORKSPACE: process.cwd() } });
  return out;
}
// AP-170: escalado [E] declarado por el Critic, acuse y comentario del post-step.
const ESC = (t) => `<!-- critica-pendiente: escalado ${t} -->`;
const acuse = (t, extra = 'Rige R·31.5; rectificación en #900.') => com(`${extra}\n\n<!-- critica-pendiente-resuelto: escalado ${t} -->`);
const sinDueno = (pend, { origen = 'manual', ronda = 1, caso = 'lgtm', hallazgos = [] } = {}) => com(C.textoSinDueno({ pendientes: pend.map((t) => ({ tipo: 'escalado', texto: t })), origen, ronda, caso, cierre: caso === 'ronda3' ? 'critica-na' : 'critica:lgtm', hallazgos }));

// ── Costuras ──────────────────────────────────────────────────────────────────
{
  const mod = readFileSync('vendored/scripts/critica.cjs', 'utf8');
  const tramo = (t) => { const a = t.indexOf('// ── copia-gate:inicio'); const b = t.indexOf('// ── copia-gate:fin ──'); return a >= 0 && b > a ? t.slice(a, b) : null; };
  check(tramo(mod) && tramo(mod) === tramo(gateSrc), 'costura: la sección copia-gate de check_critica es literal a la de critica.cjs');
  check(existsSync('scripts/critica.cjs') && readFileSync('scripts/critica.cjs', 'utf8') === mod, 'costura: scripts/critica.cjs idéntico a vendored/scripts/critica.cjs');
  const scan = stepsDe('.github/workflows/watchdog.yml').find((s) => s.id === 'scan');
  const ws = scan ? scan.with.script : '';
  check(/\.cola-central\/vendored\/scripts\/critica\.cjs/.test(ws) && /CRIT\.cedeAlCritic\(/.test(ws) && /CRIT\.esArm\(/.test(ws) && /CRIT\.cuentaComoRearm\(/.test(ws),
    'costura: el detector del Watchdog carga critica.cjs y usa cedeAlCritic, esArm y cuentaComoRearm');
  check(!/el Critic arma al Creator él mismo/.test(gateSrc) && /re-emite el arm retenido/.test(gateSrc), 'pieza 2(d): el texto del gate ya no promete que el Critic arma');
}

// ── Pieza 7 / esArm ───────────────────────────────────────────────────────────
{
  check(C.esArm('@claude\n\nhaz X') === true, 'esArm: mención en línea propia ⇒ arm');
  check(C.esArm('  @claude haz X') === true, 'esArm: mención con sangría al inicio de línea ⇒ arm');
  check(C.esArm('ver `@claude` en el body') === false, 'esArm: mención entre backticks ⇒ no es arm');
  check(C.esArm('el arm es el @claude del Architect') === false, 'esArm: mención en medio de prosa ⇒ no es arm');
  check(C.esArm('```\n@claude\n```') === false, 'esArm: mención en bloque cercado ⇒ no es arm');
  check(C.esArm('ping\n<!-- ping-creator -->') === true, 'esArm: sentinel ping-creator ⇒ arm');
  // Fixture: comentario de evidencia del 2026-10-30 01:33Z en central#359 (fila de la tabla).
  const fixture359 = '| #3269 (#3267) | Igual. `armed_at` es el `@claude` de la respuesta del Architect a la crítica r1 | 1 architect-resolve **NULO** (40758072111, 26 s), 17.969 |';
  check(C.esArm(fixture359) === false, 'esArm: fixture central#359 (cita entre backticks en tabla) ⇒ no es arm');
  check(C.cedeAlCritic(['critica:hallazgos']) === true, 'cedeAlCritic: critica:hallazgos ⇒ cede');
  check(C.cedeAlCritic(['critica:pendiente', 'epica']) === true, 'cedeAlCritic: critica:pendiente ⇒ cede');
  check(C.cedeAlCritic(['critica:lgtm']) === false, 'cedeAlCritic: critica:lgtm ⇒ no cede');
  check(C.cuentaComoRearm('@claude\n<!-- watchdog-rearm -->') === true, 'contador: watchdog-rearm ⇒ cuenta');
  check(C.cuentaComoRearm('@claude\n<!-- watchdog-rearm -->\n<!-- arm-reemitido: watchdog-rearm -->') === false, 'contador: watchdog-rearm re-emitido ⇒ no cuenta (hallazgo G/D r3)');
}

// ── exencionGate (módulo) ─────────────────────────────────────────────────────
{
  const E = C.exencionGate;
  check(E(['critica:lgtm'], '@claude', '').exento, 'exención: critica:lgtm');
  check(E(['auditoria'], '@claude', '').exento, 'exención: auditoría');
  check(E(['critica-na'], '@claude', '').exento, 'exención: critica-na');
  check(E(['correctivo', 'epica'], '@claude', '<!-- correctivo-auditor: #77 -->\nEvidencia… auditoría #77').exento, 'exención: correctivo del Auditor (`correctivo-auditor: #<panel>` en la 1.ª línea, literal del ruling)');
  check(E(['correctivo', 'epica'], '@claude', '<!-- correctivo-auditor -->\nEvidencia…').exento, 'exención: correctivo-auditor sin número de panel también vale');
  check(!E(['epica'], '@claude', '<!-- correctivo-auditor: #77 -->\nx').exento, 'sin exención: marcador sin label correctivo');
  check(!E(['correctivo', 'epica'], '@claude', 'Evidencia…\n<!-- correctivo-auditor: #77 -->').exento, 'sin exención: marcador fuera de la 1.ª línea (posicional)');
  check(!E(['correctivo'], '@claude', 'Correctivo del Architect').exento, 'sin exención: correctivo sin marcador (caso #2933)');
  check(E(['epica'], '@claude\n<!-- epic-partial-relaunch -->', '').exento, 'exención: epic-partial-relaunch');
  check(E(['epica', 'critica:hallazgos'], '@claude\n<!-- epic-partial-relaunch-por-estado -->', '').exento, 'exención: variante epic-partial-relaunch-por-estado');
  check(E(['epica'], '@claude\n<!-- watchdog-rearm -->', '').exento, 'exención: watchdog-rearm sin crítica en curso');
  const r = E(['critica:hallazgos'], '@claude\n<!-- watchdog-rearm -->', '');
  check(!r.exento && r.mecanico && r.origen === 'watchdog-rearm', 'retenido: watchdog-rearm con critica:hallazgos ⇒ mecánico');
  check(!E(['critica:pendiente'], '@claude\n<!-- arm-de-cola -->', '').exento, 'retenido: arm-de-cola con critica:pendiente');
  check(E([], '@claude haz `watchdog-rearm`', '').origen === 'manual', 'origen: marcador citado entre backticks ⇒ manual');
  check(E([], '@claude\n<!-- rearm-enmienda: 1,2 -->', '').origen === 'rearm-enmienda', 'origen: rearm-enmienda parametrizado');
}

// ── planLabels / hallazgosAbiertos / textoReemision / cadena ──────────────────
{
  const p1 = C.planLabels({ veredicto: 'bloqueante' }, 1, ['critica:pendiente']);
  check(p1.caso === 'bloqueante' && !p1.arm && p1.issue.poner.join() === 'critica:hallazgos' && p1.issue.quitar.join() === 'critica:pendiente' && p1.cubiertos === null, 'planLabels: bloqueante r1');
  const p3 = C.planLabels({ veredicto: 'bloqueante' }, 3, ['critica:pendiente']);
  check(p3.caso === 'ronda3' && p3.arm && p3.cierre === 'critica-na' && p3.cubiertos.poner.join() === 'critica-na', 'planLabels: bloqueante r3 ⇒ critica-na y arm');
  const pl = C.planLabels({ veredicto: 'lgtm' }, 2, ['critica:lgtm']);
  check(pl.issue.poner.length === 0 && pl.arm, 'planLabels: idempotente si la sesión ya puso critica:lgtm');
  const pf = C.planLabels(null, 1, ['critica:pendiente']);
  check(pf.caso === 'fail-open' && pf.cierre === 'critica-na' && pf.arm, 'planLabels: sin marcador ⇒ fail-open');
  const body = '**Crítica · ronda 3/3 · BLOQUEANTE**\n\n### Hallazgos bloqueantes\n\n**[H/G] (nuevo) El gate no puede require.**\n- detalle\n\n**[D] (ronda 2, sin resolver) Orden.**\n\n### No bloqueantes\n- [X] (nuevo) no cuenta\n';
  const h = C.hallazgosAbiertos(body);
  check(h.length === 2 && /^\*\*\[H\/G\]/.test(h[0]) && /^\*\*\[D\]/.test(h[1]), 'hallazgosAbiertos: nuevos y sin resolver, sin los no bloqueantes');
  const t = C.textoReemision({ origen: 'watchdog-rearm', ronda: 2, caso: 'lgtm' });
  check(C.esArm(t) && /^<!-- watchdog-rearm -->$/m.test(t) && /^<!-- arm-reemitido: watchdog-rearm -->$/m.test(t) && !C.cuentaComoRearm(t), 'textoReemision: arm con marcador de origen + arm-reemitido, no cuenta como re-arm');
  // Review de #387: un hallazgo que NOMBRA un marcador no falsifica el origen del arm de ronda 3.
  const hm = C.hallazgosAbiertos('### Hallazgos bloqueantes\n\n**[G] (nuevo) el `watchdog-rearm` y <!-- epic-auto-launch --> sin guard; @claude ping-creator.**\n');
  const t3 = C.textoReemision({ origen: 'manual', ronda: 3, caso: 'ronda3', hallazgos: hm });
  check(hm.length === 1 && C.esArm(t3) && C.origenArm(t3) === 'manual' && !['epic-auto-launch', 'watchdog-rearm', 'arm-de-cola', 'ping-creator', 'epic-partial-relaunch'].some((m) => t3.includes(m)) && !t3.includes('<!-- epic') && /arm-reemitido: manual/.test(t3) && (t3.match(/@claude/g) || []).length === 1,
    'textoReemision ronda 3: hallazgo que cita watchdog-rearm/epic-auto-launch/ping-creator no casa includes con origen manual');
  const db = { 2: '<!-- launch-next: #3 -->', 3: '<!-- epic-audit: ADR-1, #1-#3 -->' };
  const r = await C.cadenaDesdeBody('<!-- launch-next: #2 -->', async (n) => { if (!(n in db)) throw new Error('404'); return db[n]; });
  check(r.completa && r.eslabones.join() === '2,3', 'cadenaDesdeBody: épica → #2 → #3 (epic-audit)');
}

// ── Gate check_critica (step real) ────────────────────────────────────────────
{
  let w = mundo({ issues: { 10: { labels: [], body: 'Issue' } } });
  let o = await correrGate(w, 10, '@claude adelante');
  check(o.blocked === 'true' && w.añadidas.includes('10:critica:pendiente') && /<!-- arm-retenido: manual -->/.test(w.creados[0]?.body || '') && /<!-- critica-gate -->/.test(w.creados[0]?.body || ''),
    'gate: ping sin crítica ⇒ retenido, critica:pendiente y arm-retenido: manual');

  w = mundo({ issues: { 11: { labels: ['correctivo', 'epica'], body: '<!-- correctivo-auditor: #9 -->\nauditoría #9' } } });
  o = await correrGate(w, 11, '@claude');
  check(o.blocked === 'false' && w.creados.length === 0, 'gate: correctivo con correctivo-auditor ⇒ exento');

  w = mundo({ issues: { 12: { labels: ['correctivo'], body: 'Correctivo del Architect' } } });
  o = await correrGate(w, 12, '@claude');
  check(o.blocked === 'true', 'gate: correctivo sin marcador ⇒ retenido');

  w = mundo({ issues: { 13: { labels: ['epica'], body: 'eslabón' } } });
  o = await correrGate(w, 13, '@claude\n<!-- epic-partial-relaunch -->');
  check(o.blocked === 'false', 'gate: epic-partial-relaunch ⇒ exento');

  w = mundo({ issues: { 14: { labels: ['critica:hallazgos'], body: 'x' } } });
  o = await correrGate(w, 14, '@claude\n\nRe-arm.\n\n<!-- watchdog-rearm -->');
  check(o.blocked === 'true' && w.añadidas.length === 0 && w.quitadas.length === 0 && /<!-- arm-retenido: watchdog-rearm -->/.test(w.creados[0]?.body || '') && w.issues[14].labels.join() === 'critica:hallazgos',
    'gate: watchdog-rearm con critica:hallazgos ⇒ retenido, labels intactas, sin ronda nueva');

  w = mundo({ issues: { 15: { labels: ['critica:hallazgos'], body: 'x' } } });
  o = await correrGate(w, 15, '@claude corregido');
  check(o.blocked === 'true' && w.quitadas.includes('15:critica:hallazgos') && w.añadidas.includes('15:critica:pendiente'), 'gate: ping del Architect con critica:hallazgos ⇒ ronda nueva');

  w = mundo({ issues: { 16: { labels: [], body: 'x' } } });
  o = await correrGate(w, 16, '@claude\n<!-- watchdog-rearm -->');
  check(o.blocked === 'false', 'gate: watchdog-rearm sin crítica en curso ⇒ exento (como hoy)');

  w = mundo({ issues: { 17: { labels: ['mensual:aprobada'], body: 'x' } } });
  o = await correrGate(w, 17, '@claude');
  check(o.blocked === 'true' && w.creados.length === 0, 'gate: mensual:aprobada sin cola-mensual-arm ⇒ ignorado (AP-121)');
}

// ── Puerta de ley en el step (AP-150, central#471): casos (k)–(m) ───────────
{
  const LEYC = { 'adr-lint.config.json': JSON.stringify({ ley: { dir: 'ley', desde: 374 } }), 'ley/temas': [{ type: 'file', name: 'motor.md' }],
    'ley/temas/motor.md': '# Motor\n\n- regla (ADR-300)\n\n## Dudas abiertas\n\n- ADR-380\n' };
  // (k) retención ⇒ blocked, ley-pendiente, un comentario y ni stalled ni estado:*.
  let w = mundo({ issues: { 60: { labels: ['cambia-calculo', 'critica:lgtm'], body: 'Implementa ADR-380' } }, contenidos: LEYC });
  let o = await correrGate(w, 60, '@claude\n<!-- arm-de-cola -->');
  check(o.blocked === 'true' && w.issues[60].labels.includes('ley-pendiente') && w.creados.length === 1
    && /^<!-- ley-gate: ADR-380 -->$/m.test(w.creados[0].body) && /^<!-- arm-retenido: arm-de-cola -->$/m.test(w.creados[0].body)
    && !w.añadidas.some((l) => /:(stalled|estado:)/.test(l)) && !w.añadidas.includes('60:critica:pendiente'),
    'gate (k): cambia-calculo + ADR no recogido ⇒ blocked, ley-pendiente, un comentario con ley-gate + arm-retenido, sin stalled ni estado:*');
  // (k) con critica-na (ronda 3 / fail-open) la puerta corre igual: cualquier pase.
  w = mundo({ issues: { 61: { labels: ['cambia-calculo', 'critica-na'], body: 'ADR-380' } }, contenidos: LEYC });
  o = await correrGate(w, 61, '@claude');
  check(o.blocked === 'true' && w.issues[61].labels.includes('ley-pendiente'), 'gate (k): con critica-na la puerta también retiene (detrás de cualquier pase)');
  // (k) ley recogida y ley-pendiente puesta ⇒ arma y quita la label.
  w = mundo({ issues: { 62: { labels: ['cambia-calculo', 'critica:lgtm', 'ley-pendiente'], body: 'ADR-380' } },
    contenidos: { ...LEYC, 'ley/derogaciones.md': '- ADR-380 deroga la regla 3' } });
  o = await correrGate(w, 62, '@claude');
  check(o.blocked === 'false' && !w.issues[62].labels.includes('ley-pendiente') && w.creados.length === 0, 'gate (k): la ley recoge el ADR ⇒ arma y quita ley-pendiente');
  // (k) PR abierto claude/issue-<N>-* ⇒ arma (no corta trabajo empezado).
  w = mundo({ issues: { 63: { labels: ['cambia-calculo', 'critica:lgtm'], body: 'ADR-380' } }, contenidos: LEYC, prs: [{ head: { ref: 'claude/issue-63-20261201-1000' } }] });
  o = await correrGate(w, 63, '@claude');
  check(o.blocked === 'false' && w.creados.length === 0, 'gate (k): PR abierto claude/issue-N-* ⇒ arma');
  // (l) la puerta corre DESPUÉS de la crítica: sin critica:lgtm manda la crítica.
  w = mundo({ issues: { 64: { labels: ['cambia-calculo'], body: 'ADR-380' } }, contenidos: LEYC });
  o = await correrGate(w, 64, '@claude');
  check(o.blocked === 'true' && w.añadidas.includes('64:critica:pendiente') && !w.issues[64].labels.includes('ley-pendiente')
    && w.creados.length === 1 && /<!-- critica-gate -->/.test(w.creados[0].body) && !/ley-gate/.test(w.creados[0].body),
    'gate (l): sin critica:lgtm manda la crítica (critica:pendiente, sin ley-pendiente)');
  // (m) fallo de lectura ⇒ arma (fail-open) con warning.
  w = mundo({ issues: { 65: { labels: ['cambia-calculo', 'critica:lgtm'], body: 'ADR-380' } }, contenidos: LEYC });
  w.fallaContenido = true;
  o = await correrGate(w, 65, '@claude');
  check(o.blocked === 'false' && !w.issues[65].labels.includes('ley-pendiente') && w.warnings.some((m) => /puerta de ley: lectura fallida/.test(m)),
    'gate (m): fallo de lectura de la ley ⇒ arma con warning (fail-open)');
  // (m′) fallo parcial de la retención: addLabels sí, createComment no ⇒ arma y
  // la label que puso esta ejecución sale (sin ley-pendiente en un issue armado).
  w = mundo({ issues: { 67: { labels: ['cambia-calculo', 'critica:lgtm'], body: 'ADR-380' } }, contenidos: LEYC });
  w.github.rest.issues.createComment = async () => { throw Object.assign(new Error('502'), { status: 502 }); };
  o = await correrGate(w, 67, '@claude');
  check(o.blocked === 'false' && w.añadidas.includes('67:ley-pendiente') && !w.issues[67].labels.includes('ley-pendiente')
    && w.warnings.some((m) => /puerta de ley: no pude retener/.test(m)),
    'gate (m′): createComment falla tras poner ley-pendiente ⇒ arma y quita la label (fail-open limpio)');
  // Sin clave ley ⇒ arma sin leer la ley.
  w = mundo({ issues: { 66: { labels: ['cambia-calculo', 'critica:lgtm'], body: 'ADR-380' } }, contenidos: { 'adr-lint.config.json': '{"layout":"dir"}' } });
  o = await correrGate(w, 66, '@claude');
  check(o.blocked === 'false' && w.creados.length === 0, 'gate: config sin clave ley ⇒ arma');
}

// ── Post-step de critic.yml (step real) ───────────────────────────────────────
{
  // bloqueante r1 con critica-cubre ⇒ solo la épica cambia de label.
  let w = mundo({ issues: { 20: { labels: ['epica', 'critica:pendiente'], body: '' }, 21: { labels: [] }, 22: { labels: [] } },
    comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'bloqueante', { cubre: [21, 22] })] });
  await correrPost(w, 20, 1);
  check(w.issues[20].labels.includes('critica:hallazgos') && !w.issues[20].labels.includes('critica:pendiente') && w.issues[21].labels.length === 0 && arms(w).length === 0,
    'post: bloqueante r1 con critica-cubre ⇒ solo la épica pasa a critica:hallazgos, sin arm');

  // bloqueante r3 con critica-cubre ⇒ critica-na en épica y cubiertos, arm con hallazgos.
  w = mundo({ issues: { 20: { labels: ['epica', 'critica:pendiente'], body: '' }, 21: { labels: [] }, 22: { labels: [] } },
    comentarios: [com('@claude'), gateCom('manual'), veredicto(3, 'bloqueante', { cubre: [21, 22], extra: '\n### Hallazgos bloqueantes\n\n**[G] (nuevo) Falta X.**\n' })] });
  await correrPost(w, 20, 3);
  check([20, 21, 22].every((n) => w.issues[n].labels.includes('critica-na')) && !w.issues[20].labels.includes('critica:pendiente'),
    'post: bloqueante r3 con critica-cubre ⇒ critica-na en épica y cubiertos');
  check(arms(w).length === 1 && /\[G\] \(nuevo\) Falta X/.test(arms(w)[0].body) && /critica-leida/.test(arms(w)[0].body), 'post: arm de ronda 3 lista los hallazgos sin resolver y pide critica-leida');

  // lgtm con critica-cubre + arm retenido ⇒ critica:lgtm en todos y un arm con el origen.
  w = mundo({ issues: { 20: { labels: ['epica', 'critica:pendiente'], body: '' }, 21: { labels: [] } },
    comentarios: [com('@claude\n<!-- arm-de-cola -->'), gateCom('arm-de-cola'), veredicto(2, 'lgtm', { cubre: [21] })] });
  await correrPost(w, 20, 2);
  check(w.issues[20].labels.includes('critica:lgtm') && w.issues[21].labels.includes('critica:lgtm'), 'post: lgtm con critica-cubre ⇒ critica:lgtm en la épica y en el eslabón');
  check(arms(w).length === 1 && /^<!-- arm-de-cola -->$/m.test(arms(w)[0].body) && /^<!-- arm-reemitido: arm-de-cola -->$/m.test(arms(w)[0].body), 'post: arm retenido + lgtm (también en épica) ⇒ un arm con el marcador de origen');

  // lgtm sin critica-cubre ⇒ solo el issue.
  w = mundo({ issues: { 30: { labels: ['critica:pendiente'], body: '' }, 31: { labels: [] } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm')] });
  await correrPost(w, 30, 1);
  check(w.issues[30].labels.includes('critica:lgtm') && w.issues[31].labels.length === 0 && arms(w).length === 1, 'post: lgtm sin critica-cubre ⇒ solo el issue, un arm');

  // watchdog-rearm retenido ⇒ re-emisión que el contador del Watchdog no cuenta.
  w = mundo({ issues: { 32: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude\n<!-- watchdog-rearm -->'), gateCom('watchdog-rearm'), veredicto(2, 'lgtm')] });
  await correrPost(w, 32, 2);
  check(arms(w).length === 1 && /^<!-- watchdog-rearm -->$/m.test(arms(w)[0].body) && !C.cuentaComoRearm(arms(w)[0].body), 'post: watchdog-rearm re-emitido conserva el marcador y no gasta cap');

  // sin arm-retenido (crítica pedida por label) ⇒ sin arm.
  w = mundo({ issues: { 33: { labels: ['critica:pendiente'], body: '' } }, comentarios: [veredicto(1, 'lgtm')] });
  await correrPost(w, 33, 1);
  check(w.issues[33].labels.includes('critica:lgtm') && arms(w).length === 0, 'post: lgtm sin arm-retenido ⇒ critica:lgtm, sin arm');

  // arm posterior en línea propia ⇒ no re-emite.
  w = mundo({ issues: { 34: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), com('@claude\nArm tras crítica LGTM (sesión de transición)'), veredicto(1, 'lgtm')] });
  await correrPost(w, 34, 1);
  check(arms(w).length === 0, 'post: arm posterior en línea propia ⇒ no re-emite');

  // cita entre backticks posterior ⇒ sí re-emite.
  w = mundo({ issues: { 35: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), com('nota: el `@claude` de arriba'), veredicto(1, 'lgtm')] });
  await correrPost(w, 35, 1);
  check(arms(w).length === 1, 'post: cita entre backticks posterior ⇒ sí re-emite');

  // hold ⇒ critica:lgtm sin arm.
  w = mundo({ issues: { 36: { labels: ['critica:pendiente', 'pausa-cola'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm')] });
  await correrPost(w, 36, 1);
  check(w.issues[36].labels.includes('critica:lgtm') && arms(w).length === 0 && w.creados.some((c) => /sin arm/.test(c.body)), 'post: hold ⇒ critica:lgtm, comentario «sin arm», sin arm');

  // gate de antes de AP-128 (sin línea arm-retenido) ⇒ retención manual.
  w = mundo({ issues: { 37: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), com('gate viejo\n\n<!-- critica-gate -->'), veredicto(1, 'lgtm')] });
  await correrPost(w, 37, 1);
  check(arms(w).length === 1, 'post: critica-gate sin arm-retenido (anterior a AP-128) ⇒ re-emite como manual');

  // marcador de autor no TRUSTED ⇒ no cuenta como veredicto (fail-open).
  w = mundo({ issues: { 38: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('<!-- critica: ronda=1 veredicto=lgtm -->', { assoc: 'NONE', login: 'x' })] });
  await correrPost(w, 38, 1);
  check(!w.issues[38].labels.includes('critica:lgtm') && w.issues[38].labels.includes('critica-na'), 'post: veredicto de autor no TRUSTED ⇒ ignorado (fail-open)');

  // mensual:aprobada ⇒ labels sí, arm nunca (AP-121).
  w = mundo({ issues: { 39: { labels: ['critica:pendiente', 'mensual:aprobada'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm')] });
  await correrPost(w, 39, 1);
  check(w.issues[39].labels.includes('critica:lgtm') && arms(w).length === 0, 'post: ruling mensual:aprobada ⇒ critica:lgtm, sin arm (AP-121)');

  // sin marcador en épica ⇒ critica-na en la cadena parseada.
  w = mundo({ issues: { 40: { labels: ['epica', 'critica:pendiente'], body: '<!-- launch-next: #41 -->' }, 41: { labels: [], body: '<!-- launch-next: #42 -->' }, 42: { labels: [], body: '<!-- epic-audit: ADR-9, #40-#42 -->' } },
    comentarios: [com('@claude'), gateCom('manual')] });
  await correrPost(w, 40, 1);
  check([40, 41, 42].every((n) => w.issues[n].labels.includes('critica-na')) && arms(w).length === 1 && w.creados.some((c) => /critica-no-realizada: ronda=1/.test(c.body)),
    'post: sin marcador en épica ⇒ critica-na en la cadena parseada + arm (fail-open)');

  // sin marcador y cadena ilegible ⇒ solo la épica.
  w = mundo({ issues: { 50: { labels: ['epica', 'critica:pendiente'], body: '<!-- launch-next: #51 -->' }, 51: { labels: [], body: '' } }, comentarios: [] });
  w.fallaGet.add(51);
  await correrPost(w, 50, 1);
  check(w.issues[50].labels.includes('critica-na') && !w.issues[51].labels.includes('critica-na'), 'post: sin marcador y cadena ilegible ⇒ critica-na solo en la épica');
}

// ── AP-170 (central#514): escalados [E] con dueño antes del arm ──────────────
{
  const A = 'ADR-384·R·31.1↔R·31.5';
  // Funciones.
  check(C.pendientesSinAcuse([veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n` })]).length === 1, 'pendientesSinAcuse: escalado declarado sin acuse ⇒ 1');
  check(C.pendientesSinAcuse([veredicto(1, 'lgtm', { extra: `\n\`${ESC(A)}\`\n` })]).length === 0, 'pendientesSinAcuse: marcador citado entre backticks ⇒ no cuenta');
  check(C.pendientesSinAcuse([veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n` }), com(`<!-- critica-pendiente-resuelto: escalado ${A} -->`, { assoc: 'NONE', login: 'x' })]).length === 1, 'pendientesSinAcuse: acuse de autor no TRUSTED ⇒ no cuenta');
  // (e) pendiente en la ronda 1 que la ronda 2 ya no lista ⇒ no cuenta.
  check(C.pendientesSinAcuse([veredicto(1, 'bloqueante', { extra: `\n${ESC(A)}\n` }), veredicto(2, 'lgtm')]).length === 0, '(e) escalado de la ronda 1 que la ronda 2 no repite ⇒ no cuenta');
  // (f) acuse de otro texto ⇒ no cuenta; con espacios distintos ⇒ cuenta.
  check(C.pendientesSinAcuse([veredicto(1, 'lgtm', { extra: `\n${ESC('A1')}\n` }), acuse('A2')]).length === 1, '(f) acuse de otro texto (A2 por A1) ⇒ no cuenta');
  check(C.pendientesSinAcuse([veredicto(1, 'lgtm', { extra: `\n${ESC('ADR-384·R·31.1')}\n` }), acuse('ADR-384 ·R· 31.1')]).length === 0, '(f) acuse con espacios distintos ⇒ cuenta');

  // (a) LGTM con un escalado sin acuse ⇒ critica:lgtm, stalled, marcador, sin arm.
  let w = mundo({ issues: { 70: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude\n<!-- arm-de-cola -->'), gateCom('arm-de-cola'), veredicto(1, 'lgtm', { extra: `\n### Escalado al propietario\n\n[E] R·31.1 contradice R·31.5.\n${ESC(A)}\n` })] });
  await correrPost(w, 70, 1);
  let sd = w.creados.find((c) => /^<!-- critica-pendientes-sin-dueno -->$/m.test(c.body));
  check(w.issues[70].labels.includes('critica:lgtm') && w.issues[70].labels.includes('stalled') && sd && arms(w).length === 0
    && new RegExp(`^<!-- critica-pendiente: escalado ${A} -->$`, 'm').test(sd.body) && /^<!-- critica-sin-dueno-arm: origen=arm-de-cola ronda=1 caso=lgtm -->$/m.test(sd.body),
    '(a) LGTM con escalado sin acuse ⇒ critica:lgtm, stalled, critica-pendientes-sin-dueno (origen guardado), sin arm');
  // (b) el mismo con acuse posterior ⇒ arma.
  w = mundo({ issues: { 71: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n` }), acuse(A)] });
  await correrPost(w, 71, 1);
  check(arms(w).length === 1 && !w.issues[71].labels.includes('stalled'), '(b) escalado con acuse posterior ⇒ arma, sin stalled');
  // (c) ronda 3 bloqueante con un escalado sin acuse ⇒ critica-na, stalled, sin arm, hallazgos guardados.
  w = mundo({ issues: { 72: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'),
    veredicto(3, 'bloqueante', { extra: `\n### Bloqueantes\n\n**[G] (nuevo) Falta X.**\n\n### Escalado al propietario\n\n[E] choque.\n${ESC(A)}\n` })] });
  await correrPost(w, 72, 3);
  sd = w.creados.find((c) => /^<!-- critica-pendientes-sin-dueno -->$/m.test(c.body));
  check(w.issues[72].labels.includes('critica-na') && w.issues[72].labels.includes('stalled') && arms(w).length === 0 && sd
    && /\[G\] \(nuevo\) Falta X/.test(sd.body) && /caso=ronda3/.test(sd.body), '(c) ronda 3 bloqueante con escalado sin acuse ⇒ critica-na, stalled, sin arm, el comentario guarda los hallazgos');
  // (d) ronda 3 bloqueante sin pendientes ⇒ critica-na y arm.
  w = mundo({ issues: { 73: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(3, 'bloqueante', { extra: '\n### Bloqueantes\n\n**[G] (nuevo) Falta X.**\n' })] });
  await correrPost(w, 73, 3);
  check(w.issues[73].labels.includes('critica-na') && !w.issues[73].labels.includes('stalled') && arms(w).length === 1, '(d) ronda 3 bloqueante sin pendientes ⇒ critica-na y arm, como hoy');
  // (e) en el post-step: r1 con escalado, r2 LGTM sin él ⇒ arma.
  w = mundo({ issues: { 74: { labels: ['critica:pendiente'], body: '' } }, comentarios: [veredicto(1, 'bloqueante', { extra: `\n${ESC(A)}\n` }), com('@claude'), gateCom('manual'), veredicto(2, 'lgtm')] });
  await correrPost(w, 74, 2);
  check(arms(w).length === 1 && !w.issues[74].labels.includes('stalled'), '(e) post: el escalado de la r1 que la r2 no lista no retiene');
  // (g) crítica muerta en ronda 2 con escalado en la r1 ⇒ el post-step arma y ese arm pasa el gate.
  w = mundo({ issues: { 75: { labels: ['critica:pendiente'], body: '' } }, comentarios: [veredicto(1, 'bloqueante', { extra: `\n${ESC(A)}\n` }), com('@claude'), gateCom('manual')] });
  await correrPost(w, 75, 2);
  const armG = arms(w)[0];
  let o = armG ? await correrGate(w, 75, armG.body) : {};
  check(w.issues[75].labels.includes('critica-na') && arms(w).length === 1 && !w.issues[75].labels.includes('stalled') && o.blocked === 'false',
    '(g) crítica muerta en r2 con escalado en r1 ⇒ fail-open arma y el arm pasa exencionGate (sin critica-pendientes-sin-dueno)');
  // (g′) critica-na a mano con escalado en la última crítica y sin sin-dueno ⇒ el arm pasa.
  w = mundo({ issues: { 76: { labels: ['critica-na'], body: '' } }, comentarios: [veredicto(2, 'bloqueante', { extra: `\n${ESC(A)}\n` })] });
  o = await correrGate(w, 76, '@claude');
  check(o.blocked === 'false' && w.creados.length === 0, '(g′) critica-na manual con escalado y sin critica-pendientes-sin-dueno ⇒ el arm pasa');
  // (h) gate: critica:lgtm + sin-dueno con pendiente sin acuse + watchdog-rearm ⇒ retenido; con acuse ⇒ pasa.
  const base = () => [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n` }), sinDueno([A])];
  w = mundo({ issues: { 77: { labels: ['critica:lgtm', 'stalled'], body: '' } }, comentarios: base() });
  o = await correrGate(w, 77, '@claude\n<!-- watchdog-rearm -->');
  check(o.blocked === 'true' && w.creados.length === 1 && /^<!-- arm-retenido: watchdog-rearm -->$/m.test(w.creados[0].body) && /^<!-- critica-gate -->$/m.test(w.creados[0].body)
    && !w.añadidas.includes('77:critica:pendiente') && !C.esArm(w.creados[0].body), '(h) gate: critica:lgtm + escalado sin dueño + watchdog-rearm ⇒ retenido sin abrir ronda');
  w = mundo({ issues: { 78: { labels: ['critica:lgtm'], body: '' } }, comentarios: base() });
  o = await correrGate(w, 78, '@claude adelante');
  check(o.blocked === 'true' && /arm-retenido: manual/.test(w.creados[0]?.body || '') && !w.añadidas.includes('78:critica:pendiente'), '(h) gate: ping manual con escalado sin dueño ⇒ retenido sin abrir ronda');
  w = mundo({ issues: { 79: { labels: ['critica:lgtm'], body: '' } }, comentarios: [...base(), acuse(A)] });
  o = await correrGate(w, 79, '@claude\n<!-- watchdog-rearm -->');
  check(o.blocked === 'false' && w.creados.length === 0, '(h) gate: con acuse ⇒ pasa');
  w = mundo({ issues: { 80: { labels: ['critica:lgtm', 'epica'], body: '' } }, comentarios: base() });
  o = await correrGate(w, 80, '@claude\n<!-- epic-partial-relaunch -->');
  check(o.blocked === 'false', '(h) gate: epic-partial-relaunch sigue exento con escalado sin dueño');
  w = mundo({ issues: { 81: { labels: ['critica:lgtm'], body: '' } }, comentarios: [...base(), veredicto(2, 'lgtm')] });
  o = await correrGate(w, 81, '@claude');
  check(o.blocked === 'false', '(h) gate: un sin-dueno anterior a la última crítica ya no cuenta');

  // (i) re-emisión (step real del Watchdog).
  const conN = (n, cs) => cs.map((c) => ({ ...c, n }));
  // todos acusados ⇒ quita stalled y publica arm-reemitido con los hallazgos.
  w = mundo({ issues: { 82: { labels: ['critica-na', 'stalled'], body: '' } },
    comentarios: conN(82, [com('@claude\n<!-- arm-de-cola -->'), gateCom('arm-de-cola'), veredicto(3, 'bloqueante', { extra: `\n${ESC(A)}\n` }), sinDueno([A], { origen: 'arm-de-cola', ronda: 3, caso: 'ronda3', hallazgos: ['**[G] (nuevo) Falta X.**'] }), acuse(A)]) });
  await correrReem(w, 82);
  let ar = arms(w);
  check(!w.issues[82].labels.includes('stalled') && ar.length === 1 && /^<!-- arm-reemitido: arm-de-cola -->$/m.test(ar[0].body) && /^<!-- arm-de-cola -->$/m.test(ar[0].body)
    && /\[G\] \(nuevo\) Falta X/.test(ar[0].body) && /critica-leida/.test(ar[0].body) && !C.cuentaComoRearm(ar[0].body),
    '(i) re-emisión: todos acusados ⇒ quita stalled y publica arm-reemitido con el origen y los hallazgos');
  // ese arm pasa el gate.
  o = await correrGate(w, 82, ar[0].body);
  check(o.blocked === 'false', '(i) el arm re-emitido pasa exencionGate');
  // con uno sin acusar ⇒ nada.
  w = mundo({ issues: { 83: { labels: ['critica:lgtm', 'stalled'], body: '' } }, comentarios: conN(83, [veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n${ESC('B')}\n` }), sinDueno([A, 'B']), acuse(A)]) });
  await correrReem(w, 83);
  check(w.issues[83].labels.includes('stalled') && arms(w).length === 0, '(i) re-emisión: uno sin acusar ⇒ nada');
  // arm posterior retenido por el gate ⇒ re-emite (enmienda del Architect).
  w = mundo({ issues: { 84: { labels: ['critica:lgtm', 'stalled'], body: '' } }, comentarios: conN(84, [...base(), com('@claude\n<!-- watchdog-rearm -->'), gateCom('watchdog-rearm'), acuse(A)]) });
  await correrReem(w, 84);
  ar = arms(w);
  check(!w.issues[84].labels.includes('stalled') && ar.length === 1 && /arm-reemitido: manual/.test(ar[0].body), '(i) re-emisión: arm posterior retenido por el gate ⇒ re-emite con el origen guardado');
  // arm-reemitido posterior ⇒ nada.
  w = mundo({ issues: { 85: { labels: ['critica:lgtm'], body: '' } }, comentarios: conN(85, [...base(), acuse(A), com(C.textoReemision({ origen: 'manual', ronda: 1, caso: 'lgtm', tras: 'acuse' }))]) });
  await correrReem(w, 85);
  check(arms(w).length === 0, '(i) re-emisión: un arm-reemitido posterior ⇒ nada');
  // ping manual posterior que pasó el gate ⇒ nada.
  w = mundo({ issues: { 86: { labels: ['critica:lgtm', 'stalled'], body: '' } }, comentarios: conN(86, [...base(), acuse(A), com('@claude adelante, acusado en chat')]) });
  await correrReem(w, 86);
  check(arms(w).length === 0, '(i) re-emisión: ping manual posterior que pasó el gate ⇒ nada');
  // hold ⇒ nada.
  w = mundo({ issues: { 87: { labels: ['critica:lgtm', 'stalled', 'pause-agents'], body: '' } }, comentarios: conN(87, [...base(), acuse(A)]) });
  await correrReem(w, 87);
  check(arms(w).length === 0 && w.issues[87].labels.includes('stalled'), '(i) re-emisión: hold ⇒ nada');
  // sin arm retenido (crítica pedida por label) ⇒ solo quita stalled.
  w = mundo({ issues: { 88: { labels: ['critica:lgtm', 'stalled'], body: '' } }, comentarios: conN(88, [veredicto(1, 'lgtm', { extra: `\n${ESC(A)}\n` }), sinDueno([A], { origen: 'ninguno' }), acuse(A)]) });
  await correrReem(w, 88);
  check(arms(w).length === 0 && !w.issues[88].labels.includes('stalled'), '(i) re-emisión: sin arm retenido ⇒ solo quita stalled');
  // acuse fuera de la primera página de la ventana ⇒ re-emite igual (paginado).
  w = mundo({ issues: { 89: { labels: ['critica:lgtm', 'stalled'], body: '' } },
    comentarios: [...conN(999, Array.from({ length: 100 }, (_, k) => com(`ruido ${k}`))), ...conN(89, [...base(), com('@claude\n<!-- watchdog-rearm -->'), gateCom('watchdog-rearm'), acuse(A)])] });
  await correrReem(w, 89);
  ar = arms(w);
  check(!w.issues[89].labels.includes('stalled') && ar.length === 1, '(i) re-emisión: el acuse fuera de la primera página de la ventana se ve igual (paginado)');
  // costura: el step del Watchdog carga el módulo y usa las dos funciones.
  check(/scripts\/critica\.cjs/.test(reemSrc) && /C\.reemisionTrasAcuse\(/.test(reemSrc) && /C\.textoReemision\(/.test(reemSrc), 'costura: el step de re-emisión carga critica.cjs y usa reemisionTrasAcuse y textoReemision');
  check(/C\.pendientesSinAcuse\(/.test(postSrc) && /C\.textoSinDueno\(/.test(postSrc), 'costura: el post-step de critic.yml usa pendientesSinAcuse y textoSinDueno');
}

// AP-173 (central#525): talla pre XL ⇒ label `talla:xl` (post-step real).
{
  const T = (n, t) => `#${n} · ${t} <!-- talla-pre: ${t} --> · 2·2·2·2·2 = 10 — razón con \`código\``;
  // (a) LGTM con talla pre XL ⇒ el plan incluye talla:xl y el post-step la pone.
  const va = { veredicto: 'lgtm', cubre: [], comentario: com(`**Crítica · ronda 1/3 · LGTM**\n\n## Talla pre\n\n${T(60, 'XL')}\n`) };
  check(C.planTalla(va, 60).poner.join() === '60', '(AP-173 a) planTalla: LGTM con talla-pre XL ⇒ poner talla:xl');
  let w = mundo({ issues: { 60: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm', { extra: `\n## Talla pre\n\n${T(60, 'XL')}\n` })] });
  await correrPost(w, 60, 1);
  check(w.issues[60].labels.includes('talla:xl') && w.issues[60].labels.includes('critica:lgtm') && arms(w).length === 1, '(AP-173 a) post: LGTM con talla-pre XL ⇒ talla:xl puesta y arm');
  // (b) talla pre L ⇒ no.
  w = mundo({ issues: { 61: { labels: ['critica:pendiente'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm', { extra: `\n${T(61, 'L')}\n` })] });
  await correrPost(w, 61, 1);
  check(!w.issues[61].labels.includes('talla:xl') && arms(w).length === 1, '(AP-173 b) post: talla-pre L ⇒ sin talla:xl');
  // (c) épica L con un eslabón cubierto XL ⇒ la label va solo al eslabón.
  w = mundo({ issues: { 62: { labels: ['epica', 'critica:pendiente'], body: '' }, 63: { labels: [] }, 64: { labels: [] } },
    comentarios: [com('@claude'), gateCom('manual'), veredicto(2, 'lgtm', { cubre: [62, 63, 64], extra: `\n${T(62, 'L')}\n${T(63, 'XL')}\n${T(64, 'M')}\n` })] });
  await correrPost(w, 62, 2);
  check(!w.issues[62].labels.includes('talla:xl') && w.issues[63].labels.includes('talla:xl') && !w.issues[64].labels.includes('talla:xl'), '(AP-173 c) post: épica L con eslabón cubierto XL ⇒ talla:xl solo en el eslabón');
  // (d) ronda posterior que baja a L ⇒ la quita.
  w = mundo({ issues: { 65: { labels: ['critica:lgtm', 'talla:xl'], body: '' } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'lgtm', { extra: `\n${T(65, 'XL')}\n` }), com('@claude\n<!-- watchdog-rearm -->'), gateCom('watchdog-rearm'), veredicto(2, 'lgtm', { extra: `\n${T(65, 'L')}\n` })] });
  await correrPost(w, 65, 2);
  check(!w.issues[65].labels.includes('talla:xl'), '(AP-173 d) post: ronda posterior que baja a L ⇒ quita talla:xl');
  // Bordes: BLOQUEANTE sin talla no toca la label; línea de un issue no cubierto no se etiqueta; cita entre backticks no cuenta.
  w = mundo({ issues: { 66: { labels: ['critica:pendiente', 'talla:xl'], body: '' }, 67: { labels: [] } }, comentarios: [com('@claude'), gateCom('manual'), veredicto(1, 'bloqueante', { extra: `\n${T(67, 'XL')}\n` })] });
  await correrPost(w, 66, 1);
  check(w.issues[66].labels.includes('talla:xl') && !w.issues[67].labels.includes('talla:xl'), '(AP-173) post: ronda sin talla del issue no la toca; un issue no cubierto no se etiqueta');
  check(C.tallasPre('ejemplo: `#9 · XL <!-- talla-pre: XL -->`').size === 0, '(AP-173) tallasPre: línea citada entre backticks no cuenta');
  check(/C\.planTalla\(v, num\)/.test(postSrc) && postSrc.indexOf('C.planTalla(') < postSrc.indexOf('if (!plan.arm) return;'), '(AP-173) costura: el post-step aplica planTalla antes del arm');
}

// AP-172 (central#506): la ronda 3 corre en modo verificación. El step real
// «Ronda y gate» expone `modo`; la plantilla del prompt de «Run critic» lo pasa.
{
  const steps = stepsDe('.github/workflows/critic.yml');
  const rondaSrc = need(steps.find((s) => s.id === 'ronda'), 'critic/ronda').with.script;
  const rondaStep = cargarStep(rondaSrc, 'critic-ronda');
  const correrRonda = async (cs) => {
    const w = mundo({ issues: { 90: { labels: ['critica:pendiente'], body: '' } }, comentarios: cs });
    const out = {};
    await rondaStep({ github: w.github, context: { repo: O, payload: { issue: { number: 90, labels: [{ name: 'critica:pendiente' }] } } }, core: coreDe(out) });
    return out;
  };
  let o = await correrRonda([veredicto(1, 'bloqueante'), veredicto(2, 'bloqueante')]);
  check(o.run === 'true' && o.ronda === '3' && o.modo === 'verificacion', '(AP-172 a) ronda anterior 2 ⇒ ronda 3 con modo=verificacion');
  o = await correrRonda([]);
  check(o.run === 'true' && o.ronda === '1' && o.modo === 'completa', '(AP-172 b) ronda anterior 0 ⇒ modo=completa');
  o = await correrRonda([veredicto(1, 'bloqueante')]);
  check(o.run === 'true' && o.ronda === '2' && o.modo === 'completa', '(AP-172 b) ronda anterior 1 ⇒ modo=completa');
  o = await correrRonda([veredicto(1, 'bloqueante'), veredicto(2, 'bloqueante'), veredicto(3, 'bloqueante')]);
  check(o.run === 'false' && o.modo === undefined, '(AP-172) ronda 3 ya publicada ⇒ sin sesión ni modo');
  const prompt = need(steps.find((s) => s.id === 'critic'), 'critic/Run critic').with.prompt;
  check(/^\s*modo: \$\{\{ steps\.ronda\.outputs\.modo \}\}$/m.test(prompt), '(AP-172 c) costura: el prompt de «Run critic» pasa `steps.ronda.outputs.modo`');
  check(/Con `modo: completa`: aplica la checklist A–I/.test(prompt) && /Con `modo: verificacion`/.test(prompt), '(AP-172 c) costura: el punto 2 del prompt condiciona la checklist al modo');
  check(/con la tabla entera, salvo con\s+`modo: verificacion`: solo A\)/.test(prompt), '(AP-172 c) costura: el punto 6 del prompt limita los eslabones de épica a A en modo verificación');
}

if (fallos) { console.error(`CHECK-CRITICA ROJO: ${fallos} caso(s).`); process.exit(1); }
console.log('check-critica verde.');
