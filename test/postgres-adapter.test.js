import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { openDatabase } from "../backend/database.js";
import { bindParameters, createPostgresDatabase, parseBigint, translateSqliteSql } from "../backend/postgres.js";
import { externalizeMediaRow, insertStatement, migrateSqliteData, migrationTableOrder } from "../scripts/migrate-sqlite-data.js";
import { assertSupabaseTarget } from "../backend/supabaseTarget.js";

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

test("PostgreSQL compatibility translation handles SQLite conflict and JSON syntax", () => {
  assert.equal(
    translateSqliteSql("INSERT OR IGNORE INTO likes (user_id, post_id) VALUES (?, ?)"),
    "INSERT INTO likes (user_id, post_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
  );
  assert.equal(
    translateSqliteSql("INSERT OR IGNORE INTO message_hidden (message_id, user_id) SELECT id, ? FROM messages WHERE conversation_id = ?"),
    "INSERT INTO message_hidden (message_id, user_id) SELECT id, ? FROM messages WHERE conversation_id = ? ON CONFLICT DO NOTHING",
  );
  assert.equal(
    translateSqliteSql("SELECT id FROM users WHERE username = $1 COLLATE NOCASE"),
    "SELECT id FROM users WHERE LOWER(username) = LOWER($1)",
  );
  assert.equal(
    translateSqliteSql("SELECT COALESCE(json_extract(pref.preferences_json, '$.private_account'), 0) != 1"),
    "SELECT COALESCE((pref.preferences_json::jsonb->>'private_account')::boolean, FALSE) IS NOT TRUE",
  );
  assert.equal(
    translateSqliteSql("EXISTS (SELECT 1 FROM json_each(p.media_json) m WHERE json_extract(m.value, '$.isVideo') = 1)"),
    "EXISTS (SELECT 1 FROM jsonb_array_elements(p.media_json::jsonb) AS m(value) WHERE (m.value->>'isVideo')::boolean IS TRUE)",
  );
  assert.equal(
    translateSqliteSql("UPDATE users SET username = $1 WHERE id = $2"),
    "UPDATE users SET username = $1 WHERE id = $2",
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

test("media externalization uses the owning account and stable keys for retryable migration", async () => {
  const source = openDatabase(":memory:");
  const userId = "11111111-1111-4111-8111-111111111111";
  const conversationId = "22222222-2222-4222-8222-222222222222";
  source.prepare(`
    INSERT INTO users (id, identifier, username, password_hash, display_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, "media-owner@example.test", "media-owner", "hash", "Media Owner", Date.now());
  source.prepare(`
    INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at)
    VALUES (?, ?, 'Media test', ?, ?)
  `).run(conversationId, userId, Date.now(), Date.now());

  const uploaded = [];
  const storage = {
    async persist(value, ownerId, options) {
      uploaded.push({ ownerId, options });
      return { __converse_storage_object: `${ownerId}/${options.keyPrefix}/0.png`, contentType: "image/png" };
    },
  };
  try {
    const post = await externalizeMediaRow("posts", {
      id: "33333333-3333-4333-8333-333333333333",
      user_id: userId,
      media_json: '[{"url":"data:image/png;base64,AA=="}]',
      sound_json: null,
    }, source, storage);
    const attachments = await externalizeMediaRow("ai_messages", {
      id: "44444444-4444-4444-8444-444444444444",
      conversation_id: conversationId,
      attachments_json: '[{"dataUrl":"data:image/png;base64,AA=="}]',
    }, source, storage);

    assert.equal(uploaded.length, 2);
    assert.deepEqual(uploaded.map(({ ownerId: uploadedOwner }) => uploadedOwner), [userId, userId]);
    assert.match(uploaded[0].options.keyPrefix, /^[a-f0-9]{64}$/);
    assert.match(uploaded[1].options.keyPrefix, /^[a-f0-9]{64}$/);
    assert.match(post.media_json, /__converse_storage_object/);
    assert.match(attachments.attachments_json, /__converse_storage_object/);
  } finally {
    source.close();
  }
});

test("database migration only accepts the intended Supabase PostgreSQL project", () => {
  const projectRef = "bjgzulcbztyibnluxsdz";

  assert.doesNotThrow(() => assertSupabaseTarget(
    `postgresql://postgres:secret@db.${projectRef}.supabase.co:5432/postgres`,
    projectRef,
  ));
  assert.doesNotThrow(() => assertSupabaseTarget(
    `postgresql://postgres.${projectRef}:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres`,
    projectRef,
  ));
  assert.throws(
    () => assertSupabaseTarget("postgresql://postgres:secret@db.otherproject.supabase.co:5432/postgres", projectRef),
    /does not point to SUPABASE_PROJECT_REF/,
  );
  assert.throws(
    () => assertSupabaseTarget("postgresql://postgres:secret@localhost:5432/postgres", projectRef),
    /does not point to SUPABASE_PROJECT_REF/,
  );
});

test("SQLite data migration snapshots, copies, and verifies rows transactionally", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "converse-data-migration-test-"));
  const sourcePath = resolve(directory, "source.sqlite");
  const source = openDatabase(sourcePath);
  source.close();

  const seedTables = new Set(["creator_settings", "gift_catalog", "promotion_settings"]);
  const counts = new Map([
    ["creator_settings", 1],
    ["gift_catalog", 4],
    ["promotion_settings", 1],
  ]);
  let transactionStarted = false;
  let transactionCommitted = false;
  let released = false;
  const client = {
    async query(sql) {
      if (sql === "BEGIN") transactionStarted = true;
      if (sql === "COMMIT") transactionCommitted = true;
      if (sql.startsWith('SELECT COUNT(*)::bigint AS count FROM public."')) {
        const table = sql.match(/public\."([^"]+)"/)[1];
        return { rows: [{ count: counts.get(table) || 0 }] };
      }
      const insertedTable = sql.match(/^INSERT INTO public\."([^"]+)"/)?.[1];
      if (insertedTable && !seedTables.has(insertedTable)) {
        counts.set(insertedTable, (counts.get(insertedTable) || 0) + 1);
      }
      return { rows: [], rowCount: 1 };
    },
    release() { released = true; },
  };
  const pool = { async connect() { return client; } };

  try {
    const result = await migrateSqliteData({
      sourcePath,
      pool,
      confirmTarget: true,
      logger: { log() {} },
    });

    assert.deepEqual(result, { tableCount: 57, totalRows: 6 });
    assert.equal(transactionStarted, true);
    assert.equal(transactionCommitted, true);
    assert.equal(released, true);
    assert.equal(counts.get("gift_catalog"), 4);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
