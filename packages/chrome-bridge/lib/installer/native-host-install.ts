import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXTENSION_ID, NATIVE_HOST_NAME } from "../protocol/constants.js";

export interface InstallNativeHostOptions {
  readonly packageRoot: string;
  readonly homeDir?: string;
  readonly nodeBinary?: string;
  readonly platform?: NodeJS.Platform;
}

export interface InstallNativeHostResult {
  readonly wrapperPath: string;
  readonly extensionDir: string;
  readonly extensionId: string;
  readonly manifestsWritten: string[];
}

function getNativeMessagingHostDirs(homeDir: string, platform: NodeJS.Platform): string[] {
  if (platform === "darwin") {
    const dirs = [
      path.join(homeDir, "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts"),
    ];
    const chromiumBase = path.join(homeDir, "Library", "Application Support", "Chromium");
    if (fs.existsSync(chromiumBase)) {
      dirs.push(path.join(chromiumBase, "NativeMessagingHosts"));
    }
    return dirs;
  }

  const dirs = [path.join(homeDir, ".config", "google-chrome", "NativeMessagingHosts")];
  const chromiumBase = path.join(homeDir, ".config", "chromium");
  if (fs.existsSync(chromiumBase)) {
    dirs.push(path.join(chromiumBase, "NativeMessagingHosts"));
  }
  const braveBase = path.join(homeDir, ".config", "BraveSoftware", "Brave-Browser");
  if (fs.existsSync(braveBase)) {
    dirs.push(path.join(braveBase, "NativeMessagingHosts"));
  }
  return dirs;
}

export function installNativeMessagingHost(
  options: InstallNativeHostOptions,
): InstallNativeHostResult {
  const homeDir = options.homeDir ?? os.homedir();
  const nodeBinary = options.nodeBinary ?? process.execPath;
  const platform = options.platform ?? process.platform;

  if (platform === "win32") {
    throw new Error("Windows native messaging registry installation is not yet automated.");
  }

  const hostEntry = path.resolve(options.packageRoot, "bin", "arcwright-chrome-host.js");
  const extensionDir = path.resolve(options.packageRoot, "dist", "extension");

  const wrapperDir = path.join(homeDir, ".local", "share", "arcwright-chrome-bridge");
  fs.mkdirSync(wrapperDir, { recursive: true, mode: 0o700 });

  const wrapperPath = path.join(wrapperDir, "native-host.sh");
  const wrapperScript = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `exec ${JSON.stringify(nodeBinary)} ${JSON.stringify(hostEntry)} "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(wrapperPath, wrapperScript, { mode: 0o755 });
  fs.chmodSync(wrapperPath, 0o755);

  const manifest = {
    name: NATIVE_HOST_NAME,
    description: "Arcwright Chrome Shared Browser native messaging host",
    path: wrapperPath,
    type: "stdio",
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  };

  const targetDirs = getNativeMessagingHostDirs(homeDir, platform);
  const manifestsWritten: string[] = [];

  for (const dir of targetDirs) {
    fs.mkdirSync(dir, { recursive: true });
    const manifestPath = path.join(dir, `${NATIVE_HOST_NAME}.json`);
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
    manifestsWritten.push(manifestPath);
  }

  return {
    wrapperPath,
    extensionDir,
    extensionId: EXTENSION_ID,
    manifestsWritten,
  };
}
