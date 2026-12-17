import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { NativeMessageDecoder, encodeNativeMessage } from "../lib/bridge/framing.js";
import { NativeHostBridge } from "../lib/bridge/native-host.js";
import { createChromeBridgeServer } from "../lib/mcp/server.js";
import {
  isBridgeRequest,
  makeCompositeTabId,
  type BridgeRequest,
  type BridgeResponse,
  type SharedTabSummary,
} from "../lib/protocol/index.js";

// Tiny valid 1x1 PNG (base64) for screenshot testing.
const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

interface FakeProfileHandle {
  readonly bridge: NativeHostBridge;
  readonly close: () => Promise<void>;
}

async function startFakeChromeProfile(options: {
  socketDir: string;
  profileId: string;
  label: string;
  tabs: SharedTabSummary[];
}): Promise<FakeProfileHandle> {
  const fromChrome = new PassThrough();
  const toChrome = new PassThrough();
  const decoder = new NativeMessageDecoder();

  const bridge = new NativeHostBridge({
    input: fromChrome,
    output: toChrome,
    socketDir: options.socketDir,
    socketFileName: `${options.profileId}.sock`,
  });

  toChrome.on("data", (chunk: Buffer) => {
    const msgs = decoder.push(chunk);
    for (const raw of msgs) {
      if (!isBridgeRequest(raw)) continue;
      const req: BridgeRequest = raw;
      let res: BridgeResponse;

      if (req.method === "status") {
        res = {
          id: req.id,
          ok: true,
          result: {
            profile: {
              profileId: options.profileId,
              label: options.label,
              connected: true,
              sharedTabCount: options.tabs.length,
            },
            tabs: options.tabs,
            selectedTab: options.tabs[0] ?? null,
          },
        };
      } else if (req.method === "open") {
        const created: SharedTabSummary = {
          tabId: makeCompositeTabId(options.profileId, 501),
          chromeTabId: 501,
          profileId: options.profileId,
          profileLabel: options.label,
          owner: "agent",
          openedByAgent: true,
          url: String(req.params?.["url"] ?? "about:blank"),
          title: "New Shared Tab",
          loading: false,
          active: true,
          dialog: null,
          debuggerAttached: false,
          snapshotId: 0,
        };
        options.tabs.push(created);
        res = { id: req.id, ok: true, result: created };
      } else if (req.method === "snapshot") {
        const tab = options.tabs[0]!;
        res = {
          id: req.id,
          ok: true,
          result: {
            tab,
            snapshotId: 1,
            accessibilityTree: '- RootWebArea "Orders"\n  - button "Buy Again" [ref=e1]',
            refCount: 1,
            truncated: false,
            omittedLines: 0,
            diagnostics: { consoleErrors: [], networkFailures: [] },
            ...(req.params?.["includeImage"] || req.params?.["save"]
              ? { screenshotBase64: TINY_PNG_B64, screenshotSize: { width: 1, height: 1 } }
              : {}),
          },
        };
      } else if (req.method === "act") {
        const tab = options.tabs.find((t) => t.tabId === req.params?.["tabId"]) ?? options.tabs[0];
        if (tab?.owner === "human") {
          res = {
            id: req.id,
            ok: false,
            error: {
              code: "TAB_HUMAN_CONTROLLED",
              message: `Tab ${tab.chromeTabId} is currently controlled by the user.`,
            },
          };
        } else {
          res = { id: req.id, ok: true, result: { ok: true, action: req.params?.["action"] } };
        }
      } else {
        res = { id: req.id, ok: true, result: { echoed: req.method } };
      }

      fromChrome.write(encodeNativeMessage(res));
    }
  });

  await bridge.start();
  fromChrome.write(
    encodeNativeMessage({
      type: "hello",
      protocolVersion: 1,
      profileId: options.profileId,
      profileLabel: options.label,
    }),
  );

  return {
    bridge,
    close: async () => {
      fromChrome.end();
      await bridge.close();
    },
  };
}

const cleanupPaths: string[] = [];

afterEach(() => {
  while (cleanupPaths.length > 0) {
    const p = cleanupPaths.pop()!;
    fs.rmSync(p, { recursive: true, force: true });
  }
});

describe("NativeHostBridge + BridgeClient + MCP Server integration", () => {
  it("routes multi-profile chrome_* tools, saves snapshots, and blocks writes on human tabs", async () => {
    const socketDir = fs.mkdtempSync(path.join(os.tmpdir(), "arcwright-cb-test-"));
    cleanupPaths.push(socketDir);

    // Create a stale socket file to confirm client ignores/prunes dead sockets cleanly.
    const staleSocket = path.join(socketDir, "stale.sock");
    fs.writeFileSync(staleSocket, "");

    const personalTab: SharedTabSummary = {
      tabId: "p-personal:12",
      chromeTabId: 12,
      profileId: "p-personal",
      profileLabel: "Personal",
      owner: "human",
      openedByAgent: false,
      url: "https://www.amazon.com/gp/css/order-history",
      title: "Your Orders",
      loading: false,
      active: true,
      dialog: null,
      debuggerAttached: true,
      snapshotId: 1,
    };

    const profileA = await startFakeChromeProfile({
      socketDir,
      profileId: "p-personal",
      label: "Personal",
      tabs: [personalTab],
    });
    const profileB = await startFakeChromeProfile({
      socketDir,
      profileId: "p-work",
      label: "Work",
      tabs: [],
    });

    const server = createChromeBridgeServer({ socketDir });
    const client = new Client({ name: "test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const toolNames = listed.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        "chrome_act",
        "chrome_close",
        "chrome_dialog",
        "chrome_evaluate",
        "chrome_navigate",
        "chrome_open",
        "chrome_resize",
        "chrome_set_appearance",
        "chrome_snapshot",
        "chrome_status",
        "chrome_wait_for",
      ]);

      const statusTool = listed.tools.find((t) => t.name === "chrome_status");
      expect(statusTool?.annotations?.readOnlyHint).toBe(true);

      const statusRes = await client.callTool({ name: "chrome_status", arguments: {} });
      const statusText = (statusRes.content as Array<{ type: string; text: string }>)[0]!.text;
      const statusJson = JSON.parse(statusText) as {
        connected: boolean;
        profiles: Array<{ profileId: string; label: string }>;
        tabs: SharedTabSummary[];
      };
      expect(statusJson.connected).toBe(true);
      expect(statusJson.profiles.map((p) => p.label).sort()).toEqual(["Personal", "Work"]);
      expect(statusJson.tabs).toHaveLength(1);
      expect(statusJson.tabs[0]?.tabId).toBe("p-personal:12");

      // Open a new tab specifically in the "Work" profile by label.
      const openRes = await client.callTool({
        name: "chrome_open",
        arguments: { profileId: "Work", url: "https://example.com" },
      });
      const opened = JSON.parse(
        (openRes.content as Array<{ type: string; text: string }>)[0]!.text,
      ) as SharedTabSummary;
      expect(opened.tabId).toBe("p-work:501");
      expect(opened.profileLabel).toBe("Work");

      // Snapshot works even on a human-controlled tab, returns image block and saves PNG to disk.
      const snapRes = await client.callTool({
        name: "chrome_snapshot",
        arguments: { tabId: "p-personal:12", includeImage: true, save: true },
      });
      const blocks = snapRes.content as Array<{
        type: string;
        text?: string;
        data?: string;
        mimeType?: string;
      }>;
      expect(blocks).toHaveLength(2);
      expect(blocks[1]?.type).toBe("image");
      expect(blocks[1]?.mimeType).toBe("image/png");
      expect(blocks[1]?.data).toBe(TINY_PNG_B64);

      const snapMeta = JSON.parse(blocks[0]!.text!) as { screenshotPath?: string; refCount: number };
      expect(snapMeta.refCount).toBe(1);
      expect(snapMeta.screenshotPath).toBeTruthy();
      expect(fs.existsSync(snapMeta.screenshotPath!)).toBe(true);
      cleanupPaths.push(snapMeta.screenshotPath!);

      // Mutating action on human-controlled tab returns MCP error without crashing.
      const actErr = await client.callTool({
        name: "chrome_act",
        arguments: { tabId: "p-personal:12", action: "click", locator: "aria-ref=e1" },
      });
      expect(actErr.isError).toBe(true);
      const errText = (actErr.content as Array<{ type: string; text: string }>)[0]!.text;
      expect(errText).toContain("TAB_HUMAN_CONTROLLED");
    } finally {
      await client.close();
      await server.close();
      await profileA.close();
      await profileB.close();
    }
  });
});
