import assert from "node:assert/strict";
import { test } from "node:test";
import { createUpstashRateLimitStores } from "../backend/rateLimitStore.js";

class FakeRedis {
  counters = new Map();

  async eval(_script, [key], [windowMs]) {
    const current = this.counters.get(key);
    const totalHits = (current?.totalHits || 0) + 1;
    this.counters.set(key, {
      totalHits,
      expiresAt: current?.expiresAt || Date.now() + Number(windowMs),
    });
    return [totalHits, this.counters.get(key).expiresAt - Date.now()];
  }

  async decr(key) {
    const entry = this.counters.get(key);
    if (!entry) return -1;
    entry.totalHits -= 1;
    return entry.totalHits;
  }

  async del(key) {
    this.counters.delete(key);
  }
}

test("Upstash-backed rate-limit stores share counters across instances and isolate namespaces", async () => {
  const redis = new FakeRedis();
  const factory = createUpstashRateLimitStores({ redis });
  const firstInstance = factory("auth");
  const secondInstance = factory("auth");
  const socialLimiter = factory("social");
  firstInstance.init({ windowMs: 60_000 });
  secondInstance.init({ windowMs: 60_000 });
  socialLimiter.init({ windowMs: 60_000 });

  assert.equal((await firstInstance.increment("client")).totalHits, 1);
  assert.equal((await secondInstance.increment("client")).totalHits, 2);
  assert.equal((await socialLimiter.increment("client")).totalHits, 1);

  await secondInstance.decrement("client");
  assert.equal((await firstInstance.increment("client")).totalHits, 2);
  await firstInstance.resetKey("client");
  assert.equal((await secondInstance.increment("client")).totalHits, 1);
});

test("shared limiter configuration requires credentials", () => {
  assert.throws(
    () => createUpstashRateLimitStores({ url: "https://redis.example.test" }),
    /UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN/,
  );
});
