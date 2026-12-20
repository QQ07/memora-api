import { hashPassword } from "better-auth/crypto";
import { accounts, users } from "@memora/database/schema";
import { drizzle } from "drizzle-orm/d1";
import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";

type TestBindings = {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_OWNER_EMAIL: string;
  WEB_ORIGIN: string;
};

const testBindings = env as unknown as TestBindings;
const db = drizzle(testBindings.DB);
const password = "test-only-password-long-enough";

async function seedOwner() {
  const userId = "test-owner";
  const now = new Date();

  await db.insert(users).values({
    id: userId,
    name: "Memora owner",
    email: testBindings.BETTER_AUTH_OWNER_EMAIL,
    emailVerified: false,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(accounts).values({
    id: "test-owner-account",
    userId,
    accountId: userId,
    providerId: "credential",
    password: await hashPassword(password),
    createdAt: now,
    updatedAt: now,
  });
}

async function clearUsers() {
  await testBindings.DB.batch([
    testBindings.DB.prepare("DELETE FROM sessions"),
    testBindings.DB.prepare("DELETE FROM accounts"),
    testBindings.DB.prepare("DELETE FROM users"),
  ]);
}

async function signInOwner(email = testBindings.BETTER_AUTH_OWNER_EMAIL) {
  return SELF.fetch(
    new Request(`${testBindings.BETTER_AUTH_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: testBindings.WEB_ORIGIN,
      },
      body: JSON.stringify({
        email,
        password,
      }),
    }),
  );
}

function cookiesFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Sign-in response did not set a session cookie.");

  return setCookie
    .split(/,(?=\s*[^;,]+=)/)
    .map((cookie) => cookie.split(";", 1)[0].trim())
    .join("; ");
}

describe("private owner authentication", () => {
  beforeEach(async () => {
    await clearUsers();
    await seedOwner();
  });

  it("allows health checks without a session", async () => {
    const response = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/health`,
    );

    expect(response.status).toBe(200);
  });

  it("rejects an unauthenticated private API request", async () => {
    const response = await SELF.fetch(
      `${testBindings.BETTER_AUTH_URL}/api/v1/me`,
    );

    expect(response.status).toBe(401);
  });

  it("rejects an invalid session cookie", async () => {
    const response = await SELF.fetch(
      new Request(`${testBindings.BETTER_AUTH_URL}/api/v1/me`, {
        headers: { cookie: "better-auth.session_token=invalid" },
      }),
    );

    expect(response.status).toBe(401);
  });

  it("returns the server-verified owner after password sign-in", async () => {
    const signInResponse = await signInOwner();
    expect(signInResponse.status).toBe(200);

    const cookie = cookiesFrom(signInResponse);
    const response = await SELF.fetch(
      new Request(`${testBindings.BETTER_AUTH_URL}/api/v1/me`, {
        headers: { cookie },
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: {
        id: "test-owner",
        email: testBindings.BETTER_AUTH_OWNER_EMAIL,
        name: "Memora owner",
      },
    });

  });

  it("shares the session cookie with the configured parent domain", async () => {
    const auth = createAuth({
      ...testBindings,
      BETTER_AUTH_SECRET: "test-only-secret-that-is-at-least-32-characters",
      BETTER_AUTH_URL: "https://api.vrohan.in",
      WEB_ORIGIN: "https://memora.vrohan.in",
      BETTER_AUTH_COOKIE_DOMAIN: "vrohan.in",
    });
    const response = await auth.handler(
      new Request("https://api.vrohan.in/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://memora.vrohan.in",
        },
        body: JSON.stringify({
          email: testBindings.BETTER_AUTH_OWNER_EMAIL,
          password,
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/Domain=vrohan\.in/i);
  });

  it("invalidates the session on sign-out", async () => {
    const signInResponse = await signInOwner();
    const cookie = cookiesFrom(signInResponse);
    const signOutResponse = await SELF.fetch(
      new Request(`${testBindings.BETTER_AUTH_URL}/api/auth/sign-out`, {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          origin: testBindings.WEB_ORIGIN,
        },
        body: "{}",
      }),
    );

    expect(signOutResponse.status).toBe(200);

    const response = await SELF.fetch(
      new Request(`${testBindings.BETTER_AUTH_URL}/api/v1/me`, {
        headers: { cookie },
      }),
    );
    expect(response.status).toBe(401);
  });

  it("does not allow public sign-up", async () => {
    const response = await SELF.fetch(
      new Request(`${testBindings.BETTER_AUTH_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: testBindings.WEB_ORIGIN,
        },
        body: JSON.stringify({
          name: "Attacker",
          email: testBindings.BETTER_AUTH_OWNER_EMAIL,
          password,
        }),
      }),
    );

    expect(response.status).not.toBe(200);
  });

  it("rejects sign-in for an email other than the configured owner", async () => {
    const now = new Date();
    await db.insert(users).values({
      id: "other-user",
      name: "Other user",
      email: "other@example.test",
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(accounts).values({
      id: "other-user-account",
      userId: "other-user",
      accountId: "other-user",
      providerId: "credential",
      password: await hashPassword(password),
      createdAt: now,
      updatedAt: now,
    });

    const response = await signInOwner("other@example.test");
    expect(response.status).toBe(401);
  });
});
