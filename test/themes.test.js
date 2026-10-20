import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_THEME, getTheme } from "../src/themes.js";

test("uses Forest Green as the default theme", () => {
  assert.equal(DEFAULT_THEME, "forest-green");
  assert.deepEqual(getTheme(), getTheme("forest-green"));
});
