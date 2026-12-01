#!/usr/bin/env node
// check-ley-redactor — banco del redactor de ley y del resumen de nivel 2
// (AP-153, central#473, ruling mensual 2026-12-01 posición 32, «470b»).
//
// Parte 1 — el módulo REAL `vendored/scripts/ley-redactor.cjs`, casos del § 6 del
//   ruling: terminal→labels por nivel con la subida 1→2 (a)–(c); `bloqueado` sin
//   `stalled` (d); arm (código, dedupe, convivencia, arm inicial único,
//   corrección por `(modo, sha)`) (e)–(i); enrutado por label (j)–(l); modo
//   deducido (m); resumen sobre un diff de ejemplo (n); normalización de viñeta
//   igual a la de L4 (o).
// Parte 2 — steps EMBEBIDOS reales de `claude-code.yml`: `ley_ruta` (un re-arm de
//   `cuerpoRearm` sin marcador sobre un PR `ley:n2` ⇒ redactor; sin `ley:*` ⇒
//   Creator sin llamar a la API) (p); costuras de `Run Claude Code` (mismo
//   nombre e id que `check_flight` y `entrega_enmiendas` reconocen; prompt
//   conmutado), del job `if` y de los post-steps del loop (q); el post-step del
//   terminal (r).
// Parte 3 — step EMBEBIDO real «Evaluar y mergear» de `epic-merge.yml`: arm
//   inicial, sin re-arm tras el 1→2, convivencia, corrección y resumen N2 tras
//   el merge (s)–(v).
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync, mkdtempSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';
import { vinetasLey } from '../vendored/scripts/adr-registro.mjs';

const require = createRequire(import.meta.url);
const LRD = require(resolve('vendored/scripts/ley-redactor.cjs'));
const LR = require(resolve('vendored/scripts/ley-revision.cjs'));
const ENM = require(resolve('vendored/scripts/enmiendas.cjs'));

let fallos = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok || process.env.LEY_REDACTOR_VERBOSE) console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };

const sha = (c) => c.repeat(40);
const A = sha('a'), B = sha('b');
const T = (min) => new Date(Date.parse('2026-12-01T12:00:00Z') + min * 60000).toISOString();
let nid = 1;
const com = (body, min = 0, assoc = 'OWNER', login) => ({ id: nid++, body, author_association: assoc, created_at: T(min),
  html_url: `https://x/c/${nid}`, user: { login: login || (assoc === 'NONE' ? 'claude[bot]' : 'talfarouriarte-cloud') } });
const term = (t, nivel, min = 1) => com(`Ley redactada.\n\n<!-- ley-redactor: ${t}${nivel != null ? ` nivel=${nivel}` : ''} -->`, min, 'NONE');
const ver = (v, s, min = 0) => com(`<!-- ley-revision: ${v} ronda=1 sha=${s} -->\n\nveredicto`, min);
const CFG = { dir: 'docs/decisions/ley', desde: 374, guardCheck: 'registro' };
const ADR = [{ filename: 'docs/decisions/adr/ADR-380.md' }];
const CON_TEMAS = [...ADR, { filename: 'docs/decisions/ley/temas/motor.md' }];
const ops = (d) => d.ops.map((o) => (o.op === 'quitar' ? `-${o.label}` : `+${o.labels.join('+')}`)).join(' ');

// ── Parte 1: módulo ───────────────────────────────────────────────────────────
{
  const ps = (labels, comments, desde = T(0)) => LRD.decidirPostStep({ labels, comments, desde });
  check(ops(ps(['ley:n1'], [term('hecho', 1)])) === '+ley-revision:pendiente', '(a) N1 `hecho nivel=1` ⇒ +ley-revision:pendiente');
  check(ops(ps(['ley:n2'], [term('hecho', 2)])) === '+ley-revision:pendiente', '(a) N2 `hecho nivel=2` ⇒ +ley-revision:pendiente');
  const sube = ps(['ley:n1'], [term('hecho', 2)]);
  check(ops(sube) === '-ley:n1 +ley:n2 +ley-revision:pendiente' && sube.nivel === 2, '(b) `hecho nivel=2` con `ley:n1` ⇒ cambia la label a `ley:n2` ANTES de pendiente');
  check(ops(ps(['ley:n2'], [term('hecho', 1)])) === '+ley-revision:pendiente', '(b) nivel menor que la label ⇒ no baja la label');
  check(ops(ps(['ley:n1', LR.REV.hallazgos], [term('correccion-hecha', 1)])) === `-${LR.REV.hallazgos} +${LR.REV.corregido}`,
    '(c) N1 `correccion-hecha` ⇒ ley-revision:corregido (una pasada), quita hallazgos');
  check(ops(ps(['ley:n2', LR.REV.hallazgos], [term('correccion-hecha', 2)])) === `-${LR.REV.hallazgos} +${LR.REV.pendiente}`,
    '(c) N2 `correccion-hecha` ⇒ ley-revision:pendiente (ronda siguiente)');
  check(ops(ps(['ley:n1', LR.REV.hallazgos], [term('correccion-hecha', 2)])) === `-ley:n1 +ley:n2 -${LR.REV.hallazgos} +${LR.REV.pendiente}`,
    '(c) corrección que sube de 1 a 2 ⇒ se trata como N2 ⇒ pendiente');
  check(ops(ps(['ley:n2', LR.REV.pendiente, LRD.ESPERANDO], [term('hecho', 2)])) === `-estado:esperando-architect -${LR.REV.pendiente} +${LR.REV.pendiente}`,
    '(c) pendiente ya puesta ⇒ remove+add; quita `estado:esperando-architect` de un bloqueo anterior');
  const blm = ps(['ley:n2'], [com('Cierre.\n\n<!-- ley-redactor: bloqueado — el ADR no decide el tope de 2027 -->', 1, 'NONE')]);
  check(blm.terminal === 'bloqueado' && /el ADR no decide el tope de 2027/.test(blm.comentario), '(d) literal del ruling `bloqueado — <motivo>` ⇒ reconocido, con el motivo en el comentario');
  check(LRD.terminales([com('<!-- ley-redactor: bloqueado - sin decidir -->', 0, 'NONE')])[0]?.motivo === 'sin decidir', '(d) `bloqueado` con guion corto también');
  const bl = ps(['ley:n2'], [term('bloqueado', null)]);
  check(ops(bl) === '+estado:esperando-architect' && !/\+.*stalled/.test(ops(bl)) && /bloqueado/.test(bl.comentario), '(d) `bloqueado` ⇒ estado:esperando-architect SIN stalled, con motivo');
  const sin = ps(['ley:n2'], []);
  check(ops(sin) === '+estado:esperando-architect' && sin.terminal === null && /sin terminal/.test(sin.comentario), '(d) sin terminal ⇒ estado:esperando-architect sin stalled');
  check(ps(['ley:n2'], [term('hecho', 2, -5)]).terminal === null, '(d) terminal anterior a la sesión ⇒ no cuenta');
  check(ps(['ley:n2'], [com('```\n<!-- ley-redactor: hecho nivel=2 -->\n```', 1, 'NONE')]).terminal === null, '(d) terminal dentro de un bloque de código ⇒ no cuenta');
  check(ps(['ley:n2'], [com('<!-- ley-redactor: hecho nivel=2 -->', 1, 'NONE', 'intruso')]).terminal === null, '(d) terminal de un autor sin confianza ⇒ no cuenta');

  const arm = (o) => LRD.decidirArm({ trigger: 'ley:n1', labels: ['ley:n1'], cfgLey: CFG, baseRef: 'develop', defaultBranch: 'develop',
    ficheros: ADR, comments: [], headSha: A, ...o });
  const a0 = arm({});
  check(a0.accion === 'arm' && a0.modo === 'inicial' && a0.comentario.includes(LRD.marcaArm('inicial', A)) && /^<!-- ping-creator -->$/m.test(a0.comentario),
    '(e) `labeled ley:n1` sobre un PR solo de ADR ⇒ arm inicial con `ping-creator` y `ley-redactor-arm: modo=inicial sha=<head>`');
  check(arm({ ficheros: [...ADR, { filename: 'src/motor.ts' }] }).accion === 'nada', '(e) código en el diff ⇒ sin arm');
  check(arm({ cfgLey: null }).accion === 'no-aplica' && arm({ baseRef: 'feature' }).accion === 'no-aplica' && arm({ trigger: 'ley:n0', labels: ['ley:n0'] }).accion === 'no-aplica',
    '(e) sin clave, otra base o `ley:n0` ⇒ no aplica (sin redactor en N0)');
  const yaArmado = [com(a0.comentario, -10)];
  check(arm({ comments: yaArmado }).accion === 'nada', '(f) dedupe por head: mismo head ya armado ⇒ sin arm');
  check(arm({ trigger: 'ley:n2', labels: ['ley:n2'], headSha: B, comments: yaArmado }).accion === 'nada',
    '(g) arm inicial único: un segundo `labeled ley:n2` tras el cambio 1→2 sobre un head nuevo ⇒ sin arm');
  const man = arm({ ficheros: CON_TEMAS });
  check(man.accion === 'manual' && man.poner.join() === LR.REV.pendiente && man.comentario.includes(LRD.MARCA_MANUAL) && !/ping-creator/.test(man.comentario),
    '(h) convivencia: temas ya tocados al llegar la primera `ley:nN` ⇒ sin arm, `ley-redaccion-manual` + pendiente');
  const corr = (o) => arm({ trigger: LR.REV.hallazgos, labels: ['ley:n2', LR.REV.hallazgos], comments: yaArmado, headSha: B, ...o });
  const c0 = corr({});
  check(c0.accion === 'arm' && c0.modo === 'correccion' && c0.comentario.includes(LRD.marcaArm('correccion', B)), '(i) `labeled ley-revision:hallazgos` ⇒ arm de corrección con `modo=correccion sha=<head>`');
  check(corr({ comments: [...yaArmado, com(c0.comentario, -1)] }).accion === 'nada', '(i) corrección deduplicada por `(modo, sha)`');
  check(corr({ comments: [...yaArmado, com(c0.comentario, -1)], headSha: A }).accion === 'arm', '(i) corrección sobre otro head ⇒ arma');
  check(corr({ comments: [com(man.comentario, -10)] }).accion === 'nada', '(h) con `ley-redaccion-manual` no hay arm de corrección');
  check(corr({ comments: [term('hecho', 2, -20)] }).accion === 'arm', '(i) arm inicial perdido y redactor re-armado a mano ⇒ la corrección se arma igual (sin requisito de arm inicial)');
  check(corr({ labels: ['ley:n2', LR.REV.hallazgos, 'human-needed'] }).accion === 'nada', '(i) ronda 3 de N2 con `human-needed` ⇒ sin arm');
  check(LRD.armsDe([com(LRD.marcaArm('inicial', A), 0, 'NONE', 'intruso')]).length === 0, '(f) un arm de autor sin confianza no cuenta');

  const ruta = (o) => LRD.decidirRuta({ labels: ['ley:n2'], cfgLey: CFG, comments: [], pausaCola: false, ...o });
  check(ruta({}).ruta === 'redactor' && ruta({}).modo === 'inicial', '(j) PR `ley:n2` con clave ⇒ redactor (modo inicial)');
  check(ruta({ labels: ['epica'] }).ruta === 'creator' && ruta({ labels: ['ley:n0'] }).ruta === 'creator', '(j) sin `ley:n1|n2` ⇒ Creator como hoy');
  check(ruta({ cfgLey: null }).ruta === 'creator', '(j) `ley:n2` sin clave `ley` ⇒ Creator como hoy');
  check(ruta({ cfgLey: undefined }).ruta === 'nada', '(j) config ilegible ⇒ ni Creator ni redactor');
  const rm = ruta({ comments: [com(man.comentario, -10)] });
  check(rm.ruta === 'nada' && rm.comentario && /el agente no interviene/.test(rm.comentario), '(k) con `ley-redaccion-manual` ⇒ nada, aviso «redacción manual: el agente no interviene»');
  check(ruta({ comments: [com(man.comentario, -10), com(rm.comentario, -5, 'NONE', 'github-actions[bot]')] }).comentario === null, '(k) el aviso se publica una vez');
  check(ruta({ labels: ['ley:n2', 'human-needed'] }).ruta === 'nada' && ruta({ pausaCola: true }).ruta === 'nada', '(l) holds: human-needed y pausa-cola ⇒ nada');

  check(LRD.modoDe([]) === 'inicial', '(m) sin veredictos ⇒ inicial');
  check(LRD.modoDe([term('hecho', 2, -20), ver('hallazgos', A, -10)]) === 'correccion', '(m) `hallazgos` posterior al último terminal ⇒ correccion');
  check(LRD.modoDe([ver('hallazgos', A, -20), term('correccion-hecha', 2, -10)]) === 'inicial', '(m) terminal posterior al `hallazgos` ⇒ inicial');
  check(ruta({ comments: [term('hecho', 2, -20), ver('hallazgos', A, -10)] }).modo === 'correccion', '(m) la ruta lleva el modo deducido');
  check(LRD.modoDe([term('hecho', 1, -30), ver('hallazgos', A, -20), term('bloqueado', null, -10)]) === 'correccion', '(m) `bloqueado` no consume el `hallazgos` pendiente ⇒ correccion');
  check(LRD.modoDe([term('bloqueado', null, -10)]) === 'inicial', '(m) `bloqueado` sin veredictos ⇒ inicial');

  const DIFF = [
    'diff --git a/docs/decisions/ley/temas/motor.md b/docs/decisions/ley/temas/motor.md',
    '--- a/docs/decisions/ley/temas/motor.md',
    '+++ b/docs/decisions/ley/temas/motor.md',
    '@@ -3,6 +3,6 @@ ## Reglas',
    ' - El motor redondea al céntimo (ADR-300 §2).',
    '-- El IPC se aplica en enero (ADR-301 §1).',
    '+- El IPC se aplica en el mes de alta (ADR-380 §2).',
    '-- La comisión fija es de 3 € (ADR-302 §4).',
    '@@ -20,4 +20,4 @@ ## Topes',
    '-- El tope anual es 1500 € (ADR-303 §1).',
    '+- El tope anual se revisa cada año (ADR-380 §3).',
    '+- Las aportaciones extraordinarias no computan (ADR-380 §5).',
    '@@ -40,2 +40,1 @@ ## Otros',
    '-- Las cuentas inactivas se cierran a los 2 años (ADR-304 §2).',
    'diff --git a/docs/decisions/ley/anexo-derogado/motor.md b/docs/decisions/ley/anexo-derogado/motor.md',
    '--- a/docs/decisions/ley/anexo-derogado/motor.md',
    '+++ b/docs/decisions/ley/anexo-derogado/motor.md',
    '@@ -1,1 +1,2 @@',
    ' # Derogado',
    '+- La comisión fija es de 3 € (ADR-302 §4). Derogada por ADR-380 §4.',
    'diff --git a/docs/decisions/adr/ADR-380.md b/docs/decisions/adr/ADR-380.md',
    '--- /dev/null',
    '+++ b/docs/decisions/adr/ADR-380.md',
    '@@ -0,0 +1,1 @@',
    '+- No es una viñeta de la ley (ADR-380).',
  ].join('\n');
  const fs = LRD.parsearDiff(DIFF);
  check(fs.map((f) => f.filename).join() === 'docs/decisions/ley/temas/motor.md,docs/decisions/ley/anexo-derogado/motor.md,docs/decisions/adr/ADR-380.md', '(n) parsearDiff: tres ficheros');
  const [t] = LRD.clasificar({ ficheros: fs, leyDir: 'docs/decisions/ley' });
  check(t.sustituidas.length === 2 && /enero/.test(t.sustituidas[0].antes) && /mes de alta/.test(t.sustituidas[0].despues) && /1500/.test(t.sustituidas[1].antes),
    '(n) sustituidas: 1.ª quitada con 1.ª añadida dentro de cada hunk');
  check(t.derogadas.length === 1 && /comisión fija/.test(t.derogadas[0].texto), '(n) derogada: quitada sin pareja con su línea en `anexo-derogado/motor.md`');
  check(t.retiradas.length === 1 && /inactivas/.test(t.retiradas[0].texto), '(n) retirada sin anexo: quitada sin pareja que no está en el anexo');
  check(t.añadidas.length === 1 && /extraordinarias/.test(t.añadidas[0].texto), '(n) añadida: añadida sin pareja');
  const res = LRD.resumenN2({ ficheros: fs, leyDir: 'docs/decisions/ley', pr: 9, sha: A });
  check(res.split('\n')[0] === '<!-- ley-resumen-n2 -->' && /\*\*Sustituida\*\* \(ADR-380 §2\): «El IPC se aplica en enero \(ADR-301 §1\)\.» → «El IPC se aplica en el mes de alta \(ADR-380 §2\)\.»/.test(res)
    && /\*\*Derogada\*\* \(ADR-302 §4, ADR-380 §4\)/.test(res) && /\*\*Añadida\*\* \(ADR-380 §5\)/.test(res) && /#### Retiradas sin anexo[\s\S]*inactivas/.test(res) && !/No es una viñeta/.test(res),
    '(n) resumen: marcador en la línea 1, antes → después, cada viñeta con su cita, retiradas aparte; el ADR no entra');
  check(/sin cita/.test(LRD.resumenN2({ ficheros: LRD.parsearDiff(DIFF.replace('(ADR-380 §5)', '')), leyDir: 'docs/decisions/ley', pr: 9, sha: A })), '(n) viñeta sin cita ⇒ «sin cita»');
  check(/diff no disponible/.test(LRD.resumenN2({ ficheros: [{ filename: 'docs/decisions/ley/temas/x.md' }], leyDir: 'docs/decisions/ley', pr: 9, sha: A })), '(n) patch ausente (fichero grande) ⇒ lo dice');

  const muestra = ['- Regla (ADR-380 §2) con  dos espacios', '* Otra ADR-12·R·3 regla', '  - anidada (ver ADR-1 y ADR-2)', 'no viñeta'];
  check(JSON.stringify(muestra.filter(LRD.esVineta).map(LRD.normVineta).sort()) === JSON.stringify(vinetasLey(muestra.join('\n'))),
    '(o) costura: viñeta y normalización = `vinetasLey` de L4 (adr-registro.mjs)');
}

// ── Parte 2: steps reales de claude-code.yml ─────────────────────────────────
const CC = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
const steps = CC.jobs.claude.steps;
const porId = (id) => steps.find((s) => s.id === id);
const porNombre = (re) => steps.find((s) => re.test(s.name || ''));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const CFG_RAW = { layout: 'dir', ley: { dir: 'docs/decisions/ley', desde: 374 } };
const WS = mkdtempSync(join(tmpdir(), 'ley-red-'));
symlinkSync(resolve('.'), join(WS, '.cola-central'));
const rutaStep = porId('ley_ruta');
check(!!rutaStep, '(p) step `ley_ruta` presente');
async function correrRuta({ labels, body, comments = [], cfg = CFG_RAW }) {
  const w = { outputs: {}, llamadas: 0, comentarios: [] };
  const getContent = async () => { w.llamadas++; if (!cfg) { const e = new Error('nf'); e.status = 404; throw e; } return { data: { content: b64(cfg) } }; };
  const github = { rest: {
    pulls: { get: async () => { w.llamadas++; return { data: { number: 7, labels: labels.map((name) => ({ name })), base: { ref: 'develop' }, head: { ref: 'architect/adr-380', sha: A } } }; } },
    repos: { getContent },
    issues: { listComments: async () => ({ data: comments }), listForRepo: async () => ({ data: [] }), createComment: async (p) => { w.comentarios.push(p.body); } },
  }, paginate: async (fn, p) => (await fn(p)).data };
  const context = { repo: { owner: 'o', repo: 'r' }, eventName: 'issue_comment',
    payload: { issue: { number: 7, pull_request: {}, labels: labels.map((name) => ({ name })) }, comment: { body, author_association: 'OWNER' } } };
  await cargarStep(rutaStep.with.script, 'ley_ruta')({ github, context, core: { notice() {}, info() {}, warning() {}, setOutput: (k, v) => { w.outputs[k] = v; } } },
    { env: { GITHUB_WORKSPACE: WS } });
  return w;
}
{
  const rearm = ENM.cuerpoRearm({ enmiendas: [], disparos: [{ id: 99, item: 7, url: 'https://x/99' }] }, '99', 'creator', 123);
  check(!/ley-redactor-arm/.test(rearm) && /<!-- ping-creator -->/.test(rearm), '(p) el re-arm de `cuerpoRearm` no lleva el marcador del redactor (no cambia)');
  const p1 = await correrRuta({ labels: ['ley:n2'], body: rearm });
  check(p1.outputs.ruta === 'redactor' && p1.outputs.ley === 'true' && p1.outputs.modo === 'inicial' && /docs\/agents\/ley-redactor\.md/.test(p1.outputs.prompt) && /architect\/adr-380/.test(p1.outputs.prompt),
    '(p) step real: re-arm de `cuerpoRearm` sin marcador sobre un PR `ley:n2` ⇒ redactor, con prompt del mandato y la rama del PR');
  const p2 = await correrRuta({ labels: ['ley:n1'], body: '@claude revisa la ley' });
  check(p2.outputs.ruta === 'redactor', '(p) step real: mención humana sobre un PR `ley:n1` ⇒ redactor');
  const p3 = await correrRuta({ labels: ['epica'], body: '@claude arregla' });
  check(p3.outputs.ruta === 'creator' && p3.outputs.ley === 'false' && p3.llamadas === 0, '(p) step real: sin `ley:*` ⇒ Creator como hoy, sin llamar a la API');
  const p4 = await correrRuta({ labels: ['ley:n2'], body: '@claude', cfg: null });
  check(p4.outputs.ruta === 'creator' && p4.outputs.ley === 'false', '(p) step real: `ley:n2` sin clave ⇒ Creator (los post-steps del loop siguen)');
  const p5 = await correrRuta({ labels: ['ley:n2'], body: '@claude', comments: [com(LRD.textoManual('docs/decisions/ley'), -5)] });
  check(p5.outputs.ruta === 'nada' && p5.outputs.ley === 'true' && p5.comentarios.length === 1, '(p) step real: con `ley-redaccion-manual` ⇒ nada, aviso');
  const p6 = await correrRuta({ labels: ['ley:n2'], body: '@claude', comments: [term('hecho', 2, -20), ver('hallazgos', A, -10)] });
  check(p6.outputs.modo === 'correccion' && /Modo corrección/.test(p6.outputs.prompt), '(p) step real: modo deducido ⇒ correccion en el prompt');

  // Costuras de la sesión y del job.
  const run = porId('creator');
  check(run && run.name === 'Run Claude Code', "(q) la sesión del redactor es el step `Run Claude Code` (id `creator`): `check_flight` la ve viva y `entrega_enmiendas` corre tras ella");
  check(/steps\.ley_ruta\.outputs\.ruta != 'nada'/.test(run.if) && run.with.prompt === "${{ steps.ley_ruta.outputs.ruta == 'redactor' && steps.ley_ruta.outputs.prompt || '' }}",
    '(q) `Run Claude Code`: no corre con ruta `nada`; prompt del redactor solo con ruta `redactor` (vacío = modo tag del Creator)');
  check(/'Run Claude Code'/.test(porId('check_flight').with.script) && /^Entregar enmiendas y disparos diferidos/.test(porId('entrega_enmiendas').name)
    && /steps\.creator\.outcome != 'skipped'/.test(porId('entrega_enmiendas').if) && !/ley_ruta/.test(porId('entrega_enmiendas').if),
    '(q) costura de `check_flight`: reconoce `Run Claude Code`; la entrega corre tras la sesión del redactor (su re-arm cae en el enrutado por label)');
  check(/<!-- ping-creator -->/.test(CC.jobs.claude.if) && /<!--\s*ping-creator\s*-->/.test(LRD.textoArm('inicial', A)),
    '(q) el ping del arm lleva `ping-creator`, que el `if` del job exige');
  const pingRe = new RegExp(porId('check_flight').with.script.match(/const PING_RE = \/(.+)\/m;/)[1], 'm');
  check(pingRe.test(LRD.textoArm('correccion', A)), '(q) `check_flight` difiere el arm del redactor como ping (no `disparo-sin-ping`)');
  for (const re of [/^Auto-label based on Creator's closing tag/, /^Materializar escalada del Creator con PR abierto/, /^Re-review por estado de rama/, /^Launch next epic issue/]) {
    check(/steps\.ley_ruta\.outputs\.ley != 'true'/.test(porNombre(re).if), `(q) post-step del loop apagado en PRs de ley: ${re.source.slice(1, 40)}…`);
  }
  const iRuta = steps.indexOf(rutaStep), iCola = steps.findIndex((s) => s.path === '.cola-central'), iRun = steps.indexOf(run);
  const iPost = steps.findIndex((s) => /^Materializar el terminal del redactor de ley/.test(s.name || ''));
  check(iCola < iRuta && iRuta < iRun && steps.findIndex((s) => s.id === 'rescate') < iPost && iPost < steps.indexOf(porId('entrega_enmiendas')),
    '(q) orden: checkout del central → ley_ruta → sesión → rescate → terminal → entrega');
}
async function postStep({ labels, comments, sinModulo = false }) {
  const w = { fetches: [] };
  const fetch = async (url, o) => { w.fetches.push(`${o.method} ${url.replace('https://api.github.com/repos/o/r', '')}${o.body ? ' ' + o.body : ''}`); return { ok: true, status: 200 }; };
  const github = { rest: { pulls: { get: async () => ({ data: { labels: labels.map((name) => ({ name })) } }) }, issues: { listComments: async () => ({ data: comments }) } },
    paginate: async (fn, p) => (await fn(p)).data };
  const ws = mkdtempSync(join(tmpdir(), 'ley-red-post-'));
  if (!sinModulo) symlinkSync(resolve('.'), join(ws, '.cola-central'));
  const st = porNombre(/^Materializar el terminal del redactor de ley/);
  await cargarStep(st.with.script, 'ley-redactor/post')({ github, context: { repo: { owner: 'o', repo: 'r' }, payload: { issue: { number: 7, pull_request: {} } } },
    core: { notice() {}, info() {}, warning() {} } }, { env: { GITHUB_WORKSPACE: ws, ARM_PAT: 'pat', DESDE: T(0) }, globales: { fetch } });
  return w;
}
{
  const st = porNombre(/^Materializar el terminal del redactor de ley/);
  check(/steps\.ley_ruta\.outputs\.ruta == 'redactor'/.test(st.if) && /always\(\)/.test(st.if) && st.env.ARM_PAT === '${{ secrets.REVIEWER_GITHUB_TOKEN }}', '(r) post-step solo tras el redactor, `always()`, con el PAT');
  const r1 = await postStep({ labels: ['ley:n1'], comments: [term('hecho', 2)] });
  check(r1.fetches.join('|') === `DELETE /issues/7/labels/ley%3An1|POST /issues/7/labels {"labels":["ley:n2"]}|POST /issues/7/labels {"labels":["${LR.REV.pendiente}"]}`,
    '(r) step real: subida 1→2 por PAT antes de `ley-revision:pendiente`');
  const r2 = await postStep({ labels: ['ley:n2'], comments: [term('bloqueado', null)] });
  check(/^POST \/issues\/7\/comments/.test(r2.fetches[0]) && r2.fetches[1] === 'POST /issues/7/labels {"labels":["estado:esperando-architect"]}' && !r2.fetches.some((f) => /\/labels.*stalled/.test(f)),
    '(r) step real: `bloqueado` ⇒ comentario + estado:esperando-architect, sin stalled');
  const r3 = await postStep({ labels: ['ley:n2'], comments: [], sinModulo: true });
  check(r3.fetches.some((f) => /^POST \/issues\/7\/comments/.test(f)) && r3.fetches.some((f) => /esperando-architect/.test(f)), '(r) step real: sin módulo ⇒ aviso + estado:esperando-architect');
}

// ── Parte 3: step real «Evaluar y mergear» de epic-merge.yml ──────────────────
const EM = yaml.load(readFileSync('.github/workflows/epic-merge.yml', 'utf8'));
const emSrc = Object.values(EM.jobs).flatMap((j) => j.steps || []).find((s) => s.name === 'Evaluar y mergear').with.script;
const epicMerge = cargarStep(emSrc, 'epic-merge');
const WSE = mkdtempSync(join(tmpdir(), 'ley-red-em-'));
symlinkSync(resolve('.'), join(WSE, '.epic-merge-central'));
function mundo({ labels, comments = [], ficheros = ADR, head = A, eventos = [], jobs = [] }) {
  const w = { labels: [...labels], comentarios: [...comments], merges: [], añadidas: [], head };
  const pr = () => ({ number: 7, state: 'open', merged: false, draft: true, title: 'ADR-380 · regla X', node_id: 'PR_7', base: { ref: 'develop' },
    head: { ref: 'architect/adr-380', sha: w.head }, labels: w.labels.map((name) => ({ name })) });
  w.pr = pr;
  w.github = {
    rest: {
      repos: { getContent: async () => ({ data: { content: b64(CFG_RAW) } }), createCommitStatus: async () => ({}) },
      pulls: { get: async () => ({ data: pr() }), listFiles: async () => ({ data: ficheros }), merge: async (p) => { w.merges.push(p); return { data: { merged: true } }; }, list: async () => ({ data: [] }) },
      issues: {
        listComments: async () => ({ data: w.comentarios }),
        listEventsForTimeline: async () => ({ data: eventos }),
        createComment: async (p) => { const c = com(p.body, 5); w.comentarios.push(c); return { data: c }; },
        updateComment: async (p) => { const c = w.comentarios.find((x) => x.id === p.comment_id); if (c) c.body = p.body; return { data: c }; },
        addLabels: async (p) => { w.añadidas.push(...p.labels); return { data: [] }; },
        removeLabel: async () => ({ data: [] }),
        listLabelsOnIssue: async () => ({ data: w.labels.map((name) => ({ name })) }),
        listForRepo: async () => ({ data: [] }),
      },
      actions: { listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: [{ id: 1, created_at: T(-10) }] } }), listJobsForWorkflowRun: async () => ({ data: { jobs } }) },
      git: { deleteRef: async () => {} },
      users: { getAuthenticated: async () => ({ data: { login: 'talfarouriarte-cloud' } }) },
    },
    graphql: async () => ({}),
    paginate: async (fn, p) => (await fn(p)).data,
  };
  return w;
}
async function correr(w, trigger) {
  await epicMerge({ github: w.github, context: { repo: { owner: 'o', repo: 'r' }, runId: 1, eventName: 'pull_request',
    payload: { action: 'labeled', label: { name: trigger }, pull_request: w.pr(), repository: { default_branch: 'develop' } } }, core: { notice() {}, info() {}, warning() {}, setFailed() {} } },
  { env: { GITHUB_WORKSPACE: WSE, IN_AUTOMERGE: 'true', IN_EPIC_LABEL: 'epica', IN_CI_WORKFLOW_NAME: 'CI', STATUS_TOKEN: 'job', IN_LOOSE_AUDIT: 'false',
    IN_PARTIAL_ROUND_CAP: '3', IN_PARTIAL_LIFETIME_CAP: '6', IN_DEFAULT_BRANCH: 'main' }, globales: { fetch: async () => ({ ok: true, status: 201, json: async () => ({}) }) } });
}
const arms = (w) => w.comentarios.filter((c) => /ley-redactor-arm:/.test(c.body));
{
  const w = mundo({ labels: ['ley:n1'] });
  await correr(w, 'ley:n1');
  check(arms(w).length === 1 && arms(w)[0].body.includes(LRD.marcaArm('inicial', A)) && /<!-- ping-creator -->/.test(arms(w)[0].body) && arms(w)[0].author_association === 'OWNER',
    '(s) step real: `labeled ley:n1` ⇒ ping del redactor por PAT con `ping-creator` y `modo=inicial sha=<head>`');
  w.head = B; w.labels = ['ley:n2'];
  await correr(w, 'ley:n2');
  check(arms(w).length === 1, '(s) step real: el `labeled ley:n2` del post-step (1→2, head nuevo) no re-arma');
  w.labels = ['ley:n2', LR.REV.hallazgos];
  await correr(w, LR.REV.hallazgos);
  await correr(w, LR.REV.hallazgos);
  check(arms(w).length === 2 && arms(w)[1].body.includes(LRD.marcaArm('correccion', B)), '(t) step real: `labeled ley-revision:hallazgos` ⇒ un arm de corrección por `(modo, sha)`');
}
{
  const w = mundo({ labels: ['ley:n2'], ficheros: CON_TEMAS });
  await correr(w, 'ley:n2');
  check(arms(w).length === 0 && w.comentarios.some((c) => c.body.includes(LRD.MARCA_MANUAL)) && w.añadidas.join() === LR.REV.pendiente,
    '(u) step real: convivencia ⇒ `ley-redaccion-manual` + `ley-revision:pendiente`, sin arm');
  w.labels = ['ley:n2', LR.REV.hallazgos];
  await correr(w, LR.REV.hallazgos);
  check(arms(w).length === 0, '(u) step real: con redacción manual, sin arm de corrección');
}
{
  const w = mundo({ labels: ['ley:n1'], ficheros: [...ADR, { filename: 'src/a.ts' }] });
  await correr(w, 'ley:n1');
  check(arms(w).length === 0 && w.añadidas.length === 0, '(u) step real: código en el diff ⇒ sin arm');
}
{
  const fs = LRD.parsearDiff([
    'diff --git a/docs/decisions/ley/temas/motor.md b/docs/decisions/ley/temas/motor.md',
    '--- a/docs/decisions/ley/temas/motor.md', '+++ b/docs/decisions/ley/temas/motor.md',
    '@@ -1,1 +1,1 @@', '-- Regla vieja (ADR-301 §1).', '+- Regla nueva (ADR-380 §2).',
  ].join('\n'));
  const ok = [{ name: 'registro', status: 'completed', conclusion: 'success', started_at: T(-1) }];
  const w = mundo({ labels: ['ley:n2', LR.REV.lgtm], comments: [ver('lgtm', A, 1)], ficheros: [...ADR, ...fs], jobs: ok });
  await correr(w, LR.REV.lgtm);
  const r = w.comentarios.filter((c) => c.body.startsWith('<!-- ley-resumen-n2 -->'));
  check(w.merges.length === 1 && r.length === 1 && /Regla vieja[\s\S]*→[\s\S]*Regla nueva/.test(r[0].body), '(v) step real: merge de un `ley:n2` ⇒ comentario `ley-resumen-n2` con la sustituida');
  const w1 = mundo({ labels: ['ley:n1', LR.REV.lgtm], comments: [ver('lgtm', A, 1)], ficheros: [...ADR, ...fs], jobs: ok });
  await correr(w1, LR.REV.lgtm);
  check(w1.merges.length === 1 && !w1.comentarios.some((c) => c.body.startsWith('<!-- ley-resumen-n2 -->')), '(v) step real: N1 ⇒ sin resumen');
}
const disp = emSrc.match(/function esArmRedactor\(nombre\) \{ return \[([^\]]+)\]/);
check(!!disp && disp[1].replace(/['\s]/g, '').split(',').sort().join() === [...LRD.DISPARADORES_ARM].sort().join(), 'costura: los disparadores del arm en el step son los del módulo');

if (fallos) { console.error(`CHECK-LEY-REDACTOR ROJO: ${fallos} de ${n} caso(s) fallan.`); process.exit(1); }
console.log(`check-ley-redactor verde: ${n} casos (módulo ley-redactor.cjs, ruta y post-step de claude-code.yml, arm y resumen N2 de epic-merge.yml; AP-153).`);
