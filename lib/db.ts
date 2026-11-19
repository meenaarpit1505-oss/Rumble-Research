import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function resolveDatabaseUrl(): string | undefined {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return undefined;
  if (
    (raw.includes("template1") || raw.includes("pooler") || raw.includes("pgbouncer")) &&
    !raw.includes("pgbouncer=true")
  ) {
    const sep = raw.includes("?") ? "&" : "?";
    return `${raw}${sep}pgbouncer=true&connection_limit=1`;
  }
  return raw;
}

const resolvedUrl = resolveDatabaseUrl();

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient(
    resolvedUrl
      ? {
          datasources: {
            db: { url: resolvedUrl },
          },
        }
      : undefined,
  );

globalForPrisma.prisma = prisma;

export function friendlyDbError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const msg = error.message || fallback;
  if (/Can't reach database server/i.test(msg)) {
    return "Database is unreachable. Check DATABASE_URL and ensure Postgres is running.";
  }
  if (/does not exist in the current database/i.test(msg)) {
    return "Database tables are not migrated yet. Run npx prisma migrate deploy.";
  }
  if (/prepared statement .* already exists/i.test(msg)) {
    return "Database pooler session busy — add ?pgbouncer=true to DATABASE_URL and retry.";
  }
  const lines = msg
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("at ") && !line.includes("invocation:"));
  return lines[lines.length - 1] || fallback;
}
