import { spawn } from "child_process";
import { copyFile, mkdir, access } from "fs/promises";

function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`))));
  });
}

async function exists(file: string) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!(await exists(".env"))) {
    await copyFile(".env.example", ".env");
    console.log("Created .env from .env.example. Open it and paste any keys you have.");
  }
  await mkdir("secrets", { recursive: true });
  await mkdir("data/renders", { recursive: true });
  await run("npx", ["prisma", "migrate", "deploy"]);
  await run("npx", ["playwright", "install", "chromium"]);
  await run("npx", ["tsx", "scripts/doctor.ts"]);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
