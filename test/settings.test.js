import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_SETTINGS,
  getSettingsPath,
  loadSettings,
  normalizeSettings,
  saveSettings,
} from "../src/settings.js";

test("settings use the platform configuration directory", () => {
  assert.equal(
    getSettingsPath({
      platform: "linux",
      homeDirectory: "/home/foregit",
      environment: { XDG_CONFIG_HOME: "/tmp/config" },
    }),
    path.join("/tmp/config", "foregit", "settings.json"),
  );
  assert.equal(
    getSettingsPath({
      platform: "win32",
      homeDirectory: "C:\\Users\\Foregit",
      environment: { APPDATA: "C:\\Users\\Foregit\\AppData\\Roaming" },
    }),
    path.join("C:\\Users\\Foregit\\AppData\\Roaming", "foregit", "settings.json"),
  );
});

test("settings normalize unknown values and survive a save and load", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "foregit-settings-"));
  const target = path.join(directory, "settings.json");

  try {
    assert.deepEqual(normalizeSettings({ language: "fr", theme: "purple" }), DEFAULT_SETTINGS);
    await saveSettings({ language: "es", theme: "ocean-blue" }, { path: target });
    assert.deepEqual(await loadSettings({ path: target }), { language: "es", theme: "dark" });

    await saveSettings({ language: "es", theme: "light" }, { path: target });
    assert.deepEqual(await loadSettings({ path: target }), { language: "es", theme: "light" });

    await writeFile(target, "not json", "utf8");
    assert.deepEqual(await loadSettings({ path: target }), DEFAULT_SETTINGS);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
