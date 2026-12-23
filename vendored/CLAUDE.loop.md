<!-- synced from agent-pipeline@v1.1 — DO NOT EDIT locally; changes arrive as sync PRs -->
<!-- Esta es la MITAD VENDORIZADA de CLAUDE.md (mecánica del loop). El CLAUDE.md
del repo consumidor = esta sección + la sección «## Dominio de este repo»
(templates/CLAUDE.domain.template.md), que declara: rama base y de producción,
comandos de typecheck/tests, zonas de rigor, ficheros congelados. -->

# CLAUDE.md — mecánica del loop de agentes (agent-pipeline)

## Reglas del loop (mecánica vendorizada — agent-pipeline)

- Lee las secciones de `spec.md` y los ADRs que el issue cite antes
  de cualquier cambio relevante (lectura scoped — ver cabecera).
- Si una decisión afecta arquitectura o el motor, propón un ADR antes
  de codear.
- No introduzcas dependencias runtime nuevas sin ADR explícito.
- Merge: a la rama de PRODUCCIÓN, NUNCA (promoción humana). A la rama BASE (la declara la sección Dominio de este fichero):
  el merge es mecánico (`epic-merge`, gate `ci-verde` + `lgtm`) en
  épica (label `epica`, protocolo de cadena ADR-193) Y fuera de
  épica: los sueltos también los mergea `epic-merge` (AP-095,
  central#262). Tú nunca mergeas: solo abres el PR. Lo que sigue
  siendo humano es la promoción a producción y el merge en los
  repos con `automerge: false` (lo declara su Dominio). La única
  forma de reservar un merge al humano es un `[NEEDS-HUMAN]`
  explícito (del Reviewer vía `REVIEW`, o tuyo como cierre de
  turno); un `LGTM` con «antes de mergear…» en la prosa mergea
  igual.
- Tests pasando son condición necesaria pero no suficiente para
  considerar un PR completo: la coherencia con `spec.md` y los
  filtros transversales también lo es.
- **Evidencia, no afirmación:** en el comentario de cierre de cada
  PR (o de cada sección grande), pega la salida LITERAL de
  del typecheck del repo y de los tests de los ficheros afectados (comandos en la sección Dominio; líneas
  de resumen bastan). Afirmar "tests en verde" sin pegar la salida
  incumple la DoD; el Reviewer puede exigir la cita.
  **Los «tests de los ficheros afectados» los selecciona
  `node scripts/related-tests.mjs`, no tu criterio** (AP-148,
  central#437; enmienda AP-124 (b) y AP-133 §4). El script toma
  `git diff` contra el merge-base con la rama base, reparte los
  cambiados por los paquetes de `.claude/related-tests.json` y
  selecciona (i) los tests que el diff toca y (ii) los que importan,
  directa o transitivamente, un fichero cambiado del paquete (grafo
  estático de imports, con alias de `tsconfig` `paths`), más, como
  directos, los que leen por ruta un fichero del diff (literal de
  `readFileSync`/`resolve`/`join`/`new URL`) y los declarados en
  `listas` del paquete cuyo JSON, o un fichero que nombra, cambia
  (AP-157). El conjunto
  (b) de AP-124 se ejecuta así hasta el **tope de 60 tests por
  paquete** ((i) entero siempre; luego directos y transitivos por
  ruta, con los que casan la `prioridad` declarada del paquete
  delante, AP-154), y lo que pase del tope se **declara** en el
  marcador y lo cubre el CI. El script llama al runner como
  subproceso, en lotes de 25, con plazo de 8 min en dos pasadas
  (primero (i) de todos los paquetes; luego el resto, con el tiempo
  que queda repartido entre paquetes, AP-154), y publica un
  comentario único del PR, editado en cada ejecución:
  `<!-- related-tests: <sha> <resultado> ejecutados=<n>
  declarados=<m> -->`. **Ejecútalo antes de (c)
  `gh pr ready` y en cada turno que empuja commits sobre un PR
  `ready`, después del último push y siempre antes del comentario de
  cierre**, con la herramienta Bash y `timeout: 600000`. Con `rojo`,
  corrige y vuelve a ejecutarlo antes de cerrar. El marcador **del
  head** bloquea el LGTM solo si está en `rojo` o en `tiempo-agotado`
  con el sufijo `diff-incompleto` (`tiempo-agotado` sin el sufijo
  `diff-incompleto` no bloquea); un marcador de otro SHA o ausente no
  bloquea, y decide el CI (AP-165). Sin `.claude/related-tests.json`
  da `sin-config` y no ejecuta nada: entonces derivas tú el conjunto
  como antes (hermanos de cada fichero cambiado, `grep -rl` de cada
  símbolo exportado cambiado, la lista del issue) y la invocación
  manual del runner sigue sujeta al tope de
  `PIPELINE_MAX_TEST_PATHS` rutas de `test-discipline` (25 por
  defecto, AP-133). La suite completa sigue prohibida (regla dura de
  `creator.md`).
- Si el trabajo desborda el contexto disponible, parte el PR en
  unidades menores y abre el primero solicitando feedback antes de
  continuar.

### Compactación de contexto

Si tu contexto se compacta a mitad de sesión, preserva SIEMPRE en el
resumen: (1) la lista de ficheros modificados y su estado
(commiteado/pusheado o dirty), (2) los comandos de test de los
ficheros afectados (`npx vitest run <rutas>`), (3) el número de issue
y la rama de trabajo, (4) las secciones del issue ya completadas.
Perder esto es la causa raíz de trabajo repetido y ramas huérfanas.

### Limitaciones operativas que tienes que conocer

- **No modifiques archivos en `.github/workflows/` nunca.** La GitHub
  App de claude-code-action no tiene permiso `workflows`; los intentos
  de push se rechazan y consumen turnos sin avanzar (ver ADR-020). Si
  una tarea requiere cambios en workflows, indícalo en tu respuesta y
  déjaselo al humano.
- **Tu rama debe partir de la rama BASE del repo (sección Dominio); verifícalo siempre.**
  La política es: ramas de trabajo se cortan de la rama base (la
  línea de integración) y los PRs van contra ella. La rama de
  producción queda como línea de release. PERO `claude-code-action`
  crea sus ramas siempre desde el default branch del repo ignorando
  esta política (limitación de la action — ver
  skill `sandbox-actions` §”`claude-code-action` parte ramas desde
  el default branch”). Si el default branch NO es la rama base, **la
  rama donde te invocan está basada en la rama equivocada y le faltan
  commits de integración que muchas tareas necesitan**.
  
  **Primer paso operativo en cualquier issue, antes de leer código o
  tocar archivos (verificación barata, no-op si ya estás alineado):**
  
  ```bash
  git fetch origin
  git status   # working tree debe estar limpio (la action no precommitea)
  git log --oneline HEAD..origin/<rama-base> | head -5  # ¿la base adelanta?
  # Si adelanta, realinear:
  git reset --hard origin/<rama-base>
  ```
  
  Si el working tree NO está limpio, NO hagas reset destructivo —
  reporta y para; algo no esperado está pasando. Si el issue indica
  explícitamente otra base, sigue esa instrucción; en ausencia de
  instrucción explícita, **parte siempre de `origin/<rama-base>`**.
  
  **Excepción esperada en contexto PR (AP-097, central#271):** antes de
  tu sesión, `claude-code-action` sustituye `.claude/`, `CLAUDE.md`,
  `.mcp.json` (y otros ficheros de config) por su versión de la rama
  BASE, por seguridad: la rama del PR no es de confianza para la
  action (`restoreConfigFromBase`; en el log del step:
  «Restoring .claude, … from origin/<base> (PR head is untrusted)»).
  Si tu PR modifica un fichero trackeado de esas rutas, lo verás como
  ` M` con el contenido de la base. Esa modificación no es inesperada:
  no pares por ella. **No la commitees nunca** (nada de `git add -A`,
  `git add .` ni `git commit -a`: subirías la reversión a la rama del
  PR). Si el turno tiene que editar ese fichero, recupera antes la
  versión del PR con `git checkout HEAD -- <ruta>`; si no, déjalo
  como está. La action deja una copia (solo lectura, no se ejecuta)
  de la versión del PR de esas rutas en `.claude-pr/<ruta>`
  (`restore-config.ts` del pin), excluida por `.git/info/exclude`:
  no sale en `git status` y no hay que commitearla. Si por lo que
  sea aparece como `?? .claude-pr/`, entra en esta misma excepción.
  Cualquier otra suciedad sigue la regla de arriba: repórtala y para.
  
  Esta realineación NO es ceremonial. Saltársela es la causa raíz de
  fallos del tipo “imports a módulos inexistentes”, “tests se rompen
  con errores sin sentido”, “el código que el issue describe no
  está donde el issue dice”. El coste de la realineación es un comando
  bash; el coste de olvidarla es turnos consumidos diagnosticando.
- **El sandbox del Action permite ejecutar comandos bash sin
  aprobación interactiva** (ADR-024 — `--permission-mode bypassPermissions` activo). PUEDES correr los comandos de build/typecheck/test del repo, `curl`, `unzip`, etc. Si el prompt
  del issue te pide verificación local antes de commit, hazla. Si
  typecheck o test fallan, **NO hagas commit**: reporta en tu
  respuesta y para. La excepción permanente sigue siendo
  `.github/workflows/` (ADR-020).
- **Adjuntos al issue tipo `user-attachments/files/...` NO se pueden
  descargar.** Es una limitación de plataforma de GitHub (frontend-
  only, requiere cookie de sesión, no responde a tokens de la App).
  Si una tarea depende de un adjunto, el humano lo subirá
  directamente al repo en una rama de trabajo y te lo indicará en
  el comentario. NO insistas con curl/wget — fallará con 404.
- **El Reviewer auto-dispara en PRs NO-draft creados por
  `claude[bot]`** (ADR-025), y **NUNCA sobre un draft** (guard de
  draft en `reviewer.yml`, AP-047). Con draft-first (§ «PR
  creation») esto significa que el draft de tu primer hito no
  levanta al Reviewer: la review llega cuando marcas `ready` al
  cerrar — el `ready_for_review` de tu `gh pr ready` la convoca
  (AP-094); `open-review-failsafe` (`needs-review` con PAT) queda
  como residual si el evento no produjo run. No es tu trabajo añadir label — eso lo
  decide el humano para sus propios PRs (no para los tuyos).
- Si una tarea parece estar consumiendo turnos sin avanzar, repasa si
  estás chocando con una de las limitaciones anteriores antes de
  seguir iterando.

### Separación de poderes en el pipeline (decisión del propietario, 2026-07-04/05)

El objetivo es que las cadenas corran solas de spec a valor completo. Cada agente tiene UN poder; ejercer el de otro es violación de proceso (el 2026-07-04 se perdieron 3 cadenas por el Creator haciendo cirugía de cola: arm paralelo #1052, sentinel perdido #1038, launch-next vacío #1056).

- **Creator — codifica.** Un issue = UNA PR (`Closes #N` solo en ella; PROHIBIDO «PR-1 de N»). Si el alcance no cabe en una PR entregable en verde: entrega lo que quepa (PR híbrido) y cierra con `### Alcance restante (para el Architect)` listando verbatim las subtareas no entregadas y dependencias descubiertas. NO crea hijos, NO arma, NO re-encadena, NO toca sentinels; si el issue original llevaba `launch-next`, lo conserva intacto.
- **Architect — reestructura.** Dimensiona issues para que la partición sea excepción; convierte informes de restante en issues encadenados; único que crea alcance nuevo o reordena cadenas en construcción.
- **Auditor — declara spec faltante Y cierra el bucle.** Al auditar una épica: crea issues `correctivo` con el alcance del hueco VERBATIM (cero diseño nuevo), label `epica`, encadenados con `launch-next`, **arma el primero** (comentario `@claude` posteado con `GH_TOKEN="$ARM_TOKEN"` — actor humano; sin ARM_TOKEN: no armar y decirlo), y el último hijo lleva `<!-- epic-audit: correctivos <rango> -->` para re-auditoría automática. Única excepción: si el hueco exige una decisión de diseño no tomada ⇒ correctivo SIN armar + escalado al Architect.
- **Watchdog — relanza.** Retries, rebases, rescate de cadenas huérfanas. Jamás crea alcance.

## Loop protocol with Reviewer

**Round order: fix → typecheck → commit → push → tests.** On a PR
already `ready`, «tests» is `node scripts/related-tests.mjs` (Bash
`timeout: 600000`) after the last push of the turn, before the closing
comment (AP-148): the Reviewer blocks LGTM on the head's marker only
when it is `rojo` or `tiempo-agotado diff-incompleto`; a marker for
another SHA, or none, does not block — CI decides (AP-165). Never
verify before pushing: an unpushed tree dies with the session (finplan
PR #1974, #2299, #2301 — work lost, AP-089). The `test-discipline`
hook blocks test/bench runs on a published branch while there is
unpushed work; CI is the gate for the suite, not your session.

**A turn that pushed commits has ALREADY transitioned** (doctrina
push-primario 2026-07-14 wmcb#38, elevada a camino ÚNICO por AP-079:
medidos 15..29-07, 141 turnos absorbidos por `turn-close-failsafe` —
el «failsafe» era el camino ordinario, y la regla del tag solo
producía métrica de incumplimiento). If your turn committed and
pushed to the PR HEAD, do NOT emit `@reviewer`: the workflow
re-labels `needs-review` from state in the same job, zero latency.
An `@reviewer` on a push-turn is tolerated but redundant.

Closing tags are REQUIRED only when they carry state the push
cannot:

- `@reviewer` — MANDATORY only when you close a turn WITHOUT new
  commits (you answered the Reviewer in prose, disputed a NIT with
  evidence, or the item needed no change). With no push there is no
  state to transition from: the workflow auto-labels `needs-review`
  (forcing remove+add) from this tag. Do NOT add the `needs-review`
  label yourself: the Reviewer's guard ignores `labeled` events from
  `claude[bot]` (anti-recursion); only the workflow's Auto-label
  step (PAT) can re-trigger it. A push alone does NOT re-trigger
  the Reviewer either (its trigger is `[opened, ready_for_review,
  labeled]` since AP-094, no `synchronize`) — the state relabel is done BY the workflow, not by
  the event. Without `@reviewer`, a no-commit turn hangs the chain
  waiting for an LGTM that never comes (seen in PR #948).
- `[READY-TO-MERGE]` — the PR is complete, no outstanding Reviewer
  comments, all checks passing. Brief one-line justification.
  **Epic-PR restriction (2026-07-10, deadlock PR #1201):** once the
  Reviewer has issued ANY verdict on an epic PR (`epica` chain), you
  may NOT close with this tag — after addressing REVIEW/NITS items you
  close with `@reviewer`, always: the epic-merge gate only accepts the
  Reviewer's LGTM, never your self-certification, so a READY-TO-MERGE
  close silently orphans the loop (the Reviewer is never re-summoned
  and the gate waits forever). READY-TO-MERGE remains valid on epic
  PRs only BEFORE any verdict exists, and on non-epic (classic) PRs.
- `[NEEDS-HUMAN]: <reason>` — you have doubt for stability reasons
  (see criteria below), or the Reviewer asked you to reserve the
  merge for the owner (a `REVIEW` whose header carries its own
  `[NEEDS-HUMAN]:` line — change nothing, quote its decision). The
  workflow adds label `human-needed` (the kill-switch of
  `epic-merge`) and stops the loop.

**Token-first on turns that close WITHOUT a push** (AP-095,
central#236). If your turn closes with no push (prose answer,
escalation, a body-only `gh pr edit`), publish the token as the
FIRST line of your closing comment BEFORE writing the long
analysis, and extend that SAME comment afterwards (on a PR the
Auto-label reads only the LAST `claude[bot]` comment: a later
comment of yours would hide the token). A session that dies
mid-analysis has then already declared its terminal. A turn whose only change is `gh pr edit`
is a no-push turn ⇒ `@reviewer`. The vocabulary depends on the
context: on a PR, `@reviewer` / `[CREATOR-ESCALATED]` /
`[NEEDS-HUMAN]` / `[READY-TO-MERGE]`; on an ISSUE without a PR, only
`[CREATOR-BLOCKED]` / `[ALCANCE-COMPLETO]` (a PR token there is an
undeclared terminal ⇒ `stalled`). Table: `docs/agents/creator.md`
§ «Token-first en turnos que cierran SIN push».

**When you DO emit a closing tag, it is the HEADER, not a footnote**
(2026-07-16, measured: 11/36 agent PRs closed without the tag; the
positional/template channel is the one that works). In your FINAL
comment update, the tag opens the comment — first line, before the
summary and the branch footer. The post-session scan reads the final
comment once, so an early header never re-triggers anything
prematurely. One tag only, per the priority above.

**Closing tags must OPEN their own line.** The Auto-label step anchors
detection to line start (`/^\s*TAG/m`) — a tag mentioned mid-sentence
or in backticks does NOT count as a closing tag, and conversely: never
start a line with one of these tags unless you mean to emit it.
(2026-07-08, PR #1133: a backticked *mention* of `[NEEDS-HUMAN]` in the
Creator's prose was substring-matched, froze the PR under `human-needed`
with red CI, outside the watchdog's radar — same bug class already fixed
for `@claude` in ADR-064.)

**Initial PR open from an issue:** you don’t need to add any closing
tag. The closing tags only apply when responding inside a PR loop.
Note that under draft-first (§ «PR creation») the DRAFT you open in
your first milestone does NOT summon the Reviewer (draft guard in
`reviewer.yml`, AP-047): the review is summoned when you mark it
`ready` at close — your `gh pr ready` emits `ready_for_review`, a
Reviewer trigger since AP-094 (`open-review-failsafe` materializes it
by state only if that event produced no run). A PR opened NON-draft
triggers the Reviewer via the `opened` event (condition on
`claude[bot]` as author) — that is the residual path (post-step
opening from state), not your normal flow.

**If the Reviewer issues verdict `LGTM` (never pinged):**
do not respond. The loop ends silently: `epic-merge` merges on
`lgtm` + `ci-verde`, epic or loose (AP-095; human merge only where
the Domain section declares `automerge: false`). Do not consume a turn closing with `[READY-TO-MERGE]` — it
adds nothing and burns one slot of the cap=8. The closing tags are
only useful when the Reviewer pinged you (verdict `REVIEW` or `NITS`).
`NITS` pings you every round (ADR-193) and does NOT write `lgtm`
(`reviewer.yml` removes it on every non-LGTM verdict): apply the nits
and close with `@reviewer`; the merge waits for the next `LGTM`. The
verdict and `@claude` ping live at the START of the Reviewer’s
comment (ADR-063 — see `docs/agents/reviewer.md` § “Cabecera de
control de loop”) so they survive truncation if the review body
overflows token budget.

**Escalate with `[NEEDS-HUMAN]` if any of these apply:**

- The change touches public module contracts (exported signatures,
  persisted data formats).
- The change affects numerical semantics (precision, stability,
  PRNG/distribution edge cases).
- The change touches security-sensitive paths (the Domain section
  lists them), secrets, ciphers, or concurrency primitives.
- The Reviewer’s comment is ambiguous (admits more than one
  reasonable interpretation).

If none apply, treat the Reviewer’s comment as clear: apply, commit,
push — the push closes the turn (AP-079). No tag needed.

**Hard caps enforced by the workflow:**

- Maximum 8 `claude[bot]` comments on a PR before the workflow
  forces `human-needed` and stops you.
  Exception (AP-148): the single `related-tests` comment is edited in place and does not count toward the cap.
- If you observe label `pause-agents`, stop immediately.

See ADR-064 (which supersedes ADR-063) in `decisions.md` for the
full rationale.

## PR creation: draft en el PRIMER push de hito (OBLIGATORIO)

**El PR se abre en tu PRIMER push de hito, en modo DRAFT — NO al
final de la sesión** (AP-047; mecanizado por AP-057). Esta sección
sustituye al flujo anterior de «abre el PR cuando termines», que
enseñaba la apertura como última acción discrecional de la sesión:
la clase de fallo que más cadenas ha costado es el Creator que
termina en `success` con la rama pusheada y sin PR, porque el
presupuesto se agotó justo después de commitear. Un hito pusheado
sin PR es una **anomalía verificable por estado**, no una omisión de
prosa que haya que recordar.

**Lo normal es que NO tengas que ejecutar `gh pr create`.** El hook
vendored `draft-pr-on-push` (PostToolUse-Bash) abre el draft por ti
en cuanto tu primer `git push` cuaja sobre una rama
`claude/issue-<N>-*` sin PR: `--draft`, `Refs #<N>` derivado de la
rama, polaridad provisional `<!-- partial-pr -->`, sección «Alcance
restante» y huella `pre-reviewer:`. Te lo comunica en el resultado
del propio push. Si lo ves, **no abras otro PR**: edita ese.

Flujo de los tres momentos:

1. **Primer push de hito → el draft existe.** Si el hook lo abrió,
   sigue. Si NO lo abrió (fail-open: `gh` sin auth, rama que no
   parsea, PR ya cerrado para esa rama), ábrelo tú en ese mismo
   momento — no al final:

   ```bash
   gh pr create --draft \
     --base <rama-base> \
     --head "$(git branch --show-current)" \
     --title "<título descriptivo>" \
     --body "<`Refs #<issue>` + `<!-- partial-pr -->` + «Alcance restante» + línea `pre-reviewer:`>"
   ```

2. **Hitos siguientes → actualiza el body del draft** con
   `gh pr edit --body-file <fichero>`. El body del PR es tu
   ARTEFACTO DE FIDELIDAD: si mueres a mitad, el draft queda con el
   estado de tu último hito (parcial fiel por construcción) y el
   post-step lo materializa `ready` por estado.
3. **Cierre, barato e irreversible primero (AP-095).** Tras tu
   ÚLTIMO commit pusheado y ANTES de cualquier verificación larga:
   (a) body DEFINITIVO (polaridad real, `Closes`/`Refs` coherente,
   título) con `gh pr edit --body-file` **y** el mismo body en el
   ISSUE como bloque `pr-body-declarado` con la línea `ready: sí`,
   en un comentario NUEVO (si mueres, el post-step lo aplica y marca `ready` por estado);
   (b) pre-reviewer: RECOMENDADO si el harness lo permite, NO
   obligatorio (`pre-reviewer: no ejecutado — <motivo>` es huella
   válida; si aplicas hallazgos, push + `gh pr edit` + bloque
   nuevo); (b′) `node scripts/related-tests.mjs` (AP-148, enmienda
   AP-095 §2: acotado a 8 min, va antes de (c)); (c) `gh pr ready`.
   Si te queda algún commit sin empujar (un push rechazado, típicamente de `.github/workflows/**`), **no** ejecutes `gh pr ready`: el `ready: sí` del bloque basta, y el post-step empuja y marca ready en ese orden (AP-177; el hook `pr-ready-sin-push` lo bloquea). La verificación cara, si el issue
   la exige en sesión, va DESPUÉS, con su salida como comentario.
   La suite completa nunca: los criterios `verificador: CI|Auditor`
   de la DoD los verifica el gate o el Auditor, no tu sesión.

**Polaridad obligatoria en el body de TODO PR** (el hook
`pr-polarity` bloquea `gh pr create` sin ella): `<!-- full-pr -->` +
`Closes #<issue>` si completa TODO el alcance del issue;
`<!-- partial-pr -->` + `Refs #<issue>` + sección «Alcance restante»
si es híbrido/parcial. Sin declaración, epic-merge trata el PR como
parcial. **Nunca `Closes` en un draft de hito** (aún no sabes si
cierras el alcance) y nunca en un parcial (el autoclose cerraría el
issue al mergear, lección #1097). `gh pr ready`/`gh pr edit` NO
pasan por el hook: la polaridad definitiva del cierre es tuya.

Terminar la sesión con un enlace «Create PR» prellenado en vez de
tener el PR abierto INCUMPLE esta sección: rompe la cadena (clase de
fallo «PR huérfano», what-money-cant-buy #7/#6, 2026-07-11). Tampoco
dependas del auto-PR de `claude-code-action`, poco fiable cuando se
invoca por `@claude` en el body de un issue (hueco documentado en la
skill `sandbox-actions`): el PR debe estar abierto por ti o por el
hook —ambos `claude[bot]`—, porque eso es lo que hace que el
Reviewer auto-dispare.

Do NOT merge — only open. **Un draft NO despierta al Reviewer**
(guard de draft en `reviewer.yml`, AP-047): no quemas una sesión
Opus sobre un diff a medias. La review llega UNA sola vez, en la
transición a `ready`.

> Detalle completo del flujo (qué va en el body de cada hito, qué
> pasa si mueres antes o después de abrir el draft, cómo se
> materializa la review): `docs/agents/creator.md` § «Cuándo abrir
> el PR».

