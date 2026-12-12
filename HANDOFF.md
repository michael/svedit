# Handoff: Svedit branch `perf-fixes-from-benchmarks` (2026-12-12)

Read this first if you are picking up this work with no other context. The design panel's full output for item 1 is in `VUE_LIVE_PATHS_DESIGN.md`, next to this file.

## 0. What was done, and why

Johannes asked for three things, in order:

1. **Combine the open work into one branch** he can test as a whole.
   - That covers the open pull requests, the `build/*` branches and his other local branches.
   - The result is the local branch `open-prs-and-bench-history`. It is **91 commits ahead of `origin/main`** (0.16.3).
2. **A benchmark history**, so performance against main is measured rather than guessed.
3. **Further performance work**, then fixes for every regression against main, then Vue specifically.

### What is now on the branch

These commits came from the merged PRs and branches.

**Core**
- `min_items`/`max_items` enforced, with full arrays offering no insertion points.
- Inserters are optional: nodes can be built from schema defaults.
- Text edits are recorded as grapheme splice ops with exact inverses.
- Change events, a history limit and a public `apply_ops`.
- `session.ingest` for ops from outside, with selection rebase.
- Exit-break and insert-before commands (Cmd/Ctrl+Enter, Cmd/Ctrl+Shift+Enter).
- Config validation at load.
- Dev reloads are held while a session has edits.

**Views, in all three bindings**
- Anchor names are kept only near the viewport.
- Nodes register by item key (`id:occurrence`, so `a:0` and `a:1` are two references to node `a`).
- Shared gap and marker geometry.
- Row gaps work for rtl, row-reverse and wrap-reverse rows.
- The text caret and edge node carets are revealed within the visible band of every scroller.
- Vue is brought up to Svelte's keyed rendering.

**Tooling**
- `lint:styles` compares the duplicated component styles across bindings.
- A lint against comments inside CSS values.
- A server-render test project.
- An opt-in exercise sweep and gap oracle.
- `scripts/css_expand.mjs`.

**Benchmark history** (`087a634`, `d415035`)
- `scripts/bench/run.mjs`: interleaved ABBA runs against a reference build.
- `backfill.mjs` over 68 past commits.
- A history page.

### This session's own commits, on top

- **`da53b50`**: only selected nodes near the viewport get a selection frame and an anchor name.
  - Why: every anchor name costs every layout pass, about 1.5 ms per 1,000 names in Chromium.
- **`3397f5d`**: React components wake only for the session keys they read (`Store.subscribe_key` in core, `KeyedSubscription` in `packages/react/src/lib/hooks.ts`).
  - Why: React re-ran every subscriber on every change.
  - Result at 6,000 blocks: delete 1603→886 ms, undo 1726→956 ms, typing 62→50 ms.
  - React is now faster than main on every timing.
- **`b11d385`**: the trailing gap marker is centred when the last node stops short of the array's end.
  - Why: Johannes found the caret 8 px off in the image grid when a new item wrapped alone onto a row. That was a regression against main.
- **`5a5e663`**: ports three of Johannes's old local branches that were missing:
  - `tab-key-support`: Tab and Shift+Tab move between fields.
  - `remove-arbitary-parent-traversal-limit`: Escape climbs to the top level, then clears the selection.
  - `fix/type-to-create-and-cleanup`: typing at a node caret creates a node.
  - Two independent review rounds found and fixed five bugs before the commit.

### Branches and checkouts

- `perf-fixes-from-benchmarks` (this worktree) holds the four commits above.
- Johannes's checkout `open-prs-and-bench-history` was fast-forwarded to the same `5a5e663`.

## 1. Rules and setup

**Where to work**
- Work only in the worktree `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10`, branch `perf-fixes-from-benchmarks`.
- Never checkout, switch, reset, stash or commit in `/Users/johannes/GIT/svedit`. That is Johannes's checkout, and his dev servers run from it on ports 5173–5175.

**Git**
- Never push or open a PR until Johannes has tested by hand. Local commits are fine.
- Commits use snake_case code, sentence case and no attribution lines.

**Uncommitted state in the worktree**
- Vue gaps and markers read their index by item key, in `packages/vue/src/lib/{NodeArrayProperty.vue,NodeGap.vue,NodeGapMarkers.vue,types.ts}`. The Vue tests pass. Keep it only if live paths go ahead (item 2), otherwise revert it with `git checkout` on those four files.
- `packages/vue/src/main.ts` holds a **temporary** render counter. Revert it before any commit.
- `scripts/bench/__prof.mjs` is a temporary profiling script. Delete it before any commit.
- `HANDOFF.md` and `VUE_LIVE_PATHS_DESIGN.md` are untracked. Keep or delete them as Johannes prefers.

**Tools**
- pnpm comes from a corepack shim. Put `/private/tmp/claude-501/s/248446904101/scratchpad/bin` on PATH, or use `corepack pnpm` if the shim is gone.
- Run prettier per package on named files, never over a directory.
- `pnpm lint`, `pnpm check` and `pnpm test` (headless) run at the root. Run the tests once at the end of a piece of work, never headed or in watch mode.

**Browser**
- Measuring in a browser is allowed with headless Playwright, the way the bench does.
- Not allowed: CDP or debug-port drivers, the JS profiler, source-map demangling, or patching page globals.
- Stop every server you start.

**Measuring**
- Bench command:

  ```
  node scripts/bench/run.mjs --reference c714c484d8592e218b31f85c8f568b82be0030a5 --frameworks Vue --sizes 2000,6000 [--benches delete,undo]
  ```

  `c714c48` is main (0.16.3); its build is cached in `.bench/builds`. Always pass `--reference`, because local `main` is stale (0.15.2). The run rebuilds the working tree into `site/`.
- Vue update counts:
  1. `cd packages/vue && pnpm build` (with the temporary counter in `main.ts`).
  2. `mkdir -p <tmp>/vroot && ln -sfn $PWD/build <tmp>/vroot/vue`.
  3. Serve `<tmp>/vroot` on port 4503 with any static server that falls back to `vue/index.html`.
  4. `node scripts/bench/__prof.mjs` prints updates per component for the delete and undo benches.

## 2. Open: Vue re-renders everything after an index shift

**Status.** Delete runs 1.09× main and undo 1.23× main, when 100 of 2,000 blocks are deleted at the top. Every other Vue bench is faster than main.

**Measured cost**
- One delete takes 731 ms and about 25,000 component updates: TextProperty 6.6k, Node 6k, Paragraph 3k, CustomProperty 1k, NodeArrayProperty 0.8k, and every other node component.
- An earlier experiment with paths held fixed took about 190 ms.

**Cause**
- Every Vue component gets its position through index paths.
- `NodeArrayProperty` hands each item `[...array_path, index]`, and consumer templates write `:path="[...path, 'content']"`.
- After a shift those props change, and Vue updates every component whose props changed.
- Svelte avoids this with fine-grained reactivity plus `NodeArrayItem`, `Stable` and `PathTracker`.

**Step 1 (uncommitted)**
- Default gaps and markers no longer take `offset`, `count` or `array_path` as props. The array rewrites `data-gap-offset` and `data-gap-array-path` in one pass.
- Gap updates fell 8,823→885 and marker updates 1,214→20.
- Only about 10 ms saved, because those updates were cheap.

**Proposed fix: live paths.** This is design 1 in `VUE_LIVE_PATHS_DESIGN.md`, plus the judge's corrections.
1. **Stable path per item.** One raw path array per item key keeps its identity, and its index is rewritten in place on a shift. Vue sees equal props and skips the item.
2. **Live paths in library components.** They derive their live path from the owner node's path plus their own suffix. A value-prefix check runs when the prop's identity changes, with a fallback to today's behaviour.
3. **DOM attributes without re-renders.** `data-path` is written straight to the DOM through one dirty set, drained before render. Only elements carrying a path-based anchor name read a reactive version and re-render; those are the ones near the viewport or pinned.
4. **Key-based registry.** Port Svelte's key-based registry state into `packages/vue/src/lib/node_visibility.ts`: `KeyedState`, near/prev/ends flags per item key, `pin_key` and `pin_scope_of`.
5. **Synchronous sync.** Paths sync inside `session.apply` through `session.store.subscribe_key('node:<owner_id>')`, with tracking paused. Otherwise a consumer `computed(() => session.get(path))` read between apply and the flush caches the wrong node.
6. **No live arrays in the document.** `to_raw_deep` in the Vue Session copies live arrays before storing them, for example in a selection.
7. **Custom gaps unchanged.** A custom `system_components.node_gap` keeps the old props.

Expected result: delete and undo at 150–260 ms. Acceptance: at or below main at both 2,000 and 6,000 blocks, with no other bench regressing.

**Downsides**
- **Contract change.** For Vue node components, `path` becomes a live array: correct when read at event time, but a value derived once from it goes stale on a shift with no error. Examples are "am I first?" or `serialize_path(path)` rendered into the component's own DOM. It needs docs in `packages/vue/CLAUDE.md` and the README, and ideally a dev-mode check. **Johannes has not decided. Ask him first.** If he says no, revert step 1.
- **Size.** About 3–5 days. It touches Node, NodeArrayProperty, NodeGap, NodeGapMarkers, TextProperty, CustomProperty, node_visibility, Session and Svedit.vue. The DOM contract must stay identical to Svelte and React; the shared tests and `pnpm lint:styles` check that.
- **Near-viewport re-renders remain.** Anchor names stay path-based, so the 25–30 elements near the viewport still re-render on a shift. Removing that needs key-based names, which is item 3.
- **Remounts remain.** A repeated reference whose occurrence changes (`a:1` becomes `a:0`) still remounts.

**Alternative.** Memoise consumer subtrees per item key with `v-memo` or cached vnodes. No contract change on paper, but it has the same staleness, just hidden in the library.

## 3. Open: the `insertion-geometry` branch

**Status.** Johannes is reevaluating it himself. Do not port it unless he asks. What follows is what an evaluation or a port needs.

**What it is**
- Local branch `insertion-geometry`, 130 commits not on this line.
- It forked from **0.14.0**, before the workspace split, so its code lives in `src/lib` and `src/routes`, not `packages/*`.
- Diff: 117 files, +14.5k/−1.5k.
- Its own handover is `docs/insertion-geometry-handover.md` (1,840 lines; read section 9, the decision register, first). Also see `docs/insertion-geometry-lab.md` and `docs/node-identity-plan.md`. Read them with `git show insertion-geometry:<path>`.
- The head commit (`6a22077`, 2026-11-02) is a WIP.

**The goal**
- When node arrays nest flush, several insertion positions land on one line and can't be told apart or clicked.
- The branch makes every level visible and separately targetable:
  - Corner tabs for levels that end on a line.
  - A dashed line inside its own frame for levels that start there.
  - Later prototypes replace the corner tabs with "one active array per axis".
  - Arrow keys walk the levels both ways.
  - A click in empty space lands in the hidden gap there.

**Already on this line, from the branch's `build/gap-geometry-*` cuts**
- Shared gap and marker geometry, `--node-caret-extent`, and the re-pointable node anchor.
- Row flow coordinates.
- Anchor names only near the viewport.

**Not on this line**
1. **Playground route.** `src/routes/playground`, about 30 alternative layouts: table, tabs, accordion, carousel, deck, pinboard, timeline, outline, and more.
2. **Nesting lab.** `src/routes/lab/nesting` and `perftest/LabPage.svelte`.
3. **Nesting chrome.**
   - The seam census `nesting_tabs.ts`, which reads the DOM and the flow axis.
   - Frames, the ladder and lane hit bands.
   - One active array per axis.
   - Level stepping with the arrow keys.
   - Hidden-gap click.
   - Keeping the clicked caret when focus returns.
4. **"The view never carries an index".** Svelte only.
   - Commits `6cce4e5`..`b22cf21`.
   - No element carries `data-path`. The registry maps DOM and model both ways by key, through `context.path_of(el)` and `context.element_at(path)`.
   - Per-node versions in Session.
   - Measured in Svelte at 2,000 blocks: Enter at the start went from 174 to 89 ms, the same as at the end.
5. **Session apply, undo and redo compare only the nodes their ops touched** (`2e3c7a5`). Check whether it is superseded by this line's op engine.
6. **Docs and tests**: the geometry tests, the headless oracle and the exercise split.

**Open decisions recorded in its handover (section 6)**
- Stacked flush starts read as a hatch.
- Air above the innermost tab.
- 2 px lane hit bands.
- An off-centre row dash.
- The frame gate is too broad: the proposal gates it with `position-visibility: no-overflow`.
- Whether the always-on plus should go.
- The lane hit band is still a fixed box, which lags in Safari.
- Row chrome anchoring to an absolutely positioned sibling is untested in Safari and Firefox.
- Census changes against the reference: 57 of 409 playground keys move, and Johannes decides correction versus regression.
- **A node mounted twice collides below its first level.** Keys are unique only one array deep. The fix is unique occurrence ids in the registry, then a hash of the array id in the public CSS names.

**Proposed way forward, if Johannes wants it**
1. **Port the playground and the nesting lab** as Svelte demo routes in `packages/svelte/src/routes`, adapted to the current API.
   - Why: they are the test bed for every geometry decision, and that is the part Johannes asked about ("where is the route with table, tabs, accordion?").
   - Downsides: about 30 components to adapt to an API that moved since 0.14.0 (inserters, cardinality, keys). Svelte only, unless React and Vue ports are wanted.
2. **Port key-based identity (item 4 above) to all three bindings.**
   - Why: it is the general fix for index-shift costs. It would also replace most of the Vue live-path work in section 2.
   - Downsides:
     - It changes the DOM contract (`data-path` goes away), and core's `dom_selection.ts` reads `data-path`.
     - Public helpers (`path_of`, `element_at`) become the way in.
     - Three bindings at once.
     - The shared-node collision needs a decision first.
3. **Port the nesting chrome only after Johannes settles the open design decisions.**
   - Downsides:
     - Large CSS, duplicated in three bindings and checked by `lint:styles`.
     - Unverified in Safari and Firefox.
     - Pixel differences against main that he has to judge by eye.
     - `pnpm lint:css-values` forbids comments inside CSS values, which the branch's CSS may have.

## 4. Open: smaller regressions against main

These were measured before `5a5e663`. Re-measure first. Acceptance for each: at or below main in the bench at 2,000 and 6,000 blocks.

- **Svelte at 6,000 blocks: scroll 1.25× main, caret 1.29×.**
  - Not diagnosed.
  - Suspects: per-node work that scales with the document rather than the viewport (near sets, the selection-frame bookkeeping from `da53b50`).
  - Start with `--benches scroll,caret --sizes 6000 --frameworks Svelte` and count derived runs with an own-code counter.
- **React heap: 54 MB against main's 41 MB at 2,000 blocks.**
  - Likely the per-component `KeyedSubscription` state and the per-key listener Sets in `packages/core/src/lib/reactive.ts`.
  - Idea: share empty key sets, and store a single listener without a Set.
  - Downside: more special cases in hot code.
- **React caret at 6,000 blocks: still about 20 ms**, so something is still O(n). Not diagnosed.
- **Vue size at 2,000 blocks.** Heap 79 MB against 68 MB, JS 258 KB against 220 KB. Live paths would add a little more; check before adding.

## 5. Open: limits of the ported Tab, Esc and type-to-create (`5a5e663`)

The first two are in the README; the last two are not.

- **Composition at a node caret inserts nothing.** This covers dead keys, input methods and Android keyboards. Each binding's `compositionstart` drops the DOM selection at a non-text selection.
  - Fix: create the node on `compositionstart` and let the composition run in its first text property.
  - Downside: the node exists before the input is committed, and must be removed if the composition is cancelled.
- **Escape is always taken while anything is selected.** `SelectParentCommand` is always enabled then, so Escape reaches an app's own keymap scope only once nothing is selected.
- **Read-only text can be a Tab stop.** Text inside a `contenteditable="false"` ancestor still gets one, because only fields with the attribute themselves are skipped (`find_adjacent_field` in `packages/core/src/lib/dom_selection.ts`).
- **Not tested on devices.** A real keypress at a gap caret was checked with headless Playwright in all three demos, but not on iOS, Android or Safari.

## 6. Branches not merged (ask Johannes before porting)

- `op-engine/4-history` (`history_for`).
- `fix/node-scroll-after-relayout`.
- `canvas-ref-bindable`.
- `text-selection-anchor-spans`: a draft or WIP.
- `insertion-geometry`: see section 3.

## 7. Housekeeping

- `packages/core/src/lib/clipboard.ts` lines 188 and 190 carry two `no-explicit-any` lint warnings that predate this work. They are not errors.
- Before committing:
  - Revert `packages/vue/src/main.ts`.
  - Delete `scripts/bench/__prof.mjs`.
  - Run `pnpm lint`, `pnpm check` and `pnpm test` at the root.
  - Run an independent review round on the diff.
