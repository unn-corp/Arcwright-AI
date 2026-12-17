import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installNativeMessagingHost } from "../lib/installer/native-host-install.js";
import { EXTENSION_ID, NATIVE_HOST_NAME } from "../lib/protocol/constants.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("installNativeMessagingHost", () => {
  it("writes an executable wrapper and valid Chrome NativeMessagingHosts manifest", () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "arcwright-cb-home-"));
    tempDirs.push(fakeHome);

    const packageRoot = path.resolve(process.cwd());
    const result = installNativeMessagingHost({
      packageRoot,
      homeDir: fakeHome,
      nodeBinary: "/usr/bin/node",
      platform: "linux",
    });

    expect(result.extensionId).toBe(EXTENSION_ID);
    expect(fs.existsSync(result.wrapperPath)).toBe(true);

    const wrapperText = fs.readFileSync(result.wrapperPath, "utf8");
    expect(wrapperText).toContain('exec "/usr/bin/node"');
    expect(wrapperText).toContain("arcwright-chrome-host.js");

    const mode = fs.statSync(result.wrapperPath).mode & 0o111;
    expect(mode).toBeGreaterThan(0);

    expect(result.manifestsWritten).toHaveLength(1);
    const manifestPath = result.manifestsWritten[0]!;
    expect(manifestPath.endsWith(`${NATIVE_HOST_NAME}.json`)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      name: string;
      path: string;
      type: string;
      allowed_origins: string[];
    };
    expect(manifest).toEqual({
      name: NATIVE_HOST_NAME,
      description: "Arcwright Chrome Shared Browser native messaging host",
      path: result.wrapperPath,
      type: "stdio",
      allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
    });
  });
});
