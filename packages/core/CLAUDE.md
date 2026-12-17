# CLAUDE.md

`@svedit/core` is the framework-free core of Svedit: document model, `Session`, `Transaction`, `Command`,
`KeyMapper`, document utilities, transforms, paste and export, the DOM-level editor helpers and all types.
See the root `CLAUDE.md` for the workspace layout. Never add a framework import here; the bindings alias
`@svedit/core` to `src/lib` in dev and tests, so no build step is needed to see a change.

## Commands

- `pnpm check` type-checks, `pnpm lint` runs prettier and eslint.
- `pnpm test` runs the suites in headless Chromium (Playwright); `pnpm test:headed` shows the browser window.
- When changing `Session`, `Transaction` or `reactive.ts`, also run the Svelte, React and Vue suites: a
  change that is fine for one framework's reactivity can break another's.

## Correctness properties

The three bindings and application code rely on the properties below. `src/test/invariants.test.ts` pins
each one; extend it when you add a property, and treat a failure there as a bug in core, never as a test
to adjust.

1. **Values are immutable.** `session.doc`, every node, every property value and `session.selection` are
   plain objects that are never mutated once they became session state. A change produces a new object,
   so readers compare by reference (`===`), never by value. This is what makes `useNode`, `$derived` and
   `computed` cheap, and what lets an application detect unsaved changes with `doc !== last_saved_doc`.
2. **Copy on write at node granularity.** `Session.apply` replaces `session.doc` with the transaction's
   draft. Only nodes touched by an op are new objects; every other node, and every untouched value inside
   a touched node, keeps its identity.
3. **Transactions work on a draft.** `session.tr` shallow-copies the nodes map; ops mutate the draft and
   copy a node before changing it (`Transaction._apply_op`). Until `apply`, `session.doc` and `session.version`
   are untouched. An applied transaction is sealed (further ops throw), because its draft is now the live
   document.
4. **No aliasing with caller-owned objects.** `tr.set` and `tr.create` clone the value they record, and
   `Transaction._apply_op` clones again when writing a draft. Neither the document nor the undo history changes
   when the caller mutates its object afterwards. The session does not unwrap or freeze what it is given,
   though: a Svelte `$state` proxy assigned to `session.selection` is stored as is (the Vue binding unwraps
   with `toRaw`), so bindings and apps should hand the session plain objects.
5. **A transaction applies only to the document it was created from.** `apply` throws when a transaction
   with ops was created before another apply, undo, redo or doc assignment (its `doc_before` is no longer
   `session.doc`), instead of silently overwriting those changes with its draft. A transaction without ops
   carries only a selection, which is validated against the current document, and may still apply.
6. **Validate before swapping.** `apply` validates the resulting nodes and the selection first. A failed
   apply leaves doc, selection, history and `session.version` exactly as they were and wakes no subscriber.
7. **Assigning the current value is a no-op.** Setters compare with `Object.is` and neither notify nor bump
   `version`. A transaction that did not touch the selection keeps the selection object; a transaction
   without ops keeps the doc object (so a selection-only apply invalidates nothing that depends on the doc).
8. **One notification per transition.** `apply`, `undo` and `redo` batch their field writes; subscribers
   and the tracker are woken once, after all fields are consistent, with the set of keys that changed.
9. **State transitions read untracked.** `apply`, `undo`, `redo` and the selection setter's validation
   read the private fields, so calling them inside a framework effect does not subscribe that effect to
   history or document state. Only public getters track (`session.tr` reads through public getters and
   therefore tracks `schema`, `doc`, `selection` and `config`).
10. **Derived values are stable.** `selected_node`, `selected_marks`, `active_mark`, … and values made with
    `derived()` keep their reference until a key they read changes, and track those keys again when served
    from cache, so an effect reading a cached value still depends on the right fields.
11. **A tracker's `trigger` only writes.** It must not read framework-reactive state; otherwise an effect
    that writes session state re-subscribes to it and loops (`effect_update_depth_exceeded` in Svelte, a
    self-triggering watcher in Vue).
12. **History entries are immutable.** The history array is replaced, never pushed into; a batched apply
    produces a merged entry with fresh arrays, and a transaction's own `ops` and `inverse_ops` are never
    extended after it was applied.
13. **Change events come after the transition.** `on_change` listeners and `on_history_spill` run once the
    change is fully applied (after the outermost `store.batch`), in commit order. Delivering them adds no
    notification, bumps no `version` and tracks no key.

## Ops from outside the session

`Session.ingest` takes ops that did not come from a transaction. It checks every op and validates the touched
subgraph on a draft before the swap (including reference cycles, which transactions do not check), keeps the ops
out of the history and moves the selection with `rebase.ts`. History entries that touched an ingested node are
dropped with every older one, and undo or redo first checks that an entry's ops still apply and runs the same
result check as ingest (cycles and orphans included). Keep these checks on the draft: a failed ingest must leave
the session exactly as it was (property 6). A failed undo or redo leaves doc and selection as they were and drops
the entry it could not apply, with every entry it made unreachable: the older ones for undo, the later ones for
redo (`#drop_history`, pinned in `replay.test.ts`).

## Change keys

Every tracked read and every notification names a key. Besides one key per field (`doc`, `selection`,
`history`, `history_index`, `config`, …), `Session` keeps a cell per node and tracks:

- `node:<id>`: the node object. `session.get(path)` tracks it for every node along the path.
- `type:<id>`: the node's type, for readers that only branch on it.
- `slot:<id>:<property>:<index>`: the node id at an index of a node array. Inserting or deleting a node
  notifies only the slots at and after the change; an index past the end depends on the whole node.
- `focus:<id>`: the selection while it lies in the node (`selection_in`, `selection_at`). Moving the caret
  notifies only the nodes the selection enters, moves within or leaves.

A node's name (`node_key_at`, `node_key_of`) is its id, or `<id>__<k>` for a later copy of a node the document
references more than once. Copy numbers have no key of their own: a name is computed while reading the node
that holds the reference, so when a copy number changes, `#rebuild_copies` notifies `node:<holder>` although
that node object is unchanged. `shares_nodes` and `copy_number` track nothing by themselves.

`#commit` swaps in a new document and notifies the keys of the nodes a transaction touched; `#update_focus`
moves the `focus` key when the selection changes or its path resolves to another node. A new key must be
notified wherever its value can change, or readers go stale without any error.

## Nested node arrays

`src/lib/nesting.ts` holds what a gap needs from the document: `get_selection_pins` (the nodes that hold or border the
selection), `get_anchor_pins` (the same without the nodes between the ends of a node selection, which the bindings
pin), `node_selection_marks` (the selected nodes and endpoint gaps, by key, as a pure read of selection and document)
and `should_position_gap` (whether a gap is near enough to get a box). Every array offers its gaps wherever
the selection is; where gaps of nested arrays share a seam, CSS tells them apart. `LevelStepCommand` (`Command.ts`)
steps a node caret between levels. None of it reads a framework. The DOM carries no paths: `DomIndex`
(`src/lib/dom_index.ts`) maps elements and paths by node name. `docs/insertion-geometry.md` at the repository root
describes the whole model. Tests: `src/test/level_steps.test.ts`, `node_names.test.ts`, `dom_index.test.ts`.
