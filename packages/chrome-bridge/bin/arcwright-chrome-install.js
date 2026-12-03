#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installNativeMessagingHost } from "../dist/node/installer/native-host-install.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, "..");

const result = installNativeMessagingHost({ packageRoot });

console.log("Installed Arcwright Chrome Bridge native messaging host:");
console.log(`  Wrapper script: ${result.wrapperPath}`);
for (const manifestPath of result.manifestsWritten) {
  console.log(`  Manifest:       ${manifestPath}`);
}
console.log(`  Extension ID:   ${result.extensionId}`);
console.log("");
console.log("Next step in Chrome:");
console.log("  1. Open chrome://extensions");
console.log("  2. Enable Developer mode");
console.log(`  3. Click 'Load unpacked' and select: ${result.extensionDir}`);
