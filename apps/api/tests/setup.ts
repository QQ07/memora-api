import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";

type TestBindings = {
  DB: D1Database;
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
};

const testBindings = env as unknown as TestBindings;

beforeAll(async () => {
  await applyD1Migrations(testBindings.DB, testBindings.TEST_MIGRATIONS);
});
