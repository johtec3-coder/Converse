import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createApp } from "../backend/app.js";
import { MEDIA_FILTERS } from "../src/mediaFilterCatalog.js";

const app = createApp({ databasePath: ":memory:" });
let server;
let baseUrl;

test("API selects PostgreSQL persistence when DATABASE_URL is configured", async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgresql://staging.example.invalid/converse";
  let postgresApp;
  try {
    postgresApp = createApp();
    assert.equal(postgresApp.locals.database.raw, undefined);
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
  await postgresApp.locals.database.close();
});

test("production startup refuses to fall back to local SQLite", () => {
  const envNames = ["NODE_ENV", "DATABASE_URL", "SUPABASE_PROJECT_REF", "PUBLIC_ORIGIN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"];
  const previous = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  try {
    process.env.NODE_ENV = "production";
    for (const name of envNames.slice(1)) delete process.env[name];
    assert.throws(() => createApp(), /DATABASE_URL must be configured for production/);
  } finally {
    for (const name of envNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

before(async () => {

test("production startup requires Supabase Storage configuration", () => {
  const names = [
    "NODE_ENV", "DATABASE_URL", "SUPABASE_PROJECT_REF", "PUBLIC_ORIGIN",
    "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN",
    "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_STORAGE_BUCKET",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const projectRef = "abcdefghijklmnopqrst";
  try {
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = `postgresql://postgres:secret@db.${projectRef}.supabase.co:5432/postgres`;
    process.env.SUPABASE_PROJECT_REF = projectRef;
    process.env.PUBLIC_ORIGIN = "https://converse.example.test";
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
    for (const name of names.slice(6)) delete process.env[name];
    assert.throws(() => createApp(), /Configure Supabase Storage for production uploads/);
    process.env.SUPABASE_URL = `https://${projectRef}.supabase.co`;
    assert.throws(() => createApp(), /Configure Supabase Storage for production uploads/);
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    assert.throws(() => createApp(), /Configure Supabase Storage for production uploads/);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  app.locals.db.close();
});

async function request(path, { cookie, method = "GET", body, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = response.status === 204 ? null : await response.json();
  const setCookie = response.headers.get("set-cookie");
  return {
    status: response.status,
    data,
    cookie: setCookie?.split(";")[0],
    contentSecurityPolicy: response.headers.get("content-security-policy"),
  };
}

function createTestAccount(username, name) {
  const id = randomUUID();
  const token = randomUUID();
  const timestamp = Date.now();
  app.locals.db.prepare(`
    INSERT INTO users (id, identifier, username, password_hash, display_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, `${username}@example.test`, username, "unused-test-password-hash", name, timestamp);
  app.locals.db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)
  `).run(createHash("sha256").update(token).digest("hex"), id, timestamp + 86_400_000, timestamp);
  return { data: { user: { id, username } }, cookie: `converse_session=${token}` };
}

test("account deletion requires confirmation and retains finance records while revoking access", async () => {
  const subscribed = createTestAccount("delete-subscriber", "Delete Subscriber");
  const subscriptionPaymentId = randomUUID();
  app.locals.db.prepare(`
    INSERT INTO verification_payments (id, user_id, reference, amount_minor, currency, status, created_at)
    VALUES (?, ?, ?, 1000, 'NGN', 'paid', ?)
  `).run(subscriptionPaymentId, subscribed.data.user.id, randomUUID(), Date.now());
  app.locals.db.prepare(`
    INSERT INTO verification_subscriptions (id, user_id, payment_id, status, starts_at, expires_at)
    VALUES (?, ?, ?, 'active', ?, ?)
  `).run(randomUUID(), subscribed.data.user.id, subscriptionPaymentId, Date.now(), Date.now() + 86_400_000);
  const blockedDeletion = await request("/api/users/me", {
    method: "DELETE",
    cookie: subscribed.cookie,
    body: { confirmation: subscribed.data.user.username },
  });
  assert.equal(blockedDeletion.status, 409);
  assert.equal((await request("/api/users/me", { cookie: subscribed.cookie })).status, 200);

  const awaitingPayout = createTestAccount("delete-pending-payout", "Delete Pending Payout");
  app.locals.db.prepare(`
    INSERT INTO withdrawals (id, user_id, idempotency_key, amount_minor, currency, status, destination_masked, created_at, updated_at)
    VALUES (?, ?, ?, 1000, 'NGN', 'under_review', '****1234', ?, ?)
  `).run(randomUUID(), awaitingPayout.data.user.id, randomUUID(), Date.now(), Date.now());
  const payoutBlockedDeletion = await request("/api/users/me", {
    method: "DELETE",
    cookie: awaitingPayout.cookie,
    body: { confirmation: awaitingPayout.data.user.username },
  });
  assert.equal(payoutBlockedDeletion.status, 409);
  assert.match(payoutBlockedDeletion.data.error, /Resolve pending payments/);

  const account = createTestAccount("delete-account", "Delete Account");
  const post = await request("/api/posts", {
    method: "POST",
    cookie: account.cookie,
    body: { caption: "Remove this account content" },
  });
  assert.equal(post.status, 201);
  app.locals.db.prepare(`
    INSERT INTO creator_cash_ledger (id, user_id, kind, amount_minor, currency, status, source_type, source_id, created_at)
    VALUES (?, ?, 'adjustment', 500, 'NGN', 'confirmed', 'test', ?, ?)
  `).run(randomUUID(), account.data.user.id, randomUUID(), Date.now());

  const wrongConfirmation = await request("/api/users/me", {
    method: "DELETE",
    cookie: account.cookie,
    body: { confirmation: "wrong-name" },
  });
  assert.equal(wrongConfirmation.status, 400);
  const deleted = await request("/api/users/me", {
    method: "DELETE",
    cookie: account.cookie,
    body: { confirmation: account.data.user.username },
  });
  assert.equal(deleted.status, 204);
  assert.equal((await request("/api/users/me", { cookie: account.cookie })).status, 401);
  assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM posts WHERE user_id = ?").get(account.data.user.id).count, 0);
  assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM creator_cash_ledger WHERE user_id = ?").get(account.data.user.id).count, 1);
  const anonymizedUsername = app.locals.db.prepare("SELECT username FROM users WHERE id = ?").get(account.data.user.id).username;
  assert.match(anonymizedUsername, /^deleted_[a-f0-9]{16}$/);
  assert.equal((await request(`/api/users/${anonymizedUsername}`, { cookie: subscribed.cookie })).status, 404);
  const userSearch = await request("/api/users/search?q=Deleted%20account", { cookie: subscribed.cookie });
  assert.equal(userSearch.data.users.some((user) => user.username === anonymizedUsername), false);
});

test("post media is stored through the configured media adapter and returned as a resolved URL", async () => {
  const account = createTestAccount("storage-adapter-user", "Storage Adapter User");
  const recipient = createTestAccount("storage-adapter-recipient", "Storage Adapter Recipient");
  const previousStorage = app.locals.database.mediaStorage;
  const ownerPaths = [];
  let storedObject = 0;
  app.locals.database.mediaStorage = {
    async persist(value, ownerId) {
      ownerPaths.push(ownerId);
      const visit = (item) => {
        if (typeof item === "string" && item.startsWith("data:")) {
          storedObject += 1;
          return { __converse_storage_object: `${ownerId}/uploaded-${storedObject}.png`, contentType: "image/png" };
        }
        if (Array.isArray(item)) return item.map(visit);
        if (!item || typeof item !== "object") return item;
        return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, visit(child)]));
      };
      return visit(value);
    },
    async resolve(value) {
      if (Array.isArray(value)) return Promise.all(value.map((item) => this.resolve(item)));
      if (!value || typeof value !== "object") return value;
      if (Object.hasOwn(value, "__converse_storage_object")) {
        return `https://storage.example.test/${value.__converse_storage_object}`;
      }
      return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await this.resolve(child)])));
    },
  };
  try {
    const created = await request("/api/posts", {
      method: "POST",
      cookie: account.cookie,
      body: {
        caption: "Storage-backed media",
        media: [{ dataUrl: "data:image/png;base64,YQ==", isVideo: false }],
      },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(ownerPaths, [account.data.user.id]);
    assert.equal(created.data.post.media[0].url, `https://storage.example.test/${account.data.user.id}/uploaded-1.png`);
    const persisted = app.locals.db.prepare("SELECT media_json FROM posts WHERE id = ?").get(created.data.post.id);
    assert.match(persisted.media_json, /__converse_storage_object/);

    const comment = await request(`/api/posts/${created.data.post.id}/comments`, {
      method: "POST",
      cookie: account.cookie,
      body: { kind: "photo", payload: { image: "data:image/png;base64,YQ==" } },
    });
    assert.equal(comment.status, 201);
    assert.equal(comment.data.comment.payload.image, `https://storage.example.test/${account.data.user.id}/uploaded-2.png`);

    const conversation = await request("/api/conversations", {
      method: "POST",
      cookie: account.cookie,
      body: { userId: recipient.data.user.id },
    });
    assert.equal(conversation.status, 201);
    const message = await request(`/api/conversations/${conversation.data.conversation.id}/messages`, {
      method: "POST",
      cookie: account.cookie,
      body: { kind: "image", text: "Shared image", payload: { url: "data:image/png;base64,YQ==" } },
    });
    assert.equal(message.status, 201);
    assert.equal(message.data.message.payload.url, `https://storage.example.test/${account.data.user.id}/uploaded-3.png`);
    const history = await request(`/api/conversations/${conversation.data.conversation.id}/messages`, { cookie: recipient.cookie });
    assert.equal(history.data.messages[0].payload.url, `https://storage.example.test/${account.data.user.id}/uploaded-3.png`);
  } finally {
    app.locals.database.mediaStorage = previousStorage;
  }
});

test("comment creation is rate limited per authenticated account", async () => {
  const author = createTestAccount("rate-limit-author", "Rate Limit Author");
  const commenter = createTestAccount("rate-limit-commenter", "Rate Limit Commenter");
  const post = await request("/api/posts", {
    method: "POST",
    cookie: author.cookie,
    body: { caption: "Rate limit test post" },
  });
  assert.equal(post.status, 201);

  for (let index = 0; index < 30; index += 1) {
    const comment = await request(`/api/posts/${post.data.post.id}/comments`, {
      method: "POST",
      cookie: commenter.cookie,
      body: { text: `Rate limit test ${index}` },
    });
    assert.equal(comment.status, 201);
  }
  const limited = await request(`/api/posts/${post.data.post.id}/comments`, {
    method: "POST",
    cookie: commenter.cookie,
    body: { text: "One comment too many" },
  });
  assert.equal(limited.status, 429);
});

test("media-bearing post creation is rate limited per authenticated account", async () => {
  const owner = createTestAccount("rate-limit-upload", "Rate Limit Upload");
  for (let index = 0; index < 10; index += 1) {
    const post = await request("/api/posts", {
      method: "POST",
      cookie: owner.cookie,
      body: { caption: `Upload rate limit test ${index}`, media: [{ dataUrl: "https://example.test/image.png" }] },
    });
    assert.equal(post.status, 201);
  }
  const limited = await request("/api/posts", {
    method: "POST",
    cookie: owner.cookie,
    body: { caption: "One upload too many", media: [{ dataUrl: "https://example.test/image.png" }] },
  });
  assert.equal(limited.status, 429);
});

test("search finds public profiles, hashtagged media and only the searcher's groups", async () => {
  const creator = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "ambient-creator@example.com", password: "secure-password-1", name: "Ambient Creator" },
  });
  const member = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "ambient-member@example.com", password: "secure-password-2", name: "Ambient Member" },
  });
  const outsider = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "ambient-outsider@example.com", password: "secure-password-3", name: "Ambient Outsider" },
  });

  const photo = await request("/api/posts", {
    method: "POST",
    cookie: creator.cookie,
    body: {
      caption: "Golden hour #ambienttones",
      type: "photo",
      media: [{ dataUrl: "https://example.com/ambient.jpg" }],
    },
  });
  const video = await request("/api/posts", {
    method: "POST",
    cookie: creator.cookie,
    body: {
      caption: "A quiet edit #ambienttones",
      type: "video",
      media: [{ dataUrl: "https://example.com/ambient.mp4", isVideo: true }],
    },
  });
  const text = await request("/api/posts", {
    method: "POST",
    cookie: creator.cookie,
    body: { caption: "A note for #ambienttones" },
  });
  const group = await request("/api/groups", {
    method: "POST",
    cookie: creator.cookie,
    body: {
      name: "Ambient Film Club",
      description: "Share edits",
      memberIds: [member.data.user.id],
    },
  });

  const memberResults = await request("/api/search?q=ambient", { cookie: member.cookie });
  assert.equal(memberResults.status, 200);
  assert.ok(memberResults.data.users.some((user) => user.id === creator.data.user.id));
  assert.deepEqual(
    memberResults.data.posts.map((post) => post.id).sort(),
    [photo, video, text].map(({ data }) => data.post.id).sort(),
  );
  assert.ok(memberResults.data.hashtags.some((tag) => tag.tag === "ambienttones"));
  assert.ok(memberResults.data.groups.some((item) => item.id === group.data.group.id));
  assert.equal(memberResults.data.posts.find((post) => post.id === video.data.post.id).media[0].isVideo, true);

  const videoResults = await request("/api/search?q=ambient&type=videos", { cookie: member.cookie });
  assert.deepEqual(videoResults.data.posts.map((post) => post.id), [video.data.post.id]);
  const photoResults = await request("/api/search?q=ambient&type=photos", { cookie: member.cookie });
  assert.deepEqual(photoResults.data.posts.map((post) => post.id), [photo.data.post.id]);

  const hashtagResults = await request("/api/search?q=%23AMBIENT", { cookie: member.cookie });
  assert.equal(hashtagResults.data.posts.length, 3);
  assert.ok(hashtagResults.data.hashtags.some((tag) => tag.tag === "ambienttones"));

  const outsiderResults = await request("/api/search?q=ambient", { cookie: outsider.cookie });
  assert.equal(outsiderResults.data.groups.length, 0);
});

test("private and blocked profiles protect post interactions and relationship lists", async () => {
  const owner = createTestAccount("privacy-owner", "Privacy Owner");
  const follower = createTestAccount("privacy-follower", "Privacy Follower");
  const visitor = createTestAccount("privacy-visitor", "Privacy Visitor");

  await request("/api/users/me/preferences", {
    method: "PUT",
    cookie: owner.cookie,
    body: { preferences: { private_account: true } },
  });
  const privateUserSearch = await request("/api/users/search?q=Privacy%20Owner", { cookie: visitor.cookie });
  assert.equal(privateUserSearch.data.users.some((user) => user.id === owner.data.user.id), false);
  const privateGlobalSearch = await request("/api/search?q=Privacy%20Owner", { cookie: visitor.cookie });
  assert.equal(privateGlobalSearch.data.users.some((user) => user.id === owner.data.user.id), false);
  const post = await request("/api/posts", {
    method: "POST",
    cookie: owner.cookie,
    body: {
      caption: "Private video",
      type: "video",
      media: [{ dataUrl: "https://example.com/private.mp4", isVideo: true }],
    },
  });
  assert.equal(post.status, 201);
  const postId = post.data.post.id;

  app.locals.db.prepare("INSERT INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)")
    .run(follower.data.user.id, owner.data.user.id, Date.now());
  app.locals.db.prepare("INSERT INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)")
    .run(owner.data.user.id, follower.data.user.id, Date.now());

  assert.equal((await request(`/api/posts/${postId}`, { cookie: follower.cookie })).status, 200);
  assert.equal((await request(`/api/posts/${postId}/comments`, { cookie: follower.cookie })).status, 200);
  assert.equal((await request(`/api/users/${owner.data.user.id}/followers`, { cookie: follower.cookie })).status, 200);
  assert.equal((await request(`/api/users/${owner.data.user.id}/following`, { cookie: follower.cookie })).status, 200);

  const followRequest = await request(`/api/users/${owner.data.user.id}/follow`, {
    method: "POST",
    cookie: visitor.cookie,
  });
  assert.equal(followRequest.status, 202);
  assert.equal(followRequest.data.requested, true);
  assert.equal((await request(`/api/posts/${postId}`, { cookie: visitor.cookie })).status, 404);
  assert.equal((await request("/api/users/me/follow-requests", { cookie: owner.cookie })).data.requests[0].id, visitor.data.user.id);
  assert.deepEqual((await request(`/api/users/${owner.data.user.id}/follow`, {
    method: "DELETE",
    cookie: visitor.cookie,
  })).data, { following: false, requested: false });
  assert.equal((await request("/api/users/me/follow-requests", { cookie: owner.cookie })).data.requests.length, 0);
  await request(`/api/users/${owner.data.user.id}/follow`, { method: "POST", cookie: visitor.cookie });
  assert.deepEqual((await request(`/api/users/me/follow-requests/${visitor.data.user.id}`, {
    method: "DELETE",
    cookie: owner.cookie,
  })).data, { removed: true });
  assert.equal((await request(`/api/posts/${postId}`, { cookie: visitor.cookie })).status, 404);

  const blockedRoutes = [
    ["GET", `/api/posts/${postId}`],
    ["GET", `/api/posts/${postId}/comments`],
    ["POST", `/api/posts/${postId}/comments`, { text: "Unauthorized comment" }],
    ["POST", `/api/posts/${postId}/likes`],
    ["DELETE", `/api/posts/${postId}/likes`],
    ["POST", `/api/posts/${postId}/bookmarks`],
    ["DELETE", `/api/posts/${postId}/bookmarks`],
    ["POST", `/api/posts/${postId}/reposts`],
    ["DELETE", `/api/posts/${postId}/reposts`],
    ["GET", `/api/users/${owner.data.user.id}/followers`],
    ["GET", `/api/users/${owner.data.user.id}/following`],
    ["POST", `/api/creator/videos/${postId}/view/start`],
    ["POST", `/api/creator/videos/${postId}/share`],
  ];
  for (const [method, path, body] of blockedRoutes) {
    assert.equal((await request(path, { cookie: visitor.cookie, method, body })).status, 404, `${method} ${path}`);
  }

  await request("/api/users/me/preferences", {
    method: "PUT",
    cookie: owner.cookie,
    body: { preferences: { private_account: false } },
  });
  const blocked = await request(`/api/users/${visitor.data.user.id}/block`, {
    cookie: owner.cookie,
    method: "POST",
  });
  assert.deepEqual(blocked.data, { blocked: true });
  for (const [method, path, body] of blockedRoutes) {
    assert.equal((await request(path, { cookie: visitor.cookie, method, body })).status, 404, `${method} ${path} when blocked`);
  }
  assert.equal((await request(`/api/users/${owner.data.user.id}/follow`, {
    cookie: visitor.cookie,
    method: "POST",
  })).status, 404);
});

test("unverified playback cannot qualify views or allocate creator rewards", async () => {
  const creator = createTestAccount("payout-test-creator", "Payout Test Creator");
  const viewer = createTestAccount("payout-test-viewer", "Payout Test Viewer");
  const previousAdminIds = process.env.ADMIN_USER_IDS;
  try {
    process.env.ADMIN_USER_IDS = creator.data.user.id;
    const post = await request("/api/posts", {
      method: "POST",
      cookie: creator.cookie,
      body: {
        caption: "Payout verification test",
        type: "video",
        media: [{ dataUrl: "https://example.com/payout-test.mp4", isVideo: true }],
      },
    });
    assert.equal(post.status, 201);
    const startedAt = Date.now() - 60_000;
    const viewSessionId = randomUUID();
    app.locals.db.prepare(`
      INSERT INTO video_view_sessions (id, post_id, viewer_id, started_at, day_key)
      VALUES (?, ?, ?, ?, ?)
    `).run(viewSessionId, post.data.post.id, viewer.data.user.id, startedAt, new Date(startedAt).toISOString().slice(0, 10));

    const completion = await request(`/api/creator/videos/${post.data.post.id}/view/${viewSessionId}/complete`, {
      method: "POST",
      cookie: viewer.cookie,
    });
    assert.equal(completion.status, 200);
    assert.equal(completion.data.qualified, false);
    assert.deepEqual(app.locals.db.prepare("SELECT qualified, risk_code FROM video_view_sessions WHERE id = ?")
      .get(viewSessionId), { qualified: 0, risk_code: "playback_unverified" });

    const fundId = randomUUID();
    const allocation = await request(`/api/admin/creator/revenue/${fundId}/allocate`, {
      method: "POST",
      cookie: creator.cookie,
    });
    assert.equal(allocation.status, 503);
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM creator_reward_allocations WHERE fund_id = ?")
      .get(fundId).count, 0);
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM creator_cash_ledger WHERE kind = 'video_reward'")
      .get().count, 0);
  } finally {
    if (previousAdminIds === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = previousAdminIds;
  }
});

test("persists every available filter, supports negative colour filters and rejects arbitrary CSS", async () => {
  const creator = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "filters-owner@example.com", password: "secure-password-1", name: "Filter Owner" },
  });
  const dataUrl = "data:image/png;base64,YQ==";
  const created = await request("/api/posts", {
    method: "POST",
    cookie: creator.cookie,
    body: {
      caption: "Negative filter",
      type: "photo",
      media: [{ dataUrl, isVideo: false, filter: "invert(1) grayscale(1)" }],
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.post.media[0].filter, "invert(1) grayscale(1)");

  const availableFilters = MEDIA_FILTERS.filter(({ css }) => css !== null);
  for (let offset = 0; offset < availableFilters.length; offset += 10) {
    const batch = availableFilters.slice(offset, offset + 10);
    const batchOwner = offset === 0
      ? creator
      : createTestAccount(`filter-batch-${offset}`, `Filter Batch ${offset}`);
    const filteredPost = await request("/api/posts", {
      method: "POST",
      cookie: batchOwner.cookie,
      body: {
        caption: `Filter batch ${offset}`,
        media: batch.map((filter) => ({ dataUrl, isVideo: false, filter: filter.css })),
      },
    });
    assert.equal(filteredPost.status, 201, `Filters starting at ${offset} should be accepted`);
    assert.deepEqual(filteredPost.data.post.media.map(({ filter }) => filter), batch.map(({ css }) => css));
  }

  const rejected = await request("/api/posts", {
    method: "POST",
    cookie: creator.cookie,
    body: {
      caption: "Invalid filter",
      media: [{ dataUrl, isVideo: false, filter: "url(https://example.invalid)" }],
    },
  });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.data.error, "Media filter is invalid.");
});

test("persists private AI conversation history and account preferences", async () => {
  const owner = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "history-owner@example.com", password: "secure-password-1", name: "History Owner" },
  });
  const other = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "history-other@example.com", password: "secure-password-2", name: "History Other" },
  });
  const ownerCookie = owner.cookie;
  const otherCookie = other.cookie;

  await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie });
  assert.deepEqual((await request("/api/users/me/profile-views", { cookie: ownerCookie })).data.views, []);

  const savedPreferences = await request("/api/users/me/preferences", {
    method: "PUT",
    cookie: ownerCookie,
    body: {
      preferences: {
        private_account: true,
        profile_view_notifications: true,
        notif_likes: false,
        language: "English",
        chatTheme: "galaxy",
        sentBubbleColor: "#3d7eff",
        receivedBubbleColor: "#30323c",
        bubbleShape: "round",
      },
    },
  });
  assert.equal(savedPreferences.status, 200);
  assert.deepEqual((await request("/api/users/me/preferences", { cookie: ownerCookie })).data.preferences, {
    private_account: true,
    profile_view_notifications: true,
    notif_likes: false,
    language: "English",
    chatTheme: "galaxy",
    sentBubbleColor: "#3d7eff",
    receivedBubbleColor: "#30323c",
    bubbleShape: "round",
  });
  const privateProfile = await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie });
  assert.equal(privateProfile.status, 200);
  assert.equal(privateProfile.data.user.isPrivate, true);
  assert.deepEqual(privateProfile.data.posts, []);
  const profileViews = await request("/api/users/me/profile-views", { cookie: ownerCookie });
  assert.equal(profileViews.data.views.length, 1);
  assert.equal(profileViews.data.views[0].username, other.data.user.username);
  assert.equal(profileViews.data.views[0].readAt, null);
  const markedViewsRead = await request("/api/users/me/profile-views/read", { method: "POST", cookie: ownerCookie });
  assert.equal(markedViewsRead.data.updated, 1);
  await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie });
  const repeatedView = await request("/api/users/me/profile-views", { cookie: ownerCookie });
  assert.notEqual(repeatedView.data.views[0].readAt, null);
  const privatePost = await request("/api/posts", {
    method: "POST",
    cookie: ownerCookie,
    body: { caption: "Private profile post" },
  });
  assert.equal((await request("/api/feed", { cookie: otherCookie })).data.posts.some((post) => post.id === privatePost.data.post.id), false);
  assert.equal((await request(`/api/posts/${privatePost.data.post.id}`, { cookie: otherCookie })).status, 404);

  const created = await request("/api/ai/conversations", {
    method: "POST",
    cookie: ownerCookie,
    body: { title: "New conversation" },
  });
  assert.equal(created.status, 201);
  const conversationId = created.data.conversation.id;
  const userMessage = await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: ownerCookie,
    body: {
      role: "user",
      content: "Remember this question",
      attachments: [{ dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=", fileName: "shared.png" }],
    },
  });
  assert.equal(userMessage.status, 201);
  assert.equal(userMessage.data.title, "Remember this question");
  await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: ownerCookie,
    body: { role: "assistant", content: "I will keep it in this conversation." },
  });
  const history = await request("/api/ai/conversations", { cookie: ownerCookie });
  assert.equal(history.data.conversations[0].title, "Remember this question");
  assert.equal(history.data.conversations[0].lastMessage, "I will keep it in this conversation.");
  const messages = await request(`/api/ai/conversations/${conversationId}/messages`, { cookie: ownerCookie });
  assert.deepEqual(messages.data.messages.map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "Remember this question" },
    { role: "assistant", content: "I will keep it in this conversation." },
  ]);
  assert.deepEqual(messages.data.messages[0].attachments, [{
    kind: "image",
    dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=",
    fileName: "shared.png",
  }]);
  assert.equal((await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: ownerCookie,
    body: { role: "user", content: "Not an image", attachments: [{ dataUrl: "data:application/pdf;base64,Zm9v" }] },
  })).status, 400);
  assert.equal((await request(`/api/ai/conversations/${conversationId}/messages`, { cookie: otherCookie })).status, 404);
  assert.equal((await request(`/api/ai/conversations/${conversationId}`, { cookie: otherCookie, method: "DELETE" })).status, 404);

  const renamed = await request(`/api/ai/conversations/${conversationId}`, {
    cookie: ownerCookie,
    method: "PATCH",
    body: { title: "Saved planning chat" },
  });
  assert.equal(renamed.data.conversation.title, "Saved planning chat");
  assert.equal((await request("/api/users/me/preferences", {
    cookie: ownerCookie,
    method: "PUT",
    body: { preferences: { invalid: { nested: true } } },
  })).status, 400);
  const followed = await request(`/api/users/${owner.data.user.id}/follow`, { cookie: otherCookie, method: "POST" });
  assert.equal(followed.status, 202);
  assert.deepEqual(followed.data, { following: false, requested: true });
  assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie })).data.user.followRequestPending, true);
  const requests = await request("/api/users/me/follow-requests", { cookie: ownerCookie });
  assert.equal(requests.data.requests[0].id, other.data.user.id);
  const approvedRequest = await request(`/api/users/me/follow-requests/${other.data.user.id}/accept`, {
    cookie: ownerCookie,
    method: "POST",
  });
  assert.deepEqual(approvedRequest.data, { following: true, requested: false });
  assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie })).status, 200);
  assert.equal((await request("/api/feed", { cookie: otherCookie })).data.posts.some((post) => post.id === privatePost.data.post.id), true);
  const blocked = await request(`/api/users/${other.data.user.id}/block`, {
    cookie: ownerCookie,
    method: "POST",
  });
  assert.deepEqual(blocked.data, { blocked: true });
  assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: otherCookie })).status, 404);
  assert.equal((await request("/api/feed", { cookie: otherCookie })).data.posts.some((post) => post.id === privatePost.data.post.id), false);
  assert.equal((await request(`/api/ai/conversations/${conversationId}`, { cookie: ownerCookie, method: "DELETE" })).status, 204);
  assert.equal((await request("/api/ai/conversations", { cookie: ownerCookie })).data.conversations.length, 0);
});

test("persists private group membership and group messages", async () => {
  const first = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "group-owner@example.com", password: "secure-password-1", name: "Group Owner" },
  });
  const second = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "group-member@example.com", password: "secure-password-2", name: "Group Member" },
  });
  const stranger = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "group-stranger@example.com", password: "secure-password-3", name: "Group Stranger" },
  });
  const created = await request("/api/groups", {
    method: "POST",
    cookie: first.cookie,
    body: { name: "Weekend plans", description: "Private group", memberIds: [second.data.user.id] },
  });
  assert.equal(created.status, 201);
  const groupId = created.data.group.id;
  assert.equal((await request("/api/groups", { cookie: second.cookie })).data.groups[0].name, "Weekend plans");
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: stranger.cookie })).status, 404);
  assert.equal((await request(`/api/groups/${groupId}/members`, { cookie: stranger.cookie })).status, 404);
  assert.equal((await request(`/api/groups/${groupId}/members`, { cookie: second.cookie })).data.members.length, 2);
  const message = await request(`/api/groups/${groupId}/messages`, {
    method: "POST",
    cookie: second.cookie,
    body: { text: "I'll bring snacks", kind: "text" },
  });
  assert.equal(message.status, 201);
  assert.equal(message.data.message.sender.name, "Group Member");
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: first.cookie })).data.messages[0].text, "I'll bring snacks");
  assert.equal((await request(`/api/groups/${groupId}/messages/${message.data.message.id}?scope=me`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 204);
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: first.cookie })).data.messages.length, 0);
  assert.equal((await request("/api/groups", { cookie: first.cookie })).data.groups[0].lastMessage, null);
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: second.cookie })).data.messages.length, 1);
  const anotherMessage = await request(`/api/groups/${groupId}/messages`, {
    method: "POST",
    cookie: second.cookie,
    body: { text: "I'll bring drinks", kind: "text" },
  });
  assert.equal((await request(`/api/groups/${groupId}/messages/${anotherMessage.data.message.id}`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 403);
  assert.equal((await request(`/api/groups/${groupId}/messages`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 204);
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: first.cookie })).data.messages.length, 0);
  assert.equal((await request("/api/groups", { cookie: first.cookie })).data.groups[0].lastMessage, null);
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: second.cookie })).data.messages.length, 2);
  assert.equal((await request(`/api/groups/${groupId}/messages/${anotherMessage.data.message.id}`, {
    method: "DELETE",
    cookie: second.cookie,
  })).status, 204);
  assert.equal((await request(`/api/groups/${groupId}/members`, {
    method: "POST",
    cookie: second.cookie,
    body: { userId: stranger.data.user.id },
  })).status, 403);
  assert.equal((await request(`/api/groups/${groupId}/members/${second.data.user.id}`, {
    method: "DELETE",
    cookie: second.cookie,
  })).status, 204);
  assert.equal((await request(`/api/groups/${groupId}/messages`, { cookie: second.cookie })).status, 404);
  assert.equal((await request(`/api/groups/${groupId}`, { method: "DELETE", cookie: second.cookie })).status, 404);
  assert.equal((await request(`/api/groups/${groupId}`, { method: "DELETE", cookie: first.cookie })).status, 204);
});

test("hides and clears direct messages only for the requesting account", async () => {
  const first = createTestAccount("direct-hide-first", "First");
  const second = createTestAccount("direct-hide-second", "Second");
  const created = await request("/api/conversations", {
    method: "POST",
    cookie: first.cookie,
    body: { userId: second.data.user.id },
  });
  const conversationId = created.data.conversation.id;
  const firstMessage = await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: first.cookie,
    body: { text: "Keep this on the other account", kind: "text" },
  });
  assert.equal((await request(`/api/conversations/${conversationId}/messages/${firstMessage.data.message.id}?scope=me`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 204);
  assert.equal((await request(`/api/conversations/${conversationId}/messages`, { cookie: first.cookie })).data.messages.length, 0);
  assert.equal((await request("/api/conversations", { cookie: first.cookie })).data.conversations[0].lastMessage, null);
  assert.equal((await request(`/api/conversations/${conversationId}/messages`, { cookie: second.cookie })).data.messages.length, 1);
  const secondMessage = await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: second.cookie,
    body: { text: "A second message", kind: "text" },
  });
  assert.equal((await request(`/api/conversations/${conversationId}/messages`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 204);
  assert.equal((await request(`/api/conversations/${conversationId}/messages`, { cookie: first.cookie })).data.messages.length, 0);
  assert.equal((await request(`/api/conversations/${conversationId}/messages`, { cookie: second.cookie })).data.messages.length, 2);
  assert.equal((await request(`/api/conversations/${conversationId}/messages/${secondMessage.data.message.id}?scope=everyone`, {
    method: "DELETE",
    cookie: first.cookie,
  })).status, 403);
});

test("clears AI messages privately and stores saved media per account", async () => {
  const owner = createTestAccount("ai-media-owner", "AI Media Owner");
  const other = createTestAccount("ai-media-other", "AI Media Other");
  const conversation = await request("/api/ai/conversations", {
    method: "POST",
    cookie: owner.cookie,
    body: { title: "Media" },
  });
  const conversationId = conversation.data.conversation.id;
  const userMessage = await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: owner.cookie,
    body: { role: "user", content: "A private prompt" },
  });
  await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: owner.cookie,
    body: { role: "assistant", content: "A private reply" },
  });
  assert.equal((await request(`/api/ai/conversations/${conversationId}/messages/${userMessage.data.message.id}?scope=me`, {
    method: "DELETE",
    cookie: owner.cookie,
  })).status, 204);
  assert.deepEqual((await request(`/api/ai/conversations/${conversationId}/messages`, { cookie: owner.cookie })).data.messages.map((message) => message.content), ["A private reply"]);
  assert.equal((await request(`/api/ai/conversations/${conversationId}/messages`, {
    method: "DELETE",
    cookie: owner.cookie,
  })).status, 204);
  assert.deepEqual((await request(`/api/ai/conversations/${conversationId}/messages`, { cookie: owner.cookie })).data.messages, []);
  assert.equal((await request("/api/ai/conversations", { cookie: owner.cookie })).data.conversations[0].lastMessage, null);
  assert.equal((await request(`/api/ai/conversations/${conversationId}/messages`, { cookie: other.cookie })).status, 404);

  const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=";
  const saved = await request("/api/saved-media", {
    method: "POST",
    cookie: owner.cookie,
    body: { kind: "image", dataUrl, label: "Private keepsake" },
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.item.label, "Private keepsake");
  assert.equal(saved.data.item.media.dataUrl, dataUrl);
  assert.equal((await request("/api/saved-media", { cookie: owner.cookie })).data.items.length, 1);
  assert.deepEqual((await request("/api/saved-media", { cookie: other.cookie })).data.items, []);
  assert.equal((await request(`/api/saved-media/${saved.data.item.id}`, {
    method: "DELETE",
    cookie: other.cookie,
  })).status, 404);
  assert.equal((await request("/api/saved-media", {
    method: "POST",
    cookie: owner.cookie,
    body: { kind: "image", dataUrl: "https://example.com/not-an-upload" },
  })).status, 400);
  assert.equal((await request(`/api/saved-media/${saved.data.item.id}`, {
    method: "DELETE",
    cookie: owner.cookie,
  })).status, 204);
});

test("stores reusable post sounds only when the uploader confirms usage rights", async () => {
  const owner = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "sound-owner@example.com", password: "secure-password-1", name: "Sound Owner" },
  });
  const viewer = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "sound-viewer@example.com", password: "secure-password-2", name: "Sound Viewer" },
  });
  const sound = {
    title: "Original loop",
    artist: "Sound Owner",
    audioUrl: "data:audio/webm;base64,aGVsbG8=",
    licenseConfirmed: true,
  };
  const rejected = await request("/api/posts", {
    method: "POST",
    cookie: owner.cookie,
    body: { caption: "No permission confirmation", music: { ...sound, licenseConfirmed: false } },
  });
  assert.equal(rejected.status, 400);
  const missingVideo = await request("/api/posts", {
    method: "POST",
    cookie: owner.cookie,
    body: { caption: "Not actually a Reel", type: "video", media: [{ dataUrl: "data:image/png;base64,aGVsbG8=", isVideo: false }] },
  });
  assert.equal(missingVideo.status, 400);
  const post = await request("/api/posts", {
    method: "POST",
    cookie: owner.cookie,
    body: {
      caption: "A reel with original audio",
      type: "video",
      media: [{ dataUrl: "data:video/webm;base64,aGVsbG8=", isVideo: true, filter: "contrast(1.240) saturate(1.200)" }],
      music: sound,
    },
  });
  assert.equal(post.status, 201);
  assert.equal(post.data.post.music.title, sound.title);
  assert.equal(post.data.post.music.reusable, true);
  assert.equal(post.data.post.type, "video");
  assert.equal(post.data.post.media[0].isVideo, true);
  assert.equal(post.data.post.media[0].filter, "contrast(1.240) saturate(1.200)");
  const feed = await request("/api/feed", { cookie: viewer.cookie });
  assert.equal(feed.data.posts.find((item) => item.id === post.data.post.id).music.audioUrl, sound.audioUrl);
  const reused = await request("/api/posts", {
    method: "POST",
    cookie: viewer.cookie,
    body: { caption: "Using another creator's permitted sound", music: { ...post.data.post.music, licenseConfirmed: true } },
  });
  assert.equal(reused.status, 201);
  assert.equal(reused.data.post.music.artist, sound.artist);
});

test("authenticates users and persists social and direct-message actions", async () => {
  const firstSignup = await request("/api/auth/signup", {
    method: "POST",
    body: {
      identifier: "alex@example.com",
      password: "secure-password-1",
      name: "Alex Doe",
      dateOfBirth: "1990-04-12",
      gender: "Non-binary",
      location: "Oakland",
    },
  });
  assert.equal(firstSignup.status, 201);
  assert.match(firstSignup.contentSecurityPolicy, /img-src 'self' data: https: blob:/);
  assert.match(firstSignup.contentSecurityPolicy, /media-src 'self' data: https: blob:/);
  assert.match(firstSignup.cookie, /^converse_session=/);
  assert.equal(firstSignup.data.user.name, "Alex Doe");
  assert.equal(firstSignup.data.user.dateOfBirth, "1990-04-12");
  assert.equal(firstSignup.data.user.gender, "Non-binary");
  assert.equal(firstSignup.data.user.location, "Oakland");
  assert.equal("password_hash" in firstSignup.data.user, false);
  const alexCookie = firstSignup.cookie;
  const alexId = firstSignup.data.user.id;
  const privateMe = await request("/api/users/me", { cookie: alexCookie });
  assert.equal(privateMe.data.user.dateOfBirth, "1990-04-12");
  const editedBirthDate = await request("/api/users/me", {
    method: "PUT",
    cookie: alexCookie,
    body: { dateOfBirth: "1990-04-13" },
  });
  assert.equal(editedBirthDate.status, 403);
  const invalidBirthDate = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "future@example.com", password: "secure-password-3", name: "Future Person", dateOfBirth: "2999-01-01" },
  });
  assert.equal(invalidBirthDate.status, 400);

  const duplicate = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "ALEX@example.com", password: "secure-password-1", name: "Alex" },
  });
  assert.equal(duplicate.status, 409);

  const secondSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { identifier: "sam@example.com", password: "secure-password-2", name: "Sam Doe", dateOfBirth: "1994-06-10" },
  });
  assert.equal(secondSignup.status, 201);
  const samCookie = secondSignup.cookie;
  const samId = secondSignup.data.user.id;

  const login = await request("/api/auth/login", {
    method: "POST",
    body: { identifier: "alex", password: "wrong-password" },
  });
  assert.equal(login.status, 401);
  const validLogin = await request("/api/auth/login", {
    method: "POST",
    body: { identifier: "alex", password: "secure-password-1" },
  });
  assert.equal(validLogin.status, 200);
  const passkeyRegistration = await request("/api/auth/passkeys/registration/options", {
    method: "POST",
    cookie: alexCookie,
  });
  assert.equal(passkeyRegistration.status, 200);
  assert.equal(typeof passkeyRegistration.data.challenge, "string");
  const registeredPasskeys = await request("/api/auth/passkeys", { cookie: alexCookie });
  assert.deepEqual(registeredPasskeys.data.passkeys, []);
  const previousPublicOrigin = process.env.PUBLIC_ORIGIN;
  try {
    delete process.env.PUBLIC_ORIGIN;
    const passkeyOrigin = "http://localhost:5173";
    const passkeySignInOptions = await request("/api/auth/passkeys/authentication/options", {
      method: "POST",
      headers: { Origin: passkeyOrigin },
    });
    assert.equal(passkeySignInOptions.status, 200);
    assert.equal(passkeySignInOptions.data.rpId, "localhost");
    assert.equal(typeof passkeySignInOptions.data.challenge, "string");
    const unknownPasskey = await request("/api/auth/passkeys/authentication/verify", {
      method: "POST",
      cookie: passkeySignInOptions.cookie,
      headers: { Origin: passkeyOrigin },
      body: { id: "unknown-passkey" },
    });
    assert.equal(unknownPasskey.status, 401);
  } finally {
    if (previousPublicOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = previousPublicOrigin;
  }
  const oauthProviders = await request("/api/auth/providers");
  assert.equal(typeof oauthProviders.data.google, "boolean");
  assert.equal(typeof oauthProviders.data.apple, "boolean");
  const oauthEnvNames = ["PUBLIC_ORIGIN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"];
  const previousOauthEnv = Object.fromEntries(oauthEnvNames.map((name) => [name, process.env[name]]));
  try {
    oauthEnvNames.forEach((name) => delete process.env[name]);
    const disabledProviders = await request("/api/auth/providers");
    assert.deepEqual(disabledProviders.data, { google: false, apple: false });
    const unavailableGoogle = await request("/api/auth/google");
    assert.equal(unavailableGoogle.status, 503);
  } finally {
    for (const name of oauthEnvNames) {
      if (previousOauthEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousOauthEnv[name];
    }
  }

  const profileUpdate = await request("/api/users/me", {
    method: "PUT",
    cookie: alexCookie,
    body: { username: "alexdoe", bio: "Hello Converse", avatarGrad: ["#112233", "#445566"] },
  });
  assert.equal(profileUpdate.data.user.username, "alexdoe");
  assert.equal(profileUpdate.data.user.bio, "Hello Converse");
  assert.deepEqual(profileUpdate.data.user.avatarGrad, ["#112233", "#445566"]);
  assert.equal((await request("/api/users/me", { cookie: alexCookie })).data.user.id, alexId);
  const search = await request("/api/users/search?q=alex", { cookie: samCookie });
  assert.equal(search.data.users[0].username, "alexdoe");

  const post = await request("/api/posts", {
    method: "POST",
    cookie: alexCookie,
    body: { caption: "A persistent post", type: "text" },
  });
  assert.equal(post.status, 201);
  assert.equal(post.data.post.caption, "A persistent post");
  const postId = post.data.post.id;
  const ownPosts = await request("/api/users/me/posts", { cookie: alexCookie });
  assert.equal(ownPosts.data.posts.length, 1);
  assert.equal(ownPosts.data.posts[0].id, postId);
  const samOwnPosts = await request("/api/users/me/posts", { cookie: samCookie });
  assert.deepEqual(samOwnPosts.data.posts, []);
  const editedPost = await request(`/api/posts/${postId}`, {
    method: "PATCH",
    cookie: alexCookie,
    body: { type: "photo", media: [{ dataUrl: "https://example.com/photo.jpg" }] },
  });
  assert.equal(editedPost.data.post.type, "photo");
  const forbiddenEdit = await request(`/api/posts/${postId}`, {
    method: "PATCH",
    cookie: samCookie,
    body: { caption: "Not your post" },
  });
  assert.equal(forbiddenEdit.status, 403);

  const follow = await request(`/api/users/${samId}/follow`, { method: "POST", cookie: samCookie });
  assert.equal(follow.status, 400);
  const followAlex = await request(`/api/users/${alexId}/follow`, { method: "POST", cookie: samCookie });
  assert.equal(followAlex.status, 200);
  const followedProfile = await request("/api/users/alexdoe", { cookie: samCookie });
  assert.equal(followedProfile.data.user.isFollowing, true);
  assert.equal("dateOfBirth" in followedProfile.data.user, false);
  assert.equal("gender" in followedProfile.data.user, false);
  assert.equal("location" in followedProfile.data.user, false);
  const followingList = await request(`/api/users/${samId}/following`, { cookie: samCookie });
  assert.equal(followingList.data.users[0].username, "alexdoe");
  const followersList = await request(`/api/users/${alexId}/followers`, { cookie: alexCookie });
  assert.equal(followersList.data.users[0].username, "sam");
  assert.equal((await request("/api/users/search?q=alex", { cookie: samCookie })).data.users[0].isFollowing, true);

  const videoPost = await request("/api/posts", {
    method: "POST",
    cookie: alexCookie,
    body: {
      caption: "A creator video",
      type: "video",
      media: [{ dataUrl: "data:video/mp4;base64,Y2xpcA==", isVideo: true }],
    },
  });
  assert.equal(videoPost.status, 201);
  const videoPostId = videoPost.data.post.id;
  const creatorStatus = await request("/api/creator/status", { cookie: alexCookie });
  assert.equal(creatorStatus.data.eligibility.eligible, false);
  assert.equal(creatorStatus.data.providers.live, false);
  const unconfiguredLiveStart = await request("/api/creator/live", {
    method: "POST",
    cookie: alexCookie,
    body: { title: "Must not start without LiveKit" },
  });
  assert.equal(unconfiguredLiveStart.status, 503);
  const creatorApplication = await request("/api/creator/applications", {
    method: "POST",
    cookie: alexCookie,
    body: { statement: "I create original short-form videos." },
  });
  assert.equal(creatorApplication.status, 201);
  const duplicateCreatorApplication = await request("/api/creator/applications", {
    method: "POST",
    cookie: alexCookie,
    body: { statement: "Duplicate application." },
  });
  assert.equal(duplicateCreatorApplication.status, 409);
  const ownVideoView = await request(`/api/creator/videos/${videoPostId}/view/start`, {
    method: "POST",
    cookie: alexCookie,
  });
  assert.equal(ownVideoView.status, 400);
  const videoView = await request(`/api/creator/videos/${videoPostId}/view/start`, {
    method: "POST",
    cookie: samCookie,
  });
  assert.equal(videoView.status, 201);
  const earlyVideoView = await request(`/api/creator/videos/${videoPostId}/view/${videoView.data.viewSessionId}/complete`, {
    method: "POST",
    cookie: samCookie,
  });
  assert.equal(earlyVideoView.status, 400);
  await new Promise((resolve) => setTimeout(resolve, 5100));
  const qualifiedVideoView = await request(`/api/creator/videos/${videoPostId}/view/${videoView.data.viewSessionId}/complete`, {
    method: "POST",
    cookie: samCookie,
  });
  assert.equal(qualifiedVideoView.data.qualified, false);
  assert.equal(app.locals.db.prepare("SELECT risk_code FROM video_view_sessions WHERE id = ?")
    .get(videoView.data.viewSessionId).risk_code, "playback_unverified");
  const duplicateVideoView = await request(`/api/creator/videos/${videoPostId}/view/${videoView.data.viewSessionId}/complete`, {
    method: "POST",
    cookie: samCookie,
  });
  assert.equal(duplicateVideoView.data.duplicate, true);
  const creatorAnalytics = await request("/api/creator/analytics", { cookie: alexCookie });
  assert.equal(creatorAnalytics.data.qualified_views, 0);
  assert.equal(creatorAnalytics.data.rewardsAreFunded, false);
  const nonAdminOverview = await request("/api/admin/creator/overview", { cookie: alexCookie });
  assert.equal(nonAdminOverview.status, 403);
  const blockedPublisherVideo = await request("/api/creator/videos/unknown/view/start", { cookie: samCookie, method: "POST" });
  assert.equal(blockedPublisherVideo.status, 404);
  app.locals.db.prepare("UPDATE users SET date_of_birth = ? WHERE id = ?").run("2015-06-10", samId);
  const minorGiftPurchase = await request("/api/creator/wallet/gift-orders", {
    method: "POST",
    cookie: samCookie,
    body: { coins: 100 },
  });
  assert.equal(minorGiftPurchase.status, 403);
  app.locals.db.prepare("UPDATE users SET date_of_birth = ? WHERE id = ?").run("1994-06-10", samId);
  const unverifiedAdultGiftPurchase = await request("/api/creator/wallet/gift-orders", {
    method: "POST",
    cookie: samCookie,
    body: { coins: 100 },
  });
  assert.equal(unverifiedAdultGiftPurchase.status, 403);
  const nonAdminAgeVerification = await request(`/api/admin/users/${samId}/age-verification`, {
    method: "POST",
    cookie: samCookie,
    body: { verified: true, verificationReference: "admin-age-review-2026-000" },
  });
  assert.equal(nonAdminAgeVerification.status, 403);

  const creatorEnvNames = ["ADMIN_USER_IDS", "PUBLIC_ORIGIN", "LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "PAYSTACK_SECRET_KEY", "PAYSTACK_CALLBACK_URL", "PAYSTACK_CURRENCY", "PAYSTACK_TRANSFER_ENABLED", "CREATOR_REWARD_BALANCES_RECONCILED", "GIFT_COIN_PRICE_KOBO", "MIN_WITHDRAWAL_MINOR"];
  const previousCreatorEnv = Object.fromEntries(creatorEnvNames.map((name) => [name, process.env[name]]));
  const originalCreatorFetch = globalThis.fetch;
  try {
    process.env.ADMIN_USER_IDS = `${alexId},${samId}`;
    const adminOverview = await request("/api/admin/creator/overview", { cookie: alexCookie });
    assert.equal(adminOverview.status, 200);
    const selfAgeVerification = await request(`/api/admin/users/${alexId}/age-verification`, {
      method: "POST",
      cookie: alexCookie,
      body: { verified: true, verificationReference: "admin-age-review-2026-002" },
    });
    assert.equal(selfAgeVerification.status, 403);
    const verifiedSamAge = await request(`/api/admin/users/${samId}/age-verification`, {
      method: "POST",
      cookie: alexCookie,
      body: { verified: true, verificationReference: "admin-age-review-2026-003" },
    });
    assert.equal(verifiedSamAge.status, 200);
    const verifiedAlexAge = await request(`/api/admin/users/${alexId}/age-verification`, {
      method: "POST",
      cookie: samCookie,
      body: { verified: true, verificationReference: "admin-age-review-2026-004" },
    });
    assert.equal(verifiedAlexAge.status, 200);
    const creatorRules = await request("/api/admin/creator/settings", {
      method: "PUT",
      cookie: alexCookie,
      body: { minAccountAgeDays: 0, minFollowers: 0, minQualifiedViews: 1 },
    });
    assert.equal(creatorRules.status, 200);
    const legacyQualifiedViewId = randomUUID();
    const legacyCompletedAt = Date.now();
    app.locals.db.prepare(`
      INSERT INTO video_view_sessions (id, post_id, viewer_id, started_at, completed_at, qualified, risk_code, day_key)
      VALUES (?, ?, ?, ?, ?, 1, '', ?)
    `).run(
      legacyQualifiedViewId,
      videoPostId,
      samId,
      legacyCompletedAt - 10_000,
      legacyCompletedAt,
      new Date(legacyCompletedAt).toISOString().slice(0, 10),
    );
    const applicationId = app.locals.db.prepare("SELECT id FROM creator_applications WHERE user_id = ?").get(alexId).id;
    const review = await request(`/api/admin/creator/applications/${applicationId}/review`, {
      method: "POST",
      cookie: alexCookie,
      body: {
        status: "approved",
        identityStatus: "verified",
        communityStatus: "compliant",
        reason: "",
        verificationNote: "Verified through sandbox identity provider reference.",
      },
    });
    assert.equal(review.status, 200);
    process.env.LIVEKIT_URL = "wss://livekit.example.test";
    process.env.LIVEKIT_API_KEY = "test-livekit-key";
    process.env.LIVEKIT_API_SECRET = "test-livekit-secret";
    const liveStart = await request("/api/creator/live", {
      method: "POST",
      cookie: alexCookie,
      body: { title: "Creator stream", coverUrl: null },
    });
    assert.equal(liveStart.status, 201);
    assert.equal(typeof liveStart.data.token, "string");
    const liveJoin = await request(`/api/creator/live/${liveStart.data.broadcast.id}/join`, {
      method: "POST",
      cookie: samCookie,
    });
    assert.equal(liveJoin.status, 200);
    const liveHeartbeat = await request(`/api/creator/live/${liveStart.data.broadcast.id}/heartbeat`, {
      method: "POST",
      cookie: samCookie,
    });
    assert.equal(liveHeartbeat.data.active, true);
    const liveComment = await request(`/api/creator/live/${liveStart.data.broadcast.id}/comments`, {
      method: "POST",
      cookie: samCookie,
      body: { text: "Hello from the real-time stream." },
    });
    assert.equal(liveComment.status, 201);
    const liveReaction = await request(`/api/creator/live/${liveStart.data.broadcast.id}/like`, {
      method: "POST",
      cookie: samCookie,
    });
    assert.equal(liveReaction.data.likes, 1);
    const liveShare = await request(`/api/creator/live/${liveStart.data.broadcast.id}/share`, {
      method: "POST",
      cookie: samCookie,
    });
    assert.equal(liveShare.data.recorded, true);
    const liveDiscovery = await request("/api/creator/live", { cookie: samCookie });
    assert.equal(liveDiscovery.data.broadcasts[0].viewers, 1);
    const today = new Date().toISOString().slice(0, 10);
    const revenue = await request("/api/admin/creator/revenue", {
      method: "POST",
      cookie: alexCookie,
      body: {
        source: "sponsorship",
        externalReference: "sandbox-statement-1",
        periodStart: today,
        periodEnd: today,
        currency: "NGN",
        grossAmountMinor: 100000,
        expensesMinor: 10000,
        evidenceNote: "Sandbox settlement report verified.",
      },
    });
    assert.equal(revenue.status, 201);
    assert.equal(revenue.data.creatorPoolMinor, 45000);
    const duplicateRevenue = await request("/api/admin/creator/revenue", {
      method: "POST",
      cookie: alexCookie,
      body: {
        source: "sponsorship",
        externalReference: "sandbox-statement-1",
        periodStart: today,
        periodEnd: today,
        currency: "NGN",
        grossAmountMinor: 100000,
        expensesMinor: 10000,
        evidenceNote: "Sandbox settlement report verified.",
      },
    });
    assert.equal(duplicateRevenue.status, 409);
    const allocation = await request(`/api/admin/creator/revenue/${revenue.data.fundId}/allocate`, {
      method: "POST",
      cookie: alexCookie,
    });
    assert.equal(allocation.status, 503);
    assert.match(allocation.data.error, /paused until playback can be verified/);
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM creator_reward_allocations WHERE fund_id = ?")
      .get(revenue.data.fundId).count, 0);
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM creator_cash_ledger WHERE kind = 'video_reward'")
      .get().count, 0);
    const repeatedAllocation = await request(`/api/admin/creator/revenue/${revenue.data.fundId}/allocate`, {
      method: "POST",
      cookie: alexCookie,
    });
    assert.equal(repeatedAllocation.status, 503);
    app.locals.db.prepare(`
      INSERT INTO creator_cash_ledger (id, user_id, kind, amount_minor, currency, status, source_type, source_id, created_at)
      VALUES (?, ?, 'adjustment', 45000, 'NGN', 'confirmed', 'test_fixture', ?, ?)
    `).run(randomUUID(), alexId, "withdrawal-test-funds", Date.now());
    app.locals.db.prepare(`
      INSERT INTO creator_cash_ledger (id, user_id, kind, amount_minor, currency, status, source_type, source_id, created_at)
      VALUES (?, ?, 'video_reward', 10000, 'NGN', 'confirmed', 'test_fixture', ?, ?)
    `).run(randomUUID(), alexId, "legacy-video-reward", Date.now());
    process.env.PAYSTACK_SECRET_KEY = "test-paystack-secret";
    process.env.PAYSTACK_CALLBACK_URL = "https://example.test/payment-complete";
    process.env.PAYSTACK_CURRENCY = "NGN";
    process.env.PAYSTACK_TRANSFER_ENABLED = "true";
    process.env.CREATOR_REWARD_BALANCES_RECONCILED = "false";
    process.env.GIFT_COIN_PRICE_KOBO = "2";
    process.env.MIN_WITHDRAWAL_MINOR = "10000";
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url === "https://api.paystack.co/transaction/initialize") {
        return new Response(JSON.stringify({
          status: true,
          data: { authorization_url: "https://checkout.example.test", reference: JSON.parse(options.body).reference },
        }), { status: 200 });
      }
      if (url === "https://api.paystack.co/transferrecipient") {
        return new Response(JSON.stringify({ status: true, data: { recipient_code: "RCP_test" } }), { status: 200 });
      }
      if (url === "https://api.paystack.co/transfer") {
        return new Response(JSON.stringify({ status: true, data: { status: "pending" } }), { status: 200 });
      }
      return originalCreatorFetch(input, options);
    };
    const giftOrder = await request("/api/creator/wallet/gift-orders", {
      method: "POST",
      cookie: samCookie,
      body: { coins: 100 },
    });
    assert.equal(giftOrder.status, 201);
    assert.equal(giftOrder.data.status, "pending");
    const paymentEvent = {
      event: "charge.success",
      data: { reference: giftOrder.data.reference, status: "success", amount: 200, currency: "NGN" },
    };
    const paymentSignature = createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(paymentEvent)).digest("hex");
    const invalidPaymentWebhook = await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": "invalid" },
      body: paymentEvent,
    });
    assert.equal(invalidPaymentWebhook.status, 401);
    const paymentWebhook = await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": paymentSignature },
      body: paymentEvent,
    });
    assert.equal(paymentWebhook.status, 200);
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": paymentSignature },
      body: paymentEvent,
    });
    assert.equal((await request("/api/creator/wallet", { cookie: samCookie })).data.virtualGiftCoins, 100);
    const liveGift = await request(`/api/creator/live/${liveStart.data.broadcast.id}/gifts`, {
      method: "POST",
      cookie: samCookie,
      body: { giftId: "heart", idempotencyKey: "live_gift_test_key_0001" },
    });
    assert.equal(liveGift.status, 201);
    const duplicateLiveGift = await request(`/api/creator/live/${liveStart.data.broadcast.id}/gifts`, {
      method: "POST",
      cookie: samCookie,
      body: { giftId: "heart", idempotencyKey: "live_gift_test_key_0001" },
    });
    assert.equal(duplicateLiveGift.data.duplicate, true);
    assert.equal((await request("/api/creator/wallet", { cookie: samCookie })).data.virtualGiftCoins, 90);
    const liveInteractions = await request(`/api/creator/live/${liveStart.data.broadcast.id}/comments?after=0`, { cookie: alexCookie });
    assert.equal(liveInteractions.data.comments.some((item) => item.text === "Hello from the real-time stream."), true);
    assert.equal(liveInteractions.data.gifts[0].name, "Heart");
    const liveEnd = await request(`/api/creator/live/${liveStart.data.broadcast.id}/end`, {
      method: "POST",
      cookie: alexCookie,
    });
    assert.equal(liveEnd.data.ended, true);
    const withdrawalBody = {
      amountMinor: 20000,
      accountName: "Alex Doe",
      accountNumber: "1234567890",
      bankCode: "999",
      idempotencyKey: "withdrawal_test_key_0001",
    };
    process.env.PUBLIC_ORIGIN = baseUrl;
    const withdrawalWithoutOrigin = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      body: withdrawalBody,
    });
    assert.equal(withdrawalWithoutOrigin.status, 403);
    const withdrawalFromUntrustedOrigin = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      headers: { Origin: "https://attacker.example" },
      body: withdrawalBody,
    });
    assert.equal(withdrawalFromUntrustedOrigin.status, 403);
    const withdrawalFromForm = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      headers: { Origin: baseUrl, "Content-Type": "application/x-www-form-urlencoded" },
      body: withdrawalBody,
    });
    assert.equal(withdrawalFromForm.status, 415);
    const withdrawalWithUnreconciledRewards = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      headers: { Origin: baseUrl },
      body: withdrawalBody,
    });
    assert.equal(withdrawalWithUnreconciledRewards.status, 503);
    assert.match(withdrawalWithUnreconciledRewards.data.error, /must be reconciled/);
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM withdrawals WHERE user_id = ?").get(alexId).count, 0);
    assert.equal((await request("/api/creator/wallet", { cookie: alexCookie })).data.withdrawalConfigured, false);
    process.env.CREATOR_REWARD_BALANCES_RECONCILED = "true";
    const withdrawal = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      headers: { Origin: baseUrl },
      body: withdrawalBody,
    });
    assert.equal(withdrawal.status, 202);
    assert.equal(withdrawal.data.status, "processing");
    assert.equal((await request("/api/creator/wallet", { cookie: alexCookie })).data.availableMinor, 35000);
    const duplicateWithdrawal = await request("/api/creator/wallet/withdrawals", {
      method: "POST",
      cookie: alexCookie,
      headers: { Origin: baseUrl },
      body: withdrawalBody,
    });
    assert.equal(duplicateWithdrawal.data.duplicate, true);
    const transferEvent = {
      event: "transfer.success",
      data: { reference: app.locals.db.prepare("SELECT provider_reference FROM withdrawals WHERE id = ?").get(withdrawal.data.withdrawalId).provider_reference, status: "success", amount: 20000, currency: "NGN" },
    };
    const transferSignature = createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(transferEvent)).digest("hex");
    const transferWebhook = await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": transferSignature },
      body: transferEvent,
    });
    assert.equal(transferWebhook.status, 200);
    const walletAfterPayout = await request("/api/creator/wallet", { cookie: alexCookie });
    assert.equal(walletAfterPayout.data.history[0].status, "completed");
    assert.equal(walletAfterPayout.data.availableMinor, 35000);
  } finally {
    globalThis.fetch = originalCreatorFetch;
    for (const name of creatorEnvNames) {
      if (previousCreatorEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousCreatorEnv[name];
    }
  }

  const liked = await request(`/api/posts/${postId}/likes`, { method: "POST", cookie: samCookie });
  assert.equal(liked.data.count, 1);
  assert.equal((await request(`/api/posts/${postId}/bookmarks`, { method: "POST", cookie: samCookie })).data.saved, true);
  assert.equal((await request(`/api/posts/${postId}/reposts`, { method: "POST", cookie: samCookie })).data.reposted, true);
  const comment = await request(`/api/posts/${postId}/comments`, {
    method: "POST",
    cookie: samCookie,
    body: { text: "Great post!" },
  });
  assert.equal(comment.status, 201);
  const attachedComment = await request(`/api/posts/${postId}/comments`, {
    method: "POST",
    cookie: samCookie,
    body: { kind: "photo", payload: { image: "data:image/png;base64,aGVsbG8=" } },
  });
  assert.equal(attachedComment.status, 201);
  const listedComments = await request(`/api/posts/${postId}/comments`, { cookie: alexCookie });
  assert.deepEqual(listedComments.data.comments[1].payload, { image: "data:image/png;base64,aGVsbG8=" });
  const feed = await request("/api/feed", { cookie: samCookie });
  const socialPost = feed.data.posts.find((item) => item.id === postId);
  assert.equal(socialPost.likes, 1);
  assert.equal(socialPost.comments, 2);
  assert.equal(socialPost.liked, true);
  assert.equal(socialPost.saved, true);
  assert.equal(socialPost.reposted, true);
  assert.equal(socialPost.user.id, alexId);
  for (let index = 0; index < 20; index += 1) {
    await request("/api/posts", {
      method: "POST",
      cookie: alexCookie,
      body: { caption: `Additional profile post ${index}` },
    });
  }
  const fullFeed = await request("/api/feed", { cookie: alexCookie });
  const fullOwnPosts = await request("/api/users/me/posts", { cookie: alexCookie });
  assert.equal(fullFeed.data.posts.length, 20);
  assert.equal(fullOwnPosts.data.posts.length, 22);
  assert.equal(fullOwnPosts.data.posts.some((item) => item.id === postId), true);

  const conversation = await request("/api/conversations", {
    method: "POST",
    cookie: alexCookie,
    body: { userId: samId },
  });
  assert.equal(conversation.status, 201);
  const conversationId = conversation.data.conversation.id;
  const message = await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: alexCookie,
    body: { text: "Hello Sam" },
  });
  assert.equal(message.status, 201);
  const messages = await request(`/api/conversations/${conversationId}/messages`, { cookie: samCookie });
  assert.equal(messages.data.messages[0].text, "Hello Sam");
  await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: alexCookie,
    body: { text: "Pick one", kind: "poll", payload: { question: "Pick one", options: [{ label: "A", votes: 0 }, { label: "B", votes: 0 }] } },
  });
  const thread = await request(`/api/conversations/${conversationId}/messages`, { cookie: samCookie });
  const poll = thread.data.messages.find((item) => item.kind === "poll");
  const voted = await request(`/api/conversations/${conversationId}/messages/${poll.id}/votes`, {
    method: "POST",
    cookie: samCookie,
    body: { optionIndex: 1 },
  });
  assert.equal(voted.data.options[1].votes, 1);

  const privateDelete = await request(`/api/conversations/${conversationId}/messages/${message.data.message.id}?scope=me`, {
    method: "DELETE",
    cookie: samCookie,
  });
  assert.equal(privateDelete.status, 204);
  const samMessages = await request(`/api/conversations/${conversationId}/messages`, { cookie: samCookie });
  assert.equal(samMessages.data.messages.some((item) => item.id === message.data.message.id), false);
  const alexMessages = await request(`/api/conversations/${conversationId}/messages`, { cookie: alexCookie });
  assert.equal(alexMessages.data.messages.some((item) => item.id === message.data.message.id), true);
  const blockConversation = await request(`/api/users/${alexId}/block`, {
    method: "POST",
    cookie: samCookie,
  });
  assert.equal(blockConversation.status, 200);
  const blockedSenderHistory = await request(`/api/conversations/${conversationId}/messages`, { cookie: alexCookie });
  assert.equal(blockedSenderHistory.status, 404);
  const blockedConversationSend = await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: samCookie,
    body: { text: "This must not be delivered" },
  });
  assert.equal(blockedConversationSend.status, 403);
  const blockedConversationCreate = await request("/api/conversations", {
    method: "POST",
    cookie: samCookie,
    body: { userId: alexId },
  });
  assert.equal(blockedConversationCreate.status, 403);
  const unblockConversation = await request(`/api/users/${alexId}/block`, {
    method: "DELETE",
    cookie: samCookie,
  });
  assert.equal(unblockConversation.data.blocked, false);
  const messageAfterUnblock = await request(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    cookie: samCookie,
    body: { text: "The block was removed" },
  });
  assert.equal(messageAfterUnblock.status, 201);

  const previousApiKey = process.env.GROQ_API_KEY;
  const previousModel = process.env.GROQ_MODEL;
  const previousVisionModel = process.env.CLOUDFLARE_VISION_MODEL;
  const previousOpenAiKey = process.env.OPENAI_API_KEY;
  const previousCloudflareAccountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousCloudflareApiToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousReplicateToken = process.env.REPLICATE_API_TOKEN;
  const previousReplicateModel = process.env.REPLICATE_VIDEO_MODEL;
  const originalFetch = globalThis.fetch;
  try {
    delete process.env.GROQ_API_KEY;
    const unconfiguredAi = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { messages: [{ role: "user", content: "hello" }] },
    });
    assert.equal(unconfiguredAi.status, 503);
    assert.match(unconfiguredAi.data.error, /Set GROQ_API_KEY/);

    process.env.GROQ_API_KEY = "test-groq-key";
    process.env.GROQ_MODEL = "openai/gpt-oss-120b";
    process.env.CLOUDFLARE_ACCOUNT_ID = "test-cloudflare-account";
    process.env.CLOUDFLARE_API_TOKEN = "test-cloudflare-token";
    process.env.CLOUDFLARE_VISION_MODEL = "@cf/llava-hf/llava-1.5-7b-hf";
    let providerRequest;
    let visionRequest;
    globalThis.fetch = async (input, options) => {
      if (String(input) === "https://api.groq.com/openai/v1/chat/completions") {
        providerRequest = { headers: options.headers, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({
          choices: [{ message: { content: "[[MOOD:happy]] Hello from Martin." } }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (String(input) === "https://api.cloudflare.com/client/v4/accounts/test-cloudflare-account/ai/run/@cf/llava-hf/llava-1.5-7b-hf") {
        visionRequest = { headers: options.headers, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({
          success: true,
          result: { description: "I can see a small image." },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, options);
    };
    const aiReply = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { system: "Be useful.", messages: [{ role: "user", content: "hello" }] },
    });
    assert.equal(aiReply.status, 200);
    assert.equal(aiReply.data.content[0].text, "[[MOOD:happy]] Hello from Martin.");
    assert.equal(providerRequest.body.model, "openai/gpt-oss-120b");
    const imageAiReply = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: {
        max_tokens: 1200,
        messages: [{ role: "user", content: "What is in this photo?", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=" }],
      },
    });
    assert.equal(imageAiReply.status, 200);
    assert.equal(imageAiReply.data.content[0].text, "[[MOOD:happy]] I can see a small image.");
    assert.equal(visionRequest.headers.Authorization, "Bearer test-cloudflare-token");
    assert.equal(visionRequest.body.max_tokens, 1024);
    assert.deepEqual(visionRequest.body.image, [...Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=", "base64")]);
    assert.match(visionRequest.body.prompt, /What is in this photo\?/);
    globalThis.fetch = async (input, options) => {
      if (String(input).includes("/ai/run/")) {
        return new Response(JSON.stringify({ success: false, errors: [{ message: "max_tokens must be <= 1024" }] }), { status: 400 });
      }
      return originalFetch(input, options);
    };
    const visionProviderError = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { messages: [{ role: "user", content: "What is in this photo?", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=" }] },
    });
    assert.equal(visionProviderError.status, 502);
    assert.match(visionProviderError.data.error, /max_tokens must be <= 1024/);
    globalThis.fetch = async (input, options) => {
      if (String(input).includes("/ai/run/")) {
        return new Response(JSON.stringify({ success: false, errors: [{ message: "request body too large" }] }), { status: 413 });
      }
      return originalFetch(input, options);
    };
    const oversizedVisionImage = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { messages: [{ role: "user", content: "What is in this photo?", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/1ioAAAAASUVORK5CYII=" }] },
    });
    assert.equal(oversizedVisionImage.status, 502);
    assert.match(oversizedVisionImage.data.error, /too large for Cloudflare to analyze/);
    const invalidAiImage = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { messages: [{ role: "assistant", content: "Invalid", image: "data:text/plain;base64,Zm9v" }] },
    });
    assert.equal(invalidAiImage.status, 400);
    globalThis.fetch = async (input, options) => {
      if (String(input) === "https://api.groq.com/openai/v1/chat/completions") {
        return new Response(JSON.stringify({ choices: [{ message: { content: " " } }] }), { status: 200 });
      }
      return originalFetch(input, options);
    };
    const emptyAiReply = await request("/api/chat", {
      method: "POST",
      cookie: alexCookie,
      body: { messages: [{ role: "user", content: "hello" }] },
    });
    assert.equal(emptyAiReply.status, 502);
    assert.match(emptyAiReply.data.error, /returned no reply/);
    delete process.env.OPENAI_API_KEY;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.REPLICATE_API_TOKEN;
    delete process.env.REPLICATE_VIDEO_MODEL;
    const unconfiguredImage = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean" },
    });
    assert.equal(unconfiguredImage.status, 503);

    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.CLOUDFLARE_ACCOUNT_ID = "test-cloudflare-account";
    process.env.CLOUDFLARE_API_TOKEN = "test-cloudflare-token";
    process.env.REPLICATE_API_TOKEN = "test-replicate-token";
    process.env.REPLICATE_VIDEO_MODEL = "test/video-model";
    let returnPendingVideo = false;
    let failOpenAi = false;
    let openAiErrorCode = null;
    let cloudflareRequest;
    let openAiRequest;
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url === "https://api.cloudflare.com/client/v4/accounts/test-cloudflare-account/ai/run/@cf/black-forest-labs/flux-1-schnell") {
        cloudflareRequest = { headers: options.headers, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({
          success: true,
          result: { image: "Zmx1eC1pbWFnZQ==" },
        }), { status: 200 });
      }
      if (url === "https://api.replicate.com/v1/predictions/prediction-1") {
        return new Response(JSON.stringify({
          id: "prediction-1",
          status: "succeeded",
          output: "https://replicate.delivery/video.mp4",
        }), { status: 200 });
      }
      if (url === "https://api.openai.com/v1/images/generations") {
        if (failOpenAi) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        assert.equal(options.headers.Authorization, "Bearer " + process.env.OPENAI_API_KEY);
        openAiRequest = JSON.parse(options.body);
        assert.equal(openAiRequest.model, "gpt-image-1");
        if (openAiErrorCode) {
          return new Response(JSON.stringify({ error: { code: openAiErrorCode } }), { status: 429 });
        }
        return new Response(JSON.stringify({ data: [{ b64_json: "aGVsbG8=" }] }), { status: 200 });
      }
      if (url === "https://api.replicate.com/v1/models/test/video-model/predictions") {
        assert.equal(options.headers.Authorization, "Bearer " + process.env.REPLICATE_API_TOKEN);
        return new Response(JSON.stringify({
          id: "prediction-1",
          status: returnPendingVideo ? "processing" : "succeeded",
          output: "https://replicate.delivery/video.mp4",
        }), { status: 200 });
      }
      if (url === "https://replicate.delivery/video.mp4") {
        return new Response(Buffer.from([0, 0, 0, 12, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]), {
          status: 200,
          headers: { "Content-Type": "video/mp4" },
        });
      }
      return originalFetch(input, options);
    };
    const mediaProviders = await request("/api/media/providers", { cookie: alexCookie });
    assert.equal(mediaProviders.data.image, true);
    const cloudflareImageGeneration = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean", dataSaver: true },
    });
    assert.equal(cloudflareImageGeneration.status, 200);
    assert.equal(cloudflareImageGeneration.data.provider, "cloudflare");
    assert.equal(cloudflareImageGeneration.data.mediaUrl, "data:image/jpeg;base64,Zmx1eC1pbWFnZQ==");
    assert.equal(cloudflareRequest.headers.Authorization, "Bearer " + process.env.CLOUDFLARE_API_TOKEN);
    assert.equal(cloudflareRequest.body.prompt, "A sunrise over the ocean");
    assert.equal(cloudflareRequest.body.steps, 4);
    assert.equal(cloudflareRequest.body.width, 768);
    assert.equal(cloudflareRequest.body.height, 768);

    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    failOpenAi = true;
    const unreachableOpenAi = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean" },
    });
    assert.equal(unreachableOpenAi.status, 502);
    assert.match(unreachableOpenAi.data.error, /Could not reach OpenAI/);
    assert.match(unreachableOpenAi.data.error, /CLOUDFLARE_ACCOUNT_ID/);
    failOpenAi = false;
    const imageGeneration = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean", dataSaver: true },
    });
    assert.equal(imageGeneration.status, 200);
    assert.equal(openAiRequest.quality, "low");
    assert.equal(imageGeneration.data.mediaUrl, "data:image/png;base64,aGVsbG8=");
    process.env.REPLICATE_VIDEO_MODEL = "invalid/model/format";
    const imageWithInvalidVideoModel = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean" },
    });
    assert.equal(imageWithInvalidVideoModel.status, 200);
    assert.equal(imageWithInvalidVideoModel.data.mediaUrl, "data:image/png;base64,aGVsbG8=");
    process.env.REPLICATE_VIDEO_MODEL = "test/video-model";
    openAiErrorCode = "insufficient_quota";
    const exhaustedImageQuota = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean" },
    });
    assert.equal(exhaustedImageQuota.status, 503);
    assert.match(exhaustedImageQuota.data.error, /no available API quota/);
    assert.match(exhaustedImageQuota.data.error, /configure CLOUDFLARE_ACCOUNT_ID/);
    openAiErrorCode = "rate_limit_exceeded";
    const rateLimitedImage = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "image", prompt: "A sunrise over the ocean" },
    });
    assert.equal(rateLimitedImage.status, 503);
    assert.match(rateLimitedImage.data.error, /being rate limited/);
    openAiErrorCode = null;
    returnPendingVideo = true;
    const videoGeneration = await request("/api/media/generate", {
      method: "POST",
      cookie: alexCookie,
      body: { kind: "video", prompt: "A sailboat in the sunset" },
    });
    assert.equal(videoGeneration.status, 202);
    assert.equal(typeof videoGeneration.data.jobId, "string");
    const otherUserVideoStatus = await request(`/api/media/generate/jobs/${videoGeneration.data.jobId}`, {
      cookie: samCookie,
    });
    assert.equal(otherUserVideoStatus.status, 404);
    const completedVideo = await request(`/api/media/generate/jobs/${videoGeneration.data.jobId}`, {
      cookie: alexCookie,
    });
    assert.equal(completedVideo.status, 200);
    assert.equal(completedVideo.data.status, "succeeded");
    assert.equal(completedVideo.data.mediaUrl, "https://replicate.delivery/video.mp4");
    const generatedHistory = await request("/api/ai/conversations", {
      method: "POST",
      cookie: alexCookie,
      body: { title: "Generated media" },
    });
    const generatedConversationId = generatedHistory.data.conversation.id;
    const savedImage = await request(`/api/ai/conversations/${generatedConversationId}/messages`, {
      method: "POST",
      cookie: alexCookie,
      body: {
        role: "assistant",
        content: "Generated image: A sunrise over the ocean",
        attachments: [{
          generated: true,
          kind: "image",
          prompt: "A sunrise over the ocean",
          mediaUrl: cloudflareImageGeneration.data.mediaUrl,
        }],
      },
    });
    assert.equal(savedImage.status, 201);
    const savedVideo = await request(`/api/ai/conversations/${generatedConversationId}/messages`, {
      method: "POST",
      cookie: alexCookie,
      body: {
        role: "assistant",
        content: "Generated video: A sailboat in the sunset",
        attachments: [{
          generated: true,
          kind: "video",
          prompt: "A sailboat in the sunset",
          mediaUrl: completedVideo.data.mediaUrl,
        }],
      },
    });
    assert.equal(savedVideo.status, 201);
    assert.match(savedVideo.data.message.attachments[0].mediaUrl, /^data:video\/mp4;base64,/);
    const savedHistory = await request(`/api/ai/conversations/${generatedConversationId}/messages`, { cookie: alexCookie });
    assert.deepEqual(savedHistory.data.messages.map((message) => message.attachments[0]?.kind), ["image", "video"]);
    assert.equal(savedHistory.data.messages[0].attachments[0].prompt, "A sunrise over the ocean");
    assert.equal((await request(`/api/ai/conversations/${generatedConversationId}/messages`, { cookie: samCookie })).status, 404);
    const rejectedVideoUrl = await request(`/api/ai/conversations/${generatedConversationId}/messages`, {
      method: "POST",
      cookie: alexCookie,
      body: {
        role: "assistant",
        content: "Generated video",
        attachments: [{
          generated: true,
          kind: "video",
          prompt: "A sailboat",
          mediaUrl: "https://127.0.0.1/private",
        }],
      },
    });
    assert.equal(rejectedVideoUrl.status, 400);
    assert.equal(providerRequest.headers.Authorization, "Bearer " + process.env.GROQ_API_KEY);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previousModel;
    if (previousVisionModel === undefined) delete process.env.CLOUDFLARE_VISION_MODEL;
    else process.env.CLOUDFLARE_VISION_MODEL = previousVisionModel;
    if (previousOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousOpenAiKey;
    if (previousCloudflareAccountId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousCloudflareAccountId;
    if (previousCloudflareApiToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousCloudflareApiToken;
    if (previousReplicateToken === undefined) delete process.env.REPLICATE_API_TOKEN;
    else process.env.REPLICATE_API_TOKEN = previousReplicateToken;
    if (previousReplicateModel === undefined) delete process.env.REPLICATE_VIDEO_MODEL;
    else process.env.REPLICATE_VIDEO_MODEL = previousReplicateModel;
  }

  const logout = await request("/api/auth/logout", { method: "POST", cookie: alexCookie });
  assert.equal(logout.status, 204);
  const protectedRequest = await request("/api/feed");
  assert.equal(protectedRequest.status, 401);
  const protectedAiRequest = await request("/api/chat", {
    method: "POST",
    body: { messages: [{ role: "user", content: "hello" }] },
  });
  assert.equal(protectedAiRequest.status, 401);
});

test("verifies badges and paid promotions only from authorized reviews and signed payments", async () => {
  const previousEnv = {};
  const envNames = ["ADMIN_USER_IDS", "APP_CREATOR_USER_ID", "PAYSTACK_SECRET_KEY", "PAYSTACK_CALLBACK_URL", "PAYSTACK_CURRENCY", "VERIFICATION_MONTHLY_PRICE_MINOR", "VERIFICATION_PAYSTACK_PLAN_CODE"];
  for (const name of envNames) previousEnv[name] = process.env[name];
  const originalFetch = globalThis.fetch;
  try {
    const owner = await request("/api/auth/signup", {
      method: "POST",
      body: { identifier: "verification-owner@example.com", password: "secure-password-1", name: "Verified Owner" },
    });
    const moderator = await request("/api/auth/signup", {
      method: "POST",
      body: { identifier: "verification-moderator@example.com", password: "secure-password-2", name: "Moderator" },
    });
    const viewer = await request("/api/auth/signup", {
      method: "POST",
      body: { identifier: "verification-viewer@example.com", password: "secure-password-3", name: "Viewer" },
    });
    process.env.ADMIN_USER_IDS = moderator.data.user.id;
    process.env.APP_CREATOR_USER_ID = moderator.data.user.id;
    process.env.PAYSTACK_SECRET_KEY = "test-verification-secret";
    process.env.PAYSTACK_CALLBACK_URL = "https://example.test/payment-complete";
    process.env.PAYSTACK_CURRENCY = "NGN";
    process.env.VERIFICATION_MONTHLY_PRICE_MINOR = "2500";
    process.env.VERIFICATION_PAYSTACK_PLAN_CODE = "PLN_verification_monthly";

    const fetchCalls = [];
    globalThis.fetch = async (input, options) => {
      const url = String(input);
      if (url === "https://api.paystack.co/transaction/initialize") {
        fetchCalls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({
          status: true,
          data: { authorization_url: "https://checkout.example.test/session", reference: JSON.parse(options.body).reference },
        }), { status: 200 });
      }
      if (url === "https://api.paystack.co/subscription/disable") {
        fetchCalls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ status: true, data: { status: "disabled" } }), { status: 200 });
      }
      if (url === "https://api.paystack.co/refund") {
        return new Response(JSON.stringify({ status: true, data: { status: "pending" } }), { status: 200 });
      }
      return originalFetch(input, options);
    };

    const initialVerification = await request("/api/verification", { cookie: owner.cookie });
    assert.equal(initialVerification.data.badge, null);
    assert.equal(initialVerification.data.paidVerification.configured, true);
    const checkout = await request("/api/verification/checkout", {
      method: "POST",
      cookie: owner.cookie,
      body: {},
    });
    assert.equal(checkout.status, 201);
    assert.equal(checkout.data.status, "pending");
    assert.equal(fetchCalls[0].plan, "PLN_verification_monthly");
    assert.equal(fetchCalls[0].amount, undefined);
    const duplicateCheckout = await request("/api/verification/checkout", {
      method: "POST",
      cookie: owner.cookie,
      body: {},
    });
    assert.equal(duplicateCheckout.status, 200);
    assert.equal(duplicateCheckout.data.reference, checkout.data.reference);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, null);

    const paymentEvent = {
      event: "charge.success",
      data: { reference: checkout.data.reference, status: "success", amount: 2500, currency: "NGN" },
    };
    const sign = (event) => createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(event)).digest("hex");
    const forgedAmount = { ...paymentEvent, data: { ...paymentEvent.data, amount: 1 } };
    const forgedSignature = sign(forgedAmount);
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": forgedSignature },
      body: forgedAmount,
    });
    assert.equal((await request("/api/verification", { cookie: owner.cookie })).data.badge, null);
    const invalidSignature = await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": "invalid" },
      body: paymentEvent,
    });
    assert.equal(invalidSignature.status, 401);
    const paymentWebhook = await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(paymentEvent) },
      body: paymentEvent,
    });
    assert.equal(paymentWebhook.status, 200);
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(paymentEvent) },
      body: paymentEvent,
    });
    assert.equal((await request("/api/verification", { cookie: owner.cookie })).data.badge, "paid");
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM verification_subscriptions WHERE user_id = ?").get(owner.data.user.id).count, 1);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, "paid");
    const subscriptionEvent = {
      event: "subscription.create",
      data: {
        subscription_code: "SUB_verification_owner",
        email_token: "provider-cancellation-token",
        customer: { email: "verification-owner@example.com", customer_code: "CUS_verification_owner" },
        plan: { plan_code: "PLN_verification_monthly" },
      },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(subscriptionEvent) },
      body: subscriptionEvent,
    })).status, 200);
    const originalExpiry = (await request("/api/verification", { cookie: owner.cookie })).data.subscription.expiresAt;
    const renewalEvent = {
      event: "invoice.update",
      data: {
        status: "success",
        reference: "renewal_verification_1",
        subscription_code: "SUB_verification_owner",
        amount: 2500,
        currency: "NGN",
        period_start: new Date(originalExpiry).toISOString(),
        period_end: new Date(originalExpiry + 30 * 86_400_000).toISOString(),
      },
    };
    const renewalSignature = sign(renewalEvent);
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": renewalSignature },
      body: renewalEvent,
    })).status, 200);
    assert.equal((await request("/api/verification", { cookie: owner.cookie })).data.subscription.expiresAt, originalExpiry + 30 * 86_400_000);
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": renewalSignature },
      body: renewalEvent,
    });
    assert.equal(app.locals.db.prepare("SELECT COUNT(*) AS count FROM verification_renewals WHERE reference = ?").get("renewal_verification_1").count, 1);
    const failedRenewalEvent = {
      event: "invoice.payment_failed",
      data: { reference: "renewal_failure_1", subscription_code: "SUB_verification_owner" },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(failedRenewalEvent) },
      body: failedRenewalEvent,
    })).status, 200);
    assert.ok((await request("/api/verification", { cookie: owner.cookie })).data.subscription.renewalFailedAt);
    const recoveredRenewalEvent = {
      event: "invoice.update",
      data: {
        status: "success",
        reference: "renewal_verification_2",
        subscription_code: "SUB_verification_owner",
        amount: 2500,
        currency: "NGN",
        period_start: new Date(originalExpiry + 30 * 86_400_000).toISOString(),
        period_end: new Date(originalExpiry + 60 * 86_400_000).toISOString(),
      },
    };
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(recoveredRenewalEvent) },
      body: recoveredRenewalEvent,
    });
    const recoveredSubscription = (await request("/api/verification", { cookie: owner.cookie })).data.subscription;
    assert.equal(recoveredSubscription.expiresAt, originalExpiry + 60 * 86_400_000);
    assert.equal(recoveredSubscription.renewalFailedAt, null);
    const cancellation = await request("/api/verification/subscription/cancel", {
      method: "POST",
      cookie: owner.cookie,
      body: {},
    });
    assert.equal(cancellation.data.cancelAtPeriodEnd, true);
    assert.equal(cancellation.data.status, "active");
    assert.equal((await request("/api/verification", { cookie: owner.cookie })).data.badge, "paid");
    assert.equal(fetchCalls.at(-1).code, "SUB_verification_owner");
    assert.equal(fetchCalls.at(-1).token, "provider-cancellation-token");
    assert.equal(app.locals.db.prepare("SELECT provider_email_token FROM verification_subscriptions WHERE user_id = ?").get(owner.data.user.id).provider_email_token.includes("provider-cancellation-token"), false);
    const verificationRefund = {
      event: "refund.processed",
      data: { reference: "refund_verification_1", transaction_reference: checkout.data.reference, amount: 2500, currency: "NGN" },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(verificationRefund) },
      body: verificationRefund,
    })).status, 200);
    assert.equal(app.locals.db.prepare("SELECT status FROM verification_payments WHERE reference = ?").get(checkout.data.reference).status, "refunded");
    app.locals.db.prepare("UPDATE verification_subscriptions SET status = 'active', expires_at = ? WHERE user_id = ?")
      .run(Date.now() - 1, owner.data.user.id);
    const expiredVerification = await request("/api/verification", { cookie: owner.cookie });
    assert.equal(expiredVerification.data.subscription.status, "expired");
    assert.equal(expiredVerification.data.badge, null);

    const failedCheckout = await request("/api/verification/checkout", {
      method: "POST",
      cookie: owner.cookie,
      body: {},
    });
    const failedPaymentEvent = {
      event: "charge.failed",
      data: { reference: failedCheckout.data.reference, status: "failed", amount: 2500, currency: "NGN" },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(failedPaymentEvent) },
      body: failedPaymentEvent,
    })).status, 200);
    assert.equal(app.locals.db.prepare("SELECT status FROM verification_payments WHERE reference = ?").get(failedCheckout.data.reference).status, "failed");
    assert.equal((await request("/api/verification", { cookie: owner.cookie })).data.badge, null);
    assert.notEqual((await request("/api/verification", {
      method: "POST",
      cookie: owner.cookie,
      body: { badge: "paid" },
    })).status, 200);

    const revocationCheckout = await request("/api/verification/checkout", {
      method: "POST",
      cookie: owner.cookie,
      body: {},
    });
    const revocationPaymentEvent = {
      event: "charge.success",
      data: { reference: revocationCheckout.data.reference, status: "success", amount: 2500, currency: "NGN" },
    };
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(revocationPaymentEvent) },
      body: revocationPaymentEvent,
    });
    const revocationSubscriptionEvent = {
      event: "subscription.create",
      data: {
        subscription_code: "SUB_verification_revoke",
        email_token: "provider-revocation-token",
        customer: { email: "verification-owner@example.com", customer_code: "CUS_verification_owner" },
        plan: { plan_code: "PLN_verification_monthly" },
      },
    };
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(revocationSubscriptionEvent) },
      body: revocationSubscriptionEvent,
    });
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, "paid");
    assert.equal((await request(`/api/admin/verifications/users/${owner.data.user.id}/revoke`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { kind: "paid", notes: "Subscription revoked for policy violation." },
    })).status, 200);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, null);

    const application = await request("/api/verification/applications", {
      method: "POST",
      cookie: owner.cookie,
      body: { kind: "business", applicantName: "Verified Owner", organizationName: "Example Studio", website: "https://studio.example", statement: "We are the official account for Example Studio." },
    });
    assert.equal(application.status, 201);
    assert.equal((await request(`/api/admin/verifications/${application.data.application.id}/review`, {
      method: "POST",
      cookie: viewer.cookie,
      body: { status: "approved", notes: "Checked" },
    })).status, 403);
    assert.equal((await request(`/api/admin/verifications/${application.data.application.id}/review`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { status: "approved", notes: "Public business records reviewed." },
    })).status, 200);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, "business");
    assert.equal((await request(`/api/admin/verifications/users/${owner.data.user.id}/revoke`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { kind: "business", notes: "Business ownership evidence expired." },
    })).status, 200);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, null);

    const configuredPromotion = await request("/api/admin/promotions/config", {
      method: "PUT",
      cookie: moderator.cookie,
      body: {
        minBudgetMinor: 1000,
        maxBudgetMinor: 100000,
        costPerThousandImpressionsMinor: 10000,
        taxBasisPoints: 0,
        currency: "NGN",
        durationsDays: [1],
        targetingOptions: ["everyone", "followers"],
      },
    });
    assert.equal(configuredPromotion.status, 200);
    const post = await request("/api/posts", {
      method: "POST",
      cookie: owner.cookie,
      body: {
        type: "video",
        caption: "Promotable video",
        media: [{ dataUrl: "data:video/mp4;base64,aGVsbG8=", isVideo: true }],
      },
    });
    assert.equal(post.status, 201);
    const campaignInput = {
      postId: post.data.post.id,
      budgetMinor: 10000,
      durationDays: 1,
      audience: "everyone",
      idempotencyKey: "promotion_request_test_0001",
    };
    const campaign = await request("/api/promotions/campaigns", {
      method: "POST",
      cookie: owner.cookie,
      body: campaignInput,
    });
    assert.equal(campaign.status, 201);
    assert.equal(campaign.data.status, "pending_payment");
    const duplicateCampaign = await request("/api/promotions/campaigns", {
      method: "POST",
      cookie: owner.cookie,
      body: campaignInput,
    });
    assert.equal(duplicateCampaign.data.duplicate, true);
    assert.equal(fetchCalls.filter((call) => call.metadata?.type === "promotion_campaign").length, 1);

    const campaignPaymentEvent = {
      event: "charge.success",
      data: { reference: campaign.data.reference, status: "success", amount: 10000, currency: "NGN" },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(campaignPaymentEvent) },
      body: campaignPaymentEvent,
    })).status, 200);
    assert.equal((await request("/api/promotions/campaigns", { cookie: owner.cookie })).data.campaigns[0].status, "pending_review");
    assert.equal((await request(`/api/admin/promotions/campaigns/${campaign.data.campaignId}/review`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { status: "approved" },
    })).status, 200);
    const sponsoredFeed = await request("/api/promotions/feed", { cookie: viewer.cookie });
    assert.equal(sponsoredFeed.data.campaigns[0].sponsored, true);
    assert.equal(sponsoredFeed.data.campaigns[0].user.username, owner.data.user.username);
    const delivered = sponsoredFeed.data.campaigns[0];
    assert.equal((await request(`/api/promotions/campaigns/${delivered.sponsorCampaignId}/views/${delivered.deliveryId}/complete`, {
      method: "POST",
      cookie: viewer.cookie,
      body: {},
    })).status, 400);
    assert.equal((await request(`/api/promotions/campaigns/${delivered.sponsorCampaignId}/views/${delivered.deliveryId}/start`, {
      method: "POST",
      cookie: viewer.cookie,
      body: {},
    })).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 3050));
    const paidView = await request(`/api/promotions/campaigns/${delivered.sponsorCampaignId}/views/${delivered.deliveryId}/complete`, {
      method: "POST",
      cookie: viewer.cookie,
      body: {},
    });
    assert.equal(paidView.status, 200);
    assert.equal(paidView.data.counted, true);
    const analytics = (await request("/api/promotions/campaigns", { cookie: owner.cookie })).data.campaigns[0];
    assert.equal(analytics.impressions, 1);
    assert.equal(analytics.paidViews, 1);
    assert.equal(analytics.organicViews, 0);
    assert.equal(analytics.totalViews, 1);
    assert.equal(analytics.spentMinor, 10);

    const rejectedCampaign = await request("/api/promotions/campaigns", {
      method: "POST",
      cookie: owner.cookie,
      body: { ...campaignInput, idempotencyKey: "promotion_request_test_0002" },
    });
    assert.equal(rejectedCampaign.status, 201);
    const rejectedPayment = {
      event: "charge.success",
      data: { reference: rejectedCampaign.data.reference, status: "success", amount: 10000, currency: "NGN" },
    };
    await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(rejectedPayment) },
      body: rejectedPayment,
    });
    assert.equal((await request(`/api/admin/promotions/campaigns/${rejectedCampaign.data.campaignId}/review`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { status: "rejected", reason: "Content is not eligible for promotion." },
    })).status, 200);
    assert.equal((await request("/api/promotions/campaigns", { cookie: owner.cookie })).data.campaigns[0].refundStatus, "requested");
    const campaignRefund = {
      event: "refund.processed",
      data: { reference: "refund_campaign_1", transaction_reference: rejectedCampaign.data.reference, amount: 10000, currency: "NGN" },
    };
    assert.equal((await request("/api/creator/paystack/webhook", {
      method: "POST",
      headers: { "x-paystack-signature": sign(campaignRefund) },
      body: campaignRefund,
    })).status, 200);
    assert.equal((await request("/api/promotions/campaigns", { cookie: owner.cookie })).data.campaigns[0].refundStatus, "processed");

    assert.equal((await request(`/api/admin/verifications/${application.data.application.id}/review`, {
      method: "POST",
      cookie: moderator.cookie,
      body: { status: "revoked", notes: "Verification withdrawn after review." },
    })).status, 200);
    assert.equal((await request(`/api/users/${owner.data.user.username}`, { cookie: viewer.cookie })).data.user.verified, null);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of envNames) {
      if (previousEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnv[name];
    }
  }
});
