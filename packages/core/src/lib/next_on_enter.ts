import { get_char_length, get_selection_range, is_selection_collapsed } from './utils.js';
import { get_default_node_type, is_node_type_insertable } from './doc_utils.js';
import { insert_node_of_type, split_text_at } from './transforms.js';
import type Transaction from './Transaction.js';
import type {
	DocumentNode,
	DocumentPath,
	DocumentSchema,
	NodeArrayProperty,
	Selection,
	TextSelection
} from './types.js';

/** What the Enter rules read: a transaction, or a session before it makes one. */
type EnterReader = {
	selection: Selection | null;
	schema: Transaction['schema'];
	config?: Transaction['config'] | null;
	get: Transaction['get'];
	inspect: Transaction['inspect'];
};

/**
 * What Enter does under `config.next_on_enter`, worked out before anything
 * changes:
 *
 * - `exit`: the empty last node of a nested array moves out, right after
 *   the node holding the array, when that node's type is in the map
 * - `convert`: an empty node of a continuing type (one mapped to itself)
 *   becomes the array's default type in place
 * - `before`: at the start of a filled node, a new node of the mapped type
 *   goes before it and the caret stays with the text
 * - `after`: anywhere else, the text after the caret moves into a new node
 *   of the mapped type after it
 * - `gap`: at a node caret right after a listed node, a new node of the
 *   mapped type goes there, as if Enter was pressed at that node's end
 * - `field`: at the end of a listed field (`'accordion_item.question':
 *   'answer'`), the caret moves on to the field it maps to: the start of
 *   a text, or the first line of a node array (a new one at the top
 *   unless the first line is empty)
 * - `next`: the empty last line of the array a field maps to (the
 *   answer) leaves it for a new node of the type the owner maps to (the
 *   next accordion item); the line goes unless it is the only one
 */
export type EnterPlan =
	| {
			action: 'exit';
			array_path: DocumentPath;
			index: number;
			outer_path: DocumentPath;
			outer_index: number;
			property: string;
	  }
	| { action: 'convert'; array_path: DocumentPath; index: number; node_type: string }
	| { action: 'field'; node_path: DocumentPath; property: string }
	| {
			action: 'next';
			array_path: DocumentPath;
			index: number;
			outer_path: DocumentPath;
			outer_index: number;
			node_type: string;
			remove: boolean;
	  }
	| {
			action: 'before' | 'after' | 'gap';
			array_path: DocumentPath;
			index: number;
			node_type: string;
	  };

/** The first text property of a node type, in schema order. */
export function get_first_text_property(
	schema: DocumentSchema,
	node_type: string
): string | undefined {
	return Object.entries(schema[node_type]?.properties ?? {}).find(
		([, property]) => (property as { type: string }).type === 'text'
	)?.[0];
}

/**
 * Whether a node holds nothing a person wrote: every text is empty and
 * every node it holds is empty too. Other values (a colour, a layout, an
 * open flag) don't count as content.
 */
export function is_node_empty(
	reader: Pick<EnterReader, 'schema' | 'get'>,
	node: DocumentNode
): boolean {
	const properties = reader.schema[node.type]?.properties ?? {};
	for (const [name, definition] of Object.entries(properties)) {
		const value = node[name];
		if (definition.type === 'text') {
			if (value?.content) return false;
		} else if (definition.type === 'node_array') {
			for (const id of value?.nodes ?? []) {
				if (!is_node_empty(reader, reader.get([id]))) return false;
			}
		} else if (definition.type === 'node' && value) {
			if (!is_node_empty(reader, reader.get([value]))) return false;
		}
	}
	return true;
}

/** Whether the node array at `array_path` takes a node of `node_type` that can be built. */
function accepts(reader: EnterReader, array_path: DocumentPath, node_type: string): boolean {
	const node_types = reader.inspect(array_path)?.node_types;
	if (Array.isArray(node_types) && !node_types.includes(node_type)) return false;
	return is_node_type_insertable(reader.schema, reader.config ?? {}, node_type);
}

/** The default node type of the node array at `array_path`. */
function default_type_of(reader: EnterReader, array_path: DocumentPath): string | undefined {
	const owner = reader.get(array_path.slice(0, -1));
	const definition = reader.schema[owner.type].properties[String(array_path.at(-1))];
	return get_default_node_type(definition as NodeArrayProperty) ?? undefined;
}

/**
 * The text caret's node when it sits in the node's first text property and
 * the node sits in a node array: the only place the Enter rules apply.
 */
function get_caret_node(reader: EnterReader) {
	const selection = reader.selection;
	if (selection?.type !== 'text') return null;
	const property = String(selection.path.at(-1));
	const node_path = selection.path.slice(0, -1);
	const index = node_path.at(-1);
	if (typeof index !== 'number') return null;
	const array_path = node_path.slice(0, -1);
	if (reader.inspect(array_path)?.type !== 'node_array') return null;
	const node: DocumentNode = reader.get(node_path);
	if (!node || get_first_text_property(reader.schema, node.type) !== property) return null;
	return { selection, node, array_path, index, property };
}

/**
 * What Enter does at the selection under `config.next_on_enter`, or null
 * when the rules don't apply and Enter keeps its other meanings. Reads
 * only. Accepts a session or a transaction.
 */
export function resolve_next_on_enter(reader: EnterReader): EnterPlan | null {
	const map = reader.config?.next_on_enter;
	if (!map) return null;
	const gap = reader.selection;
	if (gap?.type === 'node' && is_selection_collapsed(gap) && gap.anchor_offset > 0) {
		const before = reader.get([...gap.path, gap.anchor_offset - 1]);
		const node_type = before && map[before.type];
		if (!node_type || !accepts(reader, gap.path, node_type)) return null;
		return { action: 'gap', array_path: gap.path, index: gap.anchor_offset, node_type };
	}
	const field = resolve_field(reader, map);
	if (field) return field;
	const caret = get_caret_node(reader);
	if (!caret) return null;
	const { selection, node, array_path, index, property } = caret;
	const is_empty = is_selection_collapsed(selection) && is_node_empty(reader, node);

	if (is_empty) {
		// The last node of an array inside a mapped node: leave that node
		const owner_path = array_path.slice(0, -1);
		const outer_index = owner_path.at(-1);
		const outer_path = owner_path.slice(0, -1);
		const count = reader.get(array_path).nodes.length;
		const owner = reader.get(owner_path);
		if (
			index === count - 1 &&
			typeof outer_index === 'number' &&
			reader.inspect(outer_path)?.type === 'node_array' &&
			map[owner.type]
		) {
			// Entered from one of the owner's fields: on to the owner's next node
			const entered = Object.entries(map).some(
				([key, target]) => key.startsWith(`${owner.type}.`) && target === String(array_path.at(-1))
			);
			const next_type = map[owner.type];
			if (entered && accepts(reader, outer_path, next_type)) {
				if (!get_first_text_property(reader.schema, next_type)) return null;
				return {
					action: 'next',
					array_path,
					index,
					outer_path,
					outer_index,
					node_type: next_type,
					remove: count > 1
				};
			}
			if (!entered && accepts_existing(reader, outer_path, node.type)) {
				return { action: 'exit', array_path, index, outer_path, outer_index, property };
			}
		}
	}

	const node_type = map[node.type];
	if (!node_type) return null;

	if (is_empty && node_type === node.type) {
		const default_type = default_type_of(reader, array_path);
		if (
			default_type &&
			default_type !== node.type &&
			accepts(reader, array_path, default_type) &&
			get_first_text_property(reader.schema, default_type)
		) {
			return { action: 'convert', array_path, index, node_type: default_type };
		}
	}

	if (!accepts(reader, array_path, node_type)) return null;
	if (!get_first_text_property(reader.schema, node_type)) return null;
	const range = get_selection_range(selection)!;
	const length = get_char_length(reader.get(selection.path).content);
	const remaining = length - (range.end_offset - range.start_offset);
	const action = range.start_offset === 0 && remaining > 0 ? 'before' : 'after';
	return { action, array_path, index, node_type };
}

/**
 * The `field` step: a collapsed caret at the end of a text field listed
 * as `'<type>.<field>'`, moving on to another field of the same node.
 */
function resolve_field(reader: EnterReader, map: Record<string, string>): EnterPlan | null {
	const selection = reader.selection;
	if (selection?.type !== 'text' || !is_selection_collapsed(selection)) return null;
	const property = String(selection.path.at(-1));
	const node_path = selection.path.slice(0, -1);
	const node: DocumentNode = reader.get(node_path);
	const target = node && map[`${node.type}.${property}`];
	if (!target) return null;
	// An empty node of a continuing type leaves the run (Enter twice) instead
	if (map[node.type] === node.type && is_node_empty(reader, node)) return null;
	const length = get_char_length(reader.get(selection.path).content);
	if (selection.anchor_offset !== length) return null;
	const definition = reader.schema[node.type].properties[target];
	if (definition?.type === 'text') return { action: 'field', node_path, property: target };
	if (definition?.type !== 'node_array') return null;
	const array_path = [...node_path, target];
	const first_id = node[target]?.nodes?.[0];
	const first = first_id ? reader.get([first_id]) : null;
	if (first && is_node_empty(reader, first) && get_first_text_property(reader.schema, first.type)) {
		return { action: 'field', node_path, property: target };
	}
	const default_type = default_type_of(reader, array_path);
	if (
		!default_type ||
		!accepts(reader, array_path, default_type) ||
		!get_first_text_property(reader.schema, default_type)
	) {
		return null;
	}
	return { action: 'field', node_path, property: target };
}

/** Whether the node array takes an existing node of `node_type`. */
function accepts_existing(reader: EnterReader, array_path: DocumentPath, node_type: string) {
	const node_types = reader.inspect(array_path)?.node_types;
	return !Array.isArray(node_types) || node_types.includes(node_type);
}

/** Puts the text caret at the start of the first text property of the node at `node_path`. */
function caret_into(tr: Transaction, node_path: DocumentPath, offset = 0) {
	const node = tr.get(node_path);
	const property = get_first_text_property(tr.schema, node.type)!;
	tr.set_selection({
		type: 'text',
		path: [...node_path, property],
		anchor_offset: offset,
		focus_offset: offset
	});
}

/**
 * Inserts a node of `node_type` at `offset` in the array, the first change
 * a step makes: a refused insert (an inserter returning false) restores
 * the selection, so the transaction is left as it was.
 */
function insert_first(
	tr: Transaction,
	array_path: DocumentPath,
	offset: number,
	node_type: string
): boolean {
	const selection = tr.selection;
	tr.set_selection(node_caret(array_path, offset));
	if (insert_node_of_type(tr, node_type)) return true;
	tr.selection = selection;
	return false;
}

/** Selects the node at `index` and deletes it. */
function delete_node(tr: Transaction, array_path: DocumentPath, index: number) {
	tr.set_selection({
		type: 'node',
		path: array_path,
		anchor_offset: index,
		focus_offset: index + 1
	});
	tr.delete_selection();
}

/**
 * Enter under `config.next_on_enter` (see `resolve_next_on_enter`). Each
 * call is one transaction, so every step is its own undo step. Returns
 * false without any change where the rules don't apply or an inserter
 * refuses the new node.
 */
export function next_on_enter(tr: Transaction): boolean {
	const plan = resolve_next_on_enter(tr);
	if (!plan) return false;
	const selection = tr.selection as TextSelection;

	if (plan.action === 'field') {
		const { node_path, property } = plan;
		const definition = tr.schema[tr.get(node_path).type].properties[property];
		if (definition.type === 'text') {
			tr.set_selection(text_caret([...node_path, property], 0));
			return true;
		}
		const field_path = [...node_path, property];
		const first_id = tr.get(field_path).nodes[0];
		const first = first_id ? tr.get([first_id]) : null;
		// An empty first line takes the caret, unless it has no text to hold it
		if (!first || !is_node_empty(tr, first) || !get_first_text_property(tr.schema, first.type)) {
			const default_type = default_type_of(tr, field_path)!;
			if (!insert_first(tr, field_path, 0, default_type)) return false;
		}
		caret_into(tr, [...field_path, 0]);
		return true;
	}

	if (plan.action === 'next') {
		if (!insert_first(tr, plan.outer_path, plan.outer_index + 1, plan.node_type)) return false;
		if (plan.remove) delete_node(tr, plan.array_path, plan.index);
		caret_into(tr, [...plan.outer_path, plan.outer_index + 1]);
		return true;
	}

	const { array_path, index } = plan;

	if (plan.action === 'gap') {
		if (!insert_first(tr, array_path, index, plan.node_type)) return false;
		if (get_first_text_property(tr.schema, plan.node_type)) caret_into(tr, [...array_path, index]);
		return true;
	}

	if (plan.action === 'exit') {
		const node_id = tr.get(array_path).nodes[index];
		// Referenced from outside first, so removing it from the array
		// doesn't delete it
		tr.set_selection(node_caret(plan.outer_path, plan.outer_index + 1));
		tr.insert_nodes([node_id]);
		delete_node(tr, array_path, index);
		caret_into(tr, [...plan.outer_path, plan.outer_index + 1]);
		return true;
	}

	if (plan.action === 'convert') {
		// The new node goes in first, then the empty one goes
		if (!insert_first(tr, array_path, index + 1, plan.node_type)) return false;
		delete_node(tr, array_path, index);
		caret_into(tr, [...array_path, index]);
		return true;
	}

	const new_index = plan.action === 'before' ? index : index + 1;
	if (!insert_first(tr, array_path, new_index, plan.node_type)) return false;
	// The node with the caret, where it is now
	const node_index = plan.action === 'before' ? index + 1 : index;
	const text_path = [...array_path, node_index, String(selection.path.at(-1))];
	const { start_offset, end_offset } = get_selection_range(selection)!;
	if (end_offset > start_offset) {
		tr.set_selection({ ...selection, path: text_path });
		tr.delete_selection();
	}

	if (plan.action === 'before') {
		tr.set_selection(text_caret(text_path, 0));
		return true;
	}

	const [left_text, right_text] = split_text_at(tr, text_path, start_offset);
	const new_path = [...array_path, new_index];
	// The right half goes into the new node while the old one still holds
	// its attachments
	if (right_text.content) {
		const property = get_first_text_property(tr.schema, plan.node_type)!;
		tr.set([...new_path, property], right_text);
	}
	tr.set(text_path, left_text);
	caret_into(tr, new_path);
	return true;
}

/**
 * Backspace at the start of a node of a continuing type (one that
 * `config.next_on_enter` maps to itself) turns it into the array's default
 * type and keeps its text, the way Enter in an empty one does. What the
 * node holds in its arrays (an accordion item's answer) moves out after
 * it, so nothing is lost; where the array doesn't take those nodes, or
 * another text field of the node has text, the conversion doesn't happen.
 * Returns false without any change where it doesn't apply or an inserter
 * refuses the new node.
 */
export function backspace_to_default(tr: Transaction): boolean {
	const map = tr.config?.next_on_enter;
	if (!map) return false;
	const caret = get_caret_node(tr);
	if (!caret) return false;
	const { selection, node, array_path, index, property } = caret;
	if (!is_selection_collapsed(selection) || selection.anchor_offset !== 0) return false;
	if (map[node.type] !== node.type) return false;
	const default_type = default_type_of(tr, array_path);
	if (!default_type || default_type === node.type || !accepts(tr, array_path, default_type)) {
		return false;
	}
	const default_property = get_first_text_property(tr.schema, default_type);
	if (!default_property) return false;

	const children: string[] = [];
	for (const [name, definition] of Object.entries(tr.schema[node.type].properties)) {
		// The new node holds one text only
		if (definition.type === 'text' && name !== property && node[name]?.content) return false;
		if (definition.type !== 'node_array') continue;
		for (const id of node[name]?.nodes ?? []) {
			if (!is_node_empty(tr, tr.get([id]))) children.push(id);
		}
	}
	for (const id of children) {
		if (!accepts_existing(tr, array_path, tr.get([id]).type)) return false;
	}

	// The new node goes in before the old one and takes its text while the
	// old one still references the text's attachments; then the children
	// move out after it, and the old node goes
	if (!insert_first(tr, array_path, index, default_type)) return false;
	const new_path = [...array_path, index];
	const text = node[property];
	if (text?.content) tr.set([...new_path, default_property], text);
	if (children.length > 0) {
		tr.set_selection(node_caret(array_path, index + 2));
		tr.insert_nodes(children);
	}
	delete_node(tr, array_path, index + 1);
	caret_into(tr, new_path);
	return true;
}

function text_caret(path: DocumentPath, offset: number): TextSelection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

function node_caret(path: DocumentPath, offset: number) {
	return { type: 'node' as const, path, anchor_offset: offset, focus_offset: offset };
}
