import type { ControlOwner, SharedTabSummary } from "../../lib/protocol/index.js";

interface PopupStateResponse {
  readonly connected: boolean;
  readonly settings: {
    readonly profileId: string;
    readonly profileLabel: string;
    readonly autoPauseOnHumanInput: boolean;
  };
  readonly activeTab: {
    readonly id: number | null;
    readonly title: string;
    readonly url: string;
    readonly shared: SharedTabSummary | null;
  } | null;
  readonly sharedTabs: readonly SharedTabSummary[];
}

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

async function sendMsg<T>(payload: Record<string, unknown>): Promise<T> {
  return (await chrome.runtime.sendMessage(payload)) as T;
}

async function refresh(): Promise<void> {
  const state = await sendMsg<PopupStateResponse>({ type: "popup:getState" });

  const connBadge = el<HTMLSpanElement>("conn-badge");
  connBadge.textContent = state.connected ? "Bridge Connected" : "Bridge Disconnected";
  connBadge.className = `badge ${state.connected ? "connected" : "disconnected"}`;

  const profileInput = el<HTMLInputElement>("profile-label");
  if (document.activeElement !== profileInput) {
    profileInput.value = state.settings.profileLabel;
  }
  el<HTMLInputElement>("auto-pause").checked = state.settings.autoPauseOnHumanInput;

  const currentTitle = el<HTMLDivElement>("current-tab-title");
  const currentUrl = el<HTMLDivElement>("current-tab-url");
  const currentState = el<HTMLSpanElement>("current-tab-state");
  const currentActions = el<HTMLDivElement>("current-tab-actions");
  currentActions.innerHTML = "";

  if (!state.activeTab || state.activeTab.id === null) {
    currentTitle.textContent = "No active tab";
    currentUrl.textContent = "";
    currentState.textContent = "Unavailable";
    currentState.className = "pill muted";
  } else {
    const activeTabId = state.activeTab.id;
    currentTitle.textContent = state.activeTab.title || "Untitled tab";
    currentUrl.textContent = state.activeTab.url || "";

    if (!state.activeTab.shared) {
      currentState.textContent = "Not Shared";
      currentState.className = "pill muted";

      const shareBtn = document.createElement("button");
      shareBtn.className = "btn primary";
      shareBtn.textContent = "Share Current Tab";
      shareBtn.addEventListener("click", async () => {
        await sendMsg({ type: "popup:shareTab", tabId: activeTabId });
        await refresh();
      });
      currentActions.appendChild(shareBtn);
    } else {
      const owner = state.activeTab.shared.owner;
      currentState.textContent = owner === "agent" ? "Agent Active" : "You Have Control";
      currentState.className = `pill ${owner}`;

      const toggleBtn = document.createElement("button");
      toggleBtn.className = owner === "agent" ? "btn warn" : "btn primary";
      toggleBtn.textContent = owner === "agent" ? "Take Control" : "Hand Back to Agent";
      toggleBtn.addEventListener("click", async () => {
        const nextOwner: ControlOwner = owner === "agent" ? "human" : "agent";
        await sendMsg({ type: "popup:setOwner", tabId: activeTabId, owner: nextOwner });
        await refresh();
      });

      const stopBtn = document.createElement("button");
      stopBtn.className = "btn danger";
      stopBtn.textContent = "Stop Sharing";
      stopBtn.addEventListener("click", async () => {
        await sendMsg({ type: "popup:unshareTab", tabId: activeTabId });
        await refresh();
      });

      currentActions.append(toggleBtn, stopBtn);
    }
  }

  const sharedCount = el<HTMLSpanElement>("shared-count");
  const sharedList = el<HTMLUListElement>("shared-list");
  const emptyState = el<HTMLParagraphElement>("empty-state");
  sharedCount.textContent = String(state.sharedTabs.length);
  sharedList.innerHTML = "";
  emptyState.style.display = state.sharedTabs.length === 0 ? "block" : "none";

  for (const tab of state.sharedTabs) {
    const li = document.createElement("li");
    li.className = "shared-item";

    const top = document.createElement("div");
    top.className = "shared-item-top";

    const title = document.createElement("span");
    title.className = "shared-item-title";
    title.textContent = tab.title || tab.url || `Tab ${tab.chromeTabId}`;

    const pill = document.createElement("span");
    pill.className = `pill ${tab.owner}`;
    pill.textContent = tab.owner === "agent" ? "Agent" : "Paused";

    top.append(title, pill);

    const rowActions = document.createElement("div");
    rowActions.className = "shared-item-actions";

    const toggle = document.createElement("button");
    toggle.className = "btn secondary";
    toggle.textContent = tab.owner === "agent" ? "Pause" : "Resume";
    toggle.addEventListener("click", async () => {
      const nextOwner: ControlOwner = tab.owner === "agent" ? "human" : "agent";
      await sendMsg({ type: "popup:setOwner", tabId: tab.chromeTabId, owner: nextOwner });
      await refresh();
    });

    const stop = document.createElement("button");
    stop.className = "btn danger";
    stop.textContent = "Stop";
    stop.addEventListener("click", async () => {
      await sendMsg({ type: "popup:unshareTab", tabId: tab.chromeTabId });
      await refresh();
    });

    rowActions.append(toggle, stop);
    li.append(top, rowActions);
    sharedList.appendChild(li);
  }
}

el<HTMLButtonElement>("save-label").addEventListener("click", async () => {
  const value = el<HTMLInputElement>("profile-label").value.trim();
  if (!value) return;
  await sendMsg({ type: "popup:updateSettings", profileLabel: value });
  await refresh();
});

el<HTMLInputElement>("auto-pause").addEventListener("change", async (ev) => {
  const checked = (ev.target as HTMLInputElement).checked;
  await sendMsg({ type: "popup:updateSettings", autoPauseOnHumanInput: checked });
  await refresh();
});

void refresh();
