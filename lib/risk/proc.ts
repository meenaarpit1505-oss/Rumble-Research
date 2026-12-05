// Small subprocess helper: run a binary, capture stdout/stderr, time out, and
// report "not installed" distinctly so callers can mark a check as skipped.
import { spawn } from "child_process";

export class BinaryMissing extends Error {
  constructor(public bin: string) {
    super(`${bin} was not found. Install it or set its path in .env.`);
    this.name = "BinaryMissing";
  }
}

export type RunResult = { code: number; stdout: string; stderr: string };

export function run(bin: string, args: string[], opts: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv; maxBuffer?: number } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const max = opts.maxBuffer ?? 64 * 1024 * 1024;
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | undefined;
    if (opts.timeoutMs) {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`${bin} timed out after ${Math.round(opts.timeoutMs! / 1000)}s`));
      }, opts.timeoutMs);
    }
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < max) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (timer) clearTimeout(timer);
      reject(err.code === "ENOENT" ? new BinaryMissing(bin) : err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export function lastLines(s: string, n = 4): string {
  return s.trim().split(/\r?\n/).slice(-n).join(" ").slice(0, 500);
}
