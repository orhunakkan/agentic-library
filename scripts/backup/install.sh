#!/bin/sh
# Installs or updates Folio's backup on the server, from a reviewed copy of scripts/backup/. Run as root:
#
#   scp -r scripts/backup ubuntu:/tmp/folio-backup-src
#   ssh -t ubuntu 'sudo sh /tmp/folio-backup-src/install.sh /tmp/folio-backup-src && rm -r /tmp/folio-backup-src'
#
# It is safe to run again: each step leaves what's already right alone. It creates the folio-backup system user and
# its Postgres role, copies the scripts to /opt/folio-backup (root-owned, so the service can't change what runs),
# writes a commented /etc/folio/backup.env when there is none, makes the restic password when there is none, and
# installs the systemd units. Once backup.env is filled in, a second run gives folio-backup read access to DIRS,
# creates the restic repository and starts the timers.
#
# It also creates folio-pull, the login the pull machine copies the repository with (see pull.sh). Pass the pull
# machine's public key as the second argument, and install.sh adds it to folio-pull's authorized_keys, restricted to
# `rrsync -ro` on the repository:
#
#   sudo sh install.sh /tmp/folio-backup-src /tmp/pull-machine.pub
set -eu

src=${1:?usage: install.sh <directory holding scripts/backup> [public key of the pull machine]}
pull_key=${2:-}
for file in backup.ts restore-check.ts steps.ts backup.env.example folio-backup.service folio-backup.timer \
  folio-backup-restore-check.service folio-backup-restore-check.timer; do
  [ -f "$src/$file" ] || { echo "install.sh: $src/$file is missing" >&2; exit 1; }
done
[ "$(id -u)" -eq 0 ] || { echo 'install.sh: run it as root (sudo)' >&2; exit 1; }
for tool in node restic pg_dump psql setfacl openssl rrsync python3; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "install.sh: $tool is missing (restic: apt install restic; setfacl: apt install acl; rrsync: apt install rsync python3)" >&2
    exit 1
  }
done

env_file=/etc/folio/backup.env
state=/var/lib/folio-backup

if ! id folio-backup >/dev/null 2>&1; then
  useradd --system --no-create-home --home-dir "$state" --shell /usr/sbin/nologin folio-backup
fi

install -d -o root -g root -m 0755 /opt/folio-backup
install -o root -g root -m 0644 "$src/backup.ts" "$src/restore-check.ts" "$src/steps.ts" /opt/folio-backup/
# Node reads the files as ES modules, whatever it would guess.
printf '{ "type": "module" }\n' > /opt/folio-backup/package.json
chmod 0644 /opt/folio-backup/package.json

install -d -o root -g folio-backup -m 0750 /etc/folio
if [ ! -e "$env_file" ]; then
  install -o root -g folio-backup -m 0640 "$src/backup.env.example" "$env_file"
  echo "install.sh: wrote $env_file; fill in DATABASES and DIRS, then run install.sh again"
fi

# The value of one setting in backup.env, without the quotes a shell would allow around it.
setting() {
  sed -n "s/^$1=//p" "$env_file" | tail -n 1 | sed "s/^[\"']//; s/[\"']\$//"
}

password_file=$(setting RESTIC_PASSWORD_FILE)
if [ -n "$password_file" ] && [ ! -s "$password_file" ]; then
  install -d -o root -g folio-backup -m 0750 "$(dirname "$password_file")"
  (umask 077 && openssl rand -base64 33 > "$password_file")
  echo "install.sh: made the restic password in $password_file. Copy it to your password manager now:"
  echo '  without it, nobody can read the backups.'
fi
if [ -n "$password_file" ] && [ -e "$password_file" ]; then
  chown root:folio-backup "$password_file"
  chmod 0640 "$password_file"
fi

# The role peer authentication maps the folio-backup user to. pg_read_all_data reads every table, and CREATEDB lets
# the restore check make its scratch databases, which the role then owns and drops.
runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
set client_min_messages = warning;
do $$
begin
  if not exists (select from pg_roles where rolname = 'folio-backup') then
    create role "folio-backup" login;
  end if;
end
$$;
grant pg_read_all_data to "folio-backup";
alter role "folio-backup" createdb;
SQL

install -d -o folio-backup -g folio-backup -m 0750 "$state"

# The pull machine's login. It has a shell, because sshd runs a key's command through it, but no password ('*'), and
# its one key may only run rrsync, read-only, inside the repository. It reads the repository through the folio-backup
# group.
if ! id folio-pull >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/folio-pull --shell /bin/sh --groups folio-backup folio-pull
  usermod -p '*' folio-pull
fi
install -d -o folio-pull -g folio-pull -m 0700 /var/lib/folio-pull/.ssh
if [ -n "$pull_key" ]; then
  key=$(grep -E '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9-]+|sk-[a-z0-9@.-]+) [A-Za-z0-9+/=]+' "$pull_key" | head -n 1 |
    cut -d ' ' -f 1,2)
  [ -n "$key" ] || { echo "install.sh: $pull_key holds no ssh public key" >&2; exit 1; }
  keys=/var/lib/folio-pull/.ssh/authorized_keys
  touch "$keys"
  if ! grep -qF "$key" "$keys"; then
    repository_dir=$(setting RESTIC_REPOSITORY)
    printf 'command="%s -ro %s",restrict %s folio-pull\n' "$(command -v rrsync)" "${repository_dir:-$state/restic}" "$key" >> "$keys"
    echo "install.sh: folio-pull now takes $pull_key, for rrsync -ro on ${repository_dir:-$state/restic} only"
  fi
  chown folio-pull:folio-pull "$keys"
  chmod 0600 "$keys"
fi
install -o root -g root -m 0644 "$src/folio-backup.service" "$src/folio-backup.timer" \
  "$src/folio-backup-restore-check.service" "$src/folio-backup-restore-check.timer" /etc/systemd/system/
systemd=false
[ -d /run/systemd/system ] && systemd=true
if $systemd; then systemctl daemon-reload; fi

databases=$(setting DATABASES)
dirs=$(setting DIRS)
repository=$(setting RESTIC_REPOSITORY)
if [ -z "$databases" ] || [ -z "$dirs" ] || [ -z "$repository" ] || [ -z "$password_file" ]; then
  echo "install.sh: installed. Fill in $env_file, then run install.sh again to create the repository and start the timer."
  exit 0
fi

# Read access to each backed-up directory, for files there now (-R) and made later (the default ACL on directories),
# and the right to pass through any parent that others can't.
old_ifs=$IFS
IFS=,
for dir in $dirs; do
  IFS=$old_ifs
  dir=$(printf '%s' "$dir" | sed 's/^ *//; s/ *$//')
  [ -n "$dir" ] || continue
  if [ ! -d "$dir" ]; then
    echo "install.sh: DIRS lists $dir, which isn't a directory" >&2
    exit 1
  fi
  setfacl -R -m u:folio-backup:rX "$dir"
  find "$dir" -type d -exec setfacl -d -m u:folio-backup:rX {} +
  parent=$(dirname "$dir")
  while [ "$parent" != / ]; do
    case $(stat -c %A "$parent") in
      *[xt]) ;;
      *) setfacl -m u:folio-backup:x "$parent" ;;
    esac
    parent=$(dirname "$parent")
  done
done
IFS=$old_ifs

# A repository in a local directory is created here, and made group-readable for folio-pull, the pull machine's user.
# restic sees its config file is group-readable and writes every later file the same way.
case $repository in
  /*)
    if [ ! -f "$repository/config" ]; then
      install -d -o folio-backup -g folio-backup -m 0750 "$repository"
      runuser -u folio-backup -- env RESTIC_REPOSITORY="$repository" RESTIC_PASSWORD_FILE="$password_file" \
        restic --no-cache init
    fi
    chmod -R g+rX "$repository"
    ;;
  *) echo "install.sh: $repository isn't a local directory, so create it yourself (restic init)" ;;
esac

if $systemd; then
  systemctl enable --now folio-backup.timer folio-backup-restore-check.timer
  echo 'install.sh: the backup and restore check timers are running. Try them now:'
  echo '  systemctl start folio-backup && systemctl start folio-backup-restore-check'
  echo '  journalctl -u folio-backup -u folio-backup-restore-check'
else
  echo 'install.sh: installed, but systemd is not running here, so start /opt/folio-backup/backup.ts and restore-check.ts yourself'
fi
