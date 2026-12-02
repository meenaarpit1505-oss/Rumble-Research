import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";

export function rendersDir(): string {
  const configured = process.env.RENDERS_DIR?.trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), "data", "renders");
}

export function videoAssetsDir(): string {
  const configured = process.env.VIDEO_ASSETS_DIR?.trim();
  if (configured) return path.resolve(configured);
  return rendersDir();
}

export type ObjectStorage = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};

export function objectStorage(): ObjectStorage | null {
  const endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
  const bucket = process.env.S3_BUCKET?.trim() ?? "";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() ?? "";
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    region: process.env.S3_REGION?.trim() || "auto",
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL?.trim() ?? "").replace(/\/$/, ""),
  };
}

export function contentTypeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".srt")) return "text/plain; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

export async function publishMedia(localPath: string): Promise<string> {
  const storage = objectStorage();
  if (!storage) return localPath;
  const name = path.basename(localPath);
  const key = `renders/${name}`;
  const info = await stat(localPath);
  const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: storage.region,
    endpoint: storage.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
  });
  await client.send(new PutObjectCommand({
    Bucket: storage.bucket,
    Key: key,
    Body: createReadStream(localPath),
    ContentLength: info.size,
    ContentType: contentTypeFor(name),
  }));
  if (storage.publicBaseUrl) return `${storage.publicBaseUrl}/${key}`;
  return `s3://${storage.bucket}/${key}`;
}

export async function openStoredObject(name: string): Promise<{ stream: NodeJS.ReadableStream; size?: number; contentType: string } | null> {
  const storage = objectStorage();
  if (!storage) return null;
  const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: storage.region,
    endpoint: storage.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
  });
  try {
    const result = await client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: `renders/${name}` }));
    if (!result.Body) return null;
    return {
      stream: result.Body as NodeJS.ReadableStream,
      size: result.ContentLength,
      contentType: result.ContentType || contentTypeFor(name),
    };
  } catch {
    return null;
  }
}
