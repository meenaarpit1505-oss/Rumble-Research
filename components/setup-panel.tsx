"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SiteNav } from "@/components/site-nav";

type Check = { id: string; label: string; ok: boolean; detail: string; fix: string };

export function SetupPanel() {
  const [checks, setChecks] = useState<Check[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/setup")
      .then(async (response) => {
        const body = (await response.json()) as { checks?: Check[]; error?: string };
        if (!response.ok) throw new Error(body.error || "Could not run the setup check.");
        setChecks(body.checks ?? []);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not run the setup check."));
  }, []);

  const required = checks.filter((check) => ["worker", "ffmpeg", "playwright", "database"].includes(check.id));
  const ready = required.length > 0 && required.every((check) => check.ok);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <Link href="/" className="text-xs uppercase tracking-[0.18em] text-lime">Rumble Radar</Link>
        <h1 className="mt-2 text-3xl font-semibold">Setup</h1>
        <p className="mt-2 text-sm text-muted">
          {ready ? "The tools you need to render are installed. API keys are optional and each one unlocks a better result." : "Fix the failed required items, then come back. The desk still opens if a key is missing."}
        </p>
      </div>
      {error ? <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null}
      <ul className="space-y-3">
        {checks.map((check) => (
          <li key={check.id} className="rounded-2xl border border-line bg-panel/80 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium">{check.label}</p>
              <span className={check.ok ? "text-lime" : "text-amber"}>{check.ok ? "Ready" : "Needs you"}</span>
            </div>
            <p className="mt-2 text-sm text-muted">{check.detail}</p>
            {check.ok ? null : <p className="mt-2 text-sm">{check.fix}</p>}
          </li>
        ))}
      </ul>
      <Link href="/start" className="w-fit rounded-full bg-lime px-4 py-2 text-sm font-semibold text-bg">Continue to Start here</Link>
      </div>
    </main>
  );
}
