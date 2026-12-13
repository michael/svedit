# Insertion geometry port plan

Written 2026-12-13. Branch `combined-with-insertion-geometry`, on top of `perf-fixes-from-benchmarks`.

## Goal

One pull request against `michael/svedit` `main` that Michael can review: the combined line (the open
PRs and local branches, brought up to `main`) plus the whole `insertion-geometry` branch, in the
monorepo, for Svelte, React and Vue.

Done means all of this holds:

- `pnpm lint`, `pnpm check`, `pnpm build`, `pnpm build:lib` and `pnpm test` (all four suites) pass.
- In Svelte the gap chrome is box-identical to the `insertion-geometry` build on the playground and the
  lab. On the demo, which differs between the two lines, it is compared with a `main` build and every
  difference is listed and explained. React and Vue are box-identical to Svelte on the demo and on a
  small set of nesting fixtures.
- The benchmark is at or below `main` at 2,000 and 6,000 blocks in all three bindings, or each
  regression is measured, explained and accepted by Johannes.
- Checked by eye in Chromium, Safari and Firefox, and on iOS for the touch paths.
- Johannes has tested it by hand. Only then: push and open the PR.
- The PR is reviewable: a description that leads through it, commits that each do one thing, docs up to
  date, no leftovers (handoff notes, debug code, plan files).

## Rules that hold throughout

- Work only in this worktree. Never touch Johannes's own checkouts or their dev servers.
- Local commits are fine once lint, check and the tests pass and an independent review round has run.
  No push, no PR before Johannes has tested by hand. No attribution lines.
- Root fixes, no patches around a symptom. No new props or options a consumer must know.
- CSS and HTML before script. No `/* */` inside a CSS declaration value. Styles identical across the
  three bindings (`pnpm lint:styles`).
- snake_case for own identifiers, sentence case in comments and headings; a comment says why the code is
  there.
- The suite runs once per stage, headless. Failures are checked against the last green commit before
  they are believed.

## Where things stand

|                                              |                                                                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `origin/main`                                | 0.16.3, monorepo: `packages/core` plus Svelte, React, Vue. The local `main` is stale (0.15.2).                                              |
| Combined line (`perf-fixes-from-benchmarks`) | 94 commits over `origin/main`, 202 files, about +32,000 lines, local only                                                                   |
| `insertion-geometry`                         | 140 commits over 0.14.0, single package, 121 files, about +15,000 lines                                                                     |
| Already on the combined line                 | shared gap and marker geometry, `--node-caret-extent`, row flow coordinates, anchor names near the viewport                                 |
| Not on it                                    | key-based identity, nesting chrome, the gap rules and fixes of 2026-12-11 to 13, playground and labs, the demo changes, most tests and docs |

`insertion-geometry` by area: library 21 files (+3,900), playground 35 files (+2,700), tests 29 files
(+3,900), docs 5 files (+3,200), scripts 4 files, demo 17 files.

The two lines solved some of the same problems differently. These have to be reconciled, not copied:

|                          | Combined line                                              | `insertion-geometry`                                                                            |
| ------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Item keys                | `id:occurrence`, in the bindings and in core's `rebase.ts` | mount names `<id>__<k>` (`build_copy_numbers`, `mount_key`)                                     |
| Index shifts in Svelte   | `NodeArrayItem.svelte`, `stable.svelte.ts`, `PathTracker`  | `node_array_items.svelte.ts`, `property_identity.ts`, `NodeHandle` in the `svedit_node` context |
| DOM to model             | `data-path` on elements, read by core's `dom_selection.ts` | registry lookups by key (`path_of`, `element_at`), no `data-path`                               |
| Per-node change tracking | change keys in core (`Store.subscribe_key`, `node:<id>`)   | per-node versions in `Session`, likely superseded                                               |
| Shared stylesheets       | animations and colors, checked by `check_style_drift.mjs`  | adds `svedit-nesting.css`                                                                       |

## Strategy

**Port by stage, not by merge.** The two lines split before the workspace existed, and the library was
since divided between core and three bindings. A merge would conflict in every library file and prove
nothing. Each stage is rebuilt on the current API and checked against the branch.

**The branch is the oracle.** `/Users/johannes/GIT/svedit-insertion-geometry` stays untouched as the
reference build. The gap oracle records every gap and marker box; the port is diffed against it box by
box. Tests ported from the branch are the second check, the eye the third.

**Svelte first inside a stage, then React and Vue against Svelte.** Svelte is compared with the branch;
the other two are compared with Svelte through the same oracle, so a difference names its binding.

**Framework-free logic goes to core once.** Whatever the branch added to `Svedit.svelte`, `Session`,
`Transaction`, `utils` or `doc_utils` that needs no framework lands in `packages/core`, with core tests.

**Where both lines have a mechanism, one survives.** It is chosen by measurement, once, in stage 1, and
the other is removed.

## Stages

Each stage ends with: lint, check, build and all suites green; an oracle diff where the stage has one; a
look in the browser; an independent review round with its findings acted on; one or a few local
commits. A stage that cannot meet its exit is not papered over: see "When a stage does not hold".

### 0. Baseline and tooling

- Record the benchmark per binding for the combined line as it is, and for `origin/main`.
- The oracle: the target's capture test covers only the demo, and `gap_oracle.js` keys boxes by
  `dataset.path`, which stage 1 removes. Key it by array id and slot, as the branch does, and make both
  builds produce comparable captures. Capture the demo on a `main` build as its reference.
- Add a bench for Enter at the start against Enter at the end of 2,000 blocks; stage 1 is judged by it.
- Read the branch's decision register (`docs/insertion-geometry-handover.md`, section 9) and mark what
  the work of 2026-12-11 to 13 already settled (frames removed, gaps always show, edge rule in CSS).
- Exit: reference captures and baseline numbers written down.

**Results (2026-12-13).** Benchmark: `node scripts/bench/run.mjs --reference c714c48 --sizes 2000,6000
--cycles 2`, Apple M1 Pro, Chromium 159, medians in ms. "Main" is `origin/main` (0.16.3), "combined" the
combined line at `25d8b0e`. `enter` is Enter at the end of the document, `enter_start` Enter at the end
of the first text node (new in `scripts/bench/suite.js`). The run shared the machine with test runs, so
read differences under about 10% as noise.

| Binding, blocks | `enter` main | `enter` combined | `enter_start` main | `enter_start` combined | start / end, combined |
| --------------- | -----------: | ---------------: | -----------------: | ---------------------: | --------------------: |
| Svelte, 2,000   |         47.1 |             43.8 |                 94 |                   99.1 |                  2.3× |
| Svelte, 6,000   |          119 |              123 |                260 |                    262 |                  2.1× |
| React, 2,000    |          103 |             75.3 |                475 |                    345 |                  4.6× |
| React, 6,000    |          330 |              203 |               1859 |                    875 |                  4.3× |
| Vue, 2,000      |          476 |              130 |                692 |                    806 |                  6.2× |
| Vue, 6,000      |     (failed) |              860 |           (failed) |                   8857 |                 10.3× |

`origin/main` in Vue at 6,000 blocks did not finish the suite within the runner's 5 minutes, in all four
runs. The other metrics, combined against main: Svelte within noise except `select_all` (0.6×); React
0.4× to 0.9× on every timing; Vue 0.04× to 0.9× except `delete` (1.1×), `undo` (1.3×) and `enter_start`
(1.2×) at 2,000 blocks. Full tables: the run's log, not kept in the repository.

Oracle: `scripts/gap_oracle.js` keys a box by its array's id and its slot and records what an anchor
points at, not its name, so builds that name elements differently compare. Captures (git-ignored, under
`.vitest/oracle/`): `reference/main-demo` (the demo on a `main` build), `reference/insertion-geometry/`
(`playground`, `lab`, `demo`), `svelte/base`, and per binding one capture per stage. The reference
build captures identically twice (0 differences); Svelte, React and Vue on the combined line show 0
differences among each other; the combined line against `main` on the demo shows 0 differences over 548
boxes.

Decision register (handover section 9): 9.1 to 9.5, 9.8, 9.9 and 9.13 describe frames, tabs, lanes and
the ladder, which the branch removed later and which are not ported. 9.11 (one grey, nothing fades),
9.12 (one plus glyph as a mask), 9.16 (flow switch as container queries), 9.20 and 9.21 (row flow in
flow coordinates) stand; the combined line already has 9.16, 9.20, 9.21, 9.24 and 9.29. 9.23, 9.25,
9.28, 9.30, 9.33 and 9.34 are stage 1. 9.26 (index attributes stamped in one pass) is superseded by
9.34. The work of 2026-12-11 to 13 settled: gaps between nodes always show, an edge gap hides only where
an enclosing array flows the same way (in CSS), frames are gone.

### 1. Identity: reconcile, then port (core and all three bindings)

- Key spelling `<id>__<k>` everywhere public (CSS anchor names, element ids) and as the render key; the
  first copy stays bare. Core's `rebase.ts` keeps its id and occurrence pair. The README notes that a
  consumer's own ids must not contain `__`.
- Decide which Svelte mechanism absorbs index shifts, by the stage 0 bench, and remove the other.
- "The view never carries an index": no element carries `data-path`; the registry maps DOM and model by
  key; arrays publish per-key records; `NodeHandle` in the node context. Branch commits
  `6cce4e5`..`b22cf21` and what later built on them. Core's `dom_selection.ts` moves to the registry's
  lookups; `path_of` and `element_at` become public API.
- Shared nodes: the branch implemented copy names on 2026-09-18 (`docs/node-identity-plan.md`, with
  `shared_nodes.svelte.test.ts`). Port that; step 6 of that plan is still Johannes's.
- Check that `2e3c7a5` and the per-node versions are superseded by the op engine and core's change keys,
  and drop them if so.
- React and Vue have no per-item components of this kind. Vue's index-shift re-render (HANDOFF section 2. is re-measured here, since this stage may replace that work.
- **Strategy (2026-12-13): the combined line's mechanism stays.** Its per-key components (`NodeArrayItem`,
  `Stable`, `KeyedState`, `NodeArrayState`, the registry's pins) already absorb index shifts, and the
  op engine and change keys in core depend on them. Only identity changes: keys are node names, anchors
  are named by key, no element carries a path, and a `DomIndex` in core maps DOM and model for all three
  bindings. `PathTracker`, `pin_key`, `pin_scope_of` and `item_key` are removed. The branch's `Item`
  records, `NodeHandle` and per-node versions are not ported; core's `node:<id>` keys do what the
  versions did.
- Exit: selection mapping, keyed rendering, anchor name and shared node tests green in all four suites;
  Enter at the start no slower than at the end in each binding, by the stage 0 bench.

**Results (2026-12-13).** Tests: core 463, Svelte 277, React 262, Vue 267, all green; `pnpm lint`,
`pnpm check` and `pnpm build` green. Gap oracle: 0 differences over 8 states against the capture taken
before the stage, and 0 between Svelte and React and between Svelte and Vue. Benchmark against the
combined line (`25d8b0e`), 2,000 blocks, 3 cycles, median per keystroke:

| Binding | `enter` before | `enter` after | `enter_start` before | `enter_start` after | start / end after |
| ------- | -------------- | ------------- | -------------------- | ------------------- | ----------------- |
| Svelte  | 39.3 ms        | 38.3 ms       | 87.3 ms              | 72.9 ms             | 1.9×              |
| React   | 66.6 ms        | 67.1 ms       | 280 ms               | 276 ms              | 4.1×              |
| Vue     | 124 ms         | 126 ms        | 753 ms               | 751 ms              | 6.0×              |

The stage adds no cost in any binding. Three regressions it first brought were removed at their cause:
in React every property handed `useSyncExternalStore` a new getter per render; in Vue each gap checked
its registration while it rendered, which made every gap depend on the array; in Svelte each item read
its node id from the array at its index, so every item re-read on every change.

The second half of the exit condition does not hold: Enter at the start is slower than at the end in
all three, as it was before the stage. The core is not the cause (the transform and commit take 0.8 ms
at the end and 1.1 ms at the start, at 2,000 blocks). What remains is each binding's work for the
shifted indices: every item's path, gap offset and index-dependent classes change. Svelte absorbs most
of it per item; React and Vue re-render each item. This is decision 1 of "Decisions that are
Johannes's" (live paths), and it stays open.

### 2. Nesting chrome and gap rules (all three bindings)

The nesting chrome and the rules of 2026-12-11 to 13 edit the same files and the same tests, so they are
one stage, ported in their final form and not replayed through their history. Frames, the ladder and
lane bands were removed on the branch and are not ported.

- `svedit-nesting.css` as a third shared stylesheet: imported by each binding's `Svedit`, bundled by
  `build:lib`, and added to `check_style_drift.mjs`.
- One active array per axis, the hidden-gap click, keeping the clicked caret when focus returns,
  `--svedit-depth`.
- Level stepping with the arrow keys (`LevelStepCommand`). On the branch the demo's keymap binds it,
  which is something a consumer has to know. Find a form that needs no consumer wiring, or bring the
  choice to Johannes.
- Gaps between nodes always show; an edge gap hides only where an enclosing array flows the same way;
  the minimum gap as reference for a single-column row array; no selection colour in a gap; the shorter
  row-flow insets.
- Reconcile with the three perf commits on the combined line, which changed the same gap and marker
  code (column insets through a style query on `--row: 0`, selected-node frames near the viewport,
  `b11d385`).
- Exit: all suites green; on the demo, the oracle against the `main` capture shows only differences that
  are listed and explained. The comparison with the branch comes in stage 3, when its fixtures exist.

**Result (2026-12-13).** Done in all three bindings. Strategy: the combined line's gap geometry stays
(merged insets, the column fast path through `@container style(--row: 0)`, `--_short`, the fallback for
browsers without style queries, `data-sent-to-back`), and the rules above are ported onto it. The
branch's own geometry differences (the seam for overlapping nodes, the dashed line as a background,
`cursor: text`, the zero-gap guard) are left for the stage 3 comparison with the branch.

- The active arrays live in each binding's visibility registry, by array id; the rule itself is
  `packages/core/src/lib/nesting.ts` (`active_arrays`, `arrays_under_press`, `gap_at_point`). An array
  that turns at a breakpoint re-activates (on its own resize, and on a window resize).
- The hidden-gap click renders the pressed arrays as active and asks the browser what is under the
  pointer: synchronously in Svelte and React, after `nextTick` in Vue (before the mousedown of the same
  press). Checked with real clicks in the three demos.
- `LevelStepCommand` is in core and bound in the demos' keymaps, like Tab and Escape. Whether it moves
  into the editor is an open question for Johannes.
- Oracle against the `main` capture, 8 states, identical in the three bindings. Differences, all
  intended: the plus symbol (5px SVG mask, was 6px gradients), the caret (1px, no halo), z-index plus
  `--svedit-depth`, the list's two edge gaps hidden while idle (16 gap boxes, 12 markers) and the body's
  two gaps beside the list while the list holds the selection (4 markers). No box that still shows
  moved.
- Tests: core 467, Svelte 286, React 271, Vue 276.

### 3. Playground and labs

- `src/routes/playground` (about 30 components, schema, config, doc), `src/routes/lab/nesting` and the
  perftest lab (`LabPage.svelte`, `Nav.svelte`, `lab_schema.ts`, the `shared=` and `ids=` parameters) as
  Svelte routes, on the current API (inserters, cardinality, keys).
- The branch's tests for stage 2: `active_axes`, `interior_gaps`, `hidden_gap_click`, `shared_nodes`,
  `single_column_wrap`, `gap_selection_paint`, and the older geometry tests that use these fixtures.
- For React and Vue: a small set of nesting fixtures (a table of rows of cells, nested sections, a
  wrapping row) as test components, so the same tests and the oracle run in all three. The full
  playground stays Svelte only unless Johannes wants it elsewhere.
- Exit: in Svelte the oracle diff against the branch is zero or explained on playground and lab; the
  ported tests pass; React and Vue match Svelte on the fixtures.

**Result (2026-12-13).** Done.

- Playground and nesting lab are Svelte routes (`/playground`, `/lab/nesting`); the perftest lab is
  `/perftest/lab` (Svelte only), with `shared=` and `ids=` as options of `generate_perf_document` whose
  default output is unchanged. Not ported from the lab: the JS profiler, the prototype patching and the
  timer-based FPS and matrix tests, which contradict `MEASURING.md`.
- The comparison with the branch brought the rest of its chrome over, in all three bindings: the wrap
  marker and the trailing marker on the row's end, the seam of overlapping nodes on the leading edge of
  the node on top with the selection lift, the dashed line as a background, the text cursor over gaps,
  per-flow edge-marker padding. `--_short` is gone; its case computes the same value.
- Oracle against the branch (Svelte, 48 states, 11,266 boxes): the lab is identical, the playground
  differs by rounding under 0.5px (1,960 boxes) and two boxes inside a closed `<details>`, the demo by
  the vertical offset of its different text.
- The branch's tests run in Svelte on the playground; React and Vue run the same seven files (16
  cases each) on a shared fixture, `packages/demo-shared/src/nesting_fixture.ts`.
- Cost of the seam on the column path, against stage 2 at 2,000 blocks: layout 1.03 to 1.07 times in
  the three bindings, the rest flat. Taken up in the performance round.
- Tests: core 467, Svelte 335, React 289, Vue 294.

### 4. Demo changes (three demos)

- The 17 demo files the branch changed: Paragraph without its wrapper, Story's `buttons-wrap`, ids on
  Link and Highlight, the playground table's needs, and whatever of `demo_config` survives stage 2.
- Exit: the three demos match each other in the oracle; differences against `main` are explained.

**Result (2026-12-13).** Done.

- The branch changed 12 demo files outside the playground and labs. Already present on the combined
  line: ids on Link and Highlight, Story's `buttons-wrap`, the anchor names in Toolbar and
  LinkActionOverlay, `LevelStepCommand` in the keymap.
- Ported to the three demos: Paragraph without its wrapper (the node carries the padding, the `<p>` the
  measure), ids by `node_key_of` on Code, Emphasis, Strong and Section, `?nocull` in `demo_session.ts`.
- Oracle: no difference before and after in the three bindings, none between the bindings. Against
  the branch's demo capture the differences are the stage document's image (99px from story_5 down), a
  shorter list item (24px more below the list) and marker widths that round to 16px.
- Tests: core 467, Svelte 335, React 289, Vue 294.

### 5. Docs and remaining tests

- README sections of the branch, rewritten for the monorepo; `docs/insertion-geometry.md`, the lab and
  identity notes. The 1,840-line handover is history: what a maintainer needs moves into
  `docs/insertion-geometry.md`, the rest stays on the branch.
- The remaining geometry tests and the exercise split; per-package `CLAUDE.md` notes.

**Result (2026-12-13).** Done.

- `docs/insertion-geometry.md` describes the model, which gaps show, overlap, wraps, tokens, identity,
  the constraints and how to verify a change. The README gained "Nested arrays while editing",
  "Overlapping nodes", "Gap and marker class names", "Playground and labs" and the new tokens; the
  breaking changes are under "Upgrading from 0.16".
- Of the branch's remaining tests, three files had no counterpart (`dom_boundary`, `reveal_children`,
  `node_readers`: 8 cases, all pass). The others exist under other names or test what was not ported
  (`resolve_property`, `NodeHandle`, `get_array_indices`).
- Tests: core 467, Svelte 343, React 289, Vue 294.

### 6. Hardening

- Benchmark all three bindings against `origin/main` at 2,000 and 6,000 blocks. The open regressions of
  the combined line (HANDOFF section 4) are settled here too, since the PR carries them.
- Layout cost of the chrome: a selection step on the 30-row playground table no slower than on the
  branch (40ms), and no difference against the stage 0 numbers with culling on.
- Other browsers: I check Firefox and Safari where a tool reaches them and say plainly where none does.
  Safari on iOS, and any browser I cannot drive, is Johannes's check, with a list of what to look at
  (row chrome anchored to an absolutely positioned sibling is untested there).
- The exercise sweep, opt-in, once.
- Three review rounds in fresh sessions, each given Johannes's requests verbatim, this plan and the
  rendered result: correctness, cross-binding consistency, and a reader's pass over docs and comments.
  They review again after the fixes.

**Result (2026-12-13).** Done, except other browsers.

- Benchmark against `origin/main` (`c714c484`), branch / main:

  |                | Svelte 2k | Svelte 6k | React 2k | React 6k | Vue 2k |
  | -------------- | --------- | --------- | -------- | -------- | ------ |
  | mount          | 1.08      | 1.05      | 0.94     | 0.96     | 0.88   |
  | layout         | 1.03      | 1.04      | 0.37     | 0.20     | 0.37   |
  | caret          | 0.45      | 0.51      | 0.23     | 0.63     | 0.06   |
  | type           | 0.71      | 0.91      | 0.22     | 0.38     | 0.02   |
  | enter          | 0.89      | 0.96      | 0.69     | 0.60     | 0.10   |
  | select all     | 0.57      | 0.56      | 0.70     | 0.67     | 0.66   |
  | resize         | 0.85      | 1.06      | 0.60     | 0.41     | 0.52   |
  | scroll         | 1.00      | 0.85      | 0.81     | 0.67     | 0.78   |
  | paste          | 0.96      | 1.09      | 0.77     | 0.67     | 0.18   |
  | delete         | 0.83      | 1.08      | 0.69     | 0.47     | 0.86   |
  | undo           | 1.01      | 0.96      | 0.83     | 0.54     | 0.88   |
  | enter at start | 0.88      | 0.90      | 0.64     | 0.43     | 0.81   |
  | heap           | 1.16      | 1.16      | 1.46     | 1.48     | 1.31   |

  Vue at 6,000 blocks has no comparison: `main` does not finish the suite within five minutes there.

- Performance round. Column markers re-substituted the row-only custom properties on every layout
  pass; each style file now resets its own in column arrays, and `pnpm lint:row-resets` guards the
  lists (Svelte layout 1.16 to 1.03 times `main`). In Vue an equal path handed down by a parent
  re-render queued a job per item of the array; the array keeps its path until it changes (delete,
  undo and Enter at the start 1.2 to 0.85 times `main`).
- Open against `main`: Svelte mount 1.05 to 1.08 times (registration by name, a second attachment per
  node); heap 1.16 to 1.48 times (per-node and per-gap state of the names and the active arrays); JS
  1.14 to 1.24 times.
- Reviews: correctness, cross-binding consistency, standards and spec, each in a fresh session, then
  a second round on the fixes. Acted on: forced arrays restored in a `finally`; touch and pen presses
  land only on a tap; a press on a control in node chrome is left alone; a freshly inserted nested
  array finds its cross-axis partner; the resize listener is not re-added after unmount; shared
  logic moved to core (`get_selection_pins`, `should_position_gap`, the stray-caret dev warning).
- React and Vue gained the Svelte-only tests and server-render tests. The oracle on the shared
  fixture (6 documents, 19 states, 343 boxes) shows no difference between the bindings.
- The exercise sweep (`VITE_EXERCISE=1`) passes.
- Not done: Firefox, Safari and real touch or pen devices. Nothing here drives them.
- Tests: core 477, Svelte 360, React 328, Vue 337.

### 7. Ready for the pull request

- Rebase onto current `origin/main`; resolve; rerun everything.
- Shape the history: commits that each do one thing and pass on their own, in an order a reviewer can
  follow (core, then bindings, then demos, then docs).
- Remove `HANDOFF.md`, `VUE_LIVE_PATHS_DESIGN.md` if obsolete, this plan, bench leftovers not meant for
  `main`, debug code.
- Version, changelog and the list of breaking changes.
- The PR description: what it is, how to read it (a map of the commits), what was measured, what is
  deliberately not in it, which open PRs it supersedes. An explainer of the diff by area.
- Johannes tests by hand. On his word: push to the fork, open the PR against `michael/svedit`.

## Decided

- **Key spelling: `<id>__<k>`** (2026-12-13). A colon is not valid in a CSS name or an element id
  without escaping; `id:occurrence` was only an internal render key on the combined line.
- **`data-path` is removed, with no deprecation period** (2026-12-13). Keeping it correct means rewriting
  it below every insert, which is the cost this work removes. `path_of(element)` and `element_at(path)`
  replace it; the README example that reads `[data-path]` is rewritten, and the change is stated loudly
  in the changelog and the PR description.

## Decisions that are Johannes's

1. Vue live paths (HANDOFF section 2), still waiting for an answer; stage 1 may make it moot.
2. Arrow-key level stepping, if it cannot be had without consumer wiring (stage 2).
3. Pixel differences against `main` on the demo: correction or regression, case by case (stage 2).
4. Playground in React and Vue, or Svelte plus fixtures (stage 3).
5. Any benchmark regression that cannot be removed (stage 6).
6. Whether `docs/spreadsheet-grid-plan.md` belongs in Michael's PR (stage 5).
7. One PR of this size, or the same work as a stack Michael can take in order. The plan builds one line
   either way; the split is decided at stage 7.

Each is brought with what was found and a recommendation, when its stage is reached. Work that does not
depend on the answer continues meanwhile.

## When a stage does not hold

The plan expects strategies to change. The rule is to change the technique, not the bar.

- **A port cannot match the branch box for box:** find the cause in the target's own changes first (the
  perf commits, the anchor culling). If the target is right and the branch wrong, the difference is
  recorded as a correction and shown to Johannes.
- **React or Vue cannot express what Svelte does** (per-item components that absorb index shifts exist
  only in Svelte): the behaviour is kept and the mechanism is the binding's own. If the cost is the
  problem, the stage stops for a measured comparison of alternatives before more code is written.
- **Key-based identity proves too wide for one stage:** it is split along the seam core, Svelte, then
  React and Vue, with `data-path` kept until the last binding is over.
- **A technique regresses layout cost:** measure with the lab hooks, isolate with a probe, and fix the
  cause. Known levers and limits are in `docs/insertion-geometry.md` (substituted inset size, number of
  anchored boxes per containing block, anchor names).
- **A test is flaky:** compare with the last green commit; a real flake is fixed or quarantined with a
  reason, never retried into passing.

## Not in this work

- The first-class spreadsheet grid (`docs/spreadsheet-grid-plan.md`).
- A library feature for seams shared across sibling arrays; the table keeps its playground CSS.
- Per-array containing blocks for the gap chrome.
- The branches HANDOFF section 6 lists as not merged.

## Size

Stages 1 to 3 are the bulk. Stage 1 is the widest and the riskiest, because it changes the DOM contract
in core and three bindings at once. An honest estimate is several long sessions; the plan is written so
that each stage leaves the branch green and committed, and the work can stop and resume at any stage
boundary.
