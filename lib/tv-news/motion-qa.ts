import { spawn } from "child_process";

export type MotionSample = { energy: number; blink: boolean };

export type MotionWindow = {
  startSeconds: number;
  endSeconds: number;
  shotId: string;
  reason: "ok" | "frozen" | "looping" | "unblinking";
  detail: string;
};

export type MotionQa = {
  passed: boolean;
  report: string;
  windows: MotionWindow[];
};

export type ActiveRange = { startSeconds: number; endSeconds: number; shotId: string };

const WINDOW_SECONDS = 1.75;
const UNBLINK_SECONDS = 5.5;

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function variance(values: number[]): number {
  const avg = mean(values);
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / values.length;
}

function highPass(values: number[]): number[] {
  const radius = 2;
  return values.map((value, index) => {
    const start = Math.max(0, index - radius);
    const end = Math.min(values.length, index + radius + 1);
    return value - mean(values.slice(start, end));
  });
}

function correlation(values: number[], lag: number): number {
  const length = values.length - lag;
  if (length < 4) return 0;
  let left = 0;
  let right = 0;
  for (let index = 0; index < length; index += 1) {
    left += values[index];
    right += values[index + lag];
  }
  left /= length;
  right /= length;
  let num = 0;
  let leftSq = 0;
  let rightSq = 0;
  for (let index = 0; index < length; index += 1) {
    const a = values[index] - left;
    const b = values[index + lag] - right;
    num += a * b;
    leftSq += a * a;
    rightSq += b * b;
  }
  if (leftSq < 1e-8 || rightSq < 1e-8) return 0;
  return num / Math.sqrt(leftSq * rightSq);
}

export function loopingScore(values: number[], fps: number): { score: number; lagSeconds: number } {
  const residual = highPass(values);
  const minLag = Math.max(2, Math.round(0.28 * fps));
  const maxLag = Math.min(residual.length - 4, Math.round(1.15 * fps));
  let score = 0;
  let lagSeconds = 0;
  const scores: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    const value = correlation(residual, lag);
    scores.push(value);
    if (value > score) {
      score = value;
      lagSeconds = lag / fps;
    }
  }
  const ordered = [...scores].sort((a, b) => a - b);
  const median = ordered.length === 0 ? 0 : ordered[Math.floor(ordered.length / 2)];
  // A slow breath is correlated at every short lag. A real loop peaks at one lag.
  if (score - median < 0.22) return { score: 0, lagSeconds: 0 };
  return { score, lagSeconds };
}

function rangeFor(startSeconds: number, ranges?: ActiveRange[]): ActiveRange | null {
  if (!ranges) return { startSeconds: 0, endSeconds: Number.POSITIVE_INFINITY, shotId: "" };
  const mid = startSeconds + WINDOW_SECONDS / 2;
  return ranges.find((range) => mid >= range.startSeconds && mid < range.endSeconds) ?? null;
}

export function judgeMotionSeries(samples: MotionSample[], fps: number, ranges?: ActiveRange[]): MotionQa {
  const rate = Math.max(1, fps);
  const windowFrames = Math.max(4, Math.round(WINDOW_SECONDS * rate));
  const windows: MotionWindow[] = [];
  const step = Math.max(1, Math.round(windowFrames * 0.5));
  for (let start = 0; start + windowFrames <= samples.length; start += step) {
    const range = rangeFor(start / rate, ranges);
    if (!range) continue;
    const slice = samples.slice(start, start + windowFrames);
    const energy = slice.map((sample) => sample.energy);
    const avg = mean(energy);
    const loop = loopingScore(energy, rate);
    const startSeconds = start / rate;
    const endSeconds = (start + windowFrames) / rate;
    let reason: MotionWindow["reason"] = "ok";
    let detail = "Motion is present and not a short loop.";
    if (avg < 0.035 && variance(energy) < 0.001) {
      reason = "frozen";
      detail = "Motion energy stayed near zero.";
    } else if (loop.score >= 0.9 && loop.lagSeconds >= 0.28 && loop.lagSeconds <= 1.15) {
      reason = "looping";
      detail = `Motion energy repeated about every ${loop.lagSeconds.toFixed(2)}s (autocorrelation ${loop.score.toFixed(2)}).`;
    }
    windows.push({ startSeconds, endSeconds, shotId: range.shotId, reason, detail });
  }

  const scopes = ranges && ranges.length > 0 ? ranges : [{ startSeconds: 0, endSeconds: samples.length / rate, shotId: "" }];
  for (const scope of scopes) {
    if (scope.endSeconds - scope.startSeconds < 6) continue;
    const blinks: number[] = [];
    samples.forEach((sample, index) => {
      const seconds = index / rate;
      if (sample.blink && seconds >= scope.startSeconds && seconds < scope.endSeconds) blinks.push(seconds);
    });
    const marks = [scope.startSeconds, ...blinks, scope.endSeconds];
    for (let index = 1; index < marks.length; index += 1) {
      const gap = marks[index] - marks[index - 1];
      if (gap > UNBLINK_SECONDS) {
        windows.push({
          startSeconds: marks[index - 1],
          endSeconds: marks[index],
          shotId: scope.shotId,
          reason: "unblinking",
          detail: `No blink for ${gap.toFixed(1)}s.`,
        });
      }
    }
  }

  const failed = windows.filter((window) => window.reason !== "ok");
  const lines = failed.map(
    (window) =>
      `${window.startSeconds.toFixed(2)}–${window.endSeconds.toFixed(2)}s${window.shotId ? ` ${window.shotId}` : ""} ${window.reason}: ${window.detail}`,
  );
  const passed = failed.length === 0;
  const report = passed
    ? "Motion QA passed. The anchor clip is not frozen, not a short loop, and does not go without a blink for more than 5.5 seconds while on camera."
    : `Motion QA failed.\n${lines.join("\n")}`;
  return { passed, report, windows };
}

function run(command: string, args: string[]): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(chunks), stderr });
      else reject(new Error(stderr.trim() || `${command} exited ${code}`));
    });
  });
}

/** Frame-difference energy. This is the optical-flow stand-in. No landmark model is bundled. */
export async function motionEnergyFromVideo(file: string, fps: number): Promise<number[]> {
  const width = 96;
  const height = 54;
  const { stdout } = await run("ffmpeg", [
    "-v",
    "error",
    "-i",
    file,
    "-vf",
    `fps=${fps},tblend=all_mode=difference,scale=${width}:${height},format=gray`,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "gray",
    "pipe:1",
  ]);
  const frameBytes = width * height;
  const energies: number[] = [];
  for (let offset = frameBytes; offset + frameBytes <= stdout.length; offset += frameBytes) {
    let sum = 0;
    for (let index = 0; index < frameBytes; index += 1) sum += stdout[offset + index];
    energies.push(Math.min(1, sum / frameBytes / 28));
  }
  return energies.length > 0 ? energies : [0];
}

export async function assessClipFile(
  file: string,
  input: { fps: number; blinkFrames?: number[]; ranges?: ActiveRange[] },
): Promise<MotionQa> {
  const energy = await motionEnergyFromVideo(file, input.fps);
  const blinks = new Set(input.blinkFrames ?? []);
  const samples = energy.map((value, index) => ({ energy: value, blink: blinks.has(index) }));
  return judgeMotionSeries(samples, input.fps, input.ranges);
}

export function formatQaReport(qa: MotionQa): string {
  return qa.report;
}
