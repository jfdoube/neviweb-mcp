# neviweb-mcp

An MCP (Model Context Protocol) server for the [Neviweb](https://neviweb.com) smart home API. Exposes read/write operations as MCP tools over **stdio**, so Cursor and other MCP clients can control Sinopé/Neviweb devices.

> **Disclaimer:** Neviweb does not publish a public API for end users. This server uses a reverse-engineered REST API (`https://neviweb.com/api`). Use responsibly and avoid polling more frequently than every ~5 minutes to prevent session issues.

## Prerequisites

- Node.js 20+ (or Docker — see [Docker Compose](#docker-compose) below)
- A [Neviweb](https://neviweb.com) account with registered devices

## Setup

```bash
cp .env.example .env   # fill in NEVIWEB_EMAIL and NEVIWEB_PASSWORD
npm install
npm run build
```

## Cursor configuration

This repo includes [`.cursor/mcp.json`](.cursor/mcp.json) with project-scoped stdio config:

```json
{
  "mcpServers": {
    "neviweb": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "envFile": "${workspaceFolder}/.env"
    }
  }
}
```

1. Open this folder as your Cursor workspace.
2. Ensure `.env` exists with your credentials (never commit it).
3. Run `npm run build`.
4. Restart Cursor (or toggle the server in **Settings → Tools & MCP**).
5. Check **Output → MCP Logs** if the server does not connect.

For development without a build step, change the command to:

```json
"command": "npx",
"args": ["tsx", "${workspaceFolder}/src/index.ts"]
```

## Docker Compose

Run the MCP server in a container with stdio attached (same transport as local `npm start`). Session tokens persist in a Docker volume at `/cache`.

```bash
cp .env.example .env   # fill in NEVIWEB_EMAIL and NEVIWEB_PASSWORD
npm run docker:build
npm run docker:run     # blocks on stdio; Ctrl+C to exit
```

Or use Compose directly:

```bash
docker compose build
docker compose run --rm -i neviweb
```

**Cursor (optional)** — use Docker instead of local Node. Build the image first, then point MCP at Compose:

```json
{
  "mcpServers": {
    "neviweb": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "compose",
        "-f",
        "${workspaceFolder}/docker-compose.yml",
        "run",
        "--rm",
        "-i",
        "neviweb"
      ]
    }
  }
}
```

The default [`.cursor/mcp.json`](.cursor/mcp.json) still uses local `node`; switch to the snippet above only if you want containerized runs.

## Available tools

| Tool | Description |
|------|-------------|
| `neviweb_get_locations` | List all locations for the account |
| `neviweb_get_devices` | List devices in a location |
| `neviweb_get_device` | Get details for a single device |
| `neviweb_get_device_attributes` | Fetch real-time attributes (temperature, setpoint, mode…) |
| `neviweb_update_location` | Update location settings (mode, kwhCost, name) |
| `neviweb_update_device` | Control a device (setpoint, output, name) |

Authentication is automatic on the first tool call — no separate login step required.

### Example agent prompts

- "List my Neviweb locations"
- "Show all thermostats in location 12345"
- "What is the current temperature and setpoint for device 67890?"
- "Set the bedroom thermostat to 21 degrees"

### Common thermostat attributes

- `roomTemperatureDisplay` — current room temperature
- `roomSetpoint` — target setpoint
- `outputPercentDisplay` — heating output level
- `systemMode` — system mode
- `airFloorMode` — floor thermostats only

## Auth flow

```
first tool call
  └─ ensureAuthenticated()
       └─ load cached session from ~/.cache/neviweb-mcp/ (if present)
       └─ refresh token available? → POST /api/token/refresh (no new session slot)
            └─ refresh failed? → POST /api/login (creates session; max 5 per account)
       └─ persist session + refreshToken to disk (mode 600)

subsequent calls / process restarts
  └─ reuse cached tokens via refresh instead of logging in again

subsequent API calls
  └─ fetchWithRefresh()
       └─ GET/PUT with session-id + Cookie
            └─ 401? → POST /api/token/refresh → new session
                         └─ still failing? → full re-login (refresh-first)
```

Session tokens are cached locally under `~/.cache/neviweb-mcp/` (override with `NEVIWEB_SESSION_CACHE_DIR`) so one-off scripts and MCP restarts do not consume a new concurrent session on every run. Neviweb allows at most **5** concurrent sessions per account (`ACCSESSEXC`); if you hit the limit, sign out of other Neviweb clients or wait for idle sessions to expire.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Watch mode with tsx |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled server (stdio) |
| `npm run typecheck` | Type-check without emitting |
| `npm run smoke` | End-to-end stdio smoke test |
| `npm run docker:build` | Build the Docker image |
| `npm run docker:run` | Run the server via `docker compose run` (stdio) |

## Adding a new endpoint

1. Add the API method to [`src/neviweb-client.ts`](src/neviweb-client.ts).
2. Register a tool with Zod schema in [`src/tools.ts`](src/tools.ts).
3. Update [`openapi.yaml`](openapi.yaml) if the upstream API shape changed.

## API reference

See [`openapi.yaml`](openapi.yaml) for the reverse-engineered Neviweb REST API used by this server.

## Security

- Credentials via `.env` only — never inline passwords in `mcp.json`.
- PUT tools use allowlisted payloads — arbitrary client fields are not forwarded.
- Prefer stdio transport so secrets stay on your machine.
