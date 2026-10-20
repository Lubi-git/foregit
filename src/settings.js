import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DEFAULT_LANGUAGE } from "./i18n.js";
import { DEFAULT_THEME, isTheme } from "./themes.js";

export const DEFAULT_SETTINGS = Object.freeze({
  language: DEFAULT_LANGUAGE,
  theme: DEFAULT_THEME,
});

export function getSettingsPath({
  environment = process.env,
  platform = process.platform,
  homeDirectory = os.homedir(),
} = {}) {
  if (platform === "win32") {
    return path.join(environment.APPDATA || path.join(homeDirectory, "AppData", "Roaming"), "foregit", "settings.json");
  }

  if (platform === "darwin") {
    return path.join(homeDirectory, "Library", "Application Support", "foregit", "settings.json");
  }

  return path.join(environment.XDG_CONFIG_HOME || path.join(homeDirectory, ".config"), "foregit", "settings.json");
}

export function normalizeSettings(value) {
  const settings = value !== null && typeof value === "object" ? value : {};
  return {
    language: settings.language === "es" ? "es" : DEFAULT_SETTINGS.language,
    theme: isTheme(settings.theme) ? settings.theme : DEFAULT_SETTINGS.theme,
  };
}

export async function loadSettings(options = {}) {
  const target = options.path ?? getSettingsPath(options);

  try {
    return normalizeSettings(JSON.parse(await readFile(target, "utf8")));
  } catch (error) {
    if (error?.code === "ENOENT" || error instanceof SyntaxError) {
      return { ...DEFAULT_SETTINGS };
    }
    throw error;
  }
}

export async function saveSettings(settings, options = {}) {
  const target = options.path ?? getSettingsPath(options);
  const normalized = normalizeSettings(settings);
  const directory = path.dirname(target);
  const temporary = `${target}.${process.pid}.tmp`;
  await mkdir(directory, { recursive: true });
  await writeFile(temporary, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  await rename(temporary, target);
  return normalized;
}
