import { hashPassword } from "better-auth/crypto";
import {
  accounts,
  journalEntries,
  photos,
  users,
} from "@memora/database/schema";
import { drizzle } from "drizzle-orm/d1";
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

type TestBindings = {
  DB: D1Database;
  PHOTOS: R2Bucket;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_OWNER_EMAIL: string;
  WEB_ORIGIN: string;
};

const testBindings = env as unknown as TestBindings;
const db = drizzle(testBindings.DB);
const password = "test-only-password-long-enough";

async function seedOwner() {
  const now = new Date();
  await db.insert(users).values({
    id: "test-owner",
    name: "Memora owner",
    email: testBindings.BETTER_AUTH_OWNER_EMAIL,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(accounts).values({
    id: "test-owner-account",
    userId: "test-owner",
    accountId: "test-owner",
    providerId: "credential",
    password: await hashPassword(password),
    createdAt: now,
    updatedAt: now,
  });
}

async function clearData() {
  await testBindings.DB.batch([
    testBindings.DB.prepare("DELETE FROM album_photos"),
    testBindings.DB.prepare("DELETE FROM journal_entries"),
    testBindings.DB.prepare("DELETE FROM photos"),
    testBindings.DB.prepare("DELETE FROM sessions"),
    testBindings.DB.prepare("DELETE FROM accounts"),
    testBindings.DB.prepare("DELETE FROM users"),
  ]);
}

async function signInOwner() {
  const response = await SELF.fetch(
    new Request(`${testBindings.BETTER_AUTH_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: testBindings.WEB_ORIGIN,
      },
      body: JSON.stringify({
        email: testBindings.BETTER_AUTH_OWNER_EMAIL,
        password,
      }),
    }),
  );
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Sign-in did not set a session cookie.");
  return setCookie
    .split(/,(?=\s*[^;,]+=)/)
    .map((cookie) => cookie.split(";", 1)[0].trim())
    .join("; ");
}

function pngFile(name = "photo.png", size = 8): File {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new File([bytes], name, { type: "image/png" });
}

describe("private photo storage", () => {
  beforeEach(async () => {
    await clearData();
    await seedOwner();
  });

  it("persists and lists journal entries for the authenticated owner", async () => {
    const cookie = await signInOwner();
    const url = `${testBindings.BETTER_AUTH_URL}/api/v1/journal-entries`;
    const create = await SELF.fetch(
      new Request(url, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          title: "A saved memory",
          body: "This should still be here after reloading.",
          photoId: null,
        }),
      }),
    );

    expect(create.status).toBe(201);
    const created = (await create.json()) as {
      entry: {
        id: string;
        title: string;
        body: string;
        photoId: string | null;
      };
    };
    expect(created.entry).toMatchObject({
      title: "A saved memory",
      body: "This should still be here after reloading.",
      photoId: null,
    });

    const list = await SELF.fetch(new Request(url, { headers: { cookie } }));
    expect(list.status).toBe(200);
    const result = (await list.json()) as {
      entries: Array<{ id: string; title: string; body: string }>;
    };
    expect(result.entries).toContainEqual(
      expect.objectContaining({
        id: created.entry.id,
        title: "A saved memory",
        body: "This should still be here after reloading.",
      }),
    );
    expect(await db.select().from(journalEntries)).toHaveLength(1);
  });

  it("requires the owner session and rejects an unowned photo attachment", async () => {
    const url = `${testBindings.BETTER_AUTH_URL}/api/v1/journal-entries`;
    const unauthenticated = await SELF.fetch(url);
    expect(unauthenticated.status).toBe(401);

    const cookie = await signInOwner();
    const invalidPhoto = await SELF.fetch(
      new Request(url, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          title: "Invalid attachment",
          body: "This photo is not owned by the account.",
          photoId: "missing-photo",
        }),
      }),
    );
    expect(invalidPhoto.status).toBe(400);
  });

  it("rejects unauthenticated upload and retrieval", async () => {
    const form = new FormData();
    form.append("file", pngFile());
    const upload = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos`,
      { method: "POST", body: form },
    );
    expect(upload.status).toBe(401);

    const retrieval = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos/missing/content`,
    );
    expect(retrieval.status).toBe(401);
  });

  it("rejects invalid content and oversized files", async () => {
    const cookie = await signInOwner();

    const invalidForm = new FormData();
    invalidForm.append(
      "file",
      new File(["not an image"], "invalid.txt", { type: "text/plain" }),
    );
    const invalid = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos`,
      { method: "POST", headers: { cookie }, body: invalidForm },
    );
    expect(invalid.status).toBe(415);

    const largeForm = new FormData();
    largeForm.append("file", pngFile("large.png", 1025));
    const large = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos`,
      { method: "POST", headers: { cookie }, body: largeForm },
    );
    expect(large.status).toBe(413);
  });

  it("stores, retrieves, lists, and deletes an owned photo", async () => {
    const cookie = await signInOwner();
    const form = new FormData();
    form.append("file", pngFile());

    const upload = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos`,
      { method: "POST", headers: { cookie }, body: form },
    );
    expect(upload.status).toBe(201);
    const uploaded = (await upload.json()) as {
      photo: { id: string; src: string };
    };

    const retrieval = await SELF.fetch(
      new Request(
        `${testBindings.BETTER_AUTH_URL}${uploaded.photo.src}`,
        { headers: { cookie } },
      ),
    );
    expect(retrieval.status).toBe(200);
    expect(retrieval.headers.get("content-type")).toBe("image/png");

    const list = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/photos`,
      { headers: { cookie } },
    );
    expect(list.status).toBe(200);
    const listed = (await list.json()) as {
      photos: Array<{ id: string; src: string }>;
    };
    expect(listed.photos).toContainEqual(
      expect.objectContaining({
      id: uploaded.photo.id,
      src: uploaded.photo.src,
      }),
    );

    const deletion = await SELF.fetch(
      new Request(
        `${testBindings.BETTER_AUTH_URL}/api/v1/photos/${uploaded.photo.id}`,
        { method: "DELETE", headers: { cookie } },
      ),
    );
    expect(deletion.status).toBe(200);

    const removed = await SELF.fetch(
      new Request(
        `${testBindings.BETTER_AUTH_URL}${uploaded.photo.src}`,
        { headers: { cookie } },
      ),
    );
    expect(removed.status).toBe(404);
  });

  it("does not retrieve another owner's photo", async () => {
    const cookie = await signInOwner();
    const now = new Date();
    await db.insert(users).values({
      id: "other-owner",
      name: "Other owner",
      email: "other@example.test",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(photos).values({
      id: "other-photo",
      ownerId: "other-owner",
      storageKey: "photos/other-owner/other-photo",
      contentType: "image/png",
      byteSize: 8,
      caption: "Other",
      createdAt: now,
      updatedAt: now,
    });
    await testBindings.PHOTOS.put(
      "photos/other-owner/other-photo",
      pngFile("other.png"),
    );

    const retrieval = await SELF.fetch(
      new Request(
        `${testBindings.BETTER_AUTH_URL}/api/v1/photos/other-photo/content`,
        { headers: { cookie } },
      ),
    );
    expect(retrieval.status).toBe(404);
  });
});
