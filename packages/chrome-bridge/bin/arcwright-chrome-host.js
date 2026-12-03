#!/usr/bin/env node
import { NativeHostBridge } from "../dist/node/bridge/native-host.js";

const bridge = new NativeHostBridge({
  input: process.stdin,
  output: process.stdout,
});

const shutdown = () => {
  bridge.close().finally(() => process.exit(0));
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

bridge.start().catch((err) => {
  process.stderr.write(`arcwright-chrome-host fatal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
