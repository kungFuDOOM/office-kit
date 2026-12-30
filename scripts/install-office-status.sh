#!/bin/sh
# Installs office-status for the current user as ~/.local/bin/office-status.
#   scripts/install-office-status.sh            install or update
#   scripts/install-office-status.sh uninstall  remove it again
#   scripts/install-office-status.sh --name office-kit-status [install|uninstall]
#                                               the same under another name, next to an office that is there already
#
# The command is a copy of office-status.mjs. office.config.json stays a link to this checkout, so names and
# repos are up to date after a git pull. Settings go into ~/.office-status.env, which this script never reads
# or writes.
#
# --name (or OFFICE_STATUS_NAME) picks the command name and the folder in ~/.local/share. Any other name than
# office-status gets a small launcher, which keeps that office apart: settings in ~/.<name>.env and check-ins
# in ~/.<name>-seen, unless OFFICE_ENV_FILE or OFFICE_SEEN_DIR say otherwise.
set -eu

usage() {
  echo "Usage: $0 [--name NAME] [install|uninstall]" >&2
  exit 2
}

name="${OFFICE_STATUS_NAME:-office-status}"
action=install
while [ $# -gt 0 ]; do
  case "$1" in
    --name) [ $# -ge 2 ] || usage; name="$2"; shift ;;
    --name=*) name="${1#--name=}" ;;
    install | uninstall) action="$1" ;;
    *) usage ;;
  esac
  shift
done
# The name ends up in paths and in the launcher.
case "$name" in
  "" | [.-]* | *[!A-Za-z0-9._-]*)
    echo "The name takes letters, digits, '.', '_' and '-', and starts with a letter, digit or '_'." >&2
    exit 2
    ;;
esac

bin="$HOME/.local/bin/$name"
share="$HOME/.local/share/$name"
repo="$(cd "$(dirname "$0")/.." && pwd)"

case "$action" in
  install)
    mkdir -p "$(dirname "$bin")" "$share"
    cp "$repo/scripts/office-status.mjs" "$share/office-status.mjs.new"
    chmod 755 "$share/office-status.mjs.new"
    mv -f "$share/office-status.mjs.new" "$share/office-status.mjs"
    ln -sfn "$repo/office.config.json" "$share/office.config.json"
    if [ "$name" = office-status ]; then
      ln -sfn "$share/office-status.mjs" "$bin"
      echo "Installed $bin. Put OFFICE_URL and OFFICE_BOT_TOKEN into ~/.office-status.env (chmod 600)."
    else
      # Removed first: writing through an old link would overwrite what it points to.
      rm -f "$bin"
      cat >"$bin" <<LAUNCHER
#!/bin/sh
# Made by install-office-status.sh for a second office.
export OFFICE_ENV_FILE="\${OFFICE_ENV_FILE:-\$HOME/.$name.env}"
export OFFICE_SEEN_DIR="\${OFFICE_SEEN_DIR:-\$HOME/.$name-seen}"
exec "\$HOME/.local/share/$name/office-status.mjs" "\$@"
LAUNCHER
      chmod 755 "$bin"
      echo "Installed $bin. Put OFFICE_URL and OFFICE_BOT_TOKEN into ~/.$name.env (chmod 600)."
    fi
    ;;
  uninstall)
    rm -f "$bin" "$share/office-status.mjs" "$share/office.config.json"
    echo "Removed $bin."
    ;;
esac
