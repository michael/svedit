import type {
	Attachment,
	Mark,
	Text,
	SelectionRange,
	Selection,
	DocumentSchema,
	DocumentNode,
	DocumentPath,
	NameSource,
	NodeId
} from './types.js';

const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

// Every code unit below U+0300 is a grapheme of its own, except CR (CRLF is
// one grapheme). Strings without such characters skip Intl.Segmenter.
const COMPLEX_TEXT = /\r|[\u0300-\uffff]/;

/**
 * Whether grapheme offsets in a string can differ from UTF-16 offsets, and
 * so whether grapheme clusters can merge when text is inserted or removed.
 */
export function is_complex_text(str: string): boolean {
	return COMPLEX_TEXT.test(str);
}

/** The grapheme clusters of a string, in order. */
export function graphemes(str: string): string[] {
	return COMPLEX_TEXT.test(str)
		? Array.from(SEGMENTER.segment(str), (segment) => segment.segment)
		: str.split('');
}

/**
 * Detect if the virtual keyboard is likely visible.
 *
 * The visual viewport shrinks below the layout viewport when a virtual
 * keyboard opens. The tolerance absorbs fractional viewport heights on
 * desktop browsers with HiDPI scaling.
 */
export function is_virtual_keyboard_active(): boolean {
	if (typeof window === 'undefined' || !is_mobile_browser() || !window.visualViewport) return false;
	return window.visualViewport.height < document.documentElement.clientHeight - 50;
}

/**
 * Detect if the current browser is likely on a mobile device. Uses the user
 * agent only, so touch-capable laptops are not treated as mobile browsers.
 */
export function is_mobile_browser(): boolean {
	return (
		typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent)
	);
}

/** Detect if the current browser is Chrome on desktop. */
export function is_chrome_desktop_browser(): boolean {
	if (typeof navigator === 'undefined') return false;
	const user_agent = navigator.userAgent;
	return user_agent.includes('Chrome') && !user_agent.includes('Edg') && !is_mobile_browser();
}

/**
 * Whether an event comes from a form field (an input, textarea or select),
 * such as a form an app renders inside the canvas. A form field edits itself,
 * so the editor leaves its input, composition and clipboard events alone.
 *
 * Reads the innermost target of an open shadow tree, so a field inside a web
 * component counts as well. A field in a closed shadow tree is not seen.
 */
export function is_form_field_event(event: Event): boolean {
	const target = event.composedPath()[0] ?? event.target;
	return target instanceof Element && !!target.closest('input, textarea, select');
}

/**
 * Get the length of a string in grapheme clusters, so emojis and other
 * complex Unicode sequences count as single characters.
 *
 * @example
 * get_char_length('a😀b') // Returns: 3
 */
export function get_char_length(str: string): number {
	if (!COMPLEX_TEXT.test(str)) return str.length;
	let length = 0;
	const segments = SEGMENTER.segment(str)[Symbol.iterator]();
	while (!segments.next().done) length++;
	return length;
}

/** Get the grapheme cluster at the given character position. */
export function get_char_at(str: string, index: number): string {
	return COMPLEX_TEXT.test(str) ? graphemes(str)[index] : str[index];
}

/**
 * Slice a string by grapheme cluster positions.
 *
 * @example
 * char_slice('a👋🏽b', 1, 2) // Returns: '👋🏽'
 */
export function char_slice(str: string, start: number, end?: number): string {
	if (!COMPLEX_TEXT.test(str)) return str.slice(start, end);
	return graphemes(str).slice(start, end).join('');
}

/**
 * Convert a UTF-16 code unit offset (as used by DOM selections) into a
 * grapheme cluster offset. Offsets inside a cluster snap to its start.
 */
export function utf16_to_char_offset(str: string, utf16_offset: number): number {
	if (!COMPLEX_TEXT.test(str)) return Math.max(0, Math.min(utf16_offset, str.length));
	let char_offset = 0;
	for (const { index, segment } of SEGMENTER.segment(str)) {
		if (index + segment.length > utf16_offset) break;
		char_offset++;
	}
	return char_offset;
}

/** Convert a grapheme cluster offset into a UTF-16 code unit offset. */
export function char_to_utf16_offset(str: string, char_offset: number): number {
	if (!COMPLEX_TEXT.test(str)) return Math.max(0, Math.min(char_offset, str.length));
	let utf16_offset = 0;
	let count = 0;
	for (const { segment } of SEGMENTER.segment(str)) {
		if (count++ >= char_offset) break;
		utf16_offset += segment.length;
	}
	return utf16_offset;
}

/**
 * Convert a UTF-16 code unit offset into a grapheme cluster offset, like
 * `utf16_to_char_offset`, except that an offset inside a cluster moves to
 * the end of that cluster. So a caret or range edge next to a mark that
 * merged into its cluster stays after it.
 */
export function utf16_to_char_offset_up(str: string, utf16_offset: number): number {
	const offset = utf16_to_char_offset(str, utf16_offset);
	return char_to_utf16_offset(str, offset) < utf16_offset ? offset + 1 : offset;
}

/**
 * Split a text value at a character position. Marks and annotations that
 * span the split point are divided between both parts.
 */
export function split_text(text_value: Text, at_position: number): [Text, Text] {
	const left: Text = {
		content: char_slice(text_value.content, 0, at_position),
		marks: [],
		annotations: []
	};
	const right: Text = {
		content: char_slice(text_value.content, at_position),
		marks: [],
		annotations: []
	};
	for (const key of ['marks', 'annotations'] as const) {
		for (const { start_offset, end_offset, node_id } of text_value[key] ?? []) {
			if (start_offset < at_position) {
				left[key].push({ start_offset, end_offset: Math.min(end_offset, at_position), node_id });
			}
			if (end_offset > at_position) {
				right[key].push({
					start_offset: Math.max(start_offset - at_position, 0),
					end_offset: end_offset - at_position,
					node_id
				});
			}
		}
	}
	return [left, right];
}

/**
 * Join two text values. Ranges of the second text are shifted, and a range
 * that continues the last range of the first text with the same node is merged.
 */
export function join_text(first_text: Text, second_text: Text): Text {
	const offset = get_char_length(first_text.content);
	const joined: Text = {
		content: first_text.content + second_text.content,
		marks: [],
		annotations: []
	};
	for (const key of ['marks', 'annotations'] as const) {
		const ranges = (first_text[key] ?? []).map((range) => ({ ...range }));
		for (const { start_offset, end_offset, node_id } of second_text[key] ?? []) {
			const last = ranges.at(-1);
			if (last && last.end_offset === start_offset + offset && last.node_id === node_id) {
				last.end_offset = end_offset + offset;
			} else {
				ranges.push({
					start_offset: start_offset + offset,
					end_offset: end_offset + offset,
					node_id
				});
			}
		}
		joined[key] = ranges;
	}
	return joined;
}

/**
 * Convert a snake_case string to PascalCase.
 *
 * @example
 * snake_to_pascal('list_item') // Returns: 'ListItem'
 */
export function snake_to_pascal(str: string): string {
	return str
		.split('_')
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join('');
}

export const PATH_SEPARATOR = '__';
const PATH_STRING_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PATH_INDEX_SEGMENT_RE = /^(0|[1-9]\d*)$/;
// Segments repeat across paths (node ids, property names), so they are checked once
const valid_segments = new Set<string>();

/**
 * Check whether a string can be used as a Svedit path segment (node ids and
 * schema property names). The restriction keeps serialized paths reversible,
 * valid as HTML ids, and safe as CSS anchor-name suffixes.
 */
export function is_path_string_segment_valid(segment: string): boolean {
	if (valid_segments.has(segment)) return true;
	const valid =
		typeof segment === 'string' &&
		PATH_STRING_SEGMENT_RE.test(segment) &&
		!segment.includes(PATH_SEPARATOR);
	if (valid) valid_segments.add(segment);
	return valid;
}

/** Assert that a string can be used as a Svedit path segment. */
export function assert_path_string_segment(segment: string, label = 'Path segment'): void {
	if (!is_path_string_segment_valid(segment)) {
		throw new Error(
			`${label} must start with a letter or underscore and contain only letters, numbers, underscores, or dashes. It must not contain "${PATH_SEPARATOR}".`
		);
	}
}

/**
 * Serialize a document path, preserving whether each segment is a string
 * key or an array index. The result is usable as a data attribute value,
 * HTML id, or CSS anchor-name suffix.
 *
 * @example
 * serialize_path(['page_1', 'body', 0, 'items']) // Returns: 'page_1__body__0__items'
 */
export function serialize_path(path: DocumentPath): string {
	let result = '';
	for (let index = 0; index < path.length; index++) {
		const segment = path[index];
		if (typeof segment === 'number') {
			if (!Number.isInteger(segment) || segment < 0) {
				throw new Error(`Path index must be a non-negative integer: ${segment}`);
			}
		} else {
			assert_path_string_segment(segment);
		}
		result += index === 0 ? segment : PATH_SEPARATOR + segment;
	}
	return result;
}

/**
 * Deserialize a path string produced by serialize_path.
 *
 * @example
 * deserialize_path('page_1__body__0__items') // Returns: ['page_1', 'body', 0, 'items']
 */
export function deserialize_path(serialized_path: string): DocumentPath {
	if (serialized_path === '') return [];
	return serialized_path.split(PATH_SEPARATOR).map((segment) => {
		if (segment === '') throw new Error(`Invalid serialized path: ${serialized_path}`);
		if (/^\d+$/.test(segment)) {
			if (!PATH_INDEX_SEGMENT_RE.test(segment)) {
				throw new Error(`Invalid serialized path index: ${segment}`);
			}
			return Number(segment);
		}
		assert_path_string_segment(segment, 'Serialized path segment');
		return segment;
	});
}

/**
 * The name of copy `copy` of the node `id`: the id itself for the first copy
 * in reading order, `<id>__<copy>` for the ones after it. An id never
 * contains `__` or ends with an underscore, and a property name starts with
 * a letter, so the name splits back without ambiguity and is no property's
 * name (`<id>__<property>`).
 */
export function copy_name(id: NodeId, copy: number): string {
	return copy === 0 ? id : `${id}${PATH_SEPARATOR}${copy}`;
}

/** The id a node's name belongs to: the name without its `__<copy>` suffix. */
export function copy_id(name: string): NodeId {
	const suffix = name.lastIndexOf(PATH_SEPARATOR);
	return suffix > 0 && /^\d+$/.test(name.slice(suffix + PATH_SEPARATOR.length))
		? name.slice(0, suffix)
		: name;
}

// The ordinal of an item is how many earlier items of its array hold the same
// id. Built in one pass per ids array and remembered by the array's identity,
// which holds because a document's ids arrays are never changed in place.
// Null when no id repeats, so the common case allocates nothing.
const ordinals_by_ids = new WeakMap<readonly string[], readonly number[] | null>();
function ordinals_of(ids: readonly string[]): readonly number[] | null {
	const cached = ordinals_by_ids.get(ids);
	if (cached !== undefined) return cached;
	const seen = new Map<string, number>();
	let repeated = false;
	const ordinals = ids.map((id) => {
		const ordinal = seen.get(id) ?? 0;
		seen.set(id, ordinal + 1);
		if (ordinal > 0) repeated = true;
		return ordinal;
	});
	const result = repeated ? ordinals : null;
	ordinals_by_ids.set(ids, result);
	return result;
}

/**
 * The names of the nodes of the array at `array_path`, in order (see
 * `node_key_at`). While nothing in the document is shared this is the ids
 * array itself.
 */
export function node_keys_of(doc: NameSource, array_path: DocumentPath): readonly string[] {
	const ids = (doc.get(array_path) as { nodes?: string[] } | undefined)?.nodes ?? [];
	if (!doc.shares_nodes) return ids;
	const property = String(array_path[array_path.length - 1]);
	const holder = node_key_of(doc, array_path.slice(0, -1));
	const ordinals = ordinals_of(ids);
	return ids.map((id, index) =>
		copy_name(id, doc.copy_number(holder, property, id, ordinals?.[index] ?? 0))
	);
}

/**
 * The name of the node at `index` of the array at `array_path`: its id, or
 * `<id>__<k>` when the document references the node more than once and this
 * mount is the one with k earlier copies in reading order. Undefined outside
 * the array. The name keys the node's rendering and names its anchors
 * (`node_anchor_name`). While nothing in the document is shared it is the id.
 */
export function node_key_at(
	doc: NameSource,
	array_path: DocumentPath,
	index: number
): string | undefined {
	const ids = (doc.get(array_path) as { nodes?: string[] } | undefined)?.nodes;
	if (!ids || index < 0 || index >= ids.length) return undefined;
	const id = ids[index];
	if (!doc.shares_nodes) return id;
	const property = String(array_path[array_path.length - 1]);
	const holder = node_key_of(doc, array_path.slice(0, -1));
	return copy_name(id, doc.copy_number(holder, property, id, ordinals_of(ids)?.[index] ?? 0));
}

/**
 * The mount a node path names when its last segment is not an index: a
 * `node` property's path ends in the property name, a mark or annotation
 * payload's in `'marks' | 'annotations', i, 'node_id'`. Null for the root
 * and for a path that names no mount.
 */
function mount_at(
	doc: NameSource,
	node_path: DocumentPath
): { holder_path: DocumentPath; property: string; id: NodeId; ordinal: number } | null {
	const length = node_path.length;
	const last = node_path[length - 1];
	if (length < 2 || typeof last !== 'string') return null;
	const kind = node_path[length - 3];
	if (
		last === 'node_id' &&
		length >= 5 &&
		typeof node_path[length - 2] === 'number' &&
		(kind === 'marks' || kind === 'annotations')
	) {
		const holder_path = node_path.slice(0, -4);
		const property = String(node_path[length - 4]);
		const index = node_path[length - 2] as number;
		const value = (doc.get(holder_path) as Record<string, unknown> | undefined)?.[property] as
			{ nodes?: NodeId[]; marks?: Attachment[]; annotations?: Attachment[] } | undefined;
		const id = value?.[kind]?.[index]?.node_id;
		if (typeof id !== 'string') return null;
		// The property's enumeration: its nodes, then its marks, then its annotations
		let ordinal = 0;
		for (const other of value!.nodes ?? []) if (other === id) ordinal += 1;
		const earlier =
			kind === 'marks'
				? (value!.marks ?? []).slice(0, index)
				: [...(value!.marks ?? []), ...(value!.annotations ?? []).slice(0, index)];
		for (const range of earlier) if (range.node_id === id) ordinal += 1;
		return { holder_path, property, id, ordinal };
	}
	const holder_path = node_path.slice(0, -1);
	const id = (doc.get(holder_path) as Record<string, unknown> | undefined)?.[last];
	return typeof id === 'string' ? { holder_path, property: last, id, ordinal: 0 } : null;
}

/**
 * The name of the node at `node_path`: `node_key_at` for an array item; for
 * the root, a `node` property or a mark or annotation payload, the id or
 * `<id>__<k>` by the same rule. Unique in the document, and stable while
 * nodes are inserted or removed elsewhere, which a path is not.
 */
export function node_key_of(doc: NameSource, node_path: DocumentPath): string {
	const last = node_path[node_path.length - 1];
	if (node_path.length === 1) return String(last);
	if (typeof last === 'number') {
		const key = node_key_at(doc, node_path.slice(0, -1), last);
		if (key !== undefined) return key;
	} else if (doc.shares_nodes) {
		const mount = mount_at(doc, node_path);
		if (mount) {
			const holder = node_key_of(doc, mount.holder_path);
			return copy_name(mount.id, doc.copy_number(holder, mount.property, mount.id, mount.ordinal));
		}
	}
	const node = doc.get(node_path) as { id?: string } | undefined;
	return node?.id ?? serialize_path(node_path);
}

/**
 * The name of the node the property or node array at `path` belongs to.
 * `owner` is the node a binding renders the property in, with its name and
 * path: a property directly below it takes that name without a read of the
 * document, so the indexes along the path are not read either.
 */
export function owner_name_of(
	doc: NameSource,
	path: DocumentPath,
	owner?: { key: string; path: DocumentPath }
): string {
	const prefix = owner?.path;
	if (prefix && path.length === prefix.length + 1) {
		let owned = true;
		for (let index = 0; index < prefix.length && owned; index++)
			owned = path[index] === prefix[index];
		if (owned) return owner.key;
	}
	return node_key_of(doc, path.slice(0, -1));
}

/**
 * The `anchor-name` of the node at `node_path`, the one gaps, markers, the
 * node caret and the selection outline position against: `--n-<name>`, with
 * the name from `node_key_of`. Anchor your own overlays to it:
 *
 *   position-anchor: node_anchor_name(session, node_path)
 *
 * The name is applied while the node is near the viewport or holds the
 * selection.
 */
export function node_anchor_name(doc: NameSource, node_path: DocumentPath): string {
	return `--n-${node_key_of(doc, node_path)}`;
}

/**
 * The `anchor-name` of the text or custom property at `property_path`:
 * `--p-<name>__<property>`, with the name of the node the property belongs
 * to (see `node_key_of`).
 */
export function property_anchor_name(doc: NameSource, property_path: DocumentPath): string {
	const property = property_path[property_path.length - 1];
	return `--p-${node_key_of(doc, property_path.slice(0, -1))}${PATH_SEPARATOR}${property}`;
}

/**
 * The id of the node array at `array_path`: `<name>__<property>`, with the
 * name of the node the array belongs to (see `node_key_of`). Rendered as
 * `data-array-id`. Unique in the document: two copies of one node hold two
 * arrays.
 */
export function array_id_of(doc: NameSource, array_path: DocumentPath): string {
	const property = array_path[array_path.length - 1];
	return `${node_key_of(doc, array_path.slice(0, -1))}${PATH_SEPARATOR}${property}`;
}

/** The `anchor-name` of the node array at `array_path`: `--a-<array id>` (see `array_id_of`). */
export function array_anchor_name(doc: NameSource, array_path: DocumentPath): string {
	return `--a-${array_id_of(doc, array_path)}`;
}

/** Compare two document paths segment by segment, preserving segment types. */
export function paths_equal(a: DocumentPath, b: DocumentPath): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
	return true;
}

/**
 * Call `visit` once per outgoing node reference of a node, with the property
 * it sits in: `node` properties, `node_array` entries, and the payload nodes
 * of marks and annotations on `text` and `node_array` properties.
 * Multiplicity matters for reference counting, so repeated references are
 * visited repeatedly.
 *
 * The order is a contract: properties in schema order, and inside a property
 * its nodes, then its marks, then its annotations. It is the reading order
 * that numbers the copies of a shared node (`build_copy_numbers`), and the
 * ordinal a mount is looked up by counts earlier references in this order
 * (`node_key_at`, `node_key_of`).
 */
export function for_each_reference(
	schema: DocumentSchema,
	node: DocumentNode,
	visit: (node_id: NodeId, property: string) => void
): void {
	const properties = schema[node.type]?.properties;
	for (const name in properties) {
		const type = properties[name].type;
		const value = node[name];
		if (value == null) continue;
		if (type === 'node') {
			if (typeof value === 'string') visit(value, name);
			continue;
		}
		if (type !== 'node_array' && type !== 'text') continue;
		if (type === 'node_array') for (const id of value.nodes ?? []) visit(id, name);
		for (const range of value.marks ?? []) visit(range.node_id, name);
		for (const range of value.annotations ?? []) visit(range.node_id, name);
	}
}

/**
 * Node ids reachable from a node in depth-first order: leaves first, the
 * entry point last. Never clones nodes.
 */
export function traverse_ids(
	node_id: string,
	schema: DocumentSchema,
	nodes: Record<string, DocumentNode>
): string[] {
	const ids: string[] = [];
	const visited = new Set<string>();
	const visit = (id: string) => {
		const node = nodes[id];
		if (!node || visited.has(id)) return;
		visited.add(id);
		for_each_reference(schema, node, visit);
		ids.push(id);
	};
	visit(node_id);
	return ids;
}

/**
 * Deep copies of the nodes reachable from a node in depth-first order:
 * leaves first, branches second, the entry point last. Unreachable nodes
 * are not included.
 */
export function traverse(
	node_id: string,
	schema: DocumentSchema,
	nodes: Record<string, DocumentNode>
): DocumentNode[] {
	return traverse_ids(node_id, schema, nodes).map((id) => structuredClone(nodes[id]));
}

/**
 * The normalized range (start <= end) of a text or node selection, or null
 * for property selections and missing selections.
 */
export function get_selection_range(selection?: Selection | null): SelectionRange | null {
	if (!selection || selection.type === 'property') return null;
	return {
		start_offset: Math.min(selection.anchor_offset, selection.focus_offset),
		end_offset: Math.max(selection.anchor_offset, selection.focus_offset)
	};
}

export function is_selection_collapsed(selection?: Selection | null): boolean {
	return (
		!!selection &&
		selection.type !== 'property' &&
		selection.anchor_offset === selection.focus_offset
	);
}

/**
 * Whether a selection lies inside the node at a path, at any depth: a text,
 * property or node selection in one of the node's properties or in a node
 * below it. A node selection that selects the node itself (in its parent's
 * node array) is not held by it. Backs the `data-holds-selection` attribute
 * of rendered nodes.
 */
export function selection_holds(
	selection: Selection | null | undefined,
	node_path: DocumentPath
): boolean {
	if (!selection) return false;
	const path = selection.path;
	if (path.length <= node_path.length) return false;
	for (let index = 0; index < node_path.length; index++) {
		if (path[index] !== node_path[index]) return false;
	}
	return true;
}

/**
 * The side of a node caret (a collapsed node selection) the node at a path
 * lies on, when it is a neighbour of the caret in the same node array:
 * `'after'` for the node right before the caret (the caret is after it),
 * `'before'` for the node right after it, else null. Backs the
 * `data-caret-after` and `data-caret-before` attributes of rendered nodes.
 */
export function caret_side(
	selection: Selection | null | undefined,
	node_path: DocumentPath
): 'before' | 'after' | null {
	if (selection?.type !== 'node' || selection.anchor_offset !== selection.focus_offset) {
		return null;
	}
	const index = node_path.at(-1);
	const path = selection.path;
	if (typeof index !== 'number' || path.length !== node_path.length - 1) return null;
	for (let i = 0; i < path.length; i++) if (path[i] !== node_path[i]) return null;
	if (index === selection.anchor_offset - 1) return 'after';
	if (index === selection.anchor_offset) return 'before';
	return null;
}

/**
 * Adjust ranges (marks or annotations) after deleting [start, end) from a
 * sequence (text characters or node array entries). Ranges that become
 * empty are dropped and their node ids reported.
 */
export function adjust_ranges_for_deletion(
	ranges: Array<Attachment>,
	start: number,
	end: number
): { ranges: Array<Attachment>; removed_node_ids: string[] } {
	const removed_node_ids: string[] = [];
	const shift = (offset: number) =>
		offset >= end ? offset - (end - start) : Math.min(offset, start);
	const next_ranges: Attachment[] = [];
	for (const range of ranges) {
		if (range.end_offset <= start) {
			next_ranges.push(range);
			continue;
		}
		const start_offset = shift(range.start_offset);
		const end_offset = shift(range.end_offset);
		if (start_offset >= end_offset) removed_node_ids.push(range.node_id);
		else next_ranges.push({ start_offset, end_offset, node_id: range.node_id });
	}
	return { ranges: next_ranges, removed_node_ids };
}

/**
 * Adjust ranges (marks or annotations) after inserting into a sequence.
 * Insertion inside a range extends it, insertion at either edge stays outside.
 */
export function adjust_ranges_for_insertion(
	ranges: Array<Attachment>,
	offset: number,
	length: number
): Array<Attachment> {
	if (length === 0) return ranges;
	return ranges.map((range) => {
		if (range.end_offset <= offset) return range;
		return {
			start_offset: range.start_offset < offset ? range.start_offset : range.start_offset + length,
			end_offset: range.end_offset + length,
			node_id: range.node_id
		};
	});
}

/** Check whether ranges are non-empty, within bounds, and mutually exclusive. */
export function are_ranges_exclusive(ranges: Array<Attachment>, length = Infinity): boolean {
	const sorted = [...ranges].sort(
		(a, b) => a.start_offset - b.start_offset || a.end_offset - b.end_offset
	);
	return sorted.every(
		(range, index) =>
			Number.isInteger(range.start_offset) &&
			Number.isInteger(range.end_offset) &&
			range.start_offset >= 0 &&
			range.start_offset < range.end_offset &&
			range.end_offset <= length &&
			(index === 0 || range.start_offset >= sorted[index - 1].end_offset)
	);
}

/**
 * A fragment range calculated from a sequence length, marks, and an optional
 * selection highlight range.
 */
export type FragmentRange = {
	type: 'content' | 'mark' | 'selection_highlight';
	start_offset: number;
	end_offset: number;
	mark_index?: number;
	node_id?: string;
};

/**
 * Split a sequence of the given length into content, mark and selection
 * highlight fragments. Marks and the highlight must not overlap.
 */
export function calculate_fragment_ranges(
	length: number,
	marks: Array<Mark>,
	selection_highlight_range?: SelectionRange | null
): Array<FragmentRange> {
	const ranges: Array<FragmentRange> = marks.map((mark, mark_index) => ({
		type: 'mark',
		start_offset: mark.start_offset,
		end_offset: mark.end_offset,
		node_id: mark.node_id,
		mark_index
	}));
	if (selection_highlight_range)
		ranges.push({ type: 'selection_highlight', ...selection_highlight_range });
	ranges.sort((a, b) => a.start_offset - b.start_offset);

	const fragments: Array<FragmentRange> = [];
	let last_index = 0;
	for (const range of ranges) {
		if (range.start_offset > last_index) {
			fragments.push({ type: 'content', start_offset: last_index, end_offset: range.start_offset });
		}
		fragments.push(range);
		last_index = range.end_offset;
	}
	if (last_index < length)
		fragments.push({ type: 'content', start_offset: last_index, end_offset: length });
	return fragments;
}

/**
 * A deep copy of a value, safe to store in the document. Plain objects and
 * arrays are copied property by property, so reactive proxies of frameworks
 * (Svelte's $state, Vue's reactive) come out as plain data; other objects are
 * cloned with structuredClone.
 */
export function snapshot<T>(value: T): T {
	if (typeof value !== 'object' || value === null) return value;
	if (Array.isArray(value)) return value.map(snapshot) as T;
	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) return structuredClone(value);
	const copy: Record<string, unknown> = {};
	for (const key of Object.keys(value))
		copy[key] = snapshot((value as Record<string, unknown>)[key]);
	return copy as T;
}
