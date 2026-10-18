import "dotenv/config";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { openDatabase } from "../backend/database.js";
import { assertSupabaseTarget } from "../backend/supabaseTarget.js";

const { Pool } = pg;
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationPath = resolve(projectRoot, "supabase/migrations/202610180001_initial_schema.sql");
const seedTables = new Set(["creator_settings", "gift_catalog", "promotion_settings"]);

export function migrationTableOrder(schemaSql) {
  return [...schemaSql.matchAll(/CREATE TABLE\s+"?([a-z_][a-z0-9_]*)"?\s*\(/gi)]
    .map((match) => match[1].toLowerCase());
}

export function insertStatement(table, columns, parameterOffset = 0) {
  const quote = (identifier) => `"${identifier.replaceAll('"', '""')}"`;
  const names = columns.map(quote).join(", ");
  const values = columns.map((_, index) => `$${parameterOffset + index + 1}`).join(", ");
  const conflict = seedTables.has(table)
    ? ` ON CONFLICT DO UPDATE SET ${columns.map((column) => `${quote(column)} = EXCLUDED.${quote(column)}`).join(", ")}`
    : "";
  return `INSERT INTO public.${quote(table)} (${names}) VALUES (${values})${conflict}`;
}

async function sqliteSnapshot(sourcePath) {
  const directory = await mkdtemp(resolve(tmpdir(), "converse-migration-"));
  const snapshotPath = resolve(directory, "converse-snapshot.sqlite");
  let db;
  try {
    db = openDatabase(sourcePath);
    await db.backup(snapshotPath);
    db.close();
    db = null;
    return { directory, snapshotPath };
  } catch (error) {
    db?.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function readSchema() {
  return readFile(migrationPath, "utf8");
}

async function targetTableCounts(client, tableOrder) {
  const counts = new Map();
  for (const table of tableOrder) {
    const result = await client.query(`SELECT COUNT(*)::bigint AS count FROM public."${table}"`);
    counts.set(table, Number(result.rows[0].count));
  }
  return counts;
}

export async function migrateSqliteData({
  sourcePath = process.env.DATABASE_PATH || "backend/data/converse.sqlite",
  pool,
  confirmTarget = false,
  schemaSql,
  logger = console,
} = {}) {
  if (!confirmTarget) {
    throw new Error("Refusing to copy account data without explicit target confirmation.");
  }
  if (!pool) throw new Error("A PostgreSQL connection pool is required.");
  if (sourcePath === ":memory:" || !existsSync(resolve(sourcePath))) {
    throw new Error("The source SQLite database file does not exist.");
  }

  const tables = migrationTableOrder(schemaSql ?? await readSchema());
  if (tables.length !== 53) throw new Error(`Expected 53 application tables in the schema; found ${tables.length}.`);

  const { directory, snapshotPath } = await sqliteSnapshot(sourcePath);
  let source;
  const client = await pool.connect();

  try {
    source = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(1701668206, 1)");

    const targetCounts = await targetTableCounts(client, tables);
    const occupied = [...targetCounts].filter(([table, count]) => count > 0 && !seedTables.has(table));
    if (occupied.length) {
      throw new Error(`Target database is not empty; refusing to mix accounts. Occupied tables: ${occupied.map(([table]) => table).join(", ")}`);
    }

    const sourceNames = source.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    ).all().map(({ name }) => name);
    if (sourceNames.length !== tables.length || tables.some((table) => !sourceNames.includes(table))) {
      throw new Error("The local SQLite database schema does not match the checked-in PostgreSQL schema.");
    }

    const expectedCounts = new Map();
    let totalRows = 0;
    for (const table of tables) {
      const columns = source.pragma(`table_info("${table.replaceAll('"', '""')}")`).map(({ name }) => name);
      if (!columns.length) throw new Error(`Could not read SQLite columns for ${table}.`);
      const rows = source.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all();
      expectedCounts.set(table, rows.length);
      totalRows += rows.length;
      const statement = insertStatement(table, columns);
      for (const row of rows) {
        await client.query(statement, columns.map((column) => row[column]));
      }
      logger.log(`Copied ${rows.length} rows from ${table}.`);
    }

    const finalCounts = await targetTableCounts(client, tables);
    const mismatches = tables.filter((table) => finalCounts.get(table) !== expectedCounts.get(table));
    if (mismatches.length) {
      throw new Error(`Row count verification failed for: ${mismatches.join(", ")}.`);
    }

    await client.query("COMMIT");
    logger.log(`Verified ${totalRows} rows across ${tables.length} tables. The original SQLite database was not changed.`);
    return { tableCount: tables.length, totalRows };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "SQLite data migration failed and rollback also failed.");
    }
    throw error;
  } finally {
    source?.close();
    client.release();
    await rm(directory, { recursive: true, force: true });
  }
}

async function main() {
  if (!process.argv.includes("--apply") || !process.argv.includes("--confirm-target")) {
    throw new Error("Refusing to copy account data. Review your destination, then explicitly run with --apply --confirm-target.");
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Set DATABASE_URL locally before copying account data; never paste it into chat or commit it.");
  }
  if (!process.env.SUPABASE_PROJECT_REF?.trim()) {
    throw new Error("Set SUPABASE_PROJECT_REF to the intended project before copying account data.");
  }
  assertSupabaseTarget(process.env.DATABASE_URL, process.env.SUPABASE_PROJECT_REF.trim());

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10_000,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "converse-data-migration",
  });

  try {
    const result = await migrateSqliteData({
      pool,
      confirmTarget: true,
      logger: console,
    });
    console.log(`Migration finished: ${result.totalRows} rows copied across ${result.tableCount} tables.`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const migrationId = randomUUID();
  try {
    await main();
  } catch (error) {
    console.error(`Data migration ${migrationId} failed: ${error.message}`);
    process.exitCode = 1;
  }
}
