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
  `packages/core/CLAUDE.md` and pinned by `packages/core/src/test/invariants.test.ts`.
- Reactivity bridge: `packages/core/src/lib/reactive.ts` (`Store`, `derived`, `Tracker`). The Svelte and Vue bindings install a
  tracker in their `Session` subclass (`packages/svelte/src/lib/reactivity.svelte.ts`, `packages/vue/src/lib/reactivity.ts`);
  React subscribes through `useSvedit`. A tracker's `trigger` must only write, never read, or effects that write session state loop.
- Components, node visibility and attachments are per binding and intentionally duplicated across the three. The Svelte
  binding has the keyed node array rendering (`NodeArrayItem`, `Stable`, `PathTracker`) that React and Vue don't have yet.
- Component styles are duplicated too (Svelte/Vue inline, React in `.css` files), so a copied component stays self-contained.
  `pnpm lint:styles` (part of `pnpm lint`) fails when they drift apart: change a component's styles in all three bindings.
- Binding `types.ts` files hold only component props and the editor context; everything else is `export type * from '@svedit/core'`.
- The demo switcher at the top of every demo: `packages/demo-shared/framework-switcher.css`, one small component per demo.

## Commands

- `pnpm dev` (alias of `pnpm dev:site`) runs the whole site in dev mode on one origin: the SvelteKit dev server proxies `/react`
  and `/vue` to the other two Vite servers (ports passed through `SVEDIT_REACT_PORT` / `SVEDIT_VUE_PORT`), websockets included.
- `pnpm check`, `pnpm lint`, `pnpm build`, `pnpm build:lib` run across all packages.
- `pnpm test` runs the core and binding test suites in headless Chromium, one package at a time; `pnpm test:headed` shows the browser window.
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
