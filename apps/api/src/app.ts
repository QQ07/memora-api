import { Hono } from "hono";

type Bindings = {
  DB: D1Database;
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET?: string;
  WEB_ORIGIN: string;
};

type AppEnv = {
  Bindings: Bindings;
};

const app = new Hono<AppEnv>();
const api = new Hono<AppEnv>();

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

app.route("/api/v1", api);

export { api };
export default app;
