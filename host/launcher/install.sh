#!/usr/bin/env bash
# Installs the MEDIAHUB launcher for the current user (no sudo):
# registers mediahub:// links so the dashboard's "Outils" tiles open apps on this PC.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
bin="$HOME/.local/bin/mediahub-open"
apps="$HOME/.local/share/applications"

install -Dm755 "$here/mediahub-open" "$bin"
mkdir -p "$apps"
sed "s|@BIN@|$bin|" "$here/mediahub-launcher.desktop" > "$apps/mediahub-launcher.desktop"
update-desktop-database "$apps" 2>/dev/null || true
xdg-mime default mediahub-launcher.desktop x-scheme-handler/mediahub

echo "✓ mediahub:// links now open with $bin"
echo "  Handler: $(xdg-mime query default x-scheme-handler/mediahub)"
echo "  Settings (optional): ~/.config/mediahub/launcher.env — CONDA_ENV, JUPYTER_ROOT, JUPYTER_PORT"
echo "  First click in the browser: allow MEDIAHUB Launcher and tick \"always\"."
