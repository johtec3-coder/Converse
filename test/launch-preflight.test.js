import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLaunchReadiness } from "../scripts/launch-preflight.js";

const projectRef = "abcdefghijklmnopqrst";
const productionEnv = {
  NODE_ENV: "production",
  DATABASE_URL: `postgresql://postgres@db.${projectRef}.supabase.co:5432/postgres`,
  SUPABASE_PROJECT_REF: projectRef,
  PUBLIC_ORIGIN: "https://converse.example.test",
  UPSTASH_REDIS_REST_URL: "https://redis.example.test",
  UPSTASH_REDIS_REST_TOKEN: "test-token",
  SUPABASE_URL: `https://${projectRef}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
  SUPABASE_STORAGE_BUCKET: "converse-media",
  GROQ_API_KEY: "test-groq-key",
  OPENAI_API_KEY: "test-openai-key",
};

test("launch preflight accepts configured release infrastructure and reports external checks", () => {
  const result = checkLaunchReadiness(productionEnv, { frontendBuilt: true });

  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some((warning) => warning.includes("model access, billing/quota")));
  assert.ok(result.warnings.some((warning) => warning.includes("legal review")));
});

test("launch preflight identifies missing production settings without revealing values", () => {
  const result = checkLaunchReadiness({ NODE_ENV: "development" }, { frontendBuilt: false });

  assert.ok(result.errors.some((error) => error.includes("NODE_ENV=production")));
  assert.ok(result.errors.some((error) => error.includes("DATABASE_URL")));
  assert.ok(result.errors.some((error) => error.includes("SUPABASE_SERVICE_ROLE_KEY")));
  assert.ok(result.errors.some((error) => error.includes("OPENAI_API_KEY")));
});

test("launch preflight rejects mismatched database and storage project targets", () => {
  const result = checkLaunchReadiness({
    ...productionEnv,
    DATABASE_URL: "postgresql://postgres@db.zzzzzzzzzzzzzzzzzzzz.supabase.co:5432/postgres",
    SUPABASE_URL: "https://otherprojectref123456789.supabase.co",
    PUBLIC_ORIGIN: "https://converse.example.test/path",
  }, { frontendBuilt: true });

  assert.ok(result.errors.some((error) => error.includes("does not point to SUPABASE_PROJECT_REF")));
  assert.ok(result.errors.some((error) => error.includes("SUPABASE_URL must use HTTPS and target")));
  assert.ok(result.errors.some((error) => error.includes("exact HTTPS origin")));
});
