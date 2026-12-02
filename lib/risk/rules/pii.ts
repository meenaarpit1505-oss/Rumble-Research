// Regex pre-pass for doxxing / PII exposure. Runs before (and without) the LLM.
import type { RiskFlagDraft, Severity, TextSpan } from "@/lib/risk/types";
import { locate, snippet, sourceLabel } from "@/lib/risk/rules/text";

export type PiiKind =
  | "email"
  | "phone"
  | "ssn"
  | "credit_card"
  | "street_address"
  | "aadhaar"
  | "pan"
  | "ip_address";

export type PiiMatch = { kind: PiiKind; value: string; index: number };

const STREET_SUFFIX =
  "(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl|terrace|parkway|pkwy|highway|hwy|circle|cir|nagar|marg)";

export const PII_PATTERNS: Array<{ kind: PiiKind; re: RegExp; severity: Severity; label: string }> = [
  { kind: "ssn", re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g, severity: "CRITICAL", label: "US Social Security number" },
  { kind: "credit_card", re: /\b(?:\d[ -]?){13,19}\b/g, severity: "CRITICAL", label: "Payment card number" },
  { kind: "aadhaar", re: /\b[2-9]\d{3}[ -]\d{4}[ -]\d{4}\b/g, severity: "CRITICAL", label: "Aadhaar-style ID number" },
  { kind: "pan", re: /\b[A-Z]{5}\d{4}[A-Z]\b/g, severity: "CRITICAL", label: "PAN-style tax ID" },
  {
    kind: "street_address",
    re: new RegExp(`\\b\\d{1,6}\\s+(?:[A-Z0-9][\\w'.-]*\\s+){1,4}${STREET_SUFFIX}\\b\\.?`, "gi"),
    severity: "CRITICAL",
    label: "Street address",
  },
  { kind: "email", re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, severity: "WARNING", label: "Email address" },
  {
    kind: "phone",
    re: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b|\+91[\s-]?[6-9]\d{4}[\s-]?\d{5}\b|\b[6-9]\d{9}\b/g,
    severity: "WARNING",
    label: "Phone number",
  },
  { kind: "ip_address", re: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, severity: "WARNING", label: "IP address" },
];

export function luhnValid(digits: string): boolean {
  const d = digits.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = Number(d[i]);
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Find PII-like strings in one piece of text. Overlapping matches keep the most specific kind (earlier in PII_PATTERNS). */
export function findPii(text: string): PiiMatch[] {
  const found: PiiMatch[] = [];
  const taken: Array<[number, number]> = [];
  for (const p of PII_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of text.matchAll(p.re)) {
      const value = m[0].trim();
      const index = m.index ?? 0;
      if (p.kind === "credit_card" && !luhnValid(value)) continue;
      if (p.kind === "phone" && value.replace(/\D/g, "").length < 10) continue;
      // Years and big round numbers in speech ("2024 ...") are not addresses.
      if (p.kind === "street_address" && /^\d{4}\s+(?:was|is|and|the)\b/i.test(value)) continue;
      const end = index + m[0].length;
      if (taken.some(([s, e]) => index < e && end > s)) continue;
      taken.push([index, end]);
      found.push({ kind: p.kind, value, index });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

export function redact(value: string): string {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}${"*".repeat(Math.max(2, value.length - 4))}${value.slice(-2)}`;
}

export function piiFlags(spans: TextSpan[]): RiskFlagDraft[] {
  const flags: RiskFlagDraft[] = [];
  for (const span of spans) {
    for (const m of findPii(span.text)) {
      const p = PII_PATTERNS.find((x) => x.kind === m.kind)!;
      // Contact details in the title/description are usually the creator's own business contact.
      const ownContact = (span.source === "description" || span.source === "tags") && (m.kind === "email" || m.kind === "phone");
      const severity: Severity = ownContact ? "INFO" : p.severity;
      const at = locate(span, m.index, m.value.length);
      flags.push({
        severity,
        category: "doxxing_pii",
        checkId: "pii",
        title: `${p.label} in ${sourceLabel(span)}`,
        startSec: at.start,
        endSec: at.end,
        confidence: m.kind === "street_address" || m.kind === "ip_address" ? 0.6 : m.kind === "phone" ? 0.7 : 0.85,
        evidence: snippet(span.text, m.index, m.value.length).replace(m.value, redact(m.value)),
        remediation: ownContact
          ? "If this is your own public business contact it's fine. If it belongs to someone else, remove it."
          : undefined,
        meta: { kind: m.kind, source: span.source },
      });
    }
  }
  return flags;
}
