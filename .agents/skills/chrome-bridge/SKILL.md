---
name: chrome-bridge
description: Set up, troubleshoot, or operate real Chrome tabs through the arcwright-chrome-bridge MCP server (chrome_* tools) when a task requires real Chrome sessions, passkeys, Google Password Manager, or extensions.
---

# Arcwright Chrome Bridge

Use `arcwright-chrome-bridge` (`chrome_*` tools) when browser automation needs the user's real Chrome profile, passkeys, password manager, or existing signed-in sessions. Fall back to an embedded preview browser only when Chrome Bridge is unavailable or real Chrome auth is unnecessary.

## First-Time Machine Setup

1. Build the package and install the rootless Native Messaging host (Linux/macOS):
   ```bash
   cd <arcwright-ai-repo>/packages/chrome-bridge
   pnpm install
   pnpm run install:chrome
   ```
   This builds `dist/node` and `dist/extension`, writes `~/.local/share/arcwright-chrome-bridge/native-host.sh`, and registers `com.arcwright.chrome_bridge.json` in Chrome's `NativeMessagingHosts/` directory for pinned extension ID `ekcglkjkbmljbnfmbjpdppbffljklekg`.
2. Load the unpacked extension in each Chrome profile you want to bridge:
   - Open `chrome://extensions` and enable **Developer mode**.
   - Click **Load unpacked** and select `<arcwright-ai-repo>/packages/chrome-bridge/dist/extension`.
   - Pin **Arcwright Shared Browser**, open its popup, verify **Bridge Connected**, and optionally set a **Profile Label** (e.g. `Personal`, `Work`).
3. Register the stdio MCP server in your agent host:
   - **T3 Code:** call `t3_mcp_server_update` with `name: "arcwright-chrome-bridge"`, `command: "/usr/bin/node"`, `args: ["<arcwright-ai-repo>/packages/chrome-bridge/bin/arcwright-chrome-mcp.js"]`, `enabled: true` (omit `projectId` for global access).
   - **Other MCP hosts (Claude Code, Codex, Cursor):** add a stdio MCP server entry running `node <arcwright-ai-repo>/packages/chrome-bridge/bin/arcwright-chrome-mcp.js`.
4. Verify with `chrome_status` that `connected: true` and the expected Chrome profile(s) appear.

## Operating Rules

- **Explicit opt-in:** Start with `chrome_status`. Existing Chrome tabs remain invisible unless the user shares them from the popup or drags them into the `T3 Shared` Chrome Tab Group. Use `chrome_open` to open a new shared tab inside `T3 Shared`.
- **Respect human handoff:** Clicking or typing in a shared tab auto-pauses agent writes (`owner: "human"`). While paused, read-only `chrome_status` and `chrome_snapshot` still work; do not retry mutating tools (`chrome_act`, `chrome_navigate`, `chrome_evaluate`, `chrome_dialog`, `chrome_resize`, `chrome_set_appearance`, `chrome_close`) until the user clicks **Hand Back**.
- **Snapshot refs:** Prefer `locator: "aria-ref=<ref>"` from `chrome_snapshot` over raw coordinates. Refs expire on navigation, handoff, or a newer snapshot.
- **Polite pacing and interaction hygiene:** Do not run tight scripted loops (rapid-fire page navigations or batch `chrome_evaluate` `.click()` loops across dozens of pages) that trigger site rate limits. Prefer normal `chrome_act` clicks and scrolls, keep a calm pace (several seconds between navigations and actions, working in small batches), reuse cached local files to minimize page loads, and use multi-item views instead of opening dozens of individual item pages in a row.
- **Auth, gates, and purchasing guardrails:** Never bypass logins, passkeys, 2FA, CAPTCHAs, or access-restriction notices; stop immediately and let the user take control directly in Chrome. Never place orders, click Buy Now, or submit checkout/payment unless the user explicitly approves the exact cart and total.
- **Cleanup:** Close temporary tabs you opened via `chrome_close` when finished unless the user is actively using them.

## Troubleshooting

- **`connected: false` in `chrome_status`:** Confirm Chrome is open with the extension enabled, open the extension popup to trigger reconnect, and check `/run/user/$(id -u)/arcwright-chrome-bridge/*.sock` (or `$XDG_RUNTIME_DIR/arcwright-chrome-bridge/`).
- **After pulling updates:** Run `pnpm run build` inside `packages/chrome-bridge` and click **Reload** on **Arcwright Shared Browser** in `chrome://extensions`.
- See `docs/chrome-bridge.md` and `packages/chrome-bridge/README.md` in the Arcwright-AI repository for architecture and full tool reference.
