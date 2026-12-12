import {
	split_text,
	join_text,
	get_char_length,
	is_selection_collapsed,
	get_selection_range
} from './utils.js';
import {
	get_default_node_type,
	get_default_construction_error,
	is_node_type_insertable
} from './doc_utils.js';
import type Transaction from './Transaction.js';
import type {
	DocumentNode,
	DocumentPath,
	Inspection,
	NodeArrayProperty,
	NodeProperty,
	NodeSelection,
	Selection
} from './types.js';

/**
 * Whether a node array property holding `current_length` nodes may change to
 * `length` nodes under its `min_items` / `max_items`. Pass the property
 * definition, e.g. from `session.inspect(path)`; definitions without limits
 * always fit. Documents are not validated at load, so an array may already be
 * out of range: a change is refused only when it breaks a limit and moves no
 * closer to it, so an under-filled array can still be filled and an overfull
 * one emptied down to its limit.
 */
export function fits_cardinality(
	definition: Record<string, unknown> | null | undefined,
	length: number,
	current_length: number
): boolean {
	const { max_items, min_items } = definition ?? {};
	if (typeof max_items === 'number' && length > max_items && length > current_length) return false;
	if (typeof min_items === 'number' && length < min_items && length < current_length) return false;
	return true;
}

/** Set multiple properties on a node via a transaction. */
export function set_properties(
	tr: Transaction,
	path: DocumentPath,
	properties: Record<string, unknown>
): void {
	for (const [key, value] of Object.entries(properties)) tr.set([...path, key], value);
}

/** What the break checks read: a transaction, or a session before it makes one. */
type BreakReader = {
	selection: Selection | null;
	schema: Transaction['schema'];
	config?: Transaction['config'] | null;
	get: Transaction['get'];
	kind: Transaction['kind'];
	inspect: Transaction['inspect'];
};

/**
 * The text node owning a text selection, if it sits directly in a node_array
 * (e.g. a paragraph in page.body). Transforms on text nodes require this.
 */
function get_text_node_in_array(tr: BreakReader) {
	const selection = tr.selection;
	if (selection?.type !== 'text') return null;
	const node = tr.get(selection.path.slice(0, -1));
	if (!node || tr.kind(node) !== 'text') return null;
	const array_path = selection.path.slice(0, -2);
	// A top-level node's text (['paragraph_1', 'content']) has no enclosing array
	if (array_path.length === 0 || tr.inspect(array_path)?.type !== 'node_array') return null;
	return { node, array_path, index: selection.path.at(-2) as number };
}

/**
 * The text node at the caret and the node type a break would insert after
 * it, or why the break can't happen. Reads only, so a break that can't
 * happen leaves the transaction untouched.
 */
function resolve_break(tr: BreakReader):
	| {
			ok: true;
			node: DocumentNode;
			array_path: DocumentPath;
			index: number;
			node_type: string;
	  }
	| {
			ok: false;
			reason: 'no_target' | 'no_default_type' | 'not_text' | 'not_constructible' | 'full';
			node_type?: string;
	  } {
	const target = get_text_node_in_array(tr);
	if (!target) return { ok: false, reason: 'no_target' };
	const { array_path } = target;
	const array_owner = tr.get(array_path.slice(0, -1));
	const node_type = get_default_node_type(
		tr.schema[array_owner.type].properties[String(array_path.at(-1))] as
			NodeProperty | NodeArrayProperty
	);
	if (!node_type) return { ok: false, reason: 'no_default_type' };
	if (typeof tr.config?.inserters?.[node_type] !== 'function') {
		// Built from schema defaults, the new node only takes the right half
		// as its content when it is a text node; anything else would drop it
		if (tr.schema[node_type]?.kind !== 'text') return { ok: false, reason: 'not_text', node_type };
		if (get_default_construction_error(tr.schema, node_type)) {
			return { ok: false, reason: 'not_constructible', node_type };
		}
	}
	// A full array (max_items) has no room for the second node
	const length = tr.get(array_path).nodes.length;
	if (!fits_cardinality(tr.inspect(array_path), length + 1, length)) {
		return { ok: false, reason: 'full' };
	}
	return { ok: true, ...target, node_type };
}

/**
 * Whether `break_text_node` can split the text node at the caret: it sits
 * in a node array with room for one more node, whose default node type has
 * a custom inserter or is a text node that schema defaults can build.
 * Accepts a transaction or a session.
 */
export function can_break_text_node(tr: BreakReader): boolean {
	return resolve_break(tr).ok;
}

/**
 * Split the text node at the caret into two nodes. The second node is the
 * node array's default node type, inserted with `insert_node_of_type` and
 * the text after the caret as its content. Without a custom inserter the
 * default type must be a text node, otherwise the break returns false.
 */
export function break_text_node(tr: Transaction): boolean {
	const resolved = resolve_break(tr);
	if ('reason' in resolved) {
		if (resolved.reason === 'no_default_type') {
			console.warn(
				'Cannot determine target node type for break_text_node - no default_ref_type and multiple node_types'
			);
		} else if (resolved.reason === 'not_text') {
			console.warn(
				`Cannot break into node type '${resolved.node_type}' without an inserter: it is not a text node, so the text after the caret would be lost`
			);
		} else if (resolved.reason === 'not_constructible') {
			throw_if_not_constructible(tr, resolved.node_type!);
		}
		return false;
	}
	const { node, array_path, index, node_type: target_node_type } = resolved;
	const text_path = tr.selection.path;
	if (!is_selection_collapsed(tr.selection)) tr.delete_selection();

	const [left_text, right_text] = split_text(
		tr.get(text_path),
		(tr.selection as { anchor_offset: number }).anchor_offset
	);
	// Each attachment occurrence belongs to exactly one range after the split
	const used_attachment_ids = new Set(
		[...left_text.marks, ...left_text.annotations].map((range) => range.node_id)
	);
	for (const range of [...right_text.marks, ...right_text.annotations]) {
		if (used_attachment_ids.has(range.node_id))
			range.node_id = tr.build(range.node_id, tr.doc.nodes);
		else used_attachment_ids.add(range.node_id);
	}
	tr.set([node.id, 'content'], left_text);

	tr.set_selection({
		type: 'node',
		path: array_path,
		anchor_offset: index + 1,
		focus_offset: index + 1
	});
	return insert_node_of_type(tr, target_node_type, right_text);
}

/**
 * Join the text node at the caret into its preceding text node. An empty
 * text node without a text predecessor is deleted instead.
 */
export function join_text_node(tr: Transaction): boolean {
	const target = get_text_node_in_array(tr);
	if (!target) return false;
	const { node, array_path, index } = target;
	const predecessor = index > 0 ? tr.get([...array_path, index - 1]) : null;
	const can_join = !!predecessor && tr.kind(predecessor) === 'text';
	if (!can_join && node.content.content !== '') return false;
	// Checked before the merge: a refused deletion after it would leave the
	// text duplicated
	if (!tr.fits(array_path, tr.get(array_path).nodes.length - 1)) return false;

	if (can_join) tr.set([predecessor.id, 'content'], join_text(predecessor.content, node.content));
	tr.set_selection({
		type: 'node',
		path: array_path,
		anchor_offset: index,
		focus_offset: index + 1
	});
	tr.delete_selection();
	if (can_join) {
		const caret = get_char_length(predecessor.content.content);
		tr.set_selection({
			type: 'text',
			path: [...array_path, index - 1, 'content'],
			anchor_offset: caret,
			focus_offset: caret
		});
	}
	return true;
}

/**
 * Insert the default node type of the node array at a collapsed node caret,
 * through `insert_node_of_type`. Returns false when the array has no
 * default node type or no room.
 */
export function insert_default_node(tr: Transaction): boolean {
	const selection = tr.selection;
	if (selection?.type !== 'node' || !is_selection_collapsed(selection)) return false;
	const owner = tr.get(selection.path.slice(0, -1));
	const default_type = get_default_node_type(
		tr.schema[owner.type].properties[String(selection.path.at(-1))] as
			NodeProperty | NodeArrayProperty
	);
	if (!default_type) {
		console.warn(
			'Cannot determine default node type for insert_default_node - no default_node_type and multiple node_types'
		);
		return false;
	}
	// A full array (max_items) has no room, so the inserter does not run
	return insert_node_of_type(tr, default_type);
}

/**
 * Prepares typing at a collapsed node caret: inserts a node of the array's
 * default type and puts the text caret at the start of its first text
 * property (a text node's content, or e.g. a card's title). Returns false
 * when no such node fits there, or it has no text property to type into;
 * the transaction is then unusable and must be discarded.
 */
export function type_into_new_node(tr: Transaction): boolean {
	const selection = tr.selection;
	if (selection?.type !== 'node' || !is_selection_collapsed(selection)) return false;
	const owner = tr.get(selection.path.slice(0, -1));
	const definition = tr.schema[owner.type]?.properties[String(selection.path.at(-1))];
	const default_type = definition && get_default_node_type(definition as NodeArrayProperty);
	if (!default_type || !is_node_type_insertable(tr.schema, tr.config, default_type)) return false;
	if (!insert_default_node(tr)) return false;
	if (tr.selection?.type === 'text') return true;
	if (tr.selection?.type !== 'node') return false;
	// The inserter selects the new node, or leaves the caret right after it
	const index = get_selection_range(tr.selection)!.end_offset - 1;
	const node_path = [...tr.selection.path, index];
	const node = tr.get(node_path);
	const text_property = Object.entries(tr.schema[node?.type]?.properties ?? {}).find(
		([, property]) => (property as { type: string }).type === 'text'
	)?.[0];
	if (!text_property) return false;
	tr.set_selection({
		type: 'text',
		path: [...node_path, text_property],
		anchor_offset: 0,
		focus_offset: 0
	});
	return true;
}

/**
 * Whether the current node selection can take `count` new nodes in place of
 * the selected ones: the selection is a node selection and the array's net
 * length fits its `min_items` / `max_items`.
 */
export function can_insert_nodes(tr: Transaction, count = 1): boolean {
	const selection = tr.selection;
	if (selection?.type !== 'node') return false;
	const { start_offset, end_offset } = get_selection_range(selection)!;
	const nodes = tr.get(selection.path)?.nodes;
	if (!Array.isArray(nodes)) return false;
	return tr.fits(selection.path, nodes.length - (end_offset - start_offset) + count);
}

function throw_if_not_constructible(tr: Transaction, node_type: string): void {
	const error = get_default_construction_error(tr.schema, node_type);
	if (error) {
		throw new Error(
			`Cannot insert node type '${node_type}' from schema defaults (${error}). Define config.inserters['${node_type}'].`
		);
	}
}

/**
 * Insert a node of `node_type` at the current node selection, replacing the
 * selected nodes. A custom inserter in `config.inserters[node_type]` always
 * wins and is called with `(tr, content?)`. Without one, the node is built
 * from schema defaults: a text node gets `content` (if given) and the text
 * caret at its start; any other node is left selected.
 *
 * Returns false without any change when the selection is not a node
 * selection, the array does not allow the type, or has no room for another
 * node (`max_items`), when a custom inserter returns false, or when
 * `content` is given for a non-text node built from defaults (it would be
 * lost).
 *
 * @throws {Error} Before any change, when there is no custom inserter and
 *   schema defaults can't build a valid node of the type
 */
export function insert_node_of_type(
	tr: Transaction,
	node_type: string,
	content?: DocumentNode[string]
): boolean {
	if (!can_insert_nodes(tr)) return false;
	const array_path = tr.selection.path;
	const node_types = tr.inspect(array_path)?.node_types;
	if (Array.isArray(node_types) && !node_types.includes(node_type)) return false;

	const custom_inserter = tr.config?.inserters?.[node_type];
	if (typeof custom_inserter === 'function') return custom_inserter(tr, content) !== false;

	throw_if_not_constructible(tr, node_type);
	const is_text = tr.schema[node_type].kind === 'text';
	if (!is_text && content !== undefined) return false;

	const node: DocumentNode = { id: tr.generate_id(), type: node_type };
	if (is_text && content !== undefined) node.content = content;
	tr.create(node);
	// Room was checked above, so the insert is not refused
	if (tr.insert_nodes([node.id]) === false) return false;
	if (is_text) {
		const index = get_selection_range(tr.selection)!.start_offset;
		tr.set_selection({
			type: 'text',
			path: [...array_path, index, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		});
	}
	return true;
}

/** Anything that can inspect paths, such as a Session or a Transaction. */
type PathInspector = { inspect(path: DocumentPath): Inspection };

/**
 * The node array entries a selection path passes through, outermost first:
 * each node array on the path with the index of its entry. The selection's
 * own node array (for a node selection) is not an entry, and single-node
 * references between arrays add none.
 */
function get_node_array_entries(
	target: PathInspector,
	selection: Selection | null | undefined
): { path: DocumentPath; index: number }[] {
	if (!selection) return [];
	const entries: { path: DocumentPath; index: number }[] = [];
	// Single-node references can sit between arrays, so look for indexes
	for (let position = 1; position < selection.path.length; position++) {
		const index = selection.path[position];
		if (typeof index !== 'number') continue;
		const path = selection.path.slice(0, position);
		if (target.inspect(path).type !== 'node_array') continue;
		entries.push({ path, index });
	}
	return entries;
}

function node_caret(path: DocumentPath, offset: number): NodeSelection {
	return { type: 'node', path, anchor_offset: offset, focus_offset: offset };
}

/**
 * The node caret right after the outermost node array entry on the
 * selection path: after the list for a caret in one of its items, after the
 * story for a caret in its title or one of its buttons. Null when the
 * selection lies in no node array entry, e.g. a node caret between
 * top-level nodes. This is where `exit_break` inserts.
 */
export function get_exit_break_caret(
	target: PathInspector,
	selection: Selection | null | undefined
): NodeSelection | null {
	const outermost = get_node_array_entries(target, selection)[0];
	return outermost ? node_caret(outermost.path, outermost.index + 1) : null;
}

/**
 * The node caret right before the innermost node array entry on the
 * selection path, the mirror of `Session.get_next_node_insert_caret`:
 * before the paragraph holding the caret, before the story whose title
 * holds it, before the list item it is in. Null when the selection lies in
 * no node array entry. This is where `insert_default_node_before` inserts.
 */
export function get_node_insert_caret_before(
	target: PathInspector,
	selection: Selection | null | undefined
): NodeSelection | null {
	const innermost = get_node_array_entries(target, selection).at(-1);
	return innermost ? node_caret(innermost.path, innermost.index) : null;
}

/**
 * Insert the default node type of the array at `caret` through
 * `insert_node_of_type`. A refused insert (no default node type, a full
 * array, an inserter returning false) returns false and leaves the
 * selection where it was.
 */
function insert_default_node_at(tr: Transaction, caret: NodeSelection, label: string): boolean {
	const owner = tr.get(caret.path.slice(0, -1));
	const default_type = get_default_node_type(
		tr.schema[owner.type].properties[String(caret.path.at(-1))] as NodeProperty | NodeArrayProperty
	);
	if (!default_type) {
		console.warn(
			`Cannot determine default node type for ${label} - no default_node_type and multiple node_types`
		);
		return false;
	}
	// A full array (max_items) has no room, so the selection is not moved
	if (!tr.fits(caret.path, tr.get(caret.path).nodes.length + 1)) return false;
	const selection_before = tr.selection;
	tr.set_selection(caret);
	if (insert_node_of_type(tr, default_type)) return true;
	tr.selection = selection_before;
	return false;
}

/**
 * Leave nested content: insert the default node type of the outermost node
 * array on the selection path right after the node holding the selection
 * there (see `get_exit_break_caret`), and move the caret into it. Text is
 * neither split nor deleted. Returns false when there is nothing to leave,
 * the array has no default node type or no room.
 */
export function exit_break(tr: Transaction): boolean {
	const caret = get_exit_break_caret(tr, tr.selection);
	if (!caret) return false;
	return insert_default_node_at(tr, caret, 'exit_break');
}

/**
 * Insert the default node type of the node array before the node that owns
 * the text selection: before a paragraph in page.body, before a story whose
 * title holds the caret, before a list item. Unlike break_text_node, nothing
 * is split or deleted: the node keeps its content, type and identity.
 * Returns false for other selections, without a default node type or room.
 */
export function insert_default_node_before(tr: Transaction): boolean {
	if (tr.selection?.type !== 'text') return false;
	const caret = get_node_insert_caret_before(tr, tr.selection);
	if (!caret) return false;
	return insert_default_node_at(tr, caret, 'insert_default_node_before');
}
