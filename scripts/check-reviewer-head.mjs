#!/usr/bin/env node
// check-reviewer-head — banco del head real del Reviewer (AP-162, central#487,
// ruling mensual 2026-12-01 posición 41, corregido tras la crítica ronda 1).
//
// El Reviewer revisaba el SHA del payload del evento: si el head se movía entre
// el evento y el arranque del run (central PR #484: commit de workflows del
// post-step del Creator 2 s después), el LGTM se ataba a un commit que ya no era
// el head y hacía falta otra sesión. Ahora el step `head` de los jobs `review` y
// `ley-revision` de `reviewer.yml` lee el head con `pulls.get` antes del checkout
// y su output sustituye al SHA del payload en todo el job.
// Casos (punto 5 del ruling):
//  (a) payload A y `pulls.get` B ⇒ output B, y el post-step «Materializar estado
//      del Reviewer» con ese output publica `reviewer-lgtm-sha: B`;
//  (b) `pulls.get` falla (o sin SHA válido) ⇒ output A con `core.warning`;
//  (c) payload y real iguales ⇒ output A y marcador sobre A (regresión);
//  (d) `nitscap_pre` con payload A y real B: vive en `check-nitscap.mjs` (banco
//      que ya ejecuta ese step); aquí se encadena con el output del step `head`;
//  (e) costura del checkout: en `review` y `ley-revision`, `head` precede al
//      `Checkout` del PR y su `ref` es `${{ steps.head.outputs.head }}`;
//  (f) costura textual: en esos jobs, ninguna referencia al SHA del payload
//      fuera del step `head`; ningún uso de `steps.head` antes de él.
// Costuras con auto-ejercicio (cada mutación en memoria las pone rojas).
// Cuelga del piggyback de `check-embedded-js.mjs`.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

let casos = 0;
const fallos = [];
const ok = (cond, nombre) => { casos++; if (!cond) fallos.push(nombre); };

const RV = yaml.load(readFileSync('.github/workflows/reviewer.yml', 'utf8'));
const JOBS = ['review', 'ley-revision'];
const REF = '${{ steps.head.outputs.head }}';
const VETADOS = ['github.event.pull_request.head.sha', 'context.payload.pull_request.head.sha'];

// ── Costuras (e) y (f) ────────────────────────────────────────────────────────
function costuras(wf) {
  const f = [];
  const scripts = [];
  for (const jn of JOBS) {
    const pasos = wf.jobs?.[jn]?.steps ?? [];
    const iHead = pasos.findIndex((s) => s.id === 'head');
    if (iHead < 0) { f.push(`${jn}: sin step \`head\``); continue; }
    scripts.push(pasos[iHead].with?.script ?? '');
    if (pasos[iHead].if !== "steps.gate.outputs.run == 'true'") f.push(`${jn}: el step \`head\` no lleva el \`if\` del gate`);
    if (pasos[iHead]['continue-on-error']) f.push(`${jn}: el step \`head\` no puede ser continue-on-error (un output vacío sacaría el checkout por defecto)`);
    // (e) Checkout del PR (el que no saca otro repositorio).
    const cos = pasos.map((s, i) => [s, i]).filter(([s]) => /^actions\/checkout@/.test(s.uses ?? '') && !s.with?.repository);
    if (cos.length !== 1) f.push(`${jn}: ${cos.length} checkouts del PR (se espera uno)`);
    for (const [s, i] of cos) {
      if (i < iHead) f.push(`${jn}: el \`Checkout\` (${s.name}) va antes del step \`head\``);
      if (s.with?.ref !== REF) f.push(`${jn}: el \`Checkout\` (${s.name}) no lleva \`ref: ${REF}\` (lleva \`${s.with?.ref ?? ''}\`)`);
    }
    // (f) SHA del payload solo en `head`; `steps.head` solo después de `head`.
    pasos.forEach((s, i) => {
      const txt = JSON.stringify(s);
      if (i !== iHead) for (const v of VETADOS) if (txt.includes(v)) f.push(`${jn}: el step «${s.name}» referencia \`${v}\` (solo puede el step \`head\`)`);
      if (i <= iHead && txt.includes('steps.head.outputs')) f.push(`${jn}: el step «${s.name}» usa \`steps.head\` antes de resolverlo`);
    });
  }
  if (scripts.length === 2 && scripts[0] !== scripts[1]) f.push('el script del step `head` no es literal entre `review` y `ley-revision`');
  // Consumidores nombrados por el ruling (punto 3).
  const rv = wf.jobs?.review?.steps ?? [];
  const lr = wf.jobs?.['ley-revision']?.steps ?? [];
  const por = (lista, pred) => lista.find(pred) ?? {};
  if (por(rv, (s) => s.id === 'basefacts').env?.PR_HEAD !== REF) f.push('review: `PR_HEAD` de «Hechos de la base» no es el head resuelto');
  if (!String(por(rv, (s) => s.id === 'reviewer').with?.prompt ?? '').includes(`PR HEAD SHA: ${REF}`)) f.push('review: «PR HEAD SHA» del prompt no es el head resuelto');
  for (const id of ['nitscap_pre', 'nitscap']) if (por(rv, (s) => s.id === id).env?.HEAD_SHA !== REF) f.push(`review: \`${id}\` sin \`HEAD_SHA: ${REF}\``);
  if (por(rv, (s) => s.name === 'Estado de CI del head (AP-137)').env?.HEAD_SHA !== REF) f.push('review: la lectura de CI no recibe el head resuelto');
  if (por(rv, (s) => /^Materializar estado del Reviewer/.test(s.name ?? '')).env?.HEAD_SHA !== REF) f.push('review: el post-step de estado no recibe el head resuelto');
  const rev = String(por(lr, (s) => s.id === 'revisor').with?.prompt ?? '');
  if (!rev.includes(`PR HEAD SHA: ${REF}`) || !rev.includes(`sha=${REF} -->`)) f.push('ley-revision: el prompt no usa el head resuelto (PR HEAD SHA / `sha=`)');
  if (por(lr, (s) => /^Materializar el veredicto del revisor de ley/.test(s.name ?? '')).env?.HEAD_SHA !== REF) f.push('ley-revision: el post-step no recibe el head resuelto');
  return f;
}
for (const x of costuras(RV)) ok(false, `costura — ${x}`);
ok(true, 'costura (e)/(f) evaluada');
{
  const clon = () => structuredClone(RV);
  const paso = (w, jn, pred) => w.jobs[jn].steps.find(pred);
  const mut = [
    ['(e) checkout de review sin ref', (w) => { delete paso(w, 'review', (s) => s.name === 'Checkout').with.ref; }],
    ['(e) checkout de ley con el SHA del payload', (w) => { paso(w, 'ley-revision', (s) => s.name === 'Checkout (head del PR)').with.ref = '${{ github.event.pull_request.head.sha }}'; }],
    ['(e) head después del checkout', (w) => { const st = w.jobs.review.steps; const i = st.findIndex((s) => s.id === 'head'); const [h] = st.splice(i, 1); st.splice(st.findIndex((s) => s.name === 'Checkout') + 1, 0, h); }],
    ['(f) payload en el post-step', (w) => { const s = paso(w, 'review', (x) => /^Materializar estado/.test(x.name)); s.with.script = s.with.script.replace("String(process.env.HEAD_SHA || '')", 'context.payload.pull_request.head.sha'); }],
    ['(f) payload en el prompt de ley', (w) => { const s = paso(w, 'ley-revision', (x) => x.id === 'revisor'); s.with.prompt = s.with.prompt.replace(`PR HEAD SHA: ${REF}`, 'PR HEAD SHA: ${{ github.event.pull_request.head.sha }}'); }],
    ['scripts de head distintos', (w) => { const s = paso(w, 'ley-revision', (x) => x.id === 'head'); s.with.script += '\n// x'; }],
  ];
  for (const [n, m] of mut) {
    let rojo = false;
    try { const w = clon(); m(w); rojo = costuras(w).length > 0; } catch (e) { fallos.push(`auto-ejercicio: «${n}» no aplicable (${e.message})`); }
    ok(rojo, `auto-ejercicio: «${n}» pone la costura roja`);
  }
}

// ── (a)(b)(c) step `head` ejecutado en los dos jobs ──────────────────────────
const A = 'a'.repeat(40), B = 'b'.repeat(40);
async function correrHead(jn, { payload = A, real = B, falla = false } = {}) {
  const src = (RV.jobs[jn].steps.find((s) => s.id === 'head') ?? {}).with?.script ?? 'throw new Error("sin step head")';
  const out = {}, avisos = [], pedidos = [];
  const github = { rest: { pulls: { get: async (p) => {
    pedidos.push(p);
    if (falla) throw Object.assign(new Error('Server Error'), { status: 502 });
    return { data: { head: { sha: real } } };
  } } } };
  const core = { setOutput: (k, v) => { out[k] = v; }, warning: (m) => avisos.push(m), notice: () => {}, info: () => {} };
  await cargarStep(src, `${jn}/head`)({ github, core, context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 7, head: { sha: payload } } } } });
  return { head: out.head, avisos, pedidos };
}
for (const jn of JOBS) {
  const a = await correrHead(jn);
  ok(a.head === B && !a.avisos.length && a.pedidos[0]?.pull_number === 7, `(a) ${jn}: payload A y pulls.get B ⇒ output B`);
  const b = await correrHead(jn, { falla: true });
  ok(b.head === A && b.avisos.length === 1 && /AP-162/.test(b.avisos[0]), `(b) ${jn}: pulls.get falla ⇒ output A con warning`);
  const b2 = await correrHead(jn, { real: '' });
  ok(b2.head === A && b2.avisos.length === 1, `(b) ${jn}: pulls.get sin SHA válido ⇒ output A con warning`);
  const c = await correrHead(jn, { real: A });
  ok(c.head === A && !c.avisos.length, `(c) ${jn}: payload y real iguales ⇒ output A, sin aviso`);
}

// ── (a)(c) encadenado: el post-step materializa `reviewer-lgtm-sha` sobre el output ──
const postSrc = (RV.jobs.review.steps.find((s) => /^Materializar estado del Reviewer/.test(s.name ?? '')) ?? {}).with?.script;
async function correrPost({ payload, headSha }) {
  const WS = mkdtempSync(join(tmpdir(), 'rv-head-'));
  const posts = [], avisos = [];
  const fetch = async (url, init = {}) => { posts.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null }); return { ok: true, status: 200, json: async () => ({}) }; };
  const ahora = new Date().toISOString();
  const conocidos = {
    issues: { listComments: async () => ({ data: [{ id: 1, user: { login: 'talfarouriarte-cloud' }, body: 'LGTM\n\nbien', created_at: ahora }] }) },
    repos: { getCommit: async (p) => { if (p.ref !== headSha) throw new Error(`getCommit sobre ${p.ref}`); return { data: { commit: { committer: { date: '2026-01-01T00:00:00Z' } } } }; } },
  };
  const vacio = async () => ({ data: [] });
  const rest = new Proxy({}, { get: (_, ns) => new Proxy({}, { get: (_, m) => conocidos[ns]?.[m] ?? vacio }) });
  const github = { rest, paginate: async (fn, p) => (await fn(p)).data };
  const core = { setOutput() {}, notice() {}, info() {}, warning: (m) => avisos.push(m) };
  try {
    await cargarStep(postSrc, 'reviewer/Materializar estado')({ github, core,
      context: { repo: { owner: 'o', repo: 'r' }, runId: 1, payload: { pull_request: { number: 7, head: { sha: payload, ref: 'claude/issue-1-x' }, labels: [] } } } },
    { env: { HEAD_SHA: headSha, ARM_PAT: 'pat', GITHUB_WORKSPACE: WS, STEP_OUTCOME: 'success', EXEC_FILE: join(WS, 'no-existe.json') }, globales: { fetch } });
  } finally { rmSync(WS, { recursive: true, force: true }); }
  const marca = posts.find((p) => /\/issues\/7\/comments$/.test(p.url) && /reviewer-lgtm-sha/.test(p.body?.body ?? ''));
  const sha = /<!-- reviewer-lgtm-sha: ([0-9a-f]{40}) -->/.exec(marca?.body?.body ?? '')?.[1];
  const lgtm = posts.some((p) => /\/issues\/7\/labels$/.test(p.url) && p.body?.labels?.includes('lgtm'));
  return { sha, lgtm, avisos };
}
{
  const outB = (await correrHead('review')).head;
  const a = await correrPost({ payload: A, headSha: outB });
  ok(a.sha === B && a.lgtm, `(a) LGTM con payload A y head real B ⇒ \`reviewer-lgtm-sha\` sobre B y label lgtm (sha=${a.sha})`);
  const outA = (await correrHead('review', { real: A })).head;
  const c = await correrPost({ payload: A, headSha: outA });
  ok(c.sha === A && c.lgtm, '(c) payload y real iguales ⇒ marcador sobre A, como hoy');
  const v = await correrPost({ payload: A, headSha: '' });
  ok(!v.sha && !v.lgtm && v.avisos.some((m) => /AP-162/.test(m)), 'post-step sin head resuelto ⇒ no materializa (aviso), ni marcador ni lgtm');
}

if (fallos.length) {
  for (const x of fallos) console.error(`✗ check-reviewer-head: ${x}`);
  process.exit(1);
}
console.log(`check-reviewer-head verde: ${casos} casos (head real del Reviewer, AP-162).`);
