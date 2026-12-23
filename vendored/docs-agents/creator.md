<!-- Las referencias ADR-NNN, #issue y fechas de incidentes de este doc son del repo de ORIGEN del framework (provenance histórica), NO del repo consumidor. No las resuelvas contra el decisions.md local. -->
<!-- synced from agent-pipeline@v1 — DO NOT EDIT locally; changes arrive as sync PRs -->

# Creator — Autoría de issues y patrón de invocación

> **INVARIANTE DE PUSH — LÉELO ANTES QUE NADA (prevalece sobre cualquier prosa, incluido ADR-020):**
> - **Consumidores (finplan, wmcb):** NO tocas `.github/workflows/**`. Punto (ADR-020).
> - **Central (`agent-pipeline`):** SÍ trabajas workflows. **Commitea TODO en local** (workflows incluidos). Tu `git push` en sesión **será rechazado** para `.github/workflows/**` — es lo ESPERADO, **no es blocker, no es `[NEEDS-HUMAN]`**: el post-step «Push residual con token de workflows» publica tus commits y abre/actualiza el PR. Esto aplica a TODA sesión del central: creación, nits, re-arms.
> - **Diffs en prosa en vez de commits = trabajo PERDIDO**: ningún mecanismo los consume (falsos positivos reales: central#56 → rescate abrió PR #66; nit-round de PR #104 → deadlock de 3h).

> Guía operativa para redactar issues que el Creator agent ejecuta como PRs. Equivalente al `reviewer.md` (criterio del Reviewer) y `architect.md` (rol del Architect), pero del lado del **input** que llega al Creator, no del lado del agente.

## Rol del Creator

`anthropics/claude-code-action@v1` corriendo en `.github/workflows/claude-code.yml`. Modelo: `claude-opus-4-8`. Cap: `--max-turns 100`. Permission mode: `bypassPermissions`. Auth: **una sola vía, elegida por el propietario** con la variable de repo `PIPELINE_CLAUDE_AUTH` — `max` (default) ⇒ solo OAuth Max; `api` ⇒ solo `ANTHROPIC_API_KEY`. El env `ANTHROPIC_API_KEY: ""` del step sigue blindando el fallback implícito; si falta la credencial del modo activo, el Creator falla en rojo en lugar de facturar por otra vía.

Diferencia clave con el Reviewer: ambos son **black box** post 2026-05-19 (usan `claude-code-action@v1`, no podemos instrumentar tools individuales). Hasta 2026-05-19 el Reviewer fue script propio (`scripts/reviewer.mjs`) con footer transparente; se migró a action por incompatibilidad OAuth + Messages API (ver skill `quota-tokens`). Toda inferencia sobre coste/comportamiento ahora viene del log de la action (con `show_full_output: false` por seguridad — los turns individuales no están en stdout) y del comentario que cada agente actualiza.

## Patrón canónico de invocación

### Issue body con `@claude`

El trigger del workflow es la frase literal `@claude` en el body del issue (o en un comment, según configuración del workflow). **SIEMPRE** incluirla en la línea inicial del issue body. Sin ella, el Creator no se activa.

Patrón recomendado:

```markdown
> @claude — [descripción corta en 1-2 frases del PR a ejecutar].
> El archivo `XXX.zip` está en la raíz de la rama de este PR si aplica.
```

### Material grande: zip-en-rama, no body

Para texto literal o código grande que el Creator tiene que aplicar/copiar (e.g., un ADR de 100+ líneas, una librería externa, un patch grande):

1. **NO pegarlo en el issue body**. Cada turn del Creator re-incluye el prompt completo en su contexto → 100 líneas de texto literal × 100 turns = overhead grande de tokens, y el Creator probablemente lo procesa con `Edit` línea a línea (caro).
2. **SÍ pegar como zip en la raíz de la rama** del PR. El Creator hace `cat archivo >> destino` o `mv archivo destino` en 1-3 turns vs ~10-30 turns de copy-paste literal.

#### Variante recomendada: zip-en-base (cero directivas no-estándar)

Procedimiento canónico actual del proyecto (2026-05-18 en adelante, refinado tras caso histórico documentado abajo):

1. **El humano commitea el zip a la rama base directamente** antes de invocar:
   ```bash
   git checkout <rama-base>
   cp ~/adr-XXX-block.zip ./
   git add adr-XXX-block.zip
   git commit -m "chore(transient): adr-XXX-block.zip — REVERT if Creator fails"
   git push origin <rama-base>
   ```
   Requiere permiso de push directo a la rama base (admin override de branch protection si aplica).

2. **Humano invoca `@claude` en el issue**. El Creator usa flujo default:
   - Crea rama propia `claude/issue-{N}-{timestamp}` desde la rama base.
   - Ve el zip en la raíz (commit transitorio del humano lo incluye en la rama base).
   - Aplica el contenido.
   - **Borra el zip como parte de uno de los commits del PR** (`git rm adr-XXX-block.zip`).
   - Push + apertura automática del PR contra la rama base.

3. **Cuando el PR se mergea**, la rama base queda sin zip + con los cambios aplicados. Git history mantiene el commit del humano (zip añadido) + commit del Creator (zip borrado + cambios).

**Verificación previa OBLIGATORIA en el issue**:

```bash
ls <NOMBRE-ZIP>.zip
# Si "No such file", ABORTAR con comentario explicando.
# NO improvisar el contenido — causaría divergencia con el texto canónico que el humano preparó.
```

**Ventajas vs variante "zip-en-rama del humano"**:

- CERO directivas no-estándar en el issue (no "trabaja en esta rama", no "abre PR con gh pr create").
- Flujo Creator default → PR automático sin intervención del humano.
- Simétrico con cualquier otro PR del Creator. Misma plantilla de issue.
- Sin "rama zombi" del humano tras el merge.

**Riesgos (mitigables)**:

- Si el Creator falla (max_turns, auth), el zip queda residual en la rama base. Humano hace `git revert HEAD` o `git rm` + commit limpio. ~30 seg.
- Develop deja de ser "estado canónico del motor" durante el período entre commit del humano y merge del PR (segundos a minutos). Cosmético en flujo serial.
- Requiere permiso de push directo a la rama base.

#### Variante alternativa: zip-en-rama del humano (cuando no hay push directo a la rama base)

Si por branch protection u otra razón el humano NO puede pushear directo a la rama base, usar el patrón antiguo documentado en la skill `delivery-bundles` §"Instrucción explícita 'no crear rama nueva'" + §"Trade-off 'no crear rama nueva' + 'PR automático'". Requiere DOS directivas obligatorias en el issue body:

1. *"Trabaja en la rama `<NOMBRE-RAMA>` directamente. NO crees una rama nueva."*
2. *"Tras el push, abre PR contra la rama base con `gh pr create --base <rama-base> --head <NOMBRE-RAMA> --title '...' --body-file '...'`. NO mergees."*

Si falta cualquiera, el flujo falla (caso histórico abajo).

> **Excepción deliberada a draft-first (AP-047).** Esta variante de nicho abre el PR **no-draft** con `gh pr create` de un solo golpe (rama del humano ya con todo el trabajo, sin ciclo de hitos), así que NO aplica el patrón draft-en-primer-hito de la § «Cuándo abrir el PR»: no hay hitos incrementales que un draft proteja, y el flujo estándar draft→`ready` no encaja. La review dispara por la vía normal (`open-review-failsafe` / `needs-review` al existir el PR no-draft). Queda como excepción documentada, no como olvido. **La mecanización de AP-057 no la toca, y es por construcción, no por suerte:** el hook `draft-pr-on-push` solo actúa sobre ramas que parsean `^claude/issue-<N>-`, y esta variante trabaja sobre la rama del HUMANO — el hook sale fail-open en su paso 3 y no abre nada. La excepción sobrevive intacta sin necesidad de un caso especial en el hook.

#### Modos de fallo y casos históricos

- **Variante base, zip no presente**: el Creator detecta con verificación previa y aborta. Sin coste perdido.

- **Variante rama del humano, falta directiva 1** ("trabaja en esta rama"): el Creator crea su rama desde la rama base, NO ve el zip, **improvisa transcribiendo desde el spec del issue**, gasta turns. Caso histórico: 2026-05-18 PR-basis-nominal-core primer intento (issue #131): el zip estaba en `Issue-basis-nominal-core` pero el Creator arrancó en `claude/issue-131-...` y no encontró el zip. Improvisó el ADR-039-bis manualmente desde el spec, completó 3/14 items, se quedó sin turns. Coste: ~$6 reportado + run perdido. **El humano refinó el protocolo a "zip-en-base" para eliminar esta clase de fallo entera.**

- **Variante rama del humano, falta directiva 2** ("tras el push, abre PR"): el Creator commitea y pushea, deja link "Create PR ➔". Humano abre PR a mano o reinvoca. Caso histórico: PR3-bis (mayo 2026) tercer turno. Coste: round-trip humano evitable.

### Workflows files: régimen por repo

- **Consumidores (finplan, wmcb):** el Creator NO modifica `.github/workflows/*` (ADR-020 + freeze de workflows de consumidor). Si el PR requiere tocar un workflow, lo hace el humano a mano; el issue debe indicarlo explícitamente.
- **Central (`agent-pipeline`, AP-012 enmiendas 2026-07-15/16):** el Creator SÍ trabaja workflows, con una mecánica en dos tiempos que DEBE conocer para no mal-clasificar su cierre:
  1. **Commitea en local TODO el trabajo** (workflows incluidos) — persistencia incremental normal.
  2. **Su `git push` en sesión SERÁ RECHAZADO** si el diff toca `.github/workflows/**`: la action pisa las credenciales del checkout (`configureGitAuth` borra el extraheader y re-autentica `origin` con su token de App, sin permiso `workflows`). Esto NO es un blocker: el post-step «Push residual con token de workflows (post-sesión)» publica la rama con el PAT del secret y abre el PR si falta.
  3. **Cierre correcto:** informa «commits locales listos; la rama y el PR los publica el post-step de rescate». **JAMÁS** emitas `[NEEDS-HUMAN]`, pidas al humano aplicar un parche, ni vuelques el diff como comentario por «falta de permiso de push a workflows» — es el flujo NORMAL del central, no una escalada (falso positivo observado: central#56, run 29480172647, que pidió parche manual mientras el rescate abría el PR #66 dos minutos después).

## Estructura recomendada del issue body

Plantilla en orden:

1. **Línea trigger** (`@claude` + descripción de 1-2 frases).
2. **Estado de partida** (verificable con `grep` o equivalente) con criterio de aborto si no se cumple.
3. **Procedimiento** (si hay zip o pasos manuales no obvios).
4. **Scope del PR** (secciones A, B, C... cada una con cambios concretos y referencias a líneas aproximadas).
5. **Tests requeridos** (con número de tests, no descripción vaga) + **Protocolo de tests**: solo ficheros afectados (con el comando por-fichero definido en tu ANEXO de rol), NUNCA la suite completa.
6. **Bump de versión + CHANGELOG** explícitos.
7. **Criterios de aceptación** (lista numerada con `✅`), cerrando con **un paso de verificación end-to-end** que demuestre que el conjunto funciona (comando concreto + resultado esperado), y la regla de **evidencia**: el comentario de cierre pega la salida literal de typecheck + tests afectados (CLAUDE.md § "Evidencia, no afirmación").
8. **Out of scope** (qué NO toca este PR).
9. **Labels sugeridos**.

Lo que **NO incluir**:

- Texto literal grande (>50 líneas) → va en zip.
- Justificación exhaustiva del cambio → va en el ADR (referenciar el ADR, no repetirlo).
- Pseudo-código de cada línea → suficiente con interface/firma + descripción.

## Al arrancar: enmiendas en vuelo y hallazgos de crítica sin resolver (central#327, AP-128)

Un humano o el Architect puede enmendar el encargo mientras trabajas, o antes de que tu eslabón se arme, con un comentario de confianza que lleva el marcador `enmienda` en línea propia (sobre el issue o sobre su PR, sin ping). Tu contexto NO ve el marcador: la action quita los comentarios HTML del prompt. Por eso el arranque es mecánico:

1. **Al arrancar, antes de tocar código**, lee `.enmiendas-pendientes.md` en la raíz del workspace. Lo escribe la foto pre-sesión de `claude-code.yml` con TODAS las enmiendas sin acuse del issue y de su PR (cuerpo íntegro e id) y los disparos diferidos sin entregar. Si no existe, no había nada pendiente al arrancar. Si existe y no lo lees, el turno se re-arma y el merge queda bloqueado. El fichero está fuera del árbol (`.git/info/exclude`): no lo commitees.
2. **Aplica cada enmienda** como parte del encargo. Prevalece sobre el issue y sobre el ruling donde difieran, salvo que diga otra cosa.
3. **Acusa CADA id SIEMPRE en un comentario NUEVO con `gh api`** (mismo canal que `pr-body-declarado`), **nunca en tu comentario de seguimiento**: ahí la action quita los comentarios HTML y el marcador se pierde (AP-028), así que el acuse no cuenta y el turno se re-arma NULO (central#348). Cada id en línea propia y como comentario HTML: `enmienda-aplicada: <id>`. Copia además esa misma línea, en línea propia, en el body del PR en cada `gh pr edit` **y dentro del bloque `pr-body-declarado`** si el body lo publica el post-step a partir de ese bloque: el body del PR también cuenta como acuse (mismo gate: `claude[bot]` o TRUSTED). Si no puedes o no debes aplicarla, usa `enmienda-rechazada: <id>` y explica el motivo en prosa. El post-step pasa entonces el turno al humano con `human-needed`. Sin acuse, la enmienda sigue pendiente: al acabar tu turno se re-arma (una vez por conjunto; tope 3 en 24 h por conjunto que se solapa con lo pendiente, no por ítem), un `LGTM` no cuenta y `epic-merge` no mergea.
4. Un **re-arm** (`rearm-enmienda`) llega como ping normal y enlaza lo pendiente. Un **disparo diferido** es un ping que llegó con otro Creator tuyo en vuelo: el guard de vuelo único lo difirió en vez de descartarlo, y se entrega al cerrar el turno. Atiéndelo como cualquier ping. Solo se difieren pings (una línea que empieza por la mención de arm, o el sentinel `ping-creator`); un evento sin ping deja `disparo-sin-ping` y no se entrega. Si tu sesión termina `success`, los disparos que traía tu foto pre-sesión quedan entregados (`enmiendas-entregadas`) y no se re-arman (central#348).
5. **Hallazgos de crítica sin resolver (AP-128, central#371).** Si tu arm es el de ronda 3 del Critic («Arm tras ronda 3 bloqueante», el issue lleva `critica-na`), ese comentario lista los hallazgos «(ronda 3, sin resolver)» y «(nuevo)», uno por línea. **Antes de tocar código** publica con `gh api` (no en tu comentario de seguimiento: ahí se pierde el HTML, AP-028) un comentario cuya primera línea sea `<!-- critica-leida -->` y, por hallazgo, una línea `[Letra] aplico` o `[Letra] no aplico: <por qué>`. Aplicar un hallazgo es ejecutarlo sin decidir diseño; si exige una decisión que el issue no toma, es «no aplico» con la decisión que falta, y sigues por resolver-protocol. Sin ronda 3-bis ni `human-needed`: la declaración es lo que la mensual mide.

## Decisiones de diseño a mitad de issue (resolver-protocol)

Si topas con una decisión de diseño no cerrada, ANTES de declarar escalada aplica `docs/agents/resolver-protocol.md`: si es derivable (cita verbatim de ADR/spec que la implica), resuélvela publicando el bloque `<!-- derived-decision -->` y continúa; si no lo es —contrato del motor, semántica, ADR nuevo, conflicto entre ADRs— escala como hasta ahora. Cap 2 por issue.

### Materializar la escalada: tabla de decisión (blocked vs escalated vs NEEDS-HUMAN)

Cuando NO puedes resolver por resolver-protocol y tienes que ESCALAR, el marcador de cierre que emites depende de DÓNDE estás y de QUIÉN debe resolver. Emitir el equivocado degrada la escalada a anomalía o la manda al dueño incorrecto. **La escalada NO vive en prosa: sin el marcador correcto ningún estado de despacho se materializa** (causa raíz de finplan#1391, AP-017: escalada correcta en prosa ⇒ `turno-de-nadie` ⇒ rescatada por fallback 22 min tarde).

| Situación | Marcador de cierre | Qué materializa el post-step | Dónde lo emites |
|---|---|---|---|
| Paras **SIN PR abierto**, decisión derivable-por-Architect (serie/emisión ausente del estado derivado, hueco de dimensionado, ambigüedad de ADR que un `autonomous-decision` cierra) | `[CREATOR-BLOCKED]` (texto, línea propia) | `stalled` (PAT ⇒ architect-resolve por evento) + retira `serial-activo` + pop de cola | **PRIMERA línea de tu comentario de cierre** en el **ISSUE** (ver § Canal) |
| Paras **CON PR abierto**, decisión derivable-por-Architect desde dentro del loop (gate numérico de ADR tipo A3′, ambigüedad de diseño) | `[CREATOR-ESCALATED]` (texto, línea propia) | `stalled` (PAT ⇒ architect-resolve por evento) + `estado:esperando-architect` (el dispatcher de turno cede) | **PRIMERA línea de tu comentario de cierre** en el **PR** (ver § Canal) |
| Decisión genuinamente **HUMANA** (contrato público exportado, semántica numérica/precisión, ruta security-sensitive, ambigüedad del Reviewer) | `[NEEDS-HUMAN]: <razón>` (texto, ABRIENDO su línea) | `human-needed`, para el loop hasta humano | Comentario de cierre (texto, no HTML: sobrevive) |
| Concluyes tras re-verificación que **el alcance YA está completo en la rama base** y NO queda PR que abrir (p.ej. el fix llegó por otro PR; el trabajo ya está mergeado) — **estado terminal, NO escalada** | `[ALCANCE-COMPLETO]` (texto, línea propia) | retira `serial-activo` si la tenías + pop de cola + `estado:cierre-pendiente-humano` + `stalled` (AP-037: architect-resolve verifica el veredicto contra HEAD y cierra `completed`; **NO** `human-needed`) | **PRIMERA línea de tu comentario de cierre** en el **ISSUE** (ver § Canal) |
| Respuesta conversacional normal (converger con el Reviewer, contestar una pregunta) | ninguno (o `@reviewer` según CLAUDE.md § Loop protocol) | — | — |

Reglas duras: `[CREATOR-ESCALATED]` es el complemento EXACTO de `[CREATOR-BLOCKED]` — **JAMÁS emitas `[CREATOR-ESCALATED]` sin PR abierto** (usa `[CREATOR-BLOCKED]`) ni **`[CREATOR-BLOCKED]` con PR abierto** (usa `[CREATOR-ESCALATED]`); **JAMÁS uses ninguno de los dos para una decisión humana** (eso es `[NEEDS-HUMAN]`, intacto). Los tres tokens terminales son **TEXTO anclado a inicio de línea** (AP-035): el post-step los detecta por regex anclada, nunca como substring en medio de prosa (clase PR #1133) — por eso **JAMÁS reproduzcas un token `[CREATOR-*]`/`[ALCANCE-COMPLETO]` a inicio de línea fuera de la declaración misma** (si necesitas citarlo, hazlo inline entre backticks). La decisión concreta que escalas va en la PROSA del mismo comentario de cierre (qué gate, qué ADR, qué ambigüedad) para que architect-resolve rule sin re-derivarla; el token de la primera línea es lo que la materializa.

`[ALCANCE-COMPLETO]` NO es una escalada: es el veredicto terminal «no queda nada que codear ni que abrir». Distínguelo de `[CREATOR-BLOCKED]` (no puedes avanzar por un hueco → alguien debe resolver) y de `creator-muerto-sin-pr` (dejaste commits ahead sin abrir PR → hay que abrirlo): emítelo SOLO si verificaste que el alcance está íntegro en la rama base y NO tienes commits ahead pendientes de PR. Falso positivo típico: el fix del issue entró por otro PR (polaridad `partial` mal marcada) y una re-verificación posterior confirma que no queda trabajo — SIN este token, el post-step lo clasifica como terminal no-declarado y lo enruta a architect-resolve vía `stalled` (AP-036; hasta entonces degradaba a `human-needed` — central#46, AP-020 — poniendo al humano de primera línea). El cierre lo ejecuta architect-resolve tras verificación materializada contra HEAD (AP-037, que rectifica la sobre-generalización de AP-019); tú solo materializas el veredicto — jamás cierres tú.

### Canal de los tokens terminales: PRIMERA línea del comentario de cierre (AP-035, enmienda de canal a AP-028)

Los tres tokens terminales (`[CREATOR-ESCALATED]`, `[CREATOR-BLOCKED]`, `[ALCANCE-COMPLETO]`) son **TEXTO en línea propia** y van como **PRIMERA línea de tu comentario de cierre**, antes del título — el resto del comentario (título, informe, checklist) sigue igual. Por qué este canal y no otro (historia de la clase): el tracking comment de `claude[bot]` **elimina el HTML pero conserva el texto** (AP-013 — por eso `[NEEDS-HUMAN]`, texto, nunca falló); y la posición de **apertura** es la clase de regla que empíricamente cumples (AP-011, PR #74: mover el closing tag a la cabecera convirtió una clase 0/N en compliant), mientras que un paso procedimental FINAL —como era el comentario separado vía `gh api` de AP-028— es la clase que empíricamente se cae (5 escaladas legítimas degradadas a «no-declarada», 3 de ellas POSTERIORES a AP-028: finplan#1484, #1510, #1531).

Ejemplo de apertura de un cierre de escalada sin PR:

```markdown
[CREATOR-BLOCKED]
### <issue> — escalada (resolver-protocol): <qué no casa>
<informe: evidencia file:line, espacio de decisión, qué necesita el Architect>
```

**Belt (no vía primaria):** el marcador HTML legacy en comentario SEPARADO vía `gh api` (`<!-- creator-blocked -->` / `<!-- creator-escalated -->` / `<!-- creator-alcance-completo -->`, canal AP-028) sigue siendo aceptado por el post-step y por los cinturones del Watchdog — si dudas de haber emitido bien la primera línea, puedes añadirlo, pero la vía primaria es el token de apertura: no tiene ventana de muerte (viaja EN el cierre, no después) ni paso extra que olvidar. `[NEEDS-HUMAN]` queda como estaba: texto abriendo su línea en el cierre.

### Token-first en turnos que cierran SIN push (AP-095, central#236)

**Regla dura.** Si tu turno va a cerrar **sin push** —no has empujado commits en este turno: respondes en prosa, escalas, declaras alcance completo, o tu único cambio es un `gh pr edit` del body—, el token terminal es tu **PRIMER acto de publicación del cierre**: la primera línea del primer comentario de cierre, publicada **ANTES** de redactar el análisis largo: publica primero el token con una línea de resumen y amplía después **en ese MISMO comentario**, sin quitar el token de su primera línea. Así, si la sesión muere a mitad del análisis, el terminal ya está declarado y el post-step lo detecta por los canales de siempre (AP-035/AP-028). Sin mecánica nueva: cambia el ORDEN, no el canal. Las tres generaciones anteriores del fix (AP-011 posición, AP-028 belt HTML, AP-035 texto anclado) atacaron el formato; el modo que queda es de timing, porque el token era lo ÚLTIMO que hacía la sesión (5 `escalada-materializada` en 2 ciclos, aud. asesoramiento#2205/#2225). Es la doctrina push-primario (AP-079: la transición ocurre antes de la prosa) llevada al único terminal que aún dependía del final de la sesión.

**El vocabulario depende del CONTEXTO: un token de la otra tabla es un terminal no-declarado.** El post-step del ISSUE y el Auto-label del PR leen tokens DISTINTOS (aud. asesoramiento#2371: `NEEDS-HUMAN` emitido en un issue sin PR ⇒ `stalled` 2 h 21 min hasta el ruling):

| Dónde cierras | Tokens válidos (primera línea) | Lo que NO vale ahí |
|---|---|---|
| **ISSUE sin PR abierto** | `[CREATOR-BLOCKED]` (bloqueo que debe resolver otro; si la decisión es humana, dilo en la prosa y architect-resolve la escala) · `[ALCANCE-COMPLETO]` (no queda nada que codear ni que abrir; una «verificación humana pendiente» sobre alcance ya entregado es ESTO, no una escalada) | `[NEEDS-HUMAN]`, `@reviewer`, `[READY-TO-MERGE]`, `[CREATOR-ESCALATED]`: el post-step del issue no los reconoce |
| **PR (turno del loop)** | `@reviewer` (obligatorio si no hay push) · `[CREATOR-ESCALATED]` · `[NEEDS-HUMAN]: <razón>` · `[READY-TO-MERGE]` (con la restricción de épica de `CLAUDE.md`) | `[CREATOR-BLOCKED]`, `[ALCANCE-COMPLETO]` |

**Un turno cuyo único cambio es `gh pr edit` es un turno SIN push.** Editar el body (p. ej., un NITS que solo pedía corregir el body) no mueve el HEAD, así que ni el push-primario (AP-079) ni el failsafe `comment-only` (AP-071) lo ven. Ciérralo con `@reviewer` en la primera línea (PR #2365 de asesoramiento: cerró sin tag ⇒ `escalada-materializada-con-pr` ⇒ architect-resolve 9 min para decir «le faltó el tag»).

**Un solo comentario en el PR; en el issue, cualquiera fresco.** El Auto-label del PR lee `@reviewer`, `[NEEDS-HUMAN]` y `[READY-TO-MERGE]` SOLO en el ÚLTIMO comentario de `claude[bot]` (el post-step de escalada busca `[CREATOR-ESCALATED]` en todos los frescos). Si en un turno de PR publicas un comentario propio DESPUÉS del que lleva el token, ese pasa a ser el último y el token no cuenta: turno sin tag ⇒ `escalada-materializada-con-pr`. En el PR, el análisis va en el mismo comentario que el token (normalmente el tracking comment). En el ISSUE, el post-step busca `[CREATOR-BLOCKED]`/`[ALCANCE-COMPLETO]` en TODOS los comentarios frescos de la sesión, así que un comentario posterior no lo tapa.

**Costura con el push:** aplica la regla cuando ya sabes que el turno cierra sin push. Si después pusheas en el mismo turno, el push cierra el turno (AP-079) y el `@reviewer` ya publicado es redundante pero tolerado. Los tokens terminales de issue (`[CREATOR-BLOCKED]`, `[ALCANCE-COMPLETO]`) nunca coexisten con commits ahead sin PR (ver la tabla de decisión de arriba).

**Merge reservado al propietario por el Reviewer (AP-095, central#262).** Si el Reviewer te convoca con un `REVIEW` que lleva en su cabecera una línea `[NEEDS-HUMAN]: <decisión>` y te pide reservar el merge, no cambies nada. Cierra el turno con `[NEEDS-HUMAN]: <la misma decisión>` en la primera línea. Es lo que materializa `human-needed`, el kill-switch de `epic-merge`. El `REVIEW` por sí solo ya evita el `lgtm` y, con él, el merge.

### Si la apertura del PR falla por credencial caducada: caso particular de la cadencia (AP-030, generalizado por AP-042)

Este es un **caso particular** de la cadencia de hito de arriba (§ «El push de hito no está completo sin el bloque `pr-body-declarado`»): si mantuviste el bloque al día por hito, la declaración FIEL YA existe cuando el token caduca y no tienes que hacer nada especial. Esta sección conserva el manejo específico de la emergencia.

Tu auth es un App token de `claude[bot]` con **TTL ~1h** (ver § Rol). Si tu sesión se alarga (deps + suite por lotes + pre-reviewer) el token puede **caducar a mitad de sesión**, y entonces `gh pr create` falla por credencial expirada DESPUÉS de que ya empujaste tus commits (la rama queda ahead sin PR). No re-intentes indefinidamente ni pares en silencio: la red por-estado del post-step (AP-023) abrirá el PR desde la rama con el **PAT** (credencial no ligada a la vida de tu sesión) — pero sin tu bloque declarado lo abre con **`partial-pr` forzado**, IGNORANDO el alcance real que solo tú conoces (AP-054 rescata lo que puede citando tu último comentario público bajo «Alcance restante», pero eso es una red de transporte: **no restituye tu polaridad**, que es la mitad cara). Esa polaridad falsa desata una cascada cara (parcial fantasma: re-arm nulo + belt AP-026 + watchdog falso-positivo + arm manual del `launch-next` — 5-whys finplan#1481).

**Para que el post-step abra el PR FIEL (polaridad + body reales ⇒ cascada cero):** si aún no lo habías publicado por cadencia, publica AHORA el **body ÍNTEGRO del PR** que ibas a abrir en un **comentario SEPARADO vía `gh api` en el ISSUE** (mismo canal que los marcadores terminales — conserva el HTML; el tracking comment lo perdería, AP-028), delimitado por los marcadores `<!-- pr-body-declarado:start -->` / `<!-- pr-body-declarado:end -->` en **línea propia**. El body declarado DEBE contener, cada uno en su línea:

- tu marcador de polaridad REAL anclado (`<!-- full-pr -->` o `<!-- partial-pr -->`), exactamente uno — en la emergencia sueles tener el alcance completo, así que aquí normalmente `<!-- full-pr -->`;
- la referencia consistente con la polaridad: `Closes #N` con `full-pr` (restituye el cierre automático del issue y el consumo de `launch-next` por epic-merge al mergear), `Refs #N` con `partial-pr` (NO cierra el issue);
- la huella `pre-reviewer: ejecutado · N hallazgos · M aplicados` (o `pre-reviewer: no ejecutado — <motivo>`).

```bash
gh api repos/{owner}/{repo}/issues/<N>/comments -f body="$(cat <<'EOF'
<!-- pr-body-declarado:start -->
Closes #<N>

<resumen de cambios y blast radius>

pre-reviewer: ejecutado · N hallazgos · M aplicados
<!-- full-pr -->
<!-- pr-body-declarado:end -->
EOF
)"
```

El post-step lee este bloque (freshness: solo cuenta si viene de tu MISMA sesión, la que dejó la rama ahead; marcadores HTML anclados, jamás substring de prosa) y abre el PR con ESE body y ESA polaridad. Si el bloque no existe, no es fiel (falta `Closes #N` o la polaridad no está anclada/es ambigua), o viene de otra sesión, el post-step cae al `partial-pr` forzado residual. Reviewer + CI siguen siendo gates completos del PR resultante, así que una declaración `full-pr` con commits faltantes no se cuela: es el camino estándar `opened`-por-PAT ya ejercitado.

Esto es solo para la muerte por **credencial caducada con rama ya ahead**: si paras por un hueco de diseño usa `[CREATOR-BLOCKED]`; si el alcance ya está completo sin PR que abrir usa `[ALCANCE-COMPLETO]` (tabla de arriba).

## Subagentes (contexto separado — úsalo para no quemar el tuyo)

Tienes dos subagentes en `.claude/agents/`. Cuándo invocarlos:

- **`investigador`** — al arrancar el issue, si necesitas mapear un área o verificar anclas antes de editar. La exploración NO debe consumir tu contexto de implementación: delega, recibe hallazgos anclados, implementa. Si reporta DISCREPANCIAS con las anclas del issue, corrige el plan antes de tocar código; si reporta DEPENDENCIAS DETECTADAS que bloquean el alcance, aplica el protocolo de PR híbrido en vez de improvisar.
- **`pre-reviewer`** — **paso RECOMENDADO, no obligatorio (AP-095, central#187)**: úsalo si el harness te deja invocarlo. UNA sola pasada sobre el diff COMPLETO, en el hueco (b) del orden de cierre (§ «Cuándo abrir el PR»): después de dejar el body definitivo y antes de `gh pr ready`. Aplica solo hallazgos de corrección/alcance; su informe no es el Reviewer: no re-invoques tras aplicar (el loop real es con Opus). **El `ready` NO depende de él.** Si el subagente no está disponible, o la sesión no llega a correrlo, el PR se marca `ready` igual con la huella `pre-reviewer: no ejecutado — <motivo>`. No sustituyas el subagente por una «revisión adversarial inline» que declares como ejecutada: la huella `ejecutado` es solo para el subagente.

## Budget de turns: heurísticas

Cap operativo: 100 turns. Si la suma estimada supera 70, dividir el PR.

| Tipo de trabajo | Coste aproximado | Notas |
|---|---|---|
| Cambio de shape en un type (1 archivo) | ~3-5 turns | Read del archivo + Edit |
| Cambio de firma de N funciones | ~5N turns | Read + Edit por callsite |
| Cambio de fórmula concentrado | ~5-10 turns | Si la fórmula vive en pocas funciones |
| Validación nueva | ~3-5 turns | Edit del validador + tests |
| Tests nuevos por bloque de 5-7 | ~10-15 turns | Bloque coherente con setup compartido |
| Tests existentes a editar individualmente | ~1 turn cada | Si hay N tests, son N turns |
| Tests existentes con mismo rename (batch sed) | ~3 turns total | Grep + sed + verificación |
| Sincronización docs prosa por punto | ~2-3 turns cada | Localizar + Edit + verificar |
| Copy-paste literal de >50 líneas en body | ~5-10 turns | Mejor zip-en-rama |
| Aplicar zip-en-rama (cat/mv) | ~3 turns | Cualquier tamaño |
| Regenerar fixture pinned | ~5-10 turns | Ejecutar script + verificar + comparar |
| suite completa con ajustes iterativos | ~10-30 turns | Variable según fallos |
| Bump + CHANGELOG | ~3 turns | Edits localizados |
| Update del comment de progreso | 1 turn cada vez | Limitarlos a fin de sección |
| Lectura exploratoria del repo (Read en archivos nuevos para el Creator) | ~5-15 turns | Antes de cambios invasivos |

**Suma ejemplo (PR razonable, debería caber en 100)**:
- Shape change + firmas: 15
- Fórmula nueva: 10
- Tests nuevos: 12
- Tests existentes via sed: 3
- Fixture regen: 10
- Bump + CHANGELOG: 3
- Verificación final + ajustes: 20
- **Total: 73**. Margen aceptable.

**Suma ejemplo (PR que NO cabe, dividir)**:
- Shape change + firmas: 15
- Fórmula nueva: 10
- Tests nuevos: 12
- Tests existentes via sed: 3
- Fixture regen: 10
- **Sincronización docs/design (10 puntos): 25**
- Bump + CHANGELOG: 3
- Verificación final: 20
- **Total: 98**. Sin margen. Dividir docs en PR separado.

## Patterns que matan el budget

Por orden de severidad observada:

1. **Sincronización masiva de docs prosa** (>3 puntos a sincronizar). Lineal en turns sin compresión. **Regla**: cuando hay >3 puntos, sincronización va a PR separado.

2. **Rename de campo público con N callsites/tests dispersos**. Cada uno es un turn de open-edit-verify. **Mitigación**: instruir batch con sed/awk + inspección previa explícitamente en el issue.

3. **Copy-paste literal grande dentro del body del issue**. **Mitigación**: zip-en-rama.

4. **Updates frecuentes del comment de progreso**. Si el todo list tiene 14 items y se marca tras cada uno → 14 turns en housekeeping. **Mitigación**: instruir "actualiza al final de cada sección, no tras cada subtarea".

5. **suite global con cadena de fallos iterativos**. Si los tests existentes asumen un patrón que cambia, el Creator itera ajustes-test-ajustes-test. **Mitigación**: separar el cambio que rompe tests (sed batch primero) del cambio que añade lógica.

6. **Lectura exploratoria reactiva**. Si el issue no nombra los archivos clave, el Creator hace `Glob` + `Grep` + `Read` en cascada para descubrirlos. **Mitigación**: el issue debe nombrar archivos y líneas aproximadas explícitamente.

## Mitigaciones específicas

### Para renames batch

```markdown
### F. Tests existentes con `.basis` o `basis:`

Hay ~27 líneas en 6 archivos. Listado verificable:

```bash
grep -n "\.campoViejo\b" <ruta-del-paquete>/*.test.ts
```

**Hacer batch con `sed`** tras inspeccionar manualmente que el patrón es seguro:

```bash
sed -i 's/\.campoViejo\b/\.campoNuevo/g' <ruta-del-paquete>/*.test.ts
```

Verificar con un grep posterior que ya no quedan menciones de `.basis` en tests. 1 turn de inspección + 1 turn de sed + 1 de verificación = 3 turns vs ~27 con Edit individual.
```

### Para zips-en-rama

```markdown
## Procedimiento ADR (primer commit del PR)

El bloque del ADR está en `adr-XXX-block.zip` en la raíz del repo.

\`\`\`bash
unzip adr-XXX-block.zip -d /tmp/adr
# Destino según `layout` en adr-lint.config.json (protocol.md § «Dónde va una ADR según el layout», AP-111):
#   "dir"              → ADR nueva: cp /tmp/adr/adr-XXX-block.md <dir>/ADR-XXX.md && node scripts/adr-index.mjs
#                        (rectificación: añadir al final de <dir>/ADR-NNN.md, nunca en medio)
#   "volumes"/sin config → añadir al final del último volumen de `volumes`; después el TOC del repo, si lo tiene
node scripts/adr-lint.mjs
rm adr-XXX-block.zip
rm -rf /tmp/adr
\`\`\`
```

### Para limitar updates del comment

Añadir al inicio del issue:

```markdown
> @claude — actualiza el todo comment al final de cada sección (A, B, C, ...), no tras cada subtarea individual. Reduce overhead de housekeeping.
```

## Cadena de épica: mergear y lanzar el siguiente (ADR-193)

En régimen de épica (ADR-193) el Creator no se detiene al abrir el PR: cierra el ciclo y encadena.

**Marca de épica:** si el issue lleva la label `epica`, el Creator añade la label `epica` también al PR. El Reviewer la usa para saber que, al dar `LGTM`, debe pingar al Creator (en vez de dejar el merge al humano). **Momento del acto, re-anclado por AP-057:** ya NO cuelga de «al abrir el PR» — con la apertura mecanizada, el PR lo abre normalmente el hook `draft-pr-on-push`, que **no copia labels**, así que un mandato atado a tu `gh pr create` quedaría colgado de un acto que ya no ejecutas. Aplícala **al marcar el draft `ready`** (§ «Cuándo abrir el PR» punto 3), junto con la polaridad definitiva; antes está bien pero no es necesario, porque un draft no despierta al Reviewer. No es un gate de la cadena: `epic-merge` deriva la épica de las labels del **issue**, no del PR (guards `epic-merge.yml`), luego olvidarla no rompe el merge — solo priva al Reviewer de la señal de su § «Cabecera de control de loop».

**Disparador del cierre:** el Creator ejecuta la secuencia de abajo (merge + cadena) en la corrida que **despierta el `LGTM` del Reviewer sobre un PR `epica`**. El LGTM es lo único que lo activa a mergear; antes de eso solo aplica reviews/nits. El **merge y el sentinel de lanzamiento son un único cierre**: el mismo comment con el que el Creator cierra tras mergear lleva el `<!-- launch-next: #N -->`, y de ese comment lo lee el step `launch-next` del workflow. No son dos eventos.

Secuencia:

1. **Aplica reviews y nits.** El Reviewer pinga en cada ronda NITS (ya no solo la primera); aplica y responde hasta que el Reviewer quede limpio (`LGTM` o sin ping). El `CAP` de rondas del workflow escala a humano si no converge. La mecánica de cierre de turno (marcadores `@reviewer` / `[READY-TO-MERGE]` / `[NEEDS-HUMAN]`, re-trigger vía Auto-label, anti-recursión) vive en **CLAUDE.md § "Loop protocol with Reviewer"** — única casa, no se duplica aquí.
2. **Cuando el Reviewer está limpio Y el CI pasa limpio:** el Creator **mergea su propio PR** (tiene `contents: write` + `pull-requests: write`) y **borra la rama**. El "CI limpio" es comprobación MECÁNICA, no supuesto: como la rama puede no tener required-checks que bloqueen el merge, el Creator DEBE confirmar que la conclusión del job `Verify (build, typecheck, test)` del workflow `CI` sobre el head del PR es `success` (vía `gh pr checks <PR>` o la status/checks API) ANTES de mergear. Si está pendiente, espera; si está en rojo o falla/falta, NO mergea → escala (ver abajo). El CI es el único verificador independiente intra-épica; saltárselo vacía la red entera.
3. **Verifica la implementación del issue recién mergeado** contra sus criterios de aceptación, leyendo la rama base fresca.
4. **Señaliza el siguiente issue de la épica para lanzar.** El Creator NO postea el `@claude` del siguiente directamente: sus tools usan el token del job, cuyos eventos NO disparan otro workflow (anti-recursión de GitHub). En su lugar emite el sentinel de cierre `<!-- launch-next: #N -->` (N = número del siguiente issue de la épica); un step de `claude-code.yml` con el PAT `REVIEWER_GITHUB_TOKEN` —el mismo patrón que el step `Auto-label`— postea el `@claude` sobre el issue N, y ESE evento (al venir de un PAT) sí dispara la siguiente corrida del Creator. Si es el último issue de la épica, el Creator NO emite `launch-next` y para: el terminador ya vive en el BODY del issue, horneado por el Architect — `<!-- epic-audit: ... -->` (cierre con auditoría automática, el caso normal) o `<!-- epic-done -->` (cierre sin auditoría, solo si se decidió omitirla deliberadamente). `epic-merge.yml` lee el body del issue al mergear y actúa.

**Escalada — qué para la cadena y llama al humano (NO se auto-resuelve):**
- **CI no pasa:** el Creator interpreta el fallo, lo explica en el PR, y llama al humano. NO intenta arreglarlo a ciegas. El portero es el CI determinista, no el Creator.
- **La verificación del paso 3 encuentra el issue anterior defectuoso:** para y escala. Esto es un *escape del gate* (CI + Reviewer pasaron pero algo está mal); auto-repararlo sería el mismo modelo calificando su propia tarea y enterrando el fallo. Escalar, no autorreparar.
- **`CAP` de rondas agotado** en el loop con el Reviewer: el workflow escala solo.

La cadena es autocontenida frente a señales objetivas (CI, Reviewer, nits) y escala frente a lo que significa que la red falló. Mergear NO requiere OK humano por PR en régimen de épica; el humano aprobó la secuencia por adelantado y prueba al final (ADR-193).

## Reglas absolutas

- **Convenciones de dominio obligatorias**: viven en `docs/agents/creator-annex.md` del repo (i18n, rutas canónicas, zonas de rigor). LÉELO junto a este doc; el Reviewer marca sus violaciones como 🔴.
- **Trigger phrase**: cada issue debe contener `@claude` literal.
- **Workflows files**: en los consumidores el Creator no los toca (ADR-020; el humano a mano). En el central los trabaja y commitea; la rama la publica el post-step de rescate — ver § "Workflows files: régimen por repo". La falta de push en sesión NO es `[NEEDS-HUMAN]` ni blocker.
- **Persistencia incremental**: commit + push tras cada sección con estado verde (typecheck + tests del área OK). NO acumular en working tree esperando "tener todo listo". Detalle en § "Persistencia incremental" abajo.
- **Registro de decisiones (dónde va una ADR)**: lo decide `layout` en `adr-lint.config.json` del repo, no una ruta fija (regla y comando para resolver el destino: `protocol.md` § «Dónde va una ADR según el layout», AP-111). `layout: "dir"` ⇒ ADR nueva = fichero nuevo `<dir>/ADR-NNN.md`; rectificación = añadir al final del fichero de su ADR (`### ADR-NNN·R·k (fecha) — título`); en medio solo se toca el texto de `**Estado:**`; regenerar el índice con `node scripts/adr-index.mjs`; nunca crear un volumen (`adr-lint` da rojo). `layout: "volumes"` o sin config ⇒ al final del último volumen de `volumes`, y si el PR añade/renombra/cambia estado de un ADR, el TOC del repo antes de commitear (`node scripts/generate-toc.mjs` donde exista; CLAUDE.md § "Mantenimiento del TOC"). En ambos, `node scripts/adr-lint.mjs` verde antes de commitear.
- **Append al registro con la base al día (AP-130)**: todo append al registro (rectificación en `dir`, final del último volumen, o el bloque de cierre que exija el anexo del consumidor) es el ÚLTIMO commit del turno y va inmediatamente precedido de `git fetch origin <base> && git merge origin/<base>` (merge, nunca rebase ni force-push sobre la rama publicada); si ese merge conflicta solo en el registro, resuélvelo por concatenación (ancestro + bloque de la base + tu bloque) — la misma regla que aplica el Watchdog (`adr-append-merge.mjs`). Si el merge trae cambios de `.github/workflows/**` de la base, el push en sesión con la credencial de la App puede rechazarse: no es bloqueo ni `[NEEDS-HUMAN]` — en el central publica la rama el post-step de rescate (§ «Workflows files: régimen por repo»); en los consumidores, el rescate de AP-101. Un conflicto solo-append que aparezca DESPUÉS de tu push no lo rebasas a mano: lo resuelve el Watchdog sin sesión LLM.
- **CHANGELOG**: si el PR produce cambio visible para el caller del paquete → entrada en `packages/<paquete>/CHANGELOG.md` (CLAUDE.md § "CHANGELOG y docs de diseño"). Refactor interno puro: no requiere.
- **Status headers de docs/design**: si el PR cambia el status estructural de una sección de un área con doc (`docs/design/<área>.md`) → actualizar el status header.
- **Auth blindaje**: el step `Run Claude Code` del workflow tiene `env: ANTHROPIC_API_KEY: ""` y recibe UNA credencial según `vars.PIPELINE_CLAUDE_AUTH` (`api` ⇒ key; resto ⇒ OAuth Max). NO remover el blindaje ni pasar las dos. Si la credencial del modo falla, el job debe fallar (rojo) en lugar de caer a la otra vía.
- **Rectificación numérica de un ADR**: si el PR enmienda una cláusula CUANTITATIVA de un ADR (banda, umbral, constante, estimador, tamaño de muestra, fórmula), el barrido del literal SUPERSEDIDO sobre el árbol de código —tests incluidos— es DoD, y su salida se pega como evidencia. Ver § "Rectificación numérica de un ADR: barrido del literal supersedido".

## Rectificación numérica de un ADR: barrido del literal supersedido (DoD, AP-063)

Cuando tu PR **enmienda una cláusula CUANTITATIVA** de un ADR —banda, umbral, constante, estimador (media→mínimo, mediana→p95), tamaño de muestra, fórmula—, materializar la rectificación en el fichero que la motivó **NO cierra el alcance**: el número tachado sigue vivo en toda aserción que lo citaba y que tu diff no tocó. Esa aserción no se cae al mergear —sigue verde porque el código aún la satisface por casualidad, o la satisface con el estimador viejo—, así que el fallo no se materializa en tu PR: aparece **después**, como flaky en otra épica, cuando el CI corre con workers paralelos o con otra carga.

Es la misma clase «retirada sin barrer» que la disciplina de retirada aplica al REGISTRO (retirar un módulo ⇒ el grep vacío ES la evidencia), aplicada aquí a las **aserciones ejecutables**. La analogía es del *patrón de evidencia*, no una norma que puedas citar como ya vigente: si tu repo tiene esa disciplina escrita (p. ej. una skill de registro), cítala por su ruta; si no la tiene, este DoD se sostiene por sí solo y no depende de ella.

> **Caso que funda la regla (repesca finplan#1707, aud. finplan#1711).** La enmienda de la cláusula A5 de ADR-210·R·13 re-decidió banda Y estimador («el **mínimo** de N=400 muestras, no la mediana») y se materializó SOLO en `decomposed-visor-schedule.test.ts`. `decomposed-anchored-family.test.ts:345` siguió asertando la banda tachada (`< 50 µs`) por **MEDIA** de N=5.000: bajo CI con workers paralelos la contención infla la media sin regresión real. Coste: CI rojo, un retry del `watchdog-ci-retry`, un slot del Watchdog, hueco de auditoría y un ciclo de correctivo. Un literal muerto de un ADR, no un bug.

**DoD.** Todo PR que rectifique una cláusula numérica de un ADR pega —en el body del PR, junto a la evidencia de tests— la salida LITERAL de un grep del literal **supersedido** sobre el árbol de código vivo, **tests incluidos** (`packages/**` en los consumidores; `vendored/`, `scripts/`, `templates/`, **`.github/workflows/`** y `docs/` en el central — los workflows entran porque ahí viven los `default:` de las entradas reusables y las constantes horneadas en JS embebido, que están FUERA de la superficie que `check-contracts` verifica):

```bash
# La cláusula pasa de «MEDIA de N=5.000 < 50 µs» a «MÍNIMO de N=400 < X µs».
# Patrón ANCLADO (ver «Cómo elegir el literal»), no el literal desnudo:
grep -rnE "(^|[^0-9.,])50 µs" packages/ --include=*.ts --include=*.tsx
grep -rnE "N=5\.000|5_000|(^|[^0-9.,])5000([^0-9]|$)" packages/ --include=*.test.ts
```

Dos desenlaces admisibles, ninguno más:

- **Vacío** ⇒ la rectificación está completa. Pega la salida vacía: el grep que no imprime nada ES la evidencia, exactamente igual que en las retiradas de módulo.
- **Con matches** ⇒ **cada uno se reconcilia en el MISMO PR**: o se actualiza a la cláusula nueva, o se declara junto al match por qué es un uso legítimo del mismo número (constante no relacionada, caso ajeno a la cláusula). Un match reconciliado con razón escrita satisface el DoD igual que un grep vacío. Un match que decides diferir es **alcance restante**, no un detalle: va en la sección «Alcance restante» del body con su `fichero:línea`, nunca en silencio.

**Cómo elegir el literal (evita el falso positivo).** No grepees el número desnudo (`50`, `400`): grepea el número **con su unidad o su contexto** — `50 µs`, `N=5.000`, `p90`, o el nombre de la constante/helper que lo encapsula. **La unidad sola no basta: ancla también el borde IZQUIERDO** (`grep -E "(^|[^0-9.,])50 µs"`), porque el literal con unidad sigue siendo subcadena de otro número con la misma unidad — medido al redactar esta regla: `50 µs` casa dentro de `650 µs/frame`, un número de OTRA cláusula del mismo ADR. La clase de exclusión lleva el punto y la coma además de los dígitos: con `[^0-9]` a secas, `50 µs` seguiría casando dentro de `2,50 µs` y `1.50 µs`. Y si el literal **no termina en unidad** (`N=400`, el nombre de una constante, un número desnudo inevitable), ancla también el borde DERECHO (`(^|[^0-9.,])400([^0-9]|$)`): sin él, `N=400` casa dentro de `N=4000` — la misma colisión de subcadena por el otro lado. Contrapartida declarada: excluir `,` y `.` a la izquierda pierde el match cuando el literal va pegado a una coma decimal legítima (`[10,50 µs]` escrito a la europea); si tu dominio escribe rangos así, usa `[^0-9]` y reconcilia los pocos falsos positivos a mano — es el lado barato del error. El objetivo es que el grep sea legible como evidencia, no que salga vacío a base de estrechar el patrón: un patrón tan específico que no pueda casar nada es evidencia falsa, y así hay que declararlo si dudas.

**Barre también el ESTIMADOR, no solo la banda.** Si la cláusula rectifica *cómo se mide* (media→mínimo, mediana→p95, N de la muestra) y no solo el umbral, el barrido incluye el estimador viejo (`mean(`, `media`, el `reduce` que promedia la muestra) en los ficheros que asierten esa cláusula. En el caso de arriba sobrevivieron la banda tachada Y la media, y era la **media** —no la banda— la que volvía el test flaky bajo paralelismo: un barrido que solo hubiera perseguido `50 µs` habría dejado la mitad cara.

**Fuera de alcance.** Rectificaciones puramente CUALITATIVAS (nombres, condiciones de rama, redacción): ahí el gate sigue siendo el contraste cláusula-a-cláusula del Reviewer, sin barrido obligatorio.

## Persistencia incremental: commit + push tras cada sección

### El problema

`claude-code-action@v1` corre dentro de un job de GitHub Actions con timeout efectivo de ~13-15 min en trabajos largos (observado empíricamente; el cap `--max-turns 100` rara vez es el límite real — el timeout del job sí lo es). Si el Creator está a mitad de una sección cuando el job se cae por timeout, **todos los cambios en working tree se pierden** y el siguiente intento (cuando el humano reinvoca con `@claude continúa`) arranca desde el último push, no desde donde quedó el working tree del job muerto.

### Caso histórico que motiva la regla

Issue #169 (PR-C4 — port UI fase 4). 4 intentos consecutivos del Creator entre las 09:46 y las 11:42 del 2026-05-21:

| Intento | Branch | Duración | Resultado | Coste |
|---|---|---|---|---|
| 1 | `claude/issue-169-20260521-0946` | 13 min | timeout, §A sin pushear | §A perdida |
| 2 | `claude/issue-169-20260521-1017` | 15 min | dividió a PR-C4a + PR-C4b. **Pusheó §A + §B + CHANGELOG**. PR-C4a (#170) abierto ✓ | recuperado por commits intermedios |
| 3 | `claude/issue-169-20260521-1035` | 16 min | timeout. §I/§H/§C+D pusheados ✓; §E a medias **perdida** | §E perdida |
| 4 | `claude/issue-169-20260521-1107` | 14 min | timeout pero todas las secciones (§I/§H/§E/§F/§C+D) pusheadas ✓ | reanudable en intento 5 |
| 5 | `claude/issue-169-20260521-1142` | 7 min | §G + CHANGELOG + PR-C4b abierto ✓ | éxito |

Patrón claro: los intentos que **pusheaban tras cada sección** (2, 4, 5) preservaron avance. Los que acumulaban en working tree (1, 3) lo perdieron.

### Protocolo obligatorio

Para PRs con scope mediano-grande (>3 secciones del issue):

```bash
# Después de completar §X y verificar typecheck + tests de la zona afectada:
git add <archivos-de-§X>
git commit -m "feat(scope): <descripción §X>"

# Push inmediato — NO esperar a §Y. La action expone un helper bajo
# $GITHUB_ACTION_PATH/scripts/git-push.sh que gestiona el token de la
# GitHub App; bare `git push` puede fallar dentro del contexto del job:
"$GITHUB_ACTION_PATH"/scripts/git-push.sh origin <rama-actual>
```

(El system prompt que recibe el Creator instruye este mismo helper —
hard-codeado al pin `@v1` del action en el prompt. Usar la variable
`$GITHUB_ACTION_PATH` en el doc desacopla la documentación del pin
concreto: si el repo migra a `@v2`, la variable sigue resolviendo al
path correcto sin tocar este texto.)

Después del push, actualizar el comment de progreso marcando §X como hecha y registrando el SHA del commit. Si el job se muere a continuación, el humano (o el siguiente turn) ve exactamente dónde quedó.

### El push de hito no está completo sin el bloque `pr-body-declarado` (cadencia de hito, AP-042)

> **Superado como CADENCIA por AP-047 (draft-en-primer-hito); conservado como BELT PRE-DRAFT.** Desde AP-047 abres el PR en DRAFT en tu primer push de hito (§ «Cuándo abrir el PR») y el body del propio PR pasa a ser el artefacto de fidelidad —el post-step marca ese draft `ready` si mueres—, así que el bloque `pr-body-declarado` **ya NO es la cadencia primaria**. Sigue siendo tu belt SOLO en la ventana **pre-draft**: entre el primer commit y el momento en que el draft existe, si mueres ahí no hay PR y el post-step (red residual AP-023) abre uno FIEL desde este bloque. Mantén el bloque al día hasta abrir el draft; a partir de ahí, `gh pr edit` sobre el draft lo reemplaza. El resto de esta sección describe ese belt pre-draft.
>
> **Segundo uso desde AP-095 (central#219): el cierre declarado.** En el cierre (paso (a) del orden barato-primero, § «Cuándo abrir el PR»), el bloque lleva además la línea opcional `ready: sí`, en línea propia dentro del par `start`/`end`. El post-step de terminales de `claude-code.yml` la honra con cualquier outcome de la sesión si el PR sigue en draft. Aplica al draft el body del bloque (sin la línea `ready:`) y lo marca `ready`, con `needs-review` por PAT, en el mismo job que ya materializa el draft huérfano (AP-047). Rastro: `<!-- ready-declarado-materializado -->`. Cuenta como transición con dueño, no como repesca. Solo cuenta el bloque válido más reciente de tu sesión y además posterior a la apertura del draft. Si ese bloque no lleva la línea, el post-step cae al AP-047 de siempre: marca `ready` con el body que tenga el draft.

**Regla dura (generaliza AP-030 de emergencia a cadencia).** Un push de hito NO está completo hasta que publicas/**actualizas** en el ISSUE el bloque `pr-body-declarado` con el body VIGENTE del PR que abrirás. No es solo para la emergencia «token caducado» (§ abajo): es cadencia normal, en CADA hito, junto al `git push`. El motivo es estructural: si tu sesión muere antes del paso de apertura del PR —token caducado, turnos/contexto agotados en la derivación densa del issue, timeout del job— la red por-estado (AP-023) abre el PR igual, pero SIN tu declaración lo abre con `partial-pr` FORZADO (cuesta un slot del cap de relanzamientos y una ronda extra aunque el alcance estuviera completo). AP-054 mitiga el daño citando tu último comentario público bajo «Alcance restante» en vez de `desconocido` — **no lo leas como permiso para omitir el bloque**: la cita transporta prosa, tu bloque restituye la POLARIDAD, y es la polaridad falsa la que desata la cascada cara. Con el bloque al día, el post-step abre un PR **FIEL** —tu polaridad y tu body reales— **mueras donde mueras**.

Esta cadencia es un **mandato de prosa/disciplina, deliberadamente SIN gate mecánico** (a diferencia de la polaridad de `gh pr create`, que sí lleva hook). La elección no es un olvido (AP-008): el valor del bloque es cubrir la MUERTE de la sesión, y un gate no puede correr en una sesión ya muerta —justo el escenario que hay que proteger—, así que un gate cerraría precisamente los casos que NO importan (sesión viva que abre su PR normal, donde el bloque es redundante) y no los que sí. El peor caso de no tener gate está acotado por diseño: un bloque rancio `partial-pr` degrada al comportamiento AP-023 con MEJOR body, nunca a un `full-pr` sin respaldo (riesgo 1 de AP-042). Prosa-vs-mecanismo aquí es la decisión correcta, no una laguna.

El bloque va en un **comentario SEPARADO vía `gh api` en el ISSUE** (canal AP-028, conserva el HTML; el tracking comment lo perdería), delimitado por `<!-- pr-body-declarado:start -->` / `<!-- pr-body-declarado:end -->` en **línea propia**, y DEBE contener, cada uno en su línea:

> **«Actualizar» = publicar un comentario NUEVO, no editar el anterior.** El comando es un `POST` (`gh api .../issues/<N>/comments`): cada hito AÑADE un comentario `pr-body-declarado`; NO uses `PATCH` para editar el bloque previo. El post-step recorre los comentarios frescos de tu sesión de más nuevo a más antiguo y se queda con el más reciente VÁLIDO, así que el último POST es el que gana. En un issue multi-hito esto acumula varios comentarios `pr-body-declarado` (uno por hito): es ruido ASUMIDO —el coste ya contabilizado de «~1 comentario de API por hito»—, no un error que haya que limpiar.

- **Polaridad REAL anclada, exactamente una**: `<!-- partial-pr -->` por DEFECTO (mientras quede alcance del issue sin cubrir); `<!-- full-pr -->` SOLO cuando hayas completado TODO el alcance. Nunca declares `full-pr` optimista: si te equivocas por exceso, el post-step abriría un full que cierra el issue con alcance sin cubrir.
- **Referencia consistente con la polaridad**: `Refs #N` con `partial-pr` (NO cierra el issue — un parcial que cerrara huérfana el alcance restante); `Closes #N` con `full-pr` (restituye el cierre automático + el consumo de `launch-next` por epic-merge al mergear ⇒ cascada cero). El post-step exige esta consistencia: un bloque `partial-pr`+`Closes` (o `full-pr`+`Refs`) se rechaza y cae al forzado.
- **Absorción de otro issue (`Absorbe #N`, AP-122)**: si tu PR absorbe por adenda o ruling el alcance de otro issue encolado #N, el body lleva además `Absorbe #N` a inicio de línea (una por issue, fuera de backticks). Al mergear, `epic-merge` cierra #N por estado; si el PR se cierra sin merge, #N vuelve a `en-cola`.
- **Huella `pre-reviewer`** cuando ya corrió (`pre-reviewer: ejecutado · N hallazgos · M aplicados`); si aún no —hitos intermedios—, `pre-reviewer: no ejecutado — pendiente (hito intermedio)`.

```bash
# Tras el `git push` del hito §X (y en el hito final, con full-pr + Closes):
gh api repos/{owner}/{repo}/issues/<N>/comments -f body="$(cat <<'EOF'
<!-- pr-body-declarado:start -->
Refs #<N>

<resumen de cambios hasta §X + blast radius>

### Alcance restante (para el Architect)
<qué secciones del issue faltan aún>

pre-reviewer: no ejecutado — pendiente (hito intermedio)
<!-- partial-pr -->
<!-- pr-body-declarado:end -->
EOF
)"
```

Cuesta ~1 comentario de API por hito, sin coste de agente. El post-step lee SIEMPRE el bloque más reciente de tu MISMA sesión (freshness lección #180: jamás bloques de sesiones anteriores). Si mueres sin actualizar un hito, el peor caso es un bloque un poco RANCIO con polaridad `partial-pr` — degrada al comportamiento AP-023 con MEJOR body, nunca a un `full-pr` sin respaldo. Cuando SÍ llegas a abrir el PR normalmente, el bloque es redundante (lo ignora todo el mundo): es una red, no un canal de doble escritura crítico.

### Cuándo NO commitear inmediatamente

- **Sección rompe tests temporalmente y la siguiente los arregla.** Patrón típico: §A renombra un campo público y §B actualiza los tests. Si commiteamos tras §A, dejamos la rama base roja. **Juntar §A + §B en un commit.**
- **Sección es exploratoria y no produce código final.** Si la sección es "leer el módulo X para entender el shape", NO genera commit; los siguientes Read del Creator no necesitan persistirse.
- **Sub-paso dentro de una sección sin estado coherente.** "Añadir el type" y "añadir el constructor" suelen ser sub-pasos de una misma sección. No partir en dos commits.

La regla operativa: **un commit por sección verde estable**, no un commit por subtarea ni un commit "limpio" final al merge.

### Coste vs ahorro

| Concepto | Coste estimado |
|---|---|
| Overhead por commit + push | 1-2 turns |
| Overhead por sección típica (1 commit) | 1-2 turns |
| Overhead total en PR de 6 secciones | 6-12 turns |
| Coste de un timeout sin pushear (todo perdido) | el PR entero (50-100 turns repetidos) |
| Coste de un timeout con todo pusheado salvo §en-curso | solo la §en-curso (5-15 turns repetidos) |

Esperanza estimada de timeout en PR >70 turns: ~30% (4/13 intentos en histórico reciente). Esperanza estimada de timeout en PR <50 turns: ~5%. La ~40-turns es la heurística empírica que motiva el trigger operativo del protocolo (">3 secciones del issue", arriba); en PRs por debajo de ese umbral los commits intermedios suelen ser overhead innecesario.

### Patrón de comment de progreso compatible

Actualizar el todo comment tras cada **commit pusheado**, no tras cada subtarea — equivale a la regla operativa existente del Creator ("actualiza al final de cada sección"). El comment refleja el estado pusheado del remoto, no el del working tree local del job. Si el humano lee el comment y reinvoca, ve la verdad de remote.

Plantilla:

```markdown
- [x] **§A.** Store + adapter → commit `b4483f4` ✓ pushed
- [x] **§B.** useChartData con withdrawals → commit `bca05d6` ✓ pushed
- [ ] **§C.** FanChart extension (en curso)
```

Cuando el job muere, el "(en curso)" marca exactamente la frontera de recuperación.

### Cuándo abrir el PR

**Literales must-copy (2026-07-12, propuesta #1278 del repo de origen — un ciclo correctivo entero por UNA línea perdida en render):** si el issue especifica un literal a copiar (marcador de coordinación, cadena de invariante, mensaje exacto) y NO es legible en el contexto que has recibido, recupéralo del body RAW: `gh issue view <n> --json body` (los comentarios HTML sobreviven SIEMPRE en el raw; tu vista renderizada puede perderlos). Si tampoco aparece en el raw, escala al humano con el cierre correspondiente del loop protocol — JAMÁS improvises el literal de memoria.

**Huella del pre-reviewer (2026-07-12, propuesta #1259 del repo de origen — sin rastro público el mecanismo es inevaluable):** el body de todo PR que abras incluye UNA línea obligatoria: `pre-reviewer: ejecutado · N hallazgos · M aplicados` (o `pre-reviewer: no ejecutado — <motivo>`). Solo la huella, no el informe: es texto informativo que ningún workflow parsea. **Desde AP-095 (central#187) la huella sigue siendo obligatoria, pero ejecutar el subagente no lo es**: es un paso recomendado si el harness lo permite, y `no ejecutado — <motivo>` es una huella válida que no bloquea el `ready`.

**El PR se abre en el PRIMER push de hito, en modo DRAFT (AP-047).** La apertura del PR deja de ser la ÚLTIMA acción discrecional de la sesión —el acto que la clase «Creator termina en `success` sin abrir su PR» pierde una y otra vez cuando el presupuesto se agota tras commitear (finplan#1601, 2ª muerte POST-AP-023)— y pasa a ser una transición **MECÁNICA verificable por estado**: un hito pusheado sin PR es una anomalía detectable, no una omisión de prosa. Flujo:

1. **Primer push de hito → el draft EXISTE, y normalmente no lo abres tú.** Desde **AP-057** la apertura está MECANIZADA: el hook vendored `draft-pr-on-push` (PostToolUse-Bash) detecta que tu push cuajó sobre una rama `claude/issue-<N>-*` sin PR asociado y abre el draft determinista —`--draft`, `Refs #N` derivado de la rama, `<!-- partial-pr -->`, `<!-- draft-mecanico-de-hito -->`, «Alcance restante» de placeholder y `pre-reviewer: no ejecutado — pendiente (draft de hito)`—, avisándote en el resultado del propio push. **Si el hook lo abrió, NO ejecutes `gh pr create`**: edita ese draft (punto 2). Si NO lo abrió (es fail-open por diseño: `gh` sin auth, rama que no parsea, PR previo cerrado para esa rama), ábrelo TÚ en ese mismo momento con `gh pr create --draft` y el mismo contenido de body — polaridad PROVISIONAL `<!-- partial-pr -->` (aún queda alcance), `Refs #N` (NUNCA `Closes` en un draft de hito), sección «Alcance restante» y la línea `pre-reviewer: no ejecutado — pendiente (draft de hito)`. El hook `pr-polarity` exige polaridad + huella pre-reviewer también en el draft. Verificaciones locales antes de este primer push: el chequeo estático y **solo los ficheros de test que has tocado**, ambos con los comandos de tu ANEXO de rol.

   > **Por qué está mecanizado (AP-057, repesca finplan#1684 / aud. finplan#1700).** Este mandato, como prosa, midió **0/7** en la primera épica que lo ejercitó POST-despliegue: los 7 PRs nacieron no-draft y 2 de esas aperturas las tuvo que hacer el estado (sesiones muertas en `success` sin PR — la clase exacta que AP-047 existía para cerrar). Es la doctrina de AP-047 aplicada a sí misma: un canal declarativo no puede ser el belt de otro canal declarativo. El PRIMER PUSH **ES** la apertura; el mandato de esta sección queda como la capa que explica el flujo y cubre el fail-open del hook, no como el acto primario.
2. **Hitos siguientes → actualiza el body del draft** con `gh pr edit --body-file <fichero>` (sin número: `gh` resuelve el PR por la rama actual — misma forma que enseña `CLAUDE.md` § «PR creation» y que te indica el aviso del hook; se unifica a propósito para no reintroducir drift entre las dos superficies). El body del propio PR es ahora el ARTEFACTO de fidelidad —sustituye la cadencia del bloque `pr-body-declarado` (AP-042) por el PR REAL—: si mueres a mitad, el draft queda con el body de tu último hito (parcial FIEL por construcción) y el post-step lo materializa a `ready` (§ abajo), sin depender de que publiques un bloque declarativo en la MISMA sesión agotada (un canal declarativo no puede ser el belt de otro canal declarativo).
3. **Cierre → marca el draft `ready`**, en el ORDEN barato-primero de la subsección siguiente: body DEFINITIVO (`<!-- full-pr -->` + `Closes #N` si completaste TODO el alcance, o `<!-- partial-pr -->` + `Refs #N` + «Alcance restante» si es híbrido) + bloque `pr-body-declarado` con `ready: sí` → pre-reviewer (recomendado) → `node scripts/related-tests.mjs` (AP-148) → `gh pr ready`. Tu `gh pr ready` ES la convocatoria del Reviewer (AP-094, central#224): emite `ready_for_review`, trigger del stub del Reviewer. El **`open-review-failsafe`** (post-step, `needs-review` con PAT) queda como residual si el evento no produjo run — **NO apliques `needs-review` tú** (tu `labeled` de claude[bot] lo ignora el gate del Reviewer por anti-recursión, ADR-063).

#### Orden de cierre: barato e irreversible primero (AP-095, central#246 + #219)

Los actos de cierre (body definitivo, huella, `ready`) son baratos y dejan estado. La verificación larga es cara y no deja nada si la sesión muere a mitad. Si la verificación va primero, los actos de cierre mueren detrás de ella: 3/4 PRs sin pre-reviewer y 2/4 con el body placeholder llegando al Reviewer en aud. asesoramiento#2289, y otra vez ×2 en #2344 (el issue pedía «`pnpm -r test` en verde» y la sesión murió intentándolo). **Tras tu ÚLTIMO commit de código pusheado y ANTES de cualquier verificación larga**, en este orden:

- **(a) Body DEFINITIVO.** Escribe el body con la polaridad real y la referencia coherente (`Closes #N`/`Refs #N`), el resumen, la evidencia que ya tengas (typecheck + tests de los ficheros afectados) y la huella `pre-reviewer: no ejecutado — pendiente (cierre barato-primero)`. Aplícalo con `gh pr edit --body-file <fichero>` **y** publica en el ISSUE ese mismo body como bloque `pr-body-declarado` con la línea `ready: sí`, en un comentario **NUEVO** (`POST`, nunca editando un bloque anterior; § «El push de hito no está completo sin el bloque `pr-body-declarado`»). Desde este momento el cierre existe por estado: si la sesión muere, el post-step de terminales aplica ese body al draft y lo marca `ready`.
- **(b) Pre-reviewer (recomendado, no obligatorio).** Si el harness lo permite, una pasada. Si aplicas hallazgos: commit + push, actualiza la huella a `pre-reviewer: ejecutado · N hallazgos · M aplicados`, vuelve a hacer `gh pr edit` **y publica un bloque nuevo** con `ready: sí` (el más reciente gana; un bloque viejo repondría la huella anterior). Si no lo corres, la huella de (a) cambia a `no ejecutado — <motivo>` o se queda como está.
- **(b′) Tests relacionados del head (AP-148, central#437; enmienda AP-095 §2).** Ejecuta `node scripts/related-tests.mjs` con la herramienta Bash y `timeout: 600000` (el valor por defecto de la herramienta, 2 min, mata el script sin marcador). Va **antes de (c)** y **antes del comentario de cierre** del turno. Elige los tests del head de forma mecánica: los que el diff toca, más los que importan (directa o transitivamente) un fichero cambiado del paquete, más los que leen por ruta un fichero del diff y los declarados en `listas` del paquete cuyo JSON, o un fichero que nombra, cambia (AP-157), con tope de 60 por paquete; el resto lo declara para el CI. Los ejecuta con un plazo propio de 8 min y publica un **único** comentario del PR que empieza por `<!-- related-tests: <sha> <resultado> … -->` y que edita en las siguientes ejecuciones (ni cuenta para el cap ni oculta tu token de cierre). Con `rojo`, corrige, commit, push y vuelve a ejecutarlo antes de seguir. `tiempo-agotado` o `sin-config` no te paran. El marcador **del head** bloquea el LGTM solo si está en `rojo` o en `tiempo-agotado diff-incompleto`; un marcador de otro SHA o ausente no bloquea, y decide el CI (AP-165, `reviewer.md` § «Tests del diff»). Eso no te exime de (b′): su falta ya no devuelve el PR, pero un rojo que el script habría visto vuelve por el CI con una ronda entera. `tiempo-agotado diff-incompleto` (algún test del diff no se ejecutó; el script los corre primero en todos los paquetes, AP-154) bloquea: ejecuta los tests del diff y vuelve a correr el script antes de cerrar.
- **(c) `gh pr ready`.** Es tolerado-redundante con la línea `ready: sí`: el post-step lo haría igual al terminar la sesión, pero hacerlo tú convoca al Reviewer antes. Si te queda algún commit sin empujar (un push rechazado, típicamente de `.github/workflows/**`), **no** ejecutes `gh pr ready`: el `ready: sí` del bloque basta, y el post-step empuja y marca ready en ese orden (AP-177, central#541). Un `ready` con un commit pendiente convoca al Reviewer sobre un head al que le falta ese commit, y su `lgtm` no vale para el head final (AP-139). El hook `pr-ready-sin-push` bloquea ese `gh pr ready`; si aun así ocurre, el post-step «Re-convocar al Reviewer tras el push residual» re-convoca sobre el head nuevo.

**Si escalas después de (c)** (`[CREATOR-ESCALATED]` durante la verificación larga), no hagas nada con el estado del PR: el post-step lo devuelve a draft y lo deja en manos del Architect (AP-136).

**`related-tests` en cada turno que empuja (AP-148).** En toda ronda posterior al `ready` (REVIEW, NITS, CI rojo) que empuje commits, ejecuta `node scripts/related-tests.mjs` (`timeout: 600000`) **después del último push del turno y antes del comentario de cierre**: el marcador es por SHA y el del head anterior ya no vale. Si da `rojo`, corrige y vuelve a ejecutarlo antes de cerrar. Si tu sesión muere dentro del script, el PR se materializa `ready` sin marcador y el Reviewer revisa sin pedir la ejecución: decide el CI (AP-165). **Herencia por diff inerte (AP-158).** (b′) sigue vigente, pero el script hereda el marcador sin ejecutar nada si el diff desde el SHA del marcador no toca tests, ni ficheros que la selección alcance, ni configuración de los tests (docs, skills, CHANGELOG): republica el mismo resultado con el SHA del head y «heredado de `<S12>`: diff inerte». Si tu turno empuja un commit así y cierra sin (b′), el post-step del reusable lo hace por ti (`related-tests.mjs --solo-heredar`) antes de convocar al Reviewer; y el job del Reviewer lo vuelve a intentar antes de su sesión, también cuando el head lo movió otro actor (merge del Watchdog, de architect-resolve; AP-165). Un push que toca código o tests no se hereda: sigue necesitando (b′). Si heredaste un `rojo` de entorno, vuelve a ejecutar el script: con el marcador ya del head ejecuta los tests como siempre.

**El resto de la verificación cara va DESPUÉS de (c), y su resultado se publica como comentario en el PR.** Si el issue exige en sesión algo largo (una medición, un golden de N grande, un dry-run), hazlo después de (c) y comenta la salida literal. Si la sesión muere ahí, el PR ya está completo. **La suite completa no entra nunca** (regla dura de abajo). Un criterio de la DoD marcado `verificador: CI` o `verificador: Auditor` (skill `proceso-diseño` §Fase 3) no lo reproduces en sesión: lo verifica el gate de merge (`ci-verde`) o el Auditor al cierre de la épica. Si un issue antiguo, sin esa etiqueta, pide «suite completa en verde» y a la vez dice que la suite es del CI, manda el protocolo de tests: pega typecheck + tests de ficheros afectados y di en el body que la suite es del CI.

**Medida gateada: no es requisito de (a)-(c) (AP-124, central#372).** Una medida gateada por variable (`*_MEASURE=1`) o cualquier verificación de más de 2 min que la DoD pida como tabla en «Implementado» o en el body **no** forma parte de (a)-(c): no la esperes para cerrar. En (a) escribe la línea literal `medida-pendiente: <nombre de la medida> — se ejecuta tras ready` en el body y en el bloque «### Implementado» del ADR (append-only: la tabla llega luego en un bloque «#### Medida <nombre>», no se reescribe lo anterior). Haz (b) y (c), y **entonces** lanza la medida en primer plano en el mismo turno, con `timeout 580` por invocación (el harness corta cada llamada a 600 s). Si la medida no cabe en una invocación y el comando no admite trocearse por paquete o fixture, deja `medida-pendiente: <nombre> — excede 10 min por invocación` y **no la repitas**: acotar la medida es del Architect del consumidor. Si termina: pega la tabla en un comentario NUEVO del PR (`gh pr comment`, nunca el comentario de seguimiento, que pierde el HTML) con el marcador `<!-- medida: <nombre> -->`, añádela al ADR en un commit propio (`medida(<nombre>): tabla`) y sustituye en el body la línea `medida-pendiente` por `medida: <nombre> — ver comentario`. Si la sesión muere a mitad, el PR ya está `ready` con `medida-pendiente` y el turno siguiente la ejecuta una vez.

**Medida pendiente al arrancar (idempotencia, AP-124).** Si el body del PR lleva `medida-pendiente`, el **primer acto** del turno (NITS o re-arm) es leer los comentarios del PR con `gh api --paginate repos/:owner/:repo/issues/<PR>/comments` y buscar `<!-- medida: <nombre> -->`. **Si existe, la medida NO se repite**: el turno solo sustituye la línea del body por `medida: <nombre> — ver comentario` y, si falta, añade el bloque «#### Medida <nombre>» al ADR desde ese comentario. Si no existe porque la sesión anterior murió antes de terminarla, la ejecuta una vez. Una línea `medida-pendiente: <nombre> — excede 10 min por invocación` **no se ejecuta** en este paso (la regla anterior: no se repite). Esto lo decide el marcador, no el ping del Reviewer: su veredicto puede llegar con la sesión anterior aún midiendo, y el ping se entrega diferido (vuelo único) cuando la tabla ya está pegada.

**`ready: sí` es revocable y va atado a la sesión.** Solo cuenta si está en el bloque `pr-body-declarado` VÁLIDO más reciente de tu sesión (posterior al disparador y a la apertura del draft). Un bloque posterior sin la línea la revoca, y un PR que ya está `ready` no se toca: su body manda. Úsala solo cuando el body sea el definitivo. En un hito intermedio, no la pongas.

**Por qué DRAFT y no un PR normal mid-flight:** un draft NO dispara al Reviewer (guard de draft en el gate de `reviewer.yml`, AP-047) — se evita quemar una sesión Opus sobre un diff a medias, exactamente el daño que motivaba el viejo «NO abrir PR mid-flight». La review llega UNA sola vez, en la transición `ready`.

**Si mueres ANTES de abrir el draft** (antes de completar el primer hito — ventana que AP-057 estrecha al máximo: con el hook, «antes del draft» ≡ «antes del primer push que cuaja», luego no hay trabajo pusheado que quede sin PR): no hay PR y actúa la red residual AP-023 (el post-step abre el PR desde el estado con el bloque `pr-body-declarado` si lo mantuviste al día, o `partial-pr` forzado). Por eso el bloque `pr-body-declarado` sigue siendo tu belt ÚNICAMENTE en la ventana **pre-draft**; en cuanto el draft existe, el body del PR manda.

> **REGLA DURA — NUNCA corras la suite completa en tu sandbox.** NO ejecutes la suite completa, ni el runner sin rutas, ni la build global (comandos concretos: ANEXO de rol). La suite completa **te cuelga** (causa confirmada de parada repetida de épicas) y es **redundante**: CI corre la suite completa + typecheck + build sobre el PR como gate de merge. Tu trabajo: tocar solo lo tuyo, correr **solo tus ficheros de test afectados** —desde AP-148, «afectados» es la selección de `node scripts/related-tests.mjs`, no tu criterio: antes de (c) y en cada turno que empuja, en verde sobre el head; si su tope de 60 por paquete deja muchos declarados (`tope-superado-por-diff`), dilo en el body y parte el PR— (comando manual de un fichero: ANEXO de rol), commit + push conforme avanzas (por sección/fichero), abrir PR. El conjunto lo valida CI, no tú. Nunca acumules trabajo sin commitear esperando a una verificación amplia.

Si el job muere con el **draft ya abierto**, no se pierde el PR: el post-step «Materializar muerte del Creator sin PR» lo marca `ready` + `needs-review` por estado (AP-047). El body es el de tu último bloque `pr-body-declarado` con `ready: sí` si lo publicaste (AP-095). Si no, es el body del draft tal como lo dejaste en tu último hito. Si muere ANTES de abrir el draft (con las secciones pusheadas), el siguiente intento solo ejecuta las verificaciones finales + `gh pr create --draft`, o la red residual AP-023 lo abre desde el estado. Bajo coste de turns en ambos casos.

## Historial de aprendizajes empíricos

| Fecha | PR | Resultado | Lección extraída |
|---|---|---|---|
| 2026-05-18 | PR13b monolítico (issue #123) | `error_max_turns` 101 turns, `total_cost_usd: 11.13` reportado | El scope era todo ADR-068 (shape + mecánica + outputs + 7 grupos de tests + docs). Inviable en 100 turns. Split en a/b/c funcionó. |
| 2026-05-18 | PR-basis-nominal monolítico | `error_max_turns` 101 turns, `total_cost_usd: 7.71` reportado | Sincronización masiva de docs (9+1 puntos) + rename batch de tests sin sed instructions + ADR copy-paste literal de 110 líneas. Split en core + docs implementado retroactivamente. |
| 2026-05-18 | PR-basis-nominal-core (1er intento, issue #131) | `error_max_turns` 101 turns, `total_cost_usd: 6.13` reportado. **3/14 items completados.** | El zip-en-rama del humano no se aplicó porque el issue no incluía las dos directivas obligatorias. El Creator arrancó en su propia rama, no encontró el zip, improvisó el ADR, se quedó sin turns. La rama del Creator nunca se pusheó. **Lección operativa**: refinar el protocolo a "zip-en-base" elimina la clase entera de fallos por directivas omitidas. Documentado en este doc § "Variante recomendada: zip-en-base". |

**Patrón empírico**: PRs que tocan **shape público + tests dispersos + docs prosa masiva** no caben en 100 turns. La regla operativa derivada: **docs prosa va siempre a PR separado cuando son >3 puntos**.

**Nota sobre coste reportado vs facturado**: el `total_cost_usd` que la SDK reporta es estimación a precios API y puede o no corresponder con facturación real. Bajo OAuth Max activo, el coste real es $0 (subscription). Verificación empírica: Anthropic Console → Usage del día del run; si la API key NO aparece facturada en esa franja, el blindaje funciona.

## Cuándo dividir un PR (regla operativa)

Antes de finalizar el issue, sumar el budget estimado de turns. Si supera **70**, dividir. Estrategias de división, en orden de preferencia:

1. **(Código) + (Docs)**: si hay sincronización masiva de docs, va aparte.
2. **(Shape + validación con flag de "implementación pendiente") + (Implementación)**: patrón PR13b-a + PR13b-b. El primer PR introduce el shape + lanza `RangeError` "pendiente PR-X"; el segundo elimina el throw y aplica la mecánica.
3. **(Core) + (Outputs derivados)**: si la mecánica del bucle es separable de los outputs nuevos del `LifecycleResult`. Patrón PR13b-b + PR13b-c.
4. **(Tests existentes con sed) + (Cambio lógico)**: si los tests existentes hay que renombrarlos masivamente, primer PR es solo el rename (sed batch, no toca lógica); segundo PR es el cambio.

Cada sub-PR debe tener criterios de aceptación independientes y pasar **sus tests afectados** por sí solo —la salida de `node scripts/related-tests.mjs` en verde sobre su head (AP-148)— (no asumir que el siguiente PR arreglará algo). La suite completa la corre CI, no el Creator.

### PRs parciales en épicas (obligatorio si divides)

Trocear un issue de épica en varios PRs está permitido, con tres reglas duras (motivado por #954/#957: la Slice 2 murió en silencio al cerrar el auto-merge el issue con la Slice 1):

0. **Polaridad obligatoria en el body de TODO PR** (un hook bloquea `gh pr create` sin ella): `<!-- full-pr -->` si completa todo el alcance del issue; `<!-- partial-pr -->` si es híbrido/parcial. Sin declaración, epic-merge trata el PR como parcial.
1. Todo PR que NO cubra el alcance completo del issue lleva **`<!-- partial-pr -->`** en su body, más la lista explícita de lo que queda pendiente. El epic-merge, al ver el marcador, mergea SIN cerrar el issue y te re-arma en el mismo issue para el alcance restante.
2. Un PR parcial **nunca** lleva `Closes #N` ni "cierra" el issue en su texto de forma que GitHub lo interprete.
3. **No dejes preguntas de diseño como bloqueo silencioso de la siguiente slice.** Si el issue trae las decisiones (p.ej. una sección "Decisiones confirmadas"), ejecútalas. Si de verdad falta una decisión humana, termina con **`[NEEDS-HUMAN]`** explícito en tu comentario de cierre — nunca un PR parcial + espera muda.
4. **Escalado determinista al Architect (2026-07-14, finplan#1350).** Si paras SIN abrir PR por un hueco que el Architect puede resolver — serie/emisión ausente del estado derivado, hueco de dimensionado del issue, ambigüedad de ADR que un `autonomous-decision` puede cerrar — tu comentario de cierre EMPIEZA con el token **`[CREATOR-BLOCKED]`** en su primera línea (además del informe de alcance restante; canal AP-035 — antes marcador HTML en comentario separado, AP-028, clase que no convertía). Un post-step determinista materializa `stalled` con PAT en el instante ⇒ architect-resolve dispara POR EVENTO, sin esperar al cron. Reglas: JAMÁS lo uses si abriste PR (con PR abierto el complemento es **`[CREATOR-ESCALATED]`** — ver § «Materializar la escalada: tabla de decisión», AP-017); JAMÁS para decisiones genuinamente humanas (eso sigue siendo `[NEEDS-HUMAN]`); una respuesta conversacional normal (contestar una pregunta, converger con el Reviewer) NO lleva el marcador.
5. **Re-arm de un parcial FANTASMA — desenlace determinista resto-vacío (2026-07-17, repesca finplan#1466, AP-026).** Si el `@claude` que te re-arma lleva el marcador **`<!-- epic-partial-relaunch-por-estado -->`**, el parcial que se mergeó lo abrió el post-step DESDE EL ESTADO (el Creator anterior murió con commits en verde sin abrir PR). **Distingue dos casos antes de nada (AP-054, repesca finplan#1685):** si el re-arm trae una **cita en blockquote del cierre público** de aquella sesión, ESO es estado real transportado — arranca de ahí, no de cero (lo que declare como restante o escalado es el resto a cubrir; lo que declare como terminado, verifícalo contra HEAD antes de creerlo; sus marcadores van escapados y sus tags citados NO están activos, no los re-emitas). La discriminación es MECÁNICA, no de literales: **¿hay bloque citado en blockquote (`> `) en el re-arm, sí o no?** Si NO lo hay, el resto es un **placeholder** —el re-arm lo dirá con «era `desconocido`»—, no trabajo real pendiente. Y ojo con la asimetría: **con cita NO hay belt que te cubra** — el belt de estado que deriva el terminal del silencio queda desactivado a propósito (su premisa «el resto era un placeholder» es falsa contigo, AP-054), luego el terminal lo emites TÚ o el turno se enruta a architect-resolve. En ambos casos re-verifica contra el HEAD y aplica el desenlace terminal: **si NADA queda sin cubrir ⇒ cierra tu turno con `[ALCANCE-COMPLETO]`** (texto, PRIMERA línea de tu comentario de cierre en el ISSUE — § «Materializar la escalada: tabla de decisión», canal AP-035). **NUNCA recomiendes «cerrar el issue a mano» en prosa**: el post-step no lee prosa, y sin el marcador tu turno se enruta a architect-resolve vía `stalled` (AP-036) — consume un run del escalón autónomo que el token habría ahorrado (antes degradaba a `human-needed`: el incidente exacto — cola fantasma + cirugía de cadena humana). Si SÍ queda alcance real, cúbrelo y abre el PR (`full-pr` si lo completa). Red por estado: aunque olvides el marcador, un belt del post-step lo deriva del `epic-partial-relaunch-por-estado` del disparador y materializa el mismo terminal — pero emitir el marcador es tu vía primaria y la que deja el veredicto explícito.

## Cuándo NO dividir

- Si el PR es ~50-65 turns, no dividir solo por miedo. La división tiene su propio coste (PRs separados = más rondas de Reviewer + dos contextos de partida que verificar).
- Si el cambio es lógicamente atómico y dividirlo dejaría el motor en un estado inconsistente.

---

**Mantenimiento de este doc**: añadir nueva fila a la tabla "Historial de aprendizajes empíricos" cada vez que un PR del Creator falle por `error_max_turns` o muestre un patrón sub-óptimo no documentado. Si emerge una mitigación nueva, añadirla a la sección "Mitigaciones específicas".

## Ports de prototipo: copiar, no inventar

Cuando un issue porta un prototipo (ver conventions §11), la fuente citada es el **contrato**. Copia **literal** los textos, clases y estructura. Prohibido parafrasear, simplificar, resumir o "mejorar" el copy o el layout.

Si un texto o elemento del prototipo parece incorrecto o entra en conflicto con el modelo/restricciones, **NO lo cambies**: déjalo como en la fuente y **señálalo en el comentario del PR** para decisión humana. Inventar, parafrasear o reescribir copy del prototipo es divergencia, aunque "suene mejor".
