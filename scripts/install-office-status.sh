#!/bin/sh
# Installs office-status for the current user as ~/.local/bin/office-status.
#   scripts/install-office-status.sh            install or update
#   scripts/install-office-status.sh uninstall  remove it again
#
# The command is a copy of office-status.mjs. office.config.json stays a link to this checkout, so names and
# repos are up to date after a git pull. Settings go into ~/.office-status.env, which this script never reads
# or writes.
set -eu

bin="$HOME/.local/bin/office-status"
share="$HOME/.local/share/office-status"
repo="$(cd "$(dirname "$0")/.." && pwd)"

case "${1:-install}" in
  install)
    mkdir -p "$(dirname "$bin")" "$share"
    cp "$repo/scripts/office-status.mjs" "$share/office-status.mjs.new"
    chmod 755 "$share/office-status.mjs.new"
    mv -f "$share/office-status.mjs.new" "$share/office-status.mjs"
    ln -sfn "$repo/office.config.json" "$share/office.config.json"
    ln -sfn "$share/office-status.mjs" "$bin"
    echo "Installed $bin. Put OFFICE_URL and OFFICE_BOT_TOKEN into ~/.office-status.env (chmod 600)."
    ;;
  uninstall)
    rm -f "$bin" "$share/office-status.mjs" "$share/office.config.json"
    echo "Removed $bin."
    ;;
  *)
    echo "Usage: $0 [install|uninstall]" >&2
    exit 2
    ;;
esac
