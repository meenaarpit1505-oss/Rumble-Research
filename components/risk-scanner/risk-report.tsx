"use client";

import { useRef, useState } from "react";
import { Loader2, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckList } from "@/components/risk-scanner/check-list";
import { RiskTable } from "@/components/risk-scanner/risk-table";
import { SafetyGauge } from "@/components/risk-scanner/safety-gauge";
import { SEVERITY_STYLE, VERDICT_LABEL, scoreColor, type RiskFlagView, type RiskReport } from "@/components/risk-scanner/types";
import { formatTimestamp, SEVERITIES, SEVERITY_MEANING } from "@/lib/risk/types";
import { cn } from "@/lib/utils";

const STAGE_LABEL: Record<string, string> = {
  queued: "Waiting for the worker",
  starting: "Starting",
  ingest: "Downloading / reading the video",
  extract: "Extracting audio and keyframes",
  analyze: "Running checks",
  audio_fingerprint: "Audio fingerprinting",
  frame_hash: "Hashing frames",
  screen_text: "Reading on-screen text",
  transcribe: "Transcribing speech",
  nsfw: "NSFW check",
  licensing: "Licensing check",
  text_checks: "Text checks",
  aggregate: "Scoring",
};

export function RiskReportView({ report, onRerun }: { report: RiskReport; onRerun: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const running = report.status === "queued" || report.status === "running";
  const duration = report.durationSec ?? Math.max(1, ...report.flags.map((f) => f.endSec ?? f.startSec ?? 0));
  const timed = report.flags.filter((f) => f.startSec !== null);

  function seek(flag: RiskFlagView) {
    setActiveId(flag.id);
    const v = videoRef.current;
    if (!v || flag.startSec === null) return;
    v.currentTime = Math.max(0, flag.startSec - 0.5);
    void v.play().catch(() => undefined);
    v.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  if (running) {
    return (
      <section className="rounded-2xl border border-line bg-panel/90 p-6">
        <div className="flex items-center gap-3">
          <Loader2 className="h-5 w-5 animate-spin text-lime" />
          <div>
            <p className="font-medium">{report.title || report.fileName || report.sourceUrl || "Scan"}</p>
            <p className="text-sm text-muted">{STAGE_LABEL[report.stage] ?? report.stage} · {report.progress}%</p>
          </div>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-bg">
          <div className="h-full rounded-full bg-lime transition-all" style={{ width: `${Math.max(3, report.progress)}%` }} />
        </div>
        {report.status === "queued" ? (
          <p className="mt-3 text-xs text-muted">Queued. The worker (npm run worker) picks scans up within a few seconds. If nothing happens, check that it is running.</p>
        ) : null}
      </section>
    );
  }

  if (report.status === "failed") {
    return (
      <section className="rounded-2xl border border-rose/40 bg-rose/5 p-5">
        <p className="flex items-center gap-2 font-medium text-rose"><ShieldAlert className="h-5 w-5" />Scan failed</p>
        <p className="mt-2 break-words text-sm text-muted">{report.error}</p>
        <Button type="button" size="sm" variant="outline" className="mt-3" onClick={onRerun}><RefreshCw className="h-3.5 w-3.5" />Try again</Button>
      </section>
    );
  }

  const verdict = report.verdict;
  return (
    <div className="flex flex-col gap-4">
      <section className="grid gap-4 rounded-2xl border border-line bg-panel/90 p-5 lg:grid-cols-[auto_1fr]">
        <div className="flex flex-col items-center justify-center gap-2 px-2">
          <SafetyGauge score={report.safetyScore} />
          {verdict ? (
            <p className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: scoreColor(report.safetyScore) }}>
              {verdict === "safe" ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
              {VERDICT_LABEL[verdict]}
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div>
            <p className="truncate text-lg font-semibold">{report.title || report.fileName || "Untitled video"}</p>
            <p className="truncate text-xs text-muted">
              {report.sourceType === "url" ? report.sourceUrl : report.fileName} · {report.durationSec ? formatTimestamp(report.durationSec) : "?"} · scanned {report.finishedAt ? new Date(report.finishedAt).toLocaleString() : ""}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {SEVERITIES.map((s) => (
              <div key={s} className={cn("rounded-xl border p-3", SEVERITY_STYLE[s].chip)}>
                <p className="font-mono text-2xl font-semibold">{report.counts[s]}</p>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em]">{s}</p>
                <p className="text-[11px] opacity-80">{SEVERITY_MEANING[s]}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge>Coverage {Math.round((report.coverage ?? 0) * 100)}% of checks ran</Badge>
            <Badge>License: {report.rumbleLicense.replace("_", "-")}</Badge>
            {report.fileSha256 ? <Badge className="font-mono">sha256 {report.fileSha256.slice(0, 12)}…</Badge> : null}
            <Button type="button" size="sm" variant="ghost" onClick={onRerun}><RefreshCw className="h-3.5 w-3.5" />Re-run</Button>
          </div>
          {(report.coverage ?? 0) < 0.8 ? (
            <p className="text-xs text-amber">Some checks were skipped, so this score only covers what ran. See the check list for what to install or which key to add.</p>
          ) : null}
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="rounded-2xl border border-line bg-panel/90 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">Preview</p>
          {report.hasMedia ? (
            <video
              ref={videoRef}
              src={`/api/risk/scans/${report.id}/media`}
              poster={report.hasThumbnail ? `/api/risk/scans/${report.id}/thumbnail` : undefined}
              controls
              preload="metadata"
              className="aspect-video w-full rounded-xl bg-black"
            />
          ) : (
            <p className="rounded-xl border border-line bg-bg/40 px-3 py-10 text-center text-sm text-muted">No local copy of this video to preview.</p>
          )}
          <div className="relative mt-3 h-6 rounded-full bg-bg" aria-label="Risk timeline">
            {timed.map((f) => {
              const left = Math.min(100, ((f.startSec ?? 0) / duration) * 100);
              const width = Math.max(0.8, (((f.endSec ?? f.startSec ?? 0) - (f.startSec ?? 0)) / duration) * 100);
              return (
                <button
                  key={f.id}
                  type="button"
                  title={`${formatTimestamp(f.startSec)} ${f.severity}: ${f.title}`}
                  onClick={() => seek(f)}
                  className={cn("absolute top-1 h-4 rounded-full opacity-80 hover:opacity-100", SEVERITY_STYLE[f.severity].dot, activeId === f.id ? "ring-2 ring-ink" : "")}
                  style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                />
              );
            })}
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-muted"><span>0:00</span><span>{formatTimestamp(duration)}</span></div>
        </div>
        <div className="rounded-2xl border border-line bg-panel/90 p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">Checks</p>
          <CheckList checks={report.checks} />
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-panel/90 p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-lime">Timestamped risk report</p>
        <RiskTable flags={report.flags} onSeek={report.hasMedia ? seek : undefined} activeId={activeId} />
      </section>

      {report.transcriptPreview.length ? (
        <details className="rounded-2xl border border-line bg-panel/90 p-4 text-sm">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-lime">Transcript ({report.transcriptPreview.length} segments)</summary>
          <div className="mt-3 max-h-80 space-y-1 overflow-y-auto">
            {report.transcriptPreview.map((s, i) => (
              <p key={i} className="text-muted">
                <button type="button" className="mr-2 font-mono text-lime" onClick={() => seek({ id: `t${i}`, startSec: s.start, endSec: s.end } as RiskFlagView)}>{formatTimestamp(s.start)}</button>
                {s.text}
              </p>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
