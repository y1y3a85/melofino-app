// Embeds your splash image into the launch screen script. Without an image the app still
// launches on the background color with its name.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const SCRIPT = "src-tauri/scripts/splash-init.js";
const SPLASH_URL = "";
const TOKEN = "__WEB2APP_SPLASH_IMAGE__";

if (!existsSync(SCRIPT)) {
  console.log("Launch screen script missing — skipping.");
  process.exit(0);
}

if (!SPLASH_URL) {
  console.log("No splash image set — launching on the background color only.");
  process.exit(0);
}

function mime(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return null;
}

try {
  const response = await fetch(SPLASH_URL);
  if (!response.ok) throw new Error("status " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = mime(bytes);
  if (!type) throw new Error("unsupported image format");
  const dataUri = "data:" + type + ";base64," + bytes.toString("base64");
  writeFileSync(SCRIPT, readFileSync(SCRIPT, "utf8").replace(TOKEN, dataUri));
  console.log("Splash image embedded (" + Math.round(bytes.length / 1024) + " KB).");
} catch (error) {
  console.warn(
    "Splash image could not be used (" + error.message + ") — launching on the background color."
  );
}
