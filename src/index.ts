import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { NeviwebClient } from "./neviweb-client.js";
import { registerTools } from "./tools.js";

const server = new McpServer({
  name: "neviweb-mcp",
  version: "1.0.0",
});

const client = new NeviwebClient();
registerTools(server, client);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
