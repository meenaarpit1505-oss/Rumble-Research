// Bridge to the Python sidecar (scanner-py/rumble_risk). Each command reads a
// JSON request file and prints one JSON object to stdout. Missing Python or a
// missing Python package comes back as { skipped: true, reason }.
import { writeFile } from "fs/promises";
import path from "path";
import { riskConfig } from "@/lib/risk/config";
import { BinaryMissing, lastLines, run } from "@/lib/risk/proc";
import { SkipCheck } from "@/lib/risk/types";

export type PyCommand = "probe" | "transcribe" | "phash" | "ocr" | "nsfw";

export type PySkipped = { skipped: true; reason: string };

export async function runPython<T>(command: PyCommand, request: Record<string, unknown>, opts: { workDir: string; timeoutMs?: number }): Promise<T> {
  const cfg = riskConfig();
  const reqFile = path.join(opts.workDir, `py-${command}-${Date.now()}.json`);
  await writeFile(reqFile, JSON.stringify(request), "utf8");
  const env = {
    ...process.env,
    PYTHONPATH: [cfg.pythonPackageDir, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
  };
  let r;
  try {
    r = await run(cfg.pythonBin, ["-m", "rumble_risk", command, "--request", reqFile], { env, timeoutMs: opts.timeoutMs ?? cfg.checkTimeoutMs });
  } catch (e) {
    if (e instanceof BinaryMissing) throw new SkipCheck(`Python not found (${cfg.pythonBin}). Install Python 3.10+ and set RISK_PYTHON_BIN.`);
    throw e;
  }
  const out = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch {
    if (/No module named rumble_risk/i.test(r.stderr)) throw new SkipCheck(`Python sidecar not found at ${cfg.pythonPackageDir}. Set RISK_PYTHON_PACKAGE_DIR.`);
    throw new Error(`Python ${command} failed (exit ${r.code}): ${lastLines(r.stderr) || out.slice(0, 300)}`);
  }
  const obj = parsed as { skipped?: boolean; reason?: string; error?: string };
  if (obj.skipped) throw new SkipCheck(obj.reason ?? `${command} is not available.`);
  if (obj.error) throw new Error(`Python ${command}: ${obj.error}`);
  return parsed as T;
}

export type PyProbe = {
  python: string;
  modules: Record<string, { ok: boolean; version?: string | null; error?: string }>;
  tesseract: { ok: boolean; version?: string | null; error?: string };
};

export async function probePython(workDir: string): Promise<PyProbe | { error: string }> {
  try {
    return await runPython<PyProbe>("probe", { tesseractCmd: riskConfig().tesseractCmd || null }, { workDir, timeoutMs: 60_000 });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Python probe failed." };
  }
}
