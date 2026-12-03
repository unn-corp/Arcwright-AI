import crypto from "node:crypto";
import net from "node:net";
import {
  isBridgeResponse,
  parseCompositeTabId,
  type BridgeMethod,
  type BridgeResponse,
  type ProfileInfo,
  type SharedTabSummary,
  type StatusResult,
} from "../protocol/index.js";
import { NdjsonDecoder, encodeNdjsonLine } from "./framing.js";
import { getSocketDir, listBridgeSockets, safeUnlink } from "./socket-dir.js";

export class BridgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
  }
}

interface ProfileSocketInfo {
  readonly socketPath: string;
  readonly profile: ProfileInfo;
  readonly tabs: SharedTabSummary[];
  readonly selectedTab: SharedTabSummary | null;
}

export class BridgeClient {
  private readonly socketDir: string;
  private readonly defaultTimeoutMs: number;

  constructor(options: { readonly socketDir?: string; readonly defaultTimeoutMs?: number } = {}) {
    this.socketDir = getSocketDir(options.socketDir);
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 30_000;
  }

  async sendToSocket<T>(
    socketPath: string,
    method: BridgeMethod,
    params?: Record<string, unknown>,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<T> {
    const id = crypto.randomUUID();

    return await new Promise<T>((resolve, reject) => {
      const socket = net.createConnection(socketPath);
      const decoder = new NdjsonDecoder();
      let settled = false;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        fn();
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(
            new BridgeError(
              "TIMEOUT",
              `Timed out after ${timeoutMs}ms waiting for Chrome extension response (${method}).`,
            ),
          ),
        );
      }, timeoutMs);

      socket.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
          safeUnlink(socketPath);
        }
        finish(() => reject(err));
      });

      socket.once("connect", () => {
        socket.write(
          encodeNdjsonLine({
            id,
            method,
            ...(params !== undefined ? { params } : {}),
          }),
        );
      });

      socket.on("data", (chunk) => {
        let messages: unknown[];
        try {
          messages = decoder.push(chunk);
        } catch (err) {
          finish(() => reject(err));
          return;
        }
        for (const msg of messages) {
          if (!isBridgeResponse(msg) || msg.id !== id) continue;
          const response: BridgeResponse = msg;
          if (response.ok) {
            finish(() => resolve(response.result as T));
          } else {
            finish(() => reject(new BridgeError(response.error.code, response.error.message)));
          }
          return;
        }
      });

      socket.once("close", () => {
        if (!settled) {
          finish(() =>
            reject(new BridgeError("DISCONNECTED", "Chrome bridge socket closed before replying.")),
          );
        }
      });
    });
  }

  private async discoverConnectedProfiles(tabId?: string): Promise<ProfileSocketInfo[]> {
    const socketPaths = listBridgeSockets(this.socketDir);
    if (socketPaths.length === 0) return [];

    const results = await Promise.allSettled(
      socketPaths.map(async (socketPath) => {
        const res = await this.sendToSocket<{
          profile: ProfileInfo;
          tabs: SharedTabSummary[];
          selectedTab: SharedTabSummary | null;
        }>(socketPath, "status", tabId ? { tabId } : {}, 5_000);
        return {
          socketPath,
          profile: res.profile,
          tabs: res.tabs,
          selectedTab: res.selectedTab,
        } satisfies ProfileSocketInfo;
      }),
    );

    const alive: ProfileSocketInfo[] = [];
    for (const outcome of results) {
      if (outcome.status === "fulfilled") {
        alive.push(outcome.value);
      }
    }
    return alive;
  }

  async getStatus(tabId?: string): Promise<StatusResult> {
    const connected = await this.discoverConnectedProfiles(tabId);
    const profiles = connected.map((c) => c.profile);
    const tabs = connected.flatMap((c) => c.tabs);

    let selectedTab: SharedTabSummary | null = null;
    if (tabId) {
      const parsed = parseCompositeTabId(tabId);
      selectedTab =
        tabs.find(
          (t) =>
            t.tabId === tabId ||
            (parsed !== null &&
              (parsed.profileId === null || parsed.profileId === t.profileId) &&
              t.chromeTabId === parsed.chromeTabId),
        ) ?? null;
    } else {
      selectedTab = tabs.find((t) => t.active) ?? tabs[0] ?? null;
    }

    return {
      connected: connected.length > 0,
      profiles,
      tabs,
      selectedTab,
    };
  }

  private async pickSocketForProfile(profileQuery?: string): Promise<ProfileSocketInfo> {
    const connected = await this.discoverConnectedProfiles();
    if (connected.length === 0) {
      throw new BridgeError(
        "NO_CHROME_CONNECTED",
        "No Chrome profile is connected to Arcwright Chrome Bridge. Open Chrome with the Arcwright Shared Browser extension loaded and check its toolbar popup.",
      );
    }

    if (profileQuery) {
      const needle = profileQuery.trim().toLowerCase();
      const match = connected.find(
        (c) =>
          c.profile.profileId.toLowerCase() === needle ||
          c.profile.label.toLowerCase() === needle,
      );
      if (!match) {
        const available = connected
          .map((c) => `${c.profile.label} (${c.profile.profileId})`)
          .join(", ");
        throw new BridgeError(
          "PROFILE_NOT_FOUND",
          `Chrome profile "${profileQuery}" not found. Connected profiles: ${available}.`,
        );
      }
      return match;
    }

    const withShared = connected.find((c) => c.tabs.length > 0);
    return withShared ?? connected[0]!;
  }

  private async pickSocketForTab(tabId?: string): Promise<{
    readonly socketPath: string;
    readonly resolvedTabId?: string;
  }> {
    const connected = await this.discoverConnectedProfiles();
    if (connected.length === 0) {
      throw new BridgeError(
        "NO_CHROME_CONNECTED",
        "No Chrome profile is connected to Arcwright Chrome Bridge. Open Chrome with the Arcwright Shared Browser extension loaded and check its toolbar popup.",
      );
    }

    if (tabId) {
      const parsed = parseCompositeTabId(tabId);
      if (!parsed) {
        throw new BridgeError(
          "INVALID_TAB_ID",
          `Invalid tabId "${tabId}". Call chrome_status to see valid shared tab IDs.`,
        );
      }

      if (parsed.profileId) {
        const match = connected.find((c) => c.profile.profileId === parsed.profileId);
        if (!match) {
          throw new BridgeError(
            "PROFILE_NOT_FOUND",
            `Chrome profile "${parsed.profileId}" for tab "${tabId}" is not connected.`,
          );
        }
        return { socketPath: match.socketPath, resolvedTabId: tabId };
      }

      const matches = connected.filter((c) =>
        c.tabs.some((t) => t.chromeTabId === parsed.chromeTabId),
      );
      if (matches.length === 1) {
        return { socketPath: matches[0]!.socketPath, resolvedTabId: tabId };
      }
      if (matches.length > 1) {
        const ids = matches
          .flatMap((m) => m.tabs.filter((t) => t.chromeTabId === parsed.chromeTabId))
          .map((t) => t.tabId)
          .join(", ");
        throw new BridgeError(
          "AMBIGUOUS_TAB_ID",
          `Tab number ${parsed.chromeTabId} exists in multiple Chrome profiles. Use a full tabId: ${ids}.`,
        );
      }
      throw new BridgeError(
        "TAB_NOT_SHARED",
        `Tab "${tabId}" is not shared in any connected Chrome profile. Call chrome_status to list shared tabs.`,
      );
    }

    const allWithTabs = connected.filter((c) => c.tabs.length > 0);
    if (allWithTabs.length === 0) {
      throw new BridgeError(
        "NO_SHARED_TABS",
        "No Chrome tabs are currently shared. Share a tab from the extension popup (or drag it into the 'T3 Shared' tab group), or call chrome_open to open a new shared tab.",
      );
    }

    const activeOwner = allWithTabs.find((c) => c.tabs.some((t) => t.active));
    const chosen = activeOwner ?? allWithTabs[0]!;
    return { socketPath: chosen.socketPath };
  }

  async open(params: Record<string, unknown>): Promise<SharedTabSummary> {
    const tabId = typeof params["tabId"] === "string" ? params["tabId"] : undefined;
    const profileId = typeof params["profileId"] === "string" ? params["profileId"] : undefined;

    if (tabId) {
      const target = await this.pickSocketForTab(tabId);
      return await this.sendToSocket<SharedTabSummary>(target.socketPath, "open", params);
    }

    const chosen = await this.pickSocketForProfile(profileId);
    return await this.sendToSocket<SharedTabSummary>(chosen.socketPath, "open", params);
  }

  async callTabMethod<T>(
    method: Exclude<BridgeMethod, "ping" | "status" | "open">,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T> {
    const tabId = typeof params["tabId"] === "string" ? params["tabId"] : undefined;
    const target = await this.pickSocketForTab(tabId);
    const effectiveTimeout =
      timeoutMs ??
      (typeof params["timeoutMs"] === "number" ? params["timeoutMs"] + 5_000 : this.defaultTimeoutMs);
    return await this.sendToSocket<T>(target.socketPath, method, params, effectiveTimeout);
  }
}
