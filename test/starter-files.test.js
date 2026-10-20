import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createStarterFiles, getGitignoreOptions } from "../src/starter-files.js";

const translate = (key) => key;

test("creates requested starter files without overwriting existing project files", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "foregit-starters-"));
  await writeFile(path.join(directory, "README.md"), "Existing readme\n", "utf8");

  try {
    const result = await createStarterFiles(
      {
        directory,
        projectName: "demo",
        readme: true,
        gitignoreTemplate: "node",
        licenseId: "mit",
        licenseYear: "2026",
        licenseHolder: "Foregit",
      },
      translate,
    );

    assert.deepEqual(result.created.map((file) => path.basename(file)).sort(), [".gitignore", "LICENSE"]);
    assert.deepEqual(result.skipped.map((file) => path.basename(file)), ["README.md"]);
    assert.equal(await readFile(path.join(directory, "README.md"), "utf8"), "Existing readme\n");
    assert.match(await readFile(path.join(directory, ".gitignore"), "utf8"), /node_modules/);
    assert.match(await readFile(path.join(directory, "LICENSE"), "utf8"), /Copyright \(c\) 2026 Foregit/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("exposes portable built-in gitignore templates", () => {
  assert.deepEqual(
    getGitignoreOptions().map((option) => option.id),
    ["none", "general", "node", "python", "unity"],
  );
});
