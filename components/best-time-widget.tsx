"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { TimingScope } from "@/lib/timing/analyze";
import type { TimingResponse } from "@/lib/timing/service";

function confidenceClass(confidence: string): string {
  if (confidence === "high") return "border-lime/50 text-lime";
  if (confidence === "medium") return "border-amber/50 text-amber";
  return "border-line text-muted";
}

/** Small "Best time to upload" card for /my-channel and /generate. */
async function fetchTiming(scope: TimingScope, niche: string | null): Promise<TimingResponse | null> {
  const params = new URLSearchParams({ scope, top: "3" });
  if (niche) params.set("niche", niche);
  const res = await fetch(`/api/timing?${params.toString()}`, { cache: "no-store" });
  return res.ok ? ((await res.json()) as TimingResponse) : null;
}

export function BestTimeWidget({
  scope = "all",
  niche,
  fallbackToAll = false,
  className,
}: {
  scope?: TimingScope;
  niche?: string | null;
  /** When the niche alone has too little data, show the all-niches estimate instead. */
  fallbackToAll?: boolean;
  className?: string;
}) {
  const [data, setData] = useState<TimingResponse | null>(null);
  const [usedNiche, setUsedNiche] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const wanted = niche?.trim() || null;
    setData(null);
    setFailed(false);
    (async () => {
      let body = await fetchTiming(scope, wanted);
      let applied = wanted;
      if (body && !body.enough && wanted && fallbackToAll) {
        const all = await fetchTiming(scope, null);
        if (all?.enough) {
          body = all;
          applied = null;
        }
      }
      if (cancelled) return;
      if (!body) setFailed(true);
      else {
        setData(body);
        setUsedNiche(applied);
      }
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, niche, fallbackToAll]);

  return (
    <section className={`rounded-2xl border border-line bg-panel/90 p-4 ${className ?? ""}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">
          <CalendarClock className="h-4 w-4" />
          Best time to upload{usedNiche ? ` · ${usedNiche}` : niche && data ? " · all niches" : ""}
        </p>
        <Link href="/upload-timing" className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline">
          Full heatmap
        </Link>
      </div>
      {failed ? <p className="text-sm text-muted">Timing data is unavailable right now.</p> : null}
      {!failed && !data ? <p className="text-sm text-muted">Loading…</p> : null}
      {data && !data.enough ? (
        <p className="text-sm text-muted">{data.emptyMessage} {data.guidance[0] ?? ""}</p>
      ) : null}
      {data && data.enough ? (
        <ul className="space-y-1.5">
          {data.topSlots.slice(0, 3).map((slot) => (
            <li key={slot.slot} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium text-ink">{slot.label}</span>
              <span className="flex items-center gap-1.5">
                <Badge className={confidenceClass(slot.confidence)}>{slot.confidence}</Badge>
                <Badge>{slot.n} videos</Badge>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 text-[11px] text-muted">Estimated from public video performance. Rumble does not publish audience activity.</p>
    </section>
  );
}
