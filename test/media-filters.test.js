import assert from "node:assert/strict";
import test from "node:test";
import { FILTER_CATEGORIES, MEDIA_FILTERS } from "../src/mediaFilterCatalog.js";

test("the catalog contains all 220 named filters across 13 categories", () => {
  assert.equal(FILTER_CATEGORIES.length, 13);
  assert.equal(MEDIA_FILTERS.length, 220);
  assert.deepEqual([...new Set(MEDIA_FILTERS.map((filter) => filter.category))], FILTER_CATEGORIES);
  assert.equal(new Set(MEDIA_FILTERS.map((filter) => filter.id)).size, 220);
});

test("each listed filter is either backed by a CSS effect or explains its missing technology", () => {
  const supportedFunctions = /^(?:(?:brightness|contrast|grayscale|hue-rotate|invert|saturate|sepia)\(-?\d+(?:\.\d+)?(?:deg)?\)(?:\s+|$))+$/;
  for (const filter of MEDIA_FILTERS) {
    if (filter.css === null) {
      assert.ok(filter.requirement, `${filter.name} must explain why it is unavailable`);
    } else if (filter.css !== "none") {
      assert.match(filter.css, supportedFunctions, `${filter.name} must use valid, supported CSS image filters`);
      assert.equal(filter.requirement, null);
    }
  }
});

test("advanced face and AI effects are never advertised as available without their required technology", () => {
  for (const filter of MEDIA_FILTERS.filter(({ categoryIndex }) => [2, 3, 10, 11, 12].includes(categoryIndex))) {
    assert.equal(filter.css, null, `${filter.name} must not be presented as a working effect`);
    assert.ok(filter.requirement);
  }
});
