import assert from "node:assert/strict";
import test from "node:test";
import { VIDEO_TEMPLATE_CATEGORIES, VIDEO_TEMPLATES } from "../src/videoTemplateCatalog.js";

const RENDERED_TRANSITIONS = new Set(["cut", "fade", "flash", "swipe", "zoom", "blur", "shake", "spin"]);

test("lists all 200 requested video templates across 14 categories", () => {
  assert.equal(VIDEO_TEMPLATE_CATEGORIES.length, 14);
  assert.equal(VIDEO_TEMPLATES.length, 200);
  assert.equal(new Set(VIDEO_TEMPLATES.map(({ id }) => id)).size, 200);
  assert.equal(new Set(VIDEO_TEMPLATES.map(({ category, name }) => `${category}:${name}`)).size, 200);
  assert.deepEqual([...new Set(VIDEO_TEMPLATES.map(({ category }) => category))], VIDEO_TEMPLATE_CATEGORIES.map(({ name }) => name));
});

test("every available photo template uses a rendered transition and supported photo count", () => {
  const available = VIDEO_TEMPLATES.filter(({ available: isAvailable }) => isAvailable);
  assert.equal(available.length, 119);
  for (const template of available) {
    assert.ok(RENDERED_TRANSITIONS.has(template.transition), `${template.name} transition must be implemented`);
    assert.ok(template.minimumPhotos >= 1 && template.maximumPhotos <= 10);
    assert.ok(template.minimumPhotos <= template.maximumPhotos);
    assert.ok(template.secondsPerPhoto > 0);
    assert.equal(template.requirements, null);
  }
});

test("unimplemented video, AI, and beat-analysis templates state their requirement and cannot be selected", () => {
  const unavailable = VIDEO_TEMPLATES.filter(({ available }) => !available);
  assert.ok(unavailable.length > 0);
  for (const template of unavailable) {
    assert.equal(template.available, false);
    assert.ok(template.requirements, `${template.name} explains the requirement`);
  }
});

test("available template photo counts match the ten-photo composer limit", () => {
  for (const template of VIDEO_TEMPLATES.filter(({ available }) => available)) {
    assert.ok(template.maximumPhotos <= 10);
  }
  const tenPhoto = VIDEO_TEMPLATES.find(({ name }) => name === "Ten Photo Montage");
  assert.equal(tenPhoto.available, true);
  assert.equal(tenPhoto.minimumPhotos, 10);
  assert.equal(tenPhoto.maximumPhotos, 10);
});
