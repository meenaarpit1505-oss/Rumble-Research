"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

function LoginForm() {
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const body = (await response.json()) as { error?: string };
    setPending(false);
    if (!response.ok) {
      setError(body.error || "Could not sign in.");
      return;
    }
    const next = params.get("next") || "/";
    window.location.href = next.startsWith("/") ? next : "/";
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-6">
      <div>
        <p className="text-xs uppercase tracking-[0.18em] text-lime">Rumble Radar</p>
        <h1 className="mt-2 text-2xl font-semibold">Sign in</h1>
        <p className="mt-2 text-sm text-muted">This desk is public on the internet. Use the password from DASHBOARD_PASSWORD.</p>
      </div>
      <label className="block text-sm">
        Password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2"
        />
      </label>
      {error ? <p className="text-sm text-rose">{error}</p> : null}
      <button type="submit" disabled={pending} className="rounded-full bg-lime px-4 py-2 text-sm font-semibold text-bg">
        {pending ? "Checking…" : "Continue"}
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
