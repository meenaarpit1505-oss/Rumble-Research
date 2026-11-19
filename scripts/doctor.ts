import "dotenv/config";
import { prisma } from "../lib/db";
import { runDoctor } from "../lib/doctor";

async function main() {
  const checks = await runDoctor();
  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.label}`);
    console.log(`      ${check.detail}`);
    if (!check.ok) console.log(`      Fix: ${check.fix}`);
  }
  const required = checks.filter((check) => ["ffmpeg", "playwright", "database"].includes(check.id));
  if (required.some((check) => !check.ok)) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
