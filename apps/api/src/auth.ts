import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/d1";
import {
  accounts,
  sessions,
  users,
  verifications,
} from "@memora/database/schema";

export type AuthBindings = {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_OWNER_EMAIL: string;
  WEB_ORIGIN: string;
  BETTER_AUTH_COOKIE_DOMAIN?: string;
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createAuth(env: AuthBindings) {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters.");
  }

  const ownerEmail = normalizeEmail(env.BETTER_AUTH_OWNER_EMAIL);
  if (!ownerEmail || !ownerEmail.includes("@")) {
    throw new Error("BETTER_AUTH_OWNER_EMAIL must be a valid email address.");
  }

  const authUrl = new URL(env.BETTER_AUTH_URL);
  const webOrigin = new URL(env.WEB_ORIGIN);
  if (webOrigin.origin !== env.WEB_ORIGIN) {
    throw new Error("WEB_ORIGIN must contain only an origin, without a path.");
  }
  const cookieDomain = env.BETTER_AUTH_COOKIE_DOMAIN?.trim().toLowerCase();
  const isWithinCookieDomain = (hostname: string) =>
    hostname === cookieDomain || hostname.endsWith(`.${cookieDomain}`);
  if (
    cookieDomain &&
    (!isWithinCookieDomain(authUrl.hostname) ||
      !isWithinCookieDomain(webOrigin.hostname))
  ) {
    throw new Error(
      "BETTER_AUTH_COOKIE_DOMAIN must be the shared parent domain of the API and web origins.",
    );
  }

  return betterAuth({
    database: drizzleAdapter(drizzle(env.DB), {
      provider: "sqlite",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
      },
    }),
    baseURL: authUrl.origin,
    secret,
    trustedOrigins: [webOrigin.origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    rateLimit: {
      enabled: true,
      customRules: {
        "/sign-in/email": {
          window: 60,
          max: 5,
        },
      },
    },
    advanced: {
      ...(cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: cookieDomain,
            },
          }
        : {}),
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path !== "/sign-in/email") return;

        const requestEmail = context.body?.email;
        if (
          typeof requestEmail !== "string" ||
          normalizeEmail(requestEmail) !== ownerEmail
        ) {
          throw new APIError("UNAUTHORIZED", {
            message: "Invalid email or password.",
          });
        }
      }),
    },
  });
}
