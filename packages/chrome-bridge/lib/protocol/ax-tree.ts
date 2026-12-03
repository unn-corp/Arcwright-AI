import { SNAPSHOT_MAX_CHARS } from "./constants.js";

export interface RawAXValue {
  readonly type: string;
  readonly value?: unknown;
}

export interface RawAXProperty {
  readonly name: string;
  readonly value: RawAXValue;
}

export interface RawAXNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: RawAXValue;
  readonly name?: RawAXValue;
  readonly value?: RawAXValue;
  readonly description?: RawAXValue;
  readonly properties?: readonly RawAXProperty[];
  readonly childIds?: readonly string[];
  readonly backendDOMNodeId?: number;
  readonly frameId?: string;
}

export interface RefTarget {
  readonly ref: string;
  readonly backendDOMNodeId: number;
  readonly frameId?: string;
  readonly role: string;
  readonly name: string;
}

export interface AXTreeBuildOptions {
  readonly maxChars?: number;
  readonly frameId?: string;
  readonly startingRefIndex?: number;
}

export interface AXTreeBuildOutput {
  readonly tree: string;
  readonly refs: Record<string, RefTarget>;
  readonly refCount: number;
  readonly nextRefIndex: number;
  readonly truncated: boolean;
  readonly omittedLines: number;
}

const INTERACTIVE_ROLES = new Set<string>([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "option",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "treeitem",
  "gridcell",
  "row",
]);

const STRUCTURAL_NAMED_ROLES = new Set<string>([
  "RootWebArea",
  "WebArea",
  "document",
  "banner",
  "navigation",
  "main",
  "complementary",
  "contentinfo",
  "region",
  "search",
  "form",
  "dialog",
  "alertdialog",
  "alert",
  "status",
  "heading",
  "img",
  "table",
  "list",
  "listitem",
  "article",
  "Iframe",
  "iframe",
]);

const SKIP_WRAPPER_ROLES = new Set<string>([
  "none",
  "presentation",
  "generic",
  "GenericContainer",
  "LayoutTable",
  "LayoutTableRow",
  "LayoutTableCell",
  "InlineTextBox",
  "LineBreak",
]);

const RELEVANT_PROPERTIES = new Set<string>([
  "checked",
  "selected",
  "expanded",
  "pressed",
  "disabled",
  "required",
  "readonly",
  "focused",
  "level",
  "invalid",
  "placeholder",
  "url",
]);

function stringifyAXValue(val: RawAXValue | undefined): string {
  if (!val || val.value === undefined || val.value === null) return "";
  if (typeof val.value === "string") return val.value.replace(/\s+/g, " ").trim();
  if (typeof val.value === "number" || typeof val.value === "boolean") return String(val.value);
  return "";
}

function escapeLabel(text: string, maxLen = 200): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const clipped = cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
  return JSON.stringify(clipped);
}

function formatProperties(node: RawAXNode): string[] {
  const flags: string[] = [];
  if (!node.properties) return flags;
  for (const prop of node.properties) {
    if (!RELEVANT_PROPERTIES.has(prop.name)) continue;
    const raw = prop.value.value;
    if (
      raw === undefined ||
      raw === null ||
      raw === false ||
      raw === "" ||
      raw === "false" ||
      raw === "none"
    ) {
      continue;
    }
    if (prop.name === "level" && typeof raw === "number") {
      flags.push(`level=${raw}`);
    } else if (prop.name === "url" && typeof raw === "string") {
      flags.push(`url=${escapeLabel(raw, 120)}`);
    } else if (prop.name === "placeholder" && typeof raw === "string") {
      flags.push(`placeholder=${escapeLabel(raw, 80)}`);
    } else if (raw === true) {
      flags.push(prop.name);
    } else if (typeof raw === "string" || typeof raw === "number") {
      flags.push(`${prop.name}=${String(raw)}`);
    }
  }
  return flags;
}

export function buildAccessibilitySnapshot(
  nodes: readonly RawAXNode[],
  options: AXTreeBuildOptions = {},
): AXTreeBuildOutput {
  const maxChars = options.maxChars ?? SNAPSHOT_MAX_CHARS;
  const nodeMap = new Map<string, RawAXNode>();
  const childSet = new Set<string>();

  for (const node of nodes) {
    nodeMap.set(node.nodeId, node);
    if (node.childIds) {
      for (const cid of node.childIds) {
        childSet.add(cid);
      }
    }
  }

  const roots = nodes.filter((n) => !childSet.has(n.nodeId));
  const refs: Record<string, RefTarget> = {};
  let refCounter = options.startingRefIndex ?? 1;
  const lines: string[] = [];

  const visit = (nodeId: string, depth: number, parentName: string): void => {
    const node = nodeMap.get(nodeId);
    if (!node) return;

    const role = stringifyAXValue(node.role) || "unknown";
    const name = stringifyAXValue(node.name);
    const value = stringifyAXValue(node.value);
    const children = node.childIds ?? [];

    if (node.ignored || SKIP_WRAPPER_ROLES.has(role)) {
      for (const cid of children) {
        visit(cid, depth, parentName);
      }
      return;
    }

    if (role === "StaticText") {
      if (name && name !== parentName) {
        lines.push(`${"  ".repeat(depth)}- text: ${escapeLabel(name, 260)}`);
      }
      return;
    }

    const isInteractive = INTERACTIVE_ROLES.has(role);
    const isStructural = STRUCTURAL_NAMED_ROLES.has(role);

    if (!isInteractive && !isStructural && !name && !value) {
      for (const cid of children) {
        visit(cid, depth, parentName);
      }
      return;
    }

    const attrs = formatProperties(node);
    const shouldAssignRef =
      typeof node.backendDOMNodeId === "number" &&
      node.backendDOMNodeId > 0 &&
      (isInteractive || (isStructural && (Boolean(name) || role === "form" || role === "dialog" || role === "alertdialog")));

    let refToken = "";
    if (shouldAssignRef && typeof node.backendDOMNodeId === "number") {
      const ref = `e${refCounter++}`;
      const frameId = node.frameId ?? options.frameId;
      refs[ref] =
        frameId !== undefined
          ? {
              ref,
              backendDOMNodeId: node.backendDOMNodeId,
              frameId,
              role,
              name,
            }
          : {
              ref,
              backendDOMNodeId: node.backendDOMNodeId,
              role,
              name,
            };
      refToken = ` [ref=${ref}]`;
    }

    const parts: string[] = [`${"  ".repeat(depth)}- ${role}`];
    if (name) {
      parts.push(escapeLabel(name));
    }
    if (value && value !== name) {
      parts.push(`value=${escapeLabel(value, 160)}`);
    }
    if (attrs.length > 0) {
      parts.push(`[${attrs.join(", ")}]`);
    }

    const line = `${parts.join(" ")}${refToken}`;
    lines.push(line);

    const nextParentName = name || parentName;
    for (const cid of children) {
      visit(cid, depth + 1, nextParentName);
    }
  };

  for (const root of roots) {
    visit(root.nodeId, 0, "");
  }

  let totalChars = 0;
  const keptLines: string[] = [];
  let truncated = false;

  for (const line of lines) {
    const addition = keptLines.length === 0 ? line.length : line.length + 1;
    if (totalChars + addition > maxChars) {
      truncated = true;
      break;
    }
    keptLines.push(line);
    totalChars += addition;
  }

  const omittedLines = lines.length - keptLines.length;
  const tree = truncated
    ? `${keptLines.join("\n")}\n... (${omittedLines} lines truncated; use chrome_evaluate on an agent-owned tab for more)`
    : keptLines.join("\n");

  return {
    tree,
    refs,
    refCount: Object.keys(refs).length,
    nextRefIndex: refCounter,
    truncated,
    omittedLines,
  };
}
