import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";

const { Pool } = pg;
const transactionContext = new AsyncLocalStorage();

function parseBigint(value) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new RangeError("PostgreSQL BIGINT value exceeds JavaScript's safe integer range.");
  return parsed;
}

function bindParameters(sql) {
  let result = "";
  let parameter = 0;
  let state = "normal";

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (state === "single") {
      result += char;
      if (char === "'" && next === "'") {
        result += next;
        index += 1;
      } else if (char === "'") {
        state = "normal";
      }
      continue;
    }
    if (state === "double") {
      result += char;
      if (char === '"' && next === '"') {
        result += next;
        index += 1;
      } else if (char === '"') {
        state = "normal";
      }
      continue;
    }
    if (state === "line-comment") {
      result += char;
      if (char === "\n") state = "normal";
      continue;
    }
    if (state === "block-comment") {
      result += char;
      if (char === "*" && next === "/") {
        result += next;
        index += 1;
        state = "normal";
      }
      continue;
    }

    if (char === "'") {
      state = "single";
      result += char;
    } else if (char === '"') {
      state = "double";
      result += char;
    } else if (char === "-" && next === "-") {
      state = "line-comment";
      result += "--";
      index += 1;
    } else if (char === "/" && next === "*") {
      state = "block-comment";
      result += "/*";
      index += 1;
    } else if (char === "?") {
      parameter += 1;
      result += `$${parameter}`;
    } else {
      result += char;
    }
  }

  return result;
}

export function translateSqliteSql(sql) {
  const ignoreConflict = /\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(sql);
  let translated = sql
    .replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, "INSERT INTO")
    .replace(
      /(?:([a-z_][a-z0-9_]*)\.)?username\s*=\s*(\$\d+)\s+COLLATE\s+NOCASE/gi,
      (_match, table = "", parameter) => `LOWER(${table ? `${table}.` : ""}username) = LOWER(${parameter})`,
    )
    .replace(/\bCOLLATE\s+NOCASE\b/gi, "");

  if (ignoreConflict) {
    translated = `${translated.trimEnd()} ON CONFLICT DO NOTHING`;
  }

  translated = translated
    .replace(
      /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+json_each\(p\.media_json\)\s+m\s+WHERE\s+json_extract\(m\.value,\s*'\$\.isVideo'\)\s*=\s*1\s*\)/gi,
      "EXISTS (SELECT 1 FROM jsonb_array_elements(p.media_json::jsonb) AS m(value) WHERE (m.value->>'isVideo')::boolean IS TRUE)",
    )
    .replace(
      /json_extract\(pref\.preferences_json,\s*'\$\.private_account'\)\s*=\s*1/gi,
      "(pref.preferences_json::jsonb->>'private_account')::boolean IS TRUE",
    )
    .replace(
      /COALESCE\(json_extract\(pref\.preferences_json,\s*'\$\.private_account'\),\s*0\)\s*!=\s*1/gi,
      "COALESCE((pref.preferences_json::jsonb->>'private_account')::boolean, FALSE) IS NOT TRUE",
    )
    .replace(
      /COALESCE\(json_extract\(pref\.preferences_json,\s*'\$\.private_account'\),\s*0\)/gi,
      "COALESCE((pref.preferences_json::jsonb->>'private_account')::boolean, FALSE)",
    )
    .replace(
      /json_extract\(c\.targeting_json,\s*'\$\.audience'\)/gi,
      "(c.targeting_json::jsonb->>'audience')",
    );

  return translated;
}

export function createPostgresDatabase({
  connectionString = process.env.DATABASE_URL,
  pool,
} = {}) {
  if (!pool && !connectionString) {
    throw new Error("DATABASE_URL must be configured before connecting to PostgreSQL.");
  }

  const poolSize = Number.parseInt(process.env.DATABASE_POOL_SIZE || "5", 10);
  if (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 20) {
    throw new Error("DATABASE_POOL_SIZE must be an integer between 1 and 20.");
  }

  const connectionPool = pool || new Pool({
    connectionString,
    max: poolSize,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: true },
    application_name: "converse-api",
    types: {
      getTypeParser(oid, format) {
        return oid === 20 ? parseBigint : pg.types.getTypeParser(oid, format);
      },
    },
  });

  async function query(text, values = []) {
    const client = transactionContext.getStore()?.client || connectionPool;
    return client.query(bindParameters(translateSqliteSql(text)), values);
  }

  return {
    prepare(text) {
      return {
        async get(...values) {
          const result = await query(text, values);
          return result.rows[0];
        },
        async all(...values) {
          const result = await query(text, values);
          return result.rows;
        },
        async run(...values) {
          const result = await query(text, values);
          return { changes: result.rowCount };
        },
      };
    },
    async exec(text) {
      return query(text);
    },
    async checkConnection() {
      await query("SELECT 1");
    },
    transaction(callback) {
      if (typeof callback !== "function") throw new TypeError("Transaction callback must be a function.");
      return async (...args) => {
        const existingContext = transactionContext.getStore();
        if (existingContext) {
          existingContext.savepoint += 1;
          const savepoint = `converse_nested_${existingContext.savepoint}`;
          await existingContext.client.query(`SAVEPOINT ${savepoint}`);
          try {
            const value = await callback(...args);
            await existingContext.client.query(`RELEASE SAVEPOINT ${savepoint}`);
            return value;
          } catch (error) {
            try {
              await existingContext.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
              await existingContext.client.query(`RELEASE SAVEPOINT ${savepoint}`);
            } catch (rollbackError) {
              throw new AggregateError([error, rollbackError], "Nested transaction failed and its savepoint could not be rolled back.");
            }
            throw error;
          }
        }

        const client = await connectionPool.connect();
        try {
          await client.query("BEGIN");
          const value = await transactionContext.run({ client, savepoint: 0 }, () => callback(...args));
          await client.query("COMMIT");
          return value;
        } catch (error) {
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], "Transaction failed and rollback also failed.");
          }
          throw error;
        } finally {
          client.release();
        }
      };
    },
    async close() {
      if (typeof connectionPool.end === "function") await connectionPool.end();
    },
  };
}

export { bindParameters, parseBigint };
