# Agentic Angular Starter

An Angular starter that helps AI coding agents build consistent apps. It combines Angular Material, NgRx Signal Stores, Tailwind CSS, strict lint rules, and a short set of coding standards.

This starter comes from my [Agentic Angular](https://zoaibkhan.com/agentic-angular) course, where I show the full workflow for planning, building, and reviewing Angular apps with AI agents.

## Why these rules exist

> **Rough draft, to be rewritten:** AI agents write Angular code that works, but not code I'd merge: logic piles up in components, API calls end up everywhere, and every feature uses a different pattern. Longer prompts and rules files didn't fix it. Lint errors did.

**Instructions are suggestions. Lint errors aren't.** You can keep adding rules to a long `AGENTS.md` or a set of Cursor rules, and the agent can still overlook them. I keep my written instructions short and put the rules that matter into lint. The agent can't pass lint until it fixes what it broke.

```mermaid
flowchart TD
    A[Agent writes code] --> B[Lint fails]
    B --> C[Error message explains the fix]
    C --> D[Agent fixes the code]
    D --> E[Lint passes]
```

### The error tells the agent what to do

Here's an example: the agent makes a store read the URL directly.

**Before**, in `course.store.ts`:

```typescript
import { ActivatedRoute } from '@angular/router';
// ...

withProps((store, route = inject(ActivatedRoute)) => ({
  courseId: route.snapshot.paramMap.get('id'),
})),
```

This is the error the agent gets:

```text
src/app/features/courses/course.store.ts
  2:10  error  'ActivatedRoute' import from '@angular/router' is restricted. Stores don't read the router. Take the route param as a component signal input (withComponentInputBinding) and pass it to the store once in the constructor, e.g. `this.store.loadCourse(this.courseId)`, where the store method is an NgRx `signalMethod`  no-restricted-imports
```

**After**, the component receives the route parameter and passes it to the store:

```typescript
// course.store.ts
withMethods((store) => {
  const loadCourse = signalMethod<string>((courseId) => {
    patchState(store, { courseId });
  });
  return { loadCourse };
}),

// course-page.ts
export class CoursePage {
  readonly courseId = input.required<string>();
  protected readonly store = inject(CourseStore);

  constructor() {
    this.store.loadCourse(this.courseId);
  }
}
```

### Smaller pages, each with one job

These are simplified illustrations based on the users pages from my OpsDesk experiment:

**Without guardrails**, one page does all the work:

```text
export class UsersPage implements OnInit, AfterViewInit {
  private readonly api = inject(MockApi);
  // ... loading, error, search, and filter state

  async load() { /* fetch users and handle errors */ }
  applyFilters() { /* filter users */ }
  toggleAll() { /* select or unselect every user */ }
  async openCreate() { /* open the create dialog */ }
  async openEdit() { /* open the edit dialog */ }
  async changeRole() { /* update a user's role */ }
  async bulkDeactivate() { /* confirm and deactivate users */ }
  // ...
}
```

**With guardrails**, the page puts smaller pieces together and leaves the rest to a store:

```typescript
@Component({
  // ...
  template: `
    <app-users-filters />
    <app-users-table />
    <mat-paginator ... />
    <!-- ... -->
  `,
})
export class UsersPage {
  readonly store = inject(UsersStore);
}
```

### The apps look similar. The code underneath doesn't.

![OpsDesk dashboards built without and with guardrails, with the largest page at 312 lines and 83 lines respectively](docs/images/opsdesk-comparison.png)

### What I saw in the experiment

I gave an AI agent the same prompt twice for each of three apps: once in a default Angular app and once with these guardrails.

![Bar charts comparing OpsDesk page size, Coursely API calls, and bundle sizes across OpsDesk, TaskFlow, and Coursely](docs/images/experiment-results.svg)

<details>
<summary>Experiment details</summary>

| App                                  | Without guardrails                            | With guardrails                           |
| ------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| OpsDesk (SaaS admin dashboard)       | Largest page 312 lines, 671 kB bundle         | Largest page 83 lines, 549 kB bundle      |
| TaskFlow (project tracker)           | 691 kB bundle                                 | 616 kB bundle                             |
| Coursely (learning management admin) | 11 pages call the API directly, 756 kB bundle | No component calls the API, 343 kB bundle |

These are individual runs, not a benchmark. The guardrails builds needed extra fix-up rounds to satisfy lint, and the starter does not include design guidance. Lint checks the structure of the code, so still run tests and check the app in a browser.

- Coursely's guardrails numbers are from the latest run.
- One earlier Coursely guardrails run booted to a blank page.

</details>

### How I decide where a rule goes

1. **Rules are enforced, not suggested.** If lint can check it, lint does.
2. **Docs cover only what lint can't.** [CODING-STANDARDS.md](CODING-STANDARDS.md) is for decisions that need judgment.
3. **Every error message teaches the fix.** My custom rules tell the agent what to do instead.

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
