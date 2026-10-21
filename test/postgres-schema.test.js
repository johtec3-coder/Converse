import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("../supabase/migrations/202610180001_initial_schema.sql", import.meta.url);
const chatMediaMigrationUrl = new URL("../supabase/migrations/202610210001_chat_media_actions.sql", import.meta.url);
const profileViewsMigrationUrl = new URL("../supabase/migrations/202610210002_profile_view_notifications.sql", import.meta.url);

test("Supabase schema migration creates all tables before their foreign-key dependents", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  const tables = new Map();
  const tablePattern = /CREATE TABLE\s+"?([a-z_][a-z0-9_]*)"?\s*\(([\s\S]*?)\);/gi;
  for (const match of sql.matchAll(tablePattern)) {
    tables.set(match[1].toLowerCase(), { position: match.index, body: match[2] });
  }

  assert.equal(tables.size, 57);
  assert.ok(tables.has("users"));
  assert.ok(tables.has("posts"));
  assert.ok(tables.has("verification_subscriptions"));

  for (const [name, table] of tables) {
    for (const reference of table.body.matchAll(/\bREFERENCES\s+"?([a-z_][a-z0-9_]*)"?\s*\(/gi)) {
      const dependency = tables.get(reference[1].toLowerCase());
      assert.ok(dependency, `${name} references missing table ${reference[1]}`);
      assert.ok(dependency.position < table.position, `${name} must be created after ${reference[1]}`);
    }
  }
});

test("Supabase schema migration is PostgreSQL SQL and contains no account data", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.equal((sql.match(/CREATE (?:UNIQUE )?INDEX\b/gi) || []).length, 30);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS citext/);
  assert.match(sql, /username CITEXT NOT NULL UNIQUE/);
  assert.doesNotMatch(sql, /\b(?:AUTOINCREMENT|PRAGMA|sqlite_master|INSERT OR IGNORE)\b/i);
  assert.doesNotMatch(sql, /\bINSERT\s+INTO\s+users\b/i);
  assert.match(sql, /INSERT INTO creator_settings \(id, updated_at\)/i);
  assert.match(sql, /INSERT INTO gift_catalog \(id, name, emoji, coin_value, animation\)/i);
  assert.match(sql, /INSERT INTO promotion_settings \(id\) VALUES \(1\)/i);
});

test("Supabase schema migration enables row-level security on every app table", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  const tables = [...sql.matchAll(/CREATE TABLE\s+"?([a-z_][a-z0-9_]*)"?\s*\(/gi)]
    .map((match) => match[1].toLowerCase());
  const securedTables = new Set(
    [...sql.matchAll(/ALTER TABLE public\.([a-z_][a-z0-9_]*) ENABLE ROW LEVEL SECURITY;/gi)]
      .map((match) => match[1].toLowerCase()),
  );

  assert.equal(securedTables.size, tables.length);
  for (const table of tables) assert.ok(securedTables.has(table), `${table} must have RLS enabled`);
});

test("chat media actions migration adds private tables to an initialized Supabase project", async () => {
  const sql = await readFile(chatMediaMigrationUrl, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.non_direct_message_hidden/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.saved_media/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS saved_media_user_created/i);
  assert.match(sql, /ALTER TABLE public\.non_direct_message_hidden ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /ALTER TABLE public\.saved_media ENABLE ROW LEVEL SECURITY/i);
});

test("profile-view notifications migration adds a private table to an initialized Supabase project", async () => {
  const sql = await readFile(profileViewsMigrationUrl, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.profile_views/i);
  assert.match(sql, /PRIMARY KEY \(profile_user_id, viewer_user_id\)/i);
  assert.match(sql, /ALTER TABLE public\.profile_views ENABLE ROW LEVEL SECURITY/i);
});
