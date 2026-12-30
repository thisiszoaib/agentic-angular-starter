# Add Agentic Angular Starter to an existing app

Use a separate Git branch and commit your current work first. This kit is tested with Angular 22, NgRx Signals 22, and ESLint 10.

## 1. Install dependencies

Install the following packages in your app. Compare versions with your existing dependencies before running these commands.

```bash
npm install "@angular/animations@^22.2.0" "@angular/cdk@^22.2.4" "@angular/common@^22.2.0" "@angular/compiler@^22.2.0" "@angular/core@^22.2.0" "@angular/forms@^22.2.0" "@angular/material@^22.2.4" "@angular/platform-browser@^22.2.0" "@angular/router@^22.2.0" "@ngrx/signals@^22.0.1" "rxjs@~7.8.0" "tslib@^2.3.0"
npm install -D "@angular/build@^22.2.5" "@angular/cli@^22.2.5" "@angular/compiler-cli@^22.2.0" "@eslint/js@^10.0.1" "@tailwindcss/postcss@^4.1.12" "@vitest/eslint-plugin@^1.6.28" "angular-eslint@22.8.0" "axe-core@^4.14.0" "eslint@^10.14.0" "eslint-plugin-boundaries@^7.4.5" "eslint-plugin-playwright@^2.12.2" "husky@^9.1.7" "jsdom@^30.0.0" "postcss@^8.5.3" "postcss-scss@^4.0.9" "prettier@^3.8.1" "stylelint@^18.2.0" "stylelint-config-standard-scss@^18.0.0" "tailwindcss@^4.1.12" "typescript@~6.0.2" "typescript-eslint@8.72.2" "vitest@^5.0.0"
```

## 2. Copy the guardrails

Copy these files and folders from the kit into the root of your app:

- `eslint.config.js`
- `eslint.gradual.config.js`
- `eslint/`
- `stylelint.config.mjs`
- `CODING-STANDARDS.md`
- `AGENTS.md`
- `CLAUDE.md`
- `.agents/skills/code-review/` (optional)
- `src/testing/expect-no-axe-violations.ts` (optional)

`.agents/` is hidden, so include hidden files when copying. If your app already has any of these files, merge the contents instead of overwriting them.

Add or merge these scripts in your `package.json`:

```json
{
  "lint": "node eslint/run-lint.cjs",
  "lint:gradual": "node eslint/run-lint.cjs --gradual",
  "lint:styles": "stylelint \"src/**/*.scss\"",
  "prepare": "husky"
}
```

The test script in the kit is `ng test && node --test eslint/*.spec.js`. Keep your existing test setup and add `node --test eslint/*.spec.js` for the lint rule tests.

## 3. Connect Angular configuration

- Add an `@angular-eslint/builder:lint` target named `lint` to your project in `angular.json`, using the `lint` target in the kit's `angular.json` as a reference. Include `src/**/*.ts` and `src/**/*.html`.
- Use `provideRouter(routes, withComponentInputBinding())` in your app config.
- Ensure your TypeScript configuration includes every source and test file that ESLint checks. The kit uses type-aware lint rules.
- If you have `e2e/` tests, copy `tsconfig.e2e.json`, add a reference to it in `tsconfig.json`, and configure its types for your end-to-end tests.

## 4. See the current violations

Start with the gradual mode:

```bash
npm run lint:gradual
```

This reports ESLint rule violations as warnings. Syntax errors still fail, and Stylelint keeps its original severity.

The boundaries expect `src/app/core/`, `src/app/shared/`, and `src/app/features/<name>/`. Move files into that structure, or adjust `boundaries/elements` and the custom file-placement rules to fit your app. Remove the deprecated `provideAnimations()` provider if your app still uses it.

## 5. Fix violations and enable strict checks

Ask your agent to fix one feature at a time without disabling rules just to make lint pass.

```bash
npm run lint
npm test
npm run build
```

When `npm run lint` passes, copy `.husky/pre-commit` or merge it with your existing pre-commit hook. Run `npx husky` inside your Git repository to enable it. If you want to install the guardrails before fixing all violations, you can temporarily set `.husky/pre-commit` to run `npm run lint:gradual`, then switch it back to `npm run lint`.
