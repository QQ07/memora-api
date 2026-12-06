import { Hono } from "hono";
import { cors } from "hono/cors";
import type { MiddlewareHandler } from "hono";
import { createAuth, normalizeEmail } from "./auth";

export type AppBindings = {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_OWNER_EMAIL: string;
  WEB_ORIGIN: string;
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
      allowMethods: ["GET", "POST", "OPTIONS"],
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

app.route("/api/v1", api);

export { api };
export default app;
