import { describe, expect, it } from "vitest";
import { buildAccessibilitySnapshot, type RawAXNode } from "../lib/protocol/ax-tree.js";

describe("buildAccessibilitySnapshot", () => {
  it("prunes ignored/generic wrappers, assigns sequential refs, and deduplicates button text", () => {
    const nodes: RawAXNode[] = [
      {
        nodeId: "1",
        role: { type: "role", value: "RootWebArea" },
        name: { type: "computedString", value: "Amazon Cart" },
        childIds: ["2", "6"],
        backendDOMNodeId: 10,
      },
      {
        nodeId: "2",
        role: { type: "role", value: "generic" },
        childIds: ["3", "4"],
      },
      {
        nodeId: "3",
        ignored: true,
        role: { type: "role", value: "generic" },
        childIds: ["5"],
      },
      {
        nodeId: "4",
        role: { type: "role", value: "textbox" },
        name: { type: "computedString", value: "Search" },
        value: { type: "string", value: "organic eggs" },
        properties: [{ name: "focused", value: { type: "boolean", value: true } }],
        backendDOMNodeId: 44,
      },
      {
        nodeId: "5",
        role: { type: "role", value: "button" },
        name: { type: "computedString", value: "Add to Cart" },
        childIds: ["5a"],
        backendDOMNodeId: 55,
      },
      {
        nodeId: "5a",
        role: { type: "role", value: "StaticText" },
        name: { type: "computedString", value: "Add to Cart" },
      },
      {
        nodeId: "6",
        role: { type: "role", value: "StaticText" },
        name: { type: "computedString", value: "Subtotal: $18.49" },
      },
    ];

    const result = buildAccessibilitySnapshot(nodes, { frameId: "frame-main" });

    expect(result.truncated).toBe(false);
    expect(result.refCount).toBe(3);
    expect(result.refs["e2"]).toEqual({
      ref: "e2",
      backendDOMNodeId: 55,
      frameId: "frame-main",
      role: "button",
      name: "Add to Cart",
    });
    expect(result.refs["e3"]).toEqual({
      ref: "e3",
      backendDOMNodeId: 44,
      frameId: "frame-main",
      role: "textbox",
      name: "Search",
    });
    expect(result.tree).toContain('- button "Add to Cart" [ref=e2]');
    expect(result.tree).toContain('- textbox "Search" value="organic eggs" [focused] [ref=e3]');
    expect(result.tree).toContain('- text: "Subtotal: $18.49"');
    // StaticText identical to its parent button name must not be duplicated.
    expect(result.tree).not.toContain('- text: "Add to Cart"');
  });

  it("truncates cleanly near maxChars and reports omitted lines", () => {
    const nodes: RawAXNode[] = [
      {
        nodeId: "root",
        role: { type: "role", value: "RootWebArea" },
        name: { type: "computedString", value: "Long Page" },
        childIds: Array.from({ length: 40 }, (_, i) => `b${i}`),
      },
      ...Array.from(
        { length: 40 },
        (_, i): RawAXNode => ({
          nodeId: `b${i}`,
          role: { type: "role", value: "button" },
          name: { type: "computedString", value: `Product Item Number ${i}` },
          backendDOMNodeId: 100 + i,
        }),
      ),
    ];

    const result = buildAccessibilitySnapshot(nodes, { maxChars: 240 });
    expect(result.truncated).toBe(true);
    expect(result.omittedLines).toBeGreaterThan(0);
    expect(result.tree).toContain("lines truncated");
  });
});
