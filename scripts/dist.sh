#!/usr/bin/env bash
# Build distributable binaries. Output: dist/
# Usage: ./scripts/dist.sh [arm64|x64]   (default: arm64)
set -euo pipefail
cd "$(dirname "$0")/.."
ARCH="${1:-arm64}"
VERSION="$(node -p "require('./package.json').version")"
if [ -n "${ELECTRON_MIRROR:-}" ]; then export ELECTRON_MIRROR; fi

./node_modules/.bin/electron-packager . "Mini Obsidian" \
  --platform=darwin --arch="$ARCH" --out=dist --overwrite --asar \
  --icon=build/icon --app-bundle-id=com.mini-obsidian.app --app-version="$VERSION" \
  --ignore="^/(dist|build|shots|\.git|vault|zh-extract\.json|PIXEL-ALIGNMENT\.md|.*\.log)"

if [ "$(uname)" = "Darwin" ]; then
  STAGE="$(mktemp -d)"
  cp -R "dist/Mini Obsidian-darwin-$ARCH/Mini Obsidian.app" "$STAGE/"
  ln -s /Applications "$STAGE/Applications"
  hdiutil create -volname "Mini Obsidian" -srcfolder "$STAGE" -ov -format UDZO \
    "dist/Mini-Obsidian-$VERSION-$ARCH.dmg"
  rm -rf "$STAGE"
  echo "==> dist/Mini-Obsidian-$VERSION-$ARCH.dmg"
fi