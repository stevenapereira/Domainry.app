import { defineConfig } from "vitest/config";
import path from "node:path";

// Coverage thresholds are the floor CI enforces. A drop below any of these
// fails the build. Override per-run via env vars (e.g. COVERAGE_LINES=70)
// so the ratchet can be raised in one place — the CI workflow — without
// editing this file.
const num = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "json-summary", "lcov"],
      reportsDirectory: "./coverage",
      // Only measure our own source; skip tests, generated files, and
      // integrations we don't own or can't meaningfully cover.
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/**/__tests__/**",
        "src/**/__mocks__/**",
        "src/test/**",
        "src/routeTree.gen.ts",
        "src/integrations/supabase/types.ts",
        "src/integrations/supabase/client.ts",
        "src/integrations/supabase/client.server.ts",
        "src/integrations/supabase/auth-middleware.ts",
        "src/integrations/supabase/auth-attacher.ts",
        "src/**/*.d.ts",
      ],
      // Fail the build if coverage drops below any of these floors.
      // Defaults are intentionally conservative; ratchet them up in
      // .github/workflows/test.yml via COVERAGE_* env vars as suites grow.
      thresholds: {
        lines: num("COVERAGE_LINES", 5),
        functions: num("COVERAGE_FUNCTIONS", 5),
        branches: num("COVERAGE_BRANCHES", 5),
        statements: num("COVERAGE_STATEMENTS", 5),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
