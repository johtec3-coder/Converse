import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { bindParameters, createPostgresDatabase, parseBigint } from "../backend/postgres.js";
import { insertStatement, migrationTableOrder } from "../scripts/migrate-sqlite-data.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

function createPool() {
  const queries = [];
  let releases = 0;
  const client = {
    async query(text, values) {
      queries.push({ text, values });
      if (text.startsWith("SELECT")) {
        return { rows: [{ id: "row-1" }, { id: "row-2" }], rowCount: 2 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {
      releases += 1;
    },
  };

  return {
    queries,
    get releases() { return releases; },
    async query(text, values) {
      return client.query(text, values);
    },
    async connect() {
      return client;
    },
    async end() {},
  };
}

test("PostgreSQL parameter binding leaves SQL strings, identifiers, and comments intact", () => {
  assert.equal(
    bindParameters("SELECT ?, '?', \"?\", ? -- ?\n/* ? */ AND value = '?'"),
    "SELECT $1, '?', \"?\", $2 -- ?\n/* ? */ AND value = '?'",
  );
});

test("PostgreSQL prepared query methods map rows and change counts", async () => {
  const pool = createPool();
  const db = createPostgresDatabase({ pool });
  const statement = db.prepare("SELECT * FROM users WHERE id = ?");

  assert.deepEqual(await statement.get("user-1"), { id: "row-1" });
  assert.deepEqual(await statement.all("user-1"), [{ id: "row-1" }, { id: "row-2" }]);
  assert.deepEqual(await db.prepare("DELETE FROM users WHERE id = ?").run("user-1"), { changes: 1 });
  assert.deepEqual(pool.queries.map(({ text }) => text), [
    "SELECT * FROM users WHERE id = $1",
    "SELECT * FROM users WHERE id = $1",
    "DELETE FROM users WHERE id = $1",
  ]);
  assert.deepEqual(pool.queries[0].values, ["user-1"]);
});

test("PostgreSQL transaction scopes nested queries and commits atomically", async () => {
  const pool = createPool();
  const db = createPostgresDatabase({ pool });
  const transaction = db.transaction(async () => {
    await db.prepare("INSERT INTO parent (id) VALUES (?)").run("p1");
    await db.transaction(async () => {
      await db.prepare("INSERT INTO child (id) VALUES (?)").run("c1");
    })();
  });

  await transaction();
  assert.deepEqual(pool.queries.map(({ text }) => text), [
    "BEGIN",
    "INSERT INTO parent (id) VALUES ($1)",
    "SAVEPOINT converse_nested_1",
    "INSERT INTO child (id) VALUES ($1)",
    "RELEASE SAVEPOINT converse_nested_1",
    "COMMIT",
  ]);
  assert.equal(pool.releases, 1);
});

test("PostgreSQL transaction rolls back and releases the client after an error", async () => {
  const pool = createPool();
  const db = createPostgresDatabase({ pool });
  const failure = new Error("write failed");
  const transaction = db.transaction(async () => {
    await db.prepare("INSERT INTO users (id) VALUES (?)").run("user-1");
    throw failure;
  });

  await assert.rejects(transaction(), (error) => error === failure);
  assert.equal(pool.queries.at(-1).text, "ROLLBACK");
  assert.equal(pool.releases, 1);
});

test("PostgreSQL database requires a configured connection string", () => {
  assert.throws(
    () => createPostgresDatabase({ connectionString: "" }),
    /DATABASE_URL must be configured/,
  );
});

test("PostgreSQL BIGINT values stay numeric without silent precision loss", () => {
  assert.equal(parseBigint("1781744350123"), 1781744350123);
  assert.throws(() => parseBigint("9007199254740992"), /safe integer range/);
});

test("PostgreSQL schema migration refuses to run without explicit confirmation", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/migrate-postgres.js"],
    { cwd: projectRoot, encoding: "utf8" },
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to change a database without explicit confirmation/);
});

test("SQLite data migration refuses to run without explicit confirmation", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/migrate-sqlite-data.js"],
    { cwd: projectRoot, encoding: "utf8" },
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to copy account data/);
});

test("data migration preserves safe identifiers and only overwrites known seed tables", () => {
  assert.equal(
    insertStatement("users", ["id", "display_name"]),
    'INSERT INTO public."users" ("id", "display_name") VALUES ($1, $2)',
  );
  assert.match(insertStatement("gift_catalog", ["id", "name"]), /ON CONFLICT DO UPDATE SET/);
  assert.doesNotMatch(insertStatement("users", ["id", "display_name"]), /ON CONFLICT/);
  assert.deepEqual(migrationTableOrder(
    'CREATE TABLE users (id TEXT); CREATE TABLE "posts" (id TEXT);',
  ), ["users", "posts"]);
});
