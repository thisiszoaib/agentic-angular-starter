# Agentic Angular Starter

An Angular starter that helps AI coding agents build consistent apps. It combines Angular Material, NgRx Signal Stores, Tailwind CSS, strict lint rules, and a short set of coding standards.

This starter comes from my [Agentic Angular](https://zoaibkhan.com/agentic-angular) course, where I show the full workflow for planning, building, and reviewing Angular apps with AI agents.

## Why these rules exist

I gave an AI agent the same prompt twice for each of three apps: once in a default Angular app and once with these guardrails. Both versions of each app worked. The difference was in how they were built:

| App                                  | Without guardrails                            | With guardrails                           |
| ------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| OpsDesk (SaaS admin dashboard)       | Largest page 312 lines, 671 kB bundle         | Largest page 83 lines, 549 kB bundle      |
| TaskFlow (project tracker)           | 691 kB bundle                                 | 616 kB bundle                             |
| Coursely (learning management admin) | 11 pages call the API directly, 756 kB bundle | No component calls the API, 343 kB bundle |

These are individual runs, not a benchmark. The guardrails builds needed extra fix-up rounds to satisfy lint, and the starter does not include design guidance. Lint checks the structure of the code, so still run tests and check the app in a browser.

## Quick start

Use a Node.js version supported by Angular 22.3.4 (`^22.22.3`, `^24.15.0`, or `>=26.0.0`) and npm.

```bash
git init                 # only if this folder is not already a Git repository
npm ci
npm start
```

The dev server runs at `http://localhost:4200`. Installing dependencies sets up the Husky pre-commit hook, which runs lint before each commit.

To make this your own app, change the heading in `src/app/app.ts` and the expected text in `src/app/app.spec.ts`, the title in `src/index.html`, the project name in `angular.json`, and the names in `package.json` and `package-lock.json`.

Already have an Angular app? Follow the [existing app setup checklist](EXISTING-APP.md).

## Theme

The Angular Material theme at the top of `src/styles.scss` was built with [Material Theme Builder](https://materialthemebuilder.com). It supports light and dark mode. To use your own look, swap in your own theme from Material Theme Builder, keeping the body styles below it.

## Work with an AI agent

Open this folder in your coding agent and ask it to plan your feature using `CODING-STANDARDS.md` and the lint rules. Then use a prompt like:

```text
Build the feature we planned. Follow AGENTS.md and CODING-STANDARDS.md.
Put features in src/app/features/<name>/. Run npm run lint, npm test,
and npm run build, and fix any problems. Do not disable rules to pass the checks.
```

Cursor and other agents that read `AGENTS.md` will pick up the instructions automatically. Claude Code reads `CLAUDE.md`, which imports the same file. An optional [code-review skill](.agents/skills/code-review/SKILL.md) reviews changes against the standards.

## How the code is organized

```text
src/app/
  core/                 # services and state shared across the app
  shared/               # reusable UI and other shared code
  features/<name>/      # one feature: pages, components, stores, services, schemas
```

- Components display data and pass user actions to stores.
- Stores (`*.store.ts`) manage state. Services (`@Service()`) handle HTTP and other I/O.
- Signal Forms validation lives in `*.schema.ts` files.
- A feature can import from `core/`, `shared/`, and itself, but not from another feature. `shared/` can import from `core/` and `shared/`; `core/` can import only from `core/`.
- Route parameters reach a component through signal inputs. The component passes them to its store once, through an NgRx `signalMethod`.

`eslint.config.js` and `eslint/` contain the automated checks. The custom rules use the `agentic/` prefix. `CODING-STANDARDS.md` contains the additional guidance that lint cannot enforce.

## Commands

| Command                | What it does                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm start`            | Starts the development server                                                                                               |
| `npm run lint`         | Runs ESLint and Stylelint, including TypeScript files in `e2e/` when that folder contains tests                             |
| `npm run lint:gradual` | Runs ESLint with rule violations reported as warnings, for adopting the kit in an existing app; Stylelint remains unchanged |
| `npm run lint:styles`  | Runs Stylelint only                                                                                                         |
| `npm test`             | Runs the app tests and the lint rule tests                                                                                  |
| `npm run build`        | Creates a production build                                                                                                  |

## Optional end-to-end tests

Playwright lint rules are configured for `e2e/**/*.ts`. To write end-to-end tests, install and configure Playwright separately with `npm init playwright@latest`. Those tests are included in `tsconfig.e2e.json`. Playwright itself is not installed with this starter.

## Versions

Verified with Angular 22.3.4, Angular Material 22.3.5, NgRx Signals 22.0.1, ESLint 10.17.0, TypeScript 6.0.3, and Tailwind CSS 4.3.5. `package.json` and `package-lock.json` list all dependencies. Earlier Angular versions have not been verified.

## License

[MIT](LICENSE)
