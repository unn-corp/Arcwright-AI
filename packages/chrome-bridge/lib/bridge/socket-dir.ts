import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveRuntimeBaseDir(
  env: NodeJS.ProcessEnv = process.env,
  getUid: (() => number) | undefined = process.getuid,
  existsSync: (p: string) => boolean = fs.existsSync,
): string {
  if (env["XDG_RUNTIME_DIR"]) {
    return env["XDG_RUNTIME_DIR"];
  }
  // MCP hosts often scrub XDG_RUNTIME_DIR from child process environments.
  // Probe the standard Linux per-user runtime directory so Chrome and MCP meet at the same socket dir.
  if (typeof getUid === "function") {
    const linuxRuntimeDir = `/run/user/${getUid()}`;
    if (existsSync(linuxRuntimeDir)) {
      return linuxRuntimeDir;
    }
  }
  return os.tmpdir();
}

export function getSocketDir(overrideDir?: string): string {
  const dir =
    overrideDir ??
    process.env["ARCWRIGHT_CHROME_BRIDGE_DIR"] ??
    path.join(resolveRuntimeBaseDir(), "arcwright-chrome-bridge");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Best-effort on filesystems that do not support POSIX chmod.
  }
  return dir;
}

export function listBridgeSockets(socketDir: string): string[] {
  if (!fs.existsSync(socketDir)) return [];
  return fs
    .readdirSync(socketDir)
    .filter((name) => name.endsWith(".sock"))
    .sort()
    .map((name) => path.join(socketDir, name));
}

export function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore missing or already-removed files.
  }
}
