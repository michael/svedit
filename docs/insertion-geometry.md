# Insertion geometry

How Svedit draws the insertion points of a node array, for whoever changes that code. The README says what a consumer can rely on (see "Node array CSS tokens", "Anchor names", "Nested arrays while editing" and "Gap and marker class names" in [`README.md`](../README.md)). This document says how it works, what must stay true and how to check a change.

The same model holds in the Svelte, React and Vue bindings. File names below are the Svelte ones; React and Vue have the same components (`NodeGap.tsx` with `NodeGap.css`, `NodeGap.vue`) and the same CSS, kept identical by `pnpm lint:styles`.

## The model

Svedit reads every editing affordance of a node array back out of the layout: where the gaps are, where the node caret draws, what counts as between two nodes. The stylesheet holds the layout, the document holds the identity, and a media query can restyle an array without any script learning about it. Three rules follow, and every change is measured against them:

- **Layout facts stay in CSS.** No prop, config field or script measurement says how an array flows or where a node's box is. A component declares `--row` next to its `flex-direction`, and moves a node's reference box with `anchor-name` (README, "Moving a node's anchor").
- **The content has the same DOM structure in edit and read mode.** Nodes, properties and arrays are the same elements, and every array has a `.node-gap` element before each node and after the last in both modes, so sibling and `:nth-child(… of …)` selectors match the same way. What exists only while editing: the `.svedit-selectable` inside each gap, the flow box, the markers and the empty-array placeholder. In read mode a gap is an empty `<div class="node-gap">`.
- **Cost follows the viewport, not the document.** Nothing the chrome does may grow with the number of nodes outside the viewport.

### Gaps and markers

Each insertion point of an array is two elements:

- A **gap** (`NodeGap.svelte`): a `.node-gap` wrapper with `display: contents` and, inside it, the `.svedit-selectable` hit area holding one `<br>`. It sits in DOM order between the nodes, so the browser's caret can stop in it and a drag can select across nodes. A click or an arrow key that lands in it becomes a node caret.
- A **marker** (`NodeGapMarkers.svelte`): a `.gap-marker` with `contenteditable="false"` and `pointer-events: none`, rendered after the array's last gap. It paints the dashed line and holds the node caret (`NodeCaret.svelte`) and the consumer's `node_gap_tools` while its gap has the caret.

They are two boxes on purpose. Where they coincide (a column gap, a row gap between two nodes on one line) one box would do. At a row wrap, after the last node of a row and at a clamped edge the marker is narrower than the hit area or sits elsewhere, and a pseudo-element of the gap cannot measure that: an element can only anchor to a descendant of its containing block.

The kinds pair up:

| Position          | Gap                              | Marker                       |
| ----------------- | -------------------------------- | ---------------------------- |
| Between two nodes | `.node-gap.gap-after:not(.last)` | `.gap-marker.gap-mid`        |
| Before the first  | `.node-gap.gap-before`           | `.gap-marker.gap-edge.first` |
| After the last    | `.node-gap.gap-after.last`       | `.gap-marker.gap-edge.last`  |
| In an empty array | `.node-gap.gap-before.empty`     | `.gap-marker.gap-empty`      |

A gap and its marker read the same anchors under the same names and derive the same quantities. Those rules are declared once, in the style block of `NodeGap.svelte` ("The geometry a gap and its marker share"), with zero specificity. Each component adds only what differs: minimum sizes, how far an edge reaches past its node (`--_reach`: the edge gap for a hit area, the minimum gap size for a marker), and where a wrap or trailing box ends (`--_near`, `--_far`).

### The reference box

Gaps, markers, the node caret and the selection outline never refer to a node element. They refer to an anchor name, passed inline as custom properties:

| Property   | Names                                                                     |
| ---------- | ------------------------------------------------------------------------- |
| `--_ref`   | the node a position is measured from: the previous node, or an edge's own |
| `--_next`  | the next node (gaps between two nodes)                                    |
| `--_array` | the node array                                                            |
| `--_flow`  | the array's flow box, see below                                           |

`Node.svelte` passes a node's name as the inherited property `--node-anchor` and applies it with a zero-specificity rule, so a node component can move the reference box to a descendant in plain CSS. `--node-box` names the node element itself and is applied only where a component asks for it.

Across the flow axis a gap spans the reference node's edges, or the edges of the element named by `--node-caret-extent`. `Node.svelte` resets that token on every node, so it applies to the array it is set on and never to an array nested inside one of its nodes.

### Column flow

In a column (`--row: 0`) a gap between two nodes is centred on the whitespace between them and is at least `--node-caret-gap-min-size` high. An edge gap reaches `--node-caret-edge-gap` outward from its node, clamped by the containing block or by the element `--node-caret-boundary` names.

The general rules handle both flows with a multiplier: `--_R` is 1 in a row and `--_C` is 1 in a column, and `+ var(--_R) * 9999999px` inside a `min()` switches a column branch off in a row. A column is the common case, so a second set of rules inside `@container style(--row: 0)` states the column insets without the row terms. They give the same boxes. The query matches a literal `--row: 0` only; anything else, and a browser without style queries on custom properties, keeps the general rules. Inside the same query a marker sets the quantities that only a row reads to `initial`, each file the ones it declares, because a marker declares them on the box it positions and each one is substituted again on every layout pass. `pnpm lint:row-resets` fails when a column rule reads a name that is reset, or when a row-only name has no reset.

### Row flow, in flow coordinates

A row can run either way: `direction: rtl`, `flex-direction: row-reverse` and `flex-wrap: wrap-reverse` need no rules of their own.

- `--_d` is the sign of the flow: +1 when the array advances to the right, -1 to the left.
- Every row position is a **flow coordinate**: `--_d` times the x of an edge. Further along the flow is larger, so `min()` and `max()` clamp with each operand written once and no direction switch.
- Only the inset turns back. A box from `S` to `S + L` along the flow has its inset at `min(d * S, d * (S + L))`. The same expression serves `left` and `right`: in `right` every `anchor()` is measured from the other edge, which flips `--_d` and shifts every coordinate by the same amount.

Two neighbours are on the same row when the next node's centre lies further along the flow than the previous node's by more than half the difference of their widths. This tells start-, centre- and end-aligned wrapping rows apart and still reads a row of overlapping nodes as one row. The vertical position cannot be asked: `anchor()` in `left` or `right` accepts only horizontal sides. Known limit: a node that starts and ends inside the node before it reads as a wrap.

### The flow box

`NodeArrayProperty.svelte` renders `<div class="svedit-array-flow">` as the first child of an array while editing and while the array is anchored: while the node that owns the array carries its anchor name (an array outside any node always is). The array carries its own anchor name under the same condition. It is absolutely positioned and hidden, and it measures two things once per array:

- **The flow sign.** Its left edge sits one pixel along the flow from the containing block's centre, so a gap reads the sign with one `anchor()`. The sign comes from the array's first two nodes when they share a row, and from the writing direction otherwise. Known limit: a `row-reverse` row whose first two nodes do not share a line runs the way `direction` says until a second node joins the first one's line.
- **The reference gap.** Its width is the whitespace between the first two nodes. A marker at a wrap or after the last node takes that width, so it reads as the gap the next node would have left. When the first two nodes do not share a row (one node per row), the reference gap is `--node-caret-gap-min-size`.

It is a box and not a custom property on the array, because a custom property holding `anchor()` is substituted as text into every declaration that reads it (see "Cost"). In a column no inset reads the flow box, so it is `display: none` there.

While an array is anchored, its first two nodes keep their anchor names wherever they are, because the flow box measures them. In an array that is not anchored they are named like any other node: while near the viewport or pinned by the selection.

## Which gaps show

A gap has a box only while it is **positioned**. `NodeGap.svelte` decides it per gap ("Which gaps show" in its script), and a marker follows its gap.

1. **Near the viewport.** A gap between two nodes needs both nodes near; an edge gap needs its node near and at the array's edge (a scrolled row hides the edge gap of a node that has not reached the edge). Everything else is `display: none`.
2. **Every gap shows wherever the selection is.** The insertion points do not come and go with the caret, in nested arrays too.
3. **An empty array's gap always shows.** It is the array's only way in.

A gap that holds an endpoint of a node selection always keeps a box, 0×0 if need be. The browser moves a selection endpoint out of a `display: none` element on the next drag or shift+click.

Fewer levels means fewer seams. Decorations of a paragraph (list items, quotes, accordion items) belong straight in the surrounding array, without a wrapper node; only a group with properties of its own gets one ("Flat items or a wrapper" in the README).

### Where arrays nest: one line per seam

Two arrays that flow along the same axis put gaps on the same seam: the gap after the last node of a nested column and the gap after the node that holds that column. Both show. They are told apart by where their lines start, which is the indentation the layout already has:

- **A press takes the deepest gap under it.** Hit areas stack by depth, and a gap starts at its array's own edge. So a press lands in the array whose line starts nearest before it: left of a nested list's indentation only the outer gap is there, right of it the list's own.
- **A nested edge keeps to a narrow band.** The edge gap of an array nested in one that flows the same way reaches `--node-caret-nested-edge-gap` (8px) past its node, for its hit area and its marker alike. The rest of the seam, and the text beside it, belong to the gap around it. In whitespace of 8px its line and that gap's line lie on each other; in wider whitespace it stays 4px from its node, the other in the middle. Its hit area is widened on both sides to the size of the smallest gap between two nodes (16px), so it covers the enclosing array's gap on that seam: along a shared line only the place along the line decides which array a press takes.
- **Each level has its own dash pattern.** Long dashes (9px on, 3px off) on the top-level array, short ones (3px, 3px) one level in, dots (1px, 2px) on every level below that, by `--svedit-depth`. Three patterns, so each stays recognisable; levels from the second one in share the dots. The periods (12px, 6px, 3px) all divide 12px and every line starts with a dash, so content that indents nested arrays by whole 12px steps gets one grid of dashes (the playground's outline does).
- **Where lines lie on each other, the deeper one covers the outer one.** A nested edge line paints over the canvas colour (`--node-caret-canvas-color`, `Canvas` by default), on top by depth, and leaves out its first 6px, so a seam shows the outer level's pattern up to where the deeper level begins, a clear 6px gap at that indentation, then the deeper level's pattern, without the two mixing. Only edge lines of arrays nested in one that flows the same way are backed: they are the only lines that lie on an outer line. Behind a tinted container, set `--node-caret-canvas-color` to its colour.
- **There is no insertion symbol**: a click on a gap places the node caret and inserts nothing, and a plus would promise an insert. A node gap tool offers the insert.
- **Pressing again steps out.** A press sends its hit area to the back (`data-sent-to-back`), so a second press on the same spot reaches the gap below, and after the outermost one the deepest again. That lasts while the pointer stays within 4px of the press; a press anywhere else starts at the deepest gap again.
- **The arrow keys** step one level where levels meet (`LevelStepCommand` in core). The demos and the playground bind it in their keymaps; the editor does not bind it itself. **Escape** selects the parent (`SelectParentCommand`).

Where nested arrays also start at the same edge (sections nested without padding), their lines differ only by the few pixels between the bands, and a press cannot aim at one of them: it takes the deepest, and pressing again or the arrow keys reach the others. Padding or an indentation on the nested container is what makes the levels visible.

### The same-axis test is CSS

`packages/svelte/src/lib/styles/svedit-nesting.css` counts three facts by inheritance, each with a registered integer property so the count is a number and not a growing `calc()` chain:

- `--svedit-depth`: 0 on the top-level array, one more per array nested in a node. Public and read-only.
- `--_svedit-in-row` and `--_svedit-in-column`: whether some enclosing array flows as a row or as a column.

Every array takes the value its enclosing node prepared (`--_svedit-…-next`), and every node prepares the next one, so no element refers to its own property. The gap asks `@container style(--row: 0) and style(--_svedit-in-column: 1)` (and the row twin) to know a nested edge. The flag says that some enclosing array flows that way, not that the nearest one does: a column inside a row inside a column counts as nested in a column. The flags follow `--row`, so they follow a breakpoint.

The file is one of three shared stylesheets (`svedit-animations.css`, `svedit-colors.css`, `svedit-nesting.css`). Each binding has its own copy, imported by its `Svedit` component; `pnpm lint:styles` fails when the copies differ.

## Overlapping nodes

Nodes that overlap (a fanned deck) leave no whitespace, and the centre of the overlap lies inside the node painted on top. The gap and its marker are then centred on the seam one sees:

- By default, the leading edge of the next node, which paints over the previous one.
- While the previous node is lifted, that node's trailing edge. A consumer lifts the node that holds the selection and selected nodes (`[data-holds-selection]`, `[data-selected]`) with a `z-index`, and raises the two z-index tokens above it (see "Overlapping nodes" in the README).

The visibility registry decides it (`lifts_previous`), for the gap and for its marker alike, and each sets `--_pf: 1` inline: asked in one place, the marker is never drawn on one seam while the click lands on the other. Selected nodes share one lift, so between two selected neighbours the later one is on top: the seam moves only when the previous node is lifted and the next one is not selected.

In the insets the seam is one term: half the overlap, negative while the nodes overlap and 0 in whitespace, added or subtracted by `--_pf`.

Stacking: hit areas sit at `--node-caret-gap-z-index` (1) plus `--svedit-depth`, markers at `--node-caret-marker-z-index` (2) plus the depth. Deeper arrays are on top, so a nested array's gaps stay above nodes that an outer array lifts.

A press sends the pressed hit area to the back (`data-sent-to-back`), so where two hit areas overlap a second press on the same spot reaches the one below (see "Where arrays nest").

## Row wraps and the trailing marker

At a wrap the hit area runs from the previous node's end to the array's end plus the edge gap. The marker is narrower: one reference gap wide (at least the minimum gap size), centred half a reference gap past the previous node's end. The trailing marker of a row with two or more nodes is placed the same way, so on a wrapped line it stands in one column with the marks between the nodes above. In a zero-gap grid both straddle the node's end, as the marks between nodes do.

A trailing hit area stops at the start of the node before the last one when that node starts further along the flow than the last node ends (a staggered two-column grid), so it never covers a node.

## Tokens

A consumer may set these. All are read by the gap, marker and caret styles.

Declared once, on `.svedit-canvas`, in `svedit-nesting.css` (layer `svedit-defaults`). The components read them without a fallback, so the value exists in one place. A consumer overrides them on `.svedit-canvas` or below; a value on an ancestor of the canvas does not get through.

| Token                    | Default | Meaning                     |
| ------------------------ | ------- | --------------------------- |
| `--node-caret-thickness` | 1px     | thickness of the node caret |

Read with a fallback where they are used, so they can be set on any ancestor of the array:

| Token                                                   | Default            | Meaning                                                          |
| ------------------------------------------------------- | ------------------ | ---------------------------------------------------------------- |
| `--row`                                                 | 0 on the canvas    | 1 for a row, 0 for a column                                      |
| `--node-caret-edge-gap`                                 | 24px               | how far an edge hit area reaches past its node                   |
| `--node-caret-gap-min-size`                             | 16px               | minimum size of a hit area and a marker along the flow           |
| `--node-caret-nested-edge-gap`                          | 8px                | how far a nested array's edge gap and marker reach past its node |
| `--node-caret-canvas-color`                             | Canvas             | the page behind the nodes, behind the start gap of a nested line |
| `--node-caret-boundary`, `-x`, `-y`                     | containing block   | anchor name of the element edge gaps clamp to                    |
| `--node-caret-extent`                                   | the reference node | anchor name of the element gaps span across the flow             |
| `--node-caret-gap-z-index`                              | 1                  | stacking level of hit areas, plus the depth                      |
| `--node-caret-marker-z-index`                           | 2                  | stacking level of markers, plus the depth                        |
| `--node-caret-gap-color`                                | `--editing-stroke` | colour of the dashed line                                        |
| `--node-caret-marker-inset`                             | 2px                | inset of the line along its length                               |
| `--node-caret-marker-padding`                           | 2px                | padding of a marker                                              |
| `--node-caret-empty-border`, `-radius`                  | 1px dashed, 3px    | outline of the empty-array marker                                |
| `--node-caret-bg`                                       | `--editing`        | colour of the node caret                                         |
| `--node-caret-shadow`, `--node-caret-border`            | none               | halo or border of the node caret                                 |
| `--node-caret-radius`                                   | 1px                | corner radius of the node caret                                  |
| `--node-caret-inset`                                    | the marker inset   | inset of the node caret along its length                         |
| `--node-caret-z-index`                                  | 20                 | stacking level of the marker holding the caret, plus the depth   |
| `--node-caret-blink-duration`, `--node-caret-animation` | 1.1s               | the blink                                                        |
| `--node-caret-row-inline-position`                      | 50%                | where the caret stands across a row marker                       |

Read-only: `--svedit-depth`.

Names that start with `--_` are internal and change without notice.

## Identity

The view never carries an index. A path holds indexes, and an index changes for every node after an insert, so nothing in the DOM is a path.

- **Names.** A node's name is its id. A node the document references more than once gets `<id>__<k>` for each copy after the first in reading order (`node_key_of` in core's `utils.ts`). The name is the element `id`, the render key and the stem of every anchor name: `--n-<name>` for the reference box, `--box-<name>` for the node element, `--p-<name>__<property>` for a text or custom property, `--a-<name>__<property>` for a node array, whose `data-array-id` is `<name>__<property>`. A marker is named `--gm-<array id>-<name of the node after it>` (`__end` after the last node), and an empty array's placeholder `--n-__ph-<array id>`. Node ids must not contain `__`.
- **Lookups.** Each editor has a `DomIndex` (core, `dom_index.ts`). Elements register under their name with a function that computes their path on read. `path_of`, `gap_of` and `element_at` are the only way from the DOM to the model and back; the selection mapping in core's `dom_selection.ts` uses them, and so do consumers through the command context. A custom `node_gap` or `node_gap_markers` component must register its element (`register_gap`, `register_marker`), or no node caret can land in it.
- **Gaps and markers** are keyed by the node after them, not by their offset, so an insert elsewhere in the array re-renders no gap (React and Vue still look up a gap's nearness by offset, see "Not solved").

## Constraints

- **Node arrays and nodes are not positioned.** The chrome inside an array is absolutely positioned against an ancestor and anchored to the array and its nodes, and an element can only anchor to descendants of its containing block. Nodes are `position: static !important`. Arrays are static with zero specificity: a consumer who positions an array makes it the chrome's containing block, and its edge gaps then cannot reach outside it. A component that needs a positioned box positions a wrapper (README, "Migration: positioned node arrays").
- **No chrome is `position: fixed`.** WebKit repositions fixed anchored boxes after a scroll, on the main thread, so they trail the scroll and come out stretched. Everything is `position: absolute`.
- **The marker box is the line.** A marker's own box is placed by anchors. Its pseudo-element (the dashed line) and the caret are placed inside it with lengths and percentages only, never with an `anchor()` of their own. The dashed line is a background, not a border, so a marker with no size paints nothing.
- **A marker anchors to nodes, never to its gap.** Chained anchoring (marker to hit area to node) fails in some layouts.
- **Anchors are named by name, never by path.** Rewriting an inherited custom property on every node after an insert made the browser restyle everything inside those nodes: 160 to 300 ms per Enter at 2,000 blocks.
- **Anchor names only near the viewport.** Each layout pass costs about 1.5 ms per 1,000 elements that carry an `anchor-name` in Chromium, whether or not a name was rewritten. Nodes, properties and arrays carry their names only while near the viewport, while they hold, contain or surround the selection, or as one of the first two nodes of an anchored array. A far node sets `--node-anchor: none`, so it never takes its parent's name.
- **Never one anchor name on many elements.** The browser resolves a shared name in time quadratic in the elements that carry it, so a few thousand elements under one name can hang the page. Check that no name occurs twice before reading a timing.
- **An orphan anchor needs a fallback.** `anchor()` without a fallback invalidates the whole declaration when its anchor is missing, and the box lands at the top of the containing block as a giant overlay. The shared rules use `9999999px`, which `min()` then discards. Stay below about 33 million pixels, Blink's layout unit ceiling.
- **An inset's cost is its substituted size.** A custom property is substituted as text into every declaration that reads it, and the browser walks the result on every layout pass. Nested intermediates multiply: an `anchor()` expression read in a dozen places per gap grows an inset to tens of thousands of characters. A few thousand characters is the bar. Check with `scripts/css_expand.mjs` (README, "Measuring how large gap CSS substitutes").
- **A positioned anchor costs more than a static one.** The flow box is absolutely positioned, and in Chromium each `anchor()` lookup of it costs time that grows with the length of its array. This is why the column rules read no flow box at all.
- **No generic `:has()` on nodes.** A rule such as `[data-type='node']:has(.focused)` is re-checked on every node for every selection change: 125 to 435 ms per caret move at 2,000 blocks, against 1 to 3 ms for a component-scoped rule or an attribute Svedit sets. Selection state is therefore written as attributes on the few nodes that change (`data-selected`, `data-holds-selection`, `data-caret-before`, `data-caret-after`).
- **Never `:nth-child(… of :has(…))`.** A selector such as `:nth-child(1 of :has(> .x.near))`, whose inner match flips with a class, crashes the Chromium renderer. Svedit marks the first two nodes of an array in script instead (`ends` in the array's state).
- **No comment inside a CSS declaration value.** Svelte's CSS parser reads a value up to its `;` without skipping comments, which breaks apps that compile the library with an older Svelte. `pnpm lint:css-values` checks it.
- **A pseudo-element of a node array belongs to the consumer.** Library chrome that needs a box in an array is a real child, like the flow box.
- **A `contenteditable="false"` element is never empty.** Chrome treats an empty one as a caret stop. Every marker holds an empty `<span class="gap-marker-anchor">`.
- **Margins on nodes are not supported.** `anchor()` sees border boxes only, so a margin moves the whitespace without moving the gap. Padding on the node is fine: the demo's paragraph has no wrapper, its node carries the padding and its `<p>` the measure.
- **`getBoundingClientRect` reports layout, not paint.** Most marks are pseudo-elements; read `getComputedStyle(el, '::before')` for them, or use the oracle.

## Verifying a change

Run these in order. The first that fails is the cheapest to read.

1. **`pnpm lint`.** `lint:styles` proves the three bindings' gap CSS reads the same; `lint:css-values` checks declaration values. `lint:row-resets` checks the column resets of the markers' row quantities. Change a style in all three bindings.
2. **Substituted size**, after any change to an inset: `node scripts/css_expand.mjs … --max 5000` (README, "Measuring how large gap CSS substitutes").
3. **The gap oracle.** `scripts/gap_oracle.js` records the box and the paint properties of every marker, hit area, caret, selection overlay and placeholder, with their pseudo-element boxes. Capture before and after, then diff:

   ```bash
   VITE_ORACLE=before pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
   # make the change
   VITE_ORACLE=after pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
   node scripts/oracle_diff.mjs .vitest/oracle/svelte/before .vitest/oracle/svelte/after
   node scripts/oracle_diff.mjs .vitest/oracle/svelte/before-playground .vitest/oracle/svelte/after-playground
   node scripts/oracle_diff.mjs .vitest/oracle/svelte/before-lab .vitest/oracle/svelte/after-lab
   ```

   The Svelte capture covers the demo, the playground and the nesting lab, at rest and in a set of selection states. React and Vue capture the demo (`src/test/oracle_capture.test.ts` in each package), and every binding also writes `<run>-fixture/` over the shared nesting fixture; compare them with Svelte with `--ignore class`. A value-preserving rewrite leaves a capture identical. Read a difference by kind before believing it: a box that is 0×0 in both captures sits inside a hidden ancestor; a moved rect is real. Compare against a capture from `main` as well as against the previous commit: a diff against the previous commit alone cannot show a difference that is already in it.

4. **`pnpm test`.** The geometry tests in each binding (`gap_geometry`, `gap_extent`, `gap_visibility`, `interior_gaps`, `nesting_gaps`, `seam_press` (React and Vue; in Svelte these are in `nesting_gaps`), `selection_lift`, `single_column_wrap`, `level_steps`) pin behaviour. The Svelte tests run on the playground's components. The React and Vue tests run on a shared fixture, `packages/demo-shared/src/nesting_fixture.ts` with `nesting_fixture.css`, for which each binding brings the node components (`NestingFixture` under `src/test/testing_components`). The framework-free rule is tested in `packages/core/src/test/level_steps.test.ts` and `node_names.test.ts`.
5. **By eye**, in the Svelte demo's routes:
   - `/playground`: one block per kind of layout that strains the model: tabs (a split node), a deck and a stack (overlap), a carousel, accordion items placed straight in the body (hidden nested arrays, no wrapper), sections nested without padding, a pinboard and a canvas (placement by coordinates, gaps off), a table (nested arrays, `--node-caret-extent`), a timeline (a moved reference box inside a positioned wrapper), a grid and wrapping rows, including right-to-left and reversed ones. `?nocull` positions every gap on the page at once, which is slow and meant for measuring. In dev the session is on `window.__playground_session`.
   - `/playground/ar`: the same blocks in Arabic, right to left. The wrapping rows swap their direction, so most run right to left and two run left to right.
   - `/lab/nesting`: six sections, each the last child of the one outside it, with no padding, so six levels end on one line. Culling is off there.
   - `/perftest/lab`: one large generated document with benchmark hooks on `window.__bench` and `window.__perf`.
6. **Cost.** Follow [`MEASURING.md`](../packages/demo-shared/src/perftest/MEASURING.md): production builds, a pinned viewport, fresh loads, interleaved runs, and count before you time (anchor names, shared names, substituted size).

Browsers: Chromium runs the tests. Safari and Firefox are checked by hand. Two things to look at there after a change: the chrome while scrolling (the reason nothing is `position: fixed`), and row arrays, whose gaps anchor to the absolutely positioned flow box.

## Not solved

- A node that starts and ends inside the node before it reads as a wrap.
- A `row-reverse` row whose first two nodes do not share a line is mirrored until they do.
- `anchor()` reads untransformed boxes, so gaps beside rotated or translated nodes drift by the transform.
- `--row` has no prefix. A consumer that uses `--row` for something else on an ancestor of a node array breaks the flow detection.
- A table's columns are consumer code: rows of cells are nested arrays, and the playground's table mirrors a cell insert into every row itself. Deleting or pasting a column, and rectangular selections, are not in the library.
- The Vue binding re-renders every item of a node array on an index shift. Delete, undo and Enter at the start of a 6,000-block document take 4 to 5 s there (at 2,000 blocks about 0.5 s, which is faster than 0.16). The fix is live paths as the Svelte binding has them (`NodeArrayItem`, `Stable`): items that keep their identity across an index shift.
- React and Vue key gaps and markers by the node after them, but still look up whether a gap is near by the array's path and the gap's offset, so an insert re-evaluates every gap of the array. The Svelte binding reads it by key.
- Three costs are higher than in 0.16. Svelte mounts 1.01 to 1.04 times as slowly (nodes register by name, and each node has a second attachment). The heap is 1.13 to 1.47 times as large across the bindings (per-node and per-gap state for names). The JS is 1.15 to 1.25 times as large. [`bench/README.md`](../bench/README.md) says how to run the comparison, and [`MEASURING.md`](../packages/demo-shared/src/perftest/MEASURING.md) how to measure.
