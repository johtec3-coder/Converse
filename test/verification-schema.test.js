import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../backend/database.js";

test("migrates legacy verification subscriptions without losing active periods", () => {
  const directory = mkdtempSync(join(tmpdir(), "converse-verification-schema-"));
  const databasePath = join(directory, "legacy.sqlite");
  let db;
  try {
    db = openDatabase(databasePath);
    db.prepare(`
      INSERT INTO users (id, identifier, username, password_hash, display_name, created_at)
      VALUES ('user-1', 'owner@example.test', 'owner', 'hash', 'Owner', 1)
    `).run();
    db.prepare(`
      INSERT INTO verification_payments (id, user_id, reference, amount_minor, currency, created_at)
      VALUES ('payment-1', 'user-1', 'payment-ref', 2500, 'NGN', 1)
    `).run();
    db.prepare(`
      INSERT INTO verification_subscriptions (id, user_id, payment_id, status, starts_at, expires_at)
      VALUES ('subscription-1', 'user-1', 'payment-1', 'active', 1, 2)
    `).run();
    db.pragma("foreign_keys = OFF");
    db.exec(`
      DROP TABLE verification_renewals;
      DROP TABLE verification_audit_log;
      DROP TABLE verification_subscriptions;
      CREATE TABLE verification_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        payment_id TEXT NOT NULL UNIQUE REFERENCES verification_payments(id),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','expired','refunded')),
        starts_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        cancelled_at INTEGER
      );
      CREATE INDEX verification_subscriptions_active ON verification_subscriptions(user_id, status, expires_at DESC);
      INSERT INTO verification_subscriptions (id, user_id, payment_id, status, starts_at, expires_at)
      VALUES ('subscription-1', 'user-1', 'payment-1', 'active', 1, 2);
    `);
    db.pragma("foreign_keys = ON");
    db.close();
    db = openDatabase(databasePath);

    const subscription = db.prepare("SELECT * FROM verification_subscriptions WHERE id = 'subscription-1'").get();
    assert.equal(subscription.status, "active");
    assert.equal(subscription.expires_at, 2);
    assert.equal(subscription.cancel_at_period_end, 0);
    assert.equal(subscription.provider_code, null);
    assert.equal(subscription.renewal_failed_at, null);
    db.prepare("UPDATE verification_subscriptions SET status = 'revoked' WHERE id = 'subscription-1'").run();
    assert.deepEqual(db.pragma("foreign_key_check"), []);
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
