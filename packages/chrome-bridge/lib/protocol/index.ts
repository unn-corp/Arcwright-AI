import { z } from "zod";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, VIEWPORT_PRESETS, type ViewportPresetName } from "./constants.js";

export const ControlOwnerSchema = z.enum(["agent", "human"]);
export type ControlOwner = z.infer<typeof ControlOwnerSchema>;

export const DialogInfoSchema = z.object({
  type: z.enum(["alert", "confirm", "prompt", "beforeunload"]),
  message: z.string(),
  defaultPrompt: z.string().optional(),
  url: z.string().optional(),
});
export type DialogInfo = z.infer<typeof DialogInfoSchema>;

export const ViewportInfoSchema = z.object({
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});
export type ViewportInfo = z.infer<typeof ViewportInfoSchema>;

export const ProfileInfoSchema = z.object({
  profileId: z.string().min(1),
  label: z.string().min(1),
  connected: z.boolean(),
  sharedTabCount: z.number().int().nonnegative(),
});
export type ProfileInfo = z.infer<typeof ProfileInfoSchema>;

export const SharedTabSummarySchema = z.object({
  tabId: z.string().min(1),
  chromeTabId: z.number().int().nonnegative(),
  profileId: z.string().min(1),
  profileLabel: z.string().min(1),
  owner: ControlOwnerSchema,
  openedByAgent: z.boolean(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  active: z.boolean(),
  viewport: ViewportInfoSchema.optional(),
  dialog: DialogInfoSchema.nullable(),
  debuggerAttached: z.boolean(),
  snapshotId: z.number().int().nonnegative(),
});
export type SharedTabSummary = z.infer<typeof SharedTabSummarySchema>;

export const DiagnosticsSchema = z.object({
  consoleErrors: z.array(
    z.object({
      level: z.enum(["error", "warning"]),
      text: z.string(),
      timestamp: z.number(),
    }),
  ),
  networkFailures: z.array(
    z.object({
      url: z.string(),
      method: z.string(),
      status: z.number().int().optional(),
      errorText: z.string(),
      timestamp: z.number(),
    }),
  ),
});
export type Diagnostics = z.infer<typeof DiagnosticsSchema>;

export const StatusResultSchema = z.object({
  connected: z.boolean(),
  profiles: z.array(ProfileInfoSchema),
  tabs: z.array(SharedTabSummarySchema),
  selectedTab: SharedTabSummarySchema.nullable(),
});
export type StatusResult = z.infer<typeof StatusResultSchema>;

export const SnapshotResultSchema = z.object({
  tab: SharedTabSummarySchema,
  snapshotId: z.number().int().nonnegative(),
  accessibilityTree: z.string(),
  refCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  omittedLines: z.number().int().nonnegative(),
  diagnostics: DiagnosticsSchema,
  screenshotBase64: z.string().optional(),
  screenshotSize: ViewportInfoSchema.optional(),
  screenshotPath: z.string().optional(),
});
export type SnapshotResult = z.infer<typeof SnapshotResultSchema>;

export const OpenParamsSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  profileId: z.string().min(1).optional(),
  active: z.boolean().optional(),
  reuseExistingTab: z.boolean().optional(),
  tabId: z.string().min(1).optional(),
});
export type OpenParams = z.infer<typeof OpenParamsSchema>;

export const NavigateParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  url: z.string().min(1).max(2048),
  readiness: z.enum(["load", "domContentLoaded", "none"]).default("load"),
  timeoutMs: z.number().int().positive().max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
});
export type NavigateParams = z.infer<typeof NavigateParamsSchema>;

export const SnapshotParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  includeImage: z.boolean().default(false),
  save: z.boolean().default(false),
});
export type SnapshotParams = z.infer<typeof SnapshotParamsSchema>;

export const ModifierKeySchema = z.enum(["Alt", "Control", "Meta", "Shift"]);
export type ModifierKey = z.infer<typeof ModifierKeySchema>;

export const ActActionSchema = z.enum([
  "click",
  "type",
  "hover",
  "select",
  "drag",
  "upload",
  "press",
  "scroll",
]);
export type ActAction = z.infer<typeof ActActionSchema>;

export const ActParamsSchema = z.object({
  action: ActActionSchema,
  tabId: z.string().min(1).optional(),
  locator: z.string().min(1).optional(),
  selector: z.string().min(1).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  button: z.enum(["left", "right", "middle"]).optional(),
  clickCount: z.number().int().min(1).max(3).optional(),
  text: z.string().optional(),
  clear: z.boolean().optional(),
  values: z.array(z.string()).optional(),
  source: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  paths: z.array(z.string().min(1)).optional(),
  key: z.string().min(1).optional(),
  modifiers: z.array(ModifierKeySchema).optional(),
  deltaX: z.number().optional(),
  deltaY: z.number().optional(),
  timeoutMs: z.number().int().positive().max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
});
export type ActParams = z.infer<typeof ActParamsSchema>;

export const WaitForParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  locator: z.string().min(1).optional(),
  selector: z.string().min(1).optional(),
  text: z.string().min(1).optional(),
  urlIncludes: z.string().min(1).optional(),
  timeoutMs: z.number().int().positive().max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
});
export type WaitForParams = z.infer<typeof WaitForParamsSchema>;

export const EvaluateParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  expression: z.string().min(1).max(64_000),
  awaitPromise: z.boolean().default(true),
});
export type EvaluateParams = z.infer<typeof EvaluateParamsSchema>;

export const DialogParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  accept: z.boolean(),
  promptText: z.string().optional(),
});
export type DialogParams = z.infer<typeof DialogParamsSchema>;

const PRESET_NAMES = Object.keys(VIEWPORT_PRESETS) as [ViewportPresetName, ...ViewportPresetName[]];

export const ResizeParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  mode: z.enum(["fill", "freeform", "preset"]),
  width: z.number().int().min(240).max(3840).optional(),
  height: z.number().int().min(240).max(3840).optional(),
  preset: z.enum(PRESET_NAMES).optional(),
  orientation: z.enum(["portrait", "landscape"]).optional(),
});
export type ResizeParams = z.infer<typeof ResizeParamsSchema>;

export const AppearanceParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
  colorScheme: z.enum(["system", "light", "dark"]),
});
export type AppearanceParams = z.infer<typeof AppearanceParamsSchema>;

export const CloseParamsSchema = z.object({
  tabId: z.string().min(1),
});
export type CloseParams = z.infer<typeof CloseParamsSchema>;

export const StatusParamsSchema = z.object({
  tabId: z.string().min(1).optional(),
});
export type StatusParams = z.infer<typeof StatusParamsSchema>;

export type BridgeMethod =
  | "ping"
  | "status"
  | "open"
  | "navigate"
  | "snapshot"
  | "act"
  | "wait_for"
  | "evaluate"
  | "dialog"
  | "resize"
  | "set_appearance"
  | "close";

export interface BridgeRequest {
  readonly id: string;
  readonly method: BridgeMethod;
  readonly params?: Record<string, unknown>;
}

export type BridgeResponse =
  | {
      readonly id: string;
      readonly ok: true;
      readonly result: unknown;
    }
  | {
      readonly id: string;
      readonly ok: false;
      readonly error: {
        readonly code: string;
        readonly message: string;
      };
    };

export function makeCompositeTabId(profileId: string, chromeTabId: number): string {
  return `${profileId}:${chromeTabId}`;
}

export function parseCompositeTabId(
  tabId: string,
): { readonly profileId: string | null; readonly chromeTabId: number } | null {
  const trimmed = tabId.trim();
  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx > 0) {
    const profileId = trimmed.slice(0, colonIdx);
    const numPart = trimmed.slice(colonIdx + 1);
    if (/^\d+$/.test(numPart)) {
      return { profileId, chromeTabId: Number(numPart) };
    }
    return null;
  }
  if (/^\d+$/.test(trimmed)) {
    return { profileId: null, chromeTabId: Number(trimmed) };
  }
  return null;
}

export function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?(?:\/|$)/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  throw new Error(`Unsupported URL "${raw}". Pass an absolute http(s) URL or bare host.`);
}

export function isBridgeResponse(value: unknown): value is BridgeResponse {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record["id"] !== "string" || typeof record["ok"] !== "boolean") return false;
  if (record["ok"] === true) {
    return "result" in record;
  }
  const err = record["error"];
  return (
    typeof err === "object" &&
    err !== null &&
    typeof (err as Record<string, unknown>)["code"] === "string" &&
    typeof (err as Record<string, unknown>)["message"] === "string"
  );
}

export function isBridgeRequest(value: unknown): value is BridgeRequest {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record["id"] === "string" && typeof record["method"] === "string";
}
