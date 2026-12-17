#!/usr/bin/env bash
# Make the verified live FAQ code and private Gemini settings active together.
set -Eeuo pipefail
umask 077
[[ $(id -u) == 0 && $# == 1 && $1 =~ ^[a-f0-9]{40}$ ]] || {
  echo 'STOP: run as root with the verified release SHA' >&2; exit 1;
}
sha=$1
service=balaqychat.service
node=/usr/local/bin/node
base=http://127.0.0.1:18099
repo=https://github.com/balaqytech-websites/balaqychat.git
release="/opt/balaqychat/releases/$sha"
drop=/etc/systemd/system/balaqychat.service.d/90-faq.conf
gemini_drop=/etc/systemd/system/balaqychat.service.d/95-gemini-faq.conf
gemini_env=/etc/balaqychat/gemini-faq.env
tmp=$(mktemp -d)
attempted=0
rollback() {
  local rc=$?
  trap - EXIT
  if (( rc != 0 && attempted == 1 )); then
    set +e
    install -m 644 "$tmp/old-drop" "$drop"
    rm -f -- "$gemini_drop" "$gemini_env"
    systemctl daemon-reload && systemctl restart "$service"
    echo 'BALAQYCHAT_GEMINI_ROLLBACK_ATTEMPTED' >&2
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

[[ -x "$node" && -f "$drop" && -d /opt/balaqychat/releases && -d /etc/balaqychat ]]
[[ ! -e "$gemini_drop" && ! -L "$gemini_drop" && ! -e "$gemini_env" && ! -L "$gemini_env" ]] || {
  echo 'STOP: Gemini is already configured; do not overwrite its settings' >&2; exit 1;
}
grep -Fxq 'StateDirectory=balaqychat-faq' "$drop"
systemctl is-active --quiet "$service"
check_faq() {
  curl -fsS --max-time 3 "$base/api/faq" | "$node" -e '
    const state=JSON.parse(require("fs").readFileSync(0,"utf8"));
    if (!state.ready || !state.enabled || state.localOnly!==true || !state.rules?.length ||
        (process.argv[1]==="gemini" && state.geminiReady!==true)) process.exit(1);
  ' "$1"
}
check_faq current || { echo 'STOP: saved replies or flexible matching are not enabled' >&2; exit 1; }

git -C "$tmp" init -q
git -C "$tmp" fetch --no-tags --depth=1 "$repo" "$sha"
[[ $(git -C "$tmp" rev-parse FETCH_HEAD) == "$sha" ]]
mkdir -m 755 "$tmp/app"
git -C "$tmp" archive "$sha" | tar -x -C "$tmp/app"
(cd "$tmp/app" && "$node" --test)
read -r -s -p 'Gemini API key (hidden): ' key </dev/tty
printf '\n'
key=${key% || { echo 'STOP: invalid Gemini key format' >&2; exit 1; }
printf 'BALAQY_GEMINI_API_KEY=%s\nBALAQY_GEMINI_FAQ_ENABLED=true\nBALAQY_GEMINI_FAQ_MODE=live\n' "$key" > "$tmp/gemini.env"
unset key

# Prove the same server/key/model accepts one synthetic request before changing the service.
"$node" - "$tmp/gemini.env" <<'NODE'
const fs=require('fs');
(async()=>{
  const key=fs.readFileSync(process.argv[2],'utf8').split('\n')[0].slice('BALAQY_GEMINI_API_KEY='.length);
  const res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'x-goog-api-key':key,'Content-Type':'application/json'},
    body:JSON.stringify({contents:[{parts:[{text:'Return the JSON object with pick equal to zero.'}]}],
      generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{pick:{type:'INTEGER'}},required:['pick']},maxOutputTokens:32}}),
  });
  if(!res.ok){console.error('STOP: Gemini preflight HTTP '+res.status);process.exitCode=1;return;}
  const data=await res.json();
  if(JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}').pick!==0)
    throw Error('unexpected response');
  console.log('BALAQYCHAT_GEMINI_PROVIDER_OK');
})().catch(()=>{console.error('STOP: Gemini preflight failed');process.exitCode=1;});
NODE

if [[ ! -d "$release" ]]; then
  chmod -R a+rX "$tmp/app"
  mv -- "$tmp/app" "$release"
else
  diff -qr "$tmp/app" "$release"
fi
cp -p -- "$drop" "$tmp/old-drop"
awk -v path="$release" -v exe="$node" '
  /^WorkingDirectory=/ { print "WorkingDirectory=" path; w++; next }
  /^ExecStart=.+/ { print "ExecStart=" exe " " path "/preview.cjs"; e++; next }
  { print }
  END { if (w != 1 || e != 1) exit 1 }
' "$tmp/old-drop" > "$tmp/new-drop"
printf '[Service]\nEnvironmentFile=%s\n' "$gemini_env" > "$tmp/gemini-drop"
attempted=1
install -m 600 "$tmp/gemini.env" "$gemini_env"
install -m 644 "$tmp/gemini-drop" "$gemini_drop"
install -m 644 "$tmp/new-drop" "$drop"
systemctl daemon-reload
systemctl restart "$service"
for _ in 1 2 3 4 5; do
  if systemctl is-active --quiet "$service" && check_faq gemini 2>/dev/null; then
    attempted=0
    echo BALAQYCHAT_GEMINI_FAQ_LIVE
    exit 0
  fi
  sleep 1
done
echo 'STOP: Gemini FAQ service did not pass its health check' >&2
exit 1
\r'}
[[ $key =~ ^[A-Za-z0-9_][A-Za-z0-9_.=-]{19,399}$ ]] || { echo 'STOP: invalid Gemini key format' >&2; exit 1; }
printf 'BALAQY_GEMINI_API_KEY=%s\nBALAQY_GEMINI_FAQ_ENABLED=true\nBALAQY_GEMINI_FAQ_MODE=live\n' "$key" > "$tmp/gemini.env"
unset key

# Prove the same server/key/model accepts one synthetic request before changing the service.
"$node" - "$tmp/gemini.env" <<'NODE'
const fs=require('fs');
(async()=>{
  const key=fs.readFileSync(process.argv[2],'utf8').split('\n')[0].slice('BALAQY_GEMINI_API_KEY='.length);
  const res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'x-goog-api-key':key,'Content-Type':'application/json'},
    body:JSON.stringify({contents:[{parts:[{text:'Return the JSON object with pick equal to zero.'}]}],
      generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{pick:{type:'INTEGER'}},required:['pick']},maxOutputTokens:32}}),
  });
  if(!res.ok){console.error('STOP: Gemini preflight HTTP '+res.status);process.exitCode=1;return;}
  const data=await res.json();
  if(JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}').pick!==0)
    throw Error('unexpected response');
  console.log('BALAQYCHAT_GEMINI_PROVIDER_OK');
})().catch(()=>{console.error('STOP: Gemini preflight failed');process.exitCode=1;});
NODE

if [[ ! -d "$release" ]]; then
  chmod -R a+rX "$tmp/app"
  mv -- "$tmp/app" "$release"
else
  diff -qr "$tmp/app" "$release"
fi
cp -p -- "$drop" "$tmp/old-drop"
awk -v path="$release" -v exe="$node" '
  /^WorkingDirectory=/ { print "WorkingDirectory=" path; w++; next }
  /^ExecStart=.+/ { print "ExecStart=" exe " " path "/preview.cjs"; e++; next }
  { print }
  END { if (w != 1 || e != 1) exit 1 }
' "$tmp/old-drop" > "$tmp/new-drop"
printf '[Service]\nEnvironmentFile=%s\n' "$gemini_env" > "$tmp/gemini-drop"
attempted=1
install -m 600 "$tmp/gemini.env" "$gemini_env"
install -m 644 "$tmp/gemini-drop" "$gemini_drop"
install -m 644 "$tmp/new-drop" "$drop"
systemctl daemon-reload
systemctl restart "$service"
for _ in 1 2 3 4 5; do
  if systemctl is-active --quiet "$service" && check_faq gemini 2>/dev/null; then
    attempted=0
    echo BALAQYCHAT_GEMINI_FAQ_LIVE
    exit 0
  fi
  sleep 1
done
echo 'STOP: Gemini FAQ service did not pass its health check' >&2
exit 1
