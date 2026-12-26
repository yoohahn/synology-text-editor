#!/bin/sh
# Publishes the built package as a GitHub release with the GitHub CLI (gh).
# Normally run through `make github-release`.
#
# Usage: sh tools/github-release.sh check   TAG
#        sh tools/github-release.sh publish TAG SPK_FILE [gh release create flags]
set -eu

fail() {
  echo "github-release: $*" >&2
  exit 1
}

# The release must match a commit that is already on GitHub.
check_repo() {
  [ -z "$(git status --porcelain)" ] ||
    fail "there are uncommitted changes; commit and push them first (see git status)"
  git fetch --quiet
  upstream=$(git rev-parse '@{upstream}' 2>/dev/null) || fail "this branch has no upstream; push it first"
  [ "$(git rev-parse HEAD)" = "$upstream" ] || fail "HEAD differs from its upstream; push or pull first"
}

[ $# -ge 2 ] || fail "usage: github-release.sh check|publish TAG [SPK_FILE] [flags]"
mode=$1
tag=$2
shift 2

case "$mode" in
  check)
    command -v gh >/dev/null 2>&1 || fail "gh is not installed (https://cli.github.com)"
    repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner) ||
      fail "gh cannot access this repository; try: gh auth login"
    check_repo
    if gh release view "$tag" >/dev/null 2>&1 || [ -n "$(git ls-remote --tags origin "refs/tags/$tag")" ]; then
      fail "$tag already exists on GitHub; raise PKG_VERSION or PKG_BUILD in the Makefile"
    fi
    echo "Ready to release $tag to $repo"
    ;;
  publish)
    [ $# -ge 1 ] || fail "publish needs the .spk file"
    spk=$1
    shift
    (cd "$(dirname "$spk")" && shasum -a 256 -c "$(basename "$spk").sha256" 2>/dev/null ||
      sha256sum -c "$(basename "$spk").sha256") || fail "checksum mismatch for $spk"
    # The build regenerates icons and screenshots, so check again.
    check_repo
    notes="Download \`$(basename "$spk")\` and install it in DSM 7 with **Package Center > Manual Install**. The package is unsigned, so DSM shows a third-party warning.

SHA-256: \`$(cut -d' ' -f1 "$spk.sha256")\`"
    gh release create "$tag" "$spk" "$spk.sha256" \
      --target "$(git rev-parse HEAD)" --title "TextEditor ${tag#v}" --notes "$notes" "$@"
    ;;
  *) fail "unknown mode: $mode" ;;
esac
