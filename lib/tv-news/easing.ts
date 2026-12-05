/** Smoothstep. Used for Ken Burns, push-ins, and wipes so nothing eases on a straight line. */
export function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export function easeOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

/** ffmpeg expression for smoothstep(t / seconds), with commas escaped for a filtergraph. */
export function ffmpegSmoothstep(seconds: number): string {
  const sec = Math.max(0.2, seconds).toFixed(3);
  return `((t/${sec})*(t/${sec})*(3-2*(t/${sec})))`;
}
