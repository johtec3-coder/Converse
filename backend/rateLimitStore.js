import { Redis } from "@upstash/redis";

const incrementScript = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
return { count, redis.call("PTTL", KEYS[1]) }
`;

export function createUpstashRateLimitStores({
  url = process.env.UPSTASH_REDIS_REST_URL,
  token = process.env.UPSTASH_REDIS_REST_TOKEN,
  redis = url && token ? new Redis({ url, token }) : null,
  prefix = "converse:rate-limit",
} = {}) {
  if (!redis) throw new Error("UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are required for shared rate limiting.");

  return (namespace) => {
    let windowMs;
    const keyFor = (key) => `${prefix}:${namespace}:${key}`;
    return {
      init(options) {
        windowMs = options.windowMs;
      },
      async increment(key) {
        const [totalHits, timeToExpire] = await redis.eval(incrementScript, [keyFor(key)], [String(windowMs)]);
        const ttl = Math.max(0, Number(timeToExpire));
        return { totalHits: Number(totalHits), resetTime: new Date(Date.now() + ttl) };
      },
      async decrement(key) {
        const redisKey = keyFor(key);
        const remaining = await redis.decr(redisKey);
        if (remaining <= 0) await redis.del(redisKey);
      },
      async resetKey(key) {
        await redis.del(keyFor(key));
      },
    };
  };
}
