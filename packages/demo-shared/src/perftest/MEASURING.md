# Measuring layout and render cost

The perftest suite in this folder answers "is this framework or this change faster for the usual operations": run
`pnpm perftest` (or open `/perftest` on `pnpm build:site && pnpm preview:site`). This note is for the measurements
the suite does not cover: the layout cost of a CSS change, one interaction in a large document, or the reason for a
regression. It collects the method that held up in earlier performance work on Svedit.

## Set up a fair comparison

- Measure production builds only. Dev builds add HMR, dev warnings and unminified Svelte, React and Vue internals.
- Build the reference (usually `main`) and the change separately and serve each on its own port, so neither can
  load the other's cached modules. Load every build fresh: a new tab, and a cache-busting query (`?v=2`) after a
  rebuild.
- Pin the viewport size. Culling, anchor names and layout all depend on how many nodes are near the viewport, so a
  different window size is a different experiment. The headless runs (`pnpm perftest`, vitest) do this for you and
  are the most repeatable; a visible or hidden browser pane throttles timers and frames.
- Interleave the builds: A, B, B, A, repeated, rather than all runs of A and then all runs of B. Take at least five
  samples each and compare the minimum and the median; the minimum shows the cost without noise, the median shows
  what users get.
- Keep `visibility_culling` on (the default). Turn it off only to measure the worst case on purpose.

## Time one change

Use only what the page itself offers: `performance.now()`, `getBoundingClientRect()`, `getComputedStyle()` and the
editor's own API. Leave out remote-debugging drivers, the JavaScript self-profiler, source-map demangling and global
patches of browser APIs: they change what is measured and make a result hard for others to repeat.

- Time a change until the DOM is updated: apply it, flush the framework (Svelte and React: `flushSync`, Vue:
  `nextTick`), then force layout with one `getBoundingClientRect()` and stop the clock.
- Time a forced reflow on its own by toggling one node's `padding` and reading a rect, before and after the change.
- Attribute layout cost to editor chrome by hiding one kind at a time with a temporary rule such as
  `.node-gap { display: none }` and timing the same reflow again.

## The lab: one large Svelte document

`/perftest/lab` (Svelte demo only) mounts one generated document and nothing else, for timing a single interaction
at a size the suite does not run. The URL sets the document, so a fresh load is the experiment:

- `nodes=<count>` top-level nodes (default 200), `editable=0` for the read-only view, `culling=0` to mount every node.
- `shared=<0-100>` makes the document share nodes: the page's header and footer are one nav node, and every
  `round(100 / shared)`-th body slot holds a 3×3 table that the body references twice, so its rows and cells are
  copies (named `<id>__<k>`).
- `ids=uuid` gives nodes the library's default id shape (`node_<UUID>`) in place of the demo's shorter ids.

The metrics row shows the element count inside the editor and the number of gap markers: read those first (see
"Count before you time"). From the console, `window.__bench` runs `enter(count)`, `type(count)`, `paste(m, mode)`,
`copy(m)`, `del(m)`, `undo()` and `resize(steps)`. Each reports the session change (`data`) and the update it causes
(`update`: the DOM update until `flushSync` returns plus one forced layout), in ms. `window.__perf` holds
`set_state({ nodes, editable, culling, shared, ids })`, `set_nodes(count)`, `apply_settings()` and the `session`.
Prefer a fresh load with URL parameters over `set_state` when comparing builds.

## Count before you time

Many costs scale with a count, and counting is cheaper and more stable than timing:

- **Anchor names.** In Chromium each layout pays about 1.5 ms per 1,000 elements with an `anchor-name`, and a name
  shared by several elements costs quadratically. Count the elements whose computed `anchor-name` is not `none`
  before and after a change, and check that no name occurs twice, before you read anything into a timing.
- **Inherited custom properties.** Rewriting an inherited custom property on 2,000 nodes was measured at 160 to
  300 ms, against 25 ms for a plain property. Prefer a non-inherited property or a class on the few elements that
  change.
- **`:has()` rules.** A generic `[data-type='node']:has(...)` rule is re-checked on every node for every selection
  change (125 to 435 ms per caret move at 2,000 blocks); a component-scoped rule costs 1 to 3 ms.
- **Re-runs.** To find out why a keystroke re-renders too much, add a temporary counter to your own code (a derived
  value, a render function, an effect), run the interaction once, and read the counts. Remove the counter before
  committing.
- **Substituted CSS size.** `node scripts/css_expand.mjs` prints how large an inset grows once its `var()` chains
  are substituted (see the root README, "Measuring how large gap CSS substitutes"). A few thousand characters per
  inset is the bar.

## Check that nothing else moved

A faster change is only an improvement if it renders the same. For gap chrome, capture the gap oracle before and
after (`VITE_ORACLE`, see the root README, "Checking gap chrome changes") and diff the runs with
`node scripts/oracle_diff.mjs`. The Svelte capture also covers the playground and the nesting lab (`<run>-playground`,
`<run>-lab`); the gap chrome's constraints are in `docs/insertion-geometry.md` at the repository root. For anything else, the suite checks that the DOM changed for each step, and the
binding test suites (`pnpm test`) pin the behaviour.
