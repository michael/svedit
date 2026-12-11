import { property_type, resolve, inspect, validate_selection } from './doc_utils.js';
import {
	char_to_utf16_offset,
	get_char_length,
	is_complex_text,
	utf16_to_char_offset
} from './utils.js';
import type {
	Document,
	DocumentOperation,
	DocumentPath,
	DocumentSchema,
	NodeId,
	Selection
} from './types.js';

// Selection rebasing for ops that did not come from a local transaction
// (ingest). Pure functions over (schema, old doc, new doc, ops, selection):
// no session state is read or written.
//
// A selection path is re-resolved by the node ids it passed through, not by
// its indices: each step into a node array is recorded as the node id and
// its occurrence among equal ids (the scheme of the bindings' item keys,
// `id:occurrence`), and found again in the new document. So a block
// inserted, deleted or moved above the caret leaves the caret on its block.

const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

type Step =
	| { property: string; kind: 'node'; id: NodeId }
	| {
			property: string;
			kind: 'node_array';
			id: NodeId;
			occurrence: number;
			index: number;
			segment: string | number;
	  };

type Chain = { root: NodeId; steps: Step[]; owner: NodeId; property: string };

function is_index_segment(segment: unknown): boolean {
	return typeof segment === 'number' || (typeof segment === 'string' && /^\d+$/.test(segment));
}

/** The position of the `occurrence`-th `id` in `ids`, or -1. */
function find_occurrence(ids: readonly NodeId[], id: NodeId, occurrence: number): number {
	let seen = 0;
	for (let index = 0; index < ids.length; index++) {
		if (ids[index] !== id) continue;
		if (seen === occurrence) return index;
		seen++;
	}
	return -1;
}

/** How many times `ids[index]` occurs before `index`. */
function occurrence_at(ids: readonly NodeId[], index: number): number {
	let occurrence = 0;
	for (let i = 0; i < index; i++) if (ids[i] === ids[index]) occurrence++;
	return occurrence;
}

/**
 * Records the node ids (and occurrences) a selection path passes through
 * in `doc`. Returns null for paths that do not resolve, or that leave the
 * node and node array structure (ranges, raw `nodes` arrays).
 */
function read_chain(schema: DocumentSchema, doc: Document, path: DocumentPath): Chain | null {
	const root = path[0];
	if (typeof root !== 'string' || !doc.nodes[root] || path.length < 2) return null;
	const steps: Step[] = [];
	let node = doc.nodes[root];
	let index = 1;
	while (index < path.length - 1) {
		const property = path[index];
		if (typeof property !== 'string') return null;
		const type = property_type(schema, node.type, property);
		if (type === 'node') {
			const id = node[property];
			if (typeof id !== 'string' || !doc.nodes[id]) return null;
			steps.push({ property, kind: 'node', id });
			node = doc.nodes[id];
			index += 1;
		} else if (type === 'node_array') {
			const segment = path[index + 1];
			if (!is_index_segment(segment)) return null;
			const ids: NodeId[] | undefined = node[property]?.nodes;
			const position = Number(segment);
			const id = ids?.[position];
			if (typeof id !== 'string' || !doc.nodes[id]) return null;
			steps.push({
				property,
				kind: 'node_array',
				id,
				occurrence: occurrence_at(ids!, position),
				index: position,
				segment: segment as string | number
			});
			node = doc.nodes[id];
			index += 2;
		} else {
			return null;
		}
	}
	const property = path[path.length - 1];
	if (index !== path.length - 1 || typeof property !== 'string') return null;
	return { root, steps, owner: node.id, property };
}

/**
 * Follows a chain in `doc`: the same root, the same ids through `node`
 * properties, and the same id and occurrence in every node array. Returns
 * the path in `doc`, or null when a step is gone. Unchanged indices keep
 * their original path segment.
 */
function follow_chain(doc: Document, old_doc: Document, chain: Chain): DocumentPath | null {
	let node = doc.nodes[chain.root];
	if (!node) return null;
	const path: DocumentPath = [chain.root];
	let parent_id = chain.root;
	for (const step of chain.steps) {
		if (step.kind === 'node') {
			if (node[step.property] !== step.id) return null;
			path.push(step.property);
		} else {
			// An untouched parent keeps its arrays, so the index stands
			const unchanged = doc.nodes[parent_id] === old_doc.nodes[parent_id];
			const ids: NodeId[] | undefined = node[step.property]?.nodes;
			const index = unchanged
				? step.index
				: Array.isArray(ids)
					? find_occurrence(ids, step.id, step.occurrence)
					: -1;
			if (index < 0) return null;
			path.push(step.property, index === step.index ? step.segment : index);
		}
		node = doc.nodes[step.id];
		if (!node) return null;
		parent_id = step.id;
	}
	path.push(chain.property);
	return path;
}

/**
 * Re-resolves a path from `old_doc` in `new_doc` by the node ids (and
 * occurrences among equal ids) it passes through. A `node` property must
 * still point to the same id. Returns null when a step is gone or the path
 * does not resolve in `old_doc`.
 */
export function rebase_path(
	schema: DocumentSchema,
	old_doc: Document,
	new_doc: Document,
	path: DocumentPath
): DocumentPath | null {
	try {
		const chain = read_chain(schema, old_doc, path);
		return chain ? follow_chain(new_doc, old_doc, chain) : null;
	} catch {
		return null;
	}
}

// ===== Text offsets =====

function graphemes(str: string): string[] {
	return is_complex_text(str)
		? Array.from(SEGMENTER.segment(str), (segment) => segment.segment)
		: str.split('');
}

/**
 * A grapheme offset for a UTF-16 offset; an offset inside a cluster moves
 * to the end of that cluster, so a caret next to a mark that merged into
 * its cluster stays after it.
 */
function char_offset_up(str: string, utf16_offset: number): number {
	const offset = utf16_to_char_offset(str, utf16_offset);
	return char_to_utf16_offset(str, offset) < utf16_offset ? offset + 1 : offset;
}

/**
 * Maps grapheme offsets across a splice of `before` (`delete_count`
 * graphemes at `start` replaced by `text`). Offsets at or before the start
 * stay (a foreign insert at the caret lands after it), offsets after the
 * deleted span shift by the change, offsets inside it collapse to its
 * start. The transform runs in UTF-16 code units and is mapped back
 * through the new content, so clusters that merge across the splice edges
 * (a combining mark, a Thai vowel sign, half of a flag) do not shift the
 * caret.
 */
export function map_offsets_through_splice(
	before: string,
	start: number,
	delete_count: number,
	text: string,
	offsets: readonly number[]
): { content: string; offsets: number[] } {
	const unit_start = char_to_utf16_offset(before, start);
	const unit_end = char_to_utf16_offset(before, start + delete_count);
	const content = before.slice(0, unit_start) + text + before.slice(unit_end);
	const shift = text.length - (unit_end - unit_start);
	return {
		content,
		offsets: offsets.map((offset) => {
			const unit = char_to_utf16_offset(before, offset);
			const mapped = unit <= unit_start ? unit : unit >= unit_end ? unit + shift : unit_start;
			return char_offset_up(content, mapped);
		})
	};
}

/**
 * Maps grapheme offsets across a whole-value change from `before` to
 * `after` by their common grapheme prefix and suffix: offsets in the
 * prefix stay, offsets in the suffix shift by the length change, offsets
 * inside the changed span collapse to its start.
 */
export function map_offsets_through_diff(
	before: string,
	after: string,
	offsets: readonly number[]
): number[] {
	if (before === after) return [...offsets];
	const old_chars = graphemes(before);
	const new_chars = graphemes(after);
	const limit = Math.min(old_chars.length, new_chars.length);
	let prefix = 0;
	while (prefix < limit && old_chars[prefix] === new_chars[prefix]) prefix++;
	let suffix = 0;
	while (
		suffix < limit - prefix &&
		old_chars[old_chars.length - 1 - suffix] === new_chars[new_chars.length - 1 - suffix]
	) {
		suffix++;
	}
	const delta = new_chars.length - old_chars.length;
	return offsets.map((offset) => {
		if (offset <= prefix) return offset;
		if (offset >= old_chars.length - suffix) return offset + delta;
		return prefix;
	});
}

/**
 * Maps text offsets on `owner.property` across ops: splices by their
 * position, whole-value sets and recreations by a grapheme diff. Whatever
 * the ops do not explain (they are not checked here) is diffed against the
 * final content.
 */
function map_text_offsets(
	old_content: string,
	new_content: string,
	ops: readonly DocumentOperation[],
	owner: NodeId,
	property: string,
	offsets: number[]
): number[] {
	let current = old_content;
	for (const op of ops) {
		const [type, target] = op;
		if (type === 'splice' && target?.[0] === owner && target?.[1] === property) {
			const length = get_char_length(current);
			const start = Math.min(Math.max(0, Number(op[2]) || 0), length);
			const delete_count = Math.min(Math.max(0, Number(op[3]) || 0), length - start);
			const text = typeof op[4] === 'string' ? op[4] : '';
			const mapped = map_offsets_through_splice(current, start, delete_count, text, offsets);
			current = mapped.content;
			offsets = mapped.offsets;
		} else if (type === 'set' && target?.[0] === owner && target?.[1] === property) {
			const next = op[2]?.content;
			if (typeof next === 'string') {
				offsets = map_offsets_through_diff(current, next, offsets);
				current = next;
			}
		} else if (type === 'create' && target?.id === owner) {
			const next = target[property]?.content;
			if (typeof next === 'string') {
				offsets = map_offsets_through_diff(current, next, offsets);
				current = next;
			}
		}
	}
	if (current !== new_content) offsets = map_offsets_through_diff(current, new_content, offsets);
	const length = get_char_length(new_content);
	return offsets.map((offset) => Math.max(0, Math.min(offset, length)));
}

// ===== Node offsets =====

function item_keys(ids: readonly NodeId[]): string[] {
	const counts = new Map<NodeId, number>();
	return ids.map((id) => {
		const occurrence = counts.get(id) ?? 0;
		counts.set(id, occurrence + 1);
		return `${id}:${occurrence}`;
	});
}

function arrays_equal(a: readonly NodeId[], b: readonly NodeId[]): boolean {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
	return true;
}

/**
 * Maps node selection offsets by the items they cover. A range follows its
 * surviving items (new start at the first, end after the last; a foreign
 * insert between them is absorbed, as in text). A gap caret, or a range
 * whose items are all gone, is anchored to the first surviving item at or
 * after it, else after the last surviving item before it.
 */
function map_node_offsets(
	old_ids: readonly NodeId[],
	new_ids: readonly NodeId[],
	anchor_offset: number,
	focus_offset: number
): [number, number] {
	if (arrays_equal(old_ids, new_ids)) return [anchor_offset, focus_offset];
	const old_keys = item_keys(old_ids);
	const new_index = new Map<string, number>();
	item_keys(new_ids).forEach((key, index) => new_index.set(key, index));

	const map_gap = (offset: number): number => {
		for (let index = offset; index < old_keys.length; index++) {
			const mapped = new_index.get(old_keys[index]);
			if (mapped !== undefined) return mapped;
		}
		for (let index = Math.min(offset, old_keys.length) - 1; index >= 0; index--) {
			const mapped = new_index.get(old_keys[index]);
			if (mapped !== undefined) return mapped + 1;
		}
		return 0;
	};

	const start = Math.min(anchor_offset, focus_offset);
	const end = Math.max(anchor_offset, focus_offset);
	let new_start = Infinity;
	let new_end = -Infinity;
	for (let index = start; index < end && index < old_keys.length; index++) {
		const mapped = new_index.get(old_keys[index]);
		if (mapped === undefined) continue;
		new_start = Math.min(new_start, mapped);
		new_end = Math.max(new_end, mapped + 1);
	}
	if (new_start === Infinity) {
		const gap = map_gap(start);
		return [gap, gap];
	}
	return anchor_offset <= focus_offset ? [new_start, new_end] : [new_end, new_start];
}

// ===== Selections =====

function paths_same(a: DocumentPath, b: DocumentPath): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
	return true;
}

/**
 * Maps a selection from `old_doc` to `new_doc`, which `ops` turned the
 * one into the other (ops from outside the session, for example a peer or
 * an agent).
 *
 * - The path follows the node ids it passes through (see `rebase_path`).
 * - Text offsets follow splices on the selected property, and whole-value
 *   sets by a grapheme diff; then they are clamped.
 * - Node offsets follow the items they cover.
 * - Returns null when the owner node, or any node on the way to it, is
 *   gone, or when the result does not validate against `new_doc`.
 * - Returns the same object when nothing changed.
 */
export function rebase_selection(
	schema: DocumentSchema,
	old_doc: Document,
	new_doc: Document,
	ops: readonly DocumentOperation[],
	selection: Selection | null
): Selection | null {
	if (!selection) return null;
	if (old_doc === new_doc) return selection;
	let next: Selection;
	try {
		const chain = read_chain(schema, old_doc, selection.path);
		if (!chain) return null;
		const path = follow_chain(new_doc, old_doc, chain);
		if (!path) return null;
		const old_owner = old_doc.nodes[chain.owner];
		const new_owner = new_doc.nodes[chain.owner];
		if (selection.type === 'property') {
			next = paths_same(path, selection.path) ? selection : { ...selection, path };
		} else {
			let anchor_offset = selection.anchor_offset;
			let focus_offset = selection.focus_offset;
			const old_value = old_owner[chain.property];
			const new_value = new_owner[chain.property];
			if (old_value !== new_value) {
				if (selection.type === 'text') {
					if (typeof new_value?.content !== 'string') return null;
					[anchor_offset, focus_offset] = map_text_offsets(
						typeof old_value?.content === 'string' ? old_value.content : '',
						new_value.content,
						ops,
						chain.owner,
						chain.property,
						[anchor_offset, focus_offset]
					);
				} else {
					if (!Array.isArray(new_value?.nodes)) return null;
					[anchor_offset, focus_offset] = map_node_offsets(
						Array.isArray(old_value?.nodes) ? old_value.nodes : [],
						new_value.nodes,
						anchor_offset,
						focus_offset
					);
				}
			}
			next =
				paths_same(path, selection.path) &&
				anchor_offset === selection.anchor_offset &&
				focus_offset === selection.focus_offset
					? selection
					: { ...selection, path, anchor_offset, focus_offset };
		}
		const lookup = (id: NodeId) => new_doc.nodes[id];
		validate_selection(next, {
			get: (p) => resolve(schema, p, lookup),
			inspect: (p) => inspect(schema, p, lookup)
		});
	} catch {
		return null;
	}
	return next;
}
