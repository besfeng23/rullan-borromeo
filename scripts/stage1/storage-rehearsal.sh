#!/usr/bin/env bash
# Run with the Supabase CLI, Docker and an isolated ClamD listening on loopback.
set -euo pipefail
umask 077
repo="$(pwd -P)"
test -f "$repo/scripts/stage1/storage-rehearsal.mjs"
scratch="$(mktemp -d)"
export CALIBUGAN_REHEARSAL_ID
CALIBUGAN_REHEARSAL_ID="$(openssl rand -hex 16)"
project="calibugan-qa-${CALIBUGAN_REHEARSAL_ID}"
mkdir -p "$scratch/supabase"
cleanup() {
  supabase --workdir "$scratch" stop --no-backup >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
cat > "$scratch/supabase/config.toml" <<CONFIG
project_id = "$project"
[api]
enabled = true
port = 59401
[db]
port = 59402
shadow_port = 59400
major_version = 17
[db.seed]
enabled = false
[auth]
enabled = true
site_url = "http://127.0.0.1:59401"
enable_signup = true
[auth.email]
enable_confirmations = false
[auth.mfa.totp]
enroll_enabled = true
verify_enabled = true
[storage]
enabled = true
[analytics]
enabled = false
CONFIG
# Suppress CLI status output, which includes temporary local keys.
docker ps -aq > "$scratch/preexisting-containers"
if ! supabase --workdir "$scratch" start -x realtime,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor > "$scratch/start.log" 2>&1; then
  echo "The disposable Supabase stack did not start." >&2
  exit 1
fi
supabase --workdir "$scratch" status -o json > "$scratch/status.json" 2> "$scratch/status.log"
# Identify the newly created container publishing this test's PostgreSQL port.
# The CLI's internal container-name convention can change between releases.
db_container="$(python3 - "$scratch/preexisting-containers" <<'PY'
from pathlib import Path
import json, subprocess, sys
previous = set(Path(sys.argv[1]).read_text().split())
current = subprocess.check_output(["docker", "ps", "-q"], text=True).split()
matches = []
for cid in current:
    if cid in previous:
        continue
    ports = json.loads(subprocess.check_output(["docker", "inspect", "--format", "{{json .NetworkSettings.Ports}}", cid], text=True))
    if any(binding["HostPort"] == "59402" for binding in ports.get("5432/tcp") or []):
        matches.append(cid)
if len(matches) != 1:
    sys.exit("Expected one new local PostgreSQL container on port 59402")
print(matches[0])
PY
)"
docker exec "$db_container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "ALTER DATABASE postgres SET calibugan.rehearsal_id = '${CALIBUGAN_REHEARSAL_ID}'" >/dev/null
python3 - <<'PY' > "$scratch/candidate.sql"
import sys
sys.path.insert(0, "scripts/stage1")
from rehearse import HISTORY, STAGE1, historic_sql, sql_file
from pathlib import Path
for _, name in HISTORY:
    print(historic_sql(name))
for name in STAGE1:
    print(Path(sql_file(name)).read_text())
PY
CLAMD_HOST=127.0.0.1 CLAMD_PORT=3310 node services/document-scanner/src/verify-clamd.mjs
node scripts/stage1/storage-rehearsal.mjs "$scratch/status.json" "$scratch/candidate.sql"
