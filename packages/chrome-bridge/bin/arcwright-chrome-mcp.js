#!/usr/bin/env node
import { runStdioMcpServer } from "../dist/node/mcp/server.js";

runStdioMcpServer().catch((err) => {
  process.stderr.write(`arcwright-chrome-mcp fatal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
