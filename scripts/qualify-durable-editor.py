#!/usr/bin/env python3
"""Rehearse the built editor with disposable PostgreSQL, PostgREST and artwork storage."""

import base64
from contextlib import contextmanager
from hashlib import sha256
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time

import httpx
import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server.map_studio.config import OWNER_EMAIL, OWNER_ID

MAP_KEY = "san-francisco-mission"
MIGRATIONS = sorted((ROOT / "migrations").glob("*.sql"))
APP_PORT = int(os.environ.get("MAP_STUDIO_QUALIFICATION_PORT", "3100"))
APP = f"http://127.0.0.1:{APP_PORT}"
POSTGREST = f"http://127.0.0.1:{APP_PORT + 2}"
JWT_SECRET = secrets.token_urlsafe(48)


def role_token(role):
    def encode(raw):
        return base64.urlsafe_b64encode(raw).decode().rstrip("=")

    claims = encode(b'{"alg":"HS256","typ":"JWT"}') + "." + encode(json.dumps({"role": role}).encode())
    return claims + "." + encode(hmac.digest(JWT_SECRET.encode(), claims.encode(), "sha256"))


SERVICE_TOKEN = role_token("service_role")
ASSET_PATH = re.compile(
    r"/storage/v1/object/(?:(public)/)?(map-studio-private|map-studio-published)/"
    r"([a-z0-9.-]+(?:/[a-z0-9.-]+)*)"
)


@contextmanager
def object_gateway(directory):
    """Use the Supabase HTTP contract over independent on-disk test buckets."""
    class Gateway(BaseHTTPRequestHandler):
        def do_POST(self):
            self.handle_request()

        def do_GET(self):
            self.handle_request()

        def handle_request(self):
            if self.path.startswith("/rest/v1/"):
                size = int(self.headers.get("Content-Length", "0"))
                headers = {name: self.headers[name] for name in ("Authorization", "Content-Type", "Accept") if name in self.headers}
                response = httpx.request(self.command, POSTGREST + self.path.removeprefix("/rest/v1"),
                                         headers=headers, content=self.rfile.read(size), timeout=20)
                return self.reply(response.status_code, response.content, response.headers.get("content-type"))
            match = ASSET_PATH.fullmatch(self.path)
            if not match:
                return self.reply(404)
            public, bucket, name = match.groups()
            if any(part in {".", ".."} for part in name.split("/")):
                return self.reply(404)
            if public:
                if bucket != "map-studio-published" or self.command != "GET":
                    return self.reply(404)
            elif self.headers.get("Authorization") != f"Bearer {SERVICE_TOKEN}":
                return self.reply(403)
            target = directory / bucket / name
            if self.command == "POST":
                target.parent.mkdir(parents=True, exist_ok=True)
                try:
                    with target.open("xb") as output:
                        output.write(self.rfile.read(int(self.headers["Content-Length"])))
                except FileExistsError:
                    return self.reply(409)
                return self.reply(200, b"{}", "application/json")
            if not target.is_file():
                return self.reply(404)
            return self.reply(200, target.read_bytes(), "image/webp" if name.endswith(".webp") else None)

        def reply(self, status, data=b"", content_type=None):
            self.send_response(status)
            self.send_header("Content-Length", str(len(data)))
            if content_type:
                self.send_header("Content-Type", content_type)
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Gateway) as gateway:
        thread = Thread(target=gateway.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{gateway.server_port}"
        finally:
            gateway.shutdown()
            thread.join()


@contextmanager
def running(command, environment, log_path):
    with log_path.open("wb") as log:
        process = subprocess.Popen(command, cwd=ROOT, env={**os.environ, **environment}, stdout=log, stderr=log)
        try:
            yield process
        except Exception:
            print(log_path.read_text().strip(), file=sys.stderr)
            raise
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def wait_for(url, process, statuses):
    for _ in range(80):
        if process.poll() is not None:
            raise RuntimeError(f"Process exited before readiness with status {process.returncode}")
        try:
            if httpx.get(url, timeout=1).status_code in statuses:
                return
        except httpx.HTTPError:
            pass
        time.sleep(.15)
    raise RuntimeError(f"Service did not become ready at {url}")


@contextmanager
def stack(database, objects, logs):
    postgrest_env = {
        "PGRST_DB_URI": database, "PGRST_DB_SCHEMAS": "public", "PGRST_DB_ANON_ROLE": "anon",
        "PGRST_JWT_SECRET": JWT_SECRET, "PGRST_SERVER_HOST": "127.0.0.1",
        "PGRST_SERVER_PORT": str(APP_PORT + 2),
    }
    with running([os.environ.get("MAP_STUDIO_TEST_POSTGREST", "postgrest")], postgrest_env, logs / "postgrest.log") as rpc:
        wait_for(POSTGREST + "/rpc/map_studio_delivery_manifest", rpc, {400, 404, 405})
        with object_gateway(objects) as gateway:
            environment = {
                "MAP_STUDIO_ENVIRONMENT": "test", "MAP_STUDIO_ORIGIN": APP,
                "MAP_STUDIO_GITHUB_CLIENT_ID": "qualification-only",
                "MAP_STUDIO_GITHUB_CLIENT_SECRET": "qualification-only",
                "MAP_STUDIO_SESSION_SECRET": secrets.token_urlsafe(48),
                "MAP_STUDIO_SUPABASE_URL": gateway, "MAP_STUDIO_SUPABASE_SERVICE_ROLE_KEY": SERVICE_TOKEN,
                "MAP_STUDIO_PUBLIC_MANIFESTS_ENABLED": "true", "PORT": str(APP_PORT),
            }
            image = os.environ.get("MAP_STUDIO_TEST_IMAGE")
            container = f"map-studio-rehearsal-{APP_PORT}"
            if image:
                command = ["docker", "run", "--rm", "--network", "host", "--name", container]
                for name in environment:
                    command.extend(["--env", name])
                command.append(image)
            else:
                command = [sys.executable, "-m", "uvicorn", "server.map_studio.main:app", "--host", "127.0.0.1",
                           "--port", str(APP_PORT), "--no-access-log"]
            try:
                with running(command, environment, logs / "map-studio.log") as app:
                    wait_for(APP + "/readyz", app, {200})
                    yield gateway
            finally:
                if image:
                    subprocess.run(["docker", "rm", "-f", container], stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, check=False)


def migrate(database, migrations):
    with psycopg.connect(database, autocommit=True) as connection:
        connection.execute("create extension if not exists pgcrypto")
        for migration in migrations:
            connection.execute(migration.read_text())


def service_connection(database):
    connection = psycopg.connect(database, autocommit=True)
    connection.execute("set role service_role")
    return connection


def seed(database):
    project = {
        "mapKey": MAP_KEY, "title": "Browser qualification", "city": "San Francisco",
        "publicPath": f"/maps/{MAP_KEY}", "center": [-122.42, 37.76], "sourceRevision": "disposable",
    }
    document = {"schemaVersion": 1, "mapKey": MAP_KEY, "theme": "original", "layers": []}
    with service_connection(database) as connection:
        connection.execute("select map_studio_register_project(%s, %s, %s, %s, %s)",
                           (Jsonb(project), Jsonb([]), Jsonb(document), OWNER_ID, OWNER_EMAIL))
        return connection.execute("select map_studio_get_project(%s, %s)",
                                  (MAP_KEY, OWNER_ID)).fetchone()[0]


def qualify_upgrade(database):
    migrate(database, MIGRATIONS[:2])
    before = seed(database)
    with service_connection(database) as connection:
        connection.execute("select map_studio_acquire_lease(%s, 'upgrade', %s)", (MAP_KEY, OWNER_ID))
        document = before["draft"]["document"] | {"theme": "sage"}
        updated = connection.execute("select map_studio_save_draft(%s, %s, %s, 'upgrade', %s)",
                                     (MAP_KEY, Jsonb(document), before["draft"]["revision"], OWNER_ID)).fetchone()[0]
        version = connection.execute("select map_studio_publish(%s, %s, 'upgrade', 'upgrade', '[]', %s)",
                                     (MAP_KEY, updated["revision"], OWNER_ID)).fetchone()[0]["version_id"]
    migrate(database, MIGRATIONS[2:])
    with service_connection(database) as connection:
        assert connection.execute("select map_studio_get_project(%s, %s)", (MAP_KEY, OWNER_ID)).fetchone()[0]["draft"] == updated
        history = connection.execute("select map_studio_list_versions(%s, %s)", (MAP_KEY, OWNER_ID)).fetchone()[0]
        assert history["published_version_id"] == version
    with psycopg.connect(database, autocommit=True) as connection:
        connection.execute("set role anon")
        assert connection.execute("select map_studio_delivery_manifest(%s)", (MAP_KEY,)).fetchone()[0] is None
        with_no_draft = connection.execute("select has_table_privilege(current_user, 'map_studio_drafts', 'SELECT')").fetchone()[0]
        assert with_no_draft is False
    print(f"Upgrade preserved owner, draft revision {updated['revision']}, published version, and anonymous denial", flush=True)


def sessions(database, count):
    tokens = [secrets.token_urlsafe(48) for _ in range(count)]
    with service_connection(database) as connection:
        for token in tokens:
            connection.execute("select map_studio_session_create(%s, %s, %s, 'qualification', %s, 1)",
                               (sha256(token.encode()).hexdigest(), OWNER_ID, OWNER_EMAIL, secrets.token_urlsafe(32)))
    return tokens


def browser(stage, gateway, database, receipt):
    environment = {
        **os.environ, "MAP_STUDIO_TEST_BASE_URL": APP, "MAP_STUDIO_TEST_STORAGE_URL": gateway,
        "MAP_STUDIO_TEST_SESSIONS": json.dumps(sessions(database, 2)), "MAP_STUDIO_TEST_RECEIPT": str(receipt),
        "MAP_STUDIO_TEST_MAP_KEY": MAP_KEY, "MAP_STUDIO_TEST_ANON_KEY": role_token("anon"),
    }
    subprocess.run(["node", "frontend/tests/durable-editor.mjs", stage], cwd=ROOT, env=environment, check=True)


def set_delivery(database, enabled):
    with psycopg.connect(database, autocommit=True) as connection:
        connection.execute("update map_studio_projects set public_delivery_enabled=%s where map_key=%s",
                           (enabled, MAP_KEY))


def digests(directory):
    return {str(path.relative_to(directory)): sha256(path.read_bytes()).hexdigest()
            for path in directory.rglob("*") if path.is_file()}


def main():
    admin_url = os.environ["MAP_STUDIO_TEST_DATABASE_URL"]
    params = conninfo_to_dict(admin_url)
    if (not admin_url.startswith(("postgresql://", "postgres://")) or "?" in admin_url
            or params.get("host") != "127.0.0.1" or not params.get("dbname")):
        raise ValueError("Use an explicit disposable PostgreSQL URL at 127.0.0.1")
    print("Migrations: " + ", ".join(path.name for path in MIGRATIONS), flush=True)
    suffix = secrets.token_hex(5)
    names = [f"studio_{purpose}_{suffix}" for purpose in ("source", "upgrade", "restore")]
    databases = [admin_url.rsplit("/", 1)[0] + "/" + name for name in names]
    with psycopg.connect(admin_url, autocommit=True) as admin, TemporaryDirectory(prefix="map-studio-rehearsal-") as temp:
        scratch = Path(temp)
        for role in ("anon", "authenticated", "service_role"):
            if not admin.execute("select 1 from pg_roles where rolname=%s", (role,)).fetchone():
                admin.execute(sql.SQL("create role {}").format(sql.Identifier(role)))
        try:
            for name in names:
                admin.execute(sql.SQL("create database {}").format(sql.Identifier(name)))
            source, upgrade, restored = databases
            qualify_upgrade(upgrade)
            migrate(source, MIGRATIONS)
            seed(source)
            source_objects, restored_objects = scratch / "source-storage", scratch / "restored-storage"
            receipt = scratch / "browser.json"
            with stack(source, source_objects, scratch) as gateway:
                browser("edit", gateway, source, receipt)
            set_delivery(source, True)
            with stack(source, source_objects, scratch) as gateway:
                browser("restart", gateway, source, receipt)
                set_delivery(source, False)
                browser("retract", gateway, source, receipt)
                set_delivery(source, True)
            backup = scratch / "map-studio.dump"
            subprocess.run(["pg_dump", "--data-only", "--format=custom", "--file", str(backup), source], check=True)
            archive_objects = scratch / "artwork-backup"
            shutil.copytree(source_objects, archive_objects)
            assert len(digests(archive_objects)) == 3, "Expected one original, one private derivative and one public derivative"
            migrate(restored, MIGRATIONS)
            subprocess.run(["pg_restore", "--data-only", "--disable-triggers", "--exit-on-error",
                            "--dbname", restored, str(backup)], check=True)
            shutil.copytree(archive_objects, restored_objects)
            assert digests(archive_objects) == digests(restored_objects)
            with stack(restored, restored_objects, scratch) as gateway:
                browser("restore", gateway, restored, receipt)
            print("Restore compared 3 artwork object digests and republished the restored revision", flush=True)
        finally:
            for name in names:
                admin.execute(sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(name)))


if __name__ == "__main__":
    main()
