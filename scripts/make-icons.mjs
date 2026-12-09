// Writes src-tauri/icons/icon-source.png, then `tauri icon` derives every platform size.
// Downloads your icon (or draws a placeholder from your theme colors), keeps the source in
// its real format, then lets 'tauri icon' derive every platform size. An upload named .png
// that is actually a JPEG would otherwise be handed to the PNG decoder and fail.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import sharp from "sharp";

const SIZE = 1024;
const ICON_URL = "https://base44.app/api/apps/6b17a7f19f8dc7af5bf25f78/files/mp/public/6b17a7f19f8dc7af5bf25f78/9192263fb3d3565342145b5a91133569_IMG_20261208_000918_381.png";
const ACCENT = "#d4af35";
const BACKGROUND = "#0b0f16";

function toRgb(value, fallback) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(value || "").trim());
  const hex = match ? match[1] : fallback;
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const rgb = pixel(x, y);
      raw[offset] = rgb[0];
      raw[offset + 1] = rgb[1];
      raw[offset + 2] = rgb[2];
      raw[offset + 3] = 255;
      offset += 4;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const background = toRgb(BACKGROUND, "0b0f16");
const accent = toRgb(ACCENT, "7c5cff");
const center = (SIZE - 1) / 2;
const radius = SIZE * 0.34;
const feather = SIZE * 0.02;

function placeholderPixel(x, y) {
  const distance = Math.hypot(x - center, y - center);
  const blend = Math.min(1, Math.max(0, (radius + feather - distance) / (feather * 2)));
  return [0, 1, 2].map((i) => Math.round(background[i] + (accent[i] - background[i]) * blend));
}

function detectFormat(buffer) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50) return "png";
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return "jpg";
  if (buffer.length > 4 && buffer[0] === 0x47 && buffer[1] === 0x49) return "gif";
  return null;
}

function generate(source) {
  try {
    execFileSync("npx", ["tauri", "icon", source], { stdio: "inherit", shell: true });
    return true;
  } catch (error) {
    console.warn("Icon generation failed for " + source + ".");
    return false;
  }
}

mkdirSync("src-tauri/icons", { recursive: true });

let bytes = null;
let format = null;

if (ICON_URL) {
  try {
    const response = await fetch(ICON_URL);
    if (response.ok) {
      const downloaded = Buffer.from(await response.arrayBuffer());
      format = detectFormat(downloaded);
      if (format) {
        bytes = downloaded;
        console.log("Using the icon from ICON_URL (" + format + ").");
      } else {
        console.warn("ICON_URL did not return a PNG, JPEG or GIF — using a placeholder.");
      }
    } else {
      console.warn("Icon download failed with status " + response.status + ".");
    }
  } catch (error) {
    console.warn("Icon download failed: " + error.message);
  }
}

if (bytes) {
  // A logo with a transparent background (the way Edge or Spotify ship theirs) keeps it: the
  // artwork sits on a transparent canvas, so the launcher's own background shows through the empty
  // parts instead of being painted with the app color. A fully opaque image keeps the background
  // fill, which is what makes a solid icon sit correctly inside a round mask.
  // Android launchers also mask the icon with a circle or a squircle, so the artwork is placed
  // inside the safe area of the square canvas either way.
  let transparent = false;
  try {
    const info = await sharp(bytes).metadata();
    if (info.hasAlpha) {
      const stats = await sharp(bytes).stats();
      if (stats.channels[3] && stats.channels[3].min < 250) transparent = true;
    }
  } catch (error) {
    console.warn("Could not inspect the icon's transparency: " + error.message);
  }

  try {
    const art = await sharp(bytes)
      .resize(Math.round(SIZE * 0.66), Math.round(SIZE * 0.66), {
        fit: "inside",
        withoutEnlargement: false,
      })
      .png()
      .toBuffer();
    bytes = await sharp({
      create: {
        width: SIZE,
        height: SIZE,
        channels: 4,
        background: transparent
          ? { r: 0, g: 0, b: 0, alpha: 0 }
          : { r: background[0], g: background[1], b: background[2], alpha: 1 },
      },
    })
      .composite([{ input: art, gravity: "center" }])
      .png()
      .toBuffer();
    format = "png";
  } catch (error) {
    console.warn("Could not fit the icon into the safe area: " + error.message);
  }


  const source = "src-tauri/icons/icon-source." + format;
  writeFileSync(source, bytes);
  if (generate(source)) process.exit(0);
  console.warn("Falling back to a placeholder icon.");
}

const placeholder = "src-tauri/icons/icon-source.png";
writeFileSync(placeholder, encodePng(SIZE, SIZE, placeholderPixel));
console.log("Generated a placeholder icon from your theme colors.");
generate(placeholder);
