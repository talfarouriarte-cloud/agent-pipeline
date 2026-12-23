#!/usr/bin/env bash
# Hook PreToolUse (Bash) — no se marca el PR `ready` con commits sin empujar.
#
# Motivo (AP-177, central#541; PRs #538 y #540, 2026-12-23): en el central la
# credencial de la sesión no puede empujar `.github/workflows/**`; ese commit
# queda en local y lo empuja el post-step «Push residual con token de workflows»
# al acabar la sesión. Un `gh pr ready` hecho antes convoca al Reviewer sobre un
# head al que le falta ese commit: su `lgtm` no vale para el head final (AP-139)
# y la cadena se para hasta que alguien re-convoca a mano.
#
# Solo bloquea `gh pr ready` (sin `--undo`) con ≥ 1 commit de la rama actual que
# no está en `origin/<rama>`, tras un `git fetch` de esa rama (tope 20 s).
# Fail-open: sin rama, sin remoto, `fetch` fallido o cualquier error ⇒ pasa.

set -u
input=$(cat 2>/dev/null) || exit 0
if command -v python3 >/dev/null 2>&1; then
  cmd=$(printf '%s' "$input" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null) || exit 0
elif command -v jq >/dev/null 2>&1; then
  cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty' 2>/dev/null) || exit 0
else
  exit 0
fi
[ -n "$cmd" ] || exit 0

# Detección anclada a inicio de segmento del shell, como `pr-polarity` (AP-057):
# un comando que solo CITE el literal no cuenta.
seg_match() {
  printf '%s\n' "$cmd" | sed 's/\$(/\n/g; s/`/\n/g' | tr ';|&\n' '\n\n\n\n' \
    | grep -E "^[[:space:]]*[({]?[[:space:]]*([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)*([^[:space:]]*/)?$1([[:space:]]|$)"
}
segs=$(seg_match 'gh[[:space:]]+pr[[:space:]]+ready') || exit 0
printf '%s\n' "$segs" | grep -Eq '(^|[[:space:]])--undo([[:space:]=]|$)' && exit 0

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
branch=$(git branch --show-current 2>/dev/null) || exit 0
[ -n "$branch" ] || exit 0
git remote get-url origin >/dev/null 2>&1 || exit 0
if command -v timeout >/dev/null 2>&1; then
  timeout 20 git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch" >/dev/null 2>&1 || exit 0
else
  git fetch -q origin "+refs/heads/$branch:refs/remotes/origin/$branch" >/dev/null 2>&1 || exit 0
fi
n=$(git rev-list --count "origin/$branch..HEAD" 2>/dev/null) || exit 0
case "$n" in ''|*[!0-9]*) exit 0;; esac
[ "$n" -ge 1 ] || exit 0

echo "BLOQUEADO: Tienes $n commit(s) sin empujar (normalmente \`.github/workflows/**\`, que tu credencial no puede empujar). No marques el PR ready ahora: deja el bloque \`pr-body-declarado\` con \`ready: sí\` y cierra el turno como siempre. El post-step empuja esos commits al acabar la sesión; si este turno nació del issue, después marca el PR ready, en ese orden." >&2
exit 2
