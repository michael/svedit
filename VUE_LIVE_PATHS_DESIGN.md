# Vue index shifts: design panel output (2026-12-12)

Three proposals and a judge who checked their claims against the code. Read the verdict first.

## Verdict

## Verdict

Use **Design 1 (live path cells) as the base**, with three corrections and some simplifications taken from Designs 2 and 3. Of the three, only Design 1 removes the main way a live path goes stale (described below), and its key-based registry is a port of code already in the Svelte binding (`KeyedState`, `FIRST`/`SECOND`/`LAST`, `pin_key`, `pin_scope_of`, `near_indices()` in `packages/svelte/src/lib/node_visibility.svelte.ts`), not new design.

- **Design 3** is the smallest change, but it has the stale-computed bug, it relies on per-component Vue watchers (scheduler cost, see claim 4), and it does not say how nested arrays notice their owner moved.
- **Design 2** works, but it adds an Array Proxy with hidden invariants, skips the check that a path really sits under its owner, and shares Design 3's stale-computed bug.

Expected result: the same ~150–260 ms range all three predict, close to the ~190 ms of the fixed-path experiment. What remains is the top array's own re-render (it builds about 4,000 vnodes and diffs them), the setAttribute writes, about 30 anchored re-renders, and about 1,900 consumer render jobs that get queued, check their computeds and skip.

## Verified claims (packages/vue, Vue 3.5.47)

1. **Why everything updates today.** Confirmed.
   - Children built with `h()` have patchFlag 0. They are patched non-optimized, so `shouldUpdateComponent` compares props with `hasPropsChanged`, by identity (runtime-core `shouldUpdateComponent`, line ~5034).
   - Every item gap receives `count` and `offset` (`NodeArrayProperty.vue` `render_nodes`).
   - Templates like `[...path,'content']` hand children a fresh array on each consumer render.
   - Consumer slots compile as stable (`_: 1`) with patchFlag PROPS `['path']`, so slots are not what triggers the updates.
   - Caveat: a mark wrapper (`h(MarkComponent, {...}, { default: ... })`) gets a slots object without `$stable`, so it updates every time its array renders. Any component vnode that carries a directive (`nextVNode.dirs`) also always updates.
2. **Props are shallowReactive.** Writing into a raw array in place is invisible to Vue. Confirmed.
3. **A consumer `computed(() => session.get(props.path))` re-runs but does not render.** Confirmed: `get` tracks `slot:<id>:<prop>:<i>` at every numeric segment (core `Session.ts` `#tracker.slot`). The slot at the old index is notified, the render job runs `runIfDirty`, and the computed comes back equal, so nothing renders.
4. **Per-component watchers cost scheduler time.** Each component update calls `flushPreFlushCbs(instance)`, which scans the rest of the queue. Design 3 queues about 15k pre-watcher jobs plus about 9k gap render jobs on every shift, so its "10–20 ms" for the re-runs is optimistic. Design 1 (one drain job) and Design 2 (one pass per array) avoid this.
5. **The store can run the sync synchronously.** `Store.#flush` calls `tracker.trigger` and then calls listeners synchronously, inside `apply`. `session.store` is public, and so is `subscribe_key`. Reads can be made untracked with a binding-local pause flag in `create_tracker().track`, because `Store.track` calls `tracker.track` and core needs no change.
6. **Mark components must get fresh paths.** `Link.vue` and `Highlight.vue` render `anchor-name: --${serialize_path(path)}`, so a TextProperty with marks has to re-render on a shift. All three designs handle this.
7. **Proxy invariants (Design 2).** `ownKeys` must include `length`, and indexes must be reported configurable. `toRaw` follows `__v_raw`, so `to_raw_deep` stores a snapshot. All correct.

## Claims found wrong or incomplete

- **Design 2 and Design 3 have a stale-computed bug.** Design 3 says "a consumer computed is dirtied by the same document change … re-reads the mutated array". Design 2 says event-time reads give "today's freshness". Both are only true if nothing reads the computed between `apply` and the flush.
  - If something does, the computed caches the node at the old index and depends on the old slot. The rewrite in the pre-flush watcher, or `set_array_keys`, then triggers nothing, so the consumer renders the wrong node until that slot changes again.
  - Today the prop's identity changes, which invalidates the computed, so this cannot happen.
  - Only Design 1's synchronous store-subscriber sync closes this.
- **Design 1: comparing the selection by suffix is a regression.** `selection.path.slice(owner_len)` against the suffix makes two occurrences of the same node (`a:0`/`a:1`, or a node shared by two arrays) both look focused. Keep the full `paths_equal(selection.path, live_path)`. With the synchronous sync the live path is always current, and the rebase notifies `focus:<id>`, so this is safe. The same applies to `node_selection` in NodeArrayProperty.
- **Design 1: "the DOM never holds duplicate data-paths".** Wrong as stated. Draining before render gives the survivors their new paths while the deleted nodes are still mounted, until the array patch unmounts them. It lasts only inside one flush with no DOM reads in between, so it is harmless, but the claim does not hold.
- **Design 2: rooting without a prefix check.** `[owner.id, ...path.slice(owner.depth)]` mis-roots any library component whose path is not under its owner. Keep a value-prefix check when the prop's identity changes, falling back to a static path, as Design 1 does.
- **Design 2 undercounts Node and NodeGap updates.** It gives Node "~0, 1–3 when the scrolled-to region was deleted" and NodeGap "~1–2". In fact every anchored survivor after the deleted range changes its path-based anchor name. With the viewport at the top that is about 25 Nodes, their anchored properties, and about 25–30 gaps with a box. Design 1's numbers are the realistic ones.
- **Design 3: "about a day" is too low.** Its plan also leaves pins and near sets keyed by path, so every Node's path computed and every pin read re-runs on a shift. More correctly about 3 days, plus the hazard fix.
- **Design 3's first step** ("drop `count`, take the array path from meta, saves ~5–6k gap updates"):
  - It does save the nested gaps, whose `offset` and `count` don't change, about 6.9k here.
  - It does not save the 1,900 top-level gaps unless `offset` is also replaced by `item_key`.
  - Removing `array_path` is a contract change for custom `system_components.node_gap` components.
- **Design 3's NodeGapMarkers fix needs more than the EMPTY constant.** It also has to stop passing `path` and `count` as props (the update comes from props). The shared EMPTY constant is still needed, because the computed re-runs when `path_str` changes.

## The synthesis to build

- **Live paths.** One raw in-place array per item key (Design 1/3), not a Proxy. A binding-local WeakSet of live arrays, and `to_raw_deep` in `packages/vue/src/lib/Session.ts` copies any live array it finds, which covers the selection setter, `VueTransaction.set`, `create` and `set_selection`. Design 1's cascade: arrays register with their owner item, and a prefix sync touches only arrays that actually moved.
- **Synchronous sync.** Either Design 1's central subscriber or, simpler, a per-array `session.store.subscribe_key('node:'+owner_id, …)`: any change to an array's ids replaces the owner node, so `node:<id>` fires. Reads stay untracked through the pause flag; the listener writes only arrays, `str` and shallowRefs. Rewriting the index (last segment) and the prefix separately keeps the order of subscribers irrelevant.
- **DOM attributes.** Design 1's dirty set, drained by one pre-flush job in Svedit.vue. Renders always output the current `str`, never a cached one. A simpler alternative is Design 2's per-moved-item subtree prefix rewrite, but then the drain must process arrays ancestors-first (by depth).
- **Reactive reads only while anchored.** Read `version` (Design 1) only inside the anchored, `has_box` or marks branches.
- **Key-based registry.** Port near, ends, prev and pins from Svelte. Keep the path-keyed `get_array_indices` and `edge_map` as a published view, so `registry.test.ts`, `gap_visibility.test.ts` and `selection_scroll.test.ts` keep passing.
- **Custom gaps.** A custom `system_components.node_gap` keeps the legacy props (`array_path`, `offset`, `count`) and today's update cost.

## Implementation plan, in order (all under packages/vue/src)

1. **Quick win first.**
   - Item gaps get `{key, item_key, full}`. NodeGap reads the array path, `index_of(item_key)` and `count` from `node_array_meta` (key-based `prev`/`ends`). Only `gap:last` and the empty gap keep `offset`/`count`.
   - NodeGapMarkers reads `path_str`/`count` from meta, and its props shrink to `full`.
   - Files: `lib/NodeArrayProperty.vue`, `lib/NodeGap.vue`, `lib/NodeGapMarkers.vue`, `lib/types.ts` (NodeArrayRenderContext). Re-bench: about 9k gap and marker updates should go.
2. **Key-based registry** in `lib/node_visibility.ts`: port Svelte's `KeyedState` (near, prev, ends), `near_indices()`, `pin_key`, `pin_scope_of` and the key-based `get_selection_pins`; make the edge state a shallowRef per array; keep the path-keyed views. Update `lib/types.ts` (VisibilityRegistryApi).
3. **`lib/live_path.ts` (new):** the cell (stable `path`, `str`, `version` shallowRef, `sync`, listeners or cascade); `root_cell(props_path, owner_cell)` with the prefix check; the dirty-attribute set; the WeakSet of live arrays.
4. **Synchronous sync:**
   - `lib/reactivity.ts`: the pause flag.
   - `lib/Session.ts`: the live-array copy in `to_raw_deep`.
   - NodeArrayProperty subscribes to `node:<owner_id>` and runs `set_indices(keys)` together with `set_array_keys` under the pause flag.
   - `lib/Svedit.vue`: the pre-flush drain job.
5. **`lib/NodeArrayProperty.vue`:**
   - One item cell per key, so `get_child_props` returns `path: cell.path`.
   - `range_classes`, `endpoints` and `last` keyed by item key.
   - The array's own cell rooted on its owner.
   - `data-path` from `cell.str`; `version` read only for the anchored style, the flow box and mark wrappers.
   - Meta exposes `cell_of`, `items`, `pin_scope` and the array cell.
6. **`lib/Node.vue`:**
   - Find the cell by identity, falling back to today's index lookup.
   - key, id, near, first/last, range classes and pins come from the key.
   - `anchor_vars` and the `selection_frames` effect read `version` only while anchored or selected.
   - `node_anchor` provides `{cell, pin, id, path: cell.path, anchored}`.
7. **`lib/TextProperty.vue`, `lib/CustomProperty.vue`, `lib/vue_utils.ts`:** root on the owner cell, so `rooted_path` becomes a constant `[owner.id, ...suffix]`. Selection is compared by the full live path. `data-path` from `str`; `version` read only when anchored or rendering marks.
8. **Tests and docs.**
   - `test/render_counts.test.ts`: the delete-100 update counts.
   - New tests: data-path and data-gap-offset after delete, undo and reorder; a consumer computed read between `apply` and the flush; repeated references (`a:0`/`a:1`) focus only one; a live path stored in a selection gets copied.
   - Adapt `registry.test.ts`, `gap_visibility.test.ts`, `node_state.test.ts`.
   - Document the live-path rule in `packages/vue/CLAUDE.md`: derive values at use time, and never cache index-derived values from `path`.
   - Run all four suites (the Vue Session subclass changes), then re-bench delete and undo.

## Remaining risks

- Consumer code that derives values from `path` alone (for example `computed(() => path.at(-1) === 0)`, or rendering `serialize_path(path)` into its own DOM) goes stale on a pure shift without any error. Dev-mode check: compare the props path with the cell on each Node render.
- Directives on library components force updates. Repeated references whose occurrence changes (`a:1` becoming `a:0`) remount, as today.
- Anchor names stay path-based, so anchored elements still re-render on every shift. Removing that means moving to key or id names, which changes the cross-binding contract.


## Proposal: Live path cells

Design: live path cells. A live path is one path array per rendered position whose identity never changes and whose index segments are rewritten in place when it shifts, plus a small push-based listener list. Vue cannot see an in-place write to a raw array (props are shallowReactive). So a shift does not change any child's props, and no consumer or library component updates for it. The only work left is: index bookkeeping, one setAttribute per element whose data-path changes, and a re-render of the few elements that carry path-based anchor names (near the viewport, or pinned).

1. A `LivePath` cell (new file `packages/vue/src/lib/live_path.ts`, marked raw). Fields:
- `path`: the stable array, rewritten in place.
- `str`: the serialized path, a plain field.
- `base`: the parent cell, or none.
- `suffix`: the segments after `base.path`.
- `version`: a shallowRef<number>.
- `listeners`: a Set of callbacks.
`sync()` copies `base.path` into the prefix of `path`, then recomputes `str`. If `str` changed, it bumps `version` and calls each listener. There are four kinds of cell:
- Static: the root array path, or any path that cannot be rooted.
- Item: base is the array cell, suffix is `[index]`. It also stores `key` and `index`.
- Derived: base is the owner node's cell, suffix is property segments such as `['content']` or `['buttons']`.
- Mark: a derived cell with suffix `['marks', i, 'node_id']`.

2. NodeArrayProperty owns one item cell per item key. The map is `Map<key, LivePath>`, and lookups go through `WeakMap<DocumentPath, LivePath>` (array identity to cell). It renders `h(Component, { key, path: cell.path, mark, annotations })`, so `path` keeps its identity for the key's whole life. `mark` and `annotations` keep the equality cache they have today, with a shared frozen EMPTY array. After a delete, the keyed diff finds every surviving child's props shallow-equal, so Vue skips the child. This replaces `get_child_props`' path handling.
- The array's own cell is derived from its owner node's cell. It is captured by the rooting rule in point 3.
- When the array's keys change, `set_indices(keys)` does one O(n) integer compare. Each key whose index moved gets `cell.path[cell.path.length - 1] = i` and `sync()`. Cells of keys that left are detached.
- When the array's own cell notifies (a parent shift), it calls `sync()` on all its item cells, so the prefix is rewritten. Cost is O(items × depth), only for arrays that really moved.

3. Rooting rule: how copies made by consumer templates (`[...path, 'x']`) stay correct. A consumer copy is taken while the consumer renders. At that moment the owner's live path is current, because syncing runs before any render (point 6). So each library component checks its prop once, when it receives a new `props.path` identity. It does this in `watch(() => props.path, …, { flush: 'sync', immediate: true })`, while the parent patches props.
- If `props.path` extends the injected owner's `cell.path` exactly (same value prefix, at least one more segment), the component takes `suffix = props.path.slice(owner_len)` and makes a derived cell on the owner cell.
- Otherwise it falls back to a static cell. That is today's behaviour: it re-renders when the prop changes.

From then on the component reads only its cell, never `props.path`. The copy may go stale; the cell never does. The owner's path length is fixed for the item's lifetime (its depth does not change), so the suffix stays valid. A later re-render of the consumer hands over a fresh copy, gets the same verdict, and reuses the cell when the suffix is equal.

For Node.vue the lookup goes in this order:
1. `node_array_meta.cell_of(props.path)` by identity.
2. Failing that, a value match against the item cell at that index, at prop-set time.
3. Otherwise a derived or static cell, as above.

`NodeAnchorContext` gains `cell` and `pin`. Its `path` getter returns `cell.path`, and `id` comes from `cell.key`. `rooted_path` becomes the constant `[owner.id, ...suffix]` with no index in it, so reads no longer depend on a slot at all. TextProperty's selection check compares `selection.path.slice(owner_len)` with the suffix, which is also free of indexes.

4. DOM updates without re-rendering, the Vue version of Svelte's PathTracker. Each element-owning component renders `data-path` from the plain field `cell.str`, which is not tracked. On mount it registers a listener on its cell, and the listener queues `{ el, attr: 'data-path', cell }` into one dirty set. If Vue patches later, it compares the old vnode value with the new one. The render always outputs the current `str`, so the DOM and the vnode agree either way.

Anchor names are path-based, so they must change too. The render reads `cell.version.value` only inside the branch `anchored ? anchor_vars(cell.str) : ''`. As a result only anchored elements subscribe and re-render on a shift: near the viewport, pinned, the first two of an array, and gaps with a box. The same goes for NodeGap's `gap_style` and `selectable_style`, which are read only when `has_box`.

TextProperty and a NodeArrayProperty with mark fragments also read `version` when they render marks. They then pass fresh `[...cell.path, 'marks', i, 'node_id']` arrays to mark components, so Link and Section keep today's contract, including Link's path-based anchor-name.

5. All index-dependent state moves to item keys, ported from the Svelte registry (KeyedState: `near`, `prev`, `ends` with FIRST, SECOND and LAST flags).
- Node.vue: `anchored` becomes `items.near.get(key) || is_pinned(pin) || (anchored_array && ends & (FIRST | SECOND))`.
- Node.vue: `first` and `last` come from `ends`. Range classes, selection endpoints and `is_last` become shallowReactive maps keyed by item key. Endpoints use the gap's key, or `'last'` for offset === count.
- Pins move to Svelte's scheme, `pin_key(pin_scope_of(...), key)`, so `is_pinned`, `is_selected`, `holds_selection` and `caret_side` never change on a shift. `pin_selection` already re-runs when the selection is rebased, so only nodes whose pin flips update.
- `selection_frames` is keyed by the cell; its watchEffect reads `version` only while the node is selected and anchored.
- The default NodeGap gets `{ key: 'gap:' + key, item: cell, last, empty, full, array_path: array_cell.path }`. `positioned` becomes `near(key) && near(prev(key))`, with the edge flags at the ends. The edge state moves to a shallowRef on NodeArrayState. `data-gap-offset` and `data-gap-array-path` are written by the gap's listener on its item cell, or on the array cell for `gap:last`.
- A custom `system_components.node_gap` keeps the old `array_path`, `offset` and `count` props, and so keeps today's update behaviour.
- NodeGapMarkers reads `items.near_indices()`. It re-renders only when its own array's count changes, or on a shift while it is showing markers (it reads `version` only when the near set is non-empty).
- `set_array_keys` can keep publishing `get_array_indices(path)` and `edge_map` by path, so the registry and gap_visibility tests keep working. Components stop reading them.

6. When the sync runs, so that event-time reads are correct. A flush:'pre' watcher would leave a gap between the commit and the flush. During that gap a consumer `computed(() => session.get(props.path))` read by a handler right after `apply()` would cache the wrong node, and nothing would invalidate it. To close the gap, the Vue Session subclass adds one Store subscriber. After each batch it collects `id:property` from the changed `slot:<id>:<property>:<i>` keys. For the array cells registered under that pair, it re-derives item keys from the session and runs `set_indices`. This happens synchronously.
- The reads must not subscribe anything (core property 11). They run with a binding-local `paused` flag that makes `create_tracker().track` a no-op. No core change is needed.
- Listeners mutate only path arrays, `str` and `version` refs (writes only). DOM attribute writes go into the dirty set. A flush:'pre' watcher in Svedit.vue drains that set before any render, and before the post-flush DOM-to-model selection mapping. So the DOM never holds duplicate data-paths while deleted nodes are still mounted.
- Result: `props.path`, and any copy taken from it at event time (inline template handlers read `_ctx.path` when called), is current immediately after `apply`, `undo` or `redo`.
- Consumer computeds keyed on `session.get(props.path)` stay correct. The slot at the item's old index is notified at the commit, so the computed re-runs, now reading the rewritten path. It returns the same node, so the consumer does not re-render.

### Changes

- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/live_path.ts (new)`: Add the LivePath cell (stable `path` array, `str`, `base`, `suffix`, `version` shallowRef, `listeners`, `sync()`, `subscribe()`). Add the `root_cell(props_path, owner_cell)` rooting rule (exact value-prefix match at prop-identity time, giving a derived cell, else a static cell). Add a dirty-attribute queue drained by a pre-flush job, and a `paused` tracking flag used during the synchronous sync.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/Session.ts and reactivity.ts`: Store subscriber: collect `id:property` from changed `slot:` keys and call `sync_arrays(id, property)` on the registered array cells, with tracking paused (a binding-local flag checked in `track`). Copy `selection.path` on set, so a live array never escapes into selection or history.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeArrayProperty.vue`: Own the array cell (rooted on the owner) and one item cell per key, with `cell_of(path)` through a WeakMap. Add `set_indices(keys)` for in-place index updates and cascade prefix syncs from the array cell to its items. Render `path: cell.path`. Render `data-path` from `cell.str` plus a listener. Read `version` only for the anchored style, the flow box and mark fragments. Re-key range classes, endpoints and last by item key. Provide `items` (KeyedState near, prev, ends and edge), `cell_of`, `pin_scope` and `array_cell` in node_array_meta. Pass custom node_gap components the legacy props, and the default gap item, last and full.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/Node.vue`: Resolve the item cell by identity, falling back to a value match and then to a derived or static cell. Take the key, id and pin from the cell, and drop child_index. Compute anchored, first, last and range classes by key. Read pins by pin_key. Write data-path from `cell.str` plus a listener. Read `version` only in the anchored style and in the selection_frames effect. Provide `node_anchor` with cell, pin, id and path (the live array).
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/TextProperty.vue, CustomProperty.vue`: Root the prop on the owner cell (derived cell). Make `rooted = [owner.id, ...suffix]` a constant. Match the selection by suffix. Write data-path through a listener. Read `version` only in the anchored style, and in TextProperty only when there are mark fragments, so mark components get fresh paths.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeGap.vue`: Props become key, item, last, empty, full and array_path (stable). `is_first` comes from ends, `positioned` from `near(key) && near(prev(key))` plus the edge shallowRef, and the endpoint check is by key. data-gap-offset and data-gap-array-path are written by the item or array cell listener. The style reads `version` only when `has_box`.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeGapMarkers.vue`: Take offsets from `items.near_indices()` instead of the path-keyed `get_array_indices`. Read the array cell's `str` and `version` only while it renders markers.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/node_visibility.ts`: Port Svelte's KeyedState (near, prev, ends), pin_key, pin_scope_of and the key-based get_selection_pins. Make the edge state reactive per NodeArrayState. Keep the path-keyed get_array_indices and edge_map as a published view for the existing tests.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/types.ts, vue_utils.ts, Svedit.vue`: NodeAnchorContext gains cell and pin. NodeArrayRenderContext becomes key-based. rooted_path is reduced to the suffix form. Svedit.vue hosts the pre-flush attribute drain and registers the root array cell.

### Updates left

Component updates for one delete of 100 at the top of 2,000 blocks, assuming about 25 nodes are near the viewport:
- NodeArrayProperty: 1 (top array: keys change, one keyed diff of about 3,800 vnodes where every survivor's props are shallow-equal). Nested arrays: only those with mark fragments (none in the bench). Was 792.
- Node: about 25 to 30 (anchored nodes whose anchor name changes, plus 2 to 4 first or second flag flips at the top). Was 6,062.
- TextProperty and CustomProperty: about 1 to 2 per anchored node, roughly 30 to 50 in total, plus any with marks that also shifted. Were 6,635 and 969.
- NodeGap: about 30 (gaps with a box near the viewport, plus gap:last when `full` or `count` matters, plus the gap at the new top for FIRST). Was 8,823.
- NodeGapMarkers: 1 (top array, `count` changed) plus the near nested arrays that show markers, about 5 to 10. Was 1,214.
- Consumer components (Paragraph, Story, Button, List, ListItem, ImageGrid, ImageGridItem): 0 re-renders. Their render jobs may still be queued, because `computed(() => session.get(props.path))` re-runs on its old slot key. Vue then finds the same node and skips the patch. That is about 1,900 cheap computed re-evaluations.
- Non-render work: one O(n) index compare per changed array. About 1,900 item-cell syncs, cascading into about 1,500 nested item cells. About 6,000 to 8,000 setAttribute calls (data-path on every Node, TextProperty, CustomProperty and nested array; data-gap-offset and data-gap-array-path on gaps), the same DOM work Svelte's PathTracker does. One pin map recompute. 100 unmounts, or 100 mounts on undo.

### Contract changes

The DOM contract is unchanged: the same data-path, data-type, data-gap-* attributes and anchor names, path-based and only near the viewport, with keys id:occurrence. Core is untouched.

Component contract, what changes for consumers:
- The `path` prop is now a live array. Its identity is stable for the node's lifetime, and its index segments are rewritten in place when the node shifts.
- Reading `path`, or copying it (`[...path, 'x']`) at render time or at event time, is always current, including synchronously after `apply`, `undo` or `redo`.
- What breaks silently: caching a copy, or anything derived from an index, in a `computed`, ref or closure created once (for example `computed(() => path.at(-1) === 0)`), or rendering `serialize_path(path)` into a node component's own DOM. Neither is re-run on a pure shift. This must be documented: derive values at use time, and read the node through `session.get(path)`, which stays correct through slot keys.
- Never store `path` itself (as opposed to a copy) in long-lived state. The Session copies `selection.path` defensively.
- Mark components still receive fresh arrays, so Link is unchanged.
- Custom `system_components.node_gap` components keep the old props (`array_path`, `offset`, `count`, `empty`, `full`) and today's update cost. Only the default NodeGap gets the key-based props.
- Internal types change (NodeAnchorContext, NodeArrayRenderContext). They are not public API.

### Risks

1. Mutation Vue cannot see. Any library or consumer code that derives index-dependent values from `path` without reading `cell.version` goes stale, and nothing errors. Mitigation: in dev mode, Node compares the props path to its cell on every render, and a WeakSet of live arrays makes the Session warn when one is stored in a selection, a transaction helper or other long-lived state.

2. Rooting relies on timing. A consumer copy is assumed to be taken while the owner's live path is current. That holds once the synchronous Store-subscriber sync is in place. If that is weakened to flush:'pre', a copy or computed read between the commit and the flush caches a wrong index or node with no invalidation.

3. Reads inside the Store listener must stay untracked (the paused flag), or core property 11 (an effect that writes session state must not subscribe to it) breaks and an effect writing session state loops.

4. A consumer that passes a path not rooted at its enclosing Node, for example rendering another node's property, falls back to a static cell. That is correct but slow, as today.

5. Direct setAttribute calls and Vue's vnode diff must agree. The render must always output the current `cell.str`, never a cached value, or a later patch could write back an old path.

6. The pin scheme and near/ends move to keys. The Vue registry and its tests (registry.test.ts, gap_visibility.test.ts, node_state.test.ts) need the path-keyed views kept or the tests updated.

7. Repeated references (`a:0`, `a:1`) and undo re-inserting keys whose cells were detached have to create fresh cells, never revive a detached one. Otherwise a stale WeakMap identity could match.

8. Anchor names remain path-based, so anchored elements still re-render on every shift. Moving them to id or key names, as the Svelte branch is doing, would remove that remainder but changes the cross-binding contract.

9. The consumer computed re-evaluations, about 1,900 jobs that run and then skip, remain. Removing them would mean reading nodes by id, which is a contract change.

### Effort

About 3 to 5 days. Roughly a day for the LivePath, rooting rule, synchronous sync and drain infrastructure. About 1.5 days to port the key-based registry state and pins from Svelte. About 1 day to convert NodeArrayProperty, Node, TextProperty, CustomProperty, NodeGap and NodeGapMarkers. Then the dev guards, updating the Vue registry and gap tests, re-running all four suites (the Vue Session subclass changes), and re-benchmarking delete and undo, with the expected range around 150 to 250 ms, dominated by the top array's diff, the setAttribute writes and the anchored re-renders.

## Proposal: Key-based identity (live path proxy)

Design: give every item key-based identity end to end. NodeArrayProperty hands each consumer one live, read-only `path` per item key, created once and kept for the item's lifetime. Its index segments are looked up on read, and it carries a hidden handle `{array_state, key}`. Library components work out where they sit from the item handle of the node that owns them, plus their own tail (`props.path.slice(owner.depth)`). They never compare index prefixes. The registry, pins, near flags, edge state and per-item flags are keyed by NodeArrayState and item key, or by a "key path" (for example `page_1/body/story_3:0/buttons/btn_2:0`), so none of them change on an index shift. The one per-element cost of a shift is the attribute contract (`data-path`, `data-gap-offset`, `data-gap-array-path`). One imperative pass rewrites these, run inside the array's existing pre-flush keys watcher, before any post-flush selection mapping. Index-based anchor names are only rendered on anchored elements (near the viewport, pinned, or first two), so only those read the index through a per-key reactive cell and re-render. Result: a pure shift re-renders one NodeArrayProperty and its NodeGapMarkers. Its 4,000 child vnodes keep identical props (`path` stays the same object, `mark` and `annotations` are cached, gaps get `{item_key, full}` only), so Vue skips them. Consumer components and nested library components do not update. Core and the DOM contract stay as they are.

Key pieces:

1) Live item path (new file `packages/vue/src/lib/live_path.ts`)
- `ItemHandle = {array: NodeArrayState, key}`. `NodeArrayState` gains `owner: ItemHandle | FixedOwner | null` (the owning node's handle; a fixed path for the root node and for nodes of node properties) and `tail` (for example `['buttons']`).
- `array.live_path() = [...owner.live_path(), ...tail]` and `handle.live_path() = [...array.live_path(), array.index_of(key)]`. Both are cached against a registry-wide `shape_version`, which `set_array_keys` increments, so a read costs O(depth) only once per structural change. These reads are plain JS with no Vue tracking.
- `make_live_path(handle)` returns a Proxy over an empty array (`Array.isArray` stays true). It answers `length`, the indexes, `Symbol.iterator`, `ownKeys` and `getOwnPropertyDescriptor` from `handle.live_path()`. The `set` and `delete` traps throw. `[LIVE_HANDLE]` returns the handle, `__v_skip` returns true (Vue never wraps it), and `__v_raw` returns a frozen snapshot. Because of `__v_raw`, `toRaw` and the Vue Session's `to_raw_deep` (the selection setter, VueTransaction.set_selection) always store a plain copy: the live path never becomes session state. Ops are id-based (`Transaction.set` stores node and property, not the path), so history is safe.
- Event-time reads by consumers (`props.path`, `props.path.slice(0, -2)` in ListItem, `session.get(props.path)` in Story and Button) give the current rendered index. That matches today's freshness: today the props also update at the flush.

2) The owner context replaces index comparisons (Node.vue, `vue_utils.ts`, `types.ts`)
- Node reads `props.path[LIVE_HANDLE]`. If it is missing (root node, node property, or a consumer that copied the path), it falls back to today's lookup by `path.at(-1)` plus `node_array_meta.item_key`.
- The `node_anchor` provide becomes `{anchored, id, depth (path length, shift-invariant), live_path(), reactive_path_str, key_path}`.
- `rooted_path` becomes `[owner.id, ...path.slice(owner.depth)]` instead of the prefix comparison in `root_path`. It stays equal across shifts, so rooted reads never re-run.
- TextProperty, CustomProperty and NodeArrayProperty compute `tail = props.path.slice(owner.depth)` and `live = [...owner.live_path(), ...tail]`. Selection comparisons (`paths_equal(selection.path, …)` in TextProperty and in the array's `node_selection`) use the live path.

3) Two kinds of read in render
- Untracked: `data-path`, `data-gap-array-path` and `data-gap-offset` are rendered from the untracked live value. This is the same pattern as Svelte's PathTracker: the render writes the current value, and the DOM pass keeps it current between renders. Because both compute the live value, Vue's vnode diff can only skip a write when the DOM already holds that value.
- Reactive: `NodeArrayState.index_cells`, a `shallowReactive(Map<key, number>)` updated by diff in `set_array_keys`. `reactive_path_str` reads the cells up the owner chain. A component reads it only inside its `anchored` or `has_box` branch: Node's `anchor_vars`, the selection-frame watchEffect, the anchor-name of TextProperty, CustomProperty and NodeArrayProperty, and NodeGap's anchored styles. So only named elements subscribe.
- TextProperties that render mark fragments also read it, because their mark components (Highlight, Link) bake `anchor-name: --path` into their DOM. A stale name there would collide with a real one.

4) State keyed by item key, not index (`node_visibility.ts`, NodeArrayProperty)
- Per array, each a `shallowReactive` keyed by item key and updated by diff in `set_array_keys`:
  - `near_keys: Set<key>`
  - `head_keys: Set<key>` (the first two items)
  - `first_key` and `last_key`
  - `prev_of: Map<key, prev_key>`, used by gaps
  - `endpoints: Set<gap_key>`, where a gap key is the item key after the gap or `'last'`
  - `range_classes: Map<key, classes>`
  - `edge: shallowRef`
- Node checks near with `near_keys.has(key)`, and first-two with `head_keys.has(key) && array.anchored`. It no longer reads `child_index`.
- Deleting 100 at the top changes the `prev_of` entry of exactly one key and the first/last keys. Marks shift with their nodes, so the same keys keep their range classes.
- Pins: `pin_selection` walks the selection path through the document. At each numeric segment it builds the key `id:occurrence` from the array's ids, giving a key path. It stores `Map<key_path, Pin>`. Node reads `pins.get(own_key_path)`. Shared nodes in two places have different key paths, so the current path collision goes away.
- `#path_owners` and the path-keyed `#array_indices` and `edge_map` are removed. NodeArrayProperty provides its NodeArrayState to its gaps and markers. `get_array_indices(path_str)` and `edge_map.get(path_str)` stay as non-reactive lookups for tests and debugging: they resolve the path to the array element with `[data-path=…][data-type=node_array]`, then to its state.

5) One array pass for the attribute contract (NodeArrayProperty)
- This runs in the existing `flush: 'pre'` keys watcher, right after `set_array_keys`. The array's pre job runs before its own render and before Svedit's post-flush selection rendering, so core's `querySelector('[data-path=…]')` and `[data-gap-array-path][data-gap-offset]` lookups see current attributes.
- For each surviving key whose index changed, take `el = items.owners.get(key)`. On `el` and `el.querySelectorAll('[data-path],[data-gap-array-path]')`, replace the prefix `${array_str}${SEP}${old}` with `${array_str}${SEP}${new}`, on an exact match or on `startsWith(prefix + SEP)`.
- Then set `data-gap-offset` on the gap registered for that key (NodeGap registers its element by key with `v-attach`), and on the `'last'` gap to the new count.
- Nested arrays, properties, gaps and placeholders inside a moved node are covered by the subtree query, so their components do nothing. An ancestor's pass runs before a descendant's (lower uid), so a nested array that also changed its own keys sees prefixes already rewritten.

6) Props that stop carrying indexes
- `get_child_props` caches `{path: live_proxy, mark, annotations}` per key and drops a key's entry when the key leaves. The proxy never changes, so Vue's `hasPropsChanged` is false on a shift.
- NodeGap props become `{item_key, full, empty}`. It derives `is_first` from `prev_of`, `is_last` from `item_key === 'last'`, `positioned` from `near_keys.has(prev) && near_keys.has(own)` plus `edge`, and the endpoint flag from `endpoints.has(gap_key)`. It reads offset, count and paths live only inside `has_box`.
- A custom `system_components.node_gap` still receives `array_path`, `offset` and `count`, so overrides keep working. Only the default gap is optimised.
- NodeGapMarkers keeps its props (one per array, it updates with the array anyway). It computes its near offsets from `near_keys` and `index_of` once per render.

Expected effect: Vue's work for a delete at 2,000 blocks drops from about 30k component updates to about 1 array render, its vnode diff, a few dozen anchored or newly near components, and about 1,900 subtree attribute rewrites. That plausibly gets back to the ~190 ms of the fixed-path experiment. This is not measured.

### Changes

- `packages/vue/src/lib/live_path.ts (new)`: ItemHandle, make_live_path(handle): a read-only Array Proxy that answers indexes, length and the iterator from handle.live_path() (cached by registry shape_version). Exposes LIVE_HANDLE, `__v_skip`=true and `__v_raw` = frozen snapshot, so toRaw and to_raw_deep store a copy. Also `live_path_of(path)` and `reactive_path_str(handle)`, which reads index_cells up the owner chain.
- `packages/vue/src/lib/node_visibility.ts`: NodeArrayState gains: uid, owner, tail, live_path(), and per-key shallowReactive cells (index_cells, near_keys, head_keys, first_key/last_key, prev_of, endpoints, range_classes, edge as a shallowRef), plus gap elements by key. set_array_keys(array, keys) diffs these and increments shape_version. The path parameter, #path_owners, #array_indices and the path-keyed edge_map publishing are removed. Pins become Map<key_path, Pin>: pin_selection derives key paths (id:occurrence per numeric segment) from the document. is_pinned, is_selected, holds_selection and caret_side take a key path. get_array_indices(path_str) and edge_map(path_str) stay only as non-reactive DOM-resolved lookups for tests.
- `packages/vue/src/lib/NodeArrayProperty.vue`: Live array path = owner.live_path() + tail, where tail = props.path.slice(owner.depth). get_child_props caches {path: live proxy per key, mark, annotations} with no index comparison. NodeGap gets {key, item_key, full} (plus array_path, offset and count only for a custom node_gap). The keys pre-watcher runs set_array_keys and then the DOM pass: rewrite the data-path and data-gap-array-path prefixes in the subtrees of moved keys, and data-gap-offset on the gaps registered by key and on the 'last' gap. The provided meta exposes the state and key-based lookups instead of index lookups. Range classes are keyed by item key. Anchor-name, flow box and mark-wrapper paths use the live path; the reactive form is used only when the array is anchored.
- `packages/vue/src/lib/Node.vue`: Identity from props.path[LIVE_HANDLE], falling back to the index lookup. near, first-two, first/last, range classes and pins are read by key and key path. data-path is rendered from the untracked live path. anchor_vars and the selection-frame watchEffect read reactive_path_str only while anchored or selected. node_anchor provides {anchored, id, depth, live_path(), reactive_path_str, key_path}.
- `packages/vue/src/lib/NodeGap.vue`: Props {item_key, full, empty}. is_first comes from prev_of, is_last from key==='last', positioned from near_keys, the endpoint flag from endpoints.has(gap_key). data-gap-offset and data-gap-array-path are rendered untracked from live values, and the gap element is registered by key for the DOM pass. Anchor refs (--_ref, --_next, --_bl, --g-…) read live paths and count reactively only inside has_box.
- `packages/vue/src/lib/NodeGapMarkers.vue`: Reads the array state from inject. Visible offsets come from near_keys and index_of, and edge from the state, instead of path-keyed registry lookups. Its props are unchanged.
- `packages/vue/src/lib/TextProperty.vue, CustomProperty.vue`: Tail plus owner live path replaces props.path for data-path (untracked), anchor-name (reactive, only when anchored) and selection comparisons. TextProperty also reads reactive_path_str when its fragments contain marks, so mark components get current snapshot paths and anchor names.
- `packages/vue/src/lib/vue_utils.ts`: rooted_path roots as [owner.id, ...path.slice(owner.depth)], which no longer needs the prefix comparison of root_path and is shift-invariant.
- `packages/vue/src/lib/Session.ts`: to_raw_deep: no change needed if the proxy answers `__v_raw` with a snapshot. Add an explicit check that copies anything that has LIVE_HANDLE, as a guard.
- `packages/vue/src/lib/types.ts`: NodeArrayRenderContext and NodeAnchorContext become key-based, as above. VisibilityRegistryApi signatures switch from path_str to state, key and key_path.
- `packages/vue/src/test/registry.test.ts, gap_visibility.test.ts`: Switch to the key-based registry API, or keep using the DOM-resolved get_array_indices/edge_map lookups. Add tests: the delete-100 component update counts, data-path and data-gap-offset correct after delete, undo and reorder, a live path snapshotted into a selection stays fixed, and shared nodes get distinct pins.

### Updates left

Estimates for one delete of the first 100 at 2,000 blocks, viewport at the top. Not measured.
- NodeArrayProperty: 1 (the root body). Nested arrays update only if they are anchored and their owner's index changed, about 0 to 10.
- NodeGapMarkers: 1 (root), plus those whose near_keys change.
- NodeGap: about 1 to 2 (the new first item's gap flips to gap-before; the 'last' gap only if it has a box), plus gaps of items whose near flag flips.
- Node: about 0 from the shift, plus anchored or pinned survivors whose names change (about 1 to 3 when the scrolled-to region was deleted), plus the 15 to 30 newly near items from the IntersectionObserver afterwards. Those updates are not caused by the shift and also happen today.
- TextProperty: anchored ones in those near nodes, about 20 to 60, plus every text with inline marks inside a shifted node. This is the main residual and scales with how many texts carry marks.
- CustomProperty: anchored ones only, about 0 to 15.
- Consumer components (Paragraph, Story, ListItem, Button, ImageGridItem, List, ImageGrid, Hero, Section): 0. Exceptions: nodes whose mark or annotation contexts (which carry offsets) changed, and mark components (Highlight, Link) inside re-rendered marked texts.
- Unmounting the 100 deleted blocks, and remounting them on undo, is unchanged and inherent.
- Non-render work that remains: one vnode diff of about 4,000 children; about 1,900 subtree querySelectorAll calls with setAttribute (about 10 to 20k attribute writes, estimated 5 to 15 ms); diffs of the per-key reactive maps; consumer computeds that read session.get(props.path) through the array (Story, Button, ImageGridItem) re-run once each and return the same node, so they don't render.

### Contract changes

- Consumer contract kept. Node components still receive `path` and pass `[...path, 'x']` to TextProperty, NodeArrayProperty, CustomProperty and Node.
- `path` changes meaning slightly. For a node array item it is now a live, read-only, stable-identity array Proxy. Reading it at any time, events included, gives the current path. Writing to it throws.
- Values a consumer bakes from `path` into its own rendered DOM or render-time computeds are not refreshed on a pure index shift. Today they are, because the component re-renders. This needs documenting in `packages/vue/CLAUDE.md` and the docs.
- Node should get the exact `path` prop to find its handle. A copied path still works through the index fallback, at today's cost.
- Passing the path into session state snapshots it.
- `structuredClone(path)` throws on a Proxy. Consumers must clone with `[...path]`.
- Custom `system_components.node_gap` components keep receiving `array_path`, `offset` and `count`, but they update on shifts as they do today.
- Internal or semi-public types change: NodeArrayRenderContext and NodeAnchorContext, and the VisibilityRegistryApi methods switch from path_str to state, key and key path. `get_array_indices(path_str)` and `edge_map.get(path_str)` become non-reactive, DOM-resolved lookups for tests only.
- DOM contract unchanged (data-path, data-type, data-gap-array-path and data-gap-offset values, item keys id:occurrence, anchor names only near the viewport), so core, dom_selection and the shared tests are untouched.
- The Svelte and React bindings are not affected. The Vue registry internals diverge from Svelte's, which is allowed because the bindings duplicate this code on purpose.

### Risks

1) Imperative attribute writes vs Vue's vnode diff. Safe only if every render computes the same live value the DOM pass writes. If any component renders a cached or stale path into data-path, Vue skips the write and the DOM keeps an older value. It must be tested on delete, undo, reorder and mark changes together.

2) The pass must run before any DOM-to-model mapping. It runs in the array's flush:'pre' watcher, so it lands within Vue's flush, but any code that reads data-path between session.apply and the flush sees pre-change attributes. That matches today.

3) Proxy hazards:
- Libraries that structuredClone, postMessage or deep-inspect props.
- Vue DevTools.
- Getting the Proxy invariants right (ownKeys must include 'length'; index descriptors must be configurable).
- Code that stores the path outside session setters gets a live value. Usually that is better, but it is surprising.
- The proxy is slightly slower per read (a depth-long walk, cached per shape_version).

4) Live index source. Item paths use the rendered keys (NodeArrayState), not the document, so in the same tick after a transaction and before the flush a path reflects the previous structure. That matches today.

5) Key paths for pins need occurrence counts walked from the document on each selection or doc change: O(index) per level, only along the selection path.

6) Occurrence keys can change when an earlier duplicate reference is deleted (a:1 becomes a:0). That remounts the item, as it does today.

7) Residual cost scales with texts that carry inline marks, and with nodes covered by node-array marks or annotations, because their attachment contexts carry offsets. These still update on shifts.

8) Behaviour inside nested node properties (owner is a fixed path, not a handle) and in the empty-array placeholder needs tests.

9) The subtree querySelectorAll cost grows with nesting depth, but it is still DOM-only work.

10) Svelte and Vue internals drift apart, which makes bugs harder to port. This is acceptable under the root CLAUDE.md, but needs comments.

### Effort

About 5 to 8 days:
- About 2 days for live_path.ts and the key-based NodeArrayState/registry rewrite with key-path pins.
- About 2 days for NodeArrayProperty (props cache, DOM pass, meta), NodeGap, Node and the owner/tail plumbing in TextProperty, CustomProperty and rooted_path.
- About 1 day for NodeGapMarkers and the custom-gap compatibility path.
- 1 to 3 days for tests: adapting registry.test.ts and gap_visibility.test.ts, new tests for shift correctness, update counts, selection snapshots and shared nodes, the bench re-run and fixing ordering edge cases.

No core changes.

## Proposal: Minimal and pragmatic

One design: keep a stable path object per item and update everything else through reactive per-key cells, never through props.

Why all 35k updates happen today. These are Vue internals, read from the code:
1. NodeArrayProperty builds its children with h(), so the vnodes carry no patchFlag. shouldUpdateComponent therefore falls back to hasPropsChanged, which compares every prop by identity.
2. Every NodeGap gets `count`, which changes on any insert or delete. So every gap in the array updates, shifted or not.
3. Each shifted item gets a new `path`, [...array_path, index]. Its consumer component (Paragraph, Story, ...) re-renders. Compiled templates do carry patchFlags with `path` as a dynamic prop, but `:path="[...path, 'content']"` makes a fresh array on every render. So every TextProperty, CustomProperty, nested NodeArrayProperty and Node under it updates too.
4. A nested NodeArrayProperty then receives a fresh `path`. That changes its NodeGaps' `array_path` and its NodeGapMarkers' `path`, and gives its items new paths. So Lists, ImageGrids and Story button arrays cascade the same way.
The slots of Node in a compiled template are stable (`_: 1`), so slots are not the trigger. The trigger is the props changing identity.

The design: a live path per item key. Library components follow index shifts through reactive cells and write `data-path` to their element directly, like Svelte's PathTracker. Nothing that a shift changes is passed as a prop.

A. NodeArrayProperty
- Per item key, keep one mutable path array, P_key, whose identity never changes while the key lives. Keep a `shallowRef<number>` index cell beside it.
- In the existing flush-pre watcher on [path_str, keys] (the one that already calls registry.set_array_keys):
  - Write each index cell only when it changed.
  - Rewrite P_key in place, non-reactively, as toRaw(P_key).splice(0, Infinity, ...live_array_path, index).
  - The consumer's `props.path` is that same array, so a handler that reads it at event time sees the current path. A consumer `computed(() => session.get(props.path))` is dirtied by the same document change: resolving an index path reads every ancestor array. It then re-reads the mutated array, and because its value comes out the same, the render does not re-run.
- `get_child_props` returns {path: P_key, mark, annotations}. These stay the same objects on a pure shift (mark is null, annotations are the cached empty array).
- The array's own path is a live computed: the owner's live path plus the invariant tail. The tail is props.path.slice(owner path length), because a shift changes the owner path's values but never its length. If props.path does not start with the owner's path, fall back to props.path as today.
  - Inside a node that moved, the watcher sees the live path change. It rewrites its children's P_key in place and writes its own `data-path`.
  - The render reads `path_str` only for the anchor-name and flow-box styles, so an array that is not anchored does not re-render.
- `node_array_meta` gains:
  - `path_str`, the live path string
  - `index_of(key)`, which reads the cell
  - `count`, a ref
  - `item_for(path)`, a lookup from the P_key object to {key, index cell, live path}
- NodeGap is rendered as h(NodeGap, {key: `gap:${key}`, item_key: key, full}). There is no `count`, `offset` or `array_path`. Only `gap:last` and the empty gap keep explicit props.

B. NodeGap
- Get the offset from node_array.index_of(item_key), and the array path string from node_array.path_str.
- `is_last` is true only for `gap:last`. Only that gap reads `count`, for its before_last anchor.
- `positioned`, `has_box`, `gap_style` and `selectable_style` are computeds, so a shift re-runs them cheaply. The gap re-renders only when their result changes. That happens only for gaps with a box (near the viewport or holding a selection endpoint), because their anchor names really change.

C. Node
- `const item = node_array_meta?.item_for(props.path)`, matched by identity, because the convention is `<Node :path="path">`. If it is not found, behave exactly as today.
- `child_index` and `item_key` come from the item's cell, and `path_str` from its live path.
- Pins, the selected state and anchors are read through the live `path_str`. They are computeds, so they re-run but only notify when the value flips.
- `data-path` is set at mount and on every render. A flush-pre watch(path_str) writes `el.setAttribute('data-path', ...)` through the v-attach element.
- Only the anchor-name style reads `path_str`, and only when `anchored` is true, so only named nodes re-render.
- `provide('node_anchor')` exposes the live path, so nested properties and arrays follow it.

D. TextProperty and CustomProperty
- The live path is owner.path plus the tail, the same rule as for arrays.
- `data-path` is written by a watcher.
- The render reads `path_str` only for the anchor-name (when anchored). TextProperty also reads it when the fragments include marks: mark components such as Link get `[...path, 'marks', i, 'node_id']` and must not keep a stale path. Those texts re-render on a shift, which is correct.

E. NodeGapMarkers
- Read the path from node_array.path_str instead of the prop, and `count` from node_array.count.
- `my_gaps` returns a shared EMPTY constant when nothing is visible, so marker lists off screen never re-render.

What stays the same:
- The DOM contract: data-path, data-type, anchor names only near the viewport, keys `id:occurrence`.
- Registry keying: items by key, pins by the live path string.
- Core, the Svelte and React bindings, and the shared tests.

Estimated updates left for one delete at 2,000 blocks: about 35,000 down to about 300–600. Each shifted item still costs one write to its index cell and one in-place splice. Each node's few computeds re-run without rendering, about 4,000 × 4, roughly 10–20 ms. The top-level array re-renders once and builds about 4,000 vnodes; diffing them by key is cheap when the change is a removal at the head. Expected time is about 200–260 ms against 740 ms, so roughly 480–540 ms saved per delete and as much again per undo. That is close to the 190 ms of the fixed-path experiment.

A possible second step, not part of this design: cache each item's vnode in NodeArrayProperty and return the cached one while its props are identical. Vue's patch then returns at once (n1 === n2), as with v-memo. That would cut the remaining O(n) vnode work.

### Changes

- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeArrayProperty.vue`: Per item key, keep a stable mutable path array (P_key) and a shallowRef index cell. In the flush-pre [path_str, keys] watcher, write the changed index cells and rewrite P_key in place (splice through toRaw). The array's own path becomes live: owner.path plus props.path.slice(owner path length), falling back to props.path. Write data-path imperatively. The render reads path_str only for the anchor-name and flow-box styles, when anchored. get_child_props returns {path: P_key, mark, annotations}, keeping their identity on a pure shift. node_array_meta gains path_str, count (a ref), index_of(key) and item_for(path_obj). Item gaps get {key, item_key, full} with no count, offset or array_path; gap:last and the empty gap keep explicit offset and count.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeGap.vue`: New props {item_key?, offset?, count?, empty, full}. offset = node_array.index_of(item_key) when item_key is given. The array path string comes from node_array.path_str (inject), not a prop. Only gap:last reads count (is_last and before_last). The computeds re-run on a shift, but the component re-renders only when gap_style or selectable_style change, which happens only for gaps with a box.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/Node.vue`: Look up the item with node_array_meta.item_for(props.path), matched by identity; otherwise behave as today. child_index and item_key come from the item's index cell, path_str from its live path. A flush-pre watcher writes data-path to the element (captured in v-attach). The render reads path_str only for the anchor vars when anchored. provide('node_anchor') exposes the live path, so descendants follow it.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/TextProperty.vue`: Live path = owner.path plus the tail of props.path (fall back to props.path when it is not prefixed by the owner's path). data-path is written imperatively by a watcher. The render reads path_str only for the anchor-name when anchored, or when the fragments contain marks, so mark components such as Link get fresh paths.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/CustomProperty.vue`: The same live path rule as TextProperty, with data-path written by a watcher. The render reads path_str only when anchored.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/NodeGapMarkers.vue`: Read the path string from node_array.path_str and count from node_array.count instead of props. my_gaps returns a shared EMPTY array when nothing is visible, so marker lists off screen never re-render.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/src/lib/vue_utils.ts`: Add a helper live_path(owner, props_path): owner's live path plus the invariant tail, with the paths_equal identity cache rooted_path already uses. Shared by NodeArrayProperty, TextProperty and CustomProperty.
- `/Users/johannes/GIT/svedit/.claude/worktrees/combined-prs-2026-12-10/packages/vue/CLAUDE.md`: Document the new contract: the `path` prop of a node component is a live array owned by the library. Read it in handlers or through session.get. Do not store it in document or selection values or use it as a map key; copy it instead. Pass it unchanged to <Node>.

### Updates left

Estimated updates for one delete of the first 100 of 2,000 blocks, before and after:
- NodeGap: 8,823 before. After, about 30–80: only gaps with a box (near the viewport or holding a selection endpoint), plus gap:last.
- TextProperty: 6,635 before. After, about 60–150: the anchored ones near the viewport, plus texts with marks inside shifted nodes.
- Node: 6,062 before. After, about 30–80: the anchored ones, plus any whose pin or selection flag flips.
- Paragraph, Story, List, ImageGrid, ListItem, Button and ImageGridItem (consumer components): 0 renders, because their props keep their identity. Only their computeds re-run.
- NodeGapMarkers: 1,214 before. After, about 1–10: the top-level list plus visible nested ones whose output changes.
- CustomProperty: 969 before. After, about 10–30: the anchored ones.
- NodeArrayProperty: 792 before. After, about 1–15: the top-level array, plus anchored nested arrays.
Total: about 35,000 down to roughly 150–400 component updates. The other cost: about 4,000 in-place path splices, about 2,000 index-cell writes, about 15,000 cheap computed re-runs and one O(n) vnode build of the top-level array. Expected delete time is about 200–260 ms instead of 740 ms, about 500 ms saved, and the same for undo.

### Contract changes

The DOM contract does not change: data-path, data-type, anchor names only near the viewport, and keys `id:occurrence` stay identical, so core and the shared tests are unaffected.

The public component API keeps its shape: node components still get `path`, `mark` and `annotations`, and still pass [...path, 'x'] to the library components.

What changes in meaning: `path` becomes a live array owned by the library. It keeps one identity for the life of the item key and is rewritten in place when the item's index (or an ancestor's index) shifts.
- Consumers may read it at any time, in handlers or through session.get.
- They must not store it by reference in document or selection values, use it as a Map or WeakMap key, or derive values from it in a computed that reads nothing else. Such a computed would go stale. A computed that also calls session.get is fine, because the document change dirties it.
- Library components (Node, TextProperty, CustomProperty, NodeArrayProperty) no longer trust the index inside props.path. They rebase it on the owner's live path and write data-path to the element themselves.
- NodeGap's props change (item_key instead of offset, count and array_path). This matters for consumers who override system_components.node_gap.

The Svelte and React bindings are untouched.

### Risks

1. Aliasing. A consumer that puts `props.path` directly into a selection or transaction value (instead of a copy) would later see that value change under it. The demo components I read always spread or slice, but third-party code might not. As a guard, the Vue Session could copy path arrays when it unwraps selections.
2. Stale derived state. A consumer computed that depends only on `path`, for example `path.at(-1) === 0`, would not update on a shift. Document it, or give consumers an index helper through the node_anchor context.
3. Identity lookup in Node. If a consumer passes a copy (`:path="[...path]"`) instead of `path`, item_for misses and Node falls back to today's slower behaviour. That is correct, only not faster.
4. Writing data-path outside the render. Every change has to go through the watcher, or the DOM and the vnode disagree. Elements created later must take the current value at mount, and the watchers must run flush 'pre', before Svedit's selection rendering reads the DOM. Undo shifts the indexes back, so the shared tests should cover delete-then-undo for caret, node selection and gap positioning.
5. Tail derivation assumes a library component's props.path starts with its owner's path when it was rendered. Hero passes `path` straight through; if a component gets a path that is not under its owner, it has to fall back to props.path.
6. Vue dev mode does not deep-freeze props, so mutating the array in place does not warn. Devtools may show the old path until the next render.
7. The remaining O(n) render of the top-level array (about 4,000 h() calls and a keyed diff) stays. Caching each item's vnode is the obvious next step.

### Effort

Medium: about a day. Changes sit in six library files (NodeArrayProperty, Node, NodeGap, NodeGapMarkers, TextProperty, CustomProperty) plus one helper in vue_utils.ts. No consumer components or other bindings change. Afterwards, run the Vue test suite and re-run the delete/undo bench at 2,000 blocks with an update counter. Lowest-risk order: first drop `count` from item gaps and take the gap's array path from node_array_meta (removes about 5–6k gap updates on its own, with no contract change). Then add the stable P_key with live paths in Node, TextProperty and CustomProperty, which removes the rest.
