// Pre-render text scan for the TV-news generator: runs the same text rules as the
// video scanner (spam/solicitation, PII, profanity) over a show's script and title.
// Pure and offline, so it works on the worker, in tests, and without any API key.
import { aggregate, type AggregateResult } from "@/lib/risk/aggregate";
import { piiFlags } from "@/lib/risk/rules/pii";
import { computeProfanityStats, profanityFlags } from "@/lib/risk/rules/profanity";
import { spamFlags } from "@/lib/risk/rules/spam";
import { CHECK_LABEL, type CheckId, type CheckResult, type RiskFlagDraft, type TextSpan, type TimedWord } from "@/lib/risk/types";

const WORDS_PER_SEC = 2.5;

export type ScriptScanInput = {
  title?: string;
  script: string;
  allowedDomains?: string[];
};

export type ScriptScanResult = AggregateResult & { blocked: boolean; detail: string };

function approxWords(script: string): TimedWord[] {
  return script
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => ({ word, start: i / WORDS_PER_SEC, end: (i + 1) / WORDS_PER_SEC }));
}

export function scanScriptText(input: ScriptScanInput): ScriptScanResult {
  const script = input.script ?? "";
  const spans: TextSpan[] = [];
  if (input.title?.trim()) spans.push({ id: "title", source: "title", start: null, end: null, text: input.title.trim() });
  if (script.trim()) spans.push({ id: "script", source: "description", start: null, end: null, text: script });
  const words = approxWords(script);
  const drafts: RiskFlagDraft[] = [
    ...spamFlags(spans, { allowedDomains: input.allowedDomains ?? ["rumble.com"] }),
    ...piiFlags(spans),
    ...profanityFlags(computeProfanityStats(words, words.length / WORDS_PER_SEC)),
  ];
  const ids: CheckId[] = ["spam_links", "pii", "profanity"];
  const checks: CheckResult[] = ids.map((id) => ({
    id,
    label: CHECK_LABEL[id],
    status: "ran",
    reason: "Script text only",
    durationMs: 0,
    flagCount: drafts.filter((d) => d.checkId === id).length,
    provider: "script-text",
  }));
  const result = aggregate(drafts, checks);
  const blocked = result.verdict === "do_not_upload" || result.score < 60;
  const top = result.flags.slice(0, 3).map((f) => `${f.severity}: ${f.title}`);
  const detail = top.length
    ? `Script text scan (spam, personal data, profanity): ${top.join("; ")}.`
    : "Script text scan (spam, personal data, profanity) found nothing.";
  return { ...result, blocked, detail };
}
