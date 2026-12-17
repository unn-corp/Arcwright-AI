import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BridgeClient } from "../bridge/client.js";
import { registerChromeBridgeTools } from "./tools.js";

export interface ChromeBridgeServerOptions {
  readonly socketDir?: string;
}

export function createChromeBridgeServer(options: ChromeBridgeServerOptions = {}): McpServer {
  const server = new McpServer({
    name: "arcwright-chrome-bridge",
    version: "0.1.0",
  });

  const client = new BridgeClient({
    ...(options.socketDir !== undefined ? { socketDir: options.socketDir } : {}),
  });
  registerChromeBridgeTools(server, client);
  return server;
}

export async function runStdioMcpServer(options: ChromeBridgeServerOptions = {}): Promise<void> {
  const server = createChromeBridgeServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
