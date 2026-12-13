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
- React and Vue have no per-item components of this kind. Vue's index-shift re-render (HANDOFF section
  2. is re-measured here, since this stage may replace that work.
- Exit: selection mapping, keyed rendering, anchor name and shared node tests green in all four suites;
  Enter at the start no slower than at the end in each binding, by the stage 0 bench.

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

### 4. Demo changes (three demos)

- The 17 demo files the branch changed: Paragraph without its wrapper, Story's `buttons-wrap`, ids on
  Link and Highlight, the playground table's needs, and whatever of `demo_config` survives stage 2.
- Exit: the three demos match each other in the oracle; differences against `main` are explained.

### 5. Docs and remaining tests

- README sections of the branch, rewritten for the monorepo; `docs/insertion-geometry.md`, the lab and
  identity notes. The 1,840-line handover is history: what a maintainer needs moves into
  `docs/insertion-geometry.md`, the rest stays on the branch.
- The remaining geometry tests and the exercise split; per-package `CLAUDE.md` notes.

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
