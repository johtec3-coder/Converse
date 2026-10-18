export function assertSupabaseTarget(connectionString, projectRef) {
  if (!/^[a-z0-9]{20}$/.test(projectRef || "")) {
    throw new Error("SUPABASE_PROJECT_REF must be the 20-character project reference shown in the Supabase dashboard URL.");
  }

  let target;
  try {
    target = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  if (!["postgres:", "postgresql:"].includes(target.protocol)) {
    throw new Error("DATABASE_URL must use PostgreSQL.");
  }

  const username = decodeURIComponent(target.username);
  const directHost = target.hostname === `db.${projectRef}.supabase.co`;
  const pooledHost = target.hostname.endsWith(".pooler.supabase.com") &&
    (username === `postgres.${projectRef}` || username.endsWith(`.${projectRef}`));
  if (!directHost && !pooledHost) {
    throw new Error("DATABASE_URL does not point to SUPABASE_PROJECT_REF; refusing to access a different database.");
  }
}
