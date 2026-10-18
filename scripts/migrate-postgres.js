import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { assertSupabaseTarget } from "../backend/supabaseTarget.js";
import { fileURLToPath } from "node:url";

const { Pool } = pg;
const migrationPath = fileURLToPath(new URL("../supabase/migrations/202610180001_initial_schema.sql", import.meta.url));

if (!process.argv.includes("--apply")) {
  console.error("Refusing to change a database without explicit confirmation. Re-run with --apply only for a new, empty Supabase project.");
  process.exitCode = 1;
} else if (!process.env.DATABASE_URL?.trim()) {
  console.error("DATABASE_URL must be configured in the local environment before applying the schema.");
  process.exitCode = 1;
} else if (!process.env.SUPABASE_PROJECT_REF?.trim()) {
  console.error("SUPABASE_PROJECT_REF must match the project you intend to initialize.");
  process.exitCode = 1;
} else {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10_000,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "converse-schema-migration",
  });

  try {
    assertSupabaseTarget(process.env.DATABASE_URL, process.env.SUPABASE_PROJECT_REF.trim());
    const migration = await readFile(migrationPath, "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(migration);
      await client.query("COMMIT");
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "Schema migration failed and rollback also failed.");
      }
      throw error;
    } finally {
      client.release();
    }
    console.log("PostgreSQL schema migration applied.");
  } catch (error) {
    console.error("PostgreSQL schema migration failed:", error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
