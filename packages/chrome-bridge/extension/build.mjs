import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const outDir = path.join(pkgRoot, "dist", "extension");

// Import public key from compiled node constants so there is a single source of truth.
const constantsPath = path.join(pkgRoot, "dist", "node", "protocol", "constants.js");
const { EXTENSION_PUBLIC_KEY_B64 } = await import(constantsPath);

fs.mkdirSync(path.join(outDir, "icons"), { recursive: true });

await esbuild.build({
  entryPoints: {
    background: path.join(__dirname, "ts", "background.ts"),
    "content-overlay": path.join(__dirname, "ts", "content-overlay.ts"),
    popup: path.join(__dirname, "ts", "popup.ts"),
  },
  outdir: outDir,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["chrome125"],
  sourcemap: true,
});

const manifest = {
  manifest_version: 3,
  name: "Arcwright Shared Browser",
  version: "0.1.0",
  description:
    "Share selected Chrome tabs with Arcwright and T3 Code agents with live human control handoff.",
  key: EXTENSION_PUBLIC_KEY_B64,
  permissions: [
    "tabs",
    "tabGroups",
    "debugger",
    "scripting",
    "storage",
    "alarms",
    "nativeMessaging",
  ],
  host_permissions: ["<all_urls>"],
  background: {
    service_worker: "background.js",
    type: "module",
  },
  action: {
    default_title: "Arcwright Shared Browser",
    default_popup: "popup.html",
    default_icon: {
      "16": "icons/icon16.png",
      "32": "icons/icon32.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png",
    },
  },
  icons: {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png",
  },
};

fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
fs.copyFileSync(path.join(__dirname, "popup.html"), path.join(outDir, "popup.html"));
fs.copyFileSync(path.join(__dirname, "popup.css"), path.join(outDir, "popup.css"));

// Generate clean rounded-square PNG icons with a cyan bridge glyph using Node's built-in zlib.
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makeIconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = size * 0.45;
  const innerR = size * 0.24;

  for (let y = 0; y < size; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x += 1) {
      const px = rowOff + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (dist <= outerR) {
        r = 15;
        g = 23;
        b = 42;
        a = 255;

        const ring = Math.abs(dist - size * 0.31) <= Math.max(1.2, size * 0.065);
        const centerDot = dist <= innerR * 0.45;
        if (ring || centerDot) {
          r = 34;
          g = 211;
          b = 238;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, "icons", `icon${size}.png`), makeIconPng(size));
}

console.log(`Built Arcwright Chrome Bridge extension into ${outDir}`);
