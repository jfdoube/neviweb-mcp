import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { NeviwebClient } from "./neviweb-client.js";

const LocationMode = z.enum(["home", "away", "sleep", "manual"]);

function textResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

function pickPayload<T extends Record<string, unknown>>(
  args: T,
  allowed: readonly (keyof T)[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    if (args[key] !== undefined) out[key as string] = args[key];
  }
  return out;
}

export function registerTools(server: McpServer, client: NeviwebClient): void {
  server.tool(
    "neviweb_get_locations",
    "List all locations (homes, buildings) associated with the Neviweb account. Authentication happens automatically on first use.",
    {
      account_id: z
        .number()
        .optional()
        .describe(
          "Optional account ID override. If omitted, uses the account from the current session.",
        ),
    },
    async ({ account_id }) => textResult(await client.getLocations(account_id)),
  );

  server.tool(
    "neviweb_get_devices",
    "List all devices (thermostats, switches, etc.) in a given location.",
    {
      location_id: z
        .number()
        .describe("The ID of the location to list devices for."),
    },
    async ({ location_id }) =>
      textResult(await client.getDevices(location_id)),
  );

  server.tool(
    "neviweb_get_device",
    "Get metadata for a single device by its ID.",
    {
      device_id: z.number().describe("The ID of the device to retrieve."),
    },
    async ({ device_id }) => textResult(await client.getDevice(device_id)),
  );

  server.tool(
    "neviweb_get_device_attributes",
    "Fetch real-time attributes for a device. Common thermostat attributes: roomTemperatureDisplay, roomSetpoint, outputPercentDisplay, systemMode. Floor thermostats may also use airFloorMode. Water heaters may use onOff, waterLeakStatus, roomTemperature.",
    {
      device_id: z.number().describe("The ID of the device."),
      attributes: z
        .array(z.string())
        .min(1)
        .describe("List of attribute names to fetch."),
    },
    async ({ device_id, attributes }) =>
      textResult(await client.getDeviceAttributes(device_id, attributes)),
  );

  server.tool(
    "neviweb_update_location",
    "Update settings for a location, such as its mode (home/away/sleep) or kWh cost.",
    {
      location_id: z
        .number()
        .describe("The ID of the location to update."),
      mode: LocationMode.optional().describe(
        "Location occupancy/heating mode.",
      ),
      kwhCost: z.number().optional().describe("Electricity cost per kWh."),
      name: z.string().optional().describe("New display name for the location."),
    },
    async (args) =>
      textResult(
        await client.updateLocation(
          args.location_id,
          pickPayload(args, ["mode", "kwhCost", "name"]),
        ),
      ),
  );

  server.tool(
    "neviweb_update_device",
    "Update settings or control a device (e.g. set temperature setpoint or output level).",
    {
      device_id: z.number().describe("The ID of the device to update."),
      name: z.string().optional().describe("New display name for the device."),
      setpoint: z
        .number()
        .optional()
        .describe(
          "Target temperature setpoint in the account's configured unit (°C or °F).",
        ),
      output: z
        .number()
        .min(0)
        .max(100)
        .optional()
        .describe(
          "Output level (0 = off, 100 = full on) for applicable devices.",
        ),
    },
    async (args) =>
      textResult(
        await client.updateDevice(
          args.device_id,
          pickPayload(args, ["name", "setpoint", "output"]),
        ),
      ),
  );
}
