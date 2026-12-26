import { Hono } from "hono";
import { cors } from "hono/cors";
import type { MiddlewareHandler } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { journalEntries, photos } from "@memora/database/schema";
import { createAuth, normalizeEmail } from "./auth";

export type AppBindings = {
  DB: D1Database;
  PHOTOS: R2Bucket;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_OWNER_EMAIL: string;
  WEB_ORIGIN: string;
  BETTER_AUTH_COOKIE_DOMAIN?: string;
  PHOTO_MAX_BYTES?: string;
  PHOTO_EXIF_POLICY?: string;
};

type AppEnv = {
  Bindings: AppBindings;
  Variables: {
    owner: {
      id: string;
      email: string;
      name: string;
    };
  };
};

const app = new Hono<AppEnv>();
const api = new Hono<AppEnv>();

app.use(
  "/api/*",
  (c, next) =>
    cors({
      origin: c.env.WEB_ORIGIN,
      allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type"],
      credentials: true,
    })(c, next),
);

app.all("/api/auth/*", (c) => createAuth(c.env).handler(c.req.raw));

api.get("/health", (c) => {
  return c.json({ status: "ok" });
});

api.get("/status", (c) => {
  return c.json({
    ok: true,
    service: "memora-api",
    environment: c.env ? "configured" : "default",
  });
});

const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = createAuth(c.env);
  const session = await auth.api.getSession({ headers: c.req.raw.headers });

  if (
    !session ||
    normalizeEmail(session.user.email) !==
      normalizeEmail(c.env.BETTER_AUTH_OWNER_EMAIL)
  ) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  c.set("owner", {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
  });
  await next();
};

api.get("/me", requireOwner, (c) => c.json({ user: c.get("owner") }));

api.get("/journal-entries", requireOwner, async (c) => {
  const owner = c.get("owner");
  const db = drizzle(c.env.DB);
  const rows = await db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.ownerId, owner.id))
    .orderBy(desc(journalEntries.createdAt));

  return c.json({
    entries: rows.map((entry) => ({
      id: entry.id,
      title: entry.title,
      body: entry.body,
      photoId: entry.photoId,
      createdAt: entry.createdAt,
    })),
  });
});

api.post("/journal-entries", requireOwner, async (c) => {
  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON request body." }, 400);
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return c.json({ error: "A journal entry object is required." }, 400);
  }

  const input = payload as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const photoId =
    typeof input.photoId === "string" && input.photoId.trim()
      ? input.photoId.trim()
      : null;

  if (!title || !body) {
    return c.json({ error: "Title and body are required." }, 400);
  }
  if (
    input.photoId !== undefined &&
    input.photoId !== null &&
    typeof input.photoId !== "string"
  ) {
    return c.json({ error: "Photo ID must be a string or null." }, 400);
  }

  const owner = c.get("owner");
  const db = drizzle(c.env.DB);
  if (photoId) {
    const [photo] = await db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.ownerId, owner.id), eq(photos.id, photoId)))
      .limit(1);
    if (!photo) return c.json({ error: "Photo not found." }, 400);
  }

  const id = crypto.randomUUID();
  const now = new Date();
  try {
    await db.insert(journalEntries).values({
      id,
      ownerId: owner.id,
      photoOwnerId: photoId ? owner.id : null,
      photoId,
      title,
      body,
      createdAt: now,
      updatedAt: now,
    });
  } catch {
    return c.json({ error: "Could not persist journal entry." }, 500);
  }

  return c.json(
    {
      entry: {
        id,
        title,
        body,
        photoId,
        createdAt: now,
      },
    },
    201,
  );
});

const DEFAULT_PHOTO_MAX_BYTES = 50 * 1024 * 1024;

function getPhotoMaxBytes(env: AppBindings): number {
  const parsed = Number(env.PHOTO_MAX_BYTES);
  if (env.PHOTO_MAX_BYTES && Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_PHOTO_MAX_BYTES;
}

function detectPhotoType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function stripJpegExif(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.slice(0, 2)];
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      parts.push(bytes.slice(offset));
      break;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      parts.push(bytes.slice(offset));
      break;
    }
    if (marker === 0xe1) {
      if (offset + 2 >= bytes.length) break;
      const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (length < 2 || offset + 2 + length > bytes.length) break;
      offset += 2 + length;
      continue;
    }
    if (offset + 4 > bytes.length) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) break;
    parts.push(bytes.slice(offset, offset + 2 + length));
    offset += 2 + length;
  }

  return concatBytes(parts);
}

function stripPngExif(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (bytes.length < 8) return bytes;
  const parts: Uint8Array[] = [bytes.slice(0, 8)];
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length =
      (bytes[offset] * 0x1000000) +
      (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) +
      bytes[offset + 3];
    const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (end > bytes.length) break;
    if (type !== "eXIf" && type !== "tEXt" && type !== "zTXt" && type !== "iTXt") {
      parts.push(bytes.slice(offset, end));
    }
    offset = end;
  }

  return concatBytes(parts);
}

function stripWebpExif(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (bytes.length < 12) return bytes;
  const chunkSize = (buffer: Uint8Array, offset: number) =>
    buffer[offset] |
    (buffer[offset + 1] << 8) |
    (buffer[offset + 2] << 16) |
    (buffer[offset + 3] << 24);

  const parts: Uint8Array[] = [bytes.slice(0, 12)];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.slice(offset, offset + 4));
    const length = chunkSize(bytes, offset + 4) >>> 0;
    const paddedLength = length + (length % 2);
    const end = offset + 8 + paddedLength;
    if (end > bytes.length) break;
    if (type !== "EXIF" && type !== "XMP ") {
      parts.push(bytes.slice(offset, end));
    }
    offset = end;
  }

  const output = concatBytes(parts);
  const bodySize = output.length - 8;
  output[4] = bodySize & 0xff;
  output[5] = (bodySize >>> 8) & 0xff;
  output[6] = (bodySize >>> 16) & 0xff;
  output[7] = (bodySize >>> 24) & 0xff;
  return output;
}

api.get("/photos", requireOwner, async (c) => {
  const owner = c.get("owner");
  const db = drizzle(c.env.DB);
  const rows = await db
    .select()
    .from(photos)
    .where(eq(photos.ownerId, owner.id))
    .orderBy(desc(photos.createdAt));

  return c.json({
    photos: rows.map((photo) => ({
      id: photo.id,
      contentType: photo.contentType,
      byteSize: photo.byteSize,
      caption: photo.caption,
      location: photo.location,
      takenAt: photo.takenAt,
      createdAt: photo.createdAt,
      src: `/api/v1/photos/${photo.id}/content`,
    })),
  });
});

api.post("/photos", requireOwner, async (c) => {
  const owner = c.get("owner");
  let file: File;

  try {
    const form = await c.req.formData();
    const value = form.get("file");
    if (!(value instanceof File)) {
      return c.json({ error: "A file field named 'file' is required." }, 400);
    }
    file = value;
  } catch {
    return c.json({ error: "Invalid multipart upload." }, 400);
  }

  const maxBytes = getPhotoMaxBytes(c.env);
  if (file.size > maxBytes) {
    return c.json(
      { error: `Photo exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MB upload limit.` },
      413,
    );
  }
  if (file.size === 0) {
    return c.json({ error: "The uploaded file is empty." }, 400);
  }

  const original = new Uint8Array(await file.arrayBuffer());
  const detectedType = detectPhotoType(original);
  if (!detectedType) {
    return c.json({ error: "Unsupported or invalid image file." }, 415);
  }

  const exifPolicy = (c.env.PHOTO_EXIF_POLICY ?? "preserve").trim().toLowerCase();
  let bytes = original;
  if (exifPolicy === "strip") {
    if (detectedType === "image/jpeg") bytes = stripJpegExif(original);
    if (detectedType === "image/png") bytes = stripPngExif(original);
    if (detectedType === "image/webp") bytes = stripWebpExif(original);
  } else if (exifPolicy !== "preserve") {
    return c.json({ error: "Invalid PHOTO_EXIF_POLICY configuration." }, 500);
  }

  const id = crypto.randomUUID();
  const storageKey = `photos/${owner.id}/${crypto.randomUUID()}`;
  try {
    await c.env.PHOTOS.put(storageKey, bytes, {
      httpMetadata: { contentType: detectedType },
    });
  } catch {
    return c.json({ error: "Photo storage failed." }, 502);
  }

  const now = new Date();
  try {
    const db = drizzle(c.env.DB);
    await db.insert(photos).values({
      id,
      ownerId: owner.id,
      storageKey,
      contentType: detectedType,
      byteSize: bytes.byteLength,
      caption: file.name || null,
      takenAt: null,
      createdAt: now,
      updatedAt: now,
    });
  } catch {
    try {
      await c.env.PHOTOS.delete(storageKey);
    } catch {
      // The metadata write failed and storage cleanup also failed; report the original failure.
    }
    return c.json({ error: "Could not persist photo metadata." }, 500);
  }

  return c.json(
    {
      photo: {
        id,
        contentType: detectedType,
        byteSize: bytes.byteLength,
        caption: file.name || null,
        location: null,
        takenAt: null,
        createdAt: now,
        src: `/api/v1/photos/${id}/content`,
      },
    },
    201,
  );
});

api.get("/photos/:id/content", requireOwner, async (c) => {
  const owner = c.get("owner");
  const db = drizzle(c.env.DB);
  const [photo] = await db
    .select()
    .from(photos)
    .where(and(eq(photos.ownerId, owner.id), eq(photos.id, c.req.param("id"))))
    .limit(1);

  if (!photo) return c.json({ error: "Photo not found." }, 404);
  let object: R2ObjectBody | null;
  try {
    object = await c.env.PHOTOS.get(photo.storageKey);
  } catch {
    return c.json({ error: "Could not retrieve photo data." }, 502);
  }
  if (!object) return c.json({ error: "Photo data not found." }, 404);

  return new Response(object.body, {
    headers: {
      "Content-Type": photo.contentType,
      "Content-Length": String(photo.byteSize),
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

api.delete("/photos/:id", requireOwner, async (c) => {
  const owner = c.get("owner");
  const db = drizzle(c.env.DB);
  const id = c.req.param("id");
  const [photo] = await db
    .select()
    .from(photos)
    .where(and(eq(photos.ownerId, owner.id), eq(photos.id, id)))
    .limit(1);

  if (!photo) return c.json({ error: "Photo not found." }, 404);

  try {
    await c.env.PHOTOS.delete(photo.storageKey);
  } catch {
    return c.json({ error: "Photo storage deletion failed." }, 502);
  }
  const deleted = await db
    .delete(photos)
    .where(and(eq(photos.ownerId, owner.id), eq(photos.id, id)))
    .returning({ id: photos.id });

  if (deleted.length === 0) {
    return c.json({ error: "Photo deletion failed." }, 500);
  }
  return c.json({ deleted: true, id });
});

app.route("/api/v1", api);

export { api };
export default app;
