import {
  NATIVE_HOST_NAME,
  PROTOCOL_VERSION,
  SHARED_GROUP_TITLE,
} from "../../lib/protocol/constants.js";
import {
  ActParamsSchema,
  AppearanceParamsSchema,
  CloseParamsSchema,
  DialogParamsSchema,
  EvaluateParamsSchema,
  NavigateParamsSchema,
  OpenParamsSchema,
  ResizeParamsSchema,
  SnapshotParamsSchema,
  StatusParamsSchema,
  WaitForParamsSchema,
  isBridgeRequest,
  normalizeUrlInput,
  parseCompositeTabId,
  type BridgeRequest,
  type BridgeResponse,
  type ControlOwner,
  type SharedTabSummary,
} from "../../lib/protocol/index.js";
import { CdpController } from "./cdp-controller.js";
import { SharedTabStore, TabAccessError } from "./state.js";

interface StoredSettings {
  profileId: string;
  profileLabel: string;
  autoPauseOnHumanInput: boolean;
}

const DEFAULT_SETTINGS_KEY = "arcwrightBridgeSettings";
const KEEPALIVE_ALARM = "arcwright-chrome-bridge-keepalive";

const store = new SharedTabStore();
const cdp = new CdpController(store);

let nativePort: chrome.runtime.Port | null = null;
let nativeConnected = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = 1_000;
let sharedGroupIds = new Set<number>();
const groupingInFlight = new Set<number>();

let settings: StoredSettings = {
  profileId: "",
  profileLabel: "Chrome",
  autoPauseOnHumanInput: true,
};

function generateProfileId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `p-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function loadSettings(): Promise<StoredSettings> {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS_KEY);
  const existing = stored[DEFAULT_SETTINGS_KEY] as Partial<StoredSettings> | undefined;
  const profileId = existing?.profileId || generateProfileId();
  const profileLabel = existing?.profileLabel || `Chrome (${profileId.slice(2, 6)})`;
  const autoPauseOnHumanInput = existing?.autoPauseOnHumanInput ?? true;
  settings = { profileId, profileLabel, autoPauseOnHumanInput };
  await chrome.storage.local.set({ [DEFAULT_SETTINGS_KEY]: settings });
  return settings;
}

async function saveSettings(patch: Partial<StoredSettings>): Promise<StoredSettings> {
  settings = { ...settings, ...patch };
  await chrome.storage.local.set({ [DEFAULT_SETTINGS_KEY]: settings });
  sendHello();
  return settings;
}

function sendHello(): void {
  if (!nativePort) return;
  try {
    nativePort.postMessage({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      profileId: settings.profileId,
      profileLabel: settings.profileLabel,
    });
  } catch {
    // Reconnect listener will recover.
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectNative();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15_000);
}

function connectNative(): void {
  if (nativePort) return;
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    nativePort = port;
    nativeConnected = true;
    reconnectDelayMs = 1_000;

    port.onMessage.addListener((raw: unknown) => {
      if (!isBridgeRequest(raw)) return;
      void handleBridgeRequest(raw).then((response) => {
        try {
          port.postMessage(response);
        } catch {
          // Port closed mid-flight.
        }
      });
    });

    port.onDisconnect.addListener(() => {
      nativePort = null;
      nativeConnected = false;
      scheduleReconnect();
    });

    sendHello();
  } catch {
    nativePort = null;
    nativeConnected = false;
    scheduleReconnect();
  }
}

async function syncOverlay(tabId: number): Promise<void> {
  const state = store.getTab(tabId);
  if (!state) {
    chrome.tabs.sendMessage(tabId, { type: "arcwright:overlay:remove" }).catch(() => {});
    return;
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content-overlay.js"],
    });
  } catch {
    // chrome:// or restricted pages do not allow content scripts; CDP still handles tab metadata.
  }
  chrome.tabs
    .sendMessage(tabId, { type: "arcwright:overlay:update", owner: state.owner })
    .catch(() => {});
}

async function syncBadge(tabId: number): Promise<void> {
  const state = store.getTab(tabId);
  if (!state) {
    await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    return;
  }
  if (state.owner === "agent") {
    await chrome.action.setBadgeText({ tabId, text: "ON" }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0891b2" }).catch(() => {});
  } else {
    await chrome.action.setBadgeText({ tabId, text: "PAU" }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#d97706" }).catch(() => {});
  }
}

async function ensureTabInSharedGroup(tabId: number, windowId?: number): Promise<void> {
  groupingInFlight.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    const targetWindowId = windowId ?? tab.windowId;
    const groups = await chrome.tabGroups.query({
      windowId: targetWindowId,
      title: SHARED_GROUP_TITLE,
    });

    let groupId: number;
    if (groups[0]) {
      groupId = groups[0].id;
      sharedGroupIds.add(groupId);
      await chrome.tabs.group({ groupId, tabIds: [tabId] });
    } else {
      groupId = await chrome.tabs.group({ tabIds: [tabId] });
      sharedGroupIds.add(groupId);
      await chrome.tabGroups.update(groupId, {
        title: SHARED_GROUP_TITLE,
        color: "cyan",
      });
    }
  } catch {
    // Grouping can fail in popup/app windows; tab still remains shared.
  } finally {
    groupingInFlight.delete(tabId);
  }
}

async function shareExistingTab(tabId: number, owner: ControlOwner = "agent"): Promise<void> {
  store.shareTab(tabId, { openedByAgent: false, owner });
  await ensureTabInSharedGroup(tabId);
  await Promise.all([syncOverlay(tabId), syncBadge(tabId)]);
}

async function unshareTab(tabId: number, removeFromGroup = true): Promise<void> {
  if (!store.isShared(tabId)) return;
  await cdp.detach(tabId);
  store.unshareTab(tabId);
  await Promise.all([syncOverlay(tabId), syncBadge(tabId)]);
  if (removeFromGroup) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.groupId !== undefined && tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
        await chrome.tabs.ungroup([tabId]);
      }
    } catch {
      // Tab already closed.
    }
  }
}

async function setTabOwner(tabId: number, owner: ControlOwner): Promise<void> {
  store.setOwner(tabId, owner);
  await Promise.all([syncOverlay(tabId), syncBadge(tabId)]);
}

async function listSharedTabSummaries(): Promise<SharedTabSummary[]> {
  const summaries: SharedTabSummary[] = [];
  for (const state of store.listTabs()) {
    try {
      const chromeTab = await chrome.tabs.get(state.chromeTabId);
      summaries.push(await cdp.buildTabSummary(chromeTab, settings.profileId, settings.profileLabel));
    } catch {
      store.unshareTab(state.chromeTabId);
    }
  }
  return summaries;
}

async function resolveTargetTabId(rawTabId?: string): Promise<number> {
  if (rawTabId) {
    const parsed = parseCompositeTabId(rawTabId);
    if (!parsed) {
      throw new Error(`Invalid tabId "${rawTabId}".`);
    }
    if (parsed.profileId && parsed.profileId !== settings.profileId) {
      throw new Error(`Tab "${rawTabId}" belongs to another Chrome profile.`);
    }
    store.requireShared(parsed.chromeTabId);
    return parsed.chromeTabId;
  }

  const tabs = store.listTabs();
  if (tabs.length === 0) {
    throw new TabAccessError(
      "TAB_NOT_SHARED",
      "No shared Chrome tabs exist in this profile. Share a tab in Chrome or call chrome_open first.",
    );
  }

  for (const candidate of tabs) {
    try {
      const chromeTab = await chrome.tabs.get(candidate.chromeTabId);
      if (chromeTab.active) {
        return candidate.chromeTabId;
      }
    } catch {
      store.unshareTab(candidate.chromeTabId);
    }
  }

  const fallback = store.listTabs()[0];
  if (!fallback) {
    throw new TabAccessError(
      "TAB_NOT_SHARED",
      "No shared Chrome tabs exist in this profile. Share a tab in Chrome or call chrome_open first.",
    );
  }
  return fallback.chromeTabId;
}

async function handleBridgeRequest(request: BridgeRequest): Promise<BridgeResponse> {
  try {
    const params = request.params ?? {};

    switch (request.method) {
      case "ping": {
        return {
          id: request.id,
          ok: true,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            profileId: settings.profileId,
            profileLabel: settings.profileLabel,
            sharedTabCount: store.listTabs().length,
          },
        };
      }

      case "status": {
        const parsed = StatusParamsSchema.parse(params);
        const tabs = await listSharedTabSummaries();
        let selectedTab: SharedTabSummary | null = null;
        if (parsed.tabId) {
          const idInfo = parseCompositeTabId(parsed.tabId);
          selectedTab =
            tabs.find((t) =>
              idInfo ? t.chromeTabId === idInfo.chromeTabId : t.tabId === parsed.tabId,
            ) ?? null;
        } else {
          selectedTab = tabs.find((t) => t.active) ?? tabs[0] ?? null;
        }
        return {
          id: request.id,
          ok: true,
          result: {
            profile: {
              profileId: settings.profileId,
              label: settings.profileLabel,
              connected: true,
              sharedTabCount: tabs.length,
            },
            tabs,
            selectedTab,
          },
        };
      }

      case "open": {
        const parsed = OpenParamsSchema.parse(params);
        const targetUrl = parsed.url ? normalizeUrlInput(parsed.url) : "about:blank";
        const shouldReuse = parsed.reuseExistingTab ?? true;

        if (parsed.tabId) {
          const existingId = await resolveTargetTabId(parsed.tabId);
          store.assertCanMutate(existingId);
          if (parsed.url) {
            await chrome.tabs.update(existingId, {
              url: targetUrl,
              active: parsed.active ?? true,
            });
          } else if (parsed.active ?? true) {
            await chrome.tabs.update(existingId, { active: true });
          }
          const updated = await chrome.tabs.get(existingId);
          return {
            id: request.id,
            ok: true,
            result: await cdp.buildTabSummary(updated, settings.profileId, settings.profileLabel),
          };
        }

        if (shouldReuse) {
          const agentOwned = store.listTabs().find((t) => t.openedByAgent && t.owner === "agent");
          if (agentOwned) {
            if (parsed.url) {
              await chrome.tabs.update(agentOwned.chromeTabId, {
                url: targetUrl,
                active: parsed.active ?? true,
              });
            } else if (parsed.active ?? true) {
              await chrome.tabs.update(agentOwned.chromeTabId, { active: true });
            }
            const updated = await chrome.tabs.get(agentOwned.chromeTabId);
            return {
              id: request.id,
              ok: true,
              result: await cdp.buildTabSummary(updated, settings.profileId, settings.profileLabel),
            };
          }
        }

        const created = await chrome.tabs.create({
          url: targetUrl,
          active: parsed.active ?? true,
        });
        if (typeof created.id !== "number") {
          throw new Error("Chrome did not return a tab ID for the new tab.");
        }
        store.shareTab(created.id, { openedByAgent: true, owner: "agent" });
        await ensureTabInSharedGroup(created.id, created.windowId);
        await Promise.all([syncOverlay(created.id), syncBadge(created.id)]);
        const fresh = await chrome.tabs.get(created.id);
        return {
          id: request.id,
          ok: true,
          result: await cdp.buildTabSummary(fresh, settings.profileId, settings.profileLabel),
        };
      }

      case "navigate": {
        const parsed = NavigateParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const navResult = await cdp.navigate(tabId, parsed);
        await syncOverlay(tabId);
        const tab = await chrome.tabs.get(tabId);
        return {
          id: request.id,
          ok: true,
          result: {
            ...navResult,
            tab: await cdp.buildTabSummary(tab, settings.profileId, settings.profileLabel),
          },
        };
      }

      case "snapshot": {
        const parsed = SnapshotParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.snapshot(tabId, settings.profileId, settings.profileLabel, {
          includeImage: parsed.includeImage || parsed.save,
        });
        return { id: request.id, ok: true, result };
      }

      case "act": {
        const parsed = ActParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.act(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "wait_for": {
        const parsed = WaitForParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.waitFor(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "evaluate": {
        const parsed = EvaluateParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.evaluate(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "dialog": {
        const parsed = DialogParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.dialog(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "resize": {
        const parsed = ResizeParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.resize(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "set_appearance": {
        const parsed = AppearanceParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const result = await cdp.setAppearance(tabId, parsed);
        return { id: request.id, ok: true, result };
      }

      case "close": {
        const parsed = CloseParamsSchema.parse(params);
        const tabId = await resolveTargetTabId(parsed.tabId);
        const state = store.assertCanMutate(tabId);
        if (!state.openedByAgent) {
          throw new Error(
            `Tab ${parsed.tabId} was shared by the user, not opened by the agent. Unshare it from Chrome instead of closing it.`,
          );
        }
        await cdp.detach(tabId);
        store.unshareTab(tabId);
        await chrome.tabs.remove(tabId);
        return { id: request.id, ok: true, result: { closed: true, tabId: parsed.tabId } };
      }

      default: {
        const _exhaustive: never = request.method;
        return {
          id: request.id,
          ok: false,
          error: { code: "UNKNOWN_METHOD", message: `Unknown method: ${String(_exhaustive)}` },
        };
      }
    }
  } catch (err) {
    if (err instanceof TabAccessError) {
      return {
        id: request.id,
        ok: false,
        error: { code: err.code, message: err.message },
      };
    }
    return {
      id: request.id,
      ok: false,
      error: {
        code: "EXECUTION_ERROR",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

async function refreshSharedGroupIds(): Promise<void> {
  try {
    const groups = await chrome.tabGroups.query({ title: SHARED_GROUP_TITLE });
    sharedGroupIds = new Set(groups.map((g) => g.id));
  } catch {
    // Ignore if unavailable.
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (store.isShared(tabId)) {
    void cdp.detach(tabId);
    store.unshareTab(tabId);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && store.isShared(tabId)) {
    void syncOverlay(tabId);
    void syncBadge(tabId);
  }

  if (typeof changeInfo.groupId === "number") {
    if (groupingInFlight.has(tabId)) return;
    const newGroupId = changeInfo.groupId;
    void (async () => {
      await refreshSharedGroupIds();
      let inSharedGroup = sharedGroupIds.has(newGroupId);
      if (!inSharedGroup && newGroupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
        try {
          const group = await chrome.tabGroups.get(newGroupId);
          if (group.title === SHARED_GROUP_TITLE) {
            sharedGroupIds.add(newGroupId);
            inSharedGroup = true;
          }
        } catch {
          // Group may no longer exist.
        }
      }
      if (inSharedGroup && !store.isShared(tabId)) {
        store.shareTab(tabId, { openedByAgent: false, owner: "agent" });
        await Promise.all([syncOverlay(tabId), syncBadge(tabId)]);
      } else if (!inSharedGroup && store.isShared(tabId) && !groupingInFlight.has(tabId)) {
        if (tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE || !sharedGroupIds.has(tab.groupId)) {
          await unshareTab(tabId, false);
        }
      }
    })();
  }
});

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  const msg = raw as Record<string, unknown>;
  const type = typeof msg["type"] === "string" ? msg["type"] : "";

  void (async () => {
    try {
      if (type === "overlay:ready" && typeof sender.tab?.id === "number") {
        const state = store.getTab(sender.tab.id);
        sendResponse({ owner: state?.owner ?? null });
        return;
      }

      if (type === "overlay:humanInput" && typeof sender.tab?.id === "number") {
        const paused = store.handleHumanInput(sender.tab.id, settings.autoPauseOnHumanInput);
        if (paused) {
          await Promise.all([syncOverlay(sender.tab.id), syncBadge(sender.tab.id)]);
        }
        sendResponse({ paused });
        return;
      }

      if (type === "overlay:setOwner" && typeof sender.tab?.id === "number") {
        const owner = msg["owner"] === "human" ? "human" : "agent";
        await setTabOwner(sender.tab.id, owner);
        sendResponse({ ok: true, owner });
        return;
      }

      if (type === "overlay:stopSharing" && typeof sender.tab?.id === "number") {
        await unshareTab(sender.tab.id, true);
        sendResponse({ ok: true });
        return;
      }

      if (type === "popup:getState") {
        if (!nativeConnected) connectNative();
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const sharedTabs = await listSharedTabSummaries();
        const activeTabId = activeTab?.id ?? null;
        const activeShared =
          activeTabId !== null ? sharedTabs.find((t) => t.chromeTabId === activeTabId) ?? null : null;
        sendResponse({
          connected: nativeConnected,
          settings,
          activeTab: activeTab
            ? {
                id: activeTab.id ?? null,
                title: activeTab.title ?? "",
                url: activeTab.url ?? "",
                shared: activeShared,
              }
            : null,
          sharedTabs,
        });
        return;
      }

      if (type === "popup:shareTab" && typeof msg["tabId"] === "number") {
        if (!nativeConnected) connectNative();
        await shareExistingTab(msg["tabId"], "agent");
        sendResponse({ ok: true });
        return;
      }

      if (type === "popup:unshareTab" && typeof msg["tabId"] === "number") {
        await unshareTab(msg["tabId"], true);
        sendResponse({ ok: true });
        return;
      }

      if (type === "popup:setOwner" && typeof msg["tabId"] === "number") {
        const owner = msg["owner"] === "human" ? "human" : "agent";
        await setTabOwner(msg["tabId"], owner);
        sendResponse({ ok: true });
        return;
      }

      if (type === "popup:updateSettings") {
        const patch: Partial<StoredSettings> = {};
        if (typeof msg["profileLabel"] === "string" && msg["profileLabel"].trim().length > 0) {
          patch.profileLabel = msg["profileLabel"].trim().slice(0, 40);
        }
        if (typeof msg["autoPauseOnHumanInput"] === "boolean") {
          patch.autoPauseOnHumanInput = msg["autoPauseOnHumanInput"];
        }
        const updated = await saveSettings(patch);
        sendResponse({ ok: true, settings: updated });
        return;
      }

      sendResponse({ ok: false, error: `Unknown UI message: ${type}` });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();

  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM && !nativeConnected) {
    connectNative();
  }
});

async function bootstrap(): Promise<void> {
  await loadSettings();
  await refreshSharedGroupIds();
  await chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
  connectNative();
}

void bootstrap();
