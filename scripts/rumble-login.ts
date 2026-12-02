import { createInterface } from "readline";
import { mkdir } from "fs/promises";
import path from "path";
import { chromium } from "playwright";

const destination = process.env.RUMBLE_STORAGE_STATE || "./secrets/rumble-storage.json";

async function waitForEnter() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await new Promise<void>((resolve) => {
    rl.question("Log in to Rumble in the opened window, then press Enter here. ", () => {
      rl.close();
      resolve();
    });
  });
}

async function main() {
  if (!process.stdout.isTTY) {
    console.log("This login script needs a display and a terminal. It never asks for or stores a password.");
    console.log("On a machine with a screen, run: node node_modules\\tsx\\dist\\cli.mjs scripts\\rumble-login.ts");
    process.exitCode = 1;
    return;
  }
  await mkdir(path.dirname(destination), { recursive: true });
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("https://rumble.com/login", { waitUntil: "domcontentloaded" });
  await waitForEnter();
  await context.storageState({ path: destination });
  await browser.close();
  console.log(`Saved the session to ${destination}. Passwords were not written.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
