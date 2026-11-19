export function passwordsMatch(left: string, right: string): boolean {
  const length = Math.max(left.length, right.length);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let index = 0; index < length; index += 1) {
    const a = index < left.length ? left.charCodeAt(index) : 0;
    const b = index < right.length ? right.charCodeAt(index) : 0;
    mismatch |= a ^ b;
  }
  return mismatch === 0;
}

export async function passwordDigest(password: string): Promise<string> {
  const data = new TextEncoder().encode(`rumble-radar:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const SESSION_COOKIE = "radar_session";
