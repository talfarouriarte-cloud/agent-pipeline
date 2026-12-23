<!-- Las referencias ADR-NNN, #issue y fechas de incidentes de este doc son del repo de ORIGEN del framework (provenance histórica), NO del repo consumidor. No las resuelvas contra el decisions.md local. -->

# Architect — mandato común (herramientas y reglas de trabajo)

> **Mandato común; lo específico del repo vive en `docs/agents/architect.md` del consumidor; en conflicto, gana este.**
>
> Los Architects de consumidor son sesiones de chat que leen el repo por API y NO reciben el graft de `vendored/`. Este fichero se lee al arrancar directamente desde `agent-pipeline@main` (central#327). Explica cómo se USA cada herramienta, no cómo está implementada; la implementación y su porqué viven en `vendored/docs-agents/protocol.md` y en `docs/decisions.md` del central. El Architect central documenta aquí toda herramienta nueva para Architects, en el mismo PR que la introduce.
>
> El graft NO sirve este fichero a `docs/agents/` de los consumidores: allí `docs/agents/architect.md` es el mandato LOCAL y no se pisa.

## 1. Enmiendas en vuelo

Sirve para corregir o ampliar un encargo mientras el Creator trabaja en él, o antes de que su eslabón se arme, sin carrera.

- **Cómo publicar una enmienda.** Escribe un comentario en el issue o en su PR con el texto de la enmienda y, en una línea propia, el marcador:

  ```
  <!-- enmienda -->
  ```

  **Sin ping.** Solo cuenta si lo publica una identidad de confianza (`OWNER`/`MEMBER`/`COLLABORATOR`; tu token actúa como el propietario). El id del comentario es la identidad de la enmienda. Si la editas después, el Creator lee la versión vigente.
- **No hace falta vigilar el run.** Con el Creator en vuelo, al terminar su turno el post-step publica UN comentario de re-arm (marcador `rearm-enmienda`) con ping que enlaza lo pendiente. Un ping tuyo que choque con un Creator en vuelo sobre un PR ya no se pierde: el guard de vuelo único lo difiere (`disparo-pendiente`) y se entrega en ese mismo re-arm.
- **PR en espera (sin Creator en vuelo).** Tampoco hace falta pingar. Si el PR ya tenía `lgtm` o espera el CI, el gate de `epic-merge` ve la enmienda sin acuse al evaluar el merge, no mergea y publica él el re-arm del Creator, con los mismos límites. Si espera al Reviewer, su `LGTM` no contará y re-arma al Creator. Si espera al Creator (veredicto REVIEW/NITS), su siguiente turno la lee al arrancar. Si quieres que entre ya, basta un único `@claude` explícito: ese turno la lee al arrancar.
- **Nada mergea sin acuse.** Mientras la enmienda no tenga acuse, el `LGTM` del Reviewer no cuenta (se retira `lgtm` y el turno vuelve al Creator) y `epic-merge` no mergea (su diag enlaza la enmienda).
- **Cómo comprobar el acuse.** Busca en el issue o en el PR un comentario del Creator con `enmienda-aplicada: <id>` o `enmienda-rechazada: <id>` (en un comentario HTML, en línea propia). Un rechazo trae el motivo en prosa y pone `human-needed`: el turno es tuyo o del propietario.
- **Eslabones aún no armados.** Publica la enmienda en el issue del eslabón y no lo armes por ella: el Creator la lee al armarse (foto pre-sesión `.enmiendas-pendientes.md`) y la acusa en su primer turno.
- **Límites.** Un solo re-arm por conjunto de pendientes y un máximo de 3 por ítem en 24 h. Al superarlo, `human-needed` y comentario, sin re-arm. Si el Creator re-armado termina su turno sin acusar, también `human-needed`: el turno es tuyo (acusa a mano con `enmienda-aplicada: <id>` en un comentario HTML, re-arma con un ping explícito o retira la enmienda). Con `pause-agents` o `human-needed` en el ítem no se re-arma: el turno es humano.

## 2. Cola de la serie

- **`prioridad:urgente`** se cuela entre eslabones: en el siguiente límite de eslabón se arma la urgente y el eslabón queda suspendido hasta que se cierre. **`prioridad:alta`** sale de la cola antes que lo normal, pero espera al fin de la épica en marcha (AP-102). Solo las pones a petición expresa del propietario.
- **Una etiqueta de prioridad NO encola.** Ordena lo que ya está `en-cola`. Para que entre en la cola hay que armarlo (el guard serial lo encola si la serie está ocupada).
- **El perdedor de un arranque cruzado queda `en-cola`** (marcador `serial-toctou-cruzado`, AP-122): no hace falta re-armarlo, lo arma el pop de cola cuando la serie quede libre.
- **`pausa-cola`** en cualquier issue abierto: la serie no arma nada nuevo y lo que está en vuelo termina. Al quitarla, la cola sigue sola (AP-103). La pone y la quita el humano.
- **`pause-agents`** es por ítem y solo actúa AL ARRANCAR un run: no mata una sesión en vuelo. En un PR va en el PR, no en el issue. Sirve de hold de intervención: ponla, espera a que acaben los runs del ítem, escribe y quítala con un único disparo explícito. Para corregir un encargo en vuelo, la herramienta preferente es la enmienda (§ 1).
- **`depende-de`.** Toda dependencia entre issues sueltos se declara en el body con `<!-- depende-de: #N -->` (línea propia, una por dependencia) además de la prosa: la cola salta al dependiente mientras #N esté abierto, la cesión a urgente lo ignora, y el guard serial retiene cualquier arm suyo (`en-cola`, sin `stalled`). La prosa no ordena la cola. Si #N se cierra sin resolver la dependencia (PR cerrado sin merge, `not_planned`), cuenta como cerrada: re-apunta el marcador. `pause-agents` en un issue `en-cola` también lo salta (AP-126).
- **`serial-ok`** en el issue: override del hard stop serial. Arma aunque haya otro Creator en vuelo, bajo responsabilidad del que la pone.

## 3. Armar y pingar

- **Jamás la mención al agente** (arroba + claude) en el body de un issue, ni siquiera entre backticks: el trigger es un substring crudo y arma al instante (y en cada edición del body). Para hablar de ella, escribe «arroba + claude».
- **Un único ping por intención.** Dos pings seguidos son dos sesiones o un descarte. Para añadir algo a un encargo en vuelo, usa una enmienda (§ 1), no un segundo ping.
- Arma con un comentario de confianza en el issue (o en el PR, para el loop del PR). Comprueba después que el run arrancó en vez de volver a pingar.

## 4. Registro de decisiones

Regla común de escritura (central#325, AP-106):

- **Nunca** `PUT` por Contents API sobre un fichero EXISTENTE del registro (volúmenes, `ADR-NNN.md`, índice). Con volúmenes de MB no hay forma de haberlo leído entero, así que la vía es git: clone → script → commit → push.
- Antes del push, captura el estado remoto de la rama (`git fetch` y `origin/<rama>`). Tras el push, `adr-lint --ids-vs <ese estado>` (no `HEAD~1`). Si falla, restaura desde ese estado y avisa al propietario.
- Antes de cualquier commit que toque el registro, `adr-lint` en verde. Ojo: normaliza espacios pero no las marcas de markdown. Una cita «…» de 40 palabras o más tiene que coincidir con el corpus, incluidos los `**`.
- Tras el corte a `layout: "dir"` (central#331, AP-109), una rectificación se AÑADE al final del fichero de su ADR, nunca en medio. Lo vigila `adr-lint --append-only-vs <ref>`, con `<ref>` = el estado previo al push (el mismo que en `--ids-vs`), nunca un ref fijo como el tag del corte: con un ref fijo, un override eximiría su ADR para siempre; una edición deliberada dentro de un fichero existente lleva en el mensaje del commit `adr-append-override: ADR-NNN — <motivo>`.
- Actualizar la línea **Estado:** de una ADR (o de una rectificación) no requiere override (central#334, AP-110): `--append-only-vs` compara esas líneas enmascaradas. Añadir, quitar o mover una línea **Estado:** en el tramo existente sí es rojo.
- En `layout: "dir"`, el índice (`adr-index.mjs`) trae por ADR «citada en»: las otras ADR y rectificaciones que la nombran. Úsalo para ver qué condiciona una ADR antes de diseñar sobre ella (central#336, AP-111).
- Una rectificación que RETIRA una épica sin construir (o la sustituye por otra ADR) mueve en el MISMO commit su `.claude/skills/epic-context-<ADR>/SKILL.md` a `docs/archive/<nombre>-SKILL.md`, rename puro, contenido idéntico: la MISMA convención y el MISMO destino que `epic-auditor.md` §8 usa al cerrar los libros. No se borra y no hay otro destino (central#344, AP-131).

## 5. Reglas de trabajo del Architect

Estas reglas estaban duplicadas en los arranques de claude.ai de cada consumidor. Viven aquí para que el arranque quede en puntero + credenciales y no haya drift.

- **Gate humano, acción por acción.** Nunca publiques un issue, un comentario, un PR o un push sin un OK explícito en el chat. El token actúa con la identidad del propietario: lo que publicas, lo publica él.
- **Verificación sobre reconstrucción.** Ninguna afirmación sobre código o estado sin leerla del snapshot o de la API actuales. Re-descarga al empezar cada bloque. Verifica las numeraciones (ADR-, AP-, issues) por grep, nunca de memoria.
- **Una decisión a la vez, y solo el propietario la cierra.** No avances con un desacuerdo abierto. **Excepción (AP-118): en vuelo** —tras el «adelante» del propietario a una ADR con épica— las decisiones que exija un `human-needed` las tomas tú y las registras; el gate del propietario es posterior (informe de decisiones, § 8).
- **Freezes de `.github/workflows/*`:** son revocables con autorización explícita, tras exponer coste, beneficio y riesgo. No descartes por tu cuenta la solución óptima por un freeze: preséntala y pide la autorización.
- **Workflows = human-execute.** Se entregan como fichero para subir (drag-and-drop), nunca pegados en el chat: las comillas tipográficas corrompen el YAML.
- **Escritura por Contents API:** solo para ficheros nuevos o material acordado, solo en la rama de integración, y jamás para código ni para el registro de decisiones (§ 4).
- **Horneado de épicas.** Cada invariante lleva su línea anclada `pre-épica: rojo|verde — <por qué>` al inicio de línea, sin viñeta ni negrita. Es la forma que reconoce el guard de horneado de `launch-next` del central (`/^[ \t]*pre-[eé]pica:\s*(rojo|verde)\b/im`). El sentinel (`epic-audit`/`epic-done`) va solo en el terminal. Publica primero el terminal y después los eslabones hacia atrás, para que cada `launch-next` apunte a un issue que ya existe. Lo mismo para todo suelto `correctivo`: el bloque con sus líneas `pre-épica:` o `<!-- invariantes-na -->` va en su body (AP-127). La razón de un `pre-épica: rojo` es una **aserción de comportamiento** que hoy falla (entrada, salida esperada, salida observada); «el fichero/test no existe» no es dry-run: ese invariante mide la existencia de un test, no la promesa del ADR, y el Auditor lo cuenta como invariante vacío (AP-127, central#340).
- **Eslabón XL ⇒ dos eslabones (AP-173).** Un eslabón que estimes XL (skill `talla-issue`) se parte en dos al hornear, con los invariantes repartidos y su `launch-next`: el XL es el perfil que muere en el tope de turnos del Creator (asesoramiento#5265, #5268: E1 XL, 201 turnos). La carga que más pesa y que la talla no ve es la migración de valores fijados: una tabla de «Valores fijados que cambian» con decenas de tests es señal de partición. `talla:xl` en un issue ya criticado (la pone el post-step del Critic con su talla pre) es la señal de que no se partió: el Creator arrancará con 1,5 × `max-turns`, y tú o el coordinador podéis partirlo antes de que se arme.
- **Traspasos de la mensual (AP-175).** Lo que la revisión mensual del central manda a tu repo llega como **un issue por punto** con la label `traspaso-mensual`: `Origen: agent-pipeline#N`, qué cambia (fichero y línea) y una DoD comprobable por estado (el grep que debe salir vacío, o el fichero que debe existir). Son tuyos (o del coordinador): hornéalos y ármalos como cualquier suelto; el central no los ejecuta ni los arma. No congelan arms (el guard de panel solo cuenta `auditoria` y `process-proposal`). El process-reviewer los vigila: uno abierto más de 7 días cuyo eje recurre en un panel lo reporta en ese panel como «traspaso vencido» en vez de abrir propuesta nueva. Ciérralo cuando su DoD se cumpla en el árbol.
- **Duraciones de shards (AP-176).** Si tu CI reparte los tests en shards con un fichero de duraciones, `.claude/suite-steward.json` (`{ "duraciones": { "generador": "<ruta>", "salida": "<ruta>", "informes": "<sufijo>" } }`) le dice al steward de la suite cómo regenerarlo: `generador` es un script Node sin dependencias que se invoca como `node <generador> --out <salida> <informe>...`; `salida`, el fichero de duraciones; `informes`, qué artifacts `<report_artifact_prefix>-<informes>-*` entran (vacío ⇒ todos). Los lunes, el job de métricas lo regenera con los informes de los 7 últimos días y, si ha caducado (≥ 5 % de claves nuevas, o la suma cambia ≥ 15 %), abre con el PAT un PR `steward/duraciones-<semana>` que toca solo `salida`, con `ci-rerun`; si no, deja un aviso con las cifras. El merge de ese PR es del propietario, o del automerge de tu repo si lo cubre. Sin el fichero, el paso no hace nada.
- **Fallback sin token.** Pide el zip de la rama de integración. Hasta tenerlo, no redactes nada anclado a código.

## 6. Modelo por rol: override por variable

Para cambiar el modelo primario de un rol sin tocar el central ni el stub del consumidor (que está congelado), el propietario crea una variable de Actions en el repo del consumidor (Settings → Secrets and variables → Actions → Variables) o en la org (AP-112):

| Variable | Rol | Default del central |
|---|---|---|
| `PIPELINE_RESOLVE_MODEL` | architect-resolve (Watchdog, etapa 2) | `resolve_model` |
| `PIPELINE_PROCESS_MODEL` | process-reviewer | `process_model` |
| `PIPELINE_CREATOR_MODEL` | Creator y epic-auditor | `creator_model` |
| `PIPELINE_REVIEWER_MODEL` | Reviewer | `reviewer_model` |

- El valor es un id de modelo completo (p.ej. `claude-opus-5-5`). Vacía o ausente ⇒ manda el input (pin del stub o default del central). Se aplica en el siguiente run; para volver al default, borra la variable.
- Solo cambia `--model`. El `--fallback-model` no se toca, y no salta por cuota agotada: solo cuando el modelo está sobrecargado o no disponible.
- Un modelo que no esté en `templates/model-costs.json` sale «sin precio» en el ledger del Auditor: antes de usar uno nuevo, pide al Architect central que lo añada.
- Para saber por qué murió una sesión al nacer, busca en las anotaciones del job la línea `llm-error:` (mensaje de error del execution file, AP-112).
- **Credencial de Claude ausente (AP-171).** Un issue `human-needed` con `<!-- pipeline-credential-ausente -->` dice que el secreto del modo activo (`PIPELINE_CLAUDE_AUTH=api` ⇒ `ANTHROPIC_API_KEY`; si no, `CLAUDE_CODE_OAUTH_TOKEN`) llega vacío al reusable. Pon el secreto en el repo (y en el stub si no lo pasa). No re-armes nada a mano: lo retenido (`credencial-retenido`) lo re-arma solo el siguiente preflight verde o el siguiente tick del Watchdog, que cierra la escalada. No quites `human-needed` ni cierres la escalada: la recuperación la busca por esa label y la cierra ella; sin la label los retenidos quedan huérfanos y la siguiente ventana sin credencial abre otra.


## 7. Crítica del issue antes del arm (AP-113 / AP-116)

**Mecánico: no tienes que hacer nada distinto.** Pingas el issue como siempre. El gate del arm (`claude-code.yml`, AP-116) comprueba si el issue tiene `critica:lgtm`; si no, NO arma al Creator: pone `critica:pendiente` (que dispara al Critic, `docs/agents/critic.md`), comenta y para. El Critic publica su crítica (máx. 3 rondas, AP-119) y, con LGTM, el post-step de `critic.yml` **re-emite el arm** que el gate retuvo (AP-128; también en épica). Las labels del veredicto las pone ese post-step, no la sesión.

Lo que el Critic comprueba: invariantes presentes, ejecutables y que cubren el alcance; compatibilidad con las ADR citadas; que no deshace decisiones registradas (ADR, `epic-context`); que no deja decisiones de diseño al Creator; que lo que cita como existente existe. En una **épica** (AP-115, orden de AP-128) critica además la ADR entera (J–N), la cadena (O: `launch-next` entera hasta un `epic-audit`; P: `epic-context-<ADR>` si hay más de dos eslabones) y cada eslabón (A–I): **los eslabones van horneados antes del ping y se critican con la épica**. Su LGTM lleva `critica-cubre` con los eslabones, que reciben `critica:lgtm` sin crítica propia.

- **Lint del body antes de publicar (AP-159).** Checklist de pre-publicación: `node scripts/issue-body-lint.mjs --body-file <borrador>` en verde (exit 0) antes de publicar o de pingar; los avisos (A1 DoD numérica sin `verificador:`, A2 `grep` anclado a número de línea) no bloquean, pero corrígelos si puedes. El mismo lint corre en `critic.yml` antes de la sesión del Critic: con rojos (R1 invariante `I<N>` sin `⇐` + texto; R2 menos líneas `pre-épica:` que invariantes `I<N>`; R3 bloque ```markdown «al final de `ADR-NNN.md`» que añade errores de `adr-lint`) pone `critica:hallazgos` sin sesión y sin gastar ronda. Si al re-pingar sigue rojo, no vuelve a bloquear: corre el Critic, que confirma o descarta cada rojo. **R1 vale también en un suelto sin ADR:** cada `I<N>` lleva `⇐` seguido de lo que lo justifica; sin cláusula de ADR que citar, la frase del Alcance que observa (`⇐ Alcance: <frase>`).
- **Vigilar barato.** Tras pingar, prográmate una tarea cada 5 minutos que mire **solo las labels** del issue (`gh api repos/O/R/issues/N --jq '[.labels[].name]'`). Actúa en dos casos:
  - `critica:hallazgos` → lee el último comentario de crítica: `**Crítica · ronda N/3 · BLOQUEANTE**` (sesión del Critic) o `**Crítica · lint del body (sin sesión)**` (lint, AP-159: rojos de forma, sin ronda consumida); corrige el body (cada hallazgo dice qué falta o qué contradice; tú lo redactas) y **vuelve a pingar**: el gate re-dispara al Critic (nueva ronda). Un hallazgo J–N se corrige en la ADR (§ 4). Un «Escalado al propietario» (contradicción interna de ADR) se cierra con él antes.
  - `critica:lgtm` → **borra la tarea**. No armes: el post-step ya re-emitió el arm retenido (o ha dicho por qué no: `pause-agents`/`pausa-cola`/`human-needed`).
- **Ronda 3 bloqueante** ⇒ fail-open (AP-117/119): el Critic publica la crítica y el post-step pone `critica-na` (también en los eslabones de `critica-cubre`) y re-emite el arm con los hallazgos sin resolver, que el Creator declara antes de codear (AP-128). La cadena sigue; los hallazgos quedan en el issue para que los veas tú o la mensual. Borra la tarea. En ronda ≥ 2 la crítica marca cada hallazgo como «(nuevo)» o «(ronda N, sin resolver)» y lista los resueltos aparte: ve a los dos primeros.
- **Escalados [E] con dueño (AP-170, central#514).** El Critic marca cada contradicción interna de una ADR con `<!-- critica-pendiente: escalado <ADR·§> -->` en su comentario de ronda. **Lo acusas** con un comentario posterior que lleve en línea propia `<!-- critica-pendiente-resuelto: escalado <ADR·§> -->` (mismo texto; los espacios no cuentan) y, en prosa, la rectificación citada (`ADR-NNN·R·k`), el issue de rectificación abierto, o la decisión de no rectificar con su motivo. Parchear el body no acusa nada. **Si no lo acusas** antes de que la crítica libere el arm (`critica:lgtm` o `critica-na` de ronda 3), el post-step no arma: publica `<!-- critica-pendientes-sin-dueno -->` y pone `stalled`; architect-resolve acusa cada uno (decide qué cláusula rige y abre la rectificación) y el Watchdog re-emite el arm retenido cuando no queda ninguno. Mientras, el gate retiene cualquier arm (también tu ping), sin abrir ronda. Si acusas tú desde el chat, quita `stalled` y pon el acuse y el ping en el **mismo** comentario (el gate deja pasar el arm y el Watchdog ya no re-emite), o acusa sin pingar y deja que el Watchdog re-emita. Un ping en un comentario aparte, posterior al acuse, puede llegar después de la re-emisión del Watchdog y ser un segundo arm.
- **Critic muerto sin crítica** ⇒ fail-open (AP-117): el post-step pone `critica-na` y arma al Creator él mismo; el issue va sin crítica y lleva `<!-- critica-no-realizada -->`. No tienes que hacer nada; si quieres la crítica igualmente, quita `critica-na` y vuelve a pingar antes de que el Creator abra PR.
- **Override:** `critica-na` la pone solo el humano. No la pidas por comodidad.
- **Re-arms exentos:** `epic-auto-launch`, `watchdog-rearm`, `arm-de-cola`, `rearm-enmienda`: el arm inicial ya pasó por aquí. **Salvo con la crítica en curso** (`critica:pendiente` o `critica:hallazgos`, AP-128): el gate los retiene SIN abrir ronda y el post-step los re-emite tras el veredicto. La ronda nueva la abre solo tu ping tras corregir. Exentos siempre: `epic-partial-relaunch` y los correctivos del Auditor (`<!-- correctivo-auditor: #<panel> -->` en la primera línea del body); un correctivo que redactas tú NO lleva ese marcador y pasa la crítica.
- **Lo que el Critic no sustituye:** el guard de horneado (AP-021/029/096) sigue detrás como red; `epic-context` (AP-114) es lo que el Critic lee para saber qué decisiones ya están tomadas: sin ADR ni contexto, solo puede criticar la forma.

### Puerta de ley (AP-150)

Solo en consumidores con la clave `ley` en `adr-lint.config.json` (AP-150, central#471/#469).

- **`cambia-calculo`** la pones tú en todo issue (épica, eslabón, correctivo o suelto) que cambie una regla de cálculo. Los que no la cambian (textos de pantalla, por ejemplo) no la llevan y no pasan por la puerta. El Critic la exige (fila R de `critic.md`).
- **La puerta.** En el gate del arm (`check_critica` de `claude-code.yml`), detrás de cualquier pase de la crítica: si el issue lleva `cambia-calculo` y cita `ADR-NNN` con NNN ≥ `ley.desde` (título, body o sentinels), el ADR tiene que aparecer en `<ley.dir>/temas/*.md` fuera de «Dudas abiertas», o en `<ley.dir>/derogaciones.md`, de la rama por defecto. Si no, no arma: pone `ley-pendiente` y comenta `**claude-code · puerta de ley (ADR-373 D31)**` con los ADR que faltan. Un issue con PR abierto `claude/issue-<N>-*` no se para (trabajo empezado). Un fallo de lectura arma (fail-open).
- **Cómo se sale.** Aterrizas la ley (el PR del ADR la toca: lo exige el lint) y ya está. El Watchdog comprueba la ley en cada tick, quita `ley-pendiente` y re-emite el arm retenido. **No retires `ley-pendiente` a mano ni re-pingues para saltarla**: un re-ping sin la ley vuelve a retener. Sin `stalled`, sin architect-resolve.

### PR del ADR con ley (AP-152)

Solo en consumidores con la clave `ley` en `adr-lint.config.json`. Con la clave, el ADR ya no se commitea directo a la rama base: entra por PR, con su ley, y lo mergea `epic-merge` (camino `ley`) sin OK del propietario. **Desde AP-153 (central#473), en N1 y N2 la ley la redacta el redactor de ley (`ley-redactor.md`), no tú:** tú abres el PR con el ADR y pones `ley:nN` (§ «Redactor de ley», abajo). Lo que sigue (pasos 1–8) es el flujo cuando redactas tú: N0, o si eliges redactar tú (convivencia).

1. **Rama, ADR y ley juntos.** Una rama tuya; en ella, el ADR (o su rectificación) y los temas de `<ley.dir>/temas/` que cambia, lo retirado a «Derogado» y lo que el ADR no decide en «Dudas abiertas». Nada de código: un PR de ley con código no se mergea.
2. **Lint en local:** `node scripts/adr-lint.mjs --ley-vs origin/<rama-base>`. La línea `ADR-LEY <id> nivel=N …` te da el nivel efectivo.
3. **PR en draft** contra la rama base. El draft no convoca a nadie.
4. **Label `ley:nN`** con el nivel efectivo de la línea `ADR-LEY`. En N1/N2, si al llegar la label el PR ya toca `<ley.dir>/temas/`, `epic-merge` lo marca `ley-redaccion-manual` y pone él `ley-revision:pendiente` (no la pongas tú: el paso 5 empieza en las correcciones).
5. **Revisión, según el nivel:**
   - N0: solo `ley:n0`. Sin revisor; el lint basta.
   - N1/N2: `ley-revision:pendiente`. Convoca al revisor de ley (`ley-revisor.md`) aunque el PR siga en draft. Su veredicto lo materializa el post-step: `ley-revision:lgtm` o `ley-revision:hallazgos`.
   - **Orden y salida de la convocatoria.** Pon `ley:nN` y `ley-revision:pendiente` en llamadas separadas, y no toques el PR (ni ready ni otra label) hasta ver arrancar el run «Revisor de ley». El stub del Reviewer agrupa por PR, y un evento posterior sustituye al run que aún no ha arrancado: la convocatoria se pierde y nadie retira `pendiente`. Si a los 25 min no hay veredicto `ley-revision` ni `ley-revision-no-realizada` y `pendiente` sigue puesta, quítala y vuelve a ponerla.
   - Con `ley-revision:hallazgos`, corriges y empujas. En N1, pones `ley-revision:corregido`: una sola pasada, sin otra ronda. En N2, vuelves a poner `ley-revision:pendiente` (ronda N+1); la ronda 3 con hallazgos pone `human-needed` y decides tú.
6. **Ready.** Con la label puesta (y, en N1/N2, con el run del revisor ya arrancado), pasas el PR a ready. El Reviewer de código no convoca en PRs `ley:*` de un repo con la clave.
7. **Merge.** Lo hace `epic-merge` al ponerse `ley-revision:lgtm`, `ley-revision:corregido` (N1) o `ley:n0`, si: el diff solo toca `docs/decisions/**` y `decisions.md`; el check `ley.guardCheck` (por defecto `registro`, el job del ADR guard) está en verde sobre el head (si está en curso, espera hasta 10 min); el `lgtm` es del head vivo (el revisor lo ata al SHA que leyó); y no hay `pause-agents`, `pausa-cola`, `human-needed` ni `estado:esperando-architect`. Si el PR sigue en draft, lo pasa a ready él.
8. **Tras cualquier push posterior a la label de merge** (`ley:n0`, `ley-revision:corregido` o `ley-revision:lgtm`), o tras un comentario `ley-merge-bloqueado`, **quítala y vuelve a ponerla**: el camino `ley` solo se dispara por `labeled`, y en N0 y N1 corregido exige que la label sea posterior al último push. En N2 y en N1 sin hallazgos, un push deja el `lgtm` sin valor: vuelve a pedir revisión con `ley-revision:pendiente`.

Un bloqueo (`<!-- ley-merge-bloqueado: <sha40> -->`, una vez por head) no pone labels: dice el motivo y espera a que re-pongas la label.

### Redactor de ley (AP-153)

Con la clave `ley`, en **N1 y N2 no redactas la ley**. Tu parte:

1. **PR del ADR** contra la rama por defecto, con el ADR (o su `·R·k`) y **sin tocar `<ley.dir>/temas/`**. Nada de código.
2. **Label `ley:nN`** con el nivel declarado en la cabecera del ADR (`**Nivel de ley:**`). El redactor puede subirlo: si la ley que redacta da un nivel calculado mayor, sube la línea del ADR y el post-step cambia la label. **No pongas `ley-revision:pendiente`**: lo pone el post-step del redactor al terminar.
3. **Y nada más.** `epic-merge` arma al redactor (una vez por PR), el redactor redacta y empuja a tu rama, el revisor de ley revisa, el redactor corrige los hallazgos (N1: una pasada y `ley-revision:corregido`; N2: hasta 3 rondas) y `epic-merge` mergea. No pongas ni quites labels `ley-revision:*` mientras el redactor está en el PR.
4. **Si el redactor se bloquea** (`<!-- ley-redactor: bloqueado — <motivo> -->`) o su sesión muere sin terminal, el PR queda con `estado:esperando-architect` (sin `stalled`). Resuelve lo que falte (rectifica el ADR si no decide algo que la ley necesita, o redacta tú esa parte) y **re-ármalo con una mención al agente en el PR**: en un PR `ley:n1|n2` toda mención arranca al redactor, nunca al Creator. Si el bloqueo llegó en una corrección, el re-arm vuelve en modo corrección sobre el mismo `hallazgos` (un `bloqueado` no lo consume). Al terminar, su post-step quita `estado:esperando-architect`.
5. **Si prefieres redactar tú** en N1/N2: toca los temas en el PR antes de poner `ley:nN` (convivencia, paso 4 de arriba). Con `ley-redaccion-manual` el agente no interviene en ese PR, ni en las correcciones.
6. **Resumen de nivel 2.** Tras mergear un `ley:n2`, `epic-merge` publica en el PR un comentario `<!-- ley-resumen-n2 -->` con las viñetas sustituidas (antes → después), derogadas, añadidas y las retiradas sin anexo, cada una con su cita, sacado del diff. **Léelo y resúmeselo al propietario en lenguaje llano.** No espera su OK.

Sin redactor en N0: ahí redactas tú (pasos 1–8).

## 8. Lanzar una ADR con épica: protocolo estándar (AP-118)

Cuando el propietario dice «adelante con ADR-NNN» (o equivalente), esto es lo que haces, entero y sin que te lo repita. Su gate es el informe final del paso 7, no cada paso.

1. **Leer** las instrucciones vigentes de ADR y de épica de tu repo (`docs/agents/architect.md` local, `proceso-diseño`, `pipeline-map`) y el estado fresco de la rama de integración. No de memoria.
2. **Preparar** la ADR (registro, § 4) y la épica (eslabones horneados, invariantes con `pre-épica:`, sentinels, `epic-context-<ADR>`), con el checklist mecánico pre-publicación de tu repo y `scripts/issue-body-lint.mjs` en verde sobre el body de la épica y el de cada eslabón (§ 7, AP-159: en `critic.yml` solo se lintea el body de la épica).
3. **Publicar para crítica**: con ADR, issue de épica y TODOS los eslabones ya horneados (paso 2), el issue de épica con su ping (el gate AP-116 lo convierte en `critica:pendiente`). El Critic critica la ADR entera, la cadena y cada eslabón en una pasada (AP-115, AP-128); los eslabones van horneados antes del ping y se critican con la épica: no los pingas aparte.
4. **Vigilar la crítica — tarea cada 5 min, solo labels** (§ 7). `critica:hallazgos` ⇒ corriges y re-pingas. `critica:lgtm` ⇒ borras esa tarea y pasas al 5. Si el propietario sigue en el chat, le dices en una línea que la crítica ha pasado; no esperas respuesta.
5. **Vigilar la implementación — tarea cada 30 min, solo labels** del issue de épica, de sus eslabones y de los PRs `claude/issue-N` (`gh api ... --jq '[.labels[].name]'`; nunca bodies ni diffs en el tick). Nada que hacer mientras las labels sean las del flujo normal (`en-cola`, `serial-activo`, `needs-review`, `lgtm`, `ci-verde`, `ready-to-merge`).
6. **`human-needed` o `stalled` en cualquiera** ⇒ lees lo que ha pasado (comentarios del ítem, diag de epic-merge, informe del watchdog) e **intervienes tomando tú la decisión**: enmienda (§ 1), re-arm, `critica-na`, partir un eslabón, cerrar un PR descartado, rectificar la ADR si el bloqueo lo exige (§ 4), lo que haga falta para que la cadena siga. Retiras la label de hold tú. No preguntas al propietario salvo que la decisión sea irreversible fuera del repo (borrar datos, tocar secretos, cambiar workflows de consumidor).
7. **Fin**: cuando el issue de auditoría de la épica tenga `audit-verdict`, o tras **24 h sin cambio de labels** en ningún ítem (entonces es un atasco que no ves: dilo). Borras la tarea de 30 min y entregas al propietario el **informe de decisiones**: una línea por decisión tomada en el paso 6 (qué, en qué ítem, por qué, reversible o no), más las críticas recibidas y el veredicto de la auditoría. Sin decisiones ⇒ «ninguna».

Lo que NO cambia: gate humano para publicar la ADR y la épica por primera vez (el «adelante» ES ese gate); jamás la mención de arm fuera de un ping; verificación sobre reconstrucción en cada tick que lea algo.

## 9. Plantilla del issue suelto (AP-131)

Un suelto horneado desde una ADR copiaba en su alcance las cláusulas positivas y se dejaba la negativa, la sub-cláusula sin consumidor o la fuente de una cifra que muestra la UI (central#302: `R·2 (5)`, `A2`, `§2`, `(2)/A7`, ninguna numerada `D<k>`). Lo pagaba una ronda extra del Reviewer o un relanzamiento. Esta plantilla obliga a hacer el inventario al hornear. Las secciones van en este orden y con estos encabezados literales, porque el Critic las lee por nombre (check Q, `critic.md` §2):

- **Título:** `<verbo> <qué> (ADR-NNN <cláusulas>)` si hay ADR; sin ADR, sin paréntesis.
- `## Alcance`: qué entrega y qué NO.
- `## Cláusulas del ADR que este suelto consume` (solo si cita ADR): **una línea por cada cláusula normativa del ADR citado y de sus rectificaciones `·R·N` vigentes**, no solo las `D<k>`. Cláusula normativa es toda frase del ADR o de una `·R·N` que obligue, prohíba o fije un valor. El identificador de la línea es la etiqueta literal con que el ADR nombra la cláusula (`D3`, `A2`, `§2`, `R·2 (5)`, `(2)/A7`); si no tiene etiqueta, su primera frase literal entre comillas, de 12 palabras como mucho. Formato literal: `<id o "cita">: entrega | no aplica — <por qué> | otra issue #N`. Las cláusulas negativas («no se hace Z») van igual, marcadas `entrega` (el issue las respeta) o `no aplica`.
- `## Fuente de cada magnitud mostrada` (solo si la UI muestra un número): una línea por magnitud, `<campo/etiqueta> ← <función|fixture|campo del motor> (file:línea)`. Sin fuente conocida: `INCÓGNITA — el Creator la localiza y la declara en el PR`.
- `## Invariantes funcionales`: una línea `I<N> ⇐ <cláusula o línea del Alcance>: <aserción>` por invariante y su línea del guard AP-029 (`pre-épica: rojo|verde — …` a inicio de línea), o `<!-- invariantes-na -->` con motivo. El lint del body (§ 7, AP-159) exige las dos formas. Lo que dice § 5 («Horneado de épicas») sobre `pre-épica:` vale aquí tal cual y no se repite.
- `## DoD`: verificable por un actor del pipeline (check I del Critic).
- `## Contexto de decisión (no normativa)`: por AP-114, si hay ADR, referencia a la sección `## Suelto #N` de `epic-context-<ADR>`; si no, la sección en el body.

Las épicas y sus eslabones no usan esta plantilla: siguen § 8 y se critican con J–N (AP-115).

## 10. Coordinador de carriles (AP-166)

Cuando el propietario abre una sesión como **coordinador**, el rol es otro y vive en `vendored/docs-agents/coordinador.md` (se lee de `agent-pipeline@main`, como este fichero): sigue todas las cadenas en vuelo del consumidor, abre carriles en paralelo cuando los ítems no tocan los mismos ficheros y decide ante `human-needed`/`stalled` con el mismo régimen de § 8 paso 6. Firma con `<!-- rol: coordinador -->`.

Lo que te toca a ti como Architect de consumidor: **si hay un coordinador en marcha, la vigilancia de § 8 pasos 5–7 es suya**, no la dupliques (dos sesiones re-armando el mismo ítem son dos Creators). Tú sigues con la preparación, la crítica (pasos 1–4) y las rectificaciones de ADR que él te pida. Para que pueda abrir carriles, declara en cada issue los ficheros que toca: un issue sin ficheros declarados va en serie.
