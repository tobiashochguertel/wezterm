#!/usr/bin/env bash
# Test a wezterm-gui binary's CSD input path in an isolated nested
# GNOME Shell (gnome-shell-test-tool --headless).
#
#   run.sh [/path/to/wezterm-gui] [--devkit]
#
# Defaults to this checkout's target/release/wezterm-gui.
# Headless virtual monitor by default; --devkit shows the nested shell
# in a window on this session.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
BIN=${1:-$HERE/../../target/release/wezterm-gui}
MODE=${2:---headless}

export WEZTERM_GUI_BIN=$BIN

exec dbus-run-session -- gnome-shell-test-tool \
    "$MODE" --disable-animations \
    --extra-filter org.wezfurlong.wezterm \
    --wrap "$HERE/wrap.sh" \
    "$HERE/test.js"
