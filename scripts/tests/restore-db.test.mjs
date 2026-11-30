import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { gzipSync } from "node:zlib";

const script = fileURLToPath(new URL("../restore-db.sh", import.meta.url));
const onLinux = { skip: process.platform === "linux" ? false : "needs Linux bash" };
const LIVE = "amnezia_panel";

// Databases are files named after them that hold their content. FAIL lists the
// steps that fail; "swap-after-commit" fails although the swap took effect.
const DOCKER = `#!/usr/bin/env bash
fails() { case ",$FAIL," in *",$1,"*) return 0 ;; esac; return 1; }
db="$STUB/db"
args="$*"
case "$args" in
  *" stop control-api worker") echo stop >>"$STUB/calls"; ! fails stop ;;
  *" start control-api worker") echo "start on $(cat "$db/${LIVE}")" >>"$STUB/calls" ;;
  *" migrate") echo migrate >>"$STUB/calls"; fails migrate && exit 1; echo "migrated $(cat "$db/${LIVE}")" >"$db/${LIVE}" ;;
  *"CREATE DATABASE"*) fails create && exit 1; name="\${args#*DATABASE \\"}"; : >"$db/\${name%%\\"*}" ;;
  *"DROP DATABASE"*) name="\${args#*EXISTS \\"}"; rm -f "$db/\${name%%\\"*}" ;;
  *"SELECT count"*) fails query && exit 1; name="\${args#*datname = \\'}"; [ -e "$db/\${name%%\\'*}" ] && echo 1 || echo 0 ;;
  *"RENAME TO"*)
    echo swap >>"$STUB/calls"
    fails swap && exit 1
    [ "$(grep -c '^swap$' "$STUB/calls")" -gt 1 ] && fails swap-back && exit 1
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "-c" ]; then
        from="\${arg#*DATABASE \\"}"; from="\${from%%\\"*}"
        to="\${arg##*TO \\"}"; to="\${to%%\\"*}"
        [ -e "$db/$to" ] && exit 1
        mv "$db/$from" "$db/$to" || exit 1
      fi
      prev="$arg"
    done
    [ "$(grep -c '^swap$' "$STUB/calls")" -eq 1 ] && fails swap-after-commit && exit 1
    exit 0 ;;
  *"--single-transaction"*" -d ${LIVE}_restore_"*) cat >"$db/\${args##* -d }"; ! fails restore ;;
  *) echo "unexpected: docker $args" >&2; exit 9 ;;
esac
`;

const restore = async (t, fail = "") => {
  const root = await mkdtemp(path.join(tmpdir(), "restore-db-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["bin", "stub/db", "compose"]) await mkdir(path.join(root, dir), { recursive: true });
  await writeFile(path.join(root, "compose", "compose.yaml"), "services: {}\n");
  await writeFile(path.join(root, "bin", "docker"), DOCKER, { mode: 0o755 });
  await writeFile(path.join(root, "stub", "db", LIVE), "original\n");
  const dump = path.join(root, "dump.sql.gz");
  await writeFile(dump, gzipSync("dump\n"));
  const result = spawnSync("bash", [script, dump], {
    encoding: "utf8",
    env: {
      PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
      COMPOSE_DIR: path.join(root, "compose"),
      STUB: path.join(root, "stub"),
      FAIL: fail,
    },
  });
  const { readdir } = await import("node:fs/promises");
  const databases = {};
  for (const name of await readdir(path.join(root, "stub", "db"))) {
    const kind = name.replace(/_\d{8}t\d{6}z$/, "");
    databases[kind] = (await readFile(path.join(root, "stub", "db", name), "utf8")).trim();
  }
  const calls = (await readFile(path.join(root, "stub", "calls"), "utf8")).trim().split("\n");
  return { ...result, databases, calls };
};

test("a restore keeps the original, migrates the restored database, then starts the writers", onLinux, async (t) => {
  const r = await restore(t);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.databases, {
    [LIVE]: "migrated dump",
    [`${LIVE}_before_restore`]: "original",
  });
  assert.deepEqual(r.calls, ["stop", "swap", "migrate", "start on migrated dump"]);
  assert.match(r.stdout, /kept as 'amnezia_panel_before_restore_/);
});

for (const step of ["stop", "create", "restore"]) {
  test(`a failed ${step} leaves the live database untouched and starts the writers`, onLinux, async (t) => {
    const r = await restore(t, step);
    assert.notEqual(r.status, 0);
    assert.deepEqual(r.databases, { [LIVE]: "original" });
    assert.deepEqual(r.calls, ["stop", "start on original"]);
  });
}

for (const step of ["swap", "swap-after-commit", "migrate"]) {
  test(`a failure at ${step} puts the original back before the writers start`, onLinux, async (t) => {
    const r = await restore(t, step);
    assert.notEqual(r.status, 0);
    assert.equal(r.databases[LIVE], "original");
    assert.equal(r.calls.at(-1), "start on original");
  });
}

for (const fail of ["migrate,swap-back", "migrate,query", "swap,query"]) {
  test(`the writers stay stopped when the original cannot be confirmed live (${fail})`, onLinux, async (t) => {
    const r = await restore(t, fail);
    assert.notEqual(r.status, 0);
    assert.equal(r.calls.some((call) => call.startsWith("start")), false);
    assert.match(r.stderr, /stay stopped/);
    assert.match(r.stderr, /amnezia_panel_before_restore_/);
    assert.ok(Object.values(r.databases).includes("original"), "the original data is never lost");
  });
}

// The case that failed before: the dump predates a table whose foreign key
// blocks dropping an older table's primary key.
const hasDocker =
  process.platform === "linux" && spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;
test(
  "an older dump restores over a newer schema (PostgreSQL 16)",
  { skip: hasDocker ? false : "needs Docker", timeout: 180_000 },
  async (t) => {
    const name = `restore-db-test-${process.pid}`;
    const docker = (args, input) => {
      const result = spawnSync("docker", args, { input, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    const root = await mkdtemp(path.join(tmpdir(), "restore-db-pg-"));
    t.after(async () => {
      spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
      await rm(root, { recursive: true, force: true });
    });
    docker([
      "run", "-d", "--name", name, "--network", "none",
      "-e", `POSTGRES_USER=${LIVE}`, "-e", "POSTGRES_PASSWORD=test", "postgres:16-alpine",
    ]);
    // Over TCP: the image's temporary first-start server listens on the socket only.
    let ready = false;
    for (let attempt = 0; attempt < 60 && !ready; attempt += 1) {
      ready = spawnSync("docker", ["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", LIVE]).status === 0;
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    assert.ok(ready, "PostgreSQL did not start");
    const psql = (sql, db = LIVE) =>
      docker(["exec", "-i", name, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", LIVE, "-d", db], sql);

    psql("CREATE TABLE nodes (id int PRIMARY KEY, name text); INSERT INTO nodes VALUES (1, 'old');");
    const dump = docker(["exec", name, "pg_dump", "-U", LIVE, "-d", LIVE, "--no-owner", "--clean", "--if-exists"]);
    psql("CREATE TABLE node_egress_ips (id int PRIMARY KEY, node_id int REFERENCES nodes (id)); UPDATE nodes SET name = 'new';");

    await mkdir(path.join(root, "bin"));
    await mkdir(path.join(root, "compose"));
    await writeFile(path.join(root, "compose", "compose.yaml"), "services: {}\n");
    await writeFile(path.join(root, "dump.sql.gz"), gzipSync(`${dump}\n`));
    const realDocker = spawnSync("sh", ["-c", "command -v docker"], { encoding: "utf8" }).stdout.trim();
    await writeFile(
      path.join(root, "bin", "docker"),
      `#!/usr/bin/env bash
shift 3 # compose -f <file>
case "$1" in
  exec) shift 3; exec "${realDocker}" exec -i "${name}" "$@" ;;
  *) exit 0 ;;
esac
`,
      { mode: 0o755 },
    );
    const result = spawnSync("bash", [script, path.join(root, "dump.sql.gz")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
        COMPOSE_DIR: path.join(root, "compose"),
        POSTGRES_USER: LIVE,
        POSTGRES_DB: LIVE,
      },
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(psql("SELECT name FROM nodes"), "old");
    assert.equal(psql("SELECT to_regclass('node_egress_ips') IS NULL"), "t");
    const kept = psql("SELECT datname FROM pg_database WHERE datname LIKE '%before_restore%'");
    assert.equal(psql("SELECT name FROM nodes", kept), "new");
  },
);
