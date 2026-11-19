const SAFE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}$/;

export function mediaBasename(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const parts = stored.split(/[/\\]/).filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) return null;
  const name = parts.pop() ?? "";
  if (!SAFE_NAME.test(name)) return null;
  return name;
}

export function mediaHref(stored: string | null | undefined): string | null {
  if (!stored) return null;
  if (/^https?:\/\//i.test(stored)) return stored;
  const name = mediaBasename(stored);
  if (!name) return null;
  return `/api/media/${encodeURIComponent(name)}`;
}
