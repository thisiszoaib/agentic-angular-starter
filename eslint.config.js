
// @ts-check
const eslint = require('@eslint/js');
const { defineConfig } = require('eslint/config');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');
const boundaries = require('eslint-plugin-boundaries');
const vitest = require('@vitest/eslint-plugin');
const playwright = require('eslint-plugin-playwright');
const agentic = require('./eslint/agentic-plugin');

const STORE_NO_ACTIVATED_ROUTE =
  "Stores don't read the router. Take the route param as a component signal input (withComponentInputBinding) and pass it to the store once in the constructor, e.g. `this.store.loadCourse(this.courseId)`, where the store method is an NgRx `signalMethod`.";

/**
 * @param {boolean} title
 * @param {boolean} [store]
 * @returns {['error', { paths: { name: string, importNames: string[], message: string }[] }]}
 */
function restrictedImports(title, store = false) {
  /** @type {{ name: string, importNames: string[], message: string }[]} */
  const paths = [
    {
      name: '@angular/common',
      importNames: ['CommonModule', 'NgClass', 'NgStyle'],
      message:
        'Import the directives and pipes you use. Use class and style bindings instead of NgClass or NgStyle.',
    },
    {
      name: '@angular/forms',
      importNames: ['FormsModule', 'NgModel'],
      message: 'Use Signal Forms (@angular/forms/signals) or reactive forms.',
    },
    {
      name: '@angular/router',
      importNames: ['RouteReuseStrategy'],
      message:
        'Keep the route component mounted when only a param changes. Do not recreate it with a RouteReuseStrategy.',
    },
  ];
  if (title) {
    paths.push({
      name: '@angular/platform-browser',
      importNames: ['Title'],
      message:
        'TitleStrategy is the only document.title writer. Do not inject Title anywhere else.',
    });
  }
  if (store) {
    paths.push({
      name: '@angular/router',
      importNames: ['ActivatedRoute'],
      message: STORE_NO_ACTIVATED_ROUTE,
    });
  }
  return ['error', { paths }];
}

module.exports = defineConfig([
  {
    ignores: ['dist/**', 'node_modules/**', '.angular/**', 'coverage/**'],
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommendedTypeChecked,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    plugins: { agentic, boundaries },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
      },
    },
    settings: {
      'boundaries/root-path': __dirname,
      'boundaries/elements': [
        { type: 'core', pattern: 'src/app/core', partialMatch: false },
        { type: 'shared', pattern: 'src/app/shared', partialMatch: false },
        {
          type: 'feature',
          pattern: 'src/app/features/*',
          capture: ['feature'],
          partialMatch: false,
        },
        { type: 'testing', pattern: 'src/testing', partialMatch: false },
        { type: 'e2e', pattern: 'e2e', partialMatch: false },
      ],
      'boundaries/files': [
        { pattern: 'src/app/*.ts', category: 'app-root' },
        { pattern: 'src/main.ts', category: 'app-root' },
        { pattern: 'src/testing/**', category: 'testing' },
        { pattern: 'e2e/**', category: 'e2e' },
        { pattern: '**/*.spec.ts', category: 'test' },
      ],
      'import/resolver': {
        node: {
          extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
        },
      },
    },
    rules: {
      '@typescript-eslint/no-deprecated': 'error',
      '@angular-eslint/prefer-standalone': ['error', { allowExplicitStandalone: false }],
      '@angular-eslint/prefer-on-push-component-change-detection': [
        'error',
        { allowExplicitOnPush: false },
      ],
      '@angular-eslint/prefer-host-metadata-property': 'error',
      '@angular-eslint/prefer-service-decorator': 'error',
      '@angular-eslint/prefer-signals': ['error', { useTypeChecking: true }],
      '@angular-eslint/prefer-output-emitter-ref': 'error',
      '@angular-eslint/prefer-output-readonly': 'error',
      '@angular-eslint/prefer-signal-model': 'error',
      '@angular-eslint/computed-must-return': 'error',
      '@angular-eslint/no-global-document': 'error',
      'no-restricted-imports': restrictedImports(false),
      'no-restricted-globals': [
        'warn',
        {
          name: 'setTimeout',
          message:
            'Do not schedule focus or announce work with setTimeout. Use afterNextRender or afterRenderEffect, and cancel the pending timer when the listener is destroyed.',
        },
      ],
      'agentic/no-external-template': 'error',
      'agentic/no-component-styles': 'error',
      'agentic/no-params-change-resolvers': 'error',
      'agentic/no-signal-write-in-effect': 'error',
      'agentic/no-resource-outside-service': 'error',
      'agentic/extend-resource-from-factory': 'error',
      'agentic/signal-store': 'error',
      'agentic/no-document-title': 'error',
      'agentic/focus-after-render': 'warn',
      'agentic/component-imports': 'error',
      'agentic/component-shape': 'error',
      'agentic/component-max-lines': 'error',
      'agentic/component-schema': 'error',
      'agentic/file-placement': 'error',
      'boundaries/no-unknown-files': 'error',
      'boundaries/no-unknown-dependencies': 'error',
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          message:
            'This import is not allowed by the src/app layout (app → anything; feature → core, shared, same feature; shared → core, shared; core → core).',
          policies: [
            {
              from: { file: { categories: 'app-root' } },
              allow: {
                to: { element: { types: ['core', 'shared', 'feature', 'testing'] } },
              },
            },
            {
              from: { file: { categories: 'app-root' } },
              allow: { to: { file: { categories: ['app-root', 'testing'] } } },
            },
            {
              from: { element: { type: 'testing' } },
              allow: { to: { element: { types: ['app', 'core', 'shared', 'feature', 'testing'] } } },
            },
            {
              from: { element: { type: 'e2e' } },
              allow: { to: { element: { types: ['app', 'core', 'shared', 'feature', 'testing'] } } },
            },
            {
              from: { element: { type: 'core' } },
              allow: { to: { element: { types: ['core', 'testing'] } } },
            },
            {
              from: { element: { type: 'shared' } },
              allow: { to: { element: { types: ['core', 'shared', 'testing'] } } },
            },
            {
              from: { element: { type: 'feature' } },
              allow: { to: { element: { types: ['core', 'shared', 'testing'] } } },
            },
            {
              from: { element: { type: 'feature' } },
              allow: {
                to: {
                  element: {
                    type: 'feature',
                    captured: { feature: '{{ from.element.captured.feature }}' },
                  },
                },
              },
            },
            {
              from: { element: { type: 'core' } },
              disallow: { to: { element: { types: ['feature', 'shared'] } } },
              message:
                'core/ cannot depend on features/ or shared/. Move a shared service into core/ when core needs it.',
            },
            {
              from: { element: { type: 'shared' } },
              disallow: { to: { element: { type: 'feature' } } },
              message:
                'shared/ cannot depend on a feature. Move the shared piece into shared/ or core/.',
            },
            {
              from: { element: { type: 'feature' } },
              disallow: {
                to: {
                  element: {
                    type: 'feature',
                    captured: { feature: '!{{ from.element.captured.feature }}' },
                  },
                },
              },
              message:
                'A feature cannot import another feature. Move the shared service into core/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.spec.ts', 'src/app/core/page-title-strategy.ts'],
    rules: {
      'no-restricted-imports': restrictedImports(true),
    },
  },
  {
    files: ['**/*.store.ts'],
    rules: {
      'no-restricted-imports': restrictedImports(true, true),
    },
  },
  {
    files: ['src/app/core/page-title-strategy.ts'],
    rules: {
      'agentic/no-document-title': 'off',
    },
  },
  {
    files: ['**/*.routes.ts'],
    rules: {
      'agentic/no-eager-route-component': 'error',
    },
  },
  {
    files: ['**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {
      '@angular-eslint/template/prefer-control-flow': 'error',
      '@angular-eslint/template/prefer-class-binding': 'error',
      '@angular-eslint/template/prefer-style-binding': 'error',
      '@angular-eslint/template/prefer-at-empty': 'error',
      '@angular-eslint/template/prefer-at-else': 'error',
      '@angular-eslint/template/prefer-ngsrc': 'error',
      '@angular-eslint/template/no-inline-styles': [
        'error',
        { allowNgStyle: false, allowBindToStyle: true },
      ],
      '@angular-eslint/template/conditional-complexity': ['error', { maxComplexity: 5 }],
      '@angular-eslint/template/cyclomatic-complexity': ['error', { maxComplexity: 5 }],
      '@angular-eslint/template/no-positive-tabindex': 'error',
      '@angular-eslint/template/button-has-type': 'error',
    },
  },
  {
    files: ['src/**/*.spec.ts'],
    extends: [vitest.configs.recommended, vitest.configs.env],
    rules: {
      'vitest/no-disabled-tests': 'error',
      'vitest/no-focused-tests': 'error',
      'vitest/expect-expect': 'error',
      'vitest/no-conditional-expect': 'error',
      'vitest/no-conditional-tests': 'error',
      'vitest/valid-title': 'error',
      'vitest/no-identical-title': 'error',
      'agentic/no-own-module-mock': 'error',
      'agentic/no-error-message-assert': 'error',
      'agentic/no-dom-query-in-spec': 'warn',
      'agentic/focus-after-render': 'off',
      'no-restricted-globals': 'off',
    },
  },
  {
    files: ['e2e/**/*.ts'],
    extends: [playwright.configs['flat/recommended']],
    rules: {
      'playwright/no-wait-for-timeout': 'error',
      'playwright/prefer-web-first-assertions': 'error',
      'playwright/missing-playwright-await': 'error',
      'playwright/no-element-handle': 'error',
      'playwright/no-raw-locators': 'error',
      'playwright/no-skipped-test': 'error',
      'playwright/no-focused-test': 'error',
      'agentic/require-role-name': 'error',
      'agentic/no-select-option': 'warn',
      'agentic/focus-after-render': 'off',
      'agentic/component-imports': 'off',
      'agentic/component-shape': 'off',
      'agentic/component-max-lines': 'off',
      'agentic/component-schema': 'off',
      'agentic/no-signal-write-in-effect': 'off',
      'no-restricted-globals': [
        'error',
        {
          name: 'setTimeout',
          message:
            'Do not sleep with setTimeout. Wait with a retrying assertion, page.waitForURL(), or page.waitForResponse().',
        },
      ],
    },
  },
]);


