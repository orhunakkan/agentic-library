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
# here. A copy is kept only once `restic check --read-data-subset=5%` passes on it, and only if it holds at least half
# as many snapshots as the last good copy and a newest snapshot no older than that copy's: someone with the server's
# restic password could empty the repository and leave a valid one. The KEEP newest copies are kept, and the first
# copy of each of the last MONTHS months (2 by default), so an emptied repository pulled day after day can't rotate
# them all out. Each copy holds up to six months of snapshots, so the default keeps data for up to eight months, which
# the privacy page says: raise MONTHS only with it.
set -eu

: "${SERVER:?set SERVER in pull.env: the ssh destination of the server, such as folio-pull@server}"
: "${RESTIC_PASSWORD_FILE:?set RESTIC_PASSWORD_FILE in pull.env: a file holding the repository password}"
copies=${COPIES_DIR:-$HOME/folio-backup-copies}
keep=${KEEP:-14}
months=${MONTHS:-2}
for count in "$keep" "$months"; do
  case $count in
    [1-9] | [1-9][0-9] | [1-9][0-9][0-9]) ;;
    *) echo "pull.sh: KEEP and MONTHS must be whole numbers from 1 to 999, got $count" >&2; exit 1 ;;
  esac
done
case ${SSH_KEY:-} in
  *[[:space:]]*) echo 'pull.sh: SSH_KEY must be a path without spaces' >&2; exit 1 ;;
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

# Sets it aside as <stamp>.failed, keeping the older copies as they are, and stops.
refuse() {
  rm -rf "$copies"/*.failed
  mv "$new" "$copies/$stamp.failed"
  echo "pull.sh: $1; the copy is kept as $copies/$stamp.failed, and the older copies are untouched" >&2
  exit 1
}

# "<how many snapshots> <time of the newest>" in a copy, from restic's JSON, without needing jq.
snapshots() {
  json=$(RESTIC_PASSWORD_FILE=$RESTIC_PASSWORD_FILE restic --repo "$1" --no-cache --no-lock snapshots --json --tag folio)
  printf '%s %s\n' "$(printf '%s' "$json" | grep -o '"short_id":"[^"]*"' | wc -l)" \
    "$(printf '%s' "$json" | grep -o '"time":"[^"]*"' | sort | tail -n 1)"
}

echo 'pull.sh: checking the copy, with 5% of its data read back'
RESTIC_PASSWORD_FILE=$RESTIC_PASSWORD_FILE restic --repo "$new" --no-cache check --read-data-subset=5% ||
  refuse 'the check failed'
if [ -n "$newest" ] && [ "${ACCEPT_SHRUNK:-}" != yes ]; then
  read -r old_count old_time <<END
$(snapshots "$newest")
END
  read -r new_count new_time <<END
$(snapshots "$new")
END
  [ "$new_count" -ge $((old_count / 2)) ] ||
    refuse "it holds $new_count snapshots, fewer than half the $old_count in the last copy (ACCEPT_SHRUNK=yes takes it)"
  [ "$(printf '%s\n%s\n' "$old_time" "$new_time" | sort | tail -n 1)" = "$new_time" ] ||
    refuse "its newest snapshot is older than the last copy's (ACCEPT_SHRUNK=yes takes it)"
fi
mv "$new" "$copies/$stamp"

# The copies to keep: the KEEP newest, and the first of each month for the last MONTHS months.
all=$(find "$copies" -mindepth 1 -maxdepth 1 -type d -name '*Z' | sort)
kept=$(
  printf '%s\n' "$all" | tail -n "$keep"
  printf '%s\n' "$all" | awk -F/ '{ month = substr($NF, 1, 7) } !(month in seen) { seen[month] = 1; print }' |
    tail -n "$months"
)
printf '%s\n' "$all" | while read -r copy; do
  printf '%s\n' "$kept" | grep -qxF "$copy" || rm -rf "$copy"
done
echo "pull.sh: done; $copies/$stamp is the newest copy"
