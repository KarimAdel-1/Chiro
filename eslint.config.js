import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/coverage/**",
      "**/.turbo/**",
      "**/drizzle/meta/**",
      "**/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    // AI gateway rule (spec 02 Req 1.1, architecture.md): every model call goes through the
    // gateway, so the OpenAI SDK may only be imported by the provider adapters.
    files: ["**/*.{ts,tsx,js,mjs}"],
    ignores: ["packages/ai/src/providers/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^openai(/.*)?$",
              message:
                "Call the AI gateway (@ii/ai) instead. Only packages/ai/src/providers may import the OpenAI SDK.",
            },
          ],
        },
      ],
    },
  },
  {
    // Playwright tests and capture scripts: `page.evaluate` callbacks run in the browser, and
    // the capture and message-check scripts are CLI tools that report on stdout.
    files: ["tests/**/*.{ts,mjs}", "apps/web/scripts/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { "no-console": "off" },
  },
);
