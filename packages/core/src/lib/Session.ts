import Transaction from './Transaction.js';
import { Store, derived } from './reactive.js';
import type { Listener } from './reactive.js';
import {
	char_slice,
	traverse,
	traverse_ids,
	get_selection_range,
	paths_equal,
	snapshot,
	for_each_reference
} from './utils.js';
import {
	resolve,
	property_type,
	kind,
	inspect,
	op_node_id,
	count_references,
	validate_document_schema,
	validate_document,
	validate_config_components,
	validate_affected_nodes,
	validate_ops_result,
	apply_checked_ops,
	apply_ops_from_outside,
	generate_id,
	get_selected_attachments,
	build_copy_numbers,
	mount_key,
	mount_holder_id,
	validate_selection
} from './doc_utils.js';
import type { ResolveTracker, SelectedAttachment } from './doc_utils.js';
import type {
	NodeId,
	DocumentPath,
	Selection,
	Attachment,
	NodeKind,
	DocumentSchema,
	DocumentNode,
	Document,
	DocumentOperation,
	AnyNode,
	Text,
	NodeArray,
	CommandRegistry,
	Inspection,
	SessionConfig,
	SessionOptions,
	EditorContext,
	HistoryEntry,
	DocumentChange
} from './types.js';
import type { Keymap } from './KeyMapper.js';
import { rebase_selection } from './rebase.js';

const BATCH_WINDOW_MS = 1000;

// Origins of the session's own changes; an ingest must not claim them
const LOCAL_ORIGINS = new Set(['transaction', 'undo', 'redo']);

type Operations = HistoryEntry['ops'];

/**
 * Appends a batched transaction's ops to a history entry's, in fresh arrays.
 * A single insertion splice that continues the entry's last insertion
 * splice (same text property, right after it) merges with it, so a typing
 * burst is one op. Inverses that carry prior ranges never merge. Splices
 * whose clusters merge were recorded as set ops and never qualify, so the
 * summed lengths are exact.
 */
function append_ops(
	ops: Operations,
	inverse_ops: Operations,
	next_ops: Operations,
	next_inverse_ops: Operations
): { ops: Operations; inverse_ops: Operations } {
	const previous = ops.at(-1);
	const previous_inverse = inverse_ops.at(-1);
	const [next] = next_ops;
	const [next_inverse] = next_inverse_ops;
	if (
		next_ops.length === 1 &&
		previous &&
		previous_inverse &&
		is_insertion_splice(previous, previous_inverse) &&
		is_insertion_splice(next, next_inverse) &&
		previous[1][0] === next[1][0] &&
		previous[1][1] === next[1][1] &&
		next[2] === previous[2] + previous_inverse[3]
	) {
		const target = previous[1];
		return {
			ops: [...ops.slice(0, -1), ['splice', target, previous[2], 0, previous[4] + next[4]]],
			inverse_ops: [
				...inverse_ops.slice(0, -1),
				['splice', target, previous[2], previous_inverse[3] + next_inverse[3], '']
			]
		};
	}
	return { ops: [...ops, ...next_ops], inverse_ops: [...inverse_ops, ...next_inverse_ops] };
}

function is_insertion_splice(op: Operations[number], inverse_op: Operations[number]): boolean {
	return (
		op[0] === 'splice' &&
		op[3] === 0 &&
		op.length === 5 &&
		inverse_op[0] === 'splice' &&
		inverse_op.length === 5 &&
		inverse_op[4] === ''
	);
}

// The ids of the nodes a history entry's ops touch, per entry. Entries are
// never mutated (they are replaced), so a cached set never goes stale.
const entry_node_ids = new WeakMap<HistoryEntry, Set<NodeId>>();

function touched_by(entry: HistoryEntry): Set<NodeId> {
	let ids = entry_node_ids.get(entry);
	if (!ids) {
		ids = new Set(entry.ops.map(op_node_id));
		entry_node_ids.set(entry, ids);
	}
	return ids;
}

function conflicts(entry: HistoryEntry, ids: ReadonlySet<NodeId>): boolean {
	for (const id of touched_by(entry)) if (ids.has(id)) return true;
	return false;
}

/** Work delivered after a transition: change events and spilled history entries. */
type PendingDelivery =
	{ kind: 'change'; change: DocumentChange } | { kind: 'spill'; entries: HistoryEntry[] };

/**
 * State of a single node. Reading a node through Session.get only tracks the
 * keys of the nodes along the path, so an edit re-renders only the components
 * that depend on the changed nodes. `focus` holds the selection while it lies
 * in one of the node's properties.
 *
 * Passing through a node array by index tracks the node id at that index only
 * (its slot), so inserting a node doesn't re-render the nodes before it.
 *
 * Keys, notified only when their value changes:
 * - `node:<id>`: the node object
 * - `type:<id>`: the node's type
 * - `focus:<id>`: the selection while it lies in the node
 * - `slot:<id>:<property>:<index>`: the node id at an index of a node array
 */
type NodeCell = {
	node: DocumentNode | undefined;
	type: string | undefined;
	focus: Selection | null;
	slots: Map<string, Array<NodeId | undefined>>;
};

const node_key = (id: NodeId) => `node:${id}`;
const type_key = (id: NodeId) => `type:${id}`;
const focus_key = (id: NodeId) => `focus:${id}`;
const slot_key = (id: NodeId, property: string, index: number) => `slot:${id}:${property}:${index}`;

// The copy numbers of a document that shares nothing. Never written.
const NO_COPIES: ReadonlyMap<string, number> = new Map();

export default class Session<S extends DocumentSchema = DocumentSchema> {
	#store = new Store();

	#schema: S = undefined as unknown as S;
	#config: SessionConfig = {};
	#history: HistoryEntry[] = [];
	#history_index = -1;
	#last_batch_started: number | undefined = undefined;
	#commands: CommandRegistry = {};
	#keymap: Keymap = {};

	#doc: Document = undefined as unknown as Document;
	#selection: Selection | null = null;
	// Mirror of #doc for internal reads that must not track the document
	#current!: Document;
	#cells = new Map<NodeId, NodeCell>();
	#focus_owner: NodeId | null = null;

	// One name per mounted node. A document may reference a node several times
	// (the same nav in the header and the footer), and every reference is a
	// mount with a name of its own: the id for the first copy in reading
	// order, `<id>__<k>` for the copy with k earlier copies (`copy_name`). The
	// naming helpers in utils.ts compute names from the document, a path and
	// three things kept here as plain data:
	// - the reference count of every node, kept in step by #commit;
	// - the nodes referenced twice or more. While there are none, which is
	//   every document that shares nothing, every name is a bare id;
	// - the copy numbers, rebuilt by a walk of the document
	//   (`build_copy_numbers`) whenever a reference changed while a node is
	//   shared.
	// Nothing subscribes to the copy numbers. A name is computed by reading
	// the node that holds the mount, so after a rebuild #commit notifies the
	// `node` key of every holder of a mount whose number changed. A key read by
	// every name would re-run every name on every insert.
	#reference_counts = new Map<NodeId, number>();
	#shared = new Set<NodeId>();
	#copies: ReadonlyMap<string, number> = NO_COPIES;

	#history_limit = Infinity;
	#on_history_spill: ((entries: HistoryEntry[]) => void) | undefined = undefined;
	#change_listeners = new Set<(change: DocumentChange) => void>();
	// Change events and spills wait here until the transition that produced
	// them has flushed (see #deliver)
	#pending: PendingDelivery[] = [];
	#delivering = false;

	#can_undo = derived(this.#store, () => this.history_index >= 0);
	#can_redo = derived(this.#store, () => this.history_index < this.history.length - 1);
	// Typed without S, so Session<S> stays assignable to Session<any>
	#selected_node = derived<DocumentNode | null>(
		this.#store,
		() => this.get_selected_node() as DocumentNode | null
	);
	#available_mark_types = derived(this.#store, () => this.get_available_mark_types());
	#available_annotation_types = derived(this.#store, () => this.get_available_annotation_types());
	#selected_marks = derived(this.#store, () => this.#get_selected('marks'));
	#active_mark = derived<SelectedAttachment | null>(this.#store, () =>
		this.selected_marks.length === 1 ? this.selected_marks[0] : null
	);
	#selected_annotations = derived(this.#store, () => this.#get_selected('annotations'));
	#active_annotation = derived<SelectedAttachment | null>(this.#store, () =>
		this.selected_annotations.length === 1 ? this.selected_annotations[0] : null
	);

	/**
	 * @param schema - The document schema
	 * @param doc - The document
	 * @param config - configuration object
	 * @param options - Optional settings: the initial selection, the history
	 *   limit and spill callback, and the tracker a framework binding installs
	 *   (see `SessionOptions`)
	 * @throws {Error} Throws if `history_limit` is not a positive integer or Infinity
	 */
	constructor(schema: S, doc: Document, config: SessionConfig, options: SessionOptions = {}) {
		const history_limit = options.history_limit ?? Infinity;
		if (history_limit !== Infinity && !(Number.isInteger(history_limit) && history_limit >= 1)) {
			throw new Error(
				`history_limit must be a positive integer or Infinity, got ${String(history_limit)}`
			);
		}
		this.#history_limit = history_limit;
		this.#on_history_spill = options.on_history_spill;
		this.#store.tracker = options.tracker;
		// Registered first, so pending deliveries run after the tracker was
		// triggered and before any other subscriber
		this.#store.subscribe(this.#deliver);
		validate_document_schema(schema);
		this.schema = schema;
		this.config = config;
		validate_document(doc, schema);
		validate_config_components(schema, config);
		this.#commit(doc);
		this.selection = options.selection ?? null;
	}

	/** Subscribes to every change of the session (React's useSyncExternalStore). */
	subscribe = (listener: Listener): (() => void) => this.#store.subscribe(listener);

	/**
	 * Calls `listener` with every committed document change: the ops of an
	 * applied transaction, undo, redo or ingest, their inverse ops and the
	 * origin. Transactions without ops and `session.doc = ...` send no event.
	 * Ingested changes (see `ingest`) carry the origin the host named and no
	 * inverse ops; a host that forwards changes to others should forward
	 * only its own origins ('transaction', 'undo', 'redo'), or it echoes
	 * ingested ops back to their sender.
	 *
	 * Listeners run synchronously after the change is fully applied (document,
	 * selection, history and framework state are current), in commit order,
	 * also when a listener applies a transaction itself. A throwing listener is
	 * logged and doesn't affect the change or other listeners. The event is
	 * shared with the history: treat it as read-only.
	 *
	 * @returns A function that removes the listener
	 */
	on_change(listener: (change: DocumentChange) => void): () => void {
		this.#change_listeners.add(listener);
		return () => {
			this.#change_listeners.delete(listener);
		};
	}

	#emit_change(change: DocumentChange): void {
		if (this.#change_listeners.size === 0 || change.ops.length === 0) return;
		this.#pending.push({ kind: 'change', change });
	}

	/**
	 * Delivers pending change events and spills once the store has flushed,
	 * that is after the outermost batch. A delivery that commits again queues
	 * behind the running one, so every listener sees changes in commit order.
	 */
	#deliver = (): void => {
		if (this.#delivering || this.#pending.length === 0) return;
		this.#delivering = true;
		try {
			for (let item = this.#pending.shift(); item; item = this.#pending.shift()) {
				if (item.kind === 'spill') {
					try {
						this.#on_history_spill?.(item.entries);
					} catch (error) {
						console.error('on_history_spill callback failed', error);
					}
					continue;
				}
				for (const listener of [...this.#change_listeners]) {
					try {
						listener(item.change);
					} catch (error) {
						console.error('on_change listener failed', error);
					}
				}
			}
		} finally {
			this.#delivering = false;
		}
	};

	/** Incremented on every change, for snapshot comparisons. */
	get version(): number {
		return this.#store.version;
	}

	/** The change-notification store, for `derived` values and framework bindings. */
	get store(): Store {
		return this.#store;
	}

	/** Reads a field: tracks its key and returns the value. */
	#read<T>(key: string, value: T): T {
		this.#store.track(key);
		return value;
	}

	/** Notifies a key if the value changed. Returns whether it changed. */
	#changed(key: string, previous: unknown, next: unknown): boolean {
		if (Object.is(previous, next)) return false;
		this.#store.notify(key);
		return true;
	}

	get schema(): S {
		return this.#read('schema', this.#schema);
	}
	set schema(value: S) {
		const previous = this.#schema;
		this.#schema = value;
		this.#changed('schema', previous, value);
	}

	get config(): SessionConfig {
		return this.#read('config', this.#config);
	}
	set config(value: SessionConfig) {
		const previous = this.#config;
		this.#config = value;
		this.#changed('config', previous, value);
	}

	get history(): HistoryEntry[] {
		return this.#read('history', this.#history);
	}
	set history(value: HistoryEntry[]) {
		const previous = this.#history;
		this.#history = value;
		this.#changed('history', previous, value);
	}

	get history_index(): number {
		return this.#read('history_index', this.#history_index);
	}
	set history_index(value: number) {
		const previous = this.#history_index;
		this.#history_index = value;
		this.#changed('history_index', previous, value);
	}

	/** Timestamp of the open batch (see apply). Reset it to force a new history entry. */
	get last_batch_started(): number | undefined {
		return this.#read('last_batch_started', this.#last_batch_started);
	}
	set last_batch_started(value: number | undefined) {
		const previous = this.#last_batch_started;
		this.#last_batch_started = value;
		this.#changed('last_batch_started', previous, value);
	}

	// Commands and keymap, initialized by the editor (one editor instance per session)
	get commands(): CommandRegistry {
		return this.#read('commands', this.#commands);
	}
	set commands(value: CommandRegistry) {
		const previous = this.#commands;
		this.#commands = value;
		this.#changed('commands', previous, value);
	}

	get keymap(): Keymap {
		return this.#read('keymap', this.#keymap);
	}
	set keymap(value: Keymap) {
		const previous = this.#keymap;
		this.#keymap = value;
		this.#changed('keymap', previous, value);
	}

	get can_undo(): boolean {
		return this.#can_undo();
	}
	get can_redo(): boolean {
		return this.#can_redo();
	}
	get selected_node(): AnyNode<S> | null {
		return this.#selected_node() as AnyNode<S> | null;
	}
	get available_mark_types(): string[] {
		return this.#available_mark_types();
	}
	get available_annotation_types(): string[] {
		return this.#available_annotation_types();
	}
	get selected_marks(): SelectedAttachment[] {
		return this.#selected_marks();
	}
	get active_mark(): SelectedAttachment | null {
		return this.#active_mark();
	}
	get selected_annotations(): SelectedAttachment[] {
		return this.#selected_annotations();
	}
	get active_annotation(): SelectedAttachment | null {
		return this.#active_annotation();
	}

	/** Tracked node lookup: tracks the node's key only. */
	#lookup = (node_id: NodeId): DocumentNode | undefined => {
		const cell = this.#cells.get(node_id);
		if (cell) return this.#read(node_key(node_id), cell.node);
		// Unknown ids depend on the whole document, as they may appear later
		this.#store.track('doc');
		return undefined;
	};

	/**
	 * Untracked reads for state transitions: validating a selection inside
	 * a framework effect must not subscribe that effect to the document.
	 */
	#untracked = {
		get: (path: DocumentPath) => resolve(this.#schema, path, (id) => this.#current.nodes[id]),
		inspect: (path: DocumentPath) => inspect(this.#schema, path, (id) => this.#current.nodes[id])
	};

	/** Untracked node lookup for path resolution, which tracks via #tracker. */
	#peek = (node_id: NodeId): DocumentNode | undefined => {
		const node = this.#current.nodes[node_id];
		if (!node) this.#store.track('doc');
		return node;
	};

	#tracker: ResolveTracker = {
		node: (node) => {
			if (this.#cells.has(node.id)) this.#store.track(node_key(node.id));
		},
		type: (node) => {
			if (this.#cells.has(node.id)) this.#store.track(type_key(node.id));
		},
		slot: (owner, property, index) => {
			const cell = this.#cells.get(owner.id);
			if (!cell) return;
			const slots = cell.slots.get(property);
			// Without a slot at the index, depend on the whole node
			this.#store.track(
				slots && index < slots.length ? slot_key(owner.id, property, index) : node_key(owner.id)
			);
		}
	};

	/** Swap in a new document and notify the keys of changed nodes. */
	#commit(doc: Document, changed_ids?: Iterable<NodeId>): void {
		this.#store.batch(() => {
			const previous = this.#current;
			this.#current = doc;
			const previous_doc = this.#doc;
			this.#doc = doc;
			this.#changed('doc', previous_doc, doc);
			const ids =
				changed_ids ?? new Set([...Object.keys(previous?.nodes ?? {}), ...Object.keys(doc.nodes)]);
			let references_changed = false;
			// An id can be listed once per op that touched it; it is counted once
			const counted = new Set<NodeId>();
			for (const id of ids) {
				const node = doc.nodes[id];
				if (!counted.has(id)) {
					counted.add(id);
					if (this.#count_references(previous?.nodes[id], node)) references_changed = true;
				}
				let cell = this.#cells.get(id);
				if (cell) {
					const previous_node = cell.node;
					cell.node = node;
					this.#changed(node_key(id), previous_node, node);
					const previous_type = cell.type;
					cell.type = node?.type;
					this.#changed(type_key(id), previous_type, cell.type);
				} else if (node) {
					cell = { node, type: node.type, focus: null, slots: new Map() };
					this.#cells.set(id, cell);
				}
				if (cell) this.#update_slots(id, cell, node);
				// Drop the cell of a deleted node, so long sessions don't accumulate
				// cells. Its readers were just notified; reading an unknown id tracks
				// `doc`, so they still see the node again if it comes back (undo).
				if (cell && !node) {
					if (cell.focus) this.#changed(focus_key(id), cell.focus, null);
					this.#cells.delete(id);
				}
			}
			if (references_changed) this.#rebuild_copies(doc);
		});
	}

	/**
	 * Keeps the reference counts and the shared set in step with one changed
	 * node. Returns whether its references changed at all: a text edit copies
	 * the node and changes no reference.
	 */
	#count_references(previous: DocumentNode | undefined, next: DocumentNode | undefined): boolean {
		if (previous === next) return false;
		// A reference is an id in a property: a node moved from one property of
		// its holder to another keeps the ids in order and still changes mounts
		const previous_ids: NodeId[] = [];
		const previous_properties: string[] = [];
		const next_ids: NodeId[] = [];
		const next_properties: string[] = [];
		if (previous)
			for_each_reference(this.#schema, previous, (id, property) => {
				previous_ids.push(id);
				previous_properties.push(property);
			});
		if (next)
			for_each_reference(this.#schema, next, (id, property) => {
				next_ids.push(id);
				next_properties.push(property);
			});
		if (
			previous_ids.length === next_ids.length &&
			previous_ids.every(
				(id, index) =>
					id === next_ids[index] && previous_properties[index] === next_properties[index]
			)
		) {
			return false;
		}
		for (const id of previous_ids) {
			const count = (this.#reference_counts.get(id) ?? 0) - 1;
			if (count <= 0) this.#reference_counts.delete(id);
			else this.#reference_counts.set(id, count);
			if (count < 2) this.#shared.delete(id);
		}
		for (const id of next_ids) {
			const count = (this.#reference_counts.get(id) ?? 0) + 1;
			this.#reference_counts.set(id, count);
			if (count >= 2) this.#shared.add(id);
		}
		return true;
	}

	/**
	 * Rebuilds the copy numbers after a reference changed, and notifies the
	 * holders of the mounts whose number changed (see the note at #copies).
	 */
	#rebuild_copies(doc: Document): void {
		const previous = this.#copies;
		const next: ReadonlyMap<string, number> =
			this.#shared.size > 0 ? build_copy_numbers(this.#schema, doc) : NO_COPIES;
		this.#copies = next;
		if (previous.size === 0 && next.size === 0) return;
		const holders = new Set<NodeId>();
		for (const [key, copy] of previous)
			if (next.get(key) !== copy) holders.add(mount_holder_id(key));
		for (const [key, copy] of next)
			if (previous.get(key) !== copy) holders.add(mount_holder_id(key));
		for (const id of holders) if (this.#cells.has(id)) this.#store.notify(node_key(id));
	}

	/** Whether any node is referenced more than once. While false every name is a bare id. */
	get shares_nodes(): boolean {
		return this.#shared.size > 0;
	}

	/**
	 * The copy number of a mount: the node `id` referenced at `ordinal` in
	 * `property` of the node named `holder_name`. 0 for the first copy in
	 * reading order and for every mount of a node referenced once. See
	 * `node_key_of` for the name it gives.
	 */
	copy_number(holder_name: string, property: string, id: NodeId, ordinal: number): number {
		if (this.#copies.size === 0) return 0;
		return this.#copies.get(mount_key(holder_name, property, id, ordinal)) ?? 0;
	}

	/** Update the slots of a node's arrays, notifying only changed indexes. */
	#update_slots(id: NodeId, cell: NodeCell, node: DocumentNode | undefined): void {
		const properties = node ? this.#schema[node.type]?.properties : undefined;
		for (const [property, slots] of cell.slots) {
			if (properties?.[property]?.type === 'node_array') continue;
			for (let index = 0; index < slots.length; index++) {
				const previous = slots[index];
				slots[index] = undefined;
				this.#changed(slot_key(id, property, index), previous, undefined);
			}
		}
		if (!properties) return;
		for (const [property, definition] of Object.entries(properties)) {
			if (definition.type !== 'node_array') continue;
			const ids: NodeId[] = node![property]?.nodes ?? [];
			let slots = cell.slots.get(property);
			if (!slots) cell.slots.set(property, (slots = []));
			for (let index = 0; index < ids.length || index < slots.length; index++) {
				if (index >= slots.length) {
					slots.push(ids[index]);
				} else if (slots[index] !== ids[index]) {
					slots[index] = ids[index];
					this.#store.notify(slot_key(id, property, index));
				}
			}
		}
	}

	/** The document. Assigning a new document re-renders changed nodes. */
	get doc(): Document {
		return this.#read('doc', this.#doc);
	}

	set doc(doc: Document) {
		this.#store.batch(() => {
			this.#commit(doc);
			this.#update_focus(this.#selection);
		});
	}

	get selection(): Selection | null {
		return this.#read('selection', this.#selection);
	}

	/** @throws {Error} Throws if the selection is invalid */
	set selection(value: Selection | null) {
		validate_selection(value, this.#untracked);
		this.#store.batch(() => {
			const previous = this.#selection;
			this.#selection = value;
			this.#changed('selection', previous, value);
			this.#update_focus(value);
		});
	}

	#update_focus(selection: Selection | null): void {
		let owner: NodeId | null = null;
		try {
			const path = selection?.path.slice(0, -1);
			if (path?.length)
				owner = resolve(this.#schema, path, (id) => this.#current.nodes[id])?.id ?? null;
		} catch {
			// A selection that no longer resolves (e.g. after `session.doc = ...`) has no owner
		}
		if (this.#focus_owner !== owner) {
			const previous = this.#focus_owner && this.#cells.get(this.#focus_owner);
			if (previous) {
				const focus = previous.focus;
				previous.focus = null;
				this.#changed(focus_key(this.#focus_owner!), focus, null);
			}
			this.#focus_owner = owner ?? null;
		}
		const cell = owner && this.#cells.get(owner);
		if (cell) {
			const focus = cell.focus;
			cell.focus = selection;
			this.#changed(focus_key(owner!), focus, selection);
		}
	}

	/**
	 * The selection if its path is exactly `path`, otherwise null. Only
	 * re-evaluates when the selection enters, moves within, or leaves the
	 * node owning that path, which keeps per-component selection checks O(1).
	 */
	selection_at(path: DocumentPath): Selection | null {
		if (path.length < 2) return null;
		const selection = this.selection_in(path.slice(0, -1));
		return selection && paths_equal(selection.path, path) ? selection : null;
	}

	/**
	 * The selection while it lies in a property of the node at `path`
	 * (including node selections of its node arrays), otherwise null. Only
	 * re-evaluates when the selection enters, moves within, or leaves that node.
	 */
	selection_in(path: DocumentPath): Selection | null {
		if (path.length === 0) return null;
		// Only which node the path addresses matters, not its content
		const owner = resolve(this.schema, path, this.#peek, this.#tracker, false);
		const cell = owner?.id && this.#cells.get(owner.id);
		if (!cell) return null;
		return this.#read(focus_key(owner.id), cell.focus) || null;
	}

	get document_id(): string {
		return this.doc.document_id;
	}

	/**
	 * Validates the nodes a transaction can have invalidated: created and
	 * modified nodes, plus nodes still referencing deleted nodes or nodes
	 * whose type changed. This avoids scanning the document on every apply.
	 *
	 * @throws {Error} Throws if the transaction result is invalid
	 */
	validate_transaction_result(transaction: Transaction): void {
		validate_affected_nodes(this.#schema, transaction.doc, transaction);
	}

	generate_id(): string {
		return generate_id(this.config);
	}

	/**
	 * Initialize commands and keymap from config.create_commands_and_keymap.
	 * Called by Svedit with its context (one Svedit instance per session).
	 */
	initialize_commands(context: EditorContext<S>): void {
		if (!this.config?.create_commands_and_keymap) return;
		const { commands, keymap } = this.config.create_commands_and_keymap(context);
		this.commands = commands;
		this.keymap = keymap;
	}

	#allowed_types(key: 'mark_types' | 'annotation_types'): string[] {
		const selection = this.selection;
		if (selection?.type !== 'text' && selection?.type !== 'node') return [];
		return this.inspect(selection.path)[key] || [];
	}

	get_available_mark_types(): string[] {
		return this.#allowed_types('mark_types');
	}

	get_available_annotation_types(): string[] {
		return this.#allowed_types('annotation_types');
	}

	#get_selected(key: 'marks' | 'annotations'): SelectedAttachment[] {
		const selection = this.selection;
		if (selection?.type !== 'text' && selection?.type !== 'node') return [];
		return get_selected_attachments(this.get(selection.path), selection, key, this.#lookup);
	}

	/**
	 * The single selected node of a node selection, or the node owning the
	 * property of a text or property selection.
	 */
	get_selected_node(): AnyNode<S> | null {
		const selection = this.selection;
		if (!selection) return null;
		if (selection.type !== 'node') return this.get(selection.path.slice(0, -1)) ?? null;
		const { start_offset, end_offset } = get_selection_range(selection)!;
		if (end_offset - start_offset !== 1) return null;
		const node_id = this.get(selection.path).nodes[start_offset];
		return node_id ? this.get(node_id) : null;
	}

	/** A new transaction for making atomic changes to the document. */
	get tr(): Transaction {
		return new Transaction(this.schema, this.doc, this.selection, this.config);
	}

	/**
	 * Applies a transaction to the document. With `batch: true`, it merges
	 * into the previous history entry while within the batch window.
	 */
	apply(transaction: Transaction, { batch = false }: { batch?: boolean } = {}): this {
		// A transaction's ops were recorded against the document it was created
		// from. If the session moved on since (another apply, undo, redo or a
		// doc assignment), its draft would silently overwrite those changes. A
		// transaction without ops only carries a selection, which is validated
		// against the current document below, so it may still apply.
		if (transaction.ops.length > 0 && transaction.doc_before !== this.#doc) {
			throw new Error(
				'Transaction is stale: the session document changed after the transaction was created. Create a new transaction with session.tr and apply it before the next change.'
			);
		}
		// Validate everything before any state is swapped, so a failed apply
		// leaves doc, selection and history as they were and wakes no one
		this.validate_transaction_result(transaction);
		validate_selection(transaction.selection, transaction);
		// From here on the transaction's draft is session state
		transaction.applied = true;
		// One notification for the document, selection and history changes.
		// Change events and spills are delivered after it (see #deliver).
		this.#store.batch(() => {
			this.#apply(transaction, batch);
			this.#emit_change({
				ops: transaction.ops,
				inverse_ops: transaction.inverse_ops,
				origin: 'transaction'
			});
		});
		return this;
	}

	// Reads the private fields: a state transition must not subscribe a
	// surrounding framework effect to history or document state.
	#apply(transaction: Transaction, batch: boolean): void {
		// A transaction without ops keeps the doc object, so a selection-only
		// apply invalidates nothing that depends on the document
		if (transaction.ops.length > 0) {
			this.#commit(transaction.doc, [
				...transaction.created_node_ids,
				...transaction.modified_node_ids,
				...transaction.deleted_node_ids
			]);
		}
		// Stored by reference: a transaction that did not touch the selection
		// keeps the selection object. The setter still updates which node owns
		// the selection, as its path may now resolve to another node.
		this.selection = transaction.selection;
		// Nothing undoable happened: recording it would add an undo step that
		// visibly does nothing
		if (transaction.ops.length === 0) return;

		const history = this.#history.slice(0, this.#history_index + 1);
		const now = Date.now();
		const entry = history[this.#history_index];
		if (
			batch &&
			entry &&
			this.#last_batch_started !== undefined &&
			now - this.#last_batch_started < BATCH_WINDOW_MS
		) {
			history[this.#history_index] = {
				...entry,
				...append_ops(entry.ops, entry.inverse_ops, transaction.ops, transaction.inverse_ops),
				selection_after: this.#selection
			};
		} else {
			history.push({
				ops: transaction.ops,
				inverse_ops: transaction.inverse_ops,
				selection_before: transaction.selection_before,
				selection_after: this.#selection
			});
			// Only a new entry can exceed the limit. The redo tail is already
			// cut off, so the spilled entries are applied steps undo can no
			// longer reach.
			if (history.length > this.#history_limit) {
				const entries = history.splice(0, history.length - this.#history_limit);
				if (this.#on_history_spill) this.#pending.push({ kind: 'spill', entries });
			}
			this.history_index = history.length - 1;
			this.last_batch_started = batch ? now : undefined;
		}
		this.history = history;
	}

	/**
	 * Replays history ops on the current document. The ops were recorded
	 * against the document as it was then; after `session.doc = ...` (or
	 * changes from outside the session) they may no longer apply. So they
	 * are checked and the result validated on a draft before anything
	 * is swapped, and a stored selection that no longer fits is replaced by
	 * null. Returns false, with nothing changed, when the ops don't apply.
	 */
	#replay(ops: Transaction['ops'], selection: Selection | null): boolean {
		let draft: Document;
		try {
			const result = apply_checked_ops(this.#schema, this.#current, ops, {
				allow_unknown_properties: true
			});
			// The same result check as ingest: an ingest the history conflict
			// test lets through (it compares node ids only) can still move a
			// node the entry writes into, and replaying the entry would then
			// build a reference cycle or orphan nodes, which peers reject
			validate_ops_result(this.#schema, this.#current, result.doc, result.affected);
			draft = result.doc;
		} catch (error) {
			console.warn('History entry no longer applies to the document:', error);
			return false;
		}
		try {
			validate_selection(selection, {
				get: (path) => resolve(this.#schema, path, (id) => draft.nodes[id]),
				inspect: (path) => inspect(this.#schema, path, (id) => draft.nodes[id])
			});
		} catch (error) {
			console.warn('Stored selection no longer fits the document, clearing it:', error);
			selection = null;
		}
		this.#store.batch(() => {
			this.#commit(draft, ops.map(op_node_id));
			this.selection = selection;
			// History navigation ends any open typing batch
			this.last_batch_started = undefined;
		});
		return true;
	}

	/**
	 * Drops history entries that can no longer be replayed. Undo is linear,
	 * so an entry that can't be undone makes every older one unreachable as
	 * well, and an entry that can't be redone every later one. Dropped
	 * entries are discarded, not spilled: they were never cut off by the
	 * history limit.
	 */
	#drop_history(direction: 'undo' | 'redo'): void {
		this.#store.batch(() => {
			if (direction === 'undo') {
				this.history = this.#history.slice(this.#history_index + 1);
				this.history_index = -1;
			} else {
				this.history = this.#history.slice(0, this.#history_index + 1);
			}
			this.last_batch_started = undefined;
		});
		console.warn(
			direction === 'undo'
				? 'Dropped the history entry and every older one: undo can no longer reach them.'
				: 'Dropped the history entry and every later one: redo can no longer reach them.'
		);
	}

	// Undo and redo read the private fields (see #apply) and notify once.
	// An entry that no longer applies is dropped (see #drop_history) and
	// nothing else changes; then they return undefined.
	undo(): this | undefined {
		if (this.#history_index < 0) return;
		const entry = this.#history[this.#history_index];
		const ops = [...entry.inverse_ops].reverse();
		let replayed = false;
		this.#store.batch(() => {
			replayed = this.#replay(ops, entry.selection_before);
			if (!replayed) return this.#drop_history('undo');
			this.history_index = this.#history_index - 1;
			this.#emit_change({ ops, inverse_ops: [...entry.ops].reverse(), origin: 'undo' });
		});
		return replayed ? this : undefined;
	}

	redo(): this | undefined {
		if (this.#history_index >= this.#history.length - 1) return;
		const entry = this.#history[this.#history_index + 1];
		let replayed = false;
		this.#store.batch(() => {
			replayed = this.#replay(entry.ops, entry.selection_after);
			if (!replayed) return this.#drop_history('redo');
			this.history_index = this.#history_index + 1;
			this.#emit_change({ ops: entry.ops, inverse_ops: entry.inverse_ops, origin: 'redo' });
		});
		return replayed ? this : undefined;
	}

	/**
	 * Applies ops that come from outside the session, such as a peer's
	 * changes, an agent's edits or a sync layer's updates, as one change.
	 *
	 * - Every op is checked before anything is applied, and the result is
	 *   validated (including orphaned nodes and reference cycles) on a copy:
	 *   an invalid ingest throws and leaves the session untouched.
	 * - The selection follows the nodes it was in: its path is re-resolved
	 *   by node ids, text offsets follow splices and changed text, node
	 *   selections follow the blocks they cover. Foreign text inserted right
	 *   at the caret lands after it; each end of a text range follows the
	 *   same rule, so text inserted at a range's start joins the range and
	 *   text inserted at its end stays outside. The selection is cleared
	 *   when its node is gone, and stays the same object when the ops didn't
	 *   move it.
	 * - The ops are not recorded in the undo history: undo reverts only the
	 *   session's own changes. Local entries that touched a node the ops
	 *   touched can no longer be undone safely, so the newest such entry and
	 *   every older one are dropped, as are redo entries from the first
	 *   such one on. Dropped entries are discarded, not handed to
	 *   `on_history_spill`. The stored selections of kept entries are
	 *   rebased like the current one.
	 * - Change listeners get the ops with `origin` and no inverse ops.
	 * - Any transaction created before the ingest is stale afterwards.
	 *
	 * Use `apply` instead for changes the user should be able to undo, such
	 * as restoring a version or an agent acting on the user's request.
	 *
	 * @param ops - The ops, in application order. They are copied; the
	 *   caller's values are never shared with the document.
	 * @param options.origin - Names the source in change events. Defaults to
	 *   'external'; 'transaction', 'undo' and 'redo' are reserved.
	 * @throws {Error} Throws if an op is rejected, the result is invalid or
	 *   the origin is reserved
	 */
	ingest(
		ops: readonly DocumentOperation[],
		{ origin = 'external' }: { origin?: string } = {}
	): this {
		if (typeof origin !== 'string' || origin === '' || LOCAL_ORIGINS.has(origin)) {
			throw new Error(
				`Invalid ingest origin: ${JSON.stringify(origin)}. Use a non-empty name other than 'transaction', 'undo' and 'redo'.`
			);
		}
		if (!Array.isArray(ops)) throw new Error('session.ingest expects an array of ops.');
		if (ops.length === 0) return this;
		// Owned copies (Vue proxies become plain data); state is read untracked
		const owned = ops.map((op) => snapshot(op));
		const previous = this.#current;
		const { doc } = apply_ops_from_outside(this.#schema, previous, owned);
		const selection = rebase_selection(this.#schema, previous, doc, owned, this.#selection);
		const touched = new Set(owned.map(op_node_id));
		const history = this.#rebase_history(previous, doc, owned, touched);
		// Nothing below throws: the document and selection were validated
		this.#store.batch(() => {
			this.#commit(doc, touched);
			if (history) {
				this.history = history.entries;
				this.history_index = history.index;
				if (history.open_entry_dropped) this.last_batch_started = undefined;
			}
			this.selection = selection;
			this.#emit_change({ ops: owned, inverse_ops: [], origin });
		});
		return this;
	}

	/**
	 * The history after an ingest of `ops` (see `ingest`), or null when it
	 * stays as it is. Conflicts are judged by node: an entry conflicts when
	 * its ops touch a node the ingested ops touch.
	 */
	#rebase_history(
		previous: Document,
		next: Document,
		ops: readonly DocumentOperation[],
		touched: ReadonlySet<NodeId>
	): { entries: HistoryEntry[]; index: number; open_entry_dropped: boolean } | null {
		const history = this.#history;
		const index = this.#history_index;
		// Undo replays from the newest entry down, so a conflicting entry
		// makes every older one unreachable; redo replays upwards
		let first = 0;
		for (let i = index; i >= 0; i--) {
			if (conflicts(history[i], touched)) {
				first = i + 1;
				break;
			}
		}
		let end = history.length;
		for (let i = index + 1; i < history.length; i++) {
			if (conflicts(history[i], touched)) {
				end = i;
				break;
			}
		}
		let changed = first > 0 || end < history.length;
		const lookup = (id: NodeId) => previous.nodes[id];
		const rebased = new Map<Selection, Selection | null>();
		const rebase = (selection: Selection | null): Selection | null => {
			if (!selection) return selection;
			let result = rebased.get(selection);
			if (result !== undefined) return result;
			try {
				// A stored selection that doesn't fit the current document was
				// taken in another state; replay validates it when it is used
				validate_selection(selection, {
					get: (path) => resolve(this.#schema, path, lookup),
					inspect: (path) => inspect(this.#schema, path, lookup)
				});
				result = rebase_selection(this.#schema, previous, next, ops, selection);
			} catch {
				result = selection;
			}
			rebased.set(selection, result);
			return result;
		};
		const entries = history.slice(first, end).map((entry) => {
			const selection_before = rebase(entry.selection_before);
			const selection_after = rebase(entry.selection_after);
			if (
				selection_before === entry.selection_before &&
				selection_after === entry.selection_after
			) {
				return entry;
			}
			changed = true;
			const copy = { ...entry, selection_before, selection_after };
			entry_node_ids.set(copy, touched_by(entry));
			return copy;
		});
		if (!changed) return null;
		return { entries, index: index - first, open_entry_dropped: index >= 0 && first > index };
	}

	/**
	 * Gets a node or property value at a path. The result type defaults to
	 * `any`, since a path can address any value; annotate the target to type it.
	 *
	 * @example
	 * session.get('list_1') // => { type: 'list', id: 'list_1', ... }
	 * session.get(['list_1', 'list_items']) // => { nodes: ['list_item_1'], marks: [], annotations: [] }
	 * session.get(['page_1', 'body', 3, 'list_items', 0]) // => { type: 'list_item', id: 'list_item_1', ... }
	 * session.get(['page_1', 'cover', 'title']) // => {content: 'Hello world', marks: [], annotations: []}
	 */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	get<T = any>(path: DocumentPath | string): T {
		return resolve(this.schema, path, this.#peek, this.#tracker);
	}

	/**
	 * Type information about the value at a path.
	 *
	 * @example
	 * session.inspect(['page_1', 'body']) => {
	 *   kind: 'property', name: 'body', type: 'node_array',
	 *   node_types: ['text', 'story', 'list'], default_node_type: 'text'
	 * }
	 * session.inspect(['page_1', 'body', 1]) => {
	 *   kind: 'node', id: 'paragraph_234', type: 'paragraph', properties: {...}
	 * }
	 */
	inspect(path: DocumentPath): Inspection {
		return inspect(this.schema, path, this.#lookup);
	}

	/** The kind of a node: 'document', 'block', 'text', 'mark' or 'annotation'. */
	kind(node: DocumentNode): NodeKind {
		return kind(this.schema, node);
	}

	/** Whether a node type can be inserted at the selection or an ancestor caret. */
	can_insert(node_type: string, selection: Selection | null = this.selection): boolean {
		for (let caret = selection; caret; caret = this.get_next_node_insert_caret(caret)) {
			if (caret.type === 'node' && this.inspect(caret.path).node_types.includes(node_type))
				return true;
		}
		return false;
	}

	/**
	 * The next possible node insert position after the innermost node array
	 * entry along the selection path, or null if there is none.
	 */
	get_next_node_insert_caret(selection: Selection | null = this.selection): Selection | null {
		if (!selection) return null;
		// Single-node references can sit between arrays, so look for indexes
		for (let index = selection.path.length - 1; index >= 1; index--) {
			const node_index = selection.path[index];
			if (typeof node_index !== 'number') continue;
			const path = selection.path.slice(0, index);
			if (this.inspect(path).type !== 'node_array') continue;
			return { type: 'node', path, anchor_offset: node_index + 1, focus_offset: node_index + 1 };
		}
		return null;
	}

	/**
	 * Clip ranges to the selected range [start, end) and collect the payload
	 * subgraphs of the remaining ranges into `nodes`.
	 */
	#clip_ranges(
		ranges: Attachment[],
		start: number,
		end: number,
		nodes: Record<string, DocumentNode>
	): Attachment[] {
		return ranges.flatMap((range) => {
			if (start >= range.end_offset || end <= range.start_offset) return [];
			this.#collect(range.node_id, nodes);
			return [
				{
					start_offset: Math.max(range.start_offset - start, 0),
					end_offset: Math.min(range.end_offset - start, end - start),
					node_id: range.node_id
				}
			];
		});
	}

	#collect(node_id: NodeId, nodes: Record<string, DocumentNode>): void {
		for (const node of this.traverse(node_id)) nodes[node.id] ??= node;
	}

	get_selected_text(): (Text & { nodes: Record<string, DocumentNode> }) | null {
		if (this.selection?.type !== 'text') return null;
		const { start_offset, end_offset } = get_selection_range(this.selection)!;
		const text: Text = this.get(this.selection.path);
		const nodes: Record<string, DocumentNode> = {};
		return {
			content: char_slice(text.content, start_offset, end_offset),
			marks: this.#clip_ranges(text.marks, start_offset, end_offset, nodes),
			annotations: this.#clip_ranges(text.annotations, start_offset, end_offset, nodes),
			nodes
		};
	}

	get_selected_annotated_nodes(): {
		nodes: Record<string, DocumentNode>;
		main_nodes: NodeId[];
		marks: Attachment[];
		annotations: Attachment[];
	} | null {
		if (this.selection?.type !== 'node') return null;
		const { start_offset, end_offset } = get_selection_range(this.selection)!;
		const node_array: NodeArray = this.get(this.selection.path);
		const main_nodes = node_array.nodes.slice(start_offset, end_offset);
		const nodes: Record<string, DocumentNode> = {};
		for (const node_id of main_nodes) this.#collect(node_id, nodes);
		return {
			nodes,
			main_nodes,
			marks: this.#clip_ranges(node_array.marks, start_offset, end_offset, nodes),
			annotations: this.#clip_ranges(node_array.annotations, start_offset, end_offset, nodes)
		};
	}

	get_selected_plain_text(): string | null {
		if (this.selection?.type !== 'text') return null;
		const { start_offset, end_offset } = get_selection_range(this.selection)!;
		return char_slice(this.get(this.selection.path).content, start_offset, end_offset);
	}

	get_selected_nodes(): NodeId[] | null {
		if (this.selection?.type !== 'node') return null;
		const { start_offset, end_offset } = get_selection_range(this.selection)!;
		return this.get(this.selection.path).nodes.slice(start_offset, end_offset);
	}

	/**
	 * Selects the closest node around the selection that sits in a node_array, or
	 * clears the selection at the top. Numbers in a path index node_arrays, so the
	 * last one marks that node. A node held by a node property has no index and
	 * cannot be node-selected, so the walk passes over it.
	 *
	 * @example
	 * // ['page_1', 'body', 2, 'start', 'body', 0, 'content'] selects ['page_1', 'body', 2, 'start', 'body'] at 0
	 * // ['page_1', 'body', 2, 'start', 'body'] selects ['page_1', 'body'] at 2
	 */
	select_parent(): void {
		const path = this.selection?.path;
		if (!path) return;
		const index_position = path.findLastIndex((segment) => typeof segment === 'number');
		if (index_position === -1) {
			this.selection = null;
			return;
		}
		const index = path[index_position] as number;
		this.selection = {
			type: 'node',
			path: path.slice(0, index_position),
			anchor_offset: index,
			focus_offset: index + 1
		};
	}

	/**
	 * Deep copies of the nodes reachable from a node in depth-first order:
	 * leaves first, branches second, the entry point last.
	 */
	traverse(node_id: string): Array<DocumentNode> {
		return traverse(node_id, this.schema, this.doc.nodes);
	}

	/**
	 * The document in a clean format for persistence: orphaned nodes are
	 * dropped, leaves come first and the root node last.
	 */
	to_json(): Document {
		const nodes = Object.fromEntries(
			this.traverse(this.document_id).map((node) => [node.id, node])
		);
		return { document_id: this.document_id, nodes };
	}

	// property_type('page', 'body') => 'node_array'
	property_type(type: string, property: string): string {
		return property_type(this.schema, type, property);
	}

	count_references(node_id: NodeId): number {
		return count_references(this.schema, this.doc, node_id);
	}

	/** All nodes referenced by a node, recursively. */
	get_referenced_nodes(node_id: NodeId): NodeId[] {
		return traverse_ids(node_id, this.schema, this.doc.nodes).slice(0, -1);
	}
}
