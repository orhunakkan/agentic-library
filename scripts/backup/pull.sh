#!/bin/sh
# Copies Folio's restic repository from the server to this machine, then checks the copy. Run on a second machine the
# operator owns, by folio-backup-pull.timer (a user timer, installed as the README's "Backups" section says), or by
# hand: sh pull.sh. Its settings are in ~/.config/folio-backup/pull.env (see pull.env.example beside this file).
#
# The pull goes this way round on purpose: the server holds no credential for this machine, so a server that is broken
# into can't delete or encrypt the copies here. Its key on the server may only run `rrsync -ro` on the repository.
#
# Each pull is a new dated copy in COPIES_DIR, hard-linked to the newest good one with rsync's --link-dest, so a file
# that hasn't changed takes no more space, and a wiped or encrypted repository on the server never replaces a good copy
# here. A copy is kept only once `restic check --read-data-subset=5%` passes on it; the KEEP newest are kept.
set -eu

: "${SERVER:?set SERVER in pull.env: the ssh destination of the server, such as folio-pull@server}"
: "${RESTIC_PASSWORD_FILE:?set RESTIC_PASSWORD_FILE in pull.env: a file holding the repository password}"
copies=${COPIES_DIR:-$HOME/folio-backup-copies}
keep=${KEEP:-14}
case $keep in
  '' | *[!0-9]* | 0) echo "pull.sh: KEEP must be a whole number above 0, got $keep" >&2; exit 1 ;;
esac
for tool in rsync ssh restic; do
  command -v "$tool" >/dev/null 2>&1 || { echo "pull.sh: $tool is missing" >&2; exit 1; }
done

mkdir -p "$copies"
chmod 0700 "$copies"
# What a pull that stopped half-way left behind.
rm -rf "$copies"/*.partial

# Copies are named by their UTC time, so they sort by name.
newest=$(find "$copies" -mindepth 1 -maxdepth 1 -type d -name '*Z' | sort | tail -n 1)
stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
new=$copies/$stamp.partial

set -- -a --delete
if [ -n "$newest" ]; then set -- "$@" --link-dest="$newest"; fi
ssh_command='ssh -o BatchMode=yes'
if [ -n "${SSH_KEY:-}" ]; then ssh_command="$ssh_command -o IdentitiesOnly=yes -i $SSH_KEY"; fi
echo "pull.sh: copying the repository from $SERVER${newest:+, linked to $(basename "$newest")}"
rsync "$@" -e "$ssh_command" "$SERVER:/" "$new/"

echo 'pull.sh: checking the copy, with 5% of its data read back'
if ! RESTIC_PASSWORD_FILE=$RESTIC_PASSWORD_FILE restic --repo "$new" --no-cache check --read-data-subset=5%; then
  rm -rf "$copies"/*.failed
  mv "$new" "$copies/$stamp.failed"
  echo "pull.sh: the check failed; the copy is kept as $copies/$stamp.failed, and the older copies are untouched" >&2
  exit 1
fi
mv "$new" "$copies/$stamp"

count=$(find "$copies" -mindepth 1 -maxdepth 1 -type d -name '*Z' | wc -l)
if [ "$count" -gt "$keep" ]; then
  find "$copies" -mindepth 1 -maxdepth 1 -type d -name '*Z' | sort | head -n "$((count - keep))" | while read -r old; do
    rm -rf "$old"
  done
fi
echo "pull.sh: done; $copies/$stamp is the newest copy"
