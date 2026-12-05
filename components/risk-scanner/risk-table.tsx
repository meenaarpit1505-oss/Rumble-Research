"use client";

import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { CATEGORY_LABEL, formatTimestamp, SEVERITIES, type RiskCategory, type Severity } from "@/lib/risk/types";
import { cn } from "@/lib/utils";
import { SEVERITY_STYLE, type RiskFlagView } from "@/components/risk-scanner/types";

export function categoryLabel(c: string): string {
  return CATEGORY_LABEL[c as RiskCategory] ?? c.replace(/_/g, " ");
}

/** Interactive timestamped risk table: filter by severity / category, click a time to seek the preview. */
export function RiskTable({ flags, onSeek, activeId }: { flags: RiskFlagView[]; onSeek?: (flag: RiskFlagView) => void; activeId?: string | null }) {
  const [severities, setSeverities] = useState<Set<Severity>>(new Set(SEVERITIES));
  const [category, setCategory] = useState("all");
  const categories = useMemo(() => [...new Set(flags.map((f) => f.category))].sort(), [flags]);
  const rows = flags.filter((f) => severities.has(f.severity) && (category === "all" || f.category === category));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {SEVERITIES.map((s) => {
          const on = severities.has(s);
          const n = flags.filter((f) => f.severity === s).length;
          return (
            <button
              key={s}
              type="button"
              onClick={() =>
                setSeverities((cur) => {
                  const next = new Set(cur);
                  if (next.has(s)) next.delete(s);
                  else next.add(s);
                  return next;
                })
              }
              className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition", on ? SEVERITY_STYLE[s].chip : "border-line text-muted opacity-50")}
              aria-pressed={on}
            >
              {s} · {n}
            </button>
          );
        })}
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="h-8 rounded-full border border-line bg-bg/60 px-3 text-xs text-ink"
          aria-label="Filter by category"
        >
          <option value="all">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{categoryLabel(c)}</option>
          ))}
        </select>
        <span className="text-xs text-muted">{rows.length} shown</span>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-line bg-bg/40 px-3 py-6 text-center text-sm text-muted">
          {flags.length ? "No flags match these filters." : "No risks found by the checks that ran."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-panel-2/70 text-[11px] uppercase tracking-[0.12em] text-muted">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Severity</th>
                <th className="px-3 py-2">Issue</th>
                <th className="px-3 py-2">Evidence</th>
                <th className="px-3 py-2">Fix</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className={cn("border-t border-line align-top", activeId === f.id ? "bg-lime/5" : "hover:bg-panel-2/40")}>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {f.startSec !== null && onSeek ? (
                      <button type="button" onClick={() => onSeek(f)} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 font-mono text-lime hover:border-lime/60" title="Play from here">
                        <Play className="h-3 w-3" />
                        {formatTimestamp(f.startSec)}
                        {f.endSec !== null && f.endSec - f.startSec >= 1 ? `–${formatTimestamp(f.endSec)}` : ""}
                      </button>
                    ) : (
                      <span className="font-mono text-muted">{f.startSec === null ? "whole video" : formatTimestamp(f.startSec)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold", SEVERITY_STYLE[f.severity].chip)}>{f.severity}</span>
                    <p className="mt-1 font-mono text-[10px] text-muted">{Math.round(f.confidence * 100)}% conf.</p>
                  </td>
                  <td className="px-3 py-2.5">
                    <p className="font-medium text-ink">{f.title}</p>
                    <p className="mt-0.5 text-muted">{categoryLabel(f.category)}</p>
                  </td>
                  <td className="max-w-xs px-3 py-2.5 text-muted"><span className="break-words">{f.evidence}</span></td>
                  <td className="max-w-sm px-3 py-2.5 text-ink/90">{f.remediation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
