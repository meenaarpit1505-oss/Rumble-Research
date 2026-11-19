import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { passwordDigest, passwordsMatch, SESSION_COOKIE } from "@/lib/password";

function basicPassword(header: string | null): string {
  if (!header?.startsWith("Basic ")) return "";
  try {
    const decoded = atob(header.slice(6));
    const index = decoded.indexOf(":");
    return index >= 0 ? decoded.slice(index + 1) : "";
  } catch {
    return "";
  }
}

export async function middleware(request: NextRequest) {
  const password = process.env.DASHBOARD_PASSWORD?.trim() ?? "";
  const path = request.nextUrl.pathname;
  if (!password) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse("Set DASHBOARD_PASSWORD before exposing this dashboard.", { status: 503 });
    }
    return NextResponse.next();
  }
  if (path === "/login" || path === "/api/login") return NextResponse.next();
  if (passwordsMatch(basicPassword(request.headers.get("authorization")), password)) return NextResponse.next();
  const cookie = request.cookies.get(SESSION_COOKIE)?.value ?? "";
  const expected = await passwordDigest(password);
  if (cookie && passwordsMatch(cookie, expected)) return NextResponse.next();
  if (path.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.searchParams.set("next", path);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
