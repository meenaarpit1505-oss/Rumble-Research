import { spawn } from "child_process";
import path from "path";
import { NextResponse } from "next/server";
import { sessionStatus } from "@/lib/tv-news/rumble-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(sessionStatus());
}

export async function POST() {
  const status = sessionStatus();
  const script = path.join(process.cwd(), "scripts", "rumble-login.ts");
  const runner = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  if (process.platform !== "win32" && !process.env.DISPLAY) {
    return NextResponse.json({
      started: false,
      notice: "A headed login needs a display. On Windows run: node node_modules\\tsx\\dist\\cli.mjs scripts\\rumble-login.ts",
      session: status,
    });
  }
  const child = spawn(process.execPath, [runner, script], {
    detached: true,
    stdio: "ignore",
    cwd: process.cwd(),
  });
  child.unref();
  return NextResponse.json({
    started: true,
    notice: "A browser window should open. Log in there. The password is not stored. Only the session file is saved.",
    session: status,
  });
}
