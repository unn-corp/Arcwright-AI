# Arcwright Chrome Bridge

Arcwright Chrome Bridge lets Arcwright and T3 Code agents operate explicitly shared tabs in real Google Chrome with the same accessibility-tree snapshot and human-handoff workflow as T3's built-in preview browser, while keeping your Chrome passkeys, Google Password Manager, extensions, and signed-in sessions intact.

## How It Works

1. **Manifest V3 Extension (`dist/extension`)**: Tracks explicitly shared tabs in a dedicated `T3 Shared` Chrome Tab Group, attaches `chrome.debugger` (CDP) only to shared tabs, builds ref-addressed accessibility snapshots, and renders an in-page status pill (`Take Control` / `Hand Back` / `Stop`).
2. **Native Messaging Host (`bin/arcwright-chrome-host.js`)**: Launched directly by Chrome per profile. Exposes a private `0600` Unix domain socket under `$XDG_RUNTIME_DIR/arcwright-chrome-bridge/` with zero open TCP ports.
3. **Local Stdio MCP Server (`bin/arcwright-chrome-mcp.js`)**: Registered in T3 Code (or any MCP host). Discovers all connected Chrome profiles and exposes `chrome_*` tools mirroring T3's `preview_*` surface.

## Safety & Control Model

- **Explicit opt-in**: Existing tabs are invisible to agents unless you click **Share Current Tab** in the popup or drag a tab into the `T3 Shared` group. Dragging a tab out immediately unshares it and detaches the debugger.
- **Agent-opened tabs**: `chrome_open` opens new tabs directly inside the `T3 Shared` group.
- **Human control handoff + auto-pause**: Clicking or typing in a shared tab automatically pauses agent writes (configurable in the popup). While paused (`owner: "human"`), read-only `chrome_status` and `chrome_snapshot` still work, while all mutating calls (`chrome_act`, `chrome_navigate`, `chrome_evaluate`, `chrome_dialog`, `chrome_resize`, `chrome_set_appearance`, `chrome_close`) are refused until you click **Hand Back**.
- **Ephemeral refs**: `aria-ref=eN` handles invalidate on navigation, handoff, or a fresh snapshot.

## Setup

```bash
cd packages/chrome-bridge
pnpm install
pnpm run install:chrome
```

Then load the unpacked extension in Chrome:

1. Open `chrome://extensions`
2. Turn on **Developer mode**
3. Click **Load unpacked** and select `packages/chrome-bridge/dist/extension`
4. Pin the **Arcwright Shared Browser** icon and verify the popup shows **Bridge Connected**

## MCP Tools

- `chrome_status`: List connected Chrome profiles, shared tabs, ownership state, dialogs, and viewports.
- `chrome_open`: Open or reuse an agent-owned tab inside Chrome's `T3 Shared` group.
- `chrome_navigate`: Navigate an agent-owned shared tab with readiness waiting.
- `chrome_snapshot`: Capture accessibility tree (`aria-ref=<ref>`), diagnostics, and optional screenshot (`includeImage` / `save`).
- `chrome_act`: Perform `click`, `type`, `hover`, `select`, `drag`, `upload`, `press`, or `scroll`.
- `chrome_wait_for`: Wait for locator, CSS selector, case-sensitive text, or URL substring.
- `chrome_evaluate`: Run JavaScript in an agent-owned tab (64 KB result limit).
- `chrome_dialog`: Accept or dismiss an active JavaScript dialog.
- `chrome_resize`: Resize viewport (`fill`, `freeform`, or device `preset`).
- `chrome_set_appearance`: Override `prefers-color-scheme` (`system`, `light`, `dark`).
- `chrome_close`: Close an agent-opened shared tab.
