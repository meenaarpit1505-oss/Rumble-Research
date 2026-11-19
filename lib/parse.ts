const UNIT_MS: Record<string, number> = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
  year: 365 * 86_400_000,
};

const MULTIPLIER: Record<string, number> = {
  K: 1_000,
  M: 1_000_000,
  B: 1_000_000_000,
};

export function parseCount(raw: string | null | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/,/g, "").replace(/\s+/g, " ").trim();
  const match = cleaned.match(/(\d+(?:\.\d+)?)\s*([KMB])\b/i) ?? cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return 0;
  const unit = match[2]?.toUpperCase();
  const multiplier = unit ? MULTIPLIER[unit] ?? 1 : 1;
  return Math.round(value * multiplier);
}

export function parseRelativeTime(text: string | null | undefined, now = new Date()): Date | null {
  if (!text) return null;
  const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return null;
  if (normalized === "just now" || normalized === "moments ago" || normalized === "today") return new Date(now);
  if (normalized === "yesterday") return new Date(now.getTime() - UNIT_MS.day);

  const numeric = normalized.match(
    /(?:streamed|premiered|published|uploaded)?\s*(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/,
  );
  if (numeric) {
    const amount = Number(numeric[1]);
    const unit = UNIT_MS[numeric[2]];
    if (unit) return new Date(now.getTime() - amount * unit);
  }

  const article = normalized.match(
    /\b(?:a|an)\s+(second|minute|hour|day|week|month|year)\s+ago/,
  );
  if (article) {
    const unit = UNIT_MS[article[1]];
    if (unit) return new Date(now.getTime() - unit);
  }

  const direct = Date.parse(text);
  if (!Number.isNaN(direct)) return new Date(direct);
  return null;
}

export function parseTimestamp(value: string | null | undefined, fallbackText?: string | null, now = new Date()): Date | null {
  if (value) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return new Date(parsed);
  }
  return parseRelativeTime(fallbackText, now);
}

export function isWithinHours(date: Date | null, hours: number, now = new Date()): boolean {
  if (!date) return false;
  const delta = now.getTime() - date.getTime();
  return delta >= -60_000 && delta <= hours * 3_600_000;
}
