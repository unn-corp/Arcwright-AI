import type { RefTarget } from "../../lib/protocol/ax-tree.js";
import type { ControlOwner, Diagnostics, DialogInfo } from "../../lib/protocol/index.js";

export type TabAccessErrorCode = "TAB_NOT_SHARED" | "TAB_HUMAN_CONTROLLED" | "STALE_REF";

export class TabAccessError extends Error {
  readonly code: TabAccessErrorCode;

  constructor(code: TabAccessErrorCode, message: string) {
    super(message);
    this.name = "TabAccessError";
    this.code = code;
  }
}

export interface SharedTabState {
  readonly chromeTabId: number;
  owner: ControlOwner;
  openedByAgent: boolean;
  debuggerAttached: boolean;
  snapshotId: number;
  refs: Record<string, RefTarget>;
  dialog: DialogInfo | null;
  consoleErrors: Diagnostics["consoleErrors"];
  networkFailures: Diagnostics["networkFailures"];
  activeAgentInputCount: number;
  suppressAutoPauseUntil: number;
}

const MAX_DIAGNOSTICS = 50;

export class SharedTabStore {
  private readonly tabs = new Map<number, SharedTabState>();

  shareTab(
    chromeTabId: number,
    options: { readonly openedByAgent: boolean; readonly owner?: ControlOwner },
  ): SharedTabState {
    const existing = this.tabs.get(chromeTabId);
    if (existing) {
      if (options.owner) {
        this.setOwner(chromeTabId, options.owner);
      }
      return existing;
    }

    const record: SharedTabState = {
      chromeTabId,
      owner: options.owner ?? "agent",
      openedByAgent: options.openedByAgent,
      debuggerAttached: false,
      snapshotId: 0,
      refs: {},
      dialog: null,
      consoleErrors: [],
      networkFailures: [],
      activeAgentInputCount: 0,
      suppressAutoPauseUntil: 0,
    };
    this.tabs.set(chromeTabId, record);
    return record;
  }

  unshareTab(chromeTabId: number): boolean {
    return this.tabs.delete(chromeTabId);
  }

  isShared(chromeTabId: number): boolean {
    return this.tabs.has(chromeTabId);
  }

  getTab(chromeTabId: number): SharedTabState | undefined {
    return this.tabs.get(chromeTabId);
  }

  listTabs(): SharedTabState[] {
    return Array.from(this.tabs.values());
  }

  setOwner(chromeTabId: number, owner: ControlOwner): SharedTabState {
    const record = this.requireShared(chromeTabId);
    if (record.owner !== owner) {
      record.owner = owner;
      this.invalidateRefs(record);
    }
    return record;
  }

  setDebuggerAttached(chromeTabId: number, attached: boolean): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.debuggerAttached = attached;
    if (!attached) {
      record.dialog = null;
      this.invalidateRefs(record);
    }
  }

  requireShared(chromeTabId: number): SharedTabState {
    const record = this.tabs.get(chromeTabId);
    if (!record) {
      throw new TabAccessError(
        "TAB_NOT_SHARED",
        `Tab ${chromeTabId} is not shared with Arcwright Chrome Bridge. Share the tab in Chrome or open a new tab with chrome_open.`,
      );
    }
    return record;
  }

  assertCanMutate(chromeTabId: number): SharedTabState {
    const record = this.requireShared(chromeTabId);
    if (record.owner === "human") {
      throw new TabAccessError(
        "TAB_HUMAN_CONTROLLED",
        `Tab ${chromeTabId} is currently controlled by the user. Read-only chrome_snapshot still works; wait for the user to hand control back before acting.`,
      );
    }
    return record;
  }

  beginAgentInput(chromeTabId: number): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.activeAgentInputCount += 1;
  }

  endAgentInput(chromeTabId: number, now: number = Date.now(), graceMs = 250): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.activeAgentInputCount = Math.max(0, record.activeAgentInputCount - 1);
    record.suppressAutoPauseUntil = Math.max(record.suppressAutoPauseUntil, now + graceMs);
  }

  handleHumanInput(
    chromeTabId: number,
    autoPauseEnabled: boolean,
    now: number = Date.now(),
  ): boolean {
    const record = this.tabs.get(chromeTabId);
    if (!record || !autoPauseEnabled) return false;
    if (record.owner !== "agent") return false;
    if (record.activeAgentInputCount > 0 || now < record.suppressAutoPauseUntil) {
      return false;
    }
    record.owner = "human";
    this.invalidateRefs(record);
    return true;
  }

  onNavigation(chromeTabId: number): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    this.invalidateRefs(record);
    record.dialog = null;
    record.consoleErrors = [];
    record.networkFailures = [];
  }

  recordSnapshot(chromeTabId: number, refs: Record<string, RefTarget>): number {
    const record = this.requireShared(chromeTabId);
    record.snapshotId += 1;
    record.refs = { ...refs };
    return record.snapshotId;
  }

  resolveRef(chromeTabId: number, locatorOrRef: string): RefTarget {
    const record = this.requireShared(chromeTabId);
    const refKey = locatorOrRef.startsWith("aria-ref=")
      ? locatorOrRef.slice("aria-ref=".length).trim()
      : locatorOrRef.trim();
    const target = record.refs[refKey];
    if (!target) {
      throw new TabAccessError(
        "STALE_REF",
        `Ref "${refKey}" is missing or expired (refs reset after navigation, handoff, or a newer snapshot). Call chrome_snapshot to refresh refs.`,
      );
    }
    return target;
  }

  setDialog(chromeTabId: number, dialog: DialogInfo | null): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.dialog = dialog;
  }

  addConsoleDiagnostic(
    chromeTabId: number,
    entry: { readonly level: "error" | "warning"; readonly text: string; readonly timestamp: number },
  ): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.consoleErrors.push(entry);
    if (record.consoleErrors.length > MAX_DIAGNOSTICS) {
      record.consoleErrors.splice(0, record.consoleErrors.length - MAX_DIAGNOSTICS);
    }
  }

  addNetworkFailure(
    chromeTabId: number,
    entry: {
      readonly url: string;
      readonly method: string;
      readonly status?: number;
      readonly errorText: string;
      readonly timestamp: number;
    },
  ): void {
    const record = this.tabs.get(chromeTabId);
    if (!record) return;
    record.networkFailures.push(entry);
    if (record.networkFailures.length > MAX_DIAGNOSTICS) {
      record.networkFailures.splice(0, record.networkFailures.length - MAX_DIAGNOSTICS);
    }
  }

  private invalidateRefs(record: SharedTabState): void {
    record.refs = {};
    record.snapshotId += 1;
  }
}
