<!-- Las referencias ADR-NNN, #issue y fechas de incidentes de este doc son del repo de ORIGEN del framework (provenance histórica), NO del repo consumidor. No las resuelvas contra el decisions.md local. -->
<!-- synced from agent-pipeline@v1 — DO NOT EDIT locally; changes arrive as sync PRs -->

# Protocolo de decisiones derivables (resolver-protocol)

Mandato compartido por Creator y Auditor en el punto de escalada. Objetivo:
las decisiones cuya respuesta YA está implicada por ADRs/spec no paran la
cadena; las que crean compromiso nuevo escalan a humano, siempre.

## Test de derivabilidad

Una decisión es **derivable** si y solo si puedes citar verbatim el ADR, la
sección de spec.md, o el **doc de contexto** (skill temporal
`epic-context-<ADR>`, si existe; en un suelto sin ADR, la sección
`## Contexto de decisión (no normativa)` de su body, AP-114) que la implica. El doc de contexto es
NO-normativo: sirve para derivar, jamás para contradecir — si su contenido
choca con un ADR o con spec.md, gana el ADR/spec y el conflicto mismo es
NO derivable (escala). Consúltalo SOLO al llegar a este gate, no al arrancar
la sesión (presupuesto de contexto). Si necesitas interpretar, extrapolar o
elegir entre lecturas, NO es derivable. Si dos ADRs entran en conflicto,
NO es derivable (un conflicto es una decisión nueva).

## No derivables — régimen autónomo (2026-07-07)

Contrato del motor, dependencia nueva, ADR nuevo, cambio de spec, o lo que
el issue marque como decisión abierta: ya NO paran la cadena. Quien topa
con ellas en recuperación (etapa architect del Watchdog, Auditor) decide
con su mejor juicio y publica el racional completo con
`<!-- autonomous-decision -->` — decisión ejecutada, trazable y revertible;
el humano tiene veto asíncrono y «si se equivoca, se corrige».

## Aceptar una divergencia abre su rectificación (AP-168)

Una `<!-- autonomous-decision -->` que acepta que el árbol no cumpla una
cláusula citada de un ADR o de la ley abre, en la misma sesión, su issue de
rectificación y lo enlaza en la decisión con una línea propia por issue:
`<!-- rectificacion-abierta: #<n> -->`. Sin cláusula citada, no aplica. El
Auditor usa la misma unidad y el mismo formato (`epic-auditor.md` §3).

- **Unidad: un issue por ADR afectado.** Si ya hay un issue de rectificación
  abierto para ese ADR, la cláusula nueva se añade ahí como comentario (mismo
  contenido que el body) y no se abre otro. Una cláusula de la ley va en el
  issue del ADR que esa viñeta de la ley cita como origen; si la viñeta no cita
  ADR, un issue por fichero de tema de la ley.
- **Sin armar** y sin mención al agente: la decide y la redacta el Architect.
- **Label:** la que el repo usa para rectificaciones, comprobada con
  `gh api repos/<o>/<r>/labels/rectificacion` (200 ⇒ se pone; 404 ⇒ sin label
  y con «Rectificación pendiente» al inicio del título). No uses
  `gh label list`: la etapa architect no lo tiene concedido.
- **Body:** `Origen: #<ítem>`, la cláusula verbatim con su etiqueta (regla
  dura de citación, abajo), lo que hace el árbol (`fichero:línea`) y la
  redacción propuesta. Si lo que debe moverse es el código y no el ADR, dilo
  así en la redacción propuesta: el Architect decide.

## Escalados [E] del Critic sin dueño (AP-170)

Un `stalled` con `<!-- critica-pendientes-sin-dueno -->` (post-step de
`critic.yml`) lista contradicciones internas de una ADR que el Critic escaló y
nadie respondió. Por cada una, el resolver decide cuál de las dos cláusulas
rige, abre el issue de rectificación con la unidad y el formato de la sección
anterior y publica el acuse `<!-- critica-pendiente-resuelto: escalado <ADR·§> -->`
en línea propia, con la cláusula que rige y el `#<n>` en prosa (o «no
resuelto — <motivo>» si no puede decidir). No arma: la re-emisión es mecánica
(`watchdog.yml`, step post-architect) cuando todos tienen acuse.

Excepciones absolutas (humano siempre): `.github/workflows/*` y
los ficheros congelados del repo (lista en el anexo) (zonas protegidas), promoción de la rama por defecto a producción, y el
cortacircuito de doble rebote (ver watchdog.md).

## Formato de resolución (obligatorio, publicado como comentario)

```
<!-- derived-decision -->
**Decisión:** <una frase>
**Derivada de:** <ADR-NNN §x / spec.md §y>
**Cita:** "<texto verbatim>"
**Por qué la implica:** <1-2 frases>
```

Sin cita verbatim ⇒ no hay resolución: escala.

## Cap

Máximo 2 decisiones derivadas por issue. Una 3ª necesidad de derivar
significa que el issue está mal especificado: escala el issue entero al
humano, sin resolver la 3ª.

El humano tiene veto asíncrono: toda `derived-decision` es trazable y
revertible; si el humano la revoca, el correctivo es mecánico.

## Regla dura de citación (2026-07-08, incidente del drift λ)

Toda cita de ADR/spec/convención en una decisión (derivada o autónoma), en un body de issue o en un skill DEBE ser **textual, copiada del fichero fuente** y entrecomillada como blockquote — jamás parafraseada ni «recordada». Verificación mecánica: la frase citada debe existir literalmente en el doc referenciado (grep). Una paráfrasis presentada como cita es cómo entró el drift de la cadena M4b (autonomous-decision de 2026-07-08T10:19Z acuñó «cero re-simulación» atribuido a ADR-206·R·2 §1, que no lo contiene; el Architect lo propagó a #1134 sin verificar; tres issues y cuatro PRs se construyeron sobre la cita falsa). La regla obliga a TODOS los emisores: Creator, architect-resolve y el propio Architect.
