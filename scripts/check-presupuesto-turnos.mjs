#!/usr/bin/env node
// check-presupuesto-turnos — banco del step «Presupuesto de turnos (AP-173)» de
// `claude-code.yml` (central#525, ruling mensual 2026-12-23 posición 52). Carga
// el script EMBEBIDO real con el cargador compartido de AP-105 y lo ejecuta
// contra una API de GitHub en memoria.
//
// Casos del ruling: (e) 200 y `talla:xl` ⇒ 300; (f) 200 sin label ⇒ 200;
// (g) 125 y label ⇒ 188. Del no bloqueante de la crítica r2: (h) issue
// `auditoria` con `talla:xl` ⇒ `creator_max_turns`. Además: run sobre PR ⇒ el
// issue de su rama; rama que no parsea ⇒ base; lectura caída ⇒ base (fail-open);
// costura: `--max-turns` del step `creator` lee el output con el input de respaldo.
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync } from 'fs';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

let fallos = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ok ' : '  ROJO'} ${msg}`); if (!ok) fallos++; };

const wf = yaml.load(readFileSync('.github/workflows/claude-code.yml', 'utf8'));
const steps = [];
for (const job of Object.values(wf.jobs || {})) for (const st of job.steps || []) steps.push(st);
const st = steps.find((s) => s.id === 'presupuesto');
if (!st) { console.error('CHECK-PRESUPUESTO-TURNOS ROJO: step `presupuesto` no encontrado'); process.exit(1); }
const run = cargarStep(st.with.script, 'presupuesto');

function mundo({ issues = {}, prs = {}, falla = false } = {}) {
  return {
    rest: {
      issues: { get: async ({ issue_number: n }) => { if (falla || !issues[n]) throw new Error(`404 #${n}`); return { data: { number: n, labels: issues[n].map((name) => ({ name })) } }; } },
      pulls: { get: async ({ pull_number: n }) => { if (!prs[n]) throw new Error(`404 PR #${n}`); return { data: { number: n, head: { ref: prs[n] } } }; } },
    },
  };
}
async function correr({ base, payload, ...m }) {
  const out = {};
  const core = { setOutput: (k, v) => { out[k] = String(v); }, notice() {}, info() {}, warning() {} };
  await run({ github: mundo(m), context: { repo: { owner: 'o', repo: 'r' }, payload }, core }, { env: { CREATOR_MAX_TURNS: String(base) } });
  return out.max_turns;
}
const issue = (n) => ({ issue: { number: n } });

check(await correr({ base: 200, payload: issue(5), issues: { 5: ['talla:xl', 'critica:lgtm'] } }) === '300', '(e) 200 y talla:xl ⇒ 300');
check(await correr({ base: 200, payload: issue(5), issues: { 5: ['critica:lgtm'] } }) === '200', '(f) 200 sin label ⇒ 200');
check(await correr({ base: 125, payload: issue(5), issues: { 5: ['talla:xl'] } }) === '188', '(g) 125 y talla:xl ⇒ 188 (ceil)');
check(await correr({ base: 200, payload: issue(5), issues: { 5: ['talla:xl', 'auditoria'] } }) === '200', '(h) issue auditoria con talla:xl ⇒ creator_max_turns');
check(await correr({ base: 200, payload: issue(5), issues: { 5: ['talla:xl', 'auditoria-completa'] } }) === '200', '(h) issue auditoria-completa con talla:xl ⇒ creator_max_turns');
// Run sobre PR: el issue de la rama, no el número del PR.
check(await correr({ base: 200, payload: { issue: { number: 40, pull_request: {} } }, prs: { 40: 'claude/issue-7-20261223-1200' }, issues: { 7: ['talla:xl'], 40: [] } }) === '300',
  'PR (issue_comment): issue de la rama claude/issue-7-* con talla:xl ⇒ 300');
check(await correr({ base: 200, payload: { pull_request: { number: 41, head: { ref: 'claude/issue-8-x' } } }, issues: { 8: ['talla:xl'] } }) === '300',
  'PR (pull_request): head.ref del payload ⇒ issue 8 con talla:xl ⇒ 300');
check(await correr({ base: 200, payload: { pull_request: { number: 42, head: { ref: 'feature/otra' } } }, issues: { 42: ['talla:xl'] } }) === '200',
  'PR con rama que no es claude/issue-N-* ⇒ base (no lee las labels del PR)');
check(await correr({ base: 200, payload: issue(5), falla: true }) === '200', 'lectura caída ⇒ base (fail-open)');
check(await correr({ base: 200, payload: {} }) === '200', 'sin issue en el payload ⇒ base');

// Costura: el step del Creator lee el output, con el input de respaldo si el step no corrió.
const creator = steps.find((s) => s.id === 'creator');
const args = creator && creator.with && creator.with.claude_args || '';
check(/^\s*--max-turns \$\{\{ steps\.presupuesto\.outputs\.max_turns \|\| inputs\.creator_max_turns \}\}$/m.test(args), 'costura: --max-turns del step creator = steps.presupuesto.outputs.max_turns || inputs.creator_max_turns');
check(st.env && /inputs\.creator_max_turns/.test(String(st.env.CREATOR_MAX_TURNS)), 'costura: el step recibe creator_max_turns por env (no es un input nuevo)');
check(String(st.if || '') === String(creator && creator.if || ''), 'costura: el step corre con la misma condición que el step creator');
const iP = steps.indexOf(st), iC = steps.indexOf(creator);
check(iP >= 0 && iC > iP, 'costura: el step de presupuesto va antes del step creator');

if (fallos) { console.error(`CHECK-PRESUPUESTO-TURNOS ROJO: ${fallos} caso(s).`); process.exit(1); }
console.log('check-presupuesto-turnos verde.');
