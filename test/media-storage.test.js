import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupabaseMediaStorage } from "../backend/mediaStorage.js";

const projectUrl = "https://abcdefghijklmnopqrst.supabase.co";
const bucket = "converse-media";
const ownerId = "12345678-1234-4123-8123-123456789abc";

function response(body = {}) {
  return { ok: true, json: async () => body };
}

test("Supabase Storage persists owner-scoped media, signs reads, and deletes nested owner objects", async () => {
  const requests = [];
  const storage = createSupabaseMediaStorage({
    url: projectUrl,
    serviceKey: "test-service-key",
    bucket,
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (url.pathname.includes("/object/sign/")) {
        return response({ signedURL: `/object/sign/${bucket}/${ownerId}/image.png?token=test` });
      }
      if (url.pathname.endsWith(`/object/list/${bucket}`)) {
        const { prefix } = JSON.parse(options.body);
        return response(prefix === ownerId
          ? [{ name: "image.png", id: "file-image" }, { name: "nested", id: null }]
          : [{ name: "voice.ogg", id: "file-audio" }]);
      }
      return response();
    },
  });
  const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const stored = await storage.persist(`data:image/png;base64,${pngHeader.toString("base64")}`, ownerId);
  assert.equal(stored.__converse_storage_object, `${ownerId}/${requests[0].url.pathname.split("/").at(-1)}`);
  assert.match(requests[0].url.pathname, new RegExp(`/object/${bucket}/${ownerId}/`));

  const resolved = await storage.resolve(stored);
  assert.equal(resolved, `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/sign/${bucket}/${ownerId}/image.png?token=test`);
  await assert.rejects(storage.persist(resolved, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), /cannot be reassigned/);

  assert.equal(await storage.removeOwner(ownerId), 2);
  const listingCalls = requests.filter(({ url }) => url.pathname.endsWith(`/object/list/${bucket}`));
  assert.equal(listingCalls.length, 2);
  const deleteCall = requests.find(({ options }) => options.method === "DELETE");
  assert.deepEqual(JSON.parse(deleteCall.options.body), {
    prefixes: [`${ownerId}/image.png`, `${ownerId}/nested/voice.ogg`],
  });
});

test("Supabase Storage rejects incomplete configuration and invalid media signatures", async () => {
  assert.throws(() => createSupabaseMediaStorage({ url: projectUrl }), /must all be configured together/);
  const storage = createSupabaseMediaStorage({
    url: projectUrl,
    serviceKey: "test-service-key",
    bucket,
    fetchImpl: async () => response(),
  });
  await assert.rejects(storage.persist("data:image/png;base64,YQ==", ownerId), /does not match its declared file type/);
});