import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: {
        configPath: "./wrangler.jsonc",
      },
      miniflare: {
        compatibilityDate: "2026-08-22",
        bindings: {
          BETTER_AUTH_SECRET: "test-only-secret-that-is-at-least-32-characters",
          PHOTO_MAX_BYTES: "1024",
          PHOTO_EXIF_POLICY: "preserve",
          TEST_MIGRATIONS: await readD1Migrations(
            "../../packages/database/migrations",
          ),
        },
      },
    })),
  ],
  test: {
    globals: true,
    include: ["./tests/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
  },
});
