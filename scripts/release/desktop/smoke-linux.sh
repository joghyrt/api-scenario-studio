#!/usr/bin/env bash
set -euo pipefail

# Give the native GTK portal an isolated session and configuration.
config="$(mktemp -d)"
# The document portal may mount a FUSE directory inside the session runtime.
cleanup() {
  local documents="$XDG_RUNTIME_DIR/doc"
  for ((attempt = 0; attempt < 20; attempt++)); do
    if mountpoint -q "$documents"; then
      fusermount3 -u "$documents" 2>/dev/null || true
    fi
    if rm -rf --one-file-system -- "$config" 2>/dev/null; then
      return
    fi
    # The portal can still be releasing its mount after the session bus exits.
    sleep 0.1
  done
  rm -rf --one-file-system -- "$config"
}
trap cleanup EXIT
export XDG_CONFIG_HOME="$config"
export XDG_RUNTIME_DIR="$config/runtime"
export LANG=C.UTF-8
mkdir -m 700 "$XDG_RUNTIME_DIR"
mkdir "$config/xdg-desktop-portal"
printf '[preferred]\ndefault=gtk\n' > "$config/xdg-desktop-portal/portals.conf"
dbus-run-session -- xvfb-run -a bash -c '
  set -e
  dbus-update-activation-environment DISPLAY XAUTHORITY
  exec node scripts/release/desktop/smoke.mjs "$@"
' smoke-linux "$@"
