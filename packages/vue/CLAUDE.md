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
- `pnpm build:lib` - Build the library (dist/index.js, dist/svedit.css, type declarations)
- `pnpm preview` - Preview production build

**Testing:**

- `pnpm test:unit` - Run browser tests with Vitest in watch mode
- `pnpm test` - Run the tests once: the browser tests in headless Chromium (vitest project `browser`) and a
  server-render test in Node (project `ssr`, `src/test/ssr.test.ts`)
- `pnpm check` - Type-check with vue-tsc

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
- Vue APIs: `defineProps`, `onMounted`, `shallowRef`, `watchEffect`, etc.
- Vue event handler props in render functions: `onMousedown`, `onChange`, etc.
- DOM properties: `innerHTML`, `textContent`, `nodeType`, etc.

**Pattern**: If it's a web platform API or Vue API, keep camelCase. If it's our custom variable/function name, use snake_case.

**Component authoring:**

- Components whose DOM is read by the selection mapping (TextProperty, NodeArrayProperty, Node, CustomProperty, NodeGapMarkers, node-array mark wrappers such as Section) are written with render functions, not templates. Vue templates wrap `v-for`, `v-if` and `<slot />` output in fragments whose anchor nodes (empty text nodes, `<!--v-if-->` comments) would otherwise land inside the contenteditable canvas. Keep it that way.
- Element lifecycle hooks use the `v-attach` directive (`src/lib/attach.ts`), the equivalent of Svelte's `{@attach}`. An element registers with the editor's `DomIndex` through `use_register` in the same file, which uses vnode hooks: they run while the element is patched, before the editor renders the selection.
- Reactive class state (Session, Command) lives in `shallowRef`/`computed` fields exposed through getters. Document and selection values are plain objects, never deep proxies: the Vue `Session` unwraps `reactive()` proxies (deeply, for transaction values and selections) before storing anything.
- Node components must root at `<Node>` (or declare `mark` and `annotations` props): `NodeArrayProperty` passes both to every child, and on a plain-element root Vue's attribute fallthrough would render them as `mark="[object Object]"`.
- Inside the canvas, avoid `v-if` on elements of a node's template (`v-show` or a class toggle instead): the `<!--v-if-->` placeholder comment lands in the contenteditable DOM.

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

Svedit is a rich content editor template built with Vue 3 that uses a graph-based data model. It is a 1:1 port of the Svelte original and shares its document format.

### Core Components

**Document Model:**

- `Session` - Central document class with state management, transactions, and history
- `Transaction` - Handles atomic operations on the document
- Documents are represented as graphs of nodes with properties and references

**Selection System:**

- Supports text, node, and property selections
- Maps between internal selection model and DOM selection
- Handles complex selection scenarios like backwards selections and multi-node selections

**Key Components:**

- `Svedit.vue` - Main editor component with event handling and selection management
- `NodeArrayProperty.vue` - Renders containers that hold sequences of nodes
  (every item re-renders on an index shift; see "Not solved" in `docs/insertion-geometry.md` for the cost and the fix)
- `Node.vue` - Wrapper component for document nodes that handles node gap placement and viewport culling,
  and sets the node selection state attributes (`data-selected`, `data-holds-selection`, `data-caret-before`, `data-caret-after`).
  A node carries its anchor name only while near the viewport, around the selection or as one of the first two
  nodes of its array; properties and nested node arrays follow their node through the `node_anchor` provide. Keep this
  contract identical to the Svelte binding's.
- `TextProperty.vue` - Handles text rendering and editing with inline annotations
- Node components (`Story`, `List`, etc.) - Render specific content types

### Schema System

Content is defined through schemas that specify:

- Node types and their properties
- Property types: `string`, `integer`, `boolean`, `string_array`, `text`, `node`, `node_array`
- Reference relationships between nodes
- Default types and optional annotation types for node arrays

### Data Flow

1. Raw document data is loaded into `Session`
2. Changes are made through transactions for undo/redo support
3. Selection state is synchronized between internal model and DOM
4. Components render content based on document state and schema definitions

## Gap chrome and nested arrays

- `docs/insertion-geometry.md` (repository root) describes the gap geometry, its constraints and how to verify a
  change. The gap, marker and caret styles are copies of the Svelte ones; change them in all three bindings
  (`pnpm lint:styles`).
- Every array shows its gaps; where gaps of nested arrays share a seam they are told apart in CSS ("Where arrays
  nest" in `docs/insertion-geometry.md`). The same-axis test is counted in `src/lib/styles/svedit-nesting.css`, a
  shared stylesheet that `pnpm lint:styles` keeps identical across the bindings.
- The playground and the labs exist in the Svelte demo only. The tests of nested arrays here run on the shared
  fixture `packages/demo-shared/src/nesting_fixture.ts` (styles in `nesting_fixture.css`), rendered by
  `src/test/testing_components/NestingFixture.vue`. `src/test/nesting_session.ts` builds its session.
- An oracle run labelled `<run>` (`VITE_ORACLE=<run>`, `src/test/oracle_capture.test.ts`) writes `.vitest/oracle/vue/<run>/`, over
  the demo document, and `<run>-fixture/`, over the documents of the nesting fixture. Compare each with Svelte's with `node scripts/oracle_diff.mjs … --ignore class`.
