#!/usr/bin/env bash
# Publishes the pushed commit as a release (docs/deploy.md#构建发布): the server image for amd64 and
# arm64 on GHCR and Docker Hub, tagged with the version and `latest`, and the installers on GitHub Releases under
# the tag v<version>, with the release notes from the first sections of CHANGELOG.md and
# CHANGELOG.en.md, which are to be this version's (docs/design/updates.md#更新日志); check.sh, which
# build.sh runs, sees that the two have the same versions. Needs `docker login ghcr.io`, `docker login`
# (Docker Hub) and `gh` signed in, besides what build.sh needs.
set -euo pipefail

REPO=JunieXD/NextTodo
GHCR=ghcr.io/juniexd/nexttodo
# The same image, for NAS Docker apps, which search Docker Hub, and Docker Hub's mirrors in China.
HUB=docker.io/juniexd/nexttodo

cd "$(dirname "$0")/.."
git fetch --quiet origin
# What is built and released, should another session commit here meanwhile.
commit=$(git rev-parse HEAD)
if [[ $commit != $(git rev-parse origin/main) ]]; then
  echo "当前提交和 origin/main 不同，先推送再发布" >&2
  exit 1
fi
version=0.1.$(git rev-list --count "$commit")
notes=$(awk '/^## /{n++} n==1' CHANGELOG.md)
english=$(awk '/^## /{n++} n==1' CHANGELOG.en.md)
if [[ ${notes%%$'\n'*} != "## $version · "* ]]; then
  echo "CHANGELOG.md 最上面一节不是 $version，先写好这一版的说明" >&2
  exit 1
fi
deploy/build.sh

docker buildx build --platform linux/amd64,linux/arm64 --provenance=false -t "$GHCR:$version" -t "$GHCR:latest" -t "$HUB:$version" -t "$HUB:latest" --push target/deploy
gh release create "v$version" target/release-assets/* --repo "$REPO" --target "$commit" --title "NextTodo $version" --notes-file - <<<"${notes#*$'\n'}"$'\n\n---\n'"${english#*$'\n'}"
echo "已发布 NextTodo $version"
# The tag GitHub made, here too: .githooks/pre-commit counts from it.
git fetch origin tag "v$version"
