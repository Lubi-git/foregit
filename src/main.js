import { Client, MissingEnvironmentError } from "@chymeral/node-sdk";

import { ForegitApp } from "./foregit-app.js";

async function main() {
  let client;

  try {
    client = await Client.connectFromEnv(["scene", "images", "text", "input"]);
  } catch (error) {
    if (error instanceof MissingEnvironmentError) {
      console.error("foregit must be started from a Chymeral terminal.");
      process.exitCode = 1;
      return;
    }

    throw error;
  }

  try {
    const app = new ForegitApp(client);
    await app.run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`foregit: ${message}`);
    await client.reportFault("event", message).catch(() => undefined);
    process.exitCode = 1;
  }
}

await main();
