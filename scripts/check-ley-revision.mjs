#!/usr/bin/env node
// check-ley-revision — banco del revisor de ley y del camino `ley` de merge
// (AP-152, central#470, ruling mensual 2026-12-01 posición 31, «470a»).
//
// Parte 1 — el módulo REAL `vendored/scripts/ley-revision.cjs`, casos del § 6 del
//   ruling: veredicto→labels por nivel y ronda (a)–(c); ronda 3 de N2 ⇒
//   `human-needed` sin `stalled` (c); sin veredicto ⇒ fail-open (d); condiciones
//   de merge (e)–(n); el guard (o).
// Parte 2 — steps EMBEBIDOS reales de `reviewer.yml` (cargador de AP-105): la
//   costura del gate del job `review` (`ley:*` + clave ⇒ no convoca; `ley:*` sin
//   clave ⇒ convoca como hoy) (p)–(r), el gate del job `ley-revision` (s) y su
//   post-step (t)–(v). Se ejercita a sí misma: el gate sin la rama de ley tiene
//   que dar (p) en rojo.
// Parte 3 — step EMBEBIDO real «Evaluar y mergear» de `epic-merge.yml` sobre un
//   mundo en memoria: el camino `ley` mergea, bloquea con marcador una vez por
//   head, respeta `estado:esperando-architect` y no aplica sin clave (w)–(z).
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync, mkdtempSync, symlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { createRequire } from 'module';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const LR = require(resolve('vendored/scripts/ley-revision.cjs'));

let fallos = 0, n = 0;
const check = (ok, msg) => { n++; if (!ok || process.env.LEY_REVISION_VERBOSE) console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };

const sha = (c) => c.repeat(40);
const A = sha('a'), B = sha('b');
const T = (min) => new Date(Date.parse('2026-12-01T12:00:00Z') + min * 60000).toISOString();
let nid = 1;
const com = (body, min = 0, assoc = 'OWNER') => ({ id: nid++, body, author_association: assoc, created_at: T(min), user: { login: assoc === 'NONE' ? 'claude[bot]' : 'talfarouriarte-cloud' } });
const ver = (v, s, min = 0, assoc, ronda = 1) => com(`<!-- ley-revision: ${v} ronda=${ronda} sha=${s} -->\n\n**Revisor de ley** — ${v}.`, min, assoc);
const CFG = { dir: 'docs/decisions/ley', desde: 374, guardCheck: 'registro' };
const DOCS = [{ filename: 'docs/decisions/adr/ADR-380.md' }, { filename: 'docs/decisions/ley/temas/motor.md' }];
const pushEn = (min) => ({ event: 'committed', committer: { date: T(min) } });
const labelEn = (name, min) => ({ event: 'labeled', label: { name }, created_at: T(min) });

// ── Parte 1: módulo ───────────────────────────────────────────────────────────
{
  const ps = (labels, comments, headSha = A, desde = T(-1)) => LR.decidirPostStep({ labels, comments, headSha, desde });
  const a = ps(['ley:n2', LR.REV.pendiente], [ver('lgtm', A, 1)]);
  check(a.veredicto === 'lgtm' && a.poner.join() === LR.REV.lgtm && a.quitar.includes(LR.REV.pendiente) && !a.failOpen && !a.comentario,
    '(a) veredicto lgtm ⇒ +ley-revision:lgtm, −pendiente, sin comentario');
  const b = ps(['ley:n1'], [ver('hallazgos', A, 1)]);
  check(b.poner.join() === LR.REV.hallazgos && !b.humanNeeded && b.quitar.includes(LR.REV.pendiente), '(b) N1 con hallazgos ⇒ ley-revision:hallazgos (una pasada), sin human-needed');
  const b3 = ps(['ley:n1'], [ver('hallazgos', A, -30), ver('hallazgos', A, -20), ver('hallazgos', A, 1)]);
  check(!b3.humanNeeded && b3.poner.join() === LR.REV.hallazgos, '(b) N1 nunca escala por rondas');
  const c1 = ps(['ley:n2'], [ver('hallazgos', A, 1)]);
  check(c1.ronda === 1 && c1.poner.join() === LR.REV.hallazgos && !c1.humanNeeded, '(c) N2 ronda 1 con hallazgos ⇒ hallazgos');
  const c3 = ps(['ley:n2'], [ver('hallazgos', B, -30), ver('hallazgos', B, -20), ver('hallazgos', A, 1)]);
  check(c3.ronda === 3 && c3.humanNeeded && c3.poner.includes('human-needed') && !c3.poner.includes('stalled') && /ronda 3/.test(c3.comentario || ''),
    '(c) N2 ronda 3 con hallazgos ⇒ human-needed, sin stalled, con aviso');
  const c3l = ps(['ley:n2'], [ver('hallazgos', B, -30), ver('hallazgos', B, -20), ver('lgtm', A, 1)]);
  check(c3l.veredicto === 'lgtm' && !c3l.humanNeeded, '(c) N2 ronda 3 en lgtm ⇒ lgtm');
  const d = ps(['ley:n2', LR.REV.pendiente], []);
  check(d.failOpen && d.poner.join() === LR.REV.lgtm && /^<!-- ley-revision-no-realizada -->$/m.test(d.comentario) && /^<!-- ley-revision-no-realizada-sha: a{40} -->$/m.test(d.comentario),
    '(d) sin veredicto ⇒ fail-open: lgtm + `<!-- ley-revision-no-realizada -->` (literal del ruling) + línea con el SHA');
  check(ps(['ley:n2'], [ver('lgtm', B, 1)]).failOpen, '(d) veredicto sobre otro SHA que el del evento ⇒ no es el de este job (fail-open)');
  check(ps(['ley:n2'], [ver('lgtm', A, -5)]).failOpen, '(d) veredicto anterior a la convocatoria ⇒ no cuenta (fail-open)');
  check(ps(['ley:n2'], [ver('lgtm', A, 1, 'NONE')]).failOpen, '(d) veredicto de autor sin confianza ⇒ no cuenta');
  check(ps(['ley:n2'], [com(`Cito la cabecera:\n<!-- ley-revision: lgtm sha=${A} -->`, 1)]).failOpen, '(d) cabecera fuera de la primera línea ⇒ no cuenta');
  check(LR.veredictoDe(`\n  <!-- ley-revision: hallazgos ronda=1 sha=${A} -->\nresto`).veredicto === 'hallazgos', '(d) líneas en blanco antes de la cabecera: vale');
  const lit = LR.veredictoDe(`<!-- ley-revision: lgtm ronda=2 sha=${A} -->`);
  check(lit && lit.veredicto === 'lgtm' && lit.ronda === 2 && lit.sha === A, '(d) cabecera literal del ruling `lgtm|hallazgos ronda=N sha=<sha40>` casa');
  check(ps(['ley:n2'], [ver('hallazgos', B, -30), ver('hallazgos', A, 1, 'OWNER', 3)]).ronda === 2, '(c) la ronda que decide es la del hilo, no la declarada');
  check(LR.rondaSiguiente([ver('hallazgos', B, -30), com(LR.textoFailOpen(B), -25), ver('hallazgos', B, -20)]) === 3, '(c) `rondaSiguiente`: veredictos reales + 1 (el fail-open no es ronda)');
  check(!LR.veredictos([com(`<!-- ley-revision-no-realizada-sha: ${A} -->`)]).length && !LR.veredictos([com('<!-- ley-revision-no-realizada -->')]).length,
    '(m) el fail-open solo cuenta con sus dos líneas');

  const base = { cfgLey: CFG, trigger: LR.REV.lgtm, labels: ['ley:n2', LR.REV.lgtm], pausaCola: false, baseRef: 'develop', defaultBranch: 'develop',
    ficheros: DOCS, comments: [ver('lgtm', A, 1)], headSha: A, eventos: [pushEn(-10), labelEn(LR.REV.lgtm, 2)], guard: 'success' };
  const m = (o) => LR.decidirMerge({ ...base, ...o });
  check(m({}).accion === 'merge', '(e0) N2 + lgtm sobre el head vivo + guard verde ⇒ merge');
  const e = m({ headSha: B });
  check(e.accion === 'bloqueado' && /lgtm sobre otro head/.test(e.motivo), '(e) lgtm con sha=A y head vivo B ⇒ no, bloqueado («lgtm sobre otro head»)');
  check(m({ comments: [ver('lgtm', A, 1), ver('hallazgos', A, 3)] }).accion === 'bloqueado', '(e) último veredicto hallazgos ⇒ no');
  const f = m({ ficheros: [...DOCS, { filename: 'src/motor.ts' }] });
  check(f.accion === 'bloqueado' && /no lleva código/.test(f.motivo) && /src\/motor\.ts/.test(f.motivo), '(f) código en el diff ⇒ no («un PR de ley no lleva código»)');
  check(m({ ficheros: [{ filename: 'docs/decisions.md' }, { filename: 'decisions.md' }] }).accion === 'merge', '(f) `decisions.md` cuenta como registro');
  check(m({ ficheros: [{ filename: 'docs/decisions/ley/x.md', previous_filename: 'src/x.md' }] }).accion === 'bloqueado', '(f) renombrado desde código ⇒ no');
  check(m({ guard: 'rojo' }).accion === 'bloqueado' && m({ guard: 'ausente' }).accion === 'bloqueado' && m({ guard: 'vencido' }).accion === 'bloqueado',
    '(g) guard rojo, ausente o vencido ⇒ no, bloqueado');
  check(LR.yaBloqueado([com(LR.textoBloqueo(A, 'x'))], A) && !LR.yaBloqueado([com(LR.textoBloqueo(A, 'x'))], B) && !LR.yaBloqueado([com(LR.textoBloqueo(A, 'x'), 0, 'NONE')], A),
    '(g) un `ley-merge-bloqueado` por head (de confianza)');
  const h = m({ labels: ['ley:n2', LR.REV.lgtm, 'estado:esperando-architect'] });
  check(h.accion === 'hold' && /esperando-architect/.test(h.motivo), '(h) `estado:esperando-architect` presente ⇒ no (AP-136 § 4)');
  check(m({ labels: ['ley:n2', LR.REV.lgtm, 'pause-agents'] }).accion === 'hold' && m({ labels: ['ley:n2', LR.REV.lgtm, 'human-needed'] }).accion === 'hold' && m({ pausaCola: true }).accion === 'hold',
    '(h) pause-agents, human-needed y pausa-cola ⇒ no');
  const n0 = { trigger: 'ley:n0', labels: ['ley:n0'], comments: [] };
  check(m({ ...n0, eventos: [labelEn('ley:n0', -20), pushEn(-10)] }).accion === 'bloqueado', '(i) ley:n0 anterior al último push ⇒ no');
  check(m({ ...n0, eventos: [pushEn(-10), labelEn('ley:n0', -8), { event: 'head_ref_force_pushed', created_at: T(-5) }] }).accion === 'bloqueado',
    '(i) force-push posterior a la label ⇒ no');
  check(m({ ...n0, eventos: [pushEn(-10), labelEn('ley:n0', 1)] }).accion === 'merge', '(j) N0 + label posterior al push + guard verde ⇒ merge');
  check(m({ ...n0, eventos: [pushEn(-10), labelEn('ley:n0', 1)], pushHead: T(3) }).accion === 'bloqueado',
    '(i) commit local anterior a la label pero pusheado después (primer run del head posterior) ⇒ no');
  check(m({ ...n0, eventos: [pushEn(-10), labelEn('ley:n0', 1)], pushHead: T(-9) }).accion === 'merge', '(i) primer run del head anterior a la label ⇒ merge');
  check(m({ ...n0, eventos: [pushEn(-10), labelEn('ley:n0', 1)], guard: 'rojo' }).accion === 'bloqueado', '(j) N0 con guard rojo ⇒ no');
  const n1 = { trigger: LR.REV.corregido, labels: ['ley:n1', LR.REV.corregido, LR.REV.hallazgos], comments: [ver('hallazgos', A, -30)] };
  check(m({ ...n1, eventos: [pushEn(-10), labelEn(LR.REV.corregido, 1)] }).accion === 'merge', '(k) N1 + corregido posterior al push ⇒ merge (una sola pasada)');
  check(m({ ...n1, eventos: [labelEn(LR.REV.corregido, -20), pushEn(-10)] }).accion === 'bloqueado', '(k) N1 + corregido anterior al push ⇒ no');
  check(m({ ...n1, labels: ['ley:n2', LR.REV.corregido], eventos: [pushEn(-10), labelEn(LR.REV.corregido, 1)] }).accion === 'bloqueado', '(k) corregido en N2 ⇒ no (N2 vuelve a revisión)');
  check(m({ cfgLey: null }).accion === 'no-aplica', '(l) sin clave ley ⇒ no aplica');
  check(m({ baseRef: 'feature' }).accion === 'no-aplica' && m({ trigger: 'lgtm' }).accion === 'no-aplica', '(l) otra base u otra label ⇒ no aplica');
  check(m({ comments: [com(LR.textoFailOpen(A), 1)] }).accion === 'merge', '(m) fail-open `ley-revision-no-realizada: A` cuenta como lgtm sobre A');
  check(m({ comments: [com(LR.textoFailOpen(B), 1)] }).accion === 'bloqueado', '(m) fail-open sobre otro head ⇒ no');
  check(m({ labels: ['ley:n1', 'ley:n2', LR.REV.lgtm] }).accion === 'bloqueado', '(n) dos niveles ⇒ no (ambiguo)');
  check(m({ guard: 'en-curso' }).accion === 'esperar-guard', '(o) guard en curso ⇒ sondeo');
  const jobs = [{ name: 'registro', status: 'completed', conclusion: 'failure', started_at: T(-10) }, { name: 'registro', status: 'completed', conclusion: 'success', started_at: T(-1) }];
  check(LR.estadoGuard(jobs, 'registro') === 'success', '(o) el job más reciente manda');
  check(LR.estadoGuard([{ name: 'call / registro', status: 'in_progress', started_at: T(0) }], 'registro') === 'en-curso', '(o) `<llamante> / registro` y en curso');
  check(LR.estadoGuard([{ name: 'registros', status: 'completed', conclusion: 'success' }], 'registro') === 'ausente', '(o) nombre distinto ⇒ ausente');
  check(LR.estadoGuard([{ name: 'registro', status: 'completed', conclusion: 'skipped' }], 'registro') === 'rojo', '(o) skipped no es verde');
  check(LR.cfgLeyDe('{"layout":"dir"}') === null && LR.cfgLeyDe('{"ley":{"dir":"docs/decisions/ley/","desde":374}}').guardCheck === 'registro'
    && LR.cfgLeyDe('{"ley":{"dir":"x","desde":1,"guardCheck":"guard"}}').guardCheck === 'guard', '(o) `guardCheck` por defecto `registro`');
}

// ── Parte 2: steps reales de reviewer.yml ─────────────────────────────────────
const RV = yaml.load(readFileSync('.github/workflows/reviewer.yml', 'utf8'));
const stepDe = (job, pred, nombre) => {
  const st = (RV.jobs[job]?.steps || []).find(pred);
  if (!st) { console.error(`CHECK-LEY-REVISION ROJO: step ${nombre} no encontrado`); process.exit(1); }
  return st;
};
const gateReviewSrc = stepDe('review', (s) => s.id === 'gate', 'review/gate').with.script;
const gateLeySrc = stepDe('ley-revision', (s) => s.id === 'gate', 'ley-revision/gate').with.script;
const postLeySrc = stepDe('ley-revision', (s) => /^Materializar el veredicto del revisor de ley/.test(s.name || ''), 'ley-revision/post').with.script;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const repos = (cfg, lecturas) => ({ getContent: async (p) => {
  lecturas.push(p.ref);
  if (cfg === 'error') { const e = new Error('boom'); e.status = 500; throw e; }
  if (!cfg) { const e = new Error('Not Found'); e.status = 404; throw e; }
  return { data: { content: b64(cfg) } };
} });
const coreDe = (w) => ({ notice() {}, info() {}, warning: (m) => w.avisos.push(m), setOutput: (k, v) => { w.outputs[k] = v; } });
const CFG_RAW = { layout: 'dir', ley: { dir: 'docs/decisions/ley', desde: 374 } };

async function gateReview(src, { labels, cfg, action = 'ready_for_review' }) {
  const w = { outputs: {}, avisos: [], lecturas: [] };
  const github = { rest: { repos: repos(cfg, w.lecturas), issues: { removeLabel: async () => {}, listComments: async () => ({ data: [] }), createComment: async () => {} } }, paginate: async (fn, p) => (await fn(p)).data };
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { action, sender: { login: 'talfarouriarte-cloud' },
    pull_request: { number: 7, draft: false, labels: labels.map((name) => ({ name })), base: { ref: 'develop' }, user: { login: 'claude[bot]', type: 'Bot' }, head: { ref: 'claude/issue-1-x', sha: A, repo: { full_name: 'o/r' } } } } };
  await cargarStep(src, 'review/gate')({ github, context, core: coreDe(w) }, { env: { AGENT_BRANCH_PREFIX: 'claude/' } });
  return w;
}
{
  const p = await gateReview(gateReviewSrc, { labels: ['ley:n1'], cfg: CFG_RAW });
  check(p.outputs.run === 'false' && p.lecturas.join() === 'develop', '(p) PR `ley:n1` + clave ley en la base ⇒ el Reviewer de código no convoca');
  const q = await gateReview(gateReviewSrc, { labels: ['ley:n2'], cfg: { layout: 'dir' } });
  check(q.outputs.run === 'true', '(q) PR `ley:n2` sin clave ley ⇒ convoca como hoy');
  const q2 = await gateReview(gateReviewSrc, { labels: ['ley:n0'], cfg: 'error' });
  check(q2.outputs.run === 'true' && q2.avisos.length === 1, '(q) config ilegible ⇒ convoca como hoy, con aviso');
  const r = await gateReview(gateReviewSrc, { labels: ['epica'], cfg: CFG_RAW });
  check(r.outputs.run === 'true' && r.lecturas.length === 0, '(r) sin label `ley:*` ⇒ ni lee la config (wmcb y el central no cambian)');
  // Autoejercicio: sin la rama de ley, (p) tiene que salir rojo.
  const sinRama = gateReviewSrc.replace(/\} else if \(prDeLey\) \{[\s\S]*?(?=\} else if \(labels\.includes\('estado:esperando-architect'\)\))/, '');
  const p2 = await gateReview(sinRama, { labels: ['ley:n1'], cfg: CFG_RAW });
  check(sinRama !== gateReviewSrc && p2.outputs.run === 'true', '(p) autoejercicio: el gate sin la rama de ley convoca (el caso (p) la detecta)');
  check(gateReviewSrc.indexOf("labels.includes('pause-agents')") < gateReviewSrc.indexOf('} else if (prDeLey)')
    && gateReviewSrc.indexOf('} else if (prDeLey)') < gateReviewSrc.indexOf('} else if (pr.draft)'), '(r) costura: orden fork → pause-agents → ley → … → draft');
}
async function gateLey({ labels = ['ley:n2', LR.REV.pendiente], cfg = CFG_RAW, draft = true, comments = [] } = {}) {
  const w = { outputs: {}, avisos: [], lecturas: [] };
  const github = { rest: { repos: repos(cfg, w.lecturas), issues: { listComments: async () => ({ data: comments }) } }, paginate: async (fn, p) => (await fn(p)).data };
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { action: 'labeled', label: { name: LR.REV.pendiente },
    pull_request: { number: 7, draft, updated_at: T(0), labels: labels.map((name) => ({ name })), base: { ref: 'develop' }, head: { sha: A, repo: { full_name: 'o/r' } } } } };
  await cargarStep(gateLeySrc, 'ley-revision/gate')({ github, context, core: coreDe(w) });
  return w;
}
{
  const s = await gateLey();
  check(s.outputs.run === 'true' && s.outputs.ley_dir === 'docs/decisions/ley' && s.outputs.desde === T(0) && s.outputs.ronda === '1', '(s) `ley-revision:pendiente` con clave, en draft ⇒ corre (sin guard de draft), ronda 1');
  const hilo = [ver('hallazgos', B, -30), com(LR.textoFailOpen(B), -25), ver('lgtm', B, -20, 'NONE'), com(`Cito <!-- ley-revision: lgtm ronda=1 sha=${A} -->`, -10), ver('hallazgos', B, -5)];
  check((await gateLey({ comments: hilo })).outputs.ronda === String(LR.rondaSiguiente(hilo)) && LR.rondaSiguiente(hilo) === 3, '(s) la ronda del gate (copia inline) es la de `rondaSiguiente`');
  check((await gateLey({ cfg: { layout: 'dir' } })).outputs.run === 'false', '(s) sin clave ley ⇒ no corre');
  check((await gateLey({ labels: ['ley:n2', 'human-needed'] })).outputs.run === 'false', '(s) human-needed ⇒ no corre');
  const job = RV.jobs['ley-revision'];
  check(/ley-revision:pendiente/.test(job.if) && !/draft/.test(job.if), '(s) prefiltro: solo `labeled` de `ley-revision:pendiente`, sin draft');
  check(!/ley-revision/.test(String(RV.jobs.review.if)), '(s) el job `review` no escucha `ley-revision:pendiente`');
  const run = job.steps.find((x) => x.id === 'revisor');
  check(run.with.prompt.includes('<!-- ley-revision: lgtm ronda=${{ steps.gate.outputs.ronda }} sha=${{ github.event.pull_request.head.sha }} -->') && !/gh issue view/.test(run.with.claude_args),
    '(s) el prompt inyecta la ronda y el SHA del evento en la cabecera literal; sin `gh issue view`');
}
async function postLey({ labels, comments, sinModulo = false }) {
  const w = { fetches: [], comentarios: [...comments] };
  const fetch = async (url, o) => { w.fetches.push(`${o.method} ${url.replace('https://api.github.com/repos/o/r', '')}${o.body ? ' ' + o.body : ''}`); return { ok: true, status: 200 }; };
  const github = { rest: { pulls: { get: async () => ({ data: { labels: labels.map((name) => ({ name })) } }) }, issues: { listComments: async () => ({ data: w.comentarios }) } },
    paginate: async (fn, p) => (await fn(p)).data };
  const WS = mkdtempSync(join(tmpdir(), 'ley-rev-'));
  if (!sinModulo) symlinkSync(resolve('.'), join(WS, '.ley-central'));
  const context = { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 7 } } };
  await cargarStep(postLeySrc, 'ley-revision/post')({ github, context, core: { notice() {}, info() {}, warning() {} } },
    { env: { GITHUB_WORKSPACE: WS, ARM_PAT: 'pat', HEAD_SHA: A, DESDE: T(-1) }, globales: { fetch } });
  return w;
}
{
  const t = await postLey({ labels: ['ley:n2', LR.REV.pendiente], comments: [ver('lgtm', A, 1)] });
  check(t.fetches.join('|') === `DELETE /issues/7/labels/${encodeURIComponent(LR.REV.pendiente)}|POST /issues/7/labels {"labels":["${LR.REV.lgtm}"]}`,
    '(t) post-step real: lgtm ⇒ quita pendiente y pone `ley-revision:lgtm` por PAT');
  const u = await postLey({ labels: ['ley:n2', LR.REV.pendiente], comments: [] });
  check(/^POST \/issues\/7\/comments .*ley-revision-no-realizada/.test(u.fetches[0]) && /POST \/issues\/7\/labels .*ley-revision:lgtm/.test(u.fetches.at(-1)),
    '(u) post-step real: sin veredicto ⇒ comentario fail-open ANTES de la label (el `labeled` ya encuentra el marcador)');
  const v = await postLey({ labels: ['ley:n2', LR.REV.lgtm, LR.REV.pendiente], comments: [ver('hallazgos', B, -30), ver('hallazgos', B, -20), ver('hallazgos', A, 1)] });
  check(v.fetches.some((f) => /labels .*human-needed/.test(f)) && v.fetches.some((f) => f === `DELETE /issues/7/labels/${encodeURIComponent(LR.REV.lgtm)}`) && !v.fetches.some((f) => /\/labels.*stalled/.test(f)),
    '(v) post-step real: ronda 3 de N2 ⇒ human-needed, quita lgtm, sin stalled');
  const v2 = await postLey({ labels: ['ley:n2', LR.REV.lgtm, LR.REV.pendiente], comments: [ver('lgtm', A, 1)] });
  const iDel = v2.fetches.indexOf(`DELETE /issues/7/labels/${encodeURIComponent(LR.REV.lgtm)}`);
  check(iDel >= 0 && iDel < v2.fetches.findIndex((f) => /^POST \/issues\/7\/labels/.test(f)), '(v) lgtm ya puesta ⇒ remove+add (el `labeled` llega a epic-merge)');
  const sm = await postLey({ labels: ['ley:n2', LR.REV.pendiente], comments: [ver('lgtm', A, 1)], sinModulo: true });
  check(sm.fetches.some((f) => f === `DELETE /issues/7/labels/${encodeURIComponent(LR.REV.pendiente)}`) && sm.fetches.some((f) => /^POST \/issues\/7\/comments/.test(f))
    && !sm.fetches.some((f) => /^POST \/issues\/7\/labels/.test(f)), '(v) sin módulo ⇒ retira pendiente y avisa, sin label de merge');
}

// ── Parte 3: step real «Evaluar y mergear» de epic-merge.yml ──────────────────
const EM = yaml.load(readFileSync('.github/workflows/epic-merge.yml', 'utf8'));
const emSrc = Object.values(EM.jobs).flatMap((j) => j.steps || []).find((s) => s.name === 'Evaluar y mergear').with.script;
const epicMerge = cargarStep(emSrc, 'epic-merge');
const WSE = mkdtempSync(join(tmpdir(), 'ley-em-'));
symlinkSync(resolve('.'), join(WSE, '.epic-merge-central'));
function mundo({ labels, comments = [], ficheros = DOCS, eventos, jobs, cfg = CFG_RAW, draft = true, head = A, runAt = T(-10) }) {
  const w = { labels: [...labels], comentarios: [...comments], merges: [], añadidas: [], ready: 0, borradas: [] };
  const pr = () => ({ number: 7, state: 'open', merged: false, draft, title: 'ADR-380 · regla X', node_id: 'PR_7', base: { ref: 'develop' },
    head: { ref: 'architect/adr-380', sha: head }, labels: w.labels.map((name) => ({ name })) });
  w.pr = pr;
  w.github = {
    rest: {
      repos: { ...repos(cfg, []), createCommitStatus: async () => ({}) },
      pulls: {
        get: async () => ({ data: pr() }),
        listFiles: async () => ({ data: ficheros }),
        merge: async (p) => { w.merges.push(p); return { data: { merged: true } }; },
        list: async () => ({ data: [] }),
      },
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
      actions: {
        listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: [{ id: 1, created_at: runAt }] } }),
        listJobsForWorkflowRun: async () => ({ data: { jobs } }),
      },
      git: { deleteRef: async (p) => { w.borradas.push(p.ref); } },
      users: { getAuthenticated: async () => ({ data: { login: 'talfarouriarte-cloud' } }) },
    },
    graphql: async () => { w.ready++; return {}; },
    paginate: async (fn, p) => (await fn(p)).data,
  };
  return w;
}
// La rama por defecto sale del payload (`develop`); el input queda en `main`, como
// en el stub, para probar que no decide (nit 🟡 1 del Reviewer).
async function correr(w, trigger, ramaDefecto = 'develop') {
  await epicMerge({ github: w.github, context: { repo: { owner: 'o', repo: 'r' }, runId: 1, eventName: 'pull_request',
    payload: { action: 'labeled', label: { name: trigger }, pull_request: w.pr(), repository: { default_branch: ramaDefecto } } }, core: { notice() {}, info() {}, warning() {}, setFailed() {} } },
  { env: { GITHUB_WORKSPACE: WSE, IN_AUTOMERGE: 'true', IN_EPIC_LABEL: 'epica', IN_CI_WORKFLOW_NAME: 'CI', STATUS_TOKEN: 'job', IN_LOOSE_AUDIT: 'false',
    IN_PARTIAL_ROUND_CAP: '3', IN_PARTIAL_LIFETIME_CAP: '6', IN_DEFAULT_BRANCH: 'main' }, globales: { fetch: async () => ({ ok: true, status: 201, json: async () => ({}) }) } });
}
const GUARD_OK = [{ name: 'registro', status: 'completed', conclusion: 'success', started_at: T(-1) }];
{
  const w = mundo({ labels: ['ley:n2', LR.REV.lgtm], comments: [ver('lgtm', A, 1)], eventos: [pushEn(-10)], jobs: GUARD_OK });
  await correr(w, LR.REV.lgtm);
  check(w.merges.length === 1 && w.merges[0].sha === A && w.merges[0].merge_method === 'squash' && w.merges[0].commit_title === 'ADR-380 · regla X (#7)' && w.ready === 1,
    '(w) step real: N2 + lgtm sobre el head + guard `registro` verde ⇒ markReady + merge squash con el título del PR, fijando el SHA');
  check(w.añadidas.length === 0, '(w) el camino ley no pone labels');
}
{
  const w = mundo({ labels: ['ley:n2', LR.REV.lgtm], comments: [ver('lgtm', B, 1)], eventos: [pushEn(-10)], jobs: GUARD_OK });
  await correr(w, LR.REV.lgtm);
  const marcas = () => w.comentarios.filter((c) => c.body.includes(LR.marcaBloqueo(A))).length;
  check(w.merges.length === 0 && marcas() === 1 && w.añadidas.length === 0, '(x) step real: lgtm sobre otro head ⇒ no mergea, `ley-merge-bloqueado: <head>`, sin labels');
  await correr(w, LR.REV.lgtm);
  check(marcas() === 1, '(x) segundo intento sobre el mismo head ⇒ no repite el marcador');
}
{
  const w = mundo({ labels: ['ley:n0'], eventos: [pushEn(-10), labelEn('ley:n0', 1)], jobs: [{ name: 'registro', status: 'completed', conclusion: 'failure', started_at: T(-1) }] });
  await correr(w, 'ley:n0');
  check(w.merges.length === 0 && w.comentarios.some((c) => c.body.includes(LR.marcaBloqueo(A)) && /guard `registro` rojo/.test(c.body)), '(x) step real: N0 con guard rojo ⇒ bloqueado');
}
{
  const w = mundo({ labels: ['ley:n1', LR.REV.corregido, 'estado:esperando-architect'], eventos: [pushEn(-10), labelEn(LR.REV.corregido, 1)], jobs: GUARD_OK });
  await correr(w, LR.REV.corregido);
  check(w.merges.length === 0 && !w.comentarios.some((c) => c.body.includes('ley-merge-bloqueado')), '(y) step real: `estado:esperando-architect` ⇒ no mergea ni marca (AP-136 § 4)');
}
{
  const w = mundo({ labels: ['ley:n1', LR.REV.corregido], eventos: [pushEn(-10), labelEn(LR.REV.corregido, 1)], jobs: GUARD_OK, cfg: { layout: 'dir' } });
  await correr(w, LR.REV.corregido);
  check(w.merges.length === 0 && w.comentarios.length === 0, '(z) step real: sin clave ley ⇒ no aplica, sin rastro');
  const w2 = mundo({ labels: ['ley:n1', LR.REV.corregido], eventos: [pushEn(-10), labelEn(LR.REV.corregido, 1)], jobs: GUARD_OK });
  await correr(w2, LR.REV.corregido);
  check(w2.merges.length === 1, '(z) step real: N1 + corregido + guard verde ⇒ merge');
  const w3 = mundo({ labels: ['ley:n0'], eventos: [pushEn(-10), labelEn('ley:n0', 1)], jobs: GUARD_OK, ficheros: [...DOCS, { filename: 'src/a.ts' }] });
  await correr(w3, 'ley:n0');
  check(w3.merges.length === 0 && w3.comentarios.some((c) => /no lleva código/.test(c.body)), '(z) step real: código en el diff ⇒ no mergea y lo comenta');
  const w4 = mundo({ labels: ['ley:n0'], eventos: [pushEn(-10), labelEn('ley:n0', 1)], jobs: GUARD_OK, runAt: T(3) });
  await correr(w4, 'ley:n0');
  check(w4.merges.length === 0 && w4.comentarios.some((c) => /anterior al último push/.test(c.body)), '(z) step real: el primer run del head es posterior a la label ⇒ no mergea');
  const w5 = mundo({ labels: ['ley:n0'], eventos: [pushEn(-10), labelEn('ley:n0', 1)], jobs: GUARD_OK });
  await correr(w5, 'ley:n0', 'main');
  check(w5.merges.length === 0 && w5.comentarios.some((c) => /no es la rama por defecto `main`/.test(c.body)), '(z) step real: con clave ley y PR contra otra rama que la por defecto del repo ⇒ no mergea y deja diag (no sale mudo)');
}
const disp = emSrc.match(/function esDisparadorLey\(nombre\) \{ return \[([^\]]+)\]/);
check(!!disp && disp[1].replace(/['\s]/g, '').split(',').sort().join() === [...LR.DISPARADORES_MERGE].sort().join(), 'costura: los disparadores del step son los del módulo');

if (fallos) { console.error(`CHECK-LEY-REVISION ROJO: ${fallos} de ${n} caso(s) fallan.`); process.exit(1); }
console.log(`check-ley-revision verde: ${n} casos (módulo ley-revision.cjs, gates y post-step de reviewer.yml, camino ley de epic-merge.yml; AP-152).`);
