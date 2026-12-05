#!/usr/bin/env node
// check-nitscap — banco de las precondiciones del cap de convergencia NITS
// (AP-158, central#448, ruling mensual 2026-12-01 posición 37; enmienda AP-053).
//
// El cap de AP-053 emitía su LGTM determinista sin mirar el marcador
// `related-tests` del head ni el CI (asesoramiento#3775: LGTM con el CI del head
// en rojo). Ahora el step `nitscap_pre` de `reviewer.yml` (token del job, antes de
// `nitscap`) decide `ok` y `nitscap` solo emite el LGTM con `ok == 'true'`.
// Casos:
//  - costura: `nitscap_pre` usa `github.token`, precede inmediatamente a
//    `nitscap` y es `continue-on-error`; `nitscap` lee su `ok`; la sección
//    `copia-nitscap` del step es literal a la de `vendored/scripts/ci-head.cjs`;
//    el `MARCA_RE` del step es el de `related-tests.mjs`;
//  - `hayCiRojo`: check run de CI en `failure`, `timed_out`, `startup_failure` ⇒
//    rojo; `cancelled`, `action_required`, `neutral`, `skipped` o en curso ⇒ no;
//    status `error`/`failure` ⇒ rojo, salvo que un status posterior del mismo
//    contexto lo deje en `success`; `call / Reviewer` y `epic-merge / gate` en
//    `failure` ⇒ no cuentan;
//  - `nitscap_pre` ejecutado (cargador compartido): marcador del head `rojo` o
//    `tiempo-agotado diff-incompleto` ⇒ `ok=false`; marcador ausente o de otro
//    SHA sin CI rojo ⇒ `ok=true` (AP-165, central#492); CI rojo
//    completado ⇒ `ok=false`; head real distinto del resuelto al arrancar
//    (`steps.head`, AP-162) ⇒ `ok=false`, y payload viejo con real = resuelto ⇒ `ok=true`;
//    lectura fallida ⇒ `ok=false`; todo en orden ⇒ `ok=true`; repo sin config y
//    sin CI rojo ⇒ `ok=true`; un Reviewer muerto sobre el head no apaga el cap;
//  - `nitscap` ejecutado: dos NITS aplicadas con `PRE_OK=true` ⇒ LGTM como hoy;
//    con `PRE_OK` falso o vacío ⇒ sin LGTM y `skip=false`.
// Cuelga del piggyback de `check-embedded-js.mjs`.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const require = createRequire(import.meta.url);
const CH = require(resolve('vendored/scripts/ci-head.cjs'));
const RT = await import(pathToFileURL(resolve('vendored/scripts/related-tests.mjs')).href);
let casos = 0;
const fallos = [];
const ok = (cond, nombre) => { casos++; if (!cond) fallos.push(nombre); };

// ── Costura textual y de posición.
const wf = yaml.load(readFileSync('.github/workflows/reviewer.yml', 'utf8'));
let pasos = [];
for (const j of Object.values(wf.jobs)) if ((j.steps ?? []).some((s) => s.id === 'nitscap')) pasos = j.steps;
const iPre = pasos.findIndex((s) => s.id === 'nitscap_pre');
const iCap = pasos.findIndex((s) => s.id === 'nitscap');
const pre = pasos[iPre];
const cap = pasos[iCap];
ok(iPre >= 0 && iCap === iPre + 1, 'costura: `nitscap_pre` precede inmediatamente a `nitscap`');
ok(pre?.with?.['github-token'] === '${{ github.token }}', 'costura: `nitscap_pre` usa el token del job (los PAT finos no leen Checks, AP-137)');
ok(pre?.['continue-on-error'] === true && cap?.env?.PRE_OK === '${{ steps.nitscap_pre.outputs.ok }}', 'costura: `nitscap_pre` es fail-open del job y `nitscap` lee su `ok`');
const tramo = (t) => { const a = t.indexOf('// ── copia-nitscap:inicio'); const b = t.indexOf('// ── copia-nitscap:fin ──'); return a >= 0 && b > a ? t.slice(a, b) : null; };
const modulo = readFileSync('vendored/scripts/ci-head.cjs', 'utf8');
ok(!!tramo(modulo) && tramo(modulo) === tramo(pre?.with?.script ?? ''), 'costura: la sección copia-nitscap de `nitscap_pre` es literal a la de ci-head.cjs');
ok(/function hayCiRojo/.test(tramo(modulo) ?? '') && /const JOBS_PIPELINE/.test(tramo(modulo) ?? '') && /const CONTEXTOS_PIPELINE/.test(tramo(modulo) ?? ''), 'costura: la sección es autocontenida (constantes del pipeline dentro)');
const marcaStep = /const MARCA_RE = (\/.*\/m);/.exec(pre?.with?.script ?? '')?.[1];
ok(marcaStep === RT.MARCA_RE.toString(), 'costura: el `MARCA_RE` de `nitscap_pre` es el de related-tests.mjs');

// ── hayCiRojo.
const run = (name, conclusion, status = 'completed') => ({ name, status, conclusion });
const st = (context, state, t = '2026-12-01T10:00:00Z') => ({ context, state, updated_at: t });
const R = CH.hayCiRojo;
ok(R([run('ci / test', 'failure')], []), 'hayCiRojo: check run de CI en `failure` ⇒ rojo');
ok(R([run('ci / test', 'timed_out')], []) && R([run('ci / test', 'startup_failure')], []), 'hayCiRojo: `timed_out` y `startup_failure` ⇒ rojo');
ok(!R([run('ci / test', 'cancelled'), run('ci / b', 'action_required'), run('ci / c', 'neutral'), run('ci / d', 'skipped'), run('ci / e', 'success')], []), 'hayCiRojo: `cancelled`, `action_required`, `neutral`, `skipped`, `success` ⇒ no');
ok(!R([run('ci / test', null, 'in_progress'), run('ci / q', null, 'queued')], []), 'hayCiRojo: en curso ⇒ no');
ok(R([], [st('ci/legacy', 'error')]) && R([], [st('ci/legacy', 'failure')]), 'hayCiRojo: status `error` y `failure` ⇒ rojo');
ok(!R([], [st('ci/legacy', 'success', '2026-12-01T11:00:00Z'), st('ci/legacy', 'failure', '2026-12-01T10:00:00Z')]), 'hayCiRojo: cuenta el último `state` por contexto');
ok(!R([], [st('ci/legacy', 'pending')]), 'hayCiRojo: status `pending` ⇒ no');
ok(!R([run('call / Reviewer', 'failure'), run('call / claude', 'timed_out')], [st('epic-merge / gate', 'failure'), st('watchdog / turno', 'error')]), 'hayCiRojo: check runs y contextos del pipeline en rojo ⇒ no cuentan');
ok(!R(undefined, undefined), 'hayCiRojo: sin datos ⇒ no');

// ── nitscap_pre ejecutado.
const runPre = cargarStep(pre?.with?.script ?? '', 'nitscap_pre');
const HEAD = 'a'.repeat(40);
const marca = (sha, res = 'verde', suf = '') => ({ id: 2, body: `<!-- related-tests: ${sha} ${res} ejecutados=2 declarados=0${suf} -->\n\ncuerpo` });
async function casoPre({ payloadHead = HEAD, resuelto = HEAD, head = HEAD, config = true, comentarios = [marca(HEAD)], runs = [run('ci / test', 'success')], statuses = [], falla = null } = {}) {
  const out = {};
  const github = {
    // Como octokit: `paginate` de `checks.listForRef` devuelve el array de check runs.
    paginate: async (fn, p) => { const { data } = await fn(p); return Array.isArray(data) ? data : data.check_runs; },
    rest: {
      pulls: { get: async () => { if (falla === 'pulls') throw Object.assign(new Error('caído'), { status: 502 }); return { data: { head: { sha: head }, base: { ref: 'main' } } }; } },
      repos: {
        getContent: async (p) => { if (p.path !== '.claude/related-tests.json' || p.ref !== 'main') throw new Error('ruta o ref inesperados'); if (!config) throw Object.assign(new Error('Not Found'), { status: 404 }); return { data: {} }; },
        getCombinedStatusForRef: async (p) => { if (p.ref !== head) throw new Error('ref'); return { data: { statuses } }; },
      },
      issues: { listComments: async () => ({ data: [{ id: 1, body: 'tracking' }, ...comentarios] }) },
      checks: { listForRef: async (p) => { if (falla === 'checks') throw Object.assign(new Error('Resource not accessible'), { status: 403 }); if (p.ref !== head) throw new Error('ref'); return { data: { total_count: runs.length, check_runs: runs } }; } },
    },
  };
  const core = { setOutput: (k, v) => { out[k] = v; }, info: () => {}, warning: () => {}, notice: () => {} };
  await runPre({ github, core, context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 5, head: { sha: payloadHead } } } } }, { env: { HEAD_SHA: resuelto } });
  return out;
}
ok((await casoPre()).ok === 'true', 'nitscap_pre: marcador verde del head y CI sin rojo ⇒ ok=true');
// AP-165: el marcador atrasado o ausente no veta el cap; solo `rojo` o `tiempo-agotado diff-incompleto` DEL HEAD.
ok((await casoPre({ comentarios: [] })).ok === 'true', 'nitscap_pre (AP-165): marcador del head ausente y sin CI rojo ⇒ ok=true');
ok((await casoPre({ comentarios: [marca('b'.repeat(40))] })).ok === 'true', 'nitscap_pre (AP-165): marcador de otro SHA ⇒ ok=true');
ok((await casoPre({ comentarios: [marca('b'.repeat(40), 'rojo')] })).ok === 'true', 'nitscap_pre (AP-165): `rojo` de otro SHA ⇒ no veta (ok=true)');
ok((await casoPre({ comentarios: [], runs: [run('ci / test', 'failure')] })).ok === 'false', 'nitscap_pre (AP-165): marcador ausente con CI rojo completado ⇒ ok=false');
ok((await casoPre({ comentarios: [marca(HEAD, 'rojo')] })).ok === 'false', 'nitscap_pre: marcador `rojo` del head ⇒ ok=false');
ok((await casoPre({ comentarios: [marca(HEAD, 'tiempo-agotado', ' diff-incompleto')] })).ok === 'false', 'nitscap_pre: `tiempo-agotado diff-incompleto` ⇒ ok=false');
ok((await casoPre({ comentarios: [marca(HEAD, 'tiempo-agotado')] })).ok === 'true' && (await casoPre({ comentarios: [marca(HEAD, 'sin-config')] })).ok === 'true', 'nitscap_pre: `tiempo-agotado` sin sufijo y `sin-config` ⇒ ok=true');
ok((await casoPre({ runs: [run('ci / test', 'failure')] })).ok === 'false', 'nitscap_pre: CI rojo completado en el head ⇒ ok=false');
ok((await casoPre({ statuses: [st('ci/legacy', 'error')] })).ok === 'false', 'nitscap_pre: status de CI en `error` ⇒ ok=false');
ok((await casoPre({ runs: [run('ci / test', 'success'), run('call / Reviewer', 'failure')] })).ok === 'true', 'nitscap_pre: un Reviewer muerto sobre el head no apaga el cap');
// AP-162 (d): la comparación es contra el head resuelto al arrancar (`steps.head`), no contra el payload.
ok((await casoPre({ payloadHead: 'c'.repeat(40) })).ok === 'true', 'nitscap_pre (AP-162 d): payload A, real B = resuelto, marcador y CI en orden sobre B ⇒ ok=true');
ok((await casoPre({ resuelto: 'c'.repeat(40) })).ok === 'false', 'nitscap_pre: head real distinto del resuelto al arrancar (movido entre steps) ⇒ ok=false');
ok((await casoPre({ resuelto: '' })).ok === 'false', 'nitscap_pre: sin head resuelto ⇒ ok=false');
ok((await casoPre({ config: false, comentarios: [] })).ok === 'true', 'nitscap_pre: repo sin config y sin CI rojo ⇒ ok=true');
ok((await casoPre({ config: false, comentarios: [], runs: [run('ci / test', 'failure')] })).ok === 'false', 'nitscap_pre: repo sin config con CI rojo ⇒ ok=false');
ok((await casoPre({ falla: 'checks' })).ok === 'false' && (await casoPre({ falla: 'pulls' })).ok === 'false', 'nitscap_pre: lectura fallida ⇒ ok=false');

// ── nitscap ejecutado con la salida de nitscap_pre.
const runCap = cargarStep(cap?.with?.script ?? '', 'nitscap');
async function casoCap(preOk) {
  const out = {};
  const creados = [];
  const v = (i, body) => ({ user: { login: 'talfarouriarte-cloud' }, body, created_at: `2026-12-01T0${i}:00:00Z` });
  const github = {
    paginate: async () => [v(1, 'NITS\n\na'), v(2, 'NITS\n\nb')],
    rest: {
      issues: { listComments: async () => ({ data: [] }), createComment: async (p) => { creados.push(p.body); } },
      repos: { getCommit: async () => ({ data: { commit: { committer: { date: '2026-12-01T05:00:00Z' } } } }) },
    },
  };
  const core = { setOutput: (k, val) => { out[k] = val; }, notice: () => {}, warning: () => {}, info: () => {} };
  await runCap({ github, core, context: { repo: { owner: 'o', repo: 'r' }, payload: { pull_request: { number: 5, head: { sha: HEAD } } } } },
    { env: { PRE_OK: preOk, PRE_MOTIVO: 'motivo', HEAD_SHA: HEAD } });
  return { out, creados };
}
{
  const a = await casoCap('true');
  ok(a.out.skip === 'true' && a.creados.length === 1 && /^LGTM/.test(a.creados[0]) && a.creados[0].includes('nits-convergence-cap'), 'nitscap: con `ok=true` ⇒ LGTM del cap como hoy');
  const b = await casoCap('false');
  const c = await casoCap('');
  ok(b.out.skip === 'false' && !b.creados.length && c.out.skip === 'false' && !c.creados.length, 'nitscap: con `ok` falso o vacío ⇒ sin LGTM, sesión normal');
}

if (fallos.length) {
  for (const f of fallos) console.error(`✗ check-nitscap: ${f}`);
  process.exit(1);
}
console.log(`check-nitscap verde: ${casos} casos (precondiciones del cap NITS, AP-158).`);
