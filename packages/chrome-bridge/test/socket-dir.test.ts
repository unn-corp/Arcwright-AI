import os from "node:os";
import { describe, expect, it } from "vitest";
import { resolveRuntimeBaseDir } from "../lib/bridge/socket-dir.js";

describe("resolveRuntimeBaseDir", () => {
  it("falls back to /run/user/<uid> when XDG_RUNTIME_DIR is scrubbed from MCP child env", () => {
    const resolved = resolveRuntimeBaseDir({}, () => 1000, (p) => p === "/run/user/1000");
    expect(resolved).toBe("/run/user/1000");
  });

  it("prefers explicit XDG_RUNTIME_DIR when present and falls back to tmpdir otherwise", () => {
    expect(
      resolveRuntimeBaseDir({ XDG_RUNTIME_DIR: "/custom/run" }, () => 1000, () => true),
    ).toBe("/custom/run");

    expect(resolveRuntimeBaseDir({}, () => 1000, () => false)).toBe(os.tmpdir());
  });
});
