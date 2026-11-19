import { NextResponse } from "next/server";
import { passwordDigest, passwordsMatch, SESSION_COOKIE } from "@/lib/password";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const password = process.env.DASHBOARD_PASSWORD?.trim() ?? "";
  if (!password) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Set DASHBOARD_PASSWORD before exposing this dashboard." }, { status: 503 });
    }
    return NextResponse.json({ ok: true });
  }
  const body = (await request.json().catch(() => ({}))) as { password?: string };
  if (!passwordsMatch(body.password ?? "", password)) {
    return NextResponse.json({ error: "That password does not match." }, { status: 401 });
  }
  const forwarded = request.headers.get("x-forwarded-proto");
  const secure = forwarded === "https" || process.env.VERCEL === "1";
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, await passwordDigest(password), {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
  return response;
}
