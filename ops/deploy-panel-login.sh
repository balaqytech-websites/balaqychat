#!/usr/bin/env bash
# Upgrade only the application binary/code, leaving data, keys, webhooks, and Nginx untouched.
set -Eeuo pipefail
umask 077
[[ "$(id -u)" == 0 && $# == 1 && "$1" =~ ^[a-f0-9]{40}$ ]]
sha=$1
release="/opt/balaqychat/releases/$sha"
drop=/etc/systemd/system/balaqychat.service.d/90-faq.conf
node=/usr/local/bin/node
tmp=$(mktemp -d)
modified=0
rollback() {
  rc=$?
  if (( rc != 0 && modified == 1 )); then
    /bin/cp -pf "$tmp/drop.before" "$drop"
    systemctl daemon-reload && systemctl restart balaqychat.service
    echo 'LOGIN_UPDATE_ROLLED_BACK' >&2
  fi
  rm -rf "$tmp"
  exit "$rc"
}
trap rollback EXIT
[[ -f "$drop" && -x "$node" && -d /opt/balaqychat/releases ]]
grep -Fxq 'StateDirectory=balaqychat-faq' "$drop"
systemctl is-active --quiet balaqychat.service
/bin/cp -p "$drop" "$tmp/drop.before"
git -C "$tmp" init -q
git -C "$tmp" fetch --no-tags --depth=1 https://github.com/balaqytech-websites/balaqychat.git "$sha"
[[ "$(git -C "$tmp" rev-parse FETCH_HEAD)" == "$sha" ]]
mkdir -m 755 "$tmp/app"
git -C "$tmp" archive "$sha" | tar -x -C "$tmp/app"
(cd "$tmp/app" && "$node" --test)
if [[ ! -d "$release" ]]; then
  chmod -R a+rX "$tmp/app"
  mv "$tmp/app" "$release"
else
  diff -qr "$tmp/app" "$release"
fi
awk -v path="$release" -v exe="$node" '
  /^WorkingDirectory=/ { print "WorkingDirectory=" path; w++; next }
  /^ExecStart=.+/ { print "ExecStart=" exe " " path "/preview.cjs"; e++; next }
  { print }
  END { if (w != 1 || e != 1) exit 1 }
' "$tmp/drop.before" > "$tmp/drop.new"
modified=1
install -m 644 "$tmp/drop.new" "$drop"
systemctl daemon-reload
systemctl restart balaqychat.service
systemctl is-active --quiet balaqychat.service
local_url=http://127.0.0.1:18099
for _ in 1 2 3 4 5; do
  if curl -fsS --max-time 2 "$local_url/api/faq" > "$tmp/health"; then break; fi
  sleep 1
done
"$node" -e 'if(JSON.parse(require("fs").readFileSync(process.argv[1])).ready!==true)process.exit(1)' "$tmp/health"
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -H 'Host: chat.balaqytech.com' "$local_url/panel/")" == 303 ]]
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -H 'Host: chat.balaqytech.com' "$local_url/panel/api/faq")" == 401 ]]
curl -fsS --max-time 5 -H 'Host: chat.balaqytech.com' "$local_url/panel/login" -o "$tmp/login.html"
grep -Fq 'تسجيل الدخول' "$tmp/login.html"
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -X POST --data '{}' "$local_url/webhooks/whatsapp/balaqychat")" == 401 ]]
modified=0
echo BALAQYCHAT_PANEL_LOGIN_LIVE
