import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";

export const FOREGIT_WINDOW_TITLE = "Foregit — Git remote workspace";

const FOREGIT_ICON_URL = new URL("../branding/foregit-bosque.png", import.meta.url);
const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_ICON_DIMENSION = 256;

export async function loadForegitIcon() {
  return decodeRgba8Png(await readFile(FOREGIT_ICON_URL));
}

export async function initializeForegitBranding(client, { loadIcon = loadForegitIcon } = {}) {
  const icon = await client.uploadImage(await loadIcon());

  if (client.hasCapability("window_metadata")) {
    await client.setWindowMetadata({ title: FOREGIT_WINDOW_TITLE, icon });
  }

  return icon;
}

export function decodeRgba8Png(source) {
  const bytes = Buffer.from(source);
  if (bytes.length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    throw pngError("the PNG signature is invalid");
  }

  let offset = PNG_SIGNATURE.length;
  let header = null;
  let ended = false;
  const imageData = [];

  while (offset < bytes.length) {
    if (bytes.length - offset < 12) {
      throw pngError("a PNG chunk is truncated");
    }

    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const nextOffset = dataEnd + 4;
    if (dataEnd < dataStart || nextOffset > bytes.length) {
      throw pngError(`the ${type} chunk is truncated`);
    }

    const data = bytes.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      if (header !== null || length !== 13) {
        throw pngError("the PNG must contain one valid IHDR chunk");
      }
      header = parseHeader(data);
    } else if (type === "IDAT") {
      if (header === null || ended) {
        throw pngError("IDAT must follow IHDR and precede IEND");
      }
      imageData.push(data);
    } else if (type === "IEND") {
      if (length !== 0 || header === null || imageData.length === 0) {
        throw pngError("the PNG has an invalid IEND chunk");
      }
      ended = true;
      offset = nextOffset;
      break;
    }

    offset = nextOffset;
  }

  if (header === null || !ended || offset !== bytes.length) {
    throw pngError("the PNG must end after a valid IEND chunk");
  }

  const rowBytes = checkedProduct("the PNG row size", header.width, 4);
  const encodedBytes = checkedProduct(
    "the PNG pixel data size",
    header.height,
    rowBytes + 1,
  );
  const decoded = inflateSync(Buffer.concat(imageData));
  if (decoded.length !== encodedBytes) {
    throw pngError("the decompressed RGBA8 data has an unexpected length");
  }

  const pixels = new Uint8Array(
    checkedProduct("the PNG pixel count", header.width, header.height, 4),
  );
  let sourceOffset = 0;
  for (let rowIndex = 0; rowIndex < header.height; rowIndex += 1) {
    const filter = decoded[sourceOffset];
    sourceOffset += 1;
    if (filter > 4) {
      throw pngError(`the PNG uses unsupported filter ${filter}`);
    }

    const rowOffset = rowIndex * rowBytes;
    for (let byteIndex = 0; byteIndex < rowBytes; byteIndex += 1) {
      const value = decoded[sourceOffset];
      sourceOffset += 1;
      const left = byteIndex >= 4 ? pixels[rowOffset + byteIndex - 4] : 0;
      const above = rowIndex > 0 ? pixels[rowOffset - rowBytes + byteIndex] : 0;
      const upperLeft = rowIndex > 0 && byteIndex >= 4
        ? pixels[rowOffset - rowBytes + byteIndex - 4]
        : 0;
      pixels[rowOffset + byteIndex] = reconstructByte(filter, value, left, above, upperLeft);
    }
  }

  return {
    kind: "rgba8",
    width: header.width,
    height: header.height,
    pixels,
  };
}

function parseHeader(data) {
  const width = data.readUInt32BE(0);
  const height = data.readUInt32BE(4);
  const bitDepth = data[8];
  const colorType = data[9];
  const compression = data[10];
  const filter = data[11];
  const interlace = data[12];

  if (width === 0 || height === 0 || width > MAX_ICON_DIMENSION || height > MAX_ICON_DIMENSION) {
    throw pngError(`the icon dimensions must be between 1 and ${MAX_ICON_DIMENSION} pixels`);
  }
  if (bitDepth !== 8 || colorType !== 6 || compression !== 0 || filter !== 0 || interlace !== 0) {
    throw pngError("the icon must be a non-interlaced 8-bit RGBA PNG");
  }

  return { width, height };
}

function reconstructByte(filter, value, left, above, upperLeft) {
  switch (filter) {
    case 0:
      return value;
    case 1:
      return (value + left) & 0xff;
    case 2:
      return (value + above) & 0xff;
    case 3:
      return (value + Math.floor((left + above) / 2)) & 0xff;
    case 4:
      return (value + paeth(left, above, upperLeft)) & 0xff;
    default:
      throw pngError(`the PNG uses unsupported filter ${filter}`);
  }
}

function paeth(left, above, upperLeft) {
  const estimate = left + above - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const aboveDistance = Math.abs(estimate - above);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) {
    return left;
  }
  return aboveDistance <= upperLeftDistance ? above : upperLeft;
}

function checkedProduct(label, ...factors) {
  const result = factors.reduce((product, factor) => product * factor, 1);
  if (!Number.isSafeInteger(result)) {
    throw pngError(`${label} is too large`);
  }
  return result;
}

function pngError(message) {
  return new Error(`Foregit branding icon: ${message}`);
}
