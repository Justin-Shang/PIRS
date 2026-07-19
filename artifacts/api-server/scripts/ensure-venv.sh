#!/usr/bin/env bash
# Ensure the Python venv for AKShare/BaoStock providers exists.
# Runs fast (~0.1s) if venv already exists; full install takes ~30s on first run.
VENV_DIR="/home/runner/.pirs-venv"
MARKER="$VENV_DIR/.installed-ok"

if [ ! -f "$MARKER" ]; then
  echo "[ensure-venv] Creating Python venv at $VENV_DIR..."
  python3 -m venv "$VENV_DIR"
  "$VENV_DIR/bin/pip" install akshare baostock --quiet
  touch "$MARKER"
  echo "[ensure-venv] Done."
else
  echo "[ensure-venv] venv OK (marker found)."
fi
