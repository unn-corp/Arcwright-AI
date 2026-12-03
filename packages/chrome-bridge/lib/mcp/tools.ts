import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { BridgeClient, BridgeError } from "../bridge/client.js";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, VIEWPORT_PRESETS, type ViewportPresetName } from "../protocol/constants.js";
import type { SnapshotResult } from "../protocol/index.js";

const PRESET_NAMES = Object.keys(VIEWPORT_PRESETS) as [ViewportPresetName, ...ViewportPresetName[]];

function formatToolError(err: unknown): { isError: true; content: Array<{ type: "text"; text: string }> } {
  if (err instanceof BridgeError) {
    return {
      isError: true,
      content: [{ type: "text", text: `[${err.code}] ${err.message}` }],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function saveSnapshotPng(base64: string, tabId: string): string {
  const dir = path.join(os.tmpdir(), "arcwright-chrome-bridge", "snapshots");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const safeTab = tabId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = crypto.randomBytes(3).toString("hex");
  const filePath = path.join(dir, `${safeTab}-${stamp}-${suffix}.png`);
  fs.writeFileSync(filePath, Buffer.from(base64, "base64"));
  return filePath;
}

export function registerChromeBridgeTools(server: McpServer, client: BridgeClient): void {
  server.registerTool(
    "chrome_status",
    {
      title: "Chrome Shared Browser Status",
      description:
        "Report connected Chrome profiles and currently shared tabs: owner (agent or human), active JS dialog, URL, title, loading state, and viewport. Returns only tabs explicitly shared in the T3 Shared tab group or opened via chrome_open.",
      inputSchema: {
        tabId: z
          .string()
          .min(1)
          .optional()
          .describe("Optional shared tabId (e.g. 'p-a1b2c3:42') to highlight as selectedTab."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ tabId }) => {
      try {
        const status = await client.getStatus(tabId);
        return {
          content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_open",
    {
      title: "Open Shared Chrome Tab",
      description:
        "Open or reuse an agent-owned tab inside Chrome's T3 Shared tab group. Keeps real Chrome cookies, extensions, and passkeys. Use reuseExistingTab=false to open an additional tab.",
      inputSchema: {
        url: z
          .string()
          .min(1)
          .max(2048)
          .optional()
          .describe("Initial http(s) URL or bare host. Omit to open about:blank."),
        profileId: z
          .string()
          .min(1)
          .optional()
          .describe("Target Chrome profileId or profile label from chrome_status."),
        active: z
          .boolean()
          .optional()
          .describe("Focus the tab in Chrome. Defaults to true."),
        reuseExistingTab: z
          .boolean()
          .optional()
          .describe("Reuse an existing agent-owned shared tab when true (default). Set false to create a new tab."),
        tabId: z
          .string()
          .min(1)
          .optional()
          .describe("Specific shared tabId to reuse and optionally navigate."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const tab = await client.open(args);
        return {
          content: [{ type: "text", text: JSON.stringify(tab, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_navigate",
    {
      title: "Navigate Shared Chrome Tab",
      description:
        "Navigate an agent-owned shared Chrome tab to a new http(s) URL and wait for page readiness. Refuses to navigate tabs currently controlled by the user.",
      inputSchema: {
        tabId: z
          .string()
          .min(1)
          .optional()
          .describe("Shared tabId from chrome_status. Defaults to the active shared tab."),
        url: z
          .string()
          .min(1)
          .max(2048)
          .describe("Destination absolute http(s) URL or bare host."),
        readiness: z
          .enum(["load", "domContentLoaded", "none"])
          .default("load")
          .describe("Navigation wait condition. Defaults to 'load'."),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_TIMEOUT_MS)
          .default(DEFAULT_TIMEOUT_MS)
          .describe("Wait timeout in milliseconds (max 60000)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("navigate", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_snapshot",
    {
      title: "Snapshot Shared Chrome Tab",
      description:
        "Read the accessibility tree, ephemeral aria-ref handles, diagnostics, and optional screenshot from a shared Chrome tab. Safe to call even while the user has control. Refs expire on navigation, handoff, or a newer snapshot.",
      inputSchema: {
        tabId: z
          .string()
          .min(1)
          .optional()
          .describe("Shared tabId from chrome_status. Defaults to the active shared tab."),
        includeImage: z
          .boolean()
          .default(false)
          .describe("Include a live PNG screenshot image block in the tool response."),
        save: z
          .boolean()
          .default(false)
          .describe("Write a PNG screenshot to disk and return its screenshotPath."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod<SnapshotResult>("snapshot", args);
        let screenshotPath: string | undefined;
        if (args.save && result.screenshotBase64) {
          screenshotPath = saveSnapshotPng(result.screenshotBase64, result.tab.tabId);
        }

        const { screenshotBase64, ...metadata } = result;
        const payload = {
          ...metadata,
          ...(screenshotPath !== undefined ? { screenshotPath } : {}),
        };

        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [{ type: "text", text: JSON.stringify(payload, null, 2) }];

        if (args.includeImage && screenshotBase64) {
          content.push({
            type: "image",
            data: screenshotBase64,
            mimeType: "image/png",
          });
        }

        return { content };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_act",
    {
      title: "Act on Shared Chrome Tab",
      description:
        "Perform an interactive action on an agent-owned shared Chrome tab: click, type, hover, select, drag, upload, press, or scroll. Prefer locator='aria-ref=<ref>' from chrome_snapshot over raw coordinates. Refuses to run when the user holds control.",
      inputSchema: {
        action: z
          .enum(["click", "type", "hover", "select", "drag", "upload", "press", "scroll"])
          .describe("Action to execute on the tab."),
        tabId: z
          .string()
          .min(1)
          .optional()
          .describe("Shared tabId from chrome_status. Defaults to the active shared tab."),
        locator: z
          .string()
          .min(1)
          .optional()
          .describe("Element reference from chrome_snapshot, e.g. 'aria-ref=e12'."),
        selector: z
          .string()
          .min(1)
          .optional()
          .describe("Fallback CSS selector when an aria-ref is unavailable."),
        x: z.number().optional().describe("Viewport X coordinate (paired with y)."),
        y: z.number().optional().describe("Viewport Y coordinate (paired with x)."),
        button: z
          .enum(["left", "right", "middle"])
          .optional()
          .describe("Mouse button for click actions. Defaults to left."),
        clickCount: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe("Click count (1 to 3) for click actions."),
        text: z.string().optional().describe("Literal text to type for 'type' action."),
        clear: z
          .boolean()
          .optional()
          .describe("Clear existing input text before typing when true."),
        values: z
          .array(z.string())
          .optional()
          .describe("Option values or labels for native <select> elements."),
        source: z
          .string()
          .min(1)
          .optional()
          .describe("Source aria-ref locator for 'drag' action."),
        target: z
          .string()
          .min(1)
          .optional()
          .describe("Target aria-ref locator for 'drag' action."),
        paths: z
          .array(z.string().min(1))
          .optional()
          .describe("Absolute local file paths for 'upload' action on <input type=file>."),
        key: z
          .string()
          .min(1)
          .optional()
          .describe("Key name for 'press' action, e.g. 'Enter', 'Escape', 'Tab'."),
        modifiers: z
          .array(z.enum(["Alt", "Control", "Meta", "Shift"]))
          .optional()
          .describe("Optional modifier keys held during click or press."),
        deltaX: z.number().optional().describe("Horizontal scroll delta in pixels (positive = right)."),
        deltaY: z.number().optional().describe("Vertical scroll delta in pixels (positive = down)."),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_TIMEOUT_MS)
          .default(DEFAULT_TIMEOUT_MS)
          .describe("Action timeout in milliseconds."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("act", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_wait_for",
    {
      title: "Wait for Condition in Chrome Tab",
      description:
        "Wait until all supplied conditions (locator, selector, case-sensitive text, urlIncludes) match in a shared Chrome tab.",
      inputSchema: {
        tabId: z.string().min(1).optional().describe("Shared tabId from chrome_status."),
        locator: z.string().min(1).optional().describe("aria-ref locator that must exist in DOM."),
        selector: z.string().min(1).optional().describe("CSS selector that must match."),
        text: z.string().min(1).optional().describe("Case-sensitive substring required in page text."),
        urlIncludes: z.string().min(1).optional().describe("Substring required in the tab URL."),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .max(MAX_TIMEOUT_MS)
          .default(DEFAULT_TIMEOUT_MS)
          .describe("Maximum wait time in milliseconds."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("wait_for", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_evaluate",
    {
      title: "Evaluate JavaScript in Chrome Tab",
      description:
        "Run a JavaScript expression inside an agent-owned shared Chrome tab and return JSON-serializable { value } up to 64 KB. Refuses to run on tabs controlled by the user; use chrome_snapshot to read user-controlled tabs.",
      inputSchema: {
        tabId: z.string().min(1).optional().describe("Shared tabId from chrome_status."),
        expression: z
          .string()
          .min(1)
          .max(64_000)
          .describe("JavaScript expression to evaluate in the page context."),
        awaitPromise: z
          .boolean()
          .default(true)
          .describe("Await promise results when true (default)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("evaluate", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_dialog",
    {
      title: "Handle Chrome JavaScript Dialog",
      description:
        "Accept or dismiss an active JavaScript alert, confirm, prompt, or beforeunload dialog reported by chrome_status in an agent-owned shared tab.",
      inputSchema: {
        tabId: z.string().min(1).optional().describe("Shared tabId from chrome_status."),
        accept: z.boolean().describe("True to accept/OK the dialog; false to dismiss/Cancel."),
        promptText: z.string().optional().describe("Text to enter when accepting a prompt dialog."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("dialog", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_resize",
    {
      title: "Resize Shared Chrome Viewport",
      description:
        "Override CSS viewport dimensions on an agent-owned shared Chrome tab using 'fill' (clear override), 'freeform' (width + height), or a device 'preset'.",
      inputSchema: {
        tabId: z.string().min(1).optional().describe("Shared tabId from chrome_status."),
        mode: z.enum(["fill", "freeform", "preset"]).describe("Viewport sizing mode."),
        width: z.number().int().min(240).max(3840).optional().describe("Width in CSS pixels for freeform mode."),
        height: z.number().int().min(240).max(3840).optional().describe("Height in CSS pixels for freeform mode."),
        preset: z.enum(PRESET_NAMES).optional().describe("Device preset name for preset mode."),
        orientation: z
          .enum(["portrait", "landscape"])
          .optional()
          .describe("Orientation for preset mode. Defaults to portrait."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("resize", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_set_appearance",
    {
      title: "Set Chrome Tab Color Scheme",
      description:
        "Override prefers-color-scheme ('dark', 'light', or 'system' to clear) on an agent-owned shared Chrome tab.",
      inputSchema: {
        tabId: z.string().min(1).optional().describe("Shared tabId from chrome_status."),
        colorScheme: z
          .enum(["system", "light", "dark"])
          .describe("Target prefers-color-scheme value."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("set_appearance", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    "chrome_close",
    {
      title: "Close Agent-Opened Chrome Tab",
      description:
        "Close a shared Chrome tab that was opened by the agent via chrome_open. Refuses to close user-shared tabs or tabs currently controlled by the user.",
      inputSchema: {
        tabId: z.string().min(1).describe("Shared tabId to close."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const result = await client.callTabMethod("close", args);
        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );
}
