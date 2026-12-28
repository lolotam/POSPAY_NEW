import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import noDirectRequestJson from "./eslint-rules/no-direct-request-json.js";
import noRawPalette from "./eslint-rules/no-raw-palette.js";
import noSystemTenantInApp from "./eslint-rules/no-system-tenant-in-app.js";
import sweptGroupA from "./eslint-rules/swept-paths/group-a.mjs";
import sweptGroupB from "./eslint-rules/swept-paths/group-b.mjs";
import sweptGroupC from "./eslint-rules/swept-paths/group-c.mjs";

// One plugin object for every block that uses a local rule: flat config refuses two different
// objects under the same plugin name.
const customRules = {
  rules: {
    "no-direct-request-json": noDirectRequestJson,
    "no-raw-palette": noRawPalette,
    "no-system-tenant-in-app": noSystemTenantInApp,
  },
};

// Paths each module-sweep group has finished (docs/pospay/specs/module-sweeps.md).
const sweptPaths = [...sweptGroupA, ...sweptGroupB, ...sweptGroupC];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Allow underscore-prefixed unused variables (standard convention)
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        destructuredArrayIgnorePattern: "^_",
      }],
    },
  },
  // Custom rule: prevent direct request.json() in API routes
  {
    files: ["src/app/api/**/*.ts"],
    plugins: {
      "custom-rules": customRules,
    },
    rules: {
      "custom-rules/no-direct-request-json": "warn",
    },
  },
  // Custom rule: a route of the application acts for a person, so it passes the company
  // session to the tenant transaction. The system context is for the paths that have no
  // company session, and every one of them is listed in the rule with its reason.
  {
    files: ["src/app/**/*.ts", "src/app/**/*.tsx"],
    plugins: {
      "custom-rules": customRules,
    },
    rules: {
      "custom-rules/no-system-tenant-in-app": "error",
    },
  },
  // Module sweeps: swept paths may not use raw palette colours or physical directions.
  ...(sweptPaths.length > 0
    ? [
        {
          files: sweptPaths,
          plugins: {
            "custom-rules": customRules,
          },
          rules: {
            "custom-rules/no-raw-palette": "error",
          },
        },
      ]
    : []),
  // Node scripts and Jest setup are CommonJS and run with plain `node`, so `require()` is correct there.
  {
    files: ["*.js", "scripts/**/*.js", "stress-tests/**/*.js", "eslint-rules/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Playwright fixtures receive a callback named `use`; it is not the React `use` hook.
  {
    files: ["e2e/**/*.ts"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Knowledge-graph output, not source
    "graphify-out/**",
    "mobile/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated at build (CJS with require)
    "server.js",
    // esbuild output. Lint the source modules, including the register entry and React components.
    "public/pos-shell.js",
    // Legacy CJS scripts (run with node, not ESM)
    "dark-mode-fix.js",
    "dark-mode-scan.js",
    "scripts/clone-production.js",
  ]),
]);

export default eslintConfig;
