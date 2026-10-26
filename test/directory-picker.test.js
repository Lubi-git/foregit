import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { chooseDirectory, directoryPickerCandidates } from "../src/directory-picker.js";

test("uses the available Linux folder selector and validates its selected directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "foregit-directory-picker-"));
  const calls = [];

  try {
    const selection = await chooseDirectory({
      platform: "linux",
      title: "Choose directory",
      initialDirectory: directory,
      runCaptured: async (command, args) => {
        calls.push({ command, args });
        if (command === "zenity") {
          return { code: null, stdout: "", stderr: "", error: new Error("missing") };
        }
        return { code: 0, stdout: `${directory}\n`, stderr: "", error: null };
      },
    });

    assert.deepEqual(selection, { kind: "selected", directory });
    assert.deepEqual(calls.map(({ command }) => command), ["zenity", "kdialog"]);
    assert.deepEqual(calls.at(-1).args, ["--getexistingdirectory", directory, "--title", "Choose directory"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("treats an empty cancelled selector result as cancellation", async () => {
  const selection = await chooseDirectory({
    platform: "linux",
    runCaptured: async () => ({ code: 1, stdout: "", stderr: "", error: null }),
  });

  assert.deepEqual(selection, { kind: "cancelled" });
});

test("rejects a selected file instead of accepting it as a directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "foregit-directory-picker-"));
  const file = join(directory, "not-a-directory");
  await writeFile(file, "foregit\n", "utf8");

  try {
    const selection = await chooseDirectory({
      platform: "linux",
      runCaptured: async () => ({ code: 0, stdout: file, stderr: "", error: null }),
    });

    assert.deepEqual(selection, { kind: "invalid", directory: file });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports an unavailable selector on unsupported platforms", async () => {
  const selection = await chooseDirectory({
    platform: "darwin",
    runCaptured: async () => {
      throw new Error("must not run");
    },
  });

  assert.deepEqual(selection, { kind: "unavailable" });
});

test("declares native Windows and Linux picker candidates without shell interpolation", () => {
  const windows = directoryPickerCandidates({ platform: "win32" });
  const linux = directoryPickerCandidates({ platform: "linux", initialDirectory: "/tmp/foregit" });

  assert.equal(windows[0].command, "powershell.exe");
  assert.ok(windows[0].args.includes("-Command"));
  assert.deepEqual(linux.map(({ command }) => command), ["zenity", "kdialog"]);
  assert.ok(linux[0].args.includes("--filename=/tmp/foregit/"));
});
