import { scoreColor } from "@/components/risk-scanner/types";

/** Semicircle gauge for the 0-100 Channel Safety Score. */
export function SafetyGauge({ score, size = 180 }: { score: number | null; size?: number }) {
  const r = 70;
  const c = Math.PI * r;
  const value = score === null ? 0 : Math.max(0, Math.min(100, score));
  const color = scoreColor(score);
  return (
    <div className="relative" style={{ width: size, height: size * 0.62 }} role="img" aria-label={`Safety score ${score ?? "pending"} out of 100`}>
      <svg viewBox="0 0 180 112" width={size} height={size * 0.62}>
        <path d="M 20 100 A 70 70 0 0 1 160 100" fill="none" stroke="rgba(198,214,176,0.14)" strokeWidth="14" strokeLinecap="round" />
        <path
          d="M 20 100 A 70 70 0 0 1 160 100"
          fill="none"
          stroke={color}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={`${(value / 100) * c} ${c}`}
          style={{ transition: "stroke-dasharray 600ms ease" }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">
        <span className="font-mono text-4xl font-semibold leading-none" style={{ color }}>{score ?? "--"}</span>
        <span className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted">Safety score</span>
      </div>
    </div>
  );
}
