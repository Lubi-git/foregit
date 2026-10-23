import assert from "node:assert/strict";
import test from "node:test";

import {
  FOREGIT_WINDOW_TITLE,
  decodeRgba8Png,
  initializeForegitBranding,
  loadForegitIcon,
} from "../src/branding.js";

test("decodes the bundled Foregit icon as a static CLP RGBA8 image", async () => {
  const icon = await loadForegitIcon();

  assert.equal(icon.kind, "rgba8");
  assert.equal(icon.width, 256);
  assert.equal(icon.height, 256);
  assert.equal(icon.pixels.length, 256 * 256 * 4);
  assert.ok(icon.pixels.some((value) => value !== 0));
});

test("rejects a file that is not Foregit's expected PNG format", () => {
  assert.throws(
    () => decodeRgba8Png(Uint8Array.from([0, 1, 2, 3])),
    /PNG signature is invalid/,
  );
});

test("claims the native title and icon only when window metadata is granted", async () => {
  const uploaded = [];
  const metadata = [];
  const source = {
    kind: "rgba8",
    width: 1,
    height: 1,
    pixels: Uint8Array.from([57, 166, 107, 255]),
  };
  const client = {
    uploadImage: async (image) => {
      uploaded.push(image);
      return "foregit-icon";
    },
    hasCapability: (capability) => capability === "window_metadata",
    setWindowMetadata: async (patch) => {
      metadata.push(patch);
      return { iconSupported: true };
    },
  };

  const icon = await initializeForegitBranding(client, { loadIcon: async () => source });

  assert.equal(icon, "foregit-icon");
  assert.deepEqual(uploaded, [source]);
  assert.deepEqual(metadata, [{ title: FOREGIT_WINDOW_TITLE, icon: "foregit-icon" }]);
});

test("keeps the scene icon on a CLP v2.0 metadata fallback", async () => {
  let metadataCalls = 0;
  const client = {
    uploadImage: async () => "foregit-icon",
    hasCapability: () => false,
    setWindowMetadata: async () => {
      metadataCalls += 1;
    },
  };

  const icon = await initializeForegitBranding(client, {
    loadIcon: async () => ({
      kind: "rgba8",
      width: 1,
      height: 1,
      pixels: Uint8Array.from([0, 0, 0, 255]),
    }),
  });

  assert.equal(icon, "foregit-icon");
  assert.equal(metadataCalls, 0);
});
