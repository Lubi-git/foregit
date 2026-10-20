import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { renderLicense, writeLicenseFile } from "../src/licenses.js";

test("renderLicense sustituye los datos de atribución de MIT", () => {
  const result = renderLicense("mit", { year: "2026", holder: "Lubi" });

  assert.match(result, /Copyright \(c\) 2026 Lubi/);
  assert.match(result, /Permission is hereby granted/);
});

test("renderLicense requires valid attribution data when needed", () => {
  assert.throws(() => renderLicense("mit", { year: "26", holder: "Lubi" }), /four digits/);
  assert.throws(() => renderLicense("isc", { year: "2026", holder: "" }), /copyright holder/);
});

test("writeLicenseFile crea un archivo nuevo sin sobrescribirlo", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "foregit-license-"));

  try {
    const target = await writeLicenseFile({
      licenseId: "mit",
      year: "2026",
      holder: "Lubi",
      directory,
      filename: "LICENSE",
    });

    assert.equal(target, path.join(directory, "LICENSE"));
    assert.match(await readFile(target, "utf8"), /Copyright \(c\) 2026 Lubi/);
    await assert.rejects(
      writeLicenseFile({
        licenseId: "mit",
        year: "2026",
        holder: "Lubi",
        directory,
        filename: "LICENSE",
      }),
      { code: "EEXIST" },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
