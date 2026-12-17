import { describe, expect, it } from "vitest";
import { SharedTabStore, TabAccessError } from "../extension/ts/state.js";

describe("SharedTabStore control and ref lifecycle", () => {
  it("rejects unshared tabs and human-controlled mutations", () => {
    const store = new SharedTabStore();

    expect(() => store.requireShared(10)).toThrow(TabAccessError);
    try {
      store.requireShared(10);
    } catch (err) {
      expect((err as TabAccessError).code).toBe("TAB_NOT_SHARED");
    }

    store.shareTab(10, { openedByAgent: false, owner: "agent" });
    expect(store.assertCanMutate(10).owner).toBe("agent");

    store.setOwner(10, "human");
    expect(store.requireShared(10).owner).toBe("human");
    expect(() => store.assertCanMutate(10)).toThrow(TabAccessError);
    try {
      store.assertCanMutate(10);
    } catch (err) {
      expect((err as TabAccessError).code).toBe("TAB_HUMAN_CONTROLLED");
    }
  });

  it("ignores agent-synthesized CDP input during auto-pause window and pauses on real human input", () => {
    const store = new SharedTabStore();
    store.shareTab(7, { openedByAgent: true, owner: "agent" });

    store.beginAgentInput(7);
    expect(store.handleHumanInput(7, true, 1_000)).toBe(false);
    expect(store.getTab(7)?.owner).toBe("agent");

    store.endAgentInput(7, 1_000, 250);
    // Still inside 250ms grace window after CDP event completes.
    expect(store.handleHumanInput(7, true, 1_150)).toBe(false);
    expect(store.getTab(7)?.owner).toBe("agent");

    // Disabled auto-pause setting does not pause.
    expect(store.handleHumanInput(7, false, 1_500)).toBe(false);
    expect(store.getTab(7)?.owner).toBe("agent");

    // Genuine human input after grace window pauses agent and hands control to human.
    expect(store.handleHumanInput(7, true, 1_500)).toBe(true);
    expect(store.getTab(7)?.owner).toBe("human");
  });

  it("invalidates aria-ref handles on navigation, handoff, and fresh snapshots", () => {
    const store = new SharedTabStore();
    store.shareTab(99, { openedByAgent: true, owner: "agent" });
    store.recordSnapshot(99, {
      e1: { ref: "e1", backendDOMNodeId: 500, role: "button", name: "Checkout" },
    });

    expect(store.resolveRef(99, "aria-ref=e1").backendDOMNodeId).toBe(500);

    store.onNavigation(99);
    expect(() => store.resolveRef(99, "aria-ref=e1")).toThrow(/missing or expired/);

    store.recordSnapshot(99, {
      e1: { ref: "e1", backendDOMNodeId: 600, role: "link", name: "Orders" },
    });
    expect(store.resolveRef(99, "e1").backendDOMNodeId).toBe(600);

    store.setOwner(99, "human");
    expect(() => store.resolveRef(99, "aria-ref=e1")).toThrow(/missing or expired/);
  });
});
