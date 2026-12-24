#!/usr/bin/env bash
# Embeds AppImage update metadata (X-AppImage-* desktop keys + gh-releases-zsync ELF update info)
# and generates a matching .AppImage.zsync file for AppManager / AppImageUpdate.
set -euo pipefail

APPIMAGE="${1:-}"
VERSION="${2:-}"
ARCH="${3:-x86_64}"
REPO="${GITHUB_REPOSITORY:-SaeedMoy/CineMoy}"
OWNER="${REPO%%/*}"
NAME="${REPO##*/}"

if [ -z "$APPIMAGE" ] || [ ! -f "$APPIMAGE" ]; then
  echo "Usage: $0 <path-to-AppImage> <version> [arch]" >&2
  exit 1
fi
if [ -z "$VERSION" ]; then
  VERSION="$(node -p "require('./package.json').version")"
fi

APPIMAGE_ABS="$(realpath "$APPIMAGE")"
OUT_DIR="$(dirname "$APPIMAGE_ABS")"
APPIMAGE_NAME="$(basename "$APPIMAGE_ABS")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

chmod +x "$APPIMAGE_ABS"

# Important: do NOT set APPIMAGE_EXTRACT_AND_RUN=1 here — --appimage-extract works without FUSE,
# whereas APPIMAGE_EXTRACT_AND_RUN=1 would launch Electron headless instead of extracting.
(cd "$WORK" && env -u APPIMAGE_EXTRACT_AND_RUN "$APPIMAGE_ABS" --appimage-extract >/dev/null)

APPDIR="$WORK/CineMoy.AppDir"
mv "$WORK/squashfs-root" "$APPDIR"
# Normalize directory/file modes (electron-builder extracts directories with 0700/0775, which
# appimagetool's validator rejects on every directory).
find "$APPDIR" -type d -exec chmod 0755 {} +
chmod -R a+rX,go-w "$APPDIR"
chmod 0755 "$APPDIR/AppRun"

DESKTOP_FILE="$(find "$APPDIR" -maxdepth 1 -name '*.desktop' -print -quit)"
if [ -z "$DESKTOP_FILE" ]; then
  echo "No .desktop file found inside $APPIMAGE_NAME" >&2
  exit 1
fi

# Upsert AppImage metadata keys inside the desktop entry (version comes from build time).
upsert_key() {
  local key="$1" val="$2" file="$3"
  if grep -q "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$file"
  else
    printf '%s=%s\n' "$key" "$val" >> "$file"
  fi
}

upsert_key "X-AppImage-Homepage" "https://github.com/${REPO}" "$DESKTOP_FILE"
upsert_key "X-AppImage-Name" "CineMoy" "$DESKTOP_FILE"
upsert_key "X-AppImage-Version" "$VERSION" "$DESKTOP_FILE"
upsert_key "X-AppImage-Arch" "$ARCH" "$DESKTOP_FILE"
upsert_key "X-AppImage-UpdateURL" "https://github.com/${REPO}" "$DESKTOP_FILE"

echo "Updated desktop entry ($DESKTOP_FILE):"
grep "^X-AppImage-" "$DESKTOP_FILE"

APPIMAGETOOL="${APPIMAGETOOL:-$WORK/appimagetool.AppImage}"
if [ ! -x "$APPIMAGETOOL" ]; then
  curl -fsSL "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-${ARCH}.AppImage" -o "$APPIMAGETOOL"
  chmod +x "$APPIMAGETOOL"
fi

UPDATE_INFO="gh-releases-zsync|${OWNER}|${NAME}|latest|CineMoy-*-linux-${ARCH}.AppImage.zsync"
echo "Repacking $APPIMAGE_NAME with update info: $UPDATE_INFO"

(
  cd "$OUT_DIR"
  ARCH="$ARCH" APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGETOOL" --no-appstream -u "$UPDATE_INFO" "$APPDIR" "$APPIMAGE_NAME"
)

if [ ! -f "${APPIMAGE_ABS}.zsync" ]; then
  echo "Expected zsync file was not created: ${APPIMAGE_ABS}.zsync" >&2
  exit 1
fi

echo "Generated ${APPIMAGE_NAME}.zsync ($(stat -c%s "${APPIMAGE_ABS}.zsync") bytes)"
