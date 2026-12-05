import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import type { CheckResult } from "@/lib/risk/types";
import { cn } from "@/lib/utils";

export function CheckList({ checks }: { checks: CheckResult[] }) {
  if (!checks.length) return <p className="text-sm text-muted">Checks appear here when the scan finishes.</p>;
  return (
    <ul className="space-y-1.5">
      {checks.map((c) => {
        const Icon = c.status === "ran" ? CheckCircle2 : c.status === "failed" ? XCircle : CircleDashed;
        return (
          <li key={c.id} className="flex items-start gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs">
            <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", c.status === "ran" ? "text-lime" : c.status === "failed" ? "text-rose" : "text-muted")} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium text-ink">{c.label}</span>
                <span className={cn("uppercase tracking-wider", c.status === "ran" ? "text-lime" : c.status === "failed" ? "text-rose" : "text-muted")}>{c.status}</span>
                {c.provider ? <span className="text-muted">· {c.provider}</span> : null}
                {c.status === "ran" ? <span className="text-muted">· {c.flagCount} flag{c.flagCount === 1 ? "" : "s"} · {(c.durationMs / 1000).toFixed(1)}s</span> : null}
              </div>
              {c.reason ? <p className="mt-0.5 break-words text-muted">{c.reason}</p> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
