# Arcwright Chrome Bridge Setup & Agent Guide

Arcwright Chrome Bridge (`packages/chrome-bridge/`) gives AI coding agents the same accessibility-tree snapshot and human-handoff workflow as T3 Code's built-in preview browser, running directly on explicitly shared tabs inside real Google Chrome. This preserves Google Password Manager, passkeys, extensions, and existing logins without opening any local TCP ports.

## Architecture

1. **Manifest V3 Chrome Extension (`packages/chrome-bridge/dist/extension`)**:
   - Tracks only opted-in tabs inside Chrome's `T3 Shared` tab group (or tabs opened via `chrome_open`).
   - Attaches `chrome.debugger` (CDP) only to shared tabs to build ref-addressed accessibility trees (`aria-ref=eN`), run trusted mouse/keyboard actions, capture screenshots, and collect console/network diagnostics.
   - Injects a Shadow DOM status pill (`aria-hidden="true"`) with one-click **Take Control**, **Hand Back**, and **Stop** controls, plus automatic pause on real human mouse/keyboard input.
   - Uses a pinned RSA public key in `manifest.json` so unpacked loads always keep Extension ID `ekcglkjkbmljbnfmbjpdppbffljklekg`.
2. **Native Messaging Host (`bin/arcwright-chrome-host.js`)**:
   - Spawned automatically by Chrome per profile via `com.arcwright.chrome_bridge`.
   - Opens a private `0600` Unix domain socket under `$XDG_RUNTIME_DIR/arcwright-chrome-bridge/` (falling back to `/run/user/<uid>/arcwright-chrome-bridge/` on Linux when MCP hosts scrub `XDG_RUNTIME_DIR`).
3. **Local Stdio MCP Server (`bin/arcwright-chrome-mcp.js`)**:
   - Aggregates all connected Chrome profiles and exposes 11 `chrome_*` tools mirroring T3 Code's `preview_*` surface.

## Setup (Linux & macOS)

### 1. Build and install the Native Messaging host

```bash
cd packages/chrome-bridge
pnpm install
pnpm run install:chrome
```

This runs rootless (no `sudo` required) and installs:

- `~/.local/share/arcwright-chrome-bridge/native-host.sh`
- `~/.config/google-chrome/NativeMessagingHosts/com.arcwright.chrome_bridge.json` (or `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` on macOS, plus Chromium/Brave if present)

### 2. Load the unpacked Chrome extension

1. Open `chrome://extensions` in the Chrome profile(s) you want to bridge.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `packages/chrome-bridge/dist/extension`.
4. Pin **Arcwright Shared Browser**, open the popup, confirm **Bridge Connected**, and optionally set a **Profile Label** (useful when multiple Chrome profiles are open at once).

### 3. Register the MCP server in your agent host

- **T3 Code (recommended, global):** Call `t3_mcp_server_update` (without `projectId`):
  ```json
  {
    "name": "arcwright-chrome-bridge",
    "server": {
      "enabled": true,
      "command": "/usr/bin/node",
      "args": ["/absolute/path/to/Arcwright-AI/packages/chrome-bridge/bin/arcwright-chrome-mcp.js"]
    }
  }
  ```
- **Claude Code / Codex / other stdio MCP clients:** Add a stdio server entry pointing to `node /absolute/path/to/Arcwright-AI/packages/chrome-bridge/bin/arcwright-chrome-mcp.js`.

### 4. Verify live connection

Run `chrome_status` from your agent (or inspect `/run/user/$(id -u)/arcwright-chrome-bridge/*.sock`). You should see `"connected": true` along with each connected Chrome profile.

## Agent Usage Guidance

- Use the installed `chrome-bridge` skill (`.agents/skills/chrome-bridge/SKILL.md`) for day-to-day agent operation and safety rules.
- Call `chrome_status` before opening new tabs so you reuse existing shared tabs when appropriate.
- When the user needs to sign in, use a passkey, solve a CAPTCHA, or review checkout, let them click or type directly in Chrome (auto-pause switches the tab to `owner: "human"`). Read-only `chrome_snapshot` still works while paused; wait for **Hand Back** before issuing actions.
- Keep browsing polite and human-paced: avoid tight scripted navigation or `chrome_evaluate` batch-click loops across dozens of pages, prefer normal `chrome_act` interactions with several seconds between page loads, work in small batches, and stop immediately if a site displays a rate-limit or access-restriction notice.
- Cart-building and read-only research are default stopping points; never submit orders or payment without explicit user approval.

## Updating After Code Changes

```bash
cd packages/chrome-bridge
pnpm test && pnpm run typecheck && pnpm run build
```

Then click **Reload** on **Arcwright Shared Browser** in `chrome://extensions`.
