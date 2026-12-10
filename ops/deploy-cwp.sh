#!/usr/bin/env bash
# Upgrade the previously installed BalaqyChat receiver only. Run the pinned version, as root.
set -Eeuo pipefail
umask 077
[[ "$(id -u)" == 0 ]] || { echo "Run from the existing root SSH terminal." >&2; exit 1; }
[[ $# == 1 && "$1" =~ ^[a-f0-9]{40}$ ]] || { echo "Pass the verified release SHA." >&2; exit 1; }
sha=$1
tmp=$(mktemp -d /tmp/balaqychat-release.XXXXXXXX)
release="/opt/balaqychat/releases/$sha"
env_file=/etc/balaqychat/faq.env
ai_env=/etc/balaqychat/openai.env
drop=/etc/systemd/system/balaqychat.service.d/90-faq.conf
inc=/etc/nginx/balaqychat-webhook.inc
vhost=/etc/nginx/conf.d/vhosts/chat.balaqytech.com.ssl.conf
runtime=/etc/balaqychat/runtime.env
host=chat.balaqytech.com
node=/usr/local/bin/node
modified=0
backup=''

restore() {
  local saved=$1 dest=$2
  if [[ -f "$saved" ]]; then cp -p -- "$saved" "$dest"; else rm -f -- "$dest"; fi
}
finish() {
  local rc=$?
  trap - EXIT
  if (( rc != 0 && modified == 1 )); then
    set +e
    restore "$backup/env" "$env_file"
    restore "$backup/drop" "$drop"
    restore "$backup/openai" "$ai_env"
    restore "$backup/inc" "$inc"
    systemctl daemon-reload
    systemctl restart balaqychat.service
    if nginx -t; then systemctl reload nginx; fi
    printf 'Deployment failed; rollback attempted. Backup: %s\n' "$backup" >&2
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[[ -x "$node" && -f "$runtime" && -f "$vhost" && -f "$inc" && -d /opt/balaqychat/releases ]]
systemctl is-active --quiet balaqychat.service
grep -Fq "include $inc;" "$vhost"
grep -Fq '/webhooks/whatsapp/balaqychat' "$inc"
grep -Eq '^BALAQY_WEBHOOK_SECRET=.{16,}$' "$runtime"
[[ ! -e "$drop" || -f "$env_file" ]]
nginx -t
git -C "$tmp" init -q
git -C "$tmp" fetch --no-tags --depth=1 https://github.com/qubatim/balaqychat.git "$sha"
[[ "$(git -C "$tmp" rev-parse FETCH_HEAD)" == "$sha" ]]
mkdir -m 755 "$tmp/app"
git -C "$tmp" archive "$sha" | tar -x -C "$tmp/app"
(cd "$tmp/app" && "$node" --test)
if [[ ! -f "$env_file" ]]; then
  read -r -s -p 'مفتاح مناسب (sessions:read + sessions:write + messages:send): ' api_key </dev/tty
  echo
  [[ "$api_key" =~ ^[a-zA-Z0-9._~-]{16,256}$ ]] || { echo 'Invalid API key format.' >&2; exit 1; }
  password=$("$node" -e "process.stdout.write(require('crypto').randomBytes(24).toString('base64url'))")
  hash=$(printf '%s' "$password" | sha256sum | cut -d' ' -f1)
  printf 'MNASEB_API_KEY=%s\nBALAQY_PANEL_HOST=%s\nBALAQY_PANEL_HASH=%s\n' "$api_key" "$host" "$hash" > "$tmp/env"
  unset api_key hash
fi
if [[ ! -f "$ai_env" ]]; then
  read -r -s -p 'مفتاح OpenAI للمساعد (Enter للتخطي): ' openai_key </dev/tty
  echo
  if [[ -n "$openai_key" ]]; then
    [[ "$openai_key" =~ ^sk-[a-zA-Z0-9_-]{12,400}$ ]] || { echo 'Invalid OpenAI API key format.' >&2; exit 1; }
    printf 'BALAQY_OPENAI_API_KEY=%s\n' "$openai_key" > "$tmp/openai"
  fi
  unset openai_key
fi
if [[ ! -d "$release" ]]; then
  chmod -R a+rX "$tmp/app"
  mv -- "$tmp/app" "$release"
else
  diff -qr "$tmp/app" "$release"
fi
backup=$(mktemp -d /root/balaqychat-faq-before.XXXXXXXX)
cp -p -- "$inc" "$backup/inc"
[[ ! -f "$env_file" ]] || cp -p -- "$env_file" "$backup/env"
[[ ! -f "$drop" ]] || cp -p -- "$drop" "$backup/drop"
[[ ! -f "$ai_env" ]] || cp -p -- "$ai_env" "$backup/openai"
mkdir -p "$(dirname "$drop")"
modified=1
[[ ! -f "$tmp/env" ]] || install -m 600 "$tmp/env" "$env_file"
[[ ! -f "$tmp/openai" ]] || install -m 600 "$tmp/openai" "$ai_env"
cat > "$drop" <<UNIT
[Service]
WorkingDirectory=$release
ExecStart=
ExecStart=$node $release/preview.cjs
EnvironmentFile=$env_file
EnvironmentFile=-$ai_env
StateDirectory=balaqychat-faq
StateDirectoryMode=0700
UNIT
if ! grep -Fq '# BEGIN BALAQYCHAT FAQ PANEL' "$inc"; then
  cat >> "$inc" <<'NGINX'

# BEGIN BALAQYCHAT FAQ PANEL
location = /panel { return 308 /panel/; }
location ^~ /panel/ {
    proxy_pass http://127.0.0.1:18099;
    proxy_http_version 1.1;
    proxy_set_header Host chat.balaqytech.com;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 310s;
    client_max_body_size 1m;
    access_log off;
}
# END BALAQYCHAT FAQ PANEL
NGINX
fi
nginx -t
systemctl daemon-reload
systemctl restart balaqychat.service
systemctl is-active --quiet balaqychat.service
local_url=http://127.0.0.1:18099
for _ in 1 2 3 4 5; do
  if curl -fsS --max-time 2 "$local_url/api/faq" > "$tmp/status"; then break; fi
  sleep 1
done
"$node" -e 'if (JSON.parse(require("fs").readFileSync(process.argv[1])).ready !== true) process.exit(1)' "$tmp/status"
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -H "Host: $host" "$local_url/panel/api/faq")" == 401 ]]
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -X POST --data '{}' "$local_url/webhooks/whatsapp/balaqychat")" == 401 ]]
[[ "$(curl -sS -o /dev/null --max-time 5 -w '%{http_code}' -H "Host: $host" "$local_url/panel/api/wathik-assistant")" == 401 ]]
curl -fsS --max-time 5 "$local_url/api/wathik-assistant" > "$tmp/ai-status"
if [[ -f "$ai_env" ]]; then
  "$node" -e 'if (JSON.parse(require("fs").readFileSync(process.argv[1])).ready !== true) process.exit(1)' "$tmp/ai-status"
fi
systemctl reload nginx
modified=0
echo 'BALAQYCHAT_WATHIK_ASSISTANT_LIVE'
echo "اللوحة: https://$host/panel/"
if [[ -n "${password:-}" ]]; then
  printf 'اسم الدخول: admin\nكلمة المرور (احفظها الآن ولا ترسلها في الشات): %s\n' "$password"
fi
