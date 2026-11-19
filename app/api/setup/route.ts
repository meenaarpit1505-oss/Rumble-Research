import { NextResponse } from "next/server";
import { dashboardChecks } from "@/lib/dashboard-setup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const checks = await dashboardChecks();
    return NextResponse.json({ checks });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Setup check failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
