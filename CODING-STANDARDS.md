# Coding standards

Lint (`npm run lint`) and `npm test` enforce imports, component shape, Signal Form schemas, stores, styling, and test mechanics. This file is only judgment those checks cannot make.

## Architecture

UI binds and delegates. Stores orchestrate. Services own I/O. Colocate a store or single-feature service with the folder that owns the behavior; move a service to `core/` when a second feature, or anything in `core/`, needs it. A feature with more than one page exports its routes from `<feature>.routes.ts` and is loaded with `loadChildren`.

Prefer type inference when the type is obvious.

## Components and forms

A parent that owns a form keeps the form. Split a template when it covers more than one region.

Form drafts are view state: `linkedSignal(() => store.x())` + `form(...)`. Put a form on a component-provided store (`withProps`) only when the draft must survive navigation or be shared across steps (a wizard).

Confirm/cancel and returning a value use `[mat-dialog-close]`. When closing depends on async work (close only after save succeeds, block close with unsaved changes, wizard steps), the dialog provides its own store (`providers: [XDialogStore]`); that store injects `MatDialogRef`, runs the work, and closes on success.

A grid wrapper and any child that should be a grid cell set `host: { class: 'contents' }`.

Use the current Material button API: `matButton="filled"`.

## Store scope

Provide a store on the component that owns the flow. When siblings or a guard share it, provide it on the lowest route that covers them. Provide it in root only when more than one feature reads its state.

Use `resource()` when async data is read through `value` / `error` / `isLoading`. A step an `async` method must finish before the next step is a `Promise` in that method. For a nested `patchState`, spread the current value and override the keys that change.

App colors live in the `@theme` block of `src/styles.scss` (or `mat.theme-overrides()`). Text, spacing, and layout are Tailwind utilities.

## Accessibility

Pass AXE checks and WCAG AA, including color contrast. After navigation, move focus to the page `h1` (`tabindex="-1"`). A navigation that keeps focus announces the visible heading.

## Testing

Test behavior through the public interface. Do not test private helpers or internal call order. Expected values are fixed literals from the requirement; do not recompute them with the same logic as the code.

Mock only system boundaries (HTTP, Firebase, Stripe, time, randomness) behind small adapters. Do not unit test components; test their stores and services. Skip tests for config, wiring, and type-only changes.

Prefer Material harnesses in component tests. Name each test after one behavior. Cover error and empty cases. Do not weaken or delete a test to make code pass.

In Playwright, map Material widgets to roles (`combobox`, `slider`, `switch`, `dialog`). Find overlays (dialogs, menus, snackbars) from `page`. Open a select, then click the option.
