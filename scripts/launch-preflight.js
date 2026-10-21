import "dotenv/config";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { assertSupabaseTarget } from "../backend/supabaseTarget.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function configured(env, key) {
  return Boolean(env[key]?.trim());
}

export function checkLaunchReadiness(env = process.env, options = {}) {
  const errors = [];
  const warnings = [];
  const frontendBuilt = options.frontendBuilt ?? existsSync(resolve(root, "dist", "index.html"));
  const addMissing = (key, purpose) => {
    if (!configured(env, key)) errors.push(`${key} is required ${purpose}.`);
  };

  if (env.NODE_ENV !== "production") errors.push("Set NODE_ENV=production for a release deployment.");
  if (!frontendBuilt) errors.push("Production frontend is missing; run npm run build.");

  addMissing("DATABASE_URL", "for production PostgreSQL");
  addMissing("SUPABASE_PROJECT_REF", "to verify the production database target");
  if (configured(env, "DATABASE_URL") && configured(env, "SUPABASE_PROJECT_REF")) {
    try {
      assertSupabaseTarget(env.DATABASE_URL.trim(), env.SUPABASE_PROJECT_REF.trim());
    } catch (error) {
      errors.push(error.message);
    }
  }

  addMissing("PUBLIC_ORIGIN", "for HTTPS, passkeys, and origin validation");
  if (configured(env, "PUBLIC_ORIGIN")) {
    try {
      const origin = new URL(env.PUBLIC_ORIGIN.trim());
      if (origin.protocol !== "https:" || origin.origin !== env.PUBLIC_ORIGIN.trim()) {
        errors.push("PUBLIC_ORIGIN must be an exact HTTPS origin without a path or trailing slash.");
      }
    } catch {
      errors.push("PUBLIC_ORIGIN must be a valid HTTPS origin.");
    }
  }

  for (const key of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]) {
    addMissing(key, "for shared production rate limits");
  }
  if (configured(env, "UPSTASH_REDIS_REST_URL")) {
    try {
      if (new URL(env.UPSTASH_REDIS_REST_URL.trim()).protocol !== "https:") {
        errors.push("UPSTASH_REDIS_REST_URL must use HTTPS.");
      }
    } catch {
      errors.push("UPSTASH_REDIS_REST_URL must be a valid HTTPS URL.");
    }
  }

  for (const key of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_STORAGE_BUCKET"]) {
    addMissing(key, "for production media storage");
  }
  if (configured(env, "SUPABASE_URL") && configured(env, "SUPABASE_PROJECT_REF")) {
    try {
      const storageUrl = new URL(env.SUPABASE_URL.trim());
      if (storageUrl.protocol !== "https:" ||
        storageUrl.hostname !== `${env.SUPABASE_PROJECT_REF.trim()}.supabase.co`) {
        errors.push("SUPABASE_URL must use HTTPS and target SUPABASE_PROJECT_REF.");
      }
    } catch {
      errors.push("SUPABASE_URL must be a valid HTTPS URL.");
    }
  }

  addMissing("GROQ_API_KEY", "to enable Martin AI chat");
  const hasCloudflareAccount = configured(env, "CLOUDFLARE_ACCOUNT_ID");
  const hasCloudflareToken = configured(env, "CLOUDFLARE_API_TOKEN");
  const hasOpenAiKey = configured(env, "OPENAI_API_KEY");
  if (!hasOpenAiKey && !(hasCloudflareAccount && hasCloudflareToken)) {
    errors.push("Configure OPENAI_API_KEY or both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for image generation.");
  }
  if (hasCloudflareAccount !== hasCloudflareToken) {
    warnings.push("Cloudflare image generation is only enabled when both Cloudflare variables are configured.");
  }

  if (!configured(env, "REPLICATE_API_TOKEN") || !configured(env, "REPLICATE_VIDEO_MODEL")) {
    warnings.push("Video generation is unavailable until REPLICATE_API_TOKEN and REPLICATE_VIDEO_MODEL are configured.");
  }
  if (!configured(env, "GOOGLE_CLIENT_ID") || !configured(env, "GOOGLE_CLIENT_SECRET")) {
    warnings.push("Google sign-in is unavailable until both Google OAuth credentials are configured.");
  }
  if (!configured(env, "APPLE_CLIENT_ID") || !configured(env, "APPLE_TEAM_ID") ||
    !configured(env, "APPLE_KEY_ID") || !configured(env, "APPLE_PRIVATE_KEY")) {
    warnings.push("Apple sign-in is unavailable until all Apple OAuth credentials are configured.");
  }

  warnings.push("Provider credentials are only checked for presence; verify model access, billing/quota, and live generation in provider accounts.");
  warnings.push("Verify live PostgreSQL and storage access, migrations, backup/restore, and account deletion on the deployed service.");
  warnings.push("The in-app terms and privacy notice are drafts; obtain legal review and publish operator, jurisdiction, retention, rights, and support details before public launch.");
  warnings.push("Review hosting/database plans, monitoring, incident response, and capacity for the intended public traffic.");

  return { errors, warnings };
}

function printResults({ errors, warnings }) {
  if (errors.length === 0) console.log("Configured release checks: PASS");
  else {
    console.error("Configured release checks: BLOCKED");
    for (const error of errors) console.error(`BLOCKER: ${error}`);
  }
  for (const warning of warnings) console.warn(`MANUAL CHECK: ${warning}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const result = checkLaunchReadiness();
  printResults(result);
  if (result.errors.length > 0 || result.warnings.length > 0) process.exitCode = 1;
}
