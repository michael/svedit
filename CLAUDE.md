---
description:
alwaysApply: false
---

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

pnpm workspace with the framework-free editor core (`packages/core`, npm `@svedit/core`) and three bindings:
`packages/svelte` (`svedit`), `packages/react` (`@svedit/react`), `packages/vue` (`@svedit/vue`), plus the private
`packages/demo-shared` (demo document, schema, styles and the perftest suite). Each package keeps its own CLAUDE.md
with the conventions for that framework; read the one for the package you are editing.

## Where things live

- Framework-free logic (Session, Transaction, Command, doc_utils, transforms, paste/export, DOM selection mapping, types):
  `packages/core/src/lib`. Never add a framework import there. The bindings alias `@svedit/core` to this source in dev
  and tests, so no build step is needed. The correctness properties the bindings rely on (immutable values, copy on
  write, stale-transaction guard, untracked state transitions, …) and the per-node change keys are listed in
  `packages/core/CLAUDE.md` and pinned by `packages/core/src/test/invariants.test.ts`. The op engine lives there too:
  `ops.ts` (`apply_ops`), `rebase.ts` (how `session.ingest` moves the selection), `reveal.ts` (caret reveal geometry)
  and `dev_hold_reloads.ts`, the one core module that reads `import.meta.hot` (it is a no-op outside Vite dev).
- Reactivity bridge: `packages/core/src/lib/reactive.ts` (`Store`, `derived`, `Tracker`). The Svelte and Vue bindings install a
  tracker in their `Session` subclass (`packages/svelte/src/lib/reactivity.svelte.ts`, `packages/vue/src/lib/reactivity.ts`);
  React subscribes through `useSvedit`. A tracker's `trigger` must only write, never read, or effects that write session state loop.
- Components, node visibility and attachments are per binding and intentionally duplicated across the three. All three
  key node array items by the node's name (`node_key_of`: the id, or `<id>__<k>` for a shared node), give nodes, properties and node arrays their anchor names only near the
  viewport, around the selection or in one of the first two nodes of an array, and register nodes with the
  visibility registry by item key. No element carries a path: elements register with core's `DomIndex`
  (`dom_index.ts`), which maps DOM and document by name. Only the Svelte binding has the per-item components that
  absorb index shifts without re-rendering (`NodeArrayItem`, `Stable`).
- Component styles are duplicated too (Svelte/Vue inline, React in `.css` files), so a copied component stays self-contained.
  `pnpm lint:styles` (part of `pnpm lint`) fails when they drift apart, including a dropped selector qualifier: change a
  component's styles in all three bindings. `pnpm lint:css-values` (also part of `pnpm lint`) fails on a comment inside
  a CSS declaration value; put such comments above the declaration. `pnpm lint:row-resets` (also part of `pnpm lint`) fails when
  the column resets of the gap markers' row-only custom properties are incomplete or reset a name a column reads.
- Binding `types.ts` files hold only component props and the editor context; everything else is `export type * from '@svedit/core'`.
- Gap chrome (node gaps, markers, the node caret): how it works, its constraints and how to verify a change are in
  `docs/insertion-geometry.md`. Which gaps get a box (near the viewport or around the selection) is framework-free
  (`packages/core/src/lib/nesting.ts`); the nesting facts counted in CSS are in each binding's
  `src/lib/styles/svedit-nesting.css`, a shared stylesheet that `pnpm lint:styles` keeps identical across the three.
- The playground (`/playground`), the nesting lab (`/lab/nesting`) and the perftest lab (`/perftest/lab`) are routes of
  the Svelte demo only. React and Vue test nested arrays on a shared fixture, `packages/demo-shared/src/nesting_fixture.ts`
  with `nesting_fixture.css`; each binding brings the node components (`src/test/testing_components/NestingFixture`).
- The demo switcher at the top of every demo: `packages/demo-shared/framework-switcher.css`, one small component per demo.

## Commands

- `pnpm dev` (alias of `pnpm dev:site`) runs the whole site in dev mode on one origin: the SvelteKit dev server proxies `/react`
  and `/vue` to the other two Vite servers (ports passed through `SVEDIT_REACT_PORT` / `SVEDIT_VUE_PORT`), websockets included.
- `pnpm check`, `pnpm lint`, `pnpm build`, `pnpm build:lib` run across all packages.
- `pnpm test` runs the core and binding test suites in headless Chromium, one package at a time, plus each
  binding's server-render test in Node (vitest project `ssr`); `pnpm test:headed` shows the browser window.
- Opt-in checks, not part of `pnpm test` or `pnpm lint`: the exercise sweep (`VITE_EXERCISE`), the gap oracle capture
  (`VITE_ORACLE`, diffed with `scripts/oracle_diff.mjs`; a run labelled `<run>` writes `.vitest/oracle/<binding>/<run>/`
  and `<run>-fixture/`, and in Svelte also `<run>-playground/` and `<run>-lab/`) and `scripts/css_expand.mjs`; the root README ("Developing
  Svedit") says how to run them. `packages/demo-shared/src/perftest/MEASURING.md` describes how to measure layout cost.
- `pnpm build:site` builds the three demos into `site/` (`/`, `/react/`, `/vue/`); `pnpm preview` serves it like Vercel.
- `pnpm perftest` builds the site and runs the Svelte/React/Vue benchmark headless (the `/perftest` page). The suite is
  `packages/demo-shared/src/perftest`; each demo only has a harness route (`perftest/harness`).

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

**Workspace conventions:**

- Versions of core and bindings move in lockstep; the bindings depend on `@svedit/core` via `workspace:*`.
- A change to core behavior can be fine for one framework's reactivity and break another's: it needs all four test suites.
- React hooks (`useSvedit`, `useNode`, …) are the one camelCase exception to snake_case, see `packages/react/CLAUDE.md`.
