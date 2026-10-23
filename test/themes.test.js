import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_THEME, getTheme, getThemeOptions, normalizeTheme } from "../src/themes.js";

test("uses a neutral Dark theme by default and exposes Light and Dark", () => {
  assert.equal(DEFAULT_THEME, "dark");
  assert.deepEqual(getTheme(), getTheme("dark"));
  assert.notDeepEqual(getTheme("light"), getTheme("dark"));
  assert.deepEqual(
    getThemeOptions((key) => key).map(({ id }) => id),
    ["light", "dark"],
  );
});

test("migrates legacy palette names to Dark", () => {
  assert.equal(normalizeTheme("forest-green"), "dark");
  assert.equal(normalizeTheme("ocean-blue"), "dark");
  assert.equal(normalizeTheme("unknown"), "dark");
});
