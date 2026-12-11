#!/usr/bin/env python3
"""Rehearse the 12 recorded migrations and Stage 1 additions against generated legacy data."""
import argparse
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import json
import os
import secrets
import socket
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).resolve().parent
BASE = "95e33ee96eacbb1494e483d1b222eedb9f94bf9d"
HISTORIC_PLAN_SYNC = "2943d89ac3c0dcc17c06c2d942244cf60d6d5b79"
IMAGE = "postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7"
INITIAL = (
    "portal_schema", "portal_enrollment_gate", "persistent_office_and_release_gate",
    "intake_recipient_enrollment", "matter_document_register", "authorized_case_search",
    "scoped_matter_detail", "password_only_account_gate",
)
HISTORY = [
    ("20261208045908", "portal_schema_from_verified_source"),
    ("20261208082517", "explicit_live_client_access"),
    ("20261209012104", "chunked_private_documents"),
    ("20261209012125", "client_onboarding"),
    ("20261209012157", "matter_recovery_export"),
    ("20261209061842", "public_inquiries"),
    ("20261209083045", "required_authenticator"),
    ("20261211080122", "paralegal_discovery"),
    ("20261211083228", "discovery_invite_crypto_fix"),
    ("20261211092641", "discovery_durable_answers"),
    ("20261211114658", "discovery_plan_sync"),
    ("20261211114945", "discovery_plan_ai_findings"),
]
STAGE1 = [
    "current_sessions", "matter_access", "private_object_documents", "document_scan_worker",
    "private_document_capacity", "document_sessions", "document_publication", "stage1_workflows",
]


def run(argv, *, source=None, quiet=False, env=None):
    result = subprocess.run(argv, cwd=ROOT, text=True, input=source, capture_output=True, env=env)
    if result.returncode:
        raise RuntimeError(f"{argv[0]} failed: {result.stderr.strip()}")
    return result.stdout.strip() if quiet else result.stdout


def sql_file(name):
    return "supabase/calibugan_" + name + ".sql"


def historic_sql(name):
    if name == "portal_schema_from_verified_source":
        bodies = []
        for item in INITIAL:
            original = run(["git", "show", BASE + ":" + sql_file(item)]).strip()
            if not original.startswith("BEGIN;") or not original.endswith("COMMIT;"):
                raise ValueError("Unexpected original transaction: " + item)
            bodies.append(original[len("BEGIN;"):-len("COMMIT;")].strip())
        return "BEGIN;\n" + "\n".join(bodies) + "\nCOMMIT;\n"
    if name == "discovery_plan_sync":
        return run(["git", "cat-file", "blob", HISTORIC_PLAN_SYNC])
    return run(["git", "show", BASE + ":" + sql_file(name)])


@contextmanager
def disposable_postgres():
    # No connection URL or remote host is accepted. The native path initializes
    # a new datadir; the container path has no network and no credential mounts.
    native = os.environ.get("CALIBUGAN_QA_PG_BIN")
    with tempfile.TemporaryDirectory(prefix="calibugan-rehearsal.") as root:
        if native:
            bin_dir = Path(native).resolve()
            data = Path(root) / "db"
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = str(sock.getsockname()[1])
            password = secrets.token_hex(32)
            password_path = Path(root) / "init-password"
            password_path.write_text(password)
            password_path.chmod(0o600)
            run([bin_dir / "initdb", "-D", data, "-A", "scram-sha-256", "--pwfile", password_path, "-U", "postgres",
                 "-E", "UTF8", "--locale=C", "--no-sync"])
            run([bin_dir / "pg_ctl", "-D", data, "-l", str(data.parent / "server.log"),
                 "-o", f"-p {port} -c unix_socket_directories='' -c listen_addresses=127.0.0.1 -c max_connections=12", "-w", "start"])
            try:
                yield [bin_dir / "psql", "-h", "127.0.0.1", "-p", port, "-U", "postgres", "-d", "postgres"], {**os.environ, "PGPASSWORD": password}
            finally:
                run([bin_dir / "pg_ctl", "-D", data, "-m", "fast", "-w", "stop"])
        else:
            name = "calibugan-rehearsal-" + uuid.uuid4().hex
            run(["docker", "run", "-d", "--rm", "--network", "none", "--name", name,
                 "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", IMAGE])
            try:
                for _ in range(90):
                    if subprocess.run(["docker", "exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
                                      capture_output=True).returncode == 0:
                        break
                    time.sleep(1)
                else:
                    raise RuntimeError("Disposable PostgreSQL startup timed out")
                yield ["docker", "exec", "-i", name, "psql", "-U", "postgres", "-d", "postgres"], None
            finally:
                run(["docker", "rm", "-f", name])


def quote_identifier(value):
    return '"' + value.replace('"', '""') + '"'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", action="store_true",
                        help="Run the browser journey against this same newly migrated database")
    options = parser.parse_args()
    with disposable_postgres() as (psql, env):
        def sql(query):
            return run([*psql, "-XqAt", "-v", "ON_ERROR_STOP=1"], source=query, quiet=True, env=env)

        server = sql("select current_setting('server_version')")
        if int(server.split('.')[0]) != 17:
            raise RuntimeError("PostgreSQL 17 is required")
        sql((FIXTURES / "provider-fixture.sql").read_text())
        for version, name in HISTORY:
            sql(historic_sql(name))
            print(f"BASELINE {version} {name}", flush=True)

        sql((FIXTURES / "legacy-fixture.sql").read_text())
        columns = json.loads(sql("""
            select jsonb_object_agg(tablename, fields) from (
              select table_name as tablename, jsonb_agg(column_name order by ordinal_position) as fields
              from information_schema.columns where table_schema='calibugan_portal' group by table_name
            ) c;
        """))

        def records(table, fields):
            rel = "calibugan_portal." + quote_identifier(table)
            projection = ", ".join(quote_identifier(field) for field in fields)
            query = f"select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)),'[]') from (select {projection} from {rel}) r"
            rows = json.loads(sql(query))
            return set(json.dumps(row, sort_keys=True, separators=(",", ":")) for row in rows)

        before = {name: records(name, fields) for name, fields in columns.items()}
        for name in STAGE1:
            sql((ROOT / sql_file(name)).read_text())
            print("CANDIDATE " + name, flush=True)
        for name, fields in columns.items():
            if before[name] - records(name, fields):
                raise RuntimeError("Missing or modified original row in " + name)

        missing_rls = sql("""select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='calibugan_portal' and c.relkind='r' and not c.relrowsecurity;""")
        if missing_rls != '0':
            raise RuntimeError("A portal table is missing RLS")
        evidence = {
            "postgres": server, "source_baseline": BASE, "historic_migrations": len(HISTORY),
            "candidate_migrations": len(STAGE1), "original_tables_checked": len(before),
            "original_rows_preserved": sum(len(rows) for rows in before.values()),
            "original_projection_sha256": sha256(json.dumps({k: sorted(v) for k, v in before.items()},
                                                        sort_keys=True).encode()).hexdigest(),
        }
        print("PASS " + json.dumps(evidence, sort_keys=True), flush=True)
        if options.browser:
            browser_env = dict(env or os.environ)
            browser_env["CALIBUGAN_QA_PSQL_JSON"] = json.dumps([str(arg) for arg in psql])
            subprocess.run(["node", "scripts/stage1/browser.mjs"], cwd=ROOT, env=browser_env, check=True)


if __name__ == "__main__":
    main()
