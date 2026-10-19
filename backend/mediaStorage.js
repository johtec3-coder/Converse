import { randomUUID } from "node:crypto";

const marker = "__converse_storage_object";
const dataUrlPattern = /^data:(image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm)|audio\/(?:webm|ogg|mpeg|mp4));base64,([a-z0-9+/]+=*)$/i;
const fileExtensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
};

function validSignature(contentType, bytes) {
  if (contentType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (contentType === "image/webp") return bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (contentType === "image/gif") return ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6));
  if (contentType === "video/mp4" || contentType === "audio/mp4") return bytes.toString("ascii", 4, 8) === "ftyp";
  if (contentType === "video/webm" || contentType === "audio/webm") return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (contentType === "audio/ogg") return bytes.toString("ascii", 0, 4) === "OggS";
  if (contentType === "audio/mpeg") return bytes.toString("ascii", 0, 3) === "ID3" || (bytes.length > 1 && bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0);
  return false;
}

function encodedObjectPath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function createSupabaseMediaStorage({
  url = process.env.SUPABASE_URL,
  serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  bucket = process.env.SUPABASE_STORAGE_BUCKET,
  fetchImpl = globalThis.fetch,
} = {}) {
  const configured = [url, serviceKey, bucket].filter(Boolean).length;
  if (configured === 0) return null;
  if (configured !== 3) {
    throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET must all be configured together.");
  }
  if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required for Supabase Storage.");
  const baseUrl = new URL(url);
  if (baseUrl.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new Error("Supabase Storage must use HTTPS in production.");
  }
  if (!/^[a-z0-9][a-z0-9._-]{1,62}$/i.test(bucket)) throw new Error("SUPABASE_STORAGE_BUCKET is invalid.");
  const apiBase = new URL("/storage/v1/", baseUrl).toString();
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const signedUrlCache = new Map();

  async function request(path, options = {}) {
    const response = await fetchImpl(new URL(path, apiBase), {
      ...options,
      headers: { ...headers, ...options.headers },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Supabase Storage request failed with HTTP ${response.status}.`);
    return response;
  }

  function markerFor(path, contentType) {
    return { [marker]: path, contentType };
  }

  function pathFromSignedUrl(value) {
    try {
      const parsed = new URL(value);
      if (parsed.origin !== baseUrl.origin) return null;
      const prefix = `/storage/v1/object/sign/${bucket}/`;
      if (!parsed.pathname.startsWith(prefix)) return null;
      return decodeURIComponent(parsed.pathname.slice(prefix.length));
    } catch {
      return null;
    }
  }

  async function persist(value, ownerId, options = {}, pathSegments = []) {
    if (typeof value === "string") {
      const signedPath = pathFromSignedUrl(value);
      if (signedPath) {
        if (!signedPath.startsWith(`${ownerId}/`) || signedPath.split("/").includes("..")) {
          throw new Error("A media object cannot be reassigned to another account.");
        }
        return markerFor(signedPath, "application/octet-stream");
      }
      if (!value.startsWith("data:")) return value;
      const match = dataUrlPattern.exec(value);
      if (!match) throw new Error("Uploaded media must use a supported base64 data URL.");
      const contentType = match[1].toLowerCase();
      const bytes = Buffer.from(match[2], "base64");
      if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024 || !validSignature(contentType, bytes)) {
        throw new Error("Uploaded media is empty, too large, or does not match its declared file type.");
      }
      if (options.keyPrefix && !/^[a-f0-9]{64}$/.test(options.keyPrefix)) {
        throw new Error("Storage object key prefix is invalid.");
      }
      const path = options.keyPrefix
        ? `${ownerId}/${options.keyPrefix}/${pathSegments.join("-") || "0"}.${fileExtensions[contentType]}`
        : `${ownerId}/${randomUUID()}.${fileExtensions[contentType]}`;
      await request(`object/${bucket}/${encodedObjectPath(path)}`, {
        method: "POST",
        headers: { "Content-Type": contentType, "x-upsert": options.keyPrefix ? "true" : "false" },
        body: bytes,
      });
      return markerFor(path, contentType);
    }
    if (Array.isArray(value)) return Promise.all(value.map((item, index) => persist(item, ownerId, options, [...pathSegments, String(index)])));
    if (!value || typeof value !== "object") return value;
    if (Object.hasOwn(value, marker)) {
      const path = value[marker];
      if (typeof path !== "string" || !path.startsWith(`${ownerId}/`) || path.split("/").includes("..")) {
        throw new Error("A media object cannot be reassigned to another account.");
      }
      return markerFor(path, typeof value.contentType === "string" ? value.contentType : "application/octet-stream");
    }
    const entries = await Promise.all(Object.entries(value).map(async ([key, child], index) => [
      key,
      await persist(child, ownerId, options, [...pathSegments, String(index)]),
    ]));
    return Object.fromEntries(entries);
  }

  async function resolve(value) {
    if (Array.isArray(value)) return Promise.all(value.map(resolve));
    if (!value || typeof value !== "object") return value;
    if (Object.hasOwn(value, marker)) {
      const path = value[marker];
      const cached = signedUrlCache.get(path);
      if (cached && cached.expiresAt > Date.now()) return cached.url;
      const response = await request(`object/sign/${bucket}/${encodedObjectPath(path)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 600 }),
      });
      const result = await response.json();
      if (typeof result.signedURL !== "string") throw new Error("Supabase Storage did not return a signed media URL.");
      let signedUrl = new URL(result.signedURL, apiBase);
      if (signedUrl.origin !== baseUrl.origin) throw new Error("Supabase Storage returned a URL for an unexpected origin.");
      if (!signedUrl.pathname.startsWith(new URL(apiBase).pathname)) {
        signedUrl = new URL(`${apiBase}${signedUrl.pathname.replace(/^\/+/, "")}${signedUrl.search}`);
      }
      const resolvedUrl = signedUrl.toString();
      signedUrlCache.set(path, { url: resolvedUrl, expiresAt: Date.now() + 9 * 60 * 1000 });
      return resolvedUrl;
    }
    const entries = await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await resolve(child)]));
    return Object.fromEntries(entries);
  }

  async function listOwnerObjects(prefix, offset = 0) {
    const pageSize = 100;
    const response = await request(`object/list/${bucket}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: pageSize, offset, sortBy: { column: "name", order: "asc" } }),
    });
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error("Supabase Storage returned an invalid object listing.");
    const paths = [];
    for (const entry of entries) {
      if (typeof entry.name !== "string" || entry.name.includes("..")) continue;
      const path = `${prefix}/${entry.name}`;
      if (entry.id === null) paths.push(...await listOwnerObjects(path));
      else paths.push(path);
    }
    if (entries.length === pageSize) paths.push(...await listOwnerObjects(prefix, offset + pageSize));
    return paths;
  }

  async function removeOwner(ownerId) {
    if (typeof ownerId !== "string" || !/^[a-f0-9-]{36}$/i.test(ownerId)) {
      throw new Error("A valid owner ID is required to remove media.");
    }
    const paths = await listOwnerObjects(ownerId);
    for (let index = 0; index < paths.length; index += 100) {
      await request(`object/${bucket}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: paths.slice(index, index + 100) }),
      });
    }
    return paths.length;
  }

  return { persist, resolve, removeOwner, bucket };
}
