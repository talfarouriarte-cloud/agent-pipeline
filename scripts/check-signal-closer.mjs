#!/usr/bin/env node
// check-signal-closer — banco del step «Cerrar señal de origen» de signal-closer.yml
// (AP-155, central#445; ruling mensual 2026-12-01, posición 33).
//
// `close-origin` cerraba el ítem de la línea `Origen:` sin mirar qué era; con el
// origen en un PR de cadena con `lgtm` (asesoramiento#3758) lo cerró sin merge.
// Casos del ruling:
//  (a) origen = PR abierto ⇒ un comentario, 0 cierres;
//  (b) origen = issue con `epica` | `correctivo` | `serial-activo` | `en-cola` ⇒ un
//      comentario («el origen es un ítem de cadena»), 0 cierres;
//  (c) origen = issue `auditoria` sin esas labels ⇒ comentario y cierre;
//  (d) sin línea `Origen:` ⇒ nada;
//  (e) `issues.get` falla ⇒ 0 comentarios, 0 cierres, warning;
//  (f) origen = issue ya cerrado sin labels de cadena ⇒ un comentario con «el origen
//      ya estaba cerrado», 0 cierres;
//  (g) origen = PR con `epica` ⇒ el texto dice «es un PR» (precedencia PR > cadena).
// Bordes: issue `epica` ya cerrado ⇒ «ítem de cadena» (cadena > cerrado, no
// bloqueante de la crítica ronda 2); fallo del cierre ⇒ `setFailed` como hoy.
// Ejecuta el script EMBEBIDO real con el cargador compartido. Cuelga del piggyback
// de check-embedded-js.
import { readFileSync } from 'fs';
import yaml from 'js-yaml';
import { cargarStep } from './lib/github-script.mjs';

const NAME = 'Cerrar señal de origen';
const wf = yaml.load(readFileSync('.github/workflows/signal-closer.yml', 'utf8'));
let step = null;
for (const job of Object.values(wf.jobs || {})) for (const st of job.steps || []) if (st.name === NAME) step = st;
if (!step) { console.error(`CHECK-SIGNAL-CLOSER ROJO: step «${NAME}» no encontrado en signal-closer.yml`); process.exit(1); }
const run = cargarStep(step.with.script, 'signal-closer');

const ORIGEN = 'Origen: talfarouriarte-cloud/asesoramiento-financiero#3758\n\nAlgo pasó.';

async function caso({ body = ORIGEN, origen = null, getFalla = false, updateFalla = false }) {
  const w = { gets: [], comments: [], updates: [], notices: [], warnings: [], failed: [] };
  const github = {
    rest: {
      issues: {
        get: async p => {
          w.gets.push(p);
          if (getFalla) throw new Error('API caída (get)');
          return { data: origen };
        },
        createComment: async p => { w.comments.push(p); },
        update: async p => {
          if (updateFalla) throw new Error('API caída (update)');
          w.updates.push(p);
        },
      },
    },
  };
  const context = {
    repo: { owner: 'talfarouriarte-cloud', repo: 'agent-pipeline' },
    payload: { issue: { number: 443, title: 'señal', body, html_url: 'https://github.com/talfarouriarte-cloud/agent-pipeline/issues/443', state_reason: 'completed' } },
  };
  const core = {
    notice: m => w.notices.push(String(m)), warning: m => w.warnings.push(String(m)),
    setFailed: m => w.failed.push(String(m)), info() {},
  };
  await run({ github, context, core });
  return w;
}

const issue = (labels = [], state = 'open') => ({ number: 3758, state, labels: labels.map(name => ({ name })) });
const pr = (labels = []) => ({ ...issue(labels), pull_request: { url: 'x' } });

let fallos = 0;
const ok = (cond, msg) => { if (!cond) { fallos++; console.error(`  ✗ ${msg}`); } };

{ // (a)
  const w = await caso({ origen: pr() });
  ok(w.comments.length === 1, '(a) PR abierto ⇒ un comentario');
  ok(w.updates.length === 0, '(a) PR abierto ⇒ 0 cierres');
  ok(/No cierro: el origen es un PR\./.test(w.comments[0]?.body || ''), '(a) el texto dice «el origen es un PR»');
  ok(w.gets[0]?.owner === 'talfarouriarte-cloud' && w.gets[0]?.repo === 'asesoramiento-financiero' && w.gets[0]?.issue_number === 3758, '(a) issues.get del origen de la línea Origen:');
}
for (const l of ['epica', 'correctivo', 'serial-activo', 'en-cola']) { // (b)
  const w = await caso({ origen: issue([l, 'otra']) });
  ok(w.comments.length === 1, `(b) issue con ${l} ⇒ un comentario`);
  ok(w.updates.length === 0, `(b) issue con ${l} ⇒ 0 cierres`);
  ok(/No cierro: el origen es un ítem de cadena\./.test(w.comments[0]?.body || ''), `(b) issue con ${l} ⇒ «el origen es un ítem de cadena»`);
}
{ // (c)
  const w = await caso({ origen: issue(['auditoria']) });
  ok(w.comments.length === 1, '(c) auditoría ⇒ un comentario');
  ok(w.updates.length === 1 && w.updates[0].state === 'closed' && w.updates[0].state_reason === 'completed', '(c) auditoría ⇒ cierre como completado');
  ok(/Cierro\.$/.test(w.comments[0]?.body || '') && !/No cierro/.test(w.comments[0]?.body || ''), '(c) el texto dice «Cierro.»');
}
{ // (d)
  const w = await caso({ body: 'sin origen aquí\nOrigen del aviso: el Architect', origen: issue() });
  ok(w.gets.length === 0 && w.comments.length === 0 && w.updates.length === 0, '(d) sin Origen: ⇒ nada');
}
{ // (e)
  const w = await caso({ getFalla: true });
  ok(w.comments.length === 0, '(e) get falla ⇒ 0 comentarios');
  ok(w.updates.length === 0, '(e) get falla ⇒ 0 cierres');
  ok(w.warnings.length === 1 && w.failed.length === 0, '(e) get falla ⇒ core.warning, sin setFailed');
}
{ // (f)
  const w = await caso({ origen: issue(['auditoria'], 'closed') });
  ok(w.comments.length === 1, '(f) ya cerrado ⇒ un comentario');
  ok(w.updates.length === 0, '(f) ya cerrado ⇒ 0 cierres');
  ok(/No cierro: el origen ya estaba cerrado\./.test(w.comments[0]?.body || ''), '(f) el texto dice «el origen ya estaba cerrado»');
}
{ // (g)
  const w = await caso({ origen: pr(['epica']) });
  ok(w.updates.length === 0, '(g) PR con epica ⇒ 0 cierres');
  ok(/No cierro: el origen es un PR\./.test(w.comments[0]?.body || ''), '(g) PR con epica ⇒ el texto dice «es un PR»');
}
{ // borde: cadena > cerrado
  const w = await caso({ origen: issue(['epica'], 'closed') });
  ok(/No cierro: el origen es un ítem de cadena\./.test(w.comments[0]?.body || '') && w.updates.length === 0, '(borde) epica ya cerrado ⇒ «ítem de cadena», 0 cierres');
}
{ // borde: fallo del cierre ⇒ setFailed como hoy
  const w = await caso({ origen: issue(['auditoria']), updateFalla: true });
  ok(w.failed.length === 1, '(borde) fallo del cierre ⇒ setFailed');
}

if (fallos) { console.error(`CHECK-SIGNAL-CLOSER ROJO: ${fallos} aserción(es) fallida(s).`); process.exit(1); }
console.log('check-signal-closer verde: casos (a)–(g) del ruling y bordes.');
