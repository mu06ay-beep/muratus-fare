#!/usr/bin/env bash
# Muratus Fare release, run in Git Bash on the build PC:
#   ./release.sh            build the signed Windows installer, then publish it as a GitHub release
#   ./release.sh --no-build publish what the last build left in target/release/bundle/nsis
# Bump "version" in src-tauri/tauri.conf.json (and Cargo.toml / Cargo.lock) first.
# The signing key stays at ~/.tauri/muratus-fare.key and is never committed or uploaded.
# Installed copies read latest.json from the newest release and offer the update.
set -euo pipefail
cd "$(dirname "$0")"
REPO=mu06ay-beep/muratus-fare
GH="${GH:-/c/Program Files/GitHub CLI/gh.exe}"
VERSION="$(node -p "require('./src-tauri/tauri.conf.json').version")"
TAG="v$VERSION"
NSIS=src-tauri/target/release/bundle/nsis
SETUP="$NSIS/Muratus Fare_${VERSION}_x64-setup.exe"
ASSET="Muratus-Fare-${VERSION}-x64-setup.exe"

if [ "${1:-}" != "--no-build" ]; then
  export PATH="$HOME/.cargo/bin:$PATH" TAURI_BUNDLES=nsis
  export TAURI_SIGNING_PRIVATE_KEY="$HOME/.tauri/muratus-fare.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
  ./build.sh
fi
[ -f "$SETUP" ] && [ -f "$SETUP.sig" ] || { echo "No signed installer for $VERSION in $NSIS" >&2; exit 1; }

OUT="$(mktemp -d)"
cp "$SETUP" "$OUT/$ASSET"
URL="https://github.com/$REPO/releases/download/$TAG/$ASSET"
SIG="$(cat "$SETUP.sig")" URL="$URL" VERSION="$VERSION" NOTES="${NOTES:-Muratus Fare $VERSION}" node -e '
  const e = process.env, p = { signature: e.SIG, url: e.URL };
  process.stdout.write(JSON.stringify({ version: e.VERSION, notes: e.NOTES, pub_date: new Date().toISOString(),
    platforms: { "windows-x86_64": p, "windows-x86_64-nsis": p } }, null, 2));
' > "$OUT/latest.json"

"$GH" release create "$TAG" "$OUT/$ASSET" "$OUT/latest.json" --repo "$REPO" --title "Muratus Fare $VERSION" --notes "${NOTES:-Muratus Fare $VERSION}" --latest
echo "Published $TAG: https://github.com/$REPO/releases/tag/$TAG"
