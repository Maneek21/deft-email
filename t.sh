cat /etc/alpine-release; busybox 2>&1 | head -1; ls -l "$(which grep)"
mkdir -p /backups/files && cd /backups && echo a > files/a && echo old > email-2020-01-01T00-00-00-000Z.backup && echo ahead > email-2099-01-01T00-00-00-000Z.backup
export OLD="$(ls /backups)" NOW="email-$(date -u +%Y-%m-%dT%H-%M-%S)"
echo "--- a list of names, one of them has to go:"; ls | grep -vxF "$OLD" | sed 's/^/left: /'; echo "(end)"
echo "--- nothing new comes:"; BETWEEN=: sh -c "$(cat /lines.sh)"; ls -d /backups/before-* 2>/dev/null
echo "--- a new one comes:"; BETWEEN='echo new > /backups/email-2098-01-01T00-00-00-000Z.backup' sh -c "$(cat /lines.sh)"; cat /backups/before-*/*.backup
