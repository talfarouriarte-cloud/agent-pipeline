#!/usr/bin/env node
// check-reconvoca-residual — banco del post-step «Re-convocar al Reviewer tras el
// push residual (AP-177)» de claude-code.yml (central#541, ruling mensual
// 2026-12-23, posición 56).
//
// En contexto issue, el `gh pr ready` de la sesión convocaba al Reviewer sobre un
// head al que le faltaba el commit de `.github/workflows/**` que empuja después el
// step `rescate`; su `lgtm` no valía para el head final (PRs #538 y #540). Casos
// del ruling (punto 5):
//  (j) contexto issue, `empujo` y `pr_previo`, PR no draft, sin escalada ⇒ `DELETE`
//      + `POST` de `needs-review` con el PAT y marcador con el SHA;
//  (k) PR en draft; (l) `empujo=false`; (m) marcador ya presente con ese SHA;
//  (n) `wip=true`; (o) contexto PR; (p) `pr_previo=false` ⇒ ninguna escritura;
//  (q) escalada fresca del Creator ⇒ ninguna escritura y `core.notice` (AP-136 §3);
//  (r) el módulo de escalada no carga ⇒ ninguna (fail-closed);
//  (s) costura de orden: después de open-review-failsafe y antes de creator-escalated.
// Más: el `if:` del step; open-review-failsafe ya convocó en el job (t) ⇒ ninguna;
// `stalled` en el PR ⇒ ninguna; fallo de la API (u) ⇒ `core.warning` sin lanzar;
// head vacío (v) ⇒ ninguna; el rescate expone los outputs.
// Ejecuta el script EMBEBIDO real con el cargador compartido. Cuelga del piggyback
// de check-embedded-js.
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const NAME = 'Re-convocar al Reviewer tras el push residual (AP-177)';
const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
const all = Object.values(wf.jobs || {}).flatMap(j => j.steps || []);
const step = all.find(s => s.name === NAME);
if (!step) { console.error(`CHECK-RECONVOCA-RESIDUAL ROJO: step «${NAME}» no encontrado en claude-code.yml`); process.exit(1); }
const run = cargarStep(step.with.script, 'reconvoca-residual');

let fails = 0;
const check = (ok, msg, w) => {
  console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`);
  if (!ok) { fails++; if (w) console.log('       ', JSON.stringify({ writes: w.writes, comments: w.comments, notices: w.notices, warnings: w.warnings, threw: w.threw?.message })); }
};

// (s) Costura de orden y `if:`.
{
  const i = all.indexOf(step);
  const orf = all.findIndex(s => s.name === 'Materializar review en la apertura del PR (open-review-failsafe)');
  const esc = all.findIndex(s => s.name === 'Materializar escalada del Creator con PR abierto (creator-escalated)');
  const resc = all.findIndex(s => s.id === 'rescate');
  check(resc >= 0 && orf >= 0 && esc >= 0 && resc < orf && i === orf + 1 && i < esc, `(s) el step va justo después de open-review-failsafe y antes de creator-escalated (rescate=${resc}, orf=${orf}, step=${i}, escalated=${esc})`);
  const cond = step.if || '';
  check(/steps\.rescate\.outputs\.empujo == 'true'/.test(cond) && /steps\.rescate\.outputs\.pr_previo == 'true'/.test(cond)
    && /steps\.rescate\.outputs\.wip != 'true'/.test(cond) && /!github\.event\.issue\.pull_request/.test(cond) && !/pull_request_review/.test(cond),
    '(s) `if:` = contexto issue + empujo + pr_previo + sin WIP');
  check(step['continue-on-error'] === true && /secrets\.REVIEWER_GITHUB_TOKEN/.test(step.env?.ARM_PAT || ''), '(s) continue-on-error y PAT = REVIEWER_GITHUB_TOKEN');
  check(/steps\.open_review_failsafe\.outputs\.convoco/.test(step.env?.ORF_CONVOCO || '') && all[orf].id === 'open_review_failsafe'
    && /core\.setOutput\('convoco', 'true'\)/.test(all[orf].with.script), '(s) cede ante open-review-failsafe del mismo job (output `convoco`)');
  const r = all[resc].run;
  check(/echo "empujo=true"/.test(r) && /echo "head=\$NEW_HEAD"/.test(r) && /echo "pr_previo=true"/.test(r), '(s) el rescate expone `empujo`, `head` y `pr_previo`');
}

const SHA = 'a153d3a0000000000000000000000000000000ff';
const OLD = '7f61c22000000000000000000000000000000000';
const PR = { number: 50, state: 'open', draft: false, created_at: '2026-12-23T21:40:00Z', labels: [], head: { ref: 'claude/issue-40-x', sha: SHA } };
const bot = (body, created_at = '2026-12-23T21:55:00Z') => ({ user: { login: 'claude[bot]' }, body, created_at });

// Workspace con el módulo de escalada REAL injertado como en el runner.
const ws = mkdtempSync(join(tmpdir(), 'reconvoca-'));
mkdirSync(join(ws, 'scripts'));
copyFileSync('vendored/scripts/escalada-creator.cjs', join(ws, 'scripts', 'escalada-creator.cjs'));
const wsVacio = mkdtempSync(join(tmpdir(), 'reconvoca-vacio-'));

async function caso(world = {}) {
  const w = { writes: [], comments: [], notices: [], warnings: [] };
  const pr = { ...PR, ...(world.pr || {}) };
  const github = {
    paginate: async (fn, p) => (await fn(p)).data,
    rest: {
      pulls: { get: async () => { if (world.apiDown) throw new Error('API caída'); return { data: pr }; } },
      issues: {
        listComments: async p => ({ data: (world.comments || {})[p.issue_number] || [] }),
        createComment: async p => { w.comments.push(`${p.issue_number}:${p.body}`); },
      },
    },
  };
  const fetch = async (url, init = {}) => {
    if (init.headers?.Authorization !== 'Bearer pat') throw new Error('escritura sin el PAT');
    const u = new URL(url);
    w.writes.push(`${init.method} ${u.pathname}${init.body ? ' ' + init.body : ''}`);
    if (world.labelDown) return { ok: false, status: 502 };
    // DELETE de una label ausente: 404 tolerado.
    return init.method === 'DELETE' ? { ok: false, status: 404 } : { ok: true, status: 200 };
  };
  const payload = world.prContext
    ? { issue: { number: 50, pull_request: { url: 'x' } }, comment: { created_at: '2026-12-23T21:45:00Z' } }
    : { issue: { number: 40 }, comment: { created_at: '2026-12-23T21:45:00Z' } };
  const context = { repo: { owner: 'o', repo: 'r' }, payload };
  const core = { setOutput() {}, info() {}, notice: m => w.notices.push(String(m)), warning: m => w.warnings.push(String(m)) };
  const env = { ARM_PAT: 'pat', EMPUJO: 'true', PR_PREVIO: 'true', WIP: 'false', PR_NUM: '50', HEAD_SHA: SHA, ORF_CONVOCO: '', GITHUB_WORKSPACE: ws, ...(world.env || {}) };
  try { await run({ github, context, core }, { env, globales: { fetch } }); } catch (e) { w.threw = e; }
  w.labels = w.writes.filter(x => /needs-review/.test(x));
  return w;
}
const nada = w => !w.threw && w.writes.length === 0 && w.comments.length === 0;

try {
  {
    const w = await caso();
    check(!w.threw && w.writes.length === 2 && /^DELETE \/repos\/o\/r\/issues\/50\/labels\/needs-review$/.test(w.writes[0]) && /^POST \/repos\/o\/r\/issues\/50\/labels .*needs-review/.test(w.writes[1]),
      '(j) contexto issue, empujo + pr_previo, PR no draft, sin escalada ⇒ DELETE (404 tolerado) + POST de needs-review con el PAT', w);
    check(w.comments.length === 1 && w.comments[0].startsWith('50:') && w.comments[0].includes(`<!-- residual-push-reconvoca: ${SHA} -->`) && w.comments[0].includes(SHA.slice(0, 7)),
      '(j) comentario de una línea con el marcador `residual-push-reconvoca: <sha>` y el sha7', w);
  }
  check(nada(await caso({ pr: { draft: true } })), '(k) PR en draft ⇒ ninguna escritura');
  check(nada(await caso({ env: { EMPUJO: 'false' } })), '(l) empujo=false ⇒ ninguna escritura');
  {
    const marca = sha => [{ user: { login: 'github-actions[bot]' }, body: `x\n\n<!-- residual-push-reconvoca: ${sha} -->`, created_at: '2026-12-23T21:52:00Z' }];
    const w = await caso({ comments: { 50: marca(SHA) } });
    check(nada(w), '(m) marcador ya presente con ese SHA ⇒ ninguna escritura', w);
    const w2 = await caso({ comments: { 50: marca(OLD) } });
    check(w2.labels.length === 2, '(m, control) marcador con OTRO sha ⇒ sí re-convoca', w2);
  }
  check(nada(await caso({ env: { WIP: 'true' } })), '(n) wip=true ⇒ ninguna escritura');
  check(nada(await caso({ prContext: true })), '(o) contexto PR, todo lo demás como (j) ⇒ ninguna escritura');
  check(nada(await caso({ env: { PR_PREVIO: 'false' } })), '(p) pr_previo=false ⇒ ninguna escritura');
  {
    const w = await caso({ comments: { 50: [bot('[CREATOR-ESCALATED]: el gate numérico pide decisión del Architect')] } });
    check(nada(w) && w.notices.some(n => /AP-136/.test(n) && /escalada fresca/.test(n)), '(q) escalada fresca del Creator en el PR ⇒ ninguna escritura + core.notice', w);
    const wi = await caso({ comments: { 40: [bot('[CREATOR-ESCALATED]: desde el issue')] } });
    check(nada(wi), '(q′) escalada fresca en el ISSUE ⇒ ninguna escritura', wi);
    const wv = await caso({ comments: { 50: [bot('[CREATOR-ESCALATED]: vieja', '2026-12-23T20:00:00Z')] } });
    check(wv.labels.length === 2, '(q, control) escalada anterior a la ventana ⇒ sí re-convoca', wv);
    check(nada(await caso({ pr: { labels: [{ name: 'stalled' }] } })), '(q″) `stalled` en el PR ⇒ ninguna escritura');
  }
  {
    const w = await caso({ env: { GITHUB_WORKSPACE: wsVacio } });
    check(nada(w) && w.warnings.some(x => /fail-closed/.test(x)), '(r) módulo de escalada que no carga ⇒ ninguna escritura (fail-closed) + aviso', w);
  }
  check(nada(await caso({ env: { ORF_CONVOCO: 'true' } })), '(t) open-review-failsafe ya convocó en el job ⇒ ninguna escritura');
  {
    const w = await caso({ labelDown: true });
    check(!w.threw && w.comments.length === 0 && w.warnings.some(x => /HTTP 502/.test(x)), '(u) fallo de la API de labels ⇒ core.warning, sin lanzar y sin marcador', w);
    const w2 = await caso({ apiDown: true });
    check(!w2.threw && w2.writes.length === 0 && w2.warnings.length === 1, '(u′) lectura del PR caída ⇒ core.warning y ninguna escritura', w2);
  }
  check(nada(await caso({ env: { HEAD_SHA: '' } })), '(v) head vacío en los outputs ⇒ ninguna escritura');
} finally {
  rmSync(ws, { recursive: true, force: true });
  rmSync(wsVacio, { recursive: true, force: true });
}

if (fails) { console.error(`CHECK-RECONVOCA-RESIDUAL ROJO: ${fails} caso(s) fallan.`); process.exit(1); }
console.log('check-reconvoca-residual verde.');
