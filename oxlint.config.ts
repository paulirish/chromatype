import { defineConfig } from "oxlint";

export default defineConfig({
  env: {
    node: true,
    browser: true,
    builtin: true,
  },
  ignorePatterns: ["dist/**", "site/**", "node_modules/**", ".cache/**"],
  plugins: ["promise", "unicorn", "typescript", "import", "oxc"],
  options: {
    typeAware: true,
    reportUnusedDisableDirectives: "error",
  },
  rules: {
    "no-unused-vars": [
      "error",
      {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^.*$",
      },
    ],
    eqeqeq: "error",
    "no-eval": "error",
    "no-useless-assignment": "error",
    "no-useless-catch": "error",
    "no-empty": ["warn", { allowEmptyCatch: false }],
    "default-case": "error",
    "no-promise-executor-return": "error",

    // Enforce node:test over Jest/Vitest
    "no-restricted-imports": [
      "error",
      {
        paths: [
          { name: "vitest", message: "Please use node:test instead of vitest." },
          { name: "@jest/globals", message: "Please use node:test instead of Jest globals." },
        ],
        patterns: [{ group: ["jest", "jest/*"], message: "Jest is forbidden. Use node:test." }],
      },
    ],

    // Structural hotspot warnings
    "max-depth": ["warn", { max: 4 }],
    "max-lines-per-function": ["warn", { max: 100 }],
    "max-params": ["warn", { max: 4 }],

    // Buildless ESM & import hygiene (pairs with verbatimModuleSyntax)
    "import/no-self-import": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/no-import-type-side-effects": "error",
    "unicorn/prefer-node-protocol": "error",

    // Type safety & boundary narrowing
    "typescript/no-explicit-any": "error",
    "typescript/ban-ts-comment": ["error", { "ts-expect-error": "allow-with-description" }],
    "typescript/use-unknown-in-catch-callback-variable": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-confusing-non-null-assertion": "error",
    "typescript/no-redundant-type-constituents": "error",
    "typescript/no-duplicate-type-constituents": "error",
    "typescript/no-base-to-string": "error",
    "typescript/restrict-template-expressions": "error",

    // Async, control flow, and correctness (type-aware)
    "typescript/no-floating-promises": [
      "error",
      {
        allowForKnownSafeCalls: [
          {
            from: "package",
            package: "node:test",
            name: ["test", "suite", "describe", "it", "before", "after", "beforeEach", "afterEach"],
          },
        ],
      },
    ],
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/return-await": ["error", "error-handling-correctness-only"],
    "typescript/only-throw-error": "error",
    "typescript/unbound-method": "error",
    "typescript/require-array-sort-compare": "error",
    "typescript/switch-exhaustiveness-check": [
      "error",
      {
        allowDefaultCaseForExhaustiveSwitch: true,
        considerDefaultExhaustiveForUnions: true,
      },
    ],

    // Promise / Oxc / Unicorn bug catchers
    "promise/no-multiple-resolved": "error",
    "promise/no-return-in-finally": "error",
    "oxc/missing-throw": "error",
    "oxc/no-accumulating-spread": "error",
    "unicorn/no-object-as-default-parameter": "error",
    "unicorn/no-invalid-fetch-options": "error",
    "unicorn/no-invalid-remove-event-listener": "error",
    "unicorn/no-array-fill-with-reference-type": "error",
    "unicorn/prefer-set-has": "error",
  },
  overrides: [
    {
      files: ["src/**", "web/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              { name: "vitest", message: "Please use node:test instead of vitest." },
              { name: "@jest/globals", message: "Please use node:test instead of Jest globals." },
              {
                name: "@pierre/highlights",
                message:
                  "@pierre/highlights is a dev-only oracle; never import it in src/ or web/.",
              },
            ],
            patterns: [
              { group: ["jest", "jest/*"], message: "Jest is forbidden. Use node:test." },
              {
                group: ["@pierre/highlights", "@pierre/highlights/*"],
                message:
                  "@pierre/highlights is a dev-only oracle; never import it in src/ or web/.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["**/*.test.*", "**/*.spec.*", "**/test/**"],
      rules: {
        "max-lines-per-function": "off",
      },
    },
    {
      files: ["**/*.{js,jsx,mjs,cjs}"],
      rules: {
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
  ],
});
