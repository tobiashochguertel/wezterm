#!/usr/bin/env bash
# gnome-shell-test-tool --wrap helper: runs inside the tool's isolated
# XDG environment right before gnome-shell starts. Nothing to install —
# wezterm is spawned by the automation script itself once the nested
# compositor (and its WAYLAND_DISPLAY) is up.
set -euo pipefail
exec "$@"
