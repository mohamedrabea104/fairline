#!/usr/bin/env bash
# Build FairLine and publish dist/ to the gh-pages branch (GitHub Pages).
# Usage: bash scripts/deploy-pages.sh
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build

WORKTREE="$(mktemp -d)"
cleanup() { git worktree remove --force "$WORKTREE" 2>/dev/null || rm -rf "$WORKTREE"; }
trap cleanup EXIT

if git ls-remote --exit-code --heads origin gh-pages >/dev/null 2>&1; then
  git fetch origin gh-pages
  git worktree add "$WORKTREE" gh-pages
else
  git worktree add --detach "$WORKTREE"
  git -C "$WORKTREE" checkout --orphan gh-pages
  git -C "$WORKTREE" rm -rf . >/dev/null 2>&1 || true
fi

# Replace site contents with the fresh build (keep .git).
find "$WORKTREE" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -r dist/. "$WORKTREE"/
touch "$WORKTREE/.nojekyll"

git -C "$WORKTREE" add -A
if git -C "$WORKTREE" diff --cached --quiet; then
  echo "No changes to deploy."
else
  git -C "$WORKTREE" commit -q -m "Deploy FairLine demo $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  git -C "$WORKTREE" push origin gh-pages
  echo "Deployed: https://mohamedrabea104.github.io/fairline/"
fi
