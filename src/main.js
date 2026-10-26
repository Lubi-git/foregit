import { Client, MissingEnvironmentError } from "@chymeral/node-sdk";

import { initializeForegitBranding } from "./branding.js";
import { ForegitApp } from "./foregit-app.js";

async function main() {
  let client;

  try {
    client = await Client.connectFromEnv([
      "scene",
      "images",
      "text",
      "input",
      "external_drop",
      "presentation",
      "window_metadata",
      "scene_batch",
    ]);
  } catch (error) {
    if (error instanceof MissingEnvironmentError) {
      console.error("Foregit needs a Chymeral session. Start it with a Foregit launcher.");
      process.exitCode = 1;
      return;
    }

    throw error;
  }

  try {
    const brandingImage = await initializeForegitBranding(client);
    const app = new ForegitApp(client, { brandingImage });
    await app.run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`foregit: ${message}`);
    await client.reportFault("event", message).catch(() => undefined);
    process.exitCode = 1;
  }
}

await main();
