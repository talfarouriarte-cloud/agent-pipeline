#!/usr/bin/env node
// check-mandatos — banco de las reglas de plantilla del Architect (AP-131,
// central#302/#303/#344/#369, ruling mensual 2026-11-01 posición 10).
//
// Verifica por grep literal sobre los mandatos vendorizados:
//  (a) architect.md tiene `## 9. Plantilla del issue suelto` y, dentro de esa
//      sección y en ese orden, los seis encabezados de la plantilla;
//  (b) critic.md tiene la fila `| Q |` y el veredicto «A–D, F–I, Q»;
//  (c) proceso-diseño-SKILL.md tiene los marcadores `medida-roja-rectificacion`
//      y `estado-arbol-medido`;
//  (d) architect.md §4 tiene `docs/archive/<nombre>-SKILL.md` y el fichero no
//      contiene `_archive`;
//  (e) epic-auditor.md tiene `contextos de épica cargables sin épica viva`;
//  (f) aceptar una divergencia abre su rectificación (AP-168, central#527):
//      watchdog.md y resolver-protocol.md (architect-resolve), reviewer.md
//      (REVIEW sin `adr-divergence`), epic-auditor.md (§3, §4 y la frase de
//      AP-131) y la fila `rectificacion-abierta` de protocol.md.
//  (g) escalados [E] con dueño (AP-170, central#514): critic.md (marcador del
//      escalado), watchdog.md (architect-resolve acusa y no arma), reviewer.md
//      (`full-pr` tras parciales) y architect.md § 7 (cómo se acusa).
//  (h) ronda 3 = modo verificación (AP-172, central#506): critic.md define el
//      modo y conserva las reglas duras de A (`:39` y «Dar LGTM con A en rojo»).
//  (i) re-arms sin tests antes del push y `ci-rerun` con flanco en E1′ (AP-174,
//      central#502/#504): watchdog.md (las dos reglas del texto del re-arm) y las
//      dos filas enmendadas de protocol.md (`watchdog-merge-mecanico-ci` y la
//      label `ci-rerun`).
//  (j) sin `gh pr ready` con commits sin empujar (AP-177, central#541):
//      creator.md (paso (c)) y CLAUDE.loop.md (su descripción de (c)).
// Además se ejercita a sí mismo: cada literal revertido en memoria tiene que
// poner el banco ROJO (criterio falsable de la pieza 6).
// Cuelga del piggyback de `check-embedded-js.mjs` como sus hermanos.
import { readFileSync } from 'fs';

const RUTAS = {
  architect: 'vendored/docs-agents/architect.md',
  critic: 'vendored/docs-agents/critic.md',
  auditor: 'vendored/docs-agents/epic-auditor.md',
  diseno: 'vendored/skills/proceso-diseño-SKILL.md',
  watchdog: 'vendored/docs-agents/watchdog.md',
  reviewer: 'vendored/docs-agents/reviewer.md',
  resolver: 'vendored/docs-agents/resolver-protocol.md',
  protocol: 'vendored/docs-agents/protocol.md',
  creator: 'vendored/docs-agents/creator.md',
  loop: 'vendored/CLAUDE.loop.md',
};

// (f) AP-168: [clave, literal, descripción].
const RECTIFICACION = [
  ['watchdog', 'abre en la misma sesión un issue de rectificación', 'watchdog.md: architect-resolve abre la rectificación'],
  ['resolver', '## Aceptar una divergencia abre su rectificación (AP-168)', 'resolver-protocol.md: sección de la rectificación'],
  ['reviewer', 'el veredicto es `REVIEW` pidiendo el marcador, nunca LGTM con la divergencia descrita en prosa', 'reviewer.md: REVIEW sin `adr-divergence`'],
  ['auditor', '→ NO es correctivo tuyo: abre el issue de rectificación', 'epic-auditor.md §3: el semántico abre rectificación'],
  ['auditor', '≥1 semántico que NO tenga issue de rectificación abierto', 'epic-auditor.md §4: umbral sin el semántico con rectificación'],
  ['auditor', 'sigue §3 (issue de rectificación, sin correctivo tuyo; AP-131', 'epic-auditor.md: AP-131 sigue §3'],
  ['protocol', '| `<!-- rectificacion-abierta: #<n> -->`', 'protocol.md: fila `rectificacion-abierta`'],
];

// (g) AP-170: [clave, literal, descripción].
const ESCALADOS = [
  ['critic', 'en línea propia, `<!-- critica-pendiente: escalado <ADR·§> -->`', 'critic.md: marcador por hallazgo [E]'],
  ['watchdog', '**Escalados [E] del Critic sin dueño: acusas, no armas (AP-170).**', 'watchdog.md: architect-resolve acusa y no arma'],
  ['reviewer', 'Uno sin cubrir ⇒ `REVIEW` nombrándolo, nunca `LGTM`', 'reviewer.md: `full-pr` tras parciales'],
  ['architect', '**Lo acusas** con un comentario posterior que lleve en línea propia `<!-- critica-pendiente-resuelto: escalado <ADR·§> -->`', 'architect.md § 7: cómo se acusa un escalado'],
];

// (h) AP-172: [clave, literal, descripción].
const VERIFICACION = [
  ['critic', '**Ronda 3 = modo verificación (AP-172).**', 'critic.md: sección del modo verificación'],
  ['critic', 'el prompt trae `modo: verificacion`', 'critic.md: literal del modo'],
  ['critic', 'No recorres los checks B–S en busca de hallazgos nuevos.', 'critic.md: qué no hace la ronda 3'],
  ['critic', 'en un issue `mensual:aprobada`, el **último comentario de ruling** (AP-121), no el body', 'critic.md: objeto en un ruling'],
  ['critic', 'Regla dura: su ausencia es hallazgo bloqueante siempre, sin juicio.', 'critic.md:39 regla dura de A'],
  ['critic', 'Dar LGTM con A en rojo. Nunca.', 'critic.md: nunca LGTM con A en rojo'],
  ['critic', '(en modo verificación, solo el check A sobre cada eslabón; § 3 «Rondas»)', 'critic.md: lint verde en épica, eslabones solo con A en ronda 3'],
  ['critic', 'El check **A** entero, sobre el issue y, en épica, sobre cada eslabón', 'critic.md: alcance de A en modo verificación'],
];

// (i) AP-174: [clave, literal, descripción].
const REARM = [
  ['watchdog', '(i) **Nunca pidas ejecutar tests antes del push.**', 'watchdog.md: re-arm sin tests antes del push'],
  ['watchdog', '«fix → typecheck → commit → push →\n`node scripts/related-tests.mjs`»', 'watchdog.md: orden de la verificación en el re-arm'],
  ['watchdog', '(ii) **Nombra el cierre del turno si el árbol\nrescatado ya está en el remoto y solo queda cerrar**', 'watchdog.md: el re-arm nombra el cierre'],
  ['protocol', '(con `ci-rerun` ya puesta ⇒ `DELETE` + `POST` de `ci-rerun` para dar flanco)', 'protocol.md: fila `watchdog-merge-mecanico-ci`, flanco de `ci-rerun`'],
  ['protocol', '**Sin `PUT /merge` y sin `DELETE` de `lgtm` ni de `needs-review`** (enmendado por AP-174)', 'protocol.md: fila `watchdog-merge-mecanico-ci`, DELETE acotado'],
  ['protocol', 'Puesta ya cuando llega E1′ ⇒ se quita y se repone', 'protocol.md: fila de la label `ci-rerun`'],
];

// (j) AP-177: [clave, literal, descripción].
const READY_SIN_PUSH = [
  ['creator', 'Si te queda algún commit sin empujar (un push rechazado, típicamente de `.github/workflows/**`), **no** ejecutes `gh pr ready`: el `ready: sí` del bloque basta, y el post-step empuja y marca ready en ese orden', 'creator.md: paso (c) sin ready con commits sin empujar'],
  ['loop', 'Si te queda algún commit sin empujar (un push rechazado, típicamente de `.github/workflows/**`), **no** ejecutes `gh pr ready`: el `ready: sí` del bloque basta, y el post-step empuja y marca ready en ese orden', 'CLAUDE.loop.md: (c) sin ready con commits sin empujar'],
  ['protocol', '| `<!-- residual-push-reconvoca: <sha> -->`', 'protocol.md: fila `residual-push-reconvoca`'],
];

const ENCABEZADOS = [
  '## Alcance',
  '## Cláusulas del ADR que este suelto consume',
  '## Fuente de cada magnitud mostrada',
  '## Invariantes funcionales',
  '## DoD',
  '## Contexto de decisión (no normativa)',
];

// Tramo de una sección `## <n>. …` hasta la siguiente `## <m>. …` (o el final).
function seccion(texto, cabecera) {
  const i = texto.indexOf(cabecera);
  if (i < 0) return null;
  const resto = texto.slice(i + cabecera.length);
  const j = resto.search(/^## \d+\. /m);
  return j < 0 ? resto : resto.slice(0, j);
}

function comprobar(t) {
  const fallos = [];
  const s9 = seccion(t.architect, '## 9. Plantilla del issue suelto');
  if (s9 === null) fallos.push('(a) architect.md sin `## 9. Plantilla del issue suelto`');
  else {
    let desde = 0;
    for (const h of ENCABEZADOS) {
      const k = s9.indexOf('`' + h + '`', desde);
      if (k < 0) { fallos.push(`(a) §9 sin el encabezado \`${h}\` (o fuera de orden)`); break; }
      desde = k + h.length;
    }
  }
  if (!/^\| Q \|/m.test(t.critic)) fallos.push('(b) critic.md sin la fila `| Q |`');
  if (!t.critic.includes('A–D, F–I, Q')) fallos.push('(b) critic.md sin «A–D, F–I, Q» en el veredicto');
  for (const m of ['medida-roja-rectificacion', 'estado-arbol-medido']) {
    if (!t.diseno.includes(m)) fallos.push(`(c) proceso-diseño-SKILL.md sin el marcador \`${m}\``);
  }
  const s4 = seccion(t.architect, '## 4. Registro de decisiones');
  if (s4 === null || !s4.includes('docs/archive/<nombre>-SKILL.md')) fallos.push('(d) architect.md §4 sin `docs/archive/<nombre>-SKILL.md`');
  if (t.architect.includes('_archive')) fallos.push('(d) architect.md contiene `_archive`');
  if (!t.auditor.includes('contextos de épica cargables sin épica viva')) fallos.push('(e) epic-auditor.md sin «contextos de épica cargables sin épica viva»');
  for (const [k, lit, desc] of RECTIFICACION) {
    if (!t[k].includes(lit)) fallos.push(`(f) ${desc} — falta «${lit}»`);
  }
  for (const [k, lit, desc] of ESCALADOS) {
    if (!t[k].includes(lit)) fallos.push(`(g) ${desc} — falta «${lit}»`);
  }
  for (const [k, lit, desc] of VERIFICACION) {
    if (!t[k].includes(lit)) fallos.push(`(h) ${desc} — falta «${lit}»`);
  }
  for (const [k, lit, desc] of REARM) {
    if (!t[k].includes(lit)) fallos.push(`(i) ${desc} — falta «${lit}»`);
  }
  for (const [k, lit, desc] of READY_SIN_PUSH) {
    if (!t[k].includes(lit)) fallos.push(`(j) ${desc} — falta «${lit}»`);
  }
  if (t.protocol.includes('con `ci-rerun` ya puesta ⇒ terminal, sin escrituras')) fallos.push('(i) protocol.md conserva el terminal de `ci-rerun` en E1′');
  if (t.auditor.includes('sigue el camino de §4 (`needs-human`')) fallos.push('(f) epic-auditor.md conserva el camino de AP-131 a §4 (`needs-human`)');
  return fallos;
}

const textos = Object.fromEntries(Object.entries(RUTAS).map(([k, p]) => [k, readFileSync(p, 'utf8')]));

const reales = comprobar(textos);
if (reales.length) {
  for (const f of reales) console.error(`CHECK-MANDATOS ROJO: ${f}`);
  process.exit(1);
}

// Mutaciones: cada una revierte UN literal y tiene que dar rojo.
const MUTACIONES = [
  ['a: sin §9', t => ({ ...t, architect: t.architect.replace('## 9. Plantilla del issue suelto', '## 9. Otra cosa') })],
  ['a: sin alcance', t => ({ ...t, architect: t.architect.replace('`## Alcance`', '`## Ámbito`') })],
  ['a: sin sección de cláusulas', t => ({ ...t, architect: t.architect.replace('`## Cláusulas del ADR que este suelto consume`', '`## Cláusulas`') })],
  ['a: sin fuente de magnitudes', t => ({ ...t, architect: t.architect.replace('`## Fuente de cada magnitud mostrada`', '`## Fuentes`') })],
  ['a: sin invariantes', t => ({ ...t, architect: t.architect.replace('`## Invariantes funcionales`', '`## Invariantes`') })],
  ['a: sin DoD', t => ({ ...t, architect: t.architect.replace('`## DoD`', '`## Hecho`') })],
  ['a: sin contexto de decisión', t => ({ ...t, architect: t.architect.replace('`## Contexto de decisión (no normativa)`', '`## Contexto`') })],
  ['b: sin fila Q', t => ({ ...t, critic: t.critic.replace(/^\| Q \|/m, '| X |') })],
  ['b: veredicto sin Q', t => ({ ...t, critic: t.critic.replace('A–D, F–I, Q', 'A–D, F–I') })],
  ['c: sin medida-roja', t => ({ ...t, diseno: t.diseno.replace('medida-roja-rectificacion', 'x') })],
  ['c: sin medido', t => ({ ...t, diseno: t.diseno.replace('estado-arbol-medido', 'x') })],
  ['d: sin destino', t => ({ ...t, architect: t.architect.replace('docs/archive/<nombre>-SKILL.md', 'docs/otro') })],
  ['d: con _archive', t => ({ ...t, architect: t.architect + '\n.claude/skills/_archive/\n' })],
  ['e: sin métrica', t => ({ ...t, auditor: t.auditor.replace('contextos de épica cargables sin épica viva', 'x') })],
  ...RECTIFICACION.map(([k, lit, desc]) => [`f: ${desc}`, t => ({ ...t, [k]: t[k].split(lit).join('x') })]),
  ...ESCALADOS.map(([k, lit, desc]) => [`g: ${desc}`, t => ({ ...t, [k]: t[k].split(lit).join('x') })]),
  ...VERIFICACION.map(([k, lit, desc]) => [`h: ${desc}`, t => ({ ...t, [k]: t[k].split(lit).join('x') })]),
  ...REARM.map(([k, lit, desc]) => [`i: ${desc}`, t => ({ ...t, [k]: t[k].split(lit).join('x') })]),
  ...READY_SIN_PUSH.map(([k, lit, desc]) => [`j: ${desc}`, t => ({ ...t, [k]: t[k].split(lit).join('x') })]),
  ['i: vuelve el terminal de `ci-rerun`', t => ({ ...t, protocol: t.protocol + '\ncon `ci-rerun` ya puesta ⇒ terminal, sin escrituras\n' })],
  ['f: AP-131 vuelve a §4', t => ({ ...t, auditor: t.auditor + '\nsigue el camino de §4 (`needs-human`, sin correctivo tuyo)\n' })],
];
for (const [nombre, mutar] of MUTACIONES) {
  if (comprobar(mutar(textos)).length === 0) {
    console.error(`CHECK-MANDATOS ROJO: la mutación «${nombre}» no pone rojo el banco`);
    process.exit(1);
  }
}

console.log(`check-mandatos verde: ${5 + RECTIFICACION.length + ESCALADOS.length + VERIFICACION.length + REARM.length + READY_SIN_PUSH.length} literales presentes y ${MUTACIONES.length} mutaciones rojas.`);
