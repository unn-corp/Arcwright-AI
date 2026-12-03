import { buildAccessibilitySnapshot, type RawAXNode } from "../../lib/protocol/ax-tree.js";
import {
  EVALUATE_MAX_BYTES,
  VIEWPORT_PRESETS,
} from "../../lib/protocol/constants.js";
import {
  makeCompositeTabId,
  normalizeUrlInput,
  type ActParams,
  type AppearanceParams,
  type DialogInfo,
  type DialogParams,
  type EvaluateParams,
  type ModifierKey,
  type NavigateParams,
  type ResizeParams,
  type SharedTabSummary,
  type SnapshotResult,
  type ViewportInfo,
  type WaitForParams,
} from "../../lib/protocol/index.js";
import type { SharedTabStore } from "./state.js";

interface CdpFrameTree {
  readonly frame: { readonly id: string; readonly url?: string };
  readonly childFrames?: readonly CdpFrameTree[];
}

interface CdpRemoteObject {
  readonly objectId?: string;
  readonly value?: unknown;
  readonly description?: string;
  readonly type?: string;
}

interface CdpEvaluateResponse {
  readonly result?: CdpRemoteObject;
  readonly exceptionDetails?: {
    readonly text?: string;
    readonly exception?: { readonly description?: string };
  };
}

interface CdpLayoutMetrics {
  readonly cssLayoutViewport?: { readonly clientWidth: number; readonly clientHeight: number };
  readonly layoutViewport?: { readonly clientWidth: number; readonly clientHeight: number };
}

interface BoxPoint {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const KEY_DEFINITIONS: Record<
  string,
  { readonly keyCode: number; readonly code: string; readonly key: string; readonly text?: string }
> = {
  Enter: { keyCode: 13, code: "Enter", key: "Enter", text: "\r" },
  Tab: { keyCode: 9, code: "Tab", key: "Tab" },
  Escape: { keyCode: 27, code: "Escape", key: "Escape" },
  Backspace: { keyCode: 8, code: "Backspace", key: "Backspace" },
  Delete: { keyCode: 46, code: "Delete", key: "Delete" },
  ArrowUp: { keyCode: 38, code: "ArrowUp", key: "ArrowUp" },
  ArrowDown: { keyCode: 40, code: "ArrowDown", key: "ArrowDown" },
  ArrowLeft: { keyCode: 37, code: "ArrowLeft", key: "ArrowLeft" },
  ArrowRight: { keyCode: 39, code: "ArrowRight", key: "ArrowRight" },
  Home: { keyCode: 36, code: "Home", key: "Home" },
  End: { keyCode: 35, code: "End", key: "End" },
  PageUp: { keyCode: 33, code: "PageUp", key: "PageUp" },
  PageDown: { keyCode: 34, code: "PageDown", key: "PageDown" },
  Space: { keyCode: 32, code: "Space", key: " ", text: " " },
  " ": { keyCode: 32, code: "Space", key: " ", text: " " },
};

function modifierBitmask(modifiers?: readonly ModifierKey[]): number {
  if (!modifiers) return 0;
  let mask = 0;
  for (const mod of modifiers) {
    if (mod === "Alt") mask |= 1;
    else if (mod === "Control") mask |= 2;
    else if (mod === "Meta") mask |= 4;
    else if (mod === "Shift") mask |= 8;
  }
  return mask;
}

function collectFrameIds(tree: CdpFrameTree, out: string[] = []): string[] {
  out.push(tree.frame.id);
  if (tree.childFrames) {
    for (const child of tree.childFrames) {
      collectFrameIds(child, out);
    }
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CdpController {
  private readonly store: SharedTabStore;
  private readonly pendingRequests = new Map<string, { url: string; method: string }>();

  constructor(store: SharedTabStore) {
    this.store = store;

    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (typeof source.tabId !== "number") return;
      this.handleDebuggerEvent(source.tabId, method, (params ?? {}) as Record<string, unknown>);
    });

    chrome.debugger.onDetach.addListener((source) => {
      if (typeof source.tabId !== "number") return;
      this.store.setDebuggerAttached(source.tabId, false);
    });
  }

  private handleDebuggerEvent(
    tabId: number,
    method: string,
    params: Record<string, unknown>,
  ): void {
    if (!this.store.isShared(tabId)) return;

    if (method === "Page.javascriptDialogOpening") {
      const typeRaw = String(params["type"] ?? "alert");
      const type: DialogInfo["type"] =
        typeRaw === "confirm" || typeRaw === "prompt" || typeRaw === "beforeunload"
          ? typeRaw
          : "alert";
      const defaultPrompt =
        typeof params["defaultPrompt"] === "string" ? params["defaultPrompt"] : undefined;
      const url = typeof params["url"] === "string" ? params["url"] : undefined;
      this.store.setDialog(tabId, {
        type,
        message: String(params["message"] ?? ""),
        ...(defaultPrompt !== undefined ? { defaultPrompt } : {}),
        ...(url !== undefined ? { url } : {}),
      });
      return;
    }

    if (method === "Page.javascriptDialogClosed") {
      this.store.setDialog(tabId, null);
      return;
    }

    if (method === "Page.frameNavigated") {
      const frame = params["frame"] as { parentId?: string } | undefined;
      if (!frame?.parentId) {
        this.store.onNavigation(tabId);
      }
      return;
    }

    if (method === "Runtime.consoleAPICalled") {
      const callType = String(params["type"] ?? "");
      if (callType === "error" || callType === "warning") {
        const args = Array.isArray(params["args"]) ? params["args"] : [];
        const text = args
          .map((arg) => {
            const rec = arg as CdpRemoteObject;
            if (typeof rec.value === "string") return rec.value;
            if (rec.description) return rec.description;
            return rec.value !== undefined ? String(rec.value) : rec.type ?? "";
          })
          .filter(Boolean)
          .join(" ")
          .slice(0, 500);
        if (text) {
          this.store.addConsoleDiagnostic(tabId, {
            level: callType,
            text,
            timestamp: Date.now(),
          });
        }
      }
      return;
    }

    if (method === "Runtime.exceptionThrown") {
      const details = params["exceptionDetails"] as
        | { text?: string; exception?: { description?: string } }
        | undefined;
      const text = (details?.exception?.description ?? details?.text ?? "Uncaught exception").slice(
        0,
        500,
      );
      this.store.addConsoleDiagnostic(tabId, {
        level: "error",
        text,
        timestamp: Date.now(),
      });
      return;
    }

    if (method === "Network.requestWillBeSent") {
      const requestId = typeof params["requestId"] === "string" ? params["requestId"] : "";
      const req = params["request"] as { url?: string; method?: string } | undefined;
      if (requestId && req?.url) {
        this.pendingRequests.set(requestId, {
          url: req.url,
          method: req.method ?? "GET",
        });
        if (this.pendingRequests.size > 400) {
          const firstKey = this.pendingRequests.keys().next().value;
          if (firstKey) this.pendingRequests.delete(firstKey);
        }
      }
      return;
    }

    if (method === "Network.loadingFailed") {
      const requestId = typeof params["requestId"] === "string" ? params["requestId"] : "";
      const meta = this.pendingRequests.get(requestId);
      this.pendingRequests.delete(requestId);
      if (meta && !params["canceled"]) {
        this.store.addNetworkFailure(tabId, {
          url: meta.url.slice(0, 300),
          method: meta.method,
          errorText: String(params["errorText"] ?? "Request failed"),
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (method === "Network.responseReceived") {
      const requestId = typeof params["requestId"] === "string" ? params["requestId"] : "";
      const response = params["response"] as
        | { url?: string; status?: number; statusText?: string }
        | undefined;
      const meta = this.pendingRequests.get(requestId);
      this.pendingRequests.delete(requestId);
      if (response && typeof response.status === "number" && response.status >= 400) {
        this.store.addNetworkFailure(tabId, {
          url: (response.url ?? meta?.url ?? "").slice(0, 300),
          method: meta?.method ?? "GET",
          status: response.status,
          errorText: response.statusText || `HTTP ${response.status}`,
          timestamp: Date.now(),
        });
      }
    }
  }

  private async ensureTabActive(tabId: number): Promise<void> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.active) {
        await chrome.tabs.update(tabId, { active: true });
        await sleep(50);
      }
    } catch {
      // Ignore if tab cannot be activated.
    }
  }

  async ensureAttached(tabId: number): Promise<void> {
    const state = this.store.requireShared(tabId);
    if (state.debuggerAttached) return;

    try {
      await chrome.debugger.attach({ tabId }, "1.3");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("Another debugger is already attached")) {
        throw new Error(`Failed to attach Chrome debugger to tab ${tabId}: ${msg}`);
      }
    }

    this.store.setDebuggerAttached(tabId, true);
    await Promise.allSettled([
      this.send(tabId, "Page.enable"),
      this.send(tabId, "DOM.enable"),
      this.send(tabId, "Accessibility.enable"),
      this.send(tabId, "Runtime.enable"),
      this.send(tabId, "Network.enable"),
    ]);
  }

  async detach(tabId: number): Promise<void> {
    const state = this.store.getTab(tabId);
    if (!state?.debuggerAttached) return;
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Tab may already be closed or detached.
    } finally {
      this.store.setDebuggerAttached(tabId, false);
    }
  }

  async send<T = Record<string, unknown>>(
    tabId: number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const result = await chrome.debugger.sendCommand({ tabId }, method, params);
    return (result ?? {}) as T;
  }

  async getViewport(tabId: number): Promise<ViewportInfo | undefined> {
    const state = this.store.getTab(tabId);
    if (!state?.debuggerAttached) return undefined;
    try {
      const metrics = await this.send<CdpLayoutMetrics>(tabId, "Page.getLayoutMetrics");
      const vp = metrics.cssLayoutViewport ?? metrics.layoutViewport;
      if (vp) {
        return { width: Math.round(vp.clientWidth), height: Math.round(vp.clientHeight) };
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  async buildTabSummary(
    chromeTab: chrome.tabs.Tab,
    profileId: string,
    profileLabel: string,
  ): Promise<SharedTabSummary> {
    const chromeTabId = chromeTab.id ?? -1;
    const state = this.store.requireShared(chromeTabId);
    const viewport = await this.getViewport(chromeTabId);
    return {
      tabId: makeCompositeTabId(profileId, chromeTabId),
      chromeTabId,
      profileId,
      profileLabel,
      owner: state.owner,
      openedByAgent: state.openedByAgent,
      url: chromeTab.url ?? chromeTab.pendingUrl ?? "",
      title: chromeTab.title ?? "",
      loading: chromeTab.status === "loading",
      active: Boolean(chromeTab.active),
      ...(viewport ? { viewport } : {}),
      dialog: state.dialog,
      debuggerAttached: state.debuggerAttached,
      snapshotId: state.snapshotId,
    };
  }

  async navigate(tabId: number, params: NavigateParams): Promise<{ url: string }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);
    const normalizedUrl = normalizeUrlInput(params.url);
    this.store.onNavigation(tabId);

    const waitPromise =
      params.readiness === "none"
        ? Promise.resolve()
        : this.waitForLoadEvent(tabId, params.readiness, params.timeoutMs);

    const navResult = await this.send<{ errorText?: string; loaderId?: string }>(
      tabId,
      "Page.navigate",
      {
        url: normalizedUrl,
      },
    );
    if (navResult.errorText) {
      throw new Error(`Navigation failed: ${navResult.errorText}`);
    }

    if (navResult.loaderId) {
      await waitPromise;
    } else {
      waitPromise.catch(() => {});
    }
    const updatedTab = await chrome.tabs.get(tabId);
    return { url: updatedTab.url ?? normalizedUrl };
  }

  private waitForLoadEvent(
    tabId: number,
    readiness: "load" | "domContentLoaded",
    timeoutMs: number,
  ): Promise<void> {
    const targetMethod =
      readiness === "domContentLoaded" ? "Page.domContentEventFired" : "Page.loadEventFired";

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${readiness}.`));
      }, timeoutMs);

      const onEvent = (
        source: chrome.debugger.Debuggee,
        method: string,
      ): void => {
        if (source.tabId === tabId && method === targetMethod) {
          cleanup();
          resolve();
        }
      };

      const onDetach = (source: chrome.debugger.Debuggee): void => {
        if (source.tabId === tabId) {
          cleanup();
          reject(new Error("Debugger detached during navigation."));
        }
      };

      const cleanup = (): void => {
        clearTimeout(timer);
        chrome.debugger.onEvent.removeListener(onEvent);
        chrome.debugger.onDetach.removeListener(onDetach);
      };

      chrome.debugger.onEvent.addListener(onEvent);
      chrome.debugger.onDetach.addListener(onDetach);
    });
  }

  async snapshot(
    tabId: number,
    profileId: string,
    profileLabel: string,
    options: { readonly includeImage: boolean },
  ): Promise<SnapshotResult> {
    const state = this.store.requireShared(tabId);
    await this.ensureAttached(tabId);

    const allRefs: Record<string, import("../../lib/protocol/ax-tree.js").RefTarget> = {};
    const treeSections: string[] = [];
    let nextRefIndex = 1;
    let truncated = false;
    let omittedLines = 0;

    let frameIds: string[] = [];
    try {
      const frameTreeRes = await this.send<{ frameTree: CdpFrameTree }>(tabId, "Page.getFrameTree");
      frameIds = collectFrameIds(frameTreeRes.frameTree);
    } catch {
      frameIds = [];
    }

    const mainAx = await this.send<{ nodes?: RawAXNode[] }>(tabId, "Accessibility.getFullAXTree");
    const mainBuilt = buildAccessibilitySnapshot(mainAx.nodes ?? [], {
      startingRefIndex: nextRefIndex,
      ...(frameIds[0] !== undefined ? { frameId: frameIds[0] } : {}),
    });
    Object.assign(allRefs, mainBuilt.refs);
    nextRefIndex = mainBuilt.nextRefIndex;
    truncated = mainBuilt.truncated;
    omittedLines = mainBuilt.omittedLines;
    treeSections.push(mainBuilt.tree);

    if (!truncated && frameIds.length > 1) {
      for (const childFrameId of frameIds.slice(1, 6)) {
        try {
          const childAx = await this.send<{ nodes?: RawAXNode[] }>(
            tabId,
            "Accessibility.getFullAXTree",
            { frameId: childFrameId },
          );
          if (!childAx.nodes || childAx.nodes.length === 0) continue;
          const remaining = Math.max(0, 20_000 - treeSections.join("\n").length - 120);
          if (remaining < 300) {
            truncated = true;
            break;
          }
          const childBuilt = buildAccessibilitySnapshot(childAx.nodes, {
            frameId: childFrameId,
            startingRefIndex: nextRefIndex,
            maxChars: remaining,
          });
          if (childBuilt.tree.trim().length > 0) {
            Object.assign(allRefs, childBuilt.refs);
            nextRefIndex = childBuilt.nextRefIndex;
            treeSections.push(`# iframe (${childFrameId})\n${childBuilt.tree}`);
            if (childBuilt.truncated) {
              truncated = true;
              omittedLines += childBuilt.omittedLines;
              break;
            }
          }
        } catch {
          // Cross-origin or detached iframe may reject; skip safely.
        }
      }
    }

    const snapshotId = this.store.recordSnapshot(tabId, allRefs);
    const chromeTab = await chrome.tabs.get(tabId);
    const tabSummary = await this.buildTabSummary(chromeTab, profileId, profileLabel);

    let screenshotBase64: string | undefined;
    let screenshotSize: ViewportInfo | undefined;
    if (options.includeImage) {
      await this.ensureTabActive(tabId);
      const shot = await this.send<{ data?: string }>(tabId, "Page.captureScreenshot", {
        format: "png",
      });
      screenshotBase64 = shot.data;
      screenshotSize = tabSummary.viewport;
    }

    return {
      tab: tabSummary,
      snapshotId,
      accessibilityTree: treeSections.join("\n"),
      refCount: Object.keys(allRefs).length,
      truncated,
      omittedLines,
      diagnostics: {
        consoleErrors: [...state.consoleErrors],
        networkFailures: [...state.networkFailures],
      },
      ...(screenshotBase64 !== undefined ? { screenshotBase64 } : {}),
      ...(screenshotSize !== undefined ? { screenshotSize } : {}),
    };
  }

  private async resolveObjectId(
    tabId: number,
    target: { readonly locator?: string; readonly selector?: string },
  ): Promise<{ readonly objectId: string; readonly backendDOMNodeId?: number }> {
    if (target.locator) {
      const refTarget = this.store.resolveRef(tabId, target.locator);
      const resolved = await this.send<{ object?: CdpRemoteObject }>(tabId, "DOM.resolveNode", {
        backendNodeId: refTarget.backendDOMNodeId,
      });
      if (!resolved.object?.objectId) {
        throw new Error(
          `Element for ${target.locator} is no longer attached to the DOM. Call chrome_snapshot to refresh refs.`,
        );
      }
      return {
        objectId: resolved.object.objectId,
        backendDOMNodeId: refTarget.backendDOMNodeId,
      };
    }

    if (target.selector) {
      const evalRes = await this.send<CdpEvaluateResponse>(tabId, "Runtime.evaluate", {
        expression: `document.querySelector(${JSON.stringify(target.selector)})`,
        returnByValue: false,
      });
      if (!evalRes.result?.objectId) {
        throw new Error(`No element matched selector "${target.selector}".`);
      }
      const desc = await this.send<{ node?: { backendNodeId?: number } }>(
        tabId,
        "DOM.describeNode",
        { objectId: evalRes.result.objectId },
      );
      return {
        objectId: evalRes.result.objectId,
        ...(desc.node?.backendNodeId !== undefined
          ? { backendDOMNodeId: desc.node.backendNodeId }
          : {}),
      };
    }

    throw new Error("Target requires locator ('aria-ref=<ref>') or selector.");
  }

  private async scrollAndGetCenter(tabId: number, objectId: string): Promise<BoxPoint> {
    const res = await this.send<CdpEvaluateResponse>(tabId, "Runtime.callFunctionOn", {
      objectId,
      returnByValue: true,
      functionDeclaration: `function() {
        this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const rect = this.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          width: rect.width,
          height: rect.height
        };
      }`,
    });
    const val = res.result?.value as BoxPoint | undefined;
    if (!val || (val.width === 0 && val.height === 0)) {
      throw new Error("Target element is hidden or has zero layout dimensions.");
    }
    return val;
  }

  private async resolveCoordinates(
    tabId: number,
    params: {
      readonly locator?: string | undefined;
      readonly selector?: string | undefined;
      readonly x?: number | undefined;
      readonly y?: number | undefined;
    },
  ): Promise<{ readonly x: number; readonly y: number; readonly objectId?: string }> {
    if (params.locator || params.selector) {
      const { objectId } = await this.resolveObjectId(tabId, {
        ...(params.locator !== undefined ? { locator: params.locator } : {}),
        ...(params.selector !== undefined ? { selector: params.selector } : {}),
      });
      const box = await this.scrollAndGetCenter(tabId, objectId);
      return { x: box.x, y: box.y, objectId };
    }
    if (typeof params.x === "number" && typeof params.y === "number") {
      return { x: params.x, y: params.y };
    }
    throw new Error("Provide locator ('aria-ref=<ref>'), selector, or both x and y coordinates.");
  }

  private async dispatchClick(
    tabId: number,
    x: number,
    y: number,
    button: "left" | "right" | "middle" = "left",
    clickCount = 1,
    modifiers = 0,
  ): Promise<void> {
    await this.send(tabId, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      modifiers,
    });
    for (let i = 1; i <= clickCount; i += 1) {
      await this.send(tabId, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button,
        clickCount: i,
        modifiers,
      });
      await this.send(tabId, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button,
        clickCount: i,
        modifiers,
      });
    }
  }

  private async dispatchKeyPress(
    tabId: number,
    key: string,
    modifiers?: readonly ModifierKey[],
  ): Promise<void> {
    const mask = modifierBitmask(modifiers);
    const def = KEY_DEFINITIONS[key];
    if (def) {
      await this.send(tabId, "Input.dispatchKeyEvent", {
        type: def.text ? "keyDown" : "rawKeyDown",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
        modifiers: mask,
        ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
      });
      await this.send(tabId, "Input.dispatchKeyEvent", {
        type: "keyUp",
        key: def.key,
        code: def.code,
        windowsVirtualKeyCode: def.keyCode,
        nativeVirtualKeyCode: def.keyCode,
        modifiers: mask,
      });
      return;
    }

    const codePoint = key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0;
    await this.send(tabId, "Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      text: key.length === 1 && mask === 0 ? key : undefined,
      windowsVirtualKeyCode: codePoint,
      modifiers: mask,
    });
    await this.send(tabId, "Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      windowsVirtualKeyCode: codePoint,
      modifiers: mask,
    });
  }

  async act(tabId: number, params: ActParams): Promise<{ ok: true; action: ActParams["action"] }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);
    await this.ensureTabActive(tabId);

    this.store.beginAgentInput(tabId);
    try {
      switch (params.action) {
        case "click": {
          const point = await this.resolveCoordinates(tabId, params);
          await this.dispatchClick(
            tabId,
            point.x,
            point.y,
            params.button ?? "left",
            params.clickCount ?? 1,
            modifierBitmask(params.modifiers),
          );
          break;
        }
        case "hover": {
          const point = await this.resolveCoordinates(tabId, params);
          await this.send(tabId, "Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: point.x,
            y: point.y,
          });
          break;
        }
        case "type": {
          if (typeof params.text !== "string") {
            throw new Error("Action 'type' requires 'text'.");
          }
          if (params.locator || params.selector || (params.x !== undefined && params.y !== undefined)) {
            const point = await this.resolveCoordinates(tabId, params);
            await this.dispatchClick(tabId, point.x, point.y, "left", 1);
            if (params.clear && point.objectId) {
              await this.send(tabId, "Runtime.callFunctionOn", {
                objectId: point.objectId,
                functionDeclaration: `function() {
                  if ("value" in this) {
                    this.focus();
                    this.select?.();
                  }
                }`,
              });
              await this.dispatchKeyPress(tabId, "Backspace");
            }
          } else if (params.clear) {
            await this.dispatchKeyPress(tabId, "a", ["Control"]);
            await this.dispatchKeyPress(tabId, "Backspace");
          }
          if (params.text.length > 0) {
            await this.send(tabId, "Input.insertText", { text: params.text });
          }
          break;
        }
        case "select": {
          if (!params.values || params.values.length === 0) {
            throw new Error("Action 'select' requires non-empty 'values'.");
          }
          const { objectId } = await this.resolveObjectId(tabId, {
            ...(params.locator !== undefined ? { locator: params.locator } : {}),
            ...(params.selector !== undefined ? { selector: params.selector } : {}),
          });
          const res = await this.send<CdpEvaluateResponse>(tabId, "Runtime.callFunctionOn", {
            objectId,
            returnByValue: true,
            arguments: [{ value: params.values }],
            functionDeclaration: `function(wanted) {
              if (this.tagName !== "SELECT") {
                return { ok: false, error: "Target is not a native <select> element." };
              }
              const matched = [];
              for (const opt of Array.from(this.options)) {
                const isMatch = wanted.includes(opt.value) || wanted.includes(opt.text.trim());
                opt.selected = this.multiple ? isMatch : false;
                if (isMatch) matched.push(opt);
              }
              if (!this.multiple && matched[0]) {
                matched[0].selected = true;
              }
              if (matched.length === 0) {
                return { ok: false, error: "No option matched values: " + wanted.join(", ") };
              }
              this.dispatchEvent(new Event("input", { bubbles: true }));
              this.dispatchEvent(new Event("change", { bubbles: true }));
              return { ok: true };
            }`,
          });
          const outcome = res.result?.value as { ok?: boolean; error?: string } | undefined;
          if (!outcome?.ok) {
            throw new Error(outcome?.error ?? "Select failed.");
          }
          break;
        }
        case "drag": {
          if (!params.source || !params.target) {
            throw new Error("Action 'drag' requires both 'source' and 'target' locators.");
          }
          const src = await this.resolveCoordinates(tabId, { locator: params.source });
          const dst = await this.resolveCoordinates(tabId, { locator: params.target });
          await this.send(tabId, "Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: src.x,
            y: src.y,
          });
          await this.send(tabId, "Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: src.x,
            y: src.y,
            button: "left",
            clickCount: 1,
          });
          const steps = 6;
          for (let step = 1; step <= steps; step += 1) {
            const t = step / steps;
            await this.send(tabId, "Input.dispatchMouseEvent", {
              type: "mouseMoved",
              x: src.x + (dst.x - src.x) * t,
              y: src.y + (dst.y - src.y) * t,
              button: "left",
            });
            await sleep(20);
          }
          await this.send(tabId, "Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: dst.x,
            y: dst.y,
            button: "left",
            clickCount: 1,
          });
          break;
        }
        case "upload": {
          if (!params.paths) {
            throw new Error("Action 'upload' requires 'paths' (array of absolute file paths).");
          }
          const resolved = await this.resolveObjectId(tabId, {
            ...(params.locator !== undefined ? { locator: params.locator } : {}),
            ...(params.selector !== undefined ? { selector: params.selector } : {}),
          });
          if (resolved.backendDOMNodeId === undefined) {
            throw new Error("Could not resolve backend DOM node for file input.");
          }
          await this.send(tabId, "DOM.setFileInputFiles", {
            backendNodeId: resolved.backendDOMNodeId,
            files: params.paths,
          });
          break;
        }
        case "press": {
          if (!params.key) {
            throw new Error("Action 'press' requires 'key'.");
          }
          await this.dispatchKeyPress(tabId, params.key, params.modifiers);
          break;
        }
        case "scroll": {
          let x = params.x;
          let y = params.y;
          if (params.locator || params.selector) {
            const point = await this.resolveCoordinates(tabId, params);
            x = point.x;
            y = point.y;
          } else if (x === undefined || y === undefined) {
            const vp = await this.getViewport(tabId);
            x = vp ? vp.width / 2 : 400;
            y = vp ? vp.height / 2 : 300;
          }
          await this.send(tabId, "Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x,
            y,
            deltaX: params.deltaX ?? 0,
            deltaY: params.deltaY ?? 400,
          });
          break;
        }
        default: {
          const _exhaustive: never = params.action;
          throw new Error(`Unhandled action: ${String(_exhaustive)}`);
        }
      }
      return { ok: true, action: params.action };
    } finally {
      this.store.endAgentInput(tabId);
    }
  }

  async waitFor(tabId: number, params: WaitForParams): Promise<{ matched: true; url: string }> {
    this.store.requireShared(tabId);
    await this.ensureAttached(tabId);

    if (!params.locator && !params.selector && !params.text && !params.urlIncludes) {
      throw new Error(
        "chrome_wait_for requires at least one of: locator, selector, text, or urlIncludes.",
      );
    }

    const deadline = Date.now() + params.timeoutMs;
    while (Date.now() <= deadline) {
      const tab = await chrome.tabs.get(tabId);
      const currentUrl = tab.url ?? "";

      let ok = true;
      if (params.urlIncludes && !currentUrl.includes(params.urlIncludes)) {
        ok = false;
      }

      if (ok && params.locator) {
        try {
          await this.resolveObjectId(tabId, { locator: params.locator });
        } catch {
          ok = false;
        }
      }

      if (ok && params.selector) {
        const res = await this.send<CdpEvaluateResponse>(tabId, "Runtime.evaluate", {
          expression: `Boolean(document.querySelector(${JSON.stringify(params.selector)}))`,
          returnByValue: true,
        });
        if (!res.result?.value) ok = false;
      }

      if (ok && params.text) {
        const res = await this.send<CdpEvaluateResponse>(tabId, "Runtime.evaluate", {
          expression: `Boolean(document.body && document.body.innerText.includes(${JSON.stringify(params.text)}))`,
          returnByValue: true,
        });
        if (!res.result?.value) ok = false;
      }

      if (ok) {
        return { matched: true, url: currentUrl };
      }

      await sleep(150);
    }

    throw new Error(`Timed out after ${params.timeoutMs}ms waiting for condition.`);
  }

  async evaluate(tabId: number, params: EvaluateParams): Promise<{ value: unknown }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);

    const res = await this.send<CdpEvaluateResponse>(tabId, "Runtime.evaluate", {
      expression: params.expression,
      awaitPromise: params.awaitPromise,
      returnByValue: true,
    });

    if (res.exceptionDetails) {
      const msg =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        "Evaluation threw an error";
      throw new Error(msg);
    }

    const value = res.result?.value;
    const serialized = JSON.stringify(value ?? null);
    if (serialized.length > EVALUATE_MAX_BYTES) {
      throw new Error(
        `Evaluation result (${serialized.length} chars) exceeds the ${EVALUATE_MAX_BYTES} byte limit. Narrow the returned data.`,
      );
    }
    return { value };
  }

  async dialog(tabId: number, params: DialogParams): Promise<{ handled: true }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);
    await this.send(tabId, "Page.handleJavaScriptDialog", {
      accept: params.accept,
      ...(params.promptText !== undefined ? { promptText: params.promptText } : {}),
    });
    this.store.setDialog(tabId, null);
    return { handled: true };
  }

  async resize(tabId: number, params: ResizeParams): Promise<{ viewport: ViewportInfo | null }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);

    if (params.mode === "fill") {
      await this.send(tabId, "Emulation.clearDeviceMetricsOverride");
      const vp = await this.getViewport(tabId);
      return { viewport: vp ?? null };
    }

    let width: number;
    let height: number;
    if (params.mode === "preset") {
      if (!params.preset) {
        throw new Error("Resize mode 'preset' requires 'preset'.");
      }
      const dims = VIEWPORT_PRESETS[params.preset];
      const landscape = params.orientation === "landscape";
      width = landscape ? dims.height : dims.width;
      height = landscape ? dims.width : dims.height;
    } else {
      if (params.width === undefined || params.height === undefined) {
        throw new Error("Resize mode 'freeform' requires both 'width' and 'height'.");
      }
      width = params.width;
      height = params.height;
    }

    await this.send(tabId, "Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 0,
      mobile: false,
    });
    return { viewport: { width, height } };
  }

  async setAppearance(tabId: number, params: AppearanceParams): Promise<{ colorScheme: string }> {
    this.store.assertCanMutate(tabId);
    await this.ensureAttached(tabId);
    await this.send(tabId, "Emulation.setEmulatedMedia", {
      features: [
        {
          name: "prefers-color-scheme",
          value: params.colorScheme === "system" ? "" : params.colorScheme,
        },
      ],
    });
    return { colorScheme: params.colorScheme };
  }
}
