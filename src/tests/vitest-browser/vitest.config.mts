/**
 * Vitest Browser Mode Configuration
 *
 * Runs tests in a real Chromium browser via Playwright, enabling:
 *  - Real Canvas API (for emoji/icon rendering tests)
 *  - Real DOM geometry (getBoundingClientRect, ResizeObserver, etc.)
 *  - OL Map instance creation (requires a real rendering context)
 */

/// <reference types="vitest/config" />
import { defineConfig } from "vitest/config";
import { mergeConfig } from "vite";
import { playwright } from "@vitest/browser-playwright";
import { availableParallelism } from "node:os";
import path from "path";
import dotenv from "dotenv";
import { aliases, config as viteConfig } from "../../../vite.config.mts";
import { missionSchemaPlugin } from "./missionSchemaPlugin";
import { mapPointerCommands } from "./behavior/mapPointerCommands";

const workspaceRoot = path.resolve(__dirname, "../../..");
const parityFiles = [
  "src/tests/vitest-browser/map/fluentEmojiSvg.browser.test.tsx",
  "src/tests/vitest-browser/behavior/smoke.browser.test.tsx",
  "src/tests/vitest-browser/behavior/actions.browser.test.tsx",
  "src/tests/vitest-browser/behavior/accessibilityCoverage.browser.test.tsx",
  "src/tests/vitest-browser/behavior/mapEditing.browser.test.tsx",
  "src/tests/vitest-browser/behavior/celestialControls.browser.test.tsx",
  "src/tests/vitest-browser/behavior/celestialManual.browser.test.tsx",
  "src/tests/vitest-browser/behavior/crewPositionSources.browser.test.tsx",
  "src/tests/vitest-browser/behavior/timelineSlopeLegend.browser.test.tsx",
];
const hidpiFiles = ["src/tests/vitest-browser/behavior/*.hidpi.browser.test.tsx"];

dotenv.config({ path: path.resolve(workspaceRoot, ".env"), override: true, quiet: true });

export default defineConfig(
  mergeConfig(viteConfig, {
    root: workspaceRoot,
    cacheDir: path.resolve(
      workspaceRoot,
      process.env.VITEST_BROWSER_CACHE_DIR ?? "node_modules/.vite-browser"
    ),
    publicDir: path.resolve(workspaceRoot, "src/public"),
    plugins: [missionSchemaPlugin(workspaceRoot)],
    resolve: {
      alias: aliases,
      /**
       * Prevent multiple React copies when third-party deps are pre-bundled —
       * without this, react-cookie / react-redux etc. get their own React copy
       * and hooks deref null inside their providers.
       */
      dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
    },
    optimizeDeps: {
      /** Paper.js requires CommonJS interop, so it must remain pre-bundled. */
      include: [
        "paper",
        "use-window-size-v2",
        "@emss/oauth2-proxy-frontend",
        "@emss/utils",
        "@automerge/automerge-repo-network-websocket",
        "deep-diff",
        "eventemitter3",
      ],
      needsInterop: ["paper"],
    },
    test: {
      globals: true,
      /** Keep the browser API outside ports commonly reserved by Windows Hyper-V. */
      api: { port: Number(process.env.VITEST_BROWSER_PORT ?? 15315) },
      /** Leave CPU time for Vite and browser subprocesses. CI sets --maxWorkers=1. */
      maxWorkers: Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2))),
      browser: {
        enabled: true,
        commands: mapPointerCommands,
        provider: playwright({ contextOptions: { viewport: { width: 1960, height: 1080 } } }),
        headless: true,
        instances: [
          { browser: "chromium", exclude: hidpiFiles },
          { browser: "firefox", include: parityFiles },
          { browser: "webkit", include: parityFiles },
          ...(["chromium", "firefox", "webkit"] as const).map((browser) => ({
            name: `${browser}-hidpi`,
            browser,
            include: hidpiFiles,
            provider: playwright({
              contextOptions: {
                deviceScaleFactor: 2,
                viewport: { width: 1960, height: 1080 },
              },
            }),
          })),
        ],
      },
      include: [
        "src/tests/vitest-browser/**/*.browser.test.ts",
        "src/tests/vitest-browser/**/*.browser.test.tsx",
      ],
      setupFiles: [path.resolve(__dirname, "./vitest-browser.setup.ts")],
      reporters: ["default"],
      /**
       * Collected only when --coverage is passed (CI), so local runs stay fast.
       * Kept in sync with the node config (src/tests/vitest/vitest.config.mts) so
       * the two blobs merge into a stable denominator; the merged report unions
       * both suites' coverage over the same "all of src/**" file universe.
       */
      coverage: {
        provider: "v8",
        reporter: ["text", "text-summary"],
        include: ["src/**/*.{js,jsx,ts,tsx}"],
        exclude: [
          "src/**/*.d.ts",
          "src/**/*.test.ts",
          "src/**/*.test.tsx",
          "src/tests/**",
          "src/server/database/migrations/**",
          // Rollup's native WASM parser (used by coverage-v8 remapCoverage) cannot
          // parse TypeScript syntax such as `import type { }`. These server entry-point
          // files use TypeScript-only syntax and are not unit-testable anyway.
          "src/server/express/server.ts",
          "src/server/automerge/migration.ts",
          "src/server/automerge/integrityCheck.ts",
          "src/server/automerge/automerge-storage-adapter-postgres.ts",
          "src/server/automerge/seeder/seedApollo14.ts",
        ],
      },
      testTimeout: 30000,
    },
  })
);
