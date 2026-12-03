import type { ControlOwner } from "../../lib/protocol/index.js";

const HOST_ID = "arcwright-chrome-bridge-overlay-host";

interface OverlayMessage {
  readonly type: "arcwright:overlay:update" | "arcwright:overlay:remove";
  readonly owner?: ControlOwner;
}

declare global {
  interface Window {
    __arcwrightOverlayMounted?: boolean;
  }
}

if (!window.__arcwrightOverlayMounted) {
  window.__arcwrightOverlayMounted = true;

  let currentOwner: ControlOwner = "agent";
  let lastHumanNotify = 0;

  const ensureHost = (): {
    readonly dot: HTMLSpanElement;
    readonly label: HTMLSpanElement;
    readonly toggleBtn: HTMLButtonElement;
  } => {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      host.setAttribute("aria-hidden", "true");
      host.style.all = "initial";
      host.style.position = "fixed";
      host.style.right = "16px";
      host.style.bottom = "16px";
      host.style.zIndex = "2147483647";
      host.style.pointerEvents = "auto";
      const shadow = host.attachShadow({ mode: "closed" });

      const style = document.createElement("style");
      style.textContent = `
        .pill {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 7px 10px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.94);
          color: #f8fafc;
          border: 1px solid rgba(148, 163, 184, 0.35);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          font-size: 12px;
          line-height: 1;
          user-select: none;
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 999px;
          flex-shrink: 0;
        }
        .dot.agent { background: #22d3ee; box-shadow: 0 0 8px #22d3ee; }
        .dot.human { background: #fbbf24; box-shadow: 0 0 8px #fbbf24; }
        .label { font-weight: 600; white-space: nowrap; }
        button {
          all: unset;
          cursor: pointer;
          padding: 4px 8px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 600;
          transition: background 120ms ease;
        }
        .toggle {
          background: rgba(56, 189, 248, 0.2);
          color: #e0f2fe;
        }
        .toggle:hover { background: rgba(56, 189, 248, 0.35); }
        .stop {
          background: rgba(248, 113, 113, 0.2);
          color: #fee2e2;
        }
        .stop:hover { background: rgba(248, 113, 113, 0.35); }
      `;

      const pill = document.createElement("div");
      pill.className = "pill";

      const dot = document.createElement("span");
      dot.className = "dot agent";

      const label = document.createElement("span");
      label.className = "label";
      label.textContent = "T3 Shared: Agent Active";

      const toggleBtn = document.createElement("button");
      toggleBtn.className = "toggle";
      toggleBtn.textContent = "Take Control";
      toggleBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const nextOwner: ControlOwner = currentOwner === "agent" ? "human" : "agent";
        chrome.runtime.sendMessage({ type: "overlay:setOwner", owner: nextOwner }).catch(() => {});
      });

      const stopBtn = document.createElement("button");
      stopBtn.className = "stop";
      stopBtn.textContent = "Stop";
      stopBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        chrome.runtime.sendMessage({ type: "overlay:stopSharing" }).catch(() => {});
      });

      pill.append(dot, label, toggleBtn, stopBtn);
      shadow.append(style, pill);
      (document.documentElement || document.body).appendChild(host);

      (host as unknown as Record<string, unknown>)["__refs"] = { dot, label, toggleBtn };
    }

    return (host as unknown as Record<string, unknown>)["__refs"] as {
      readonly dot: HTMLSpanElement;
      readonly label: HTMLSpanElement;
      readonly toggleBtn: HTMLButtonElement;
    };
  };

  const render = (owner: ControlOwner): void => {
    currentOwner = owner;
    const { dot, label, toggleBtn } = ensureHost();
    dot.className = `dot ${owner}`;
    if (owner === "agent") {
      label.textContent = "T3 Shared: Agent Active";
      toggleBtn.textContent = "Take Control";
    } else {
      label.textContent = "T3 Shared: You Have Control";
      toggleBtn.textContent = "Hand Back";
    }
  };

  const notifyHumanActivity = (ev: Event): void => {
    if (!ev.isTrusted) return;
    if (currentOwner !== "agent") return;
    const host = document.getElementById(HOST_ID);
    if (host && ev.composedPath().includes(host)) return;
    const now = Date.now();
    if (now - lastHumanNotify < 150) return;
    lastHumanNotify = now;
    chrome.runtime.sendMessage({ type: "overlay:humanInput" }).catch(() => {});
  };

  window.addEventListener("pointerdown", notifyHumanActivity, { capture: true, passive: true });
  window.addEventListener("keydown", notifyHumanActivity, { capture: true, passive: true });

  chrome.runtime.onMessage.addListener((message: OverlayMessage) => {
    if (message.type === "arcwright:overlay:update" && message.owner) {
      render(message.owner);
    } else if (message.type === "arcwright:overlay:remove") {
      document.getElementById(HOST_ID)?.remove();
      window.__arcwrightOverlayMounted = false;
      window.removeEventListener("pointerdown", notifyHumanActivity, { capture: true });
      window.removeEventListener("keydown", notifyHumanActivity, { capture: true });
    }
  });

  chrome.runtime
    .sendMessage({ type: "overlay:ready" })
    .then((res: { owner?: ControlOwner } | undefined) => {
      if (res?.owner) {
        render(res.owner);
      }
    })
    .catch(() => {});
}
