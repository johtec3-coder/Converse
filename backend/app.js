import { asyncFilter, asyncFind } from "./asyncCollections.js";
import { createHash, createPrivateKey, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { createUpstashRateLimitStores } from "./rateLimitStore.js";
import { openAsyncSqliteDatabase } from "./asyncSqlite.js";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import * as oidc from "openid-client";
import { SignJWT } from "jose";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPostgresDatabase } from "./postgres.js";
import { assertSupabaseTarget } from "./supabaseTarget.js";
import { createSupabaseMediaStorage } from "./mediaStorage.js";
import { registerCreatorRoutes } from "./creator.js";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scrypt = promisify(scryptCallback);
const COOKIE_NAME = "converse_session";
const DAY = 24 * 60 * 60 * 1000;
const MAX_MEDIA_DATA_URL_LENGTH = 8 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requestWebAuthnConfig(req) {
  const configuredOrigin = process.env.PUBLIC_ORIGIN?.trim();
  if (process.env.NODE_ENV === "production" && !configuredOrigin) {
    fail(503, "Passkey sign-in requires PUBLIC_ORIGIN to be configured.");
  }
  const requestOrigin = process.env.NODE_ENV !== "production" ? req.get("origin") : null;
  const origin = new URL(configuredOrigin || requestOrigin || `${req.protocol}://${req.get("host")}`).origin;
  return { origin, rpID: new URL(origin).hostname };
}

async function setAuthSession(db, res, user, rememberMe = true) {
  const now = Date.now();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + (rememberMe ? 30 * DAY : DAY);
  await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(createHash("sha256").update(token).digest("hex"), user.id, expiresAt, now);
  setSessionCookie(res, token, expiresAt);
}

function oauthProviderConfigured(provider) {
  if (provider === "google") return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
  if (provider === "apple") return Boolean(
    process.env.APPLE_CLIENT_ID?.trim() && process.env.APPLE_TEAM_ID?.trim() &&
    process.env.APPLE_KEY_ID?.trim() && process.env.APPLE_PRIVATE_KEY?.trim(),
  );
  return false;
}

async function oidcConfiguration(provider) {
  const clientId = provider === "google" ? process.env.GOOGLE_CLIENT_ID.trim() : process.env.APPLE_CLIENT_ID.trim();
  let clientSecret = provider === "google" ? process.env.GOOGLE_CLIENT_SECRET.trim() : "";
  if (provider === "apple") {
    const now = Math.floor(Date.now() / 1000);
    const privateKey = createPrivateKey(process.env.APPLE_PRIVATE_KEY.replace(/\\n/g, "\n"));
    clientSecret = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: process.env.APPLE_KEY_ID.trim() })
      .setIssuer(process.env.APPLE_TEAM_ID.trim())
      .setSubject(clientId)
      .setAudience("https://appleid.apple.com")
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(privateKey);
  }
  const issuer = provider === "google" ? "https://accounts.google.com" : "https://appleid.apple.com";
  return oidc.discovery(new URL(issuer), clientId, { client_secret: clientSecret }, oidc.ClientSecretPost(clientSecret));
}

const fail = (status, message) => {
  throw new HttpError(status, message);
};

function normalizeIdentifier(value) {
  if (typeof value !== "string") return "";
  const normalized = value.trim().toLowerCase();
  const compactPhone = normalized.replace(/[\s()-]/g, "");
  return /^\+?[0-9]{7,15}$/.test(compactPhone) ? compactPhone : normalized;
}

function isValidIdentifier(value) {
  return value.length <= 254 && (
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ||
    /^\+?[0-9]{7,15}$/.test(value.replace(/[\s()-]/g, "")) ||
    /^[a-z0-9_.]{3,24}$/.test(value)
  );
}

async function publicUser(db, user) {
  const counts = await db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM follows WHERE followed_id = ?) AS followers,
      (SELECT COUNT(*) FROM follows WHERE follower_id = ?) AS following
  `).get(user.id, user.id);
  const approvedApplication = await db.prepare(`
    SELECT kind FROM verification_applications
    WHERE user_id = ? AND status = 'approved'
    ORDER BY CASE kind WHEN 'identity' THEN 0 ELSE 1 END LIMIT 1
  `).get(user.id);
  const paidVerification = await db.prepare(`
    SELECT expires_at FROM verification_subscriptions
    WHERE user_id = ? AND status = 'active' AND expires_at > ?
    ORDER BY expires_at DESC LIMIT 1
  `).get(user.id, Date.now());
  const verified = process.env.APP_CREATOR_USER_ID?.trim() === user.id
    ? "creator"
    : approvedApplication?.kind || (paidVerification ? "paid" : null);
  return {
    id: user.id,
    username: user.username,
    name: user.display_name,
    bio: user.bio,
    avatarUrl: await resolveMedia(db, user.avatar_url),
    coverUrl: await resolveMedia(db, user.cover_url),
    avatarGrad: parseJson(user.avatar_gradient_json, ["#FF6A3D", "#FF3D6A"]),
    coverGrad: parseJson(user.cover_gradient_json, ["#FF6A3D", "#3D7EFF"]),
    followers: counts.followers,
    following: counts.following,
    createdAt: user.created_at,
    verified,
    verificationExpiresAt: paidVerification?.expires_at || null,
  };
}

async function privateUser(db, user) {
  return {
    ...(await publicUser(db, user)),
    dateOfBirth: user.date_of_birth,
    gender: user.gender,
    location: user.location,
  };
}

async function isBlockedUser(db, firstUserId, secondUserId) {
  return Boolean(await db.prepare(`
    SELECT 1 FROM account_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(firstUserId, secondUserId, secondUserId, firstUserId));
}

async function isPrivateAccount(db, ownerId) {
  const preference = await db.prepare("SELECT preferences_json FROM user_preferences WHERE user_id = ?").get(ownerId);
  return parseJson(preference?.preferences_json, {}).private_account === true;
}

async function canViewUser(db, ownerId, viewerId) {
  if (ownerId === viewerId) return true;
  if (await isBlockedUser(db, ownerId, viewerId)) return false;
  if (!(await isPrivateAccount(db, ownerId))) return true;
  return Boolean(await db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(viewerId, ownerId));
}

async function requireViewablePost(db, postId, viewerId) {
  const post = await db.prepare("SELECT * FROM posts WHERE id = ?").get(postId);
  if (!post || !(await canViewUser(db, post.user_id, viewerId))) fail(404, "Post not found.");
  return post;
}

function readCookie(req, name) {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return null;
  }
}

function setSessionCookie(res, token, expiresAt) {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`);
}

async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const derived = await scrypt(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return { salt, hash: derived.toString("hex") };
}

async function verifyPassword(password, stored) {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !/^[a-f0-9]{128}$/i.test(expectedHex || "")) return false;
  const actual = await hashPassword(password, salt);
  return timingSafeEqual(Buffer.from(actual.hash, "hex"), Buffer.from(expectedHex, "hex"));
}

function cleanUsername(value) {
  return value.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24);
}

async function availableUsername(db, identifier) {
  const localPart = identifier.includes("@") ? identifier.split("@")[0] : identifier.replace(/\D/g, "");
  const base = cleanUsername(localPart) || "converseuser";
  let candidate = base.length >= 3 ? base : `${base}user`;
  let suffix = 1;
  while (await db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(candidate)) {
    const tail = String(suffix++);
    candidate = `${base.slice(0, 24 - tail.length)}${tail}`;
  }
  return candidate;
}

function paginationLimit(value, fallback = 20, maximum = 50) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

function parseJson(value, fallback = []) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function persistMedia(db, value, ownerId) {
  return db.mediaStorage ? db.mediaStorage.persist(value, ownerId) : value;
}

async function resolveMedia(db, value) {
  return db.mediaStorage ? db.mediaStorage.resolve(value) : value;
}

async function downloadGeneratedVideo(mediaUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(mediaUrl);
  } catch {
    fail(400, "Generated video URL is invalid.");
  }
  if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password || parsedUrl.port ||
    !(parsedUrl.hostname === "replicate.delivery" || parsedUrl.hostname.endsWith(".replicate.delivery"))) {
    fail(400, "Generated videos must come from the configured Replicate provider.");
  }

  let response;
  try {
    response = await fetch(parsedUrl, { signal: AbortSignal.timeout(30_000), redirect: "error" });
  } catch (error) {
    console.error("Generated video download failed:", error.name === "AbortError" ? "timeout" : error.cause?.code || error.message);
    fail(error.name === "AbortError" ? 504 : 502, "Could not save the generated video to history. Please try generating it again.");
  }
  if (!response.ok) fail(502, "The generated video is no longer available from the provider. Please generate it again.");
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!["video/mp4", "video/webm"].includes(contentType)) {
    fail(502, "The generated video provider returned an unsupported file type.");
  }
  const contentLength = Number(response.headers.get("content-length"));
  const maximumBytes = 8 * 1024 * 1024;
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
    fail(413, "This generated video is too large to keep in conversation history (maximum 8 MB).");
  }
  const chunks = [];
  let totalBytes = 0;
  try {
    for await (const chunk of response.body) {
      totalBytes += chunk.length;
      if (totalBytes > maximumBytes) fail(413, "This generated video is too large to keep in conversation history (maximum 8 MB).");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error("Generated video download failed:", error.name === "AbortError" ? "timeout" : error.cause?.code || error.message);
    fail(502, "Could not finish saving the generated video to history. Please try again.");
  }
  if (!totalBytes) fail(502, "The generated video provider returned an empty file.");
  return `data:${contentType};base64,${Buffer.concat(chunks).toString("base64")}`;
}

async function serializePost(db, post, viewerId) {
  const owner = await db.prepare("SELECT * FROM users WHERE id = ?").get(post.user_id);
  return {
    id: post.id,
    user: await publicUser(db, owner),
    caption: post.caption,
    type: post.type,
    media: await resolveMedia(db, parseJson(post.media_json)),
    music: await resolveMedia(db, parseJson(post.sound_json, null)),
    tags: parseJson(post.tags_json),
    location: post.location,
    likes: (await db.prepare("SELECT COUNT(*) AS count FROM likes WHERE post_id = ?").get(post.id)).count,
    comments: (await db.prepare("SELECT COUNT(*) AS count FROM comments WHERE post_id = ?").get(post.id)).count,
    liked: Boolean(await db.prepare("SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?").get(post.id, viewerId)),
    saved: Boolean(await db.prepare("SELECT 1 FROM bookmarks WHERE post_id = ? AND user_id = ?").get(post.id, viewerId)),
    reposted: Boolean(await db.prepare("SELECT 1 FROM reposts WHERE post_id = ? AND user_id = ?").get(post.id, viewerId)),
    createdAt: post.created_at,
    updatedAt: post.updated_at,
  };
}

function validateMedia(media) {
  if (media === undefined) return [];
  if (!Array.isArray(media) || media.length > 10) fail(400, "Media must be an array of at most 10 items.");
  return media.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail(400, "Invalid media item.");
    const url = item.url ?? item.dataUrl;
    if (typeof url !== "string" || url.length > MAX_MEDIA_DATA_URL_LENGTH) fail(400, "Media URL is invalid or too large.");
    if (!/^https:\/\/\S+$/i.test(url) && !/^data:(?:image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm)|audio\/(?:webm|ogg|mpeg|mp4));base64,[a-z0-9+/=]+$/i.test(url)) {
      fail(400, "Media must be an HTTPS URL or supported media data URL.");
    }
    if (item.isVideo === true && /^data:/i.test(url) && !/^data:video\/(?:mp4|webm);base64,/i.test(url)) {
      fail(400, "Video posts must use a supported video file.");
    }
    if (item.isVideo !== true && /^data:video\//i.test(url)) fail(400, "Video files must be marked as video media.");
    const filter = typeof item.filter === "string" ? item.filter : "none";
    if (filter !== "none" && !/^(?:(?:brightness|contrast|saturate|hue-rotate|sepia|grayscale|invert|blur)\(-?[\d.]+(?:deg|px)?\)\s*)+$/.test(filter)) {
      fail(400, "Media filter is invalid.");
    }
    return { url, isVideo: item.isVideo === true, filter };
  });
}

function validatePostSound(sound) {
  if (sound === undefined || sound === null) return null;
  if (!sound || typeof sound !== "object" || Array.isArray(sound)) fail(400, "Sound metadata is invalid.");
  const title = typeof sound.title === "string" ? sound.title.trim() : "";
  const artist = typeof sound.artist === "string" ? sound.artist.trim() : "";
  const audioUrl = sound.audioUrl;
  if (!title || title.length > 120 || !artist || artist.length > 120) fail(400, "Sound title and artist are required.");
  if (typeof audioUrl !== "string" || audioUrl.length > MAX_MEDIA_DATA_URL_LENGTH ||
    !/^https:\/\/\S+$/i.test(audioUrl) && !/^data:audio\/(?:webm|ogg|mpeg|mp4);base64,[a-z0-9+/=]+$/i.test(audioUrl)) {
    fail(400, "Sound must reference a supported audio file.");
  }
  if (sound.licenseConfirmed !== true) fail(400, "Confirm that you have the rights to use this audio.");
  return { title, artist, audioUrl, licenseConfirmed: true, reusable: true };
}

export function createApp({ databasePath, mediaStorage: configuredMediaStorage } = {}) {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (Boolean(upstashUrl) !== Boolean(upstashToken)) {
    throw new Error("Configure both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to enable shared rate limiting.");
  }
  if (process.env.NODE_ENV === "production") {
    if (!databaseUrl) throw new Error("DATABASE_URL must be configured for production; local SQLite is not supported for public production.");
    if (!upstashUrl) throw new Error("Configure Upstash Redis credentials for shared production rate limiting.");
    if (!configuredMediaStorage && (
      !process.env.SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      !process.env.SUPABASE_STORAGE_BUCKET?.trim()
    )) {
      throw new Error("Configure Supabase Storage for production uploads.");
    }
    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
    let publicUrl;
    try {
      publicUrl = new URL(publicOrigin);
    } catch {
      throw new Error("PUBLIC_ORIGIN must be configured as the exact HTTPS origin in production.");
    }
    if (publicUrl.protocol !== "https:" || publicUrl.origin !== publicOrigin) {
      throw new Error("PUBLIC_ORIGIN must be configured as the exact HTTPS origin in production.");
    }
    if (!process.env.SUPABASE_PROJECT_REF?.trim()) {
      throw new Error("SUPABASE_PROJECT_REF must be configured when using PostgreSQL in production.");
    }
    assertSupabaseTarget(databaseUrl, process.env.SUPABASE_PROJECT_REF.trim());
    if (!configuredMediaStorage) {
      let storageUrl;
      try {
        storageUrl = new URL(process.env.SUPABASE_URL?.trim());
      } catch {
        throw new Error("SUPABASE_URL must be configured for production uploads.");
      }
      if (storageUrl.hostname !== `${process.env.SUPABASE_PROJECT_REF.trim()}.supabase.co`) {
        throw new Error("SUPABASE_URL must target the same Supabase project as DATABASE_URL.");
      }
    }
  }
  const mediaStorage = configuredMediaStorage ?? createSupabaseMediaStorage();
  const sharedRateLimitStore = upstashUrl ? createUpstashRateLimitStores({ url: upstashUrl, token: upstashToken }) : null;
  const db = databaseUrl
    ? createPostgresDatabase()
    : openAsyncSqliteDatabase(databasePath);
  db.mediaStorage = mediaStorage;
  const createRateLimiter = (name, options) => rateLimit({
    ...options,
    ...(sharedRateLimitStore ? { store: sharedRateLimitStore(name) } : {}),
  });
  const app = express();
  app.locals.database = db;
  app.locals.db = db.raw ?? db;

  app.disable("x-powered-by");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        imgSrc: ["'self'", "data:", "https:", "blob:"],
        mediaSrc: ["'self'", "data:", "https:", "blob:"],
      },
    },
  }));
  app.use(express.json({
    limit: "12mb",
    strict: true,
    verify: (req, _res, buffer) => { req.rawBody = Buffer.from(buffer); },
  }));
  app.use(express.urlencoded({ extended: false, limit: "10kb" }));

  const perUserRateLimit = (limit, name) => createRateLimiter(name, {
    windowMs: 60_000,
    limit,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again shortly." },
  });
  const authLimiter = createRateLimiter("auth", {
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const aiLimiter = createRateLimiter("ai", {
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const mediaLimiter = createRateLimiter("media", {
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const oauthLimiter = createRateLimiter("oauth", {
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const passkeyLimiter = createRateLimiter("passkey", {
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const groupLimiter = createRateLimiter("groups", {
    windowMs: 60 * 60 * 1000,
    limit: 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  const socialActionLimiter = perUserRateLimit(60, "social");
  const commentLimiter = perUserRateLimit(30, "comments");
  const messageLimiter = perUserRateLimit(60, "messages");
  const postUploadLimiter = perUserRateLimit(10, "media-posts");

  app.get("/api/health", (_req, res) => res.json({ ok: true }));

  app.post("/api/auth/signup", authLimiter, async (req, res) => {
    const identifier = normalizeIdentifier(req.body?.identifier);
    const displayName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const password = req.body?.password;
    const dateOfBirth = req.body?.dateOfBirth ?? null;
    const gender = req.body?.gender ?? "";
    const location = req.body?.location ?? "";
    if (!isValidIdentifier(identifier)) fail(400, "Enter a valid email, phone number, or username.");
    if (!displayName || displayName.length > 60) fail(400, "Name must be between 1 and 60 characters.");
    if (typeof password !== "string" || password.length < 8 || password.length > 256) {
      fail(400, "Password must be between 8 and 256 characters.");
    }
    if (dateOfBirth !== null && (typeof dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) ||
      Number.isNaN(Date.parse(`${dateOfBirth}T00:00:00Z`)) ||
      new Date(`${dateOfBirth}T00:00:00Z`).toISOString().slice(0, 10) !== dateOfBirth ||
      dateOfBirth > new Date().toISOString().slice(0, 10))) {
      fail(400, "Date of birth must be a valid date that is not in the future.");
    }
    if (typeof gender !== "string" || gender.length > 60) fail(400, "Gender cannot exceed 60 characters.");
    if (typeof location !== "string" || location.length > 120) fail(400, "Location cannot exceed 120 characters.");
    if (await db.prepare("SELECT 1 FROM users WHERE identifier = ?").get(identifier)) {
      fail(409, "An account with that identifier already exists.");
    }

    const { salt, hash } = await hashPassword(password);
    const id = randomUUID();
    const username = await availableUsername(db, identifier);
    const now = Date.now();
    try {
      await db.prepare(`
        INSERT INTO users (id, identifier, username, password_hash, display_name, date_of_birth, gender, location, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        identifier,
        username,
        `${salt}:${hash}`,
        displayName,
        dateOfBirth,
        gender.trim(),
        location.trim(),
        now
      );
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") fail(409, "An account with that identifier or username already exists.");
      throw error;
    }
    const user = await db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + (req.body.rememberMe === false ? DAY : 30 * DAY);
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .run(createHash("sha256").update(token).digest("hex"), id, expiresAt, now);
    setSessionCookie(res, token, expiresAt);
    res.status(201).json({ user: await privateUser(db, user) });
  });

  app.post("/api/auth/login", authLimiter, async (req, res) => {
    const identifier = normalizeIdentifier(req.body?.identifier);
    const password = req.body?.password;
    if (!identifier || typeof password !== "string" || password.length > 256) fail(400, "Identifier and password are required.");
    const user = await db.prepare("SELECT * FROM users WHERE identifier = ? OR username = ? COLLATE NOCASE")
      .get(identifier, identifier);
    if (!user || !(await verifyPassword(password, user.password_hash))) fail(401, "Invalid identifier or password.");

    const now = Date.now();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + (req.body.rememberMe === false ? DAY : 30 * DAY);
    await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .run(createHash("sha256").update(token).digest("hex"), user.id, expiresAt, now);
    setSessionCookie(res, token, expiresAt);
    res.json({ user: await privateUser(db, user) });
  });

  app.get("/api/auth/me", async (req, res) => {
    const token = readCookie(req, COOKIE_NAME);
    if (!token) return res.status(401).json({ error: "Authentication required." });
    const session = await db.prepare(`
      SELECT users.* FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?
    `).get(createHash("sha256").update(token).digest("hex"), Date.now());
    if (!session) {
      clearSessionCookie(res);
      return res.status(401).json({ error: "Session expired." });
    }
    res.json({ user: await privateUser(db, session) });
  });

  app.post("/api/auth/logout", async (req, res) => {
    const token = readCookie(req, COOKIE_NAME);
    if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .run(createHash("sha256").update(token).digest("hex"));
    clearSessionCookie(res);
    res.status(204).end();
  });

  app.get("/api/auth/providers", (_req, res) => {
    res.json({
      google: Boolean(process.env.PUBLIC_ORIGIN?.trim() && oauthProviderConfigured("google")),
      apple: Boolean(process.env.PUBLIC_ORIGIN?.trim() && oauthProviderConfigured("apple")),
    });
  });

  app.get(["/api/auth/google", "/api/auth/apple"], oauthLimiter, async (req, res) => {
    const provider = req.path.endsWith("/google") ? "google" : "apple";
    if (!oauthProviderConfigured(provider)) {
      return res.status(503).json({ error: `${provider === "google" ? "Google" : "Apple"} sign-in is not configured on this server.` });
    }
    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
    if (!publicOrigin) fail(503, "OAuth sign-in requires PUBLIC_ORIGIN to be configured.");
    const config = await oidcConfiguration(provider);
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const redirectUri = new URL(`/api/auth/${provider}/callback`, publicOrigin).href;
    await db.prepare("DELETE FROM oauth_transactions WHERE expires_at <= ?").run(Date.now());
    await db.prepare("INSERT INTO oauth_transactions (state, provider, nonce, code_verifier, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(state, provider, nonce, codeVerifier, Date.now() + 10 * 60 * 1000);
    const secure = process.env.NODE_ENV === "production" || provider === "apple" ? "; Secure" : "";
    const sameSite = provider === "apple" ? "None" : "Lax";
    res.setHeader("Set-Cookie", `converse_oauth_state=${state}; Path=/api/auth; HttpOnly; SameSite=${sameSite}; Max-Age=600${secure}`);
    const authorizationUrl = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      response_type: "code",
      response_mode: provider === "apple" ? "form_post" : "query",
      scope: provider === "apple" ? "openid email" : "openid email profile",
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
    res.redirect(authorizationUrl.href);
  });

  const handleOAuthCallback = async (req, res, provider) => {
    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
    const failureRedirect = new URL("/", publicOrigin || `${req.protocol}://${req.get("host")}`);
    const callbackParams = req.method === "POST" ? req.body || {} : req.query;
    const state = typeof callbackParams.state === "string" ? callbackParams.state : "";
    const cookieState = readCookie(req, "converse_oauth_state");
    const sameSite = provider === "apple" ? "None" : "Lax";
    const secure = process.env.NODE_ENV === "production" || provider === "apple" ? "; Secure" : "";
    res.append("Set-Cookie", `converse_oauth_state=; Path=/api/auth; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure}`);
    if (!["google", "apple"].includes(provider) || !oauthProviderConfigured(provider) || !publicOrigin || !state || state !== cookieState) {
      failureRedirect.searchParams.set("auth_error", "oauth_failed");
      return res.redirect(failureRedirect.href);
    }
    const transaction = await db.prepare("SELECT * FROM oauth_transactions WHERE state = ? AND provider = ? AND expires_at > ?")
      .get(state, provider, Date.now());
    await db.prepare("DELETE FROM oauth_transactions WHERE state = ?").run(state);
    if (!transaction) {
      failureRedirect.searchParams.set("auth_error", "oauth_expired");
      return res.redirect(failureRedirect.href);
    }
    try {
      const config = await oidcConfiguration(provider);
      const redirectUri = new URL(`/api/auth/${provider}/callback`, publicOrigin).href;
      const callbackRequest = req.method === "POST"
        ? new Request(redirectUri, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(Object.entries(callbackParams).filter(([, value]) => typeof value === "string")),
        })
        : new URL(req.originalUrl, publicOrigin);
      const tokens = await oidc.authorizationCodeGrant(
        config,
        callbackRequest,
        {
          pkceCodeVerifier: transaction.code_verifier,
          expectedState: transaction.state,
          expectedNonce: transaction.nonce,
        },
      );
      const claims = tokens.claims();
      if (typeof claims.sub !== "string") {
        failureRedirect.searchParams.set("auth_error", "oauth_failed");
        return res.redirect(failureRedirect.href);
      }
      const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
      const emailVerified = claims.email_verified === true || claims.email_verified === "true";
      let user = await db.prepare(`
        SELECT users.* FROM oauth_identities
        JOIN users ON users.id = oauth_identities.user_id
        WHERE oauth_identities.provider = ? AND oauth_identities.subject = ?
      `).get(provider, claims.sub);
      if (!user) {
        if (!email || !emailVerified) {
          failureRedirect.searchParams.set("auth_error", "oauth_email");
          return res.redirect(failureRedirect.href);
        }
        const name = typeof claims.name === "string" && claims.name.trim()
          ? claims.name.trim().slice(0, 60)
          : email.split("@")[0].slice(0, 60);
        const existing = await db.prepare("SELECT * FROM users WHERE identifier = ?").get(email);
        if (existing) {
          user = existing;
        } else {
          const { salt, hash } = await hashPassword(randomBytes(32).toString("hex"));
          const id = randomUUID();
          const username = await availableUsername(db, email);
          await db.prepare(`
            INSERT INTO users (id, identifier, username, password_hash, display_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(id, email, username, `${salt}:${hash}`, name, Date.now());
          user = await db.prepare("SELECT * FROM users WHERE id = ?").get(id);
        }
        await db.prepare("INSERT INTO oauth_identities (provider, subject, user_id, email) VALUES (?, ?, ?, ?)")
          .run(provider, claims.sub, user.id, email);
      }
      await setAuthSession(db, res, user, true);
      res.redirect(new URL("/", publicOrigin).href);
    } catch (error) {
      console.error(`${provider} OAuth callback failed:`, error.message);
      failureRedirect.searchParams.set("auth_error", "oauth_failed");
      res.redirect(failureRedirect.href);
    }
  };

  app.get("/api/auth/google/callback", async (req, res) => await handleOAuthCallback(req, res, "google"));
  app.post("/api/auth/apple/callback", async (req, res) => await handleOAuthCallback(req, res, "apple"));

  const requireAuth = async (req, _res, next) => {
    const token = readCookie(req, COOKIE_NAME);
    if (!token) return next(new HttpError(401, "Authentication required."));
    const session = await db.prepare(`
      SELECT users.* FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?
    `).get(createHash("sha256").update(token).digest("hex"), Date.now());
    if (!session) return next(new HttpError(401, "Session expired."));
    req.user = session;
    next();
  };

  app.post("/api/auth/passkeys/authentication/options", passkeyLimiter, async (req, res) => {
    const { rpID } = requestWebAuthnConfig(req);
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
    const flowId = randomBytes(32).toString("base64url");
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    res.setHeader("Set-Cookie", `converse_passkey_flow=${flowId}; Path=/api/auth/passkeys/authentication; HttpOnly; SameSite=Lax; Max-Age=300${secure}`);
    await db.prepare(`INSERT INTO webauthn_challenges (flow_id, user_id, purpose, challenge, expires_at)
      VALUES (?, NULL, 'authentication', ?, ?)
      ON CONFLICT(flow_id) DO UPDATE SET user_id = NULL, purpose = 'authentication',
        challenge = excluded.challenge, expires_at = excluded.expires_at`)
      .run(flowId, options.challenge, Date.now() + 5 * 60 * 1000);
    res.json(options);
  });

  app.post("/api/auth/passkeys/authentication/verify", passkeyLimiter, async (req, res) => {
    const flowId = readCookie(req, "converse_passkey_flow");
    const clearFlowCookie = () => res.append("Set-Cookie", `converse_passkey_flow=; Path=/api/auth/passkeys/authentication; HttpOnly; SameSite=Lax; Max-Age=0${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
    if (!flowId) fail(400, "Passkey sign-in expired. Please try again.");
    const challenge = await db.prepare("SELECT * FROM webauthn_challenges WHERE flow_id = ? AND purpose = 'authentication' AND expires_at > ?")
      .get(flowId, Date.now());
    await db.prepare("DELETE FROM webauthn_challenges WHERE flow_id = ?").run(flowId);
    if (!challenge) {
      clearFlowCookie();
      fail(400, "Passkey sign-in expired. Please try again.");
    }
    const credentialId = req.body?.id;
    const credential = typeof credentialId === "string"
      ? await db.prepare("SELECT passkeys.*, users.* FROM passkeys JOIN users ON users.id = passkeys.user_id WHERE credential_id = ?").get(credentialId)
      : null;
    if (!credential) {
      clearFlowCookie();
      fail(401, "No matching passkey was found.");
    }
    try {
      const { origin, rpID } = requestWebAuthnConfig(req);
      const verification = await verifyAuthenticationResponse({
        response: req.body,
        expectedChallenge: challenge.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: credential.credential_id,
          publicKey: Buffer.from(credential.public_key, "base64url"),
          counter: credential.counter,
          transports: parseJson(credential.transports_json, []),
        },
        requireUserVerification: true,
      });
      if (!verification.verified) fail(401, "Passkey verification failed.");
      await db.prepare("UPDATE passkeys SET counter = ? WHERE credential_id = ?")
        .run(verification.authenticationInfo.newCounter, credential.credential_id);
      await setAuthSession(db, res, credential, true);
      clearFlowCookie();
      res.json({ user: await privateUser(db, credential) });
    } catch (error) {
      clearFlowCookie();
      throw error;
    }
  });

  app.use("/api", async (req, res, next) => {
    if (["/health", "/auth/signup", "/auth/login", "/auth/me", "/auth/logout",
      "/auth/passkeys/authentication/options", "/auth/passkeys/authentication/verify",
      "/creator/paystack/webhook"].includes(req.path)) return next();
    return await requireAuth(req, res, next);
  });

  registerCreatorRoutes(app, db, { canViewUser, createRateLimiter });

  app.get("/api/auth/passkeys", async (req, res) => {
    const passkeys = await db.prepare("SELECT credential_id, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at DESC")
      .all(req.user.id);
    res.json({ passkeys: passkeys.map((passkey) => ({ id: passkey.credential_id, createdAt: passkey.created_at })) });
  });

  app.post("/api/auth/passkeys/registration/options", async (req, res) => {
    const { rpID } = requestWebAuthnConfig(req);
    const sessionToken = readCookie(req, COOKIE_NAME);
    const flowId = `registration:${createHash("sha256").update(sessionToken || "").digest("hex")}`;
    const existing = await db.prepare("SELECT credential_id, transports_json FROM passkeys WHERE user_id = ?")
      .all(req.user.id);
    const options = await generateRegistrationOptions({
      rpName: "Converse",
      rpID,
      userID: Buffer.from(req.user.id),
      userName: req.user.username,
      userDisplayName: req.user.display_name,
      attestationType: "none",
      excludeCredentials: existing.map((item) => ({
        id: item.credential_id,
        transports: parseJson(item.transports_json, []),
      })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: 60_000,
    });
    await db.prepare(`INSERT INTO webauthn_challenges (flow_id, user_id, purpose, challenge, expires_at)
      VALUES (?, ?, 'registration', ?, ?)
      ON CONFLICT(flow_id) DO UPDATE SET user_id = excluded.user_id, purpose = 'registration',
        challenge = excluded.challenge, expires_at = excluded.expires_at`)
      .run(flowId, req.user.id, options.challenge, Date.now() + 5 * 60 * 1000);
    res.json(options);
  });

  app.post("/api/auth/passkeys/registration/verify", async (req, res) => {
    const sessionToken = readCookie(req, COOKIE_NAME);
    const flowId = `registration:${createHash("sha256").update(sessionToken || "").digest("hex")}`;
    const challenge = await db.prepare("SELECT * FROM webauthn_challenges WHERE flow_id = ? AND user_id = ? AND purpose = 'registration' AND expires_at > ?")
      .get(flowId, req.user.id, Date.now());
    await db.prepare("DELETE FROM webauthn_challenges WHERE flow_id = ?").run(flowId);
    if (!challenge) fail(400, "Passkey setup expired. Please try again.");
    const { origin, rpID } = requestWebAuthnConfig(req);
    const verification = await verifyRegistrationResponse({
      response: req.body,
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo) fail(400, "Passkey verification failed.");
    const { credential } = verification.registrationInfo;
    await db.prepare(`
      INSERT INTO passkeys (credential_id, user_id, public_key, counter, transports_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      credential.id,
      req.user.id,
      Buffer.from(credential.publicKey).toString("base64url"),
      credential.counter,
      JSON.stringify(credential.transports || []),
      Date.now()
    );
    res.status(201).json({ verified: true });
  });

  app.delete("/api/auth/passkeys/:credentialId", async (req, res) => {
    const removed = await db.prepare("DELETE FROM passkeys WHERE credential_id = ? AND user_id = ?")
      .run(req.params.credentialId, req.user.id);
    if (removed.changes === 0) fail(404, "Passkey not found.");
    res.status(204).end();
  });

  app.post("/api/chat", aiLimiter, async (req, res) => {
    const groqApiKey = process.env.GROQ_API_KEY?.trim();
    const cloudflareAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const cloudflareApiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
    const textModel = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b";
    const visionModel = process.env.CLOUDFLARE_VISION_MODEL?.trim() || "@cf/llava-hf/llava-1.5-7b-hf";
    const { system, messages, max_tokens: maxTokens } = req.body || {};
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 40) fail(400, "Messages must contain between 1 and 40 items.");
    if (system !== undefined && (typeof system !== "string" || system.length > 16000)) fail(400, "System prompt is invalid.");
    let hasImage = false;
    const chatMessages = [];
    if (system) chatMessages.push({ role: "system", content: system });
    for (const message of messages) {
      if (!message || !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || message.content.length > 12000) {
        fail(400, "Each message must have a supported role and valid text content.");
      }
      if (message.image === undefined) {
        chatMessages.push({ role: message.role, content: message.content });
        continue;
      }
      if (message.role !== "user" || typeof message.image !== "string") {
        fail(400, "An image may only be attached to a user message.");
      }
      const imageMatch = /^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/]+=*)$/i.exec(message.image);
      if (!imageMatch || message.image.length > 5 * 1024 * 1024) {
        fail(400, "The image must be a supported JPEG, PNG, or WebP file up to 3.5 MB.");
      }
      hasImage = true;
      chatMessages.push({
        role: message.role,
        content: message.content,
        image: [...Buffer.from(imageMatch[1], "base64")],
      });
    }
    if (hasImage && (!cloudflareAccountId || !cloudflareApiToken)) {
      fail(503, "Photo understanding is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.");
    }
    if (!hasImage && !groqApiKey) {
      fail(503, "AI chat is not configured. Set GROQ_API_KEY on the server.");
    }
    const requestedTokens = Number(maxTokens);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), hasImage ? 60_000 : 30_000);
    let upstream;
    try {
      if (hasImage) {
        const latestImage = [...chatMessages].reverse().find((message) => message.image);
        const modelPath = visionModel.split("/").map((segment, index) =>
          index === 0 && segment.startsWith("@") ? segment : encodeURIComponent(segment)).join("/");
        const conversationContext = chatMessages
          .filter((message) => !message.image)
          .slice(-6)
          .map((message) => `${message.role}: ${message.content.slice(-600)}`);
        upstream = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccountId)}/ai/run/${modelPath}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${cloudflareApiToken}` },
          body: JSON.stringify({
            image: latestImage.image,
            prompt: [
              system?.slice(0, 4000),
              ...conversationContext,
              `user: ${latestImage.content.slice(0, 4000)}`,
            ].filter(Boolean).join("\n\n"),
            max_tokens: Number.isFinite(requestedTokens) ? Math.min(Math.max(requestedTokens, 1), 1024) : 512,
          }),
          signal: controller.signal,
        });
      } else {
        upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + groqApiKey },
          body: JSON.stringify({
            model: textModel,
            messages: chatMessages,
            max_tokens: Number.isFinite(requestedTokens) ? Math.min(Math.max(requestedTokens, 1), 2000) : 1000,
          }),
          signal: controller.signal,
        });
      }
      if (!upstream.ok) {
        const status = upstream.status;
        let message = "The AI provider could not complete the request.";
        const providerError = hasImage ? await upstream.json().catch(() => null) : null;
        const providerMessage = Array.isArray(providerError?.errors)
          ? providerError.errors.map((item) => item.message).filter((item) => typeof item === "string").join(" ").slice(0, 300)
          : "";
        if (hasImage && status === 400) {
          message = providerMessage
            ? `Cloudflare could not analyze this photo: ${providerMessage}`
            : "Cloudflare could not analyze this photo. Check its image format and size, then try again.";
        } else if (hasImage && status === 413) {
          message = "This photo is too large for Cloudflare to analyze. Try a smaller photo or crop it and upload again.";
        } else if (hasImage && (status === 401 || status === 403)) {
          message = "Cloudflare rejected the photo-understanding request. Check the Workers AI token permissions and account access.";
        } else if (hasImage && status === 404) {
          message = `Cloudflare does not recognize vision model "${visionModel}". Set CLOUDFLARE_VISION_MODEL to an available image model and restart the API.`;
        } else if (hasImage && status === 429) {
          message = "Cloudflare Workers AI reached a rate or daily usage limit. Check Workers AI usage and try again after the daily reset.";
        } else if (!hasImage && (status === 401 || status === 403)) {
          message = "Groq rejected the API key. Check GROQ_API_KEY in .env and restart the API.";
        } else if (!hasImage && status === 404) {
          message = `Groq does not recognize model "${textModel}". Set GROQ_MODEL to an available model and restart the API.`;
        } else if (!hasImage && status === 429) {
          message = "Groq rate limit or usage quota reached. Try again later or check your Groq account.";
        }
        console.error(hasImage ? "Cloudflare vision provider returned HTTP" : "Groq AI provider returned HTTP", status);
        fail(status === 429 ? 503 : 502, message);
      }
      const data = await upstream.json();
      const text = hasImage
        ? data.result?.description
        : data.choices?.[0]?.message?.content;
      if (typeof text !== "string" || !text.trim()) fail(502, "The AI provider returned no reply. Try again or check the configured model.");
      res.json({ content: [{ type: "text", text: hasImage ? `[[MOOD:happy]] ${text}` : text }] });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.error(hasImage ? "Cloudflare vision request failed:" : "AI provider request failed:", error.name === "AbortError" ? "timeout" : error.message);
      fail(error.name === "AbortError" ? 504 : 502, hasImage
        ? "Cloudflare Workers AI could not analyze the photo. Try again shortly."
        : "The AI provider is temporarily unavailable.");
    } finally {
      clearTimeout(timeout);
    }
  });

  app.get("/api/ai/conversations", async (req, res) => {
    const conversations = await db.prepare(`
      SELECT c.id, c.title, c.created_at, c.updated_at,
        (SELECT content FROM ai_messages m WHERE m.conversation_id = c.id
          AND NOT EXISTS (
            SELECT 1 FROM non_direct_message_hidden h
            WHERE h.message_type = 'ai' AND h.message_id = m.id AND h.user_id = c.user_id
          )
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message
      FROM ai_conversations c
      WHERE c.user_id = ?
      ORDER BY c.updated_at DESC, c.id DESC
      LIMIT 100
    `).all(req.user.id);
    res.json({ conversations: conversations.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.created_at,
      updatedAt: conversation.updated_at,
      lastMessage: conversation.last_message,
    })) });
  });

  app.post("/api/ai/conversations", async (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "New conversation";
    if (!title || title.length > 100) fail(400, "Conversation title must be between 1 and 100 characters.");
    const id = randomUUID();
    const createdAt = Date.now();
    await db.prepare("INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, req.user.id, title, createdAt, createdAt);
    res.status(201).json({ conversation: { id, title, createdAt, updatedAt: createdAt, lastMessage: null } });
  });

  app.get("/api/ai/conversations/:conversationId/messages", async (req, res) => {
    const conversation = await db.prepare("SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?")
      .get(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const messages = await db.prepare(`
      SELECT id, role, content, attachments_json, created_at FROM ai_messages
      WHERE conversation_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM non_direct_message_hidden h
          WHERE h.message_type = 'ai' AND h.message_id = ai_messages.id AND h.user_id = ?
        )
      ORDER BY created_at, id
      LIMIT 500
    `).all(conversation.id, req.user.id);
    res.json({ messages: await Promise.all(messages.map(async (message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      attachments: await resolveMedia(db, parseJson(message.attachments_json)),
      createdAt: message.created_at,
    }))) });
  });

  app.delete("/api/ai/conversations/:conversationId/messages", async (req, res) => {
   const conversation = await db.prepare("SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?")
     .get(req.params.conversationId, req.user.id);
   if (!conversation) fail(404, "Conversation not found.");
   await db.prepare(`
     INSERT OR IGNORE INTO non_direct_message_hidden (message_type, message_id, user_id)
     SELECT 'ai', id, ? FROM ai_messages WHERE conversation_id = ?
   `).run(req.user.id, conversation.id);
   res.status(204).end();
  });

  app.delete("/api/ai/conversations/:conversationId/messages/:messageId", async (req, res) => {
   const conversation = await db.prepare("SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?")
     .get(req.params.conversationId, req.user.id);
   if (!conversation) fail(404, "Conversation not found.");
   const message = await db.prepare("SELECT id FROM ai_messages WHERE id = ? AND conversation_id = ?")
     .get(req.params.messageId, conversation.id);
   if (!message) fail(404, "Message not found.");
   if (req.query.scope === "me") {
     await db.prepare("INSERT OR IGNORE INTO non_direct_message_hidden (message_type, message_id, user_id) VALUES ('ai', ?, ?)")
       .run(message.id, req.user.id);
   } else {
     await db.prepare("DELETE FROM ai_messages WHERE id = ?").run(message.id);
   }
   res.status(204).end();
  });

  app.get("/api/saved-media", async (req, res) => {
   const items = await db.prepare("SELECT id, kind, label, media_json, created_at FROM saved_media WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 300")
     .all(req.user.id);
   res.json({ items: await Promise.all(items.map(async (item) => ({
     id: item.id,
     kind: item.kind,
     label: item.label,
     media: await resolveMedia(db, parseJson(item.media_json, {})),
     createdAt: item.created_at,
   }))) });
  });

  app.post("/api/saved-media", async (req, res) => {
   const kind = req.body?.kind;
   const dataUrl = req.body?.dataUrl;
   const label = typeof req.body?.label === "string" ? req.body.label.trim().slice(0, 200) : "";
   const validImage = typeof dataUrl === "string" &&
     /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/]+=*$/i.test(dataUrl) &&
     dataUrl.length <= 11 * 1024 * 1024;
   const validVideo = typeof dataUrl === "string" &&
     /^data:video\/(?:mp4|webm);base64,[a-z0-9+/]+=*$/i.test(dataUrl) &&
     dataUrl.length <= 11 * 1024 * 1024;
   if (!((kind === "image" && validImage) || (kind === "video" && validVideo))) {
     fail(400, "Only valid images and videos up to 8 MB can be saved.");
   }
   const storedMedia = await persistMedia(db, { dataUrl }, req.user.id);
   const item = {
     id: randomUUID(),
     userId: req.user.id,
     kind,
     label: label || (kind === "image" ? "Saved photo" : "Saved video"),
     mediaJson: JSON.stringify(storedMedia),
     createdAt: Date.now(),
   };
   await db.prepare("INSERT INTO saved_media (id, user_id, kind, label, media_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
     .run(item.id, item.userId, item.kind, item.label, item.mediaJson, item.createdAt);
   res.status(201).json({
     item: {
       id: item.id,
       kind: item.kind,
       label: item.label,
       media: await resolveMedia(db, storedMedia),
       createdAt: item.createdAt,
     },
   });
  });

  app.delete("/api/saved-media/:mediaId", async (req, res) => {
   const result = await db.prepare("DELETE FROM saved_media WHERE id = ? AND user_id = ?")
     .run(req.params.mediaId, req.user.id);
   if (!result.changes) fail(404, "Saved media not found.");
   res.status(204).end();
  });

  app.post("/api/ai/conversations/:conversationId/messages", async (req, res) => {
    const conversation = await db.prepare("SELECT id, title FROM ai_conversations WHERE id = ? AND user_id = ?")
      .get(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const role = req.body?.role;
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const attachments = req.body?.attachments === undefined ? [] : req.body.attachments;
    const userAttachmentsValid = role === "user" && Array.isArray(attachments) && attachments.every((attachment) =>
      attachment && typeof attachment === "object" &&
      /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/]+=*$/i.test(attachment.dataUrl || "") &&
      attachment.dataUrl.length <= 5 * 1024 * 1024);
    const generatedAttachment = Array.isArray(attachments) && attachments.length === 1 ? attachments[0] : null;
    const generatedAttachmentValid = role === "assistant" && generatedAttachment?.generated === true &&
      ["image", "video"].includes(generatedAttachment.kind) &&
      typeof generatedAttachment.prompt === "string" && generatedAttachment.prompt.trim().length > 0 &&
      generatedAttachment.prompt.length <= 12_000 &&
      typeof generatedAttachment.mediaUrl === "string" &&
      (generatedAttachment.kind === "image"
        ? /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(generatedAttachment.mediaUrl) &&
          generatedAttachment.mediaUrl.length <= 11 * 1024 * 1024
        : /^https:\/\/\S+$/i.test(generatedAttachment.mediaUrl));
    if (!["user", "assistant"].includes(role) || !content || content.length > 12_000 ||
      !Array.isArray(attachments) || attachments.length > 1 ||
      (attachments.length > 0 && !(userAttachmentsValid || generatedAttachmentValid))) {
      fail(400, "Message role or content is invalid.");
    }
    const count = (await db.prepare("SELECT COUNT(*) AS count FROM ai_messages WHERE conversation_id = ?")
      .get(conversation.id)).count;
    if (count >= 500) fail(409, "This conversation has reached its message limit. Start a new conversation.");
    const id = randomUUID();
    const createdAt = Date.now();
    const attachmentData = role === "assistant" && generatedAttachment
      ? [{
        generated: true,
        kind: generatedAttachment.kind,
        prompt: generatedAttachment.prompt.trim(),
        mediaUrl: generatedAttachment.kind === "video"
          ? await downloadGeneratedVideo(generatedAttachment.mediaUrl)
          : generatedAttachment.mediaUrl,
      }]
      : attachments.map((attachment) => ({
        kind: "image",
        dataUrl: attachment.dataUrl,
        fileName: typeof attachment.fileName === "string" ? attachment.fileName.slice(0, 160) : "photo",
      }));
    const storedAttachments = await persistMedia(db, attachmentData, req.user.id);
    const attachmentsJson = JSON.stringify(storedAttachments);
    const save = db.transaction(async () => {
      await db.prepare("INSERT INTO ai_messages (id, conversation_id, role, content, attachments_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, conversation.id, role, content, attachmentsJson, createdAt);
      const title = count === 0 && role === "user" && conversation.title === "New conversation"
        ? content.slice(0, 60)
        : conversation.title;
      await db.prepare("UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?")
        .run(title, createdAt, conversation.id);
      return title;
    });
    const title = await save();
    res.status(201).json({
      message: { id, role, content, attachments: await resolveMedia(db, storedAttachments), createdAt },
      title,
    });
  });

  app.patch("/api/ai/conversations/:conversationId", async (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title || title.length > 100) fail(400, "Conversation title must be between 1 and 100 characters.");
    const updatedAt = Date.now();
    const result = await db.prepare("UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(title, updatedAt, req.params.conversationId, req.user.id);
    if (!result.changes) fail(404, "Conversation not found.");
    res.json({ conversation: { id: req.params.conversationId, title, updatedAt } });
  });

  app.delete("/api/ai/conversations/:conversationId", async (req, res) => {
    const result = await db.prepare("DELETE FROM ai_conversations WHERE id = ? AND user_id = ?")
      .run(req.params.conversationId, req.user.id);
    if (!result.changes) fail(404, "Conversation not found.");
    res.status(204).end();
  });

  app.get("/api/users/me/preferences", async (req, res) => {
    const row = await db.prepare("SELECT preferences_json FROM user_preferences WHERE user_id = ?").get(req.user.id);
    res.json({ preferences: row ? parseJson(row.preferences_json, {}) : {} });
  });

  app.put("/api/users/me/preferences", async (req, res) => {
    const preferences = req.body?.preferences;
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences) ||
      JSON.stringify(preferences).length > 20_000 ||
      Object.entries(preferences).some(([key, value]) =>
        !/^[a-zA-Z0-9_-]{1,60}$/.test(key) ||
        !(typeof value === "boolean" || typeof value === "string" && value.length <= 200 ||
          typeof value === "number" && Number.isFinite(value)))) {
      fail(400, "Preferences must be an object containing supported scalar values.");
    }
    const updatedAt = Date.now();
    await db.prepare(`
      INSERT INTO user_preferences (user_id, preferences_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at
    `).run(req.user.id, JSON.stringify(preferences), updatedAt);
    res.json({ preferences, updatedAt });
  });

  app.get("/api/media/providers", (_req, res) => {
    res.json({
      image: Boolean(
        (process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim()) ||
        process.env.OPENAI_API_KEY?.trim(),
      ),
      video: Boolean(process.env.REPLICATE_API_TOKEN?.trim() && process.env.REPLICATE_VIDEO_MODEL?.trim()),
    });
  });

  app.post("/api/media/generate", mediaLimiter, async (req, res) => {
    const { kind, prompt: rawPrompt } = req.body || {};
    const dataSaver = req.body?.dataSaver === true;
    if (!["image", "video"].includes(kind)) fail(400, "Choose image or video generation.");
    if (typeof rawPrompt !== "string" || !rawPrompt.trim() || rawPrompt.trim().length > 2000) {
      fail(400, "Describe what you want to generate in 1–2,000 characters.");
    }
    const prompt = rawPrompt.trim();
    if (kind === "image") {
      const cloudflareAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
      const cloudflareApiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
      if (cloudflareAccountId && cloudflareApiToken) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 120_000);
        try {
          const upstream = await fetch(
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: "Bearer " + cloudflareApiToken },
              body: JSON.stringify({ prompt, steps: 4, ...(dataSaver ? { width: 768, height: 768 } : {}) }),
              signal: controller.signal,
            },
          );
          const data = await upstream.json().catch(() => null);
          if (!upstream.ok || data?.success === false) {
            console.error("Cloudflare image provider returned HTTP", upstream.status);
            const message = upstream.status === 401 || upstream.status === 403
              ? "Cloudflare rejected the Workers AI token. Check CLOUDFLARE_API_TOKEN permissions."
              : upstream.status === 429
                ? "Cloudflare Workers AI rate limit or free daily allowance reached. Try again after the daily reset."
                : "Cloudflare Workers AI could not generate the image. Check the account and Workers AI configuration.";
            fail(upstream.status === 429 ? 503 : upstream.status === 401 || upstream.status === 403 ? 503 : 502, message);
          }
          if (typeof data?.result?.image !== "string" || !data.result.image) {
            fail(502, "Cloudflare Workers AI returned an invalid image response.");
          }
          return res.json({
            kind,
            prompt,
            mediaUrl: `data:image/jpeg;base64,${data.result.image}`,
            provider: "cloudflare",
          });
        } catch (error) {
          if (error instanceof HttpError) throw error;
          console.error("Cloudflare image generation request failed:", error.name === "AbortError" ? "timeout" : error.cause?.code || error.message);
          fail(
            error.name === "AbortError" ? 504 : 502,
            error.name === "AbortError"
              ? "Cloudflare image generation timed out. Try again later."
              : "Could not reach Cloudflare Workers AI. Check this server's internet connection and try again.",
          );
        } finally {
          clearTimeout(timeout);
        }
      }

      const apiKey = process.env.OPENAI_API_KEY?.trim();
      if (!apiKey) {
        fail(503, "Image generation is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for the free Workers AI allowance, or set OPENAI_API_KEY.");
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120_000);
      try {
        const upstream = await fetch("https://api.openai.com/v1/images/generations", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
          body: JSON.stringify({ model: "gpt-image-1", prompt, size: "1024x1024", quality: dataSaver ? "low" : "medium", n: 1 }),
          signal: controller.signal,
        });
        if (!upstream.ok) {
          const providerError = await upstream.json().catch(() => null);
          const providerCode = providerError?.error?.code || providerError?.error?.type;
          const message = upstream.status === 401 || upstream.status === 403
            ? "OpenAI rejected the image API key. Check OPENAI_API_KEY."
            : upstream.status === 429
              ? ["insufficient_quota", "billing_hard_limit_reached"].includes(providerCode)
                ? `OpenAI image generation has no available API quota. Check billing, usage limits, and payment method for the API account.${!process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || !process.env.CLOUDFLARE_API_TOKEN?.trim() ? " To use Cloudflare Workers AI instead, configure CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server." : ""}`
                : providerCode === "rate_limit_exceeded"
                  ? "OpenAI image generation is being rate limited. Wait a few minutes and try again, or check the API account's rate limits."
                  : "OpenAI image generation hit a rate or quota limit. Check API billing and usage limits, then try again later."
              : "OpenAI could not generate the image. Check the model and account configuration.";
          console.error("Image provider returned HTTP", upstream.status, providerCode || "no provider error code");
          fail(upstream.status === 429 ? 503 : 502, message);
        }
        const data = await upstream.json().catch(() => null);
        const item = data?.data?.[0];
        const mediaUrl = typeof item?.b64_json === "string"
          ? `data:image/png;base64,${item.b64_json}`
          : typeof item?.url === "string" ? item.url : null;
        if (!mediaUrl) fail(502, "OpenAI returned an invalid image response.");
        return res.json({ kind, prompt, mediaUrl, provider: "openai" });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const causeCode = error.cause?.code;
        console.error("Image generation request failed:", error.name === "AbortError" ? "timeout" : causeCode || error.message);
        const cloudflareUnavailable = !process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || !process.env.CLOUDFLARE_API_TOKEN?.trim();
        fail(
          error.name === "AbortError" ? 504 : 502,
          error.name === "AbortError"
            ? `OpenAI image generation timed out. Try again later.${cloudflareUnavailable ? " Cloudflare Workers AI is not configured; set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to use its free daily allowance." : ""}`
            : `Could not reach OpenAI for image generation. Check this server's internet connection and try again.${cloudflareUnavailable ? " Cloudflare Workers AI is not configured; set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to use its free daily allowance instead." : ""}`,
        );
      } finally {
        clearTimeout(timeout);
      }
    }

    const apiKey = process.env.REPLICATE_API_TOKEN?.trim();
    const model = process.env.REPLICATE_VIDEO_MODEL?.trim();
    if (!apiKey || !model) {
      fail(503, "Video generation is not configured. Set REPLICATE_API_TOKEN and REPLICATE_VIDEO_MODEL on the server.");
    }
    if (!/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(model)) fail(503, "REPLICATE_VIDEO_MODEL must be a Replicate owner/model name.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      let upstream = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          Prefer: "wait=5",
        },
        body: JSON.stringify({ input: { prompt } }),
        signal: controller.signal,
      });
      if (!upstream.ok) {
        const message = upstream.status === 401 || upstream.status === 403
          ? "Replicate rejected the video API token. Check REPLICATE_API_TOKEN."
          : upstream.status === 429
            ? "Replicate quota or rate limit reached. Check your account and try again later."
            : "Replicate could not start video generation. Check REPLICATE_VIDEO_MODEL and its required inputs.";
        console.error("Video provider returned HTTP", upstream.status);
        fail(upstream.status === 429 ? 503 : 502, message);
      }
      let prediction = await upstream.json().catch(() => null);
      if (!prediction?.id || typeof prediction.status !== "string") fail(502, "Replicate returned an invalid video job.");
      if (!["succeeded", "failed", "canceled"].includes(prediction.status)) {
        const jobId = randomUUID();
        await db.prepare(`
          INSERT INTO media_generation_jobs (id, user_id, prediction_id, created_at)
          VALUES (?, ?, ?, ?)
        `).run(jobId, req.user.id, prediction.id, Date.now());
        return res.status(202).json({ kind, prompt, jobId, status: prediction.status });
      }
      for (let attempt = 0; attempt < 75 && ["starting", "processing"].includes(prediction.status); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        const statusUrl = prediction.urls?.get;
        if (typeof statusUrl !== "string" || new URL(statusUrl).origin !== "https://api.replicate.com") {
          fail(502, "Replicate returned an invalid video status URL.");
        }
        upstream = await fetch(statusUrl, {
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
          signal: controller.signal,
        });
        if (!upstream.ok) fail(502, "Could not retrieve the generated video from Replicate.");
        prediction = await upstream.json().catch(() => null);
        if (!prediction || typeof prediction.status !== "string") fail(502, "Replicate returned an invalid video status.");
      }
      if (prediction.status !== "succeeded") {
        if (prediction.status === "failed" || prediction.status === "canceled") {
          fail(502, "Replicate could not generate this video. Try a different prompt or model.");
        }
        fail(504, "Video generation is taking longer than expected. Please try again later.");
      }
      const mediaUrl = Array.isArray(prediction.output) ? prediction.output.find((item) => typeof item === "string") : prediction.output;
      if (typeof mediaUrl !== "string" || !mediaUrl.startsWith("https://")) fail(502, "Replicate returned an invalid video output.");
      res.json({ kind, prompt, mediaUrl });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const causeCode = error.cause?.code;
      console.error("Video generation request failed:", error.name === "AbortError" ? "timeout" : causeCode || error.message);
      fail(
        error.name === "AbortError" ? 504 : 502,
        error.name === "AbortError"
          ? "Replicate took too long to start the video job. Please try again."
          : "Could not reach Replicate to start video generation. Check this server's internet connection and try again.",
      );
    } finally {
      clearTimeout(timeout);
    }
  });

  app.get("/api/media/generate/jobs/:jobId", async (req, res) => {
    const now = Date.now();
    await db.prepare("DELETE FROM media_generation_jobs WHERE created_at <= ?").run(now - 30 * 60 * 1000);
    const job = await db.prepare(`
      SELECT id, prediction_id FROM media_generation_jobs
      WHERE id = ? AND user_id = ?
    `).get(req.params.jobId, req.user.id);
    if (!job) fail(404, "Video generation job not found or expired.");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const upstream = await fetch(`https://api.replicate.com/v1/predictions/${encodeURIComponent(job.prediction_id)}`, {
        headers: { Authorization: "Bearer " + process.env.REPLICATE_API_TOKEN.trim() },
        signal: controller.signal,
      });
      if (!upstream.ok) {
        console.error("Video provider status returned HTTP", upstream.status);
        fail(upstream.status === 429 ? 503 : 502, "Could not retrieve video generation status from Replicate.");
      }
      const prediction = await upstream.json().catch(() => null);
      if (!prediction || typeof prediction.status !== "string") fail(502, "Replicate returned an invalid video status.");
      if (prediction.status === "succeeded") {
        const mediaUrl = Array.isArray(prediction.output) ? prediction.output.find((item) => typeof item === "string") : prediction.output;
        if (typeof mediaUrl !== "string" || !mediaUrl.startsWith("https://")) fail(502, "Replicate returned an invalid video output.");
        await db.prepare("DELETE FROM media_generation_jobs WHERE id = ?").run(job.id);
        return res.json({ status: "succeeded", mediaUrl });
      }
      if (prediction.status === "failed" || prediction.status === "canceled") {
        await db.prepare("DELETE FROM media_generation_jobs WHERE id = ?").run(job.id);
        fail(502, "Replicate could not generate this video. Try a different prompt or model.");
      }
      res.status(202).json({ status: prediction.status });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const causeCode = error.cause?.code;
      console.error("Video status request failed:", error.name === "AbortError" ? "timeout" : causeCode || error.message);
      fail(
        error.name === "AbortError" ? 504 : 502,
        error.name === "AbortError"
          ? "Timed out checking video generation status. It may still be processing; retry in a moment."
          : "Could not reach Replicate to check video status. Check this server's internet connection and retry.",
      );
    } finally {
      clearTimeout(timeout);
    }
  });

  app.put("/api/users/me", async (req, res) => {
    const body = req.body || {};
    const { name, username, bio } = body;
    const updates = [];
    const values = [];
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim() || name.trim().length > 60) fail(400, "Name must be between 1 and 60 characters.");
      updates.push("display_name = ?");
      values.push(name.trim());
    }
    if (username !== undefined) {
      if (typeof username !== "string" || !/^[a-zA-Z0-9_.]{3,24}$/.test(username)) fail(400, "Username must be 3–24 letters, numbers, underscores, or periods.");
      if (await db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id != ?").get(username, req.user.id)) fail(409, "That username is already taken.");
      updates.push("username = ?");
      values.push(username.toLowerCase());
    }
    if (bio !== undefined) {
      if (typeof bio !== "string" || bio.length > 500) fail(400, "Bio cannot exceed 500 characters.");
      updates.push("bio = ?");
      values.push(bio);
    }
    for (const [field, column] of [["avatarGrad", "avatar_gradient_json"], ["coverGrad", "cover_gradient_json"]]) {
      if (body[field] !== undefined) {
        const colors = body[field];
        if (!Array.isArray(colors) || colors.length !== 2 || colors.some((color) => typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color))) {
          fail(400, `${field} must contain two hex colors.`);
        }
        updates.push(`${column} = ?`);
        values.push(JSON.stringify(colors));
      }
    }
    for (const [field, column] of [["avatarUrl", "avatar_url"], ["coverUrl", "cover_url"]]) {
      if (body[field] !== undefined) {
        const value = body[field];
        if (value !== null && (typeof value !== "string" || value.length > MAX_MEDIA_DATA_URL_LENGTH ||
          (!/^https:\/\/\S+$/i.test(value) && !/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)))) {
          fail(400, `${field} must be an HTTPS URL or supported image data URL.`);
        }
        updates.push(`${column} = ?`);
        values.push(await persistMedia(db, value, req.user.id));
      }
    }
    if (body.dateOfBirth !== undefined) {
      const value = body.dateOfBirth;
      if (req.user.date_of_birth && value !== req.user.date_of_birth) {
        fail(403, "Date of birth cannot be changed here. Contact support for an age-record correction.");
      }
      if (value !== null && (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value ||
        value > new Date().toISOString().slice(0, 10))) {
        fail(400, "Date of birth must be a valid date that is not in the future.");
      }
      updates.push("date_of_birth = ?");
      values.push(value);
    }
    for (const [field, column, maximum] of [["gender", "gender", 60], ["location", "location", 120]]) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== "string" || body[field].length > maximum) fail(400, `${field} is invalid.`);
        updates.push(`${column} = ?`);
        values.push(body[field].trim());
      }
    }
    if (updates.length) {
      values.push(req.user.id);
      await db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).run(...values);
    }
    res.json({ user: await privateUser(db, await db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id)) });
  });

  app.get("/api/users/me", async (req, res) => {
    res.json({ user: await privateUser(db, req.user) });
  });

  app.delete("/api/users/me", async (req, res) => {
    if (req.body?.confirmation !== req.user.username) {
      fail(400, "Enter your username exactly to confirm account deletion.");
    }

    const timestamp = Date.now();
    const anonymizedUsername = `deleted_${randomBytes(8).toString("hex")}`;
    const anonymizedIdentifier = `deleted-${randomUUID()}@invalid.example`;
    await db.transaction(async () => {
      const activeSubscription = await db.prepare(`
        SELECT 1 FROM verification_subscriptions
        WHERE user_id = ? AND status = 'active' AND expires_at > ? AND cancel_at_period_end = 0
        LIMIT 1
      `).get(req.user.id, timestamp);
      if (activeSubscription) {
        fail(409, "Cancel your active paid verification subscription before deleting your account.");
      }
      const unresolvedFinancialAction = await db.prepare(`
        SELECT 1 FROM withdrawals WHERE user_id = ? AND status IN ('pending','processing','under_review')
        UNION ALL
        SELECT 1 FROM gift_orders WHERE user_id = ? AND status = 'pending'
        UNION ALL
        SELECT 1 FROM sponsor_campaigns WHERE advertiser_id = ? AND status IN ('pending_payment','pending_review','approved','active')
        UNION ALL
        SELECT 1 FROM verification_payments WHERE user_id = ? AND status = 'pending'
        LIMIT 1
      `).get(req.user.id, req.user.id, req.user.id, req.user.id);
      if (unresolvedFinancialAction) {
        fail(409, "Resolve pending payments, payouts, and promotions before deleting your account. Contact support if you need help.");
      }

      const ownedGroups = await db.prepare("SELECT id FROM chat_groups WHERE creator_id = ?").all(req.user.id);
      for (const group of ownedGroups) {
        const nextOwner = await db.prepare(`
          SELECT user_id FROM chat_group_members
          WHERE group_id = ? AND user_id != ?
          ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at
          LIMIT 1
        `).get(group.id, req.user.id);
        if (nextOwner) {
          await db.prepare("UPDATE chat_groups SET creator_id = ? WHERE id = ?").run(nextOwner.user_id, group.id);
          await db.prepare("UPDATE chat_group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?")
            .run(group.id, nextOwner.user_id);
        } else {
          await db.prepare("DELETE FROM chat_groups WHERE id = ?").run(group.id);
        }
      }

      for (const [table, predicate] of [
        ["sessions", "user_id = ?"],
        ["oauth_identities", "user_id = ?"],
        ["passkeys", "user_id = ?"],
        ["webauthn_challenges", "user_id = ?"],
        ["media_generation_jobs", "user_id = ?"],
        ["ai_conversations", "user_id = ?"],
        ["user_preferences", "user_id = ?"],
        ["comments", "user_id = ?"],
        ["posts", "user_id = ?"],
        ["messages", "sender_id = ?"],
        ["message_poll_votes", "user_id = ?"],
        ["message_hidden", "user_id = ?"],
        ["comment_hidden", "user_id = ?"],
        ["chat_group_messages", "sender_id = ?"],
        ["chat_group_members", "user_id = ?"],
        ["follows", "follower_id = ? OR followed_id = ?"],
        ["follow_requests", "follower_id = ? OR followed_id = ?"],
        ["likes", "user_id = ?"],
        ["bookmarks", "user_id = ?"],
        ["reposts", "user_id = ?"],
        ["account_blocks", "blocker_id = ? OR blocked_id = ?"],
        ["video_view_sessions", "viewer_id = ?"],
        ["video_share_events", "user_id = ?"],
        ["live_viewer_sessions", "user_id = ?"],
        ["live_comments", "user_id = ?"],
        ["live_reactions", "user_id = ?"],
        ["live_share_events", "user_id = ?"],
        ["promotion_events", "viewer_id = ?"],
        ["promotion_deliveries", "viewer_id = ?"],
        ["creator_applications", "user_id = ?"],
        ["verification_applications", "user_id = ?"],
      ]) {
        const values = predicate.includes(" OR ") ? [req.user.id, req.user.id] : [req.user.id];
        await db.prepare(`DELETE FROM ${table} WHERE ${predicate}`).run(...values);
      }

      if (db.mediaStorage?.removeOwner) await db.mediaStorage.removeOwner(req.user.id);

      await db.prepare(`
        UPDATE live_broadcasts SET status = 'ended', ended_at = COALESCE(ended_at, ?), error_code = 'account_deleted'
        WHERE user_id = ? AND status = 'live'
      `).run(timestamp, req.user.id);
      await db.prepare(`
        UPDATE verification_subscriptions
        SET provider_customer_code = NULL, provider_email_token = NULL
        WHERE user_id = ?
      `).run(req.user.id);
      await db.prepare("UPDATE verification_payments SET authorization_url = '' WHERE user_id = ?")
        .run(req.user.id);
      await db.prepare(`
        UPDATE users SET identifier = ?, username = ?, password_hash = ?, display_name = 'Deleted account',
          bio = '', avatar_url = NULL, cover_url = NULL, date_of_birth = NULL, age_verified_at = NULL,
          age_verified_by = NULL, gender = '', location = '',
          avatar_gradient_json = '["#FF6A3D","#FF3D6A"]',
          cover_gradient_json = '["#FF6A3D","#3D7EFF"]'
        WHERE id = ?
      `).run(anonymizedIdentifier, anonymizedUsername, `deleted:${randomBytes(32).toString("hex")}`, req.user.id);
    })();

    clearSessionCookie(res);
    res.status(204).end();
  });

  app.get("/api/users/me/posts", async (req, res) => {
    const posts = await db.prepare("SELECT * FROM posts WHERE user_id = ? ORDER BY created_at DESC, id DESC")
      .all(req.user.id);
    res.json({ posts: await Promise.all(posts.map(async post => await serializePost(db, post, req.user.id))) });
  });

  app.get("/api/users/search", async (req, res) => {
    const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 40) : "";
    const users = query
      ? await db.prepare(`
        SELECT users.id, username, display_name, bio, avatar_url, created_at,
          EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = users.id) AS isFollowing
        FROM users
        WHERE id != ? AND password_hash NOT LIKE 'deleted:%'
          AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\')
        ORDER BY username LIMIT 20
      `).all(
      req.user.id,
      req.user.id,
      `%${query.replace(/[\\%_]/g, "\\$&")}%`,
      `%${query.replace(/[\\%_]/g, "\\$&")}%`
    )
      : await db.prepare(`
        SELECT users.id, username, display_name, bio, avatar_url, created_at,
          EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = users.id) AS isFollowing
        FROM users
        WHERE id != ? AND password_hash NOT LIKE 'deleted:%' ORDER BY created_at DESC LIMIT 20
      `).all(req.user.id, req.user.id);
    const visibleUsers = await asyncFilter(users, (user) => canViewUser(db, user.id, req.user.id));
    res.json({ users: await Promise.all(
      visibleUsers.map(async user => ({
        ...(await publicUser(db, user)),
        isFollowing: Boolean(user.isFollowing),
        initials: user.display_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
      }))
    ) });
  });

  app.get("/api/search", async (req, res) => {
    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const query = rawQuery.replace(/^#/, "").trim();
    if (!query) return res.json({ users: [], posts: [], groups: [], hashtags: [] });

    const escapedQuery = query.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escapedQuery}%`;
    const mediaType = typeof req.query.type === "string" ? req.query.type : "";
    const mediaFilter = mediaType === "videos"
      ? `AND (p.type = 'video' OR (p.type = 'carousel' AND p.media_json LIKE '%"isVideo":true%'))`
      : mediaType === "photos"
        ? `AND (p.type = 'photo' OR (p.type = 'carousel' AND p.media_json LIKE '%"isVideo":false%'))`
        : "";
    const userRows = await db.prepare(`
      SELECT * FROM users
      WHERE id != ? AND password_hash NOT LIKE 'deleted:%' AND (
        username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR bio LIKE ? ESCAPE '\\'
      )
      ORDER BY username LIMIT 20
    `).all(req.user.id, pattern, pattern, pattern);
    const visibleUserRows = await asyncFilter(userRows, (user) => canViewUser(db, user.id, req.user.id));
    const users = await Promise.all(visibleUserRows.map(async user => ({
      ...(await publicUser(db, user)),

      isFollowing: Boolean(await db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?")
        .get(req.user.id, user.id)),

      initials: user.display_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
    })));

    const visiblePostWhere = `
      FROM posts p
      LEFT JOIN user_preferences pref ON pref.user_id = p.user_id
      WHERE p.caption LIKE ? ESCAPE '\\'
        AND (p.user_id = ? OR COALESCE(json_extract(pref.preferences_json, '$.private_account'), 0) != 1
          OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.user_id))
        AND NOT EXISTS (
          SELECT 1 FROM account_blocks b
          WHERE (b.blocker_id = p.user_id AND b.blocked_id = ?)
            OR (b.blocker_id = ? AND b.blocked_id = p.user_id)
        )
    `;
    const postRows = await db.prepare(`
      SELECT p.* ${visiblePostWhere}
        ${mediaFilter}
      ORDER BY p.created_at DESC, p.id DESC LIMIT 30
    `).all(pattern, req.user.id, req.user.id, req.user.id, req.user.id);

    const groupRows = await db.prepare(`
      SELECT g.id, g.name, g.description,
        (SELECT COUNT(*) FROM chat_group_members WHERE group_id = g.id) AS member_count
      FROM chat_groups g
      JOIN chat_group_members m ON m.group_id = g.id
      WHERE m.user_id = ? AND (g.name LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\')
      ORDER BY g.name LIMIT 20
    `).all(req.user.id, pattern, pattern);

    const hashtagRows = await db.prepare(`
      SELECT p.caption ${visiblePostWhere}
        AND p.caption LIKE ? ESCAPE '\\'
      ORDER BY p.created_at DESC, p.id DESC LIMIT 500
    `).all(
      pattern,
      req.user.id,
      req.user.id,
      req.user.id,
      req.user.id,
      `%#${escapedQuery}%`
    );
    const hashtagCounts = new Map();
    for (const row of hashtagRows) {
      const tagsInPost = new Set();
      for (const [, tag] of row.caption.matchAll(/#([\p{L}\p{N}_]+)/gu)) {
        const normalized = tag.toLowerCase();
        if (normalized.startsWith(query.toLowerCase())) tagsInPost.add(normalized);
      }
      for (const tag of tagsInPost) {
        hashtagCounts.set(tag, (hashtagCounts.get(tag) || 0) + 1);
      }
    }
    const hashtags = [...hashtagCounts].map(([tag, postCount]) => ({ tag, postCount }))
      .sort((left, right) => right.postCount - left.postCount || left.tag.localeCompare(right.tag))
      .slice(0, 20);

    res.json({
      users,
      posts: await Promise.all(postRows.map(async post => await serializePost(db, post, req.user.id))),
      groups: groupRows.map((group) => ({
        id: group.id,
        name: group.name,
        description: group.description,
        memberCount: group.member_count,
      })),
      hashtags,
    });
  });

  app.get("/api/users/:username", async (req, res) => {
    const user = await db.prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE AND password_hash NOT LIKE 'deleted:%'").get(req.params.username);
    if (!user) fail(404, "User not found.");
    if (await isBlockedUser(db, user.id, req.user.id)) fail(404, "User not found.");
    if (user.id !== req.user.id) {
      const preferencesRow = await db.prepare("SELECT preferences_json FROM user_preferences WHERE user_id = ?").get(user.id);
      let profileViewNotifications = false;
      try {
        profileViewNotifications = JSON.parse(preferencesRow?.preferences_json || "{}").profile_view_notifications === true;
      } catch (error) {
        console.error("Could not read profile-view preferences:", error.message);
        fail(500, "Profile notification preferences could not be read.");
      }
      if (profileViewNotifications) {
        await db.prepare(`
          INSERT INTO profile_views (profile_user_id, viewer_user_id, viewed_at, read_at)
          VALUES (?, ?, ?, NULL)
          ON CONFLICT(profile_user_id, viewer_user_id)
          DO UPDATE SET viewed_at = excluded.viewed_at, read_at = NULL
          WHERE profile_views.viewed_at < excluded.viewed_at - 86400000
        `).run(user.id, req.user.id, Date.now());
      }
    }
    const canViewProfile = await canViewUser(db, user.id, req.user.id);
    const follower = Boolean(await db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?")
      .get(req.user.id, user.id));
    const followRequestPending = Boolean(await db.prepare("SELECT 1 FROM follow_requests WHERE follower_id = ? AND followed_id = ?")
      .get(req.user.id, user.id));
    res.json({
      user: {
        ...(await publicUser(db, user)),
        isFollowing: follower,
        followRequestPending,
        isPrivate: await isPrivateAccount(db, user.id),
        initials: user.display_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
      },
      posts: canViewProfile
        ? await Promise.all(
        (await db.prepare("SELECT * FROM posts WHERE user_id = ? ORDER BY created_at DESC LIMIT 50")
            .all(user.id)).map(async post => await serializePost(db, post, req.user.id))
      )
        : [],
    });
  });

  app.get("/api/users/me/profile-views", async (req, res) => {
    const views = await db.prepare(`
      SELECT profile_views.viewer_user_id AS id, users.username, users.display_name AS name,
        users.avatar_url AS avatarUrl, users.avatar_gradient_json AS avatarGradient,
        profile_views.viewed_at AS viewedAt, profile_views.read_at AS readAt
      FROM profile_views
      JOIN users ON users.id = profile_views.viewer_user_id
      WHERE profile_views.profile_user_id = ?
        AND users.password_hash NOT LIKE 'deleted:%'
      ORDER BY profile_views.viewed_at DESC
      LIMIT 50
    `).all(req.user.id);
    res.json({
      views: views.map((view) => ({
        ...view,
        avatarGradient: JSON.parse(view.avatarGradient || '["#FF6A3D","#FF3D6A"]'),
      })),
    });
  });

  app.post("/api/users/me/profile-views/read", async (req, res) => {
    const result = await db.prepare(`
      UPDATE profile_views SET read_at = ?
      WHERE profile_user_id = ? AND read_at IS NULL
    `).run(Date.now(), req.user.id);
    res.json({ updated: result.changes });
  });

  app.post("/api/users/:userId/follow", socialActionLimiter, async (req, res) => {
    const user = await db.prepare("SELECT id FROM users WHERE id = ? AND password_hash NOT LIKE 'deleted:%'").get(req.params.userId);
    if (!user) fail(404, "User not found.");
    if (user.id === req.user.id) fail(400, "You cannot follow yourself.");
    if (await isBlockedUser(db, user.id, req.user.id)) fail(404, "User not found.");
    const existingFollow = await db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?")
      .get(req.user.id, user.id);
    if (existingFollow) return res.json({ following: true, requested: false });
    if (await isPrivateAccount(db, user.id)) {
      await db.prepare("INSERT OR IGNORE INTO follow_requests (follower_id, followed_id, created_at) VALUES (?, ?, ?)")
        .run(req.user.id, user.id, Date.now());
      return res.status(202).json({ following: false, requested: true });
    }
    await db.prepare("DELETE FROM follow_requests WHERE follower_id = ? AND followed_id = ?").run(req.user.id, user.id);
    await db.prepare("INSERT OR IGNORE INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)")
      .run(req.user.id, user.id, Date.now());
    res.json({ following: true, requested: false });
  });

  app.delete("/api/users/:userId/follow", socialActionLimiter, async (req, res) => {
    await db.prepare("DELETE FROM follows WHERE follower_id = ? AND followed_id = ?")
      .run(req.user.id, req.params.userId);
    await db.prepare("DELETE FROM follow_requests WHERE follower_id = ? AND followed_id = ?")
      .run(req.user.id, req.params.userId);
    res.json({ following: false, requested: false });
  });

  app.get("/api/users/me/follow-requests", async (req, res) => {
    const requests = await db.prepare(`
      SELECT users.*, follow_requests.created_at AS requested_at
      FROM follow_requests JOIN users ON users.id = follow_requests.follower_id
      WHERE follow_requests.followed_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM account_blocks b
          WHERE (b.blocker_id = users.id AND b.blocked_id = follow_requests.followed_id)
            OR (b.blocker_id = follow_requests.followed_id AND b.blocked_id = users.id)
        )
      ORDER BY follow_requests.created_at DESC LIMIT 100
    `).all(req.user.id);
    res.json({ requests: await Promise.all(requests.map(async request => ({
      ...(await publicUser(db, request)),
      initials: request.display_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(),
      requestedAt: request.requested_at
    }))) });
  });

  app.post("/api/users/me/follow-requests/:followerId/accept", socialActionLimiter, async (req, res) => {
    const timestamp = Date.now();
    const accept = db.transaction(async () => {
      const followRequest = await db.prepare(`
        SELECT 1 FROM follow_requests WHERE follower_id = ? AND followed_id = ?
      `).get(req.params.followerId, req.user.id);
      if (!followRequest || (await isBlockedUser(db, req.user.id, req.params.followerId))) fail(404, "Follow request not found.");
      await db.prepare("INSERT OR IGNORE INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)")
        .run(req.params.followerId, req.user.id, timestamp);
      await db.prepare("DELETE FROM follow_requests WHERE follower_id = ? AND followed_id = ?")
        .run(req.params.followerId, req.user.id);
    });
    await accept();
    res.json({ following: true, requested: false });
  });

  app.delete("/api/users/me/follow-requests/:followerId", socialActionLimiter, async (req, res) => {
    const removed = await db.prepare("DELETE FROM follow_requests WHERE follower_id = ? AND followed_id = ?")
      .run(req.params.followerId, req.user.id);
    if (!removed.changes) fail(404, "Follow request not found.");
    res.json({ removed: true });
  });

  app.get("/api/users/:userId/followers", async (req, res) => {
    const user = await db.prepare("SELECT id FROM users WHERE id = ?").get(req.params.userId);
    if (!user || !(await canViewUser(db, user.id, req.user.id))) fail(404, "User not found.");
    const users = await db.prepare(`
      SELECT users.* FROM follows JOIN users ON users.id = follows.follower_id
      WHERE follows.followed_id = ? ORDER BY follows.created_at DESC LIMIT 100
    `).all(req.params.userId);
    res.json({ users: await Promise.all(users.map(async user => ({
      ...(await publicUser(db, user)),
      initials: user.display_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
    }))) });
  });

  app.get("/api/users/:userId/following", async (req, res) => {
    const user = await db.prepare("SELECT id FROM users WHERE id = ?").get(req.params.userId);
    if (!user || !(await canViewUser(db, user.id, req.user.id))) fail(404, "User not found.");
    const users = await db.prepare(`
      SELECT users.* FROM follows JOIN users ON users.id = follows.followed_id
      WHERE follows.follower_id = ? ORDER BY follows.created_at DESC LIMIT 100
    `).all(req.params.userId);
    res.json({ users: await Promise.all(users.map(async user => await publicUser(db, user))) });
  });

  app.get("/api/feed", async (req, res) => {
    const limit = paginationLimit(req.query.limit);
    const before = typeof req.query.before === "string" ? req.query.before.match(/^(\d+):([0-9a-f-]{36})$/i) : null;
    const visibility = `
      FROM posts p
      LEFT JOIN user_preferences pref ON pref.user_id = p.user_id
      WHERE (p.user_id = ? OR COALESCE(json_extract(pref.preferences_json, '$.private_account'), 0) != 1
        OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.user_id))
        AND NOT EXISTS (
          SELECT 1 FROM account_blocks b
          WHERE (b.blocker_id = p.user_id AND b.blocked_id = ?)
            OR (b.blocker_id = ? AND b.blocked_id = p.user_id)
        )
    `;
    const posts = before
      ? await db.prepare(`
        SELECT p.* ${visibility}
          AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?
      `).all(
      req.user.id,
      req.user.id,
      req.user.id,
      req.user.id,
      Number(before[1]),
      Number(before[1]),
      before[2],
      limit
    )
      : await db.prepare(`
        SELECT p.* ${visibility}
        ORDER BY p.created_at DESC, p.id DESC LIMIT ?
      `).all(req.user.id, req.user.id, req.user.id, req.user.id, limit);
    const nextCursor = posts.length === limit
      ? `${posts[posts.length - 1].created_at}:${posts[posts.length - 1].id}`
      : null;
    res.json({ posts: await Promise.all(posts.map(async post => await serializePost(db, post, req.user.id))), nextCursor });
  });

  app.post("/api/posts", socialActionLimiter, (req, res, next) => {
    if (!req.body?.media?.length) return next();
    postUploadLimiter(req, res, next);
  }, async (req, res) => {
    const caption = typeof req.body?.caption === "string" ? req.body.caption.trim() : "";
    const media = validateMedia(req.body?.media);
    const sound = validatePostSound(req.body?.music);
    if (caption.length > 2000) fail(400, "Caption cannot exceed 2,000 characters.");
    if (!caption && media.length === 0) fail(400, "A post needs a caption or media.");
    const tags = req.body?.tags ?? [];
    if (!Array.isArray(tags) || tags.length > 30 || tags.some((tag) => typeof tag !== "string" || tag.length > 24)) fail(400, "Tags are invalid.");
    const location = req.body?.location ?? "";
    if (typeof location !== "string" || location.length > 120) fail(400, "Location cannot exceed 120 characters.");
    const validTypes = ["text", "photo", "video", "carousel"];
    if (req.body?.type !== undefined && !validTypes.includes(req.body.type)) fail(400, "Post type is invalid.");
    const type = req.body?.type ?? (media.length ? (media.length > 1 ? "carousel" : media[0].isVideo ? "video" : "photo") : "text");
    if (type === "video" && !media.some((item) => item.isVideo)) fail(400, "A Reel needs at least one video file.");
    const now = Date.now();
    const id = randomUUID();
    const storedMedia = await persistMedia(db, media, req.user.id);
    const storedSound = sound ? await persistMedia(db, sound, req.user.id) : null;
    await db.prepare(`
      INSERT INTO posts (id, user_id, caption, type, media_json, sound_json, tags_json, location, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user.id,
      caption,
      type,
      JSON.stringify(storedMedia),
      storedSound ? JSON.stringify(storedSound) : null,
      JSON.stringify(tags),
      location,
      now,
      now
    );
    res.status(201).json({ post: await serializePost(
      db,
      await db.prepare("SELECT * FROM posts WHERE id = ?").get(id),
      req.user.id
    ) });
  });

  app.get("/api/posts/:postId", async (req, res) => {
    const post = await db.prepare("SELECT * FROM posts WHERE id = ?").get(req.params.postId);
    if (!post) fail(404, "Post not found.");
    if (!(await canViewUser(db, post.user_id, req.user.id))) fail(404, "Post not found.");
    res.json({ post: await serializePost(db, post, req.user.id) });
  });

  app.patch("/api/posts/:postId", async (req, res) => {
    const post = await db.prepare("SELECT * FROM posts WHERE id = ?").get(req.params.postId);
    if (!post) fail(404, "Post not found.");
    if (post.user_id !== req.user.id) fail(403, "You can only edit your own posts.");
    const caption = req.body?.caption === undefined ? post.caption : req.body.caption;
    const media = req.body?.media === undefined ? parseJson(post.media_json) : validateMedia(req.body.media);
    const sound = req.body?.music === undefined ? parseJson(post.sound_json, null) : validatePostSound(req.body.music);
    const tags = req.body?.tags === undefined ? parseJson(post.tags_json) : req.body.tags;
    const location = req.body?.location === undefined ? post.location : req.body.location;
    const type = req.body?.type === undefined ? post.type : req.body.type;
    if (!["text", "photo", "video", "carousel"].includes(type)) fail(400, "Post type is invalid.");
    if (type === "video" && !media.some((item) => item.isVideo)) fail(400, "A Reel needs at least one video file.");
    if (typeof caption !== "string" || caption.length > 2000 || (!caption.trim() && media.length === 0)) fail(400, "Post text is invalid.");
    if (!Array.isArray(tags) || tags.length > 30 || tags.some((tag) => typeof tag !== "string" || tag.length > 24)) fail(400, "Tags are invalid.");
    if (typeof location !== "string" || location.length > 120) fail(400, "Location is invalid.");
    const storedMedia = await persistMedia(db, media, req.user.id);
    const storedSound = sound ? await persistMedia(db, sound, req.user.id) : null;
    await db.prepare("UPDATE posts SET caption = ?, type = ?, media_json = ?, sound_json = ?, tags_json = ?, location = ?, updated_at = ? WHERE id = ?")
      .run(
      caption.trim(),
      type,
      JSON.stringify(storedMedia),
      storedSound ? JSON.stringify(storedSound) : null,
      JSON.stringify(tags),
      location,
      Date.now(),
      post.id
    );
    res.json({ post: await serializePost(
      db,
      await db.prepare("SELECT * FROM posts WHERE id = ?").get(post.id),
      req.user.id
    ) });
  });

  app.delete("/api/posts/:postId", async (req, res) => {
    const post = await db.prepare("SELECT user_id FROM posts WHERE id = ?").get(req.params.postId);
    if (!post) fail(404, "Post not found.");
    if (post.user_id !== req.user.id) fail(403, "You can only delete your own posts.");
    await db.prepare("DELETE FROM posts WHERE id = ?").run(req.params.postId);
    res.status(204).end();
  });

  app.post("/api/posts/:postId/likes", socialActionLimiter, async (req, res) => {
    const post = await requireViewablePost(db, req.params.postId, req.user.id);
    await db.prepare("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)")
      .run(req.user.id, post.id, Date.now());
    res.json({ liked: true, count: (await db.prepare("SELECT COUNT(*) AS count FROM likes WHERE post_id = ?").get(post.id)).count });
  });

  app.delete("/api/posts/:postId/likes", socialActionLimiter, async (req, res) => {
    const post = await requireViewablePost(db, req.params.postId, req.user.id);
    await db.prepare("DELETE FROM likes WHERE user_id = ? AND post_id = ?").run(req.user.id, post.id);
    res.json({
      liked: false,
      count: (await db.prepare("SELECT COUNT(*) AS count FROM likes WHERE post_id = ?").get(post.id)).count,
    });
  });

  for (const [route, table, responseKey] of [["bookmarks", "bookmarks", "saved"], ["reposts", "reposts", "reposted"]]) {
    app.post(`/api/posts/:postId/${route}`, socialActionLimiter, async (req, res) => {
      const post = await requireViewablePost(db, req.params.postId, req.user.id);
      await db.prepare(`INSERT OR IGNORE INTO ${table} (user_id, post_id, created_at) VALUES (?, ?, ?)`)
        .run(req.user.id, post.id, Date.now());
      res.json({ [responseKey]: true });
    });
    app.delete(`/api/posts/:postId/${route}`, socialActionLimiter, async (req, res) => {
      const post = await requireViewablePost(db, req.params.postId, req.user.id);
      await db.prepare(`DELETE FROM ${table} WHERE user_id = ? AND post_id = ?`).run(req.user.id, post.id);
      res.json({ [responseKey]: false });
    });
  }

  app.get("/api/posts/:postId/comments", async (req, res) => {
    const post = await requireViewablePost(db, req.params.postId, req.user.id);
    const comments = await db.prepare(`
      SELECT comments.*, users.username, users.display_name, users.avatar_url
      FROM comments JOIN users ON users.id = comments.user_id
      WHERE comments.post_id = ?
        AND NOT EXISTS (SELECT 1 FROM comment_hidden WHERE comment_id = comments.id AND user_id = ?)
      ORDER BY comments.created_at ASC LIMIT 100
    `).all(post.id, req.user.id);
    res.json({ comments: await Promise.all(comments.map(async (comment) => ({
      id: comment.id,
      text: comment.text,
      kind: comment.kind,
      payload: await resolveMedia(db, parseJson(comment.payload_json, {})),
      createdAt: comment.created_at,
      user: { id: comment.user_id, username: comment.username, name: comment.display_name, avatarUrl: await resolveMedia(db, comment.avatar_url) },
    }))) });
  });

  app.post("/api/posts/:postId/comments", commentLimiter, async (req, res) => {
    const post = await requireViewablePost(db, req.params.postId, req.user.id);
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "text";
    const payload = req.body?.payload ?? {};
    if (!["text", "photo", "video", "voice"].includes(kind)) fail(400, "Unsupported comment type.");
    if ((kind === "text" && !text) || text.length > 2000) fail(400, "Comment text is invalid.");
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || JSON.stringify(payload).length > 8 * 1024 * 1024) {
      fail(400, "Comment attachment is invalid or too large.");
    }
    if (kind !== "text") {
      const mediaUrl = payload.image || payload.video || payload.audioUrl;
      if (typeof mediaUrl !== "string" || mediaUrl.length > MAX_MEDIA_DATA_URL_LENGTH ||
        !/^https:\/\/\S+$/i.test(mediaUrl) && !/^data:(?:image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm)|audio\/(?:webm|ogg|mpeg|mp4));base64,[a-z0-9+/=]+$/i.test(mediaUrl)) {
        fail(400, "Comment media must be a valid HTTPS URL or supported media data URL.");
      }
    }
    const id = randomUUID();
    const createdAt = Date.now();
    const storedPayload = await persistMedia(db, payload, req.user.id);
    await db.prepare("INSERT INTO comments (id, post_id, user_id, text, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, post.id, req.user.id, text, kind, JSON.stringify(storedPayload), createdAt);
    res.status(201).json({ comment: {
      id, text, kind, payload: await resolveMedia(db, storedPayload), createdAt,
      user: { id: req.user.id, username: req.user.username, name: req.user.display_name, avatarUrl: await resolveMedia(db, req.user.avatar_url) },
    } });
  });

  app.delete("/api/comments/:commentId", async (req, res) => {
    const comment = await db.prepare("SELECT user_id FROM comments WHERE id = ?").get(req.params.commentId);
    if (!comment) fail(404, "Comment not found.");
    if (req.query.scope === "me") {
      await db.prepare("INSERT OR IGNORE INTO comment_hidden (comment_id, user_id) VALUES (?, ?)")
        .run(req.params.commentId, req.user.id);
    } else {
      if (comment.user_id !== req.user.id) fail(403, "You can only delete your own comments.");
      await db.prepare("DELETE FROM comments WHERE id = ?").run(req.params.commentId);
    }
    res.status(204).end();
  });

  const blockedBetween = async (firstUserId, secondUserId) => Boolean(await db.prepare(`
    SELECT 1 FROM account_blocks
    WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
  `).get(firstUserId, secondUserId, secondUserId, firstUserId));

  const conversationForUser = async (conversationId, userId) => {
    const conversation = await db.prepare(`
      SELECT * FROM conversations WHERE id = ? AND (member_low = ? OR member_high = ?)
    `).get(conversationId, userId, userId);
    if (!conversation) return null;
    const otherUserId = conversation.member_low === userId ? conversation.member_high : conversation.member_low;
    const incomingBlock = await db.prepare("SELECT 1 FROM account_blocks WHERE blocker_id = ? AND blocked_id = ?")
      .get(otherUserId, userId);
    return incomingBlock ? null : conversation;
  };

  app.get("/api/conversations", async (req, res) => {
    const conversations = await db.prepare(`
      SELECT conversations.*,
        (SELECT text FROM messages m WHERE m.conversation_id = conversations.id
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id = m.id AND h.user_id = ?)
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message,
        (SELECT created_at FROM messages m WHERE m.conversation_id = conversations.id
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id = m.id AND h.user_id = ?)
          ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message_at
      FROM conversations
      WHERE (member_low = ? OR member_high = ?)
        AND NOT EXISTS (
          SELECT 1 FROM account_blocks b
          WHERE b.blocker_id = CASE WHEN conversations.member_low = ? THEN conversations.member_high ELSE conversations.member_low END
            AND b.blocked_id = ?
        )
      ORDER BY COALESCE(last_message_at, conversations.created_at) DESC
    `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);
    res.json({ conversations: await Promise.all(conversations.map(async conversation => {
      const otherId = conversation.member_low === req.user.id ? conversation.member_high : conversation.member_low;
      const other = await db.prepare("SELECT id, username, display_name, avatar_url FROM users WHERE id = ?").get(otherId);
      return {
        id: conversation.id,
        participant: { id: other.id, username: other.username, name: other.display_name, avatarUrl: await resolveMedia(db, other.avatar_url) },
        lastMessage: conversation.last_message ?? null,
        lastMessageAt: conversation.last_message_at ?? null,
        createdAt: conversation.created_at,
        blockedByMe: Boolean(await db.prepare("SELECT 1 FROM account_blocks WHERE blocker_id = ? AND blocked_id = ?")
          .get(req.user.id, otherId)),
      };
    })) });
  });

  app.post("/api/conversations", async (req, res) => {
    const participantId = req.body?.userId;
    if (typeof participantId !== "string") fail(400, "A recipient user ID is required.");
    if (participantId === req.user.id) fail(400, "You cannot start a conversation with yourself.");
    if (!(await db.prepare("SELECT 1 FROM users WHERE id = ?").get(participantId))) fail(404, "Recipient not found.");
    if (await blockedBetween(req.user.id, participantId)) fail(403, "Direct messaging is unavailable because one of these accounts has blocked the other.");
    const [memberLow, memberHigh] = [req.user.id, participantId].sort();
    const id = randomUUID();
    const createdAt = Date.now();
    await db.prepare("INSERT OR IGNORE INTO conversations (id, member_low, member_high, created_at) VALUES (?, ?, ?, ?)")
      .run(id, memberLow, memberHigh, createdAt);
    const conversation = await db.prepare("SELECT * FROM conversations WHERE member_low = ? AND member_high = ?")
      .get(memberLow, memberHigh);
    res.status(201).json({ conversation: { id: conversation.id, participantId, createdAt: conversation.created_at } });
  });

  const groupForMember = async (groupId, userId) => await db.prepare(`
    SELECT g.*, m.role FROM chat_groups g
    JOIN chat_group_members m ON m.group_id = g.id
    WHERE g.id = ? AND m.user_id = ?
  `).get(groupId, userId);

  app.get("/api/groups", async (req, res) => {
    const groups = await db.prepare(`
      SELECT g.*, m.role,
        (SELECT text FROM chat_group_messages gm WHERE gm.group_id = g.id
          AND NOT EXISTS (
            SELECT 1 FROM non_direct_message_hidden h
            WHERE h.message_type = 'group' AND h.message_id = gm.id AND h.user_id = m.user_id
          )
          ORDER BY gm.created_at DESC, gm.id DESC LIMIT 1) AS last_message,
        (SELECT created_at FROM chat_group_messages gm WHERE gm.group_id = g.id
          AND NOT EXISTS (
            SELECT 1 FROM non_direct_message_hidden h
            WHERE h.message_type = 'group' AND h.message_id = gm.id AND h.user_id = m.user_id
          )
          ORDER BY gm.created_at DESC, gm.id DESC LIMIT 1) AS last_message_at,
        (SELECT COUNT(*) FROM chat_group_members WHERE group_id = g.id) AS member_count
      FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id
      WHERE m.user_id = ?
      ORDER BY COALESCE(last_message_at, g.created_at) DESC
    `).all(req.user.id);
    res.json({ groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      description: group.description,
      creatorId: group.creator_id,
      role: group.role,
      memberCount: group.member_count,
      lastMessage: group.last_message ?? null,
      lastMessageAt: group.last_message_at ?? null,
      createdAt: group.created_at,
    })) });
  });

  app.post("/api/groups", groupLimiter, async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
    const memberIds = req.body?.memberIds;
    if (!name || name.length > 80) fail(400, "Group name must be between 1 and 80 characters.");
    if (description.length > 500) fail(400, "Group description cannot exceed 500 characters.");
    if (!Array.isArray(memberIds) || memberIds.length > 99 ||
      memberIds.some((id) => typeof id !== "string") || new Set(memberIds).size !== memberIds.length) {
      fail(400, "Choose at most 99 unique group members.");
    }
    if (memberIds.includes(req.user.id)) fail(400, "The group creator is added automatically.");
    const members = memberIds.length ? await db.prepare(
      `SELECT id FROM users WHERE id IN (${memberIds.map(() => "?").join(",")})`
    ).all(...memberIds) : [];
    if (members.length !== memberIds.length) fail(400, "One or more selected accounts could not be found.");
    const blocked = await asyncFind(memberIds, async memberId => await blockedBetween(req.user.id, memberId));
    if (blocked) fail(403, "A group cannot include an account blocked by either participant.");
    const id = randomUUID();
    const createdAt = Date.now();
    const create = db.transaction(async () => {
      await db.prepare("INSERT INTO chat_groups (id, name, description, creator_id, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, name, description, req.user.id, createdAt);
      const addMember = db.prepare("INSERT INTO chat_group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
      await addMember.run(id, req.user.id, "admin", createdAt);
      for (const memberId of memberIds) await addMember.run(id, memberId, "member", createdAt);
    });
    await create();
    res.status(201).json({ group: { id, name, description, creatorId: req.user.id, role: "admin", memberCount: memberIds.length + 1, createdAt } });
  });

  app.get("/api/groups/:groupId/members", async (req, res) => {
    if (!(await groupForMember(req.params.groupId, req.user.id))) fail(404, "Group not found.");
    const members = await db.prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar_url, m.role, m.joined_at
      FROM chat_group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? ORDER BY CASE m.role WHEN 'admin' THEN 0 ELSE 1 END, m.joined_at
    `).all(req.params.groupId);
    res.json({ members: await Promise.all(members.map(async (member) => ({
      id: member.id,
      username: member.username,
      name: member.display_name,
      avatarUrl: await resolveMedia(db, member.avatar_url),
      role: member.role,
      joinedAt: member.joined_at,
    }))) });
  });

  app.post("/api/groups/:groupId/members", groupLimiter, async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    if (group.role !== "admin") fail(403, "Only group administrators can add members.");
    const userId = req.body?.userId;
    if (typeof userId !== "string" || userId === req.user.id) fail(400, "A valid new member is required.");
    if (!(await db.prepare("SELECT 1 FROM users WHERE id = ?").get(userId))) fail(404, "User not found.");
    if (await blockedBetween(req.user.id, userId)) fail(403, "This account cannot be added while a block is active.");
    if ((await db.prepare("SELECT COUNT(*) AS count FROM chat_group_members WHERE group_id = ?").get(group.id)).count >= 100) {
      fail(409, "This group has reached its 100-member limit.");
    }
    await db.prepare("INSERT OR IGNORE INTO chat_group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)")
      .run(group.id, userId, Date.now());
    res.status(201).json({ added: true });
  });

  app.delete("/api/groups/:groupId/members/:userId", async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    const targetId = req.params.userId;
    if (targetId === req.user.id && group.role !== "admin") {
      await db.prepare("DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?").run(group.id, req.user.id);
      return res.status(204).end();
    }
    if (group.role !== "admin") fail(403, "Only group administrators can remove other members.");
    if (targetId === group.creator_id) fail(403, "The group creator cannot be removed; delete the group instead.");
    await db.prepare("DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?").run(group.id, targetId);
    res.status(204).end();
  });

  app.delete("/api/groups/:groupId", async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    if (group.creator_id !== req.user.id) fail(403, "Only the group creator can delete this group.");
    await db.prepare("DELETE FROM chat_groups WHERE id = ?").run(group.id);
    res.status(204).end();
  });

  app.get("/api/groups/:groupId/messages", async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    const limit = paginationLimit(req.query.limit, 30, 100);
    const messages = (await db.prepare(`
      SELECT m.*, u.username, u.display_name, u.avatar_url
      FROM chat_group_messages m JOIN users u ON u.id = m.sender_id
      WHERE m.group_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM non_direct_message_hidden h
          WHERE h.message_type = 'group' AND h.message_id = m.id AND h.user_id = ?
        )
      ORDER BY m.created_at DESC, m.id DESC LIMIT ?
    `).all(group.id, req.user.id, limit)).reverse();
    res.json({ messages: await Promise.all(messages.map(async (message) => ({
      id: message.id,
      senderId: message.sender_id,
      sender: { id: message.sender_id, username: message.username, name: message.display_name, avatarUrl: await resolveMedia(db, message.avatar_url) },
      text: message.text,
      kind: message.kind,
      payload: await resolveMedia(db, parseJson(message.payload_json, {})),
      createdAt: message.created_at,
    }))) });
  });

  app.post("/api/groups/:groupId/messages", groupLimiter, async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "text";
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const payload = req.body?.payload ?? {};
    if (!["text", "image", "video", "voice", "file", "location"].includes(kind)) fail(400, "Unsupported group message type.");
    if ((!text && kind !== "location") || text.length > 4000) fail(400, "Message text is invalid.");
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || JSON.stringify(payload).length > 8 * 1024 * 1024) {
      fail(413, "Message attachment is invalid or too large.");
    }
    const createdAt = Date.now();
    const id = randomUUID();
    const storedPayload = await persistMedia(db, payload, req.user.id);
    await db.prepare("INSERT INTO chat_group_messages (id, group_id, sender_id, text, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, group.id, req.user.id, text, kind, JSON.stringify(storedPayload), createdAt);
    const sender = await db.prepare("SELECT id, username, display_name, avatar_url FROM users WHERE id = ?").get(req.user.id);
    res.status(201).json({ message: {
      id,
      senderId: req.user.id,
      sender: { id: sender.id, username: sender.username, name: sender.display_name, avatarUrl: await resolveMedia(db, sender.avatar_url) },
      text,
      kind,
      payload: await resolveMedia(db, storedPayload),
      createdAt,
    } });
  });

  app.delete("/api/groups/:groupId/messages", async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    await db.prepare(`
      INSERT OR IGNORE INTO non_direct_message_hidden (message_type, message_id, user_id)
      SELECT 'group', id, ? FROM chat_group_messages WHERE group_id = ?
    `).run(req.user.id, group.id);
    res.status(204).end();
  });

  app.delete("/api/groups/:groupId/messages/:messageId", async (req, res) => {
    const group = await groupForMember(req.params.groupId, req.user.id);
    if (!group) fail(404, "Group not found.");
    const message = await db.prepare("SELECT id, sender_id FROM chat_group_messages WHERE id = ? AND group_id = ?")
      .get(req.params.messageId, group.id);
    if (!message) fail(404, "Message not found.");
    if (req.query.scope === "me") {
      await db.prepare("INSERT OR IGNORE INTO non_direct_message_hidden (message_type, message_id, user_id) VALUES ('group', ?, ?)")
        .run(message.id, req.user.id);
    } else {
      if (message.sender_id !== req.user.id) fail(403, "You can only unsend your own messages.");
      await db.prepare("DELETE FROM chat_group_messages WHERE id = ?").run(message.id);
    }
    res.status(204).end();
  });

  app.get("/api/conversations/:conversationId/messages", async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const limit = paginationLimit(req.query.limit, 30, 100);
    const messages = (await db.prepare(`
      SELECT * FROM messages WHERE conversation_id = ?
        AND NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_id = messages.id AND user_id = ?)
      ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(conversation.id, req.user.id, limit)).reverse();
    res.json({ messages: await Promise.all(messages.map(async message => ({
      id: message.id,
      senderId: message.sender_id,
      text: message.text,
      kind: message.kind,
      payload: await resolveMedia(db, parseJson(message.payload_json, {})),
      voted: Boolean(await db.prepare("SELECT 1 FROM message_poll_votes WHERE message_id = ? AND user_id = ?").get(message.id, req.user.id)),
      createdAt: message.created_at,
      editedAt: message.edited_at
    }))) });
  });

  app.post("/api/conversations/:conversationId/messages", messageLimiter, async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const otherUserId = conversation.member_low === req.user.id ? conversation.member_high : conversation.member_low;
    if (await blockedBetween(req.user.id, otherUserId)) fail(403, "You cannot send messages while an account block is active.");
    const payload = req.body?.payload;
    const kind = typeof req.body?.kind === "string" ? req.body.kind : "text";
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!["text", "image", "video", "voice", "file", "location", "poll"].includes(kind)) fail(400, "Unsupported message type.");
    if ((!text && kind !== "location") || text.length > 4000) fail(400, "Message text is invalid.");
    if (payload !== undefined && (!payload || typeof payload !== "object" || Array.isArray(payload))) fail(400, "Message payload is invalid.");
    const storedPayload = await persistMedia(db, payload ?? {}, req.user.id);
    const payloadJson = JSON.stringify(storedPayload);
    if (payloadJson.length > 10 * 1024 * 1024) fail(413, "Message payload is too large.");
    const message = {
      id: randomUUID(),
      senderId: req.user.id,
      text,
      kind,
      payload: await resolveMedia(db, storedPayload),
      voted: false,
      createdAt: Date.now(),
      editedAt: null,
    };
    await db.prepare("INSERT INTO messages (id, conversation_id, sender_id, text, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(
      message.id,
      conversation.id,
      message.senderId,
      message.text,
      message.kind,
      payloadJson,
      message.createdAt
    );
    res.status(201).json({ message });
  });

  app.patch("/api/conversations/:conversationId/messages/:messageId", async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const message = await db.prepare("SELECT * FROM messages WHERE id = ? AND conversation_id = ?")
      .get(req.params.messageId, conversation.id);
    if (!message) fail(404, "Message not found.");
    if (message.sender_id !== req.user.id) fail(403, "You can only edit your own messages.");
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 4000) fail(400, "Message must be between 1 and 4,000 characters.");
    const editedAt = Date.now();
    await db.prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, editedAt, message.id);
    const payload = parseJson(message.payload_json, {});
    if (message.kind === "text") payload.text = text;
    await db.prepare("UPDATE messages SET payload_json = ? WHERE id = ?").run(JSON.stringify(payload), message.id);
    res.json({ message: { id: message.id, senderId: message.sender_id, text, kind: message.kind, payload, voted: Boolean(await db.prepare("SELECT 1 FROM message_poll_votes WHERE message_id = ? AND user_id = ?").get(message.id, req.user.id)), createdAt: message.created_at, editedAt } });
  });

  app.post("/api/conversations/:conversationId/messages/:messageId/votes", async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const otherUserId = conversation.member_low === req.user.id ? conversation.member_high : conversation.member_low;
    if (await blockedBetween(req.user.id, otherUserId)) fail(403, "You cannot interact in a conversation while an account block is active.");
    const message = await db.prepare("SELECT * FROM messages WHERE id = ? AND conversation_id = ?")
      .get(req.params.messageId, conversation.id);
    if (!message) fail(404, "Message not found.");
    if (message.kind !== "poll") fail(400, "This message is not a poll.");
    const options = parseJson(message.payload_json, {}).options;
    const optionIndex = req.body?.optionIndex;
    if (!Array.isArray(options) || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options.length) {
      fail(400, "Poll option is invalid.");
    }
    const previous = await db.prepare("SELECT option_index FROM message_poll_votes WHERE message_id = ? AND user_id = ?")
      .get(message.id, req.user.id);
    const updatedOptions = options.map((option, index) => ({
      ...option,
      votes: Math.max(0, (Number(option.votes) || 0) + (index === optionIndex ? 1 : 0) - (previous?.option_index === index ? 1 : 0)),
    }));
    const payload = parseJson(message.payload_json, {});
    payload.options = updatedOptions;
    await db.prepare("UPDATE messages SET payload_json = ? WHERE id = ?").run(JSON.stringify(payload), message.id);
    await db.prepare(`
      INSERT INTO message_poll_votes (message_id, user_id, option_index) VALUES (?, ?, ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(message.id, req.user.id, optionIndex);
    res.json({ options: updatedOptions, voted: true });
  });

  app.delete("/api/conversations/:conversationId/messages/:messageId", async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    const message = await db.prepare("SELECT sender_id FROM messages WHERE id = ? AND conversation_id = ?")
      .get(req.params.messageId, conversation.id);
    if (!message) fail(404, "Message not found.");
    if (req.query.scope === "me") {
      await db.prepare("INSERT OR IGNORE INTO message_hidden (message_id, user_id) VALUES (?, ?)")
        .run(req.params.messageId, req.user.id);
    } else {
      if (message.sender_id !== req.user.id) fail(403, "You can only delete your own messages.");
      await db.prepare("DELETE FROM messages WHERE id = ?").run(req.params.messageId);
    }
    res.status(204).end();
  });

  app.delete("/api/conversations/:conversationId/messages", async (req, res) => {
    const conversation = await conversationForUser(req.params.conversationId, req.user.id);
    if (!conversation) fail(404, "Conversation not found.");
    await db.prepare(`
      INSERT OR IGNORE INTO message_hidden (message_id, user_id)
      SELECT id, ? FROM messages WHERE conversation_id = ?
    `).run(req.user.id, conversation.id);
    res.status(204).end();
  });

  if (process.env.NODE_ENV === "production") {
    const frontendDirectory = resolve(PROJECT_ROOT, "dist");
    const indexFile = resolve(frontendDirectory, "index.html");
    if (!existsSync(indexFile)) throw new Error("Production frontend is missing. Run `npm run build` before starting the server.");
    app.use(express.static(frontendDirectory, { index: false }));
    app.get("/{*path}", (req, res, next) => {
      if (req.path.startsWith("/api/") || extname(req.path)) return next();
      res.sendFile(indexFile, (error) => {
        if (error) next(error);
      });
    });
  }

  app.use((req, _res, next) => next(new HttpError(404, "Route not found.")));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return;
    if (error instanceof SyntaxError && "body" in error) {
      return res.status(400).json({ error: "Request body must be valid JSON." });
    }
    if (error.status === 413) return res.status(413).json({ error: "Request body is too large." });
    if (error instanceof HttpError || Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error("Unhandled API error:", error);
    return res.status(500).json({ error: "Internal server error." });
  });

  return app;
}
