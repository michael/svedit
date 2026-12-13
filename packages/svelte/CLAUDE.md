---
description:
alwaysApply: false
---

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Workspace note

This package is part of the svedit workspace (see the root `CLAUDE.md`). The framework-free parts of the
editor (Session logic, Transaction, Command, document utilities, transforms, paste/export, data types) live in
`packages/core` (npm `@svedit/core`) and are re-exported from this package's `src/lib/index.ts`. Only components,
the Session subclass with this framework's reactivity, node visibility and element attachments live here.

## Commands

**Development:**

- `pnpm dev` - Start development server
- `pnpm build` - Build the demo site for production
- `pnpm build:lib` - Build the library (dist/)
- `pnpm preview` - Preview production build

**Testing:**

- `pnpm test:unit` - Run browser tests with Vitest in watch mode (headless)
- `pnpm test` - Run the tests once: the browser tests in headless Chromium (vitest project `browser`,
  `src/**/*.svelte.test.ts`) and a server-render test in Node (project `ssr`, `src/test/ssr.test.ts`).
  `pnpm test:headed` shows the browser window.
- `pnpm check` - Type-check with svelte-check

**Testing Guidelines:**

- `pnpm test` (headless Chromium) may be run to verify changes, in the package you changed or at the root
- Never run `pnpm test:headed` (it opens browser windows on the user's screen) or the watch mode `pnpm test:unit` (it never exits)
- A change to core behavior needs all four suites (`pnpm test` at the root)
- DO NOT start the dev server or drive the app in a browser (preview tools, screenshots, etc.) to verify changes — in-browser verification is done manually by the user
- Static checks are fine: `pnpm build` and `pnpm check` may be used to verify that changes compile

**Implementation Guidelines:**

- Do exactly what the user asks for - one step at a time
- Do NOT think 4 steps ahead or add extra features/improvements
- Only implement the specific change requested
- You can suggest what the next step could be, but don't implement it

**Refactoring Guidelines:**

- During refactors, make ONLY the minimal changes needed (e.g., renaming APIs)
- Do NOT "improve" or restructure logic while refactoring
- If you see something that could be improved, note it separately for a future task
- Refactoring and improving are two separate activities - never combine them

**Code Style:**

- Use snake_case for all variable names, function names, and identifiers
- This applies to JavaScript/TypeScript code, test files, and any new code written

**What to NOT change (keep camelCase):**

- `window.getSelection()` - native API
- `document.activeElement` - native API
- `navigator.clipboard` - native API
- `addEventListener` - native API
- `preventDefault()` - native API
- `stopPropagation()` - native API
- `getRangeAt()` - native API
- Svelte event handlers: `onclick`, `onmousedown`, etc.
- DOM properties: `innerHTML`, `textContent`, `nodeType`, etc.

**Pattern**: If it's a web platform API or Svelte API, keep camelCase. If it's our custom variable/function name, use snake_case.

**File Extensions:**

- Files using Svelte runes (`$state`, `$derived`, `$effect`, etc.) must use `.svelte.js` or `.svelte.ts` extension

**Documentation Style:**

- Use sentence case for all headings in documentation (README.md, etc.)
- Use sentence case for code comments
- Sentence case means: capitalize only the first word and proper nouns
- **Exception**: "Svedit" is always capitalized as it's a proper noun (the product name)
- Examples:
  - ✓ "Getting started" (not "Getting Started")
  - ✓ "Why Svedit?" (not "Why svedit?") - Svedit is a proper noun
  - ✓ "Developing Svedit" (not "Developing svedit") - Svedit is a proper noun
  - ✓ "Document-scoped commands" (not "Document-Scoped Commands")
  - ✓ "Create a new user" (not "Create a New User")
  - ✓ "API reference" (not "API Reference")
- This applies to: markdown headings, JSDoc comments, inline comments, commit messages

## Architecture

Svedit is a rich content editor template built with Svelte 5 that uses a graph-based data model. The
document model, `Session`, `Transaction`, commands and transforms live in `@svedit/core`; this package holds
the components and the Svelte side of the reactivity.

### Reactivity

- `Session.svelte.ts` - The core `Session` with a Svelte tracker installed
- `reactivity.svelte.ts` - The tracker: one `$state` signal per session key (see "Change keys" in
  `packages/core/CLAUDE.md`). Svelte doesn't record a read of state created by the reaction that reads it,
  so a key's signal is created inside a short-lived `$derived`; creating it directly in `track()` would
  leave the first reader of every key unsubscribed.
- `stable.svelte.ts` - `Stable` (a `$derived` that only notifies when its value changes), which keeps the
  index shifts of a node's path from re-rendering the node
- `node_visibility.svelte.ts` - Viewport visibility, anchor pinning and per-key state (`KeyedState`,
  `NodeArrayState`). Cells are created by writers, for the same reason as the tracker signals.

### Key components

- `Svedit.svelte` - Main editor component with event handling and selection management. The native
  selection is written with the core's `write_selection` and re-rendered whenever the selection or the
  document changes (selections are stored by reference, so a document change alone keeps the object).
- `NodeArrayProperty.svelte` / `NodeArrayItem.svelte` - Render node arrays keyed by node id, so inserting
  or deleting a node only re-renders the items next to the change
- `Node.svelte` - Wrapper component for document nodes that handles node gap placement and viewport culling
- `TextProperty.svelte` - Handles text rendering and editing with inline annotations
- `NodeGap.svelte`, `NodeGapMarkers.svelte`, `NodeCaret.svelte`, `NodeSelectionMarkers.svelte` - Gap and
  selection visuals. Their styles are shared with the React and Vue bindings (`pnpm lint:styles`).
- Node components (`Story`, `List`, etc., in `src/routes/components`) - Render specific content types

### Tests

`src/test` holds the tests that need Svelte components or reactivity. Framework-free tests (Session,
Transaction, paste, export) live in `packages/core/src/test`. Browser test files end in `.svelte.test.ts`;
`ssr.test.ts` runs in the `ssr` project without a DOM. The exercise sweep (`exercise.svelte.test.ts`) and the
gap oracle capture (`oracle_capture.svelte.test.ts`) are skipped unless `VITE_EXERCISE` or `VITE_ORACLE` is set.
`doc_exercise.svelte.test.ts` and `lab_exercise.svelte.test.ts` run the same exercise on smaller samples in every
`pnpm test`.

### Gap chrome and nested arrays

- `docs/insertion-geometry.md` (repository root) describes the gap geometry, its constraints and how to verify a
  change. Read it before changing `NodeGap.svelte`, `NodeGapMarkers.svelte`, `NodeCaret.svelte` or the flow box in
  `NodeArrayProperty.svelte`.
- The geometry a gap and its marker share is declared once, in the style block of `NodeGap.svelte`.
- Which nested arrays show their gaps: the rule is core's `nesting.ts`, the active arrays are held by the visibility
  registry (`is_active`, `activate_selection`, `force_active`), and the same-axis test is CSS in
  `src/lib/styles/svedit-nesting.css`. That file also declares `--node-caret-thickness`, `--node-caret-symbol-mask` and
  `--node-caret-symbol-size` on `.svedit-canvas`. `pnpm lint:styles` keeps it identical to the React and Vue copies.
- Routes for working on the chrome, in this demo only: `/playground` (`src/routes/playground`, `?nocull` positions
  every gap), `/lab/nesting` (`src/routes/lab/nesting`) and `/perftest/lab` (`src/routes/perftest/lab`).
- The geometry tests render the playground's components (`testing_components/LabNestingTest.svelte`). Find elements
  by path with `@svedit/demo-shared/src/test_dom.js`; no element carries `data-path`.
- An oracle run labelled `<run>` writes `.vitest/oracle/svelte/<run>/` (the demo), `<run>-playground/`,
  `<run>-lab/` and `<run>-fixture/`. Diff each pair of directories on its own.
