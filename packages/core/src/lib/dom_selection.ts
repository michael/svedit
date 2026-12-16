/**
 * Mapping between the native DOM selection and Svedit selections.
 *
 * The DOM selection is the source of truth: every Svedit selection has a
 * native representation (text inside a text property, a caret inside a
 * node gap, a caret inside a custom property), so contenteditable can keep
 * doing cursor movement and selection expansion.
 */

import {
	get_char_length,
	char_to_utf16_offset,
	paths_equal,
	is_selection_collapsed,
	is_form_field_event
} from './utils.js';
import { is_vite_dev } from './dev_hold_reloads.js';
import { dom_index_of, gap_of, own_path_of } from './dom_index.js';
import type {
	DocumentSchema,
	NodeSelection,
	PropertySelection,
	Selection,
	TextSelection
} from './types.js';
import type Session from './Session.js';
import { get_caret_rect, is_in_reveal_band, reveal_rect } from './reveal.js';
import { type_into_new_node } from './transforms.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySession = Session<any>;

const NODE = '[data-type="node"]';

const element_of = (node: Node): HTMLElement =>
	(node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement) as HTMLElement;

export function selections_equal(a: Selection | null, b: Selection | null): boolean {
	if (!a || !b) return a === b;
	if (a.type !== b.type || !paths_equal(a.path, b.path)) return false;
	if (a.type === 'property' || b.type === 'property') return true;
	return a.anchor_offset === b.anchor_offset && a.focus_offset === b.focus_offset;
}

/** Whether the DOM selection's focus lies before its anchor. */
export function is_dom_selection_backwards(): boolean {
	const dom_selection = window.getSelection();
	if (!dom_selection?.rangeCount) return false;
	const range = dom_selection.getRangeAt(0);
	if (range.collapsed) return false;
	// A range from anchor to focus collapses when focus comes first
	const forward = range.cloneRange();
	forward.setStart(dom_selection.anchorNode!, dom_selection.anchorOffset);
	forward.setEnd(dom_selection.focusNode!, dom_selection.focusOffset);
	return forward.collapsed;
}

/**
 * Text selection of the DOM selection, or of a given range (e.g. an input
 * event's target range, whose direction is unknown).
 */
export function read_text_selection(
	range: Range | StaticRange | null = null
): TextSelection | null {
	const dom_selection = range ? null : window.getSelection();
	if (dom_selection && dom_selection.rangeCount === 0) return null;
	const focus_node = range ? range.endContainer : dom_selection!.focusNode;
	const anchor_node = range ? range.startContainer : dom_selection!.anchorNode;
	const focus_offset_in_node = range ? range.endOffset : dom_selection!.focusOffset;
	range ??= dom_selection!.getRangeAt(0);

	const text_root = (node: Node | null) =>
		node ? (element_of(node)?.closest<HTMLElement>('[data-type="text"]') ?? null) : null;
	// An empty text (just a <br>) or a caret after a trailing <br> puts the
	// selection on the text element itself
	const is_text_element =
		focus_node === anchor_node &&
		focus_node instanceof HTMLElement &&
		focus_node.dataset.type === 'text';
	const root = is_text_element ? (focus_node as HTMLElement) : text_root(focus_node);
	if (!root || root !== (is_text_element ? root : text_root(anchor_node))) return null;
	const path = own_path_of(root, 'text');
	if (!path) return null;

	// A caret at or after the trailing <br> of a non-empty text is at its
	// end. The DOM text length is used, since during compositionend the
	// browser already inserted the composed character into the DOM.
	if (
		range.collapsed &&
		focus_node === anchor_node &&
		focus_node === root &&
		!root.classList.contains('empty')
	) {
		let last = root.childNodes.length - 1;
		while (last >= 0 && root.childNodes[last].nodeType === Node.COMMENT_NODE) last--;
		if (last >= 0 && root.childNodes[last].nodeName === 'BR' && focus_offset_in_node >= last) {
			const length = get_char_length(root.textContent ?? '');
			return { type: 'text', path, anchor_offset: length, focus_offset: length };
		}
	}

	const offset_of = (container: Node, offset: number) => {
		const offset_range = document.createRange();
		offset_range.setStart(root, 0);
		offset_range.setEnd(container, offset);
		return get_char_length(offset_range.toString());
	};
	const start_offset = offset_of(range.startContainer, range.startOffset);
	const end_offset = offset_of(range.endContainer, range.endOffset);
	const is_backward = dom_selection ? is_dom_selection_backwards() : false;
	return {
		type: 'text',
		path,
		anchor_offset: is_backward ? end_offset : start_offset,
		focus_offset: is_backward ? start_offset : end_offset
	};
}

/** Property selection when both DOM endpoints are inside the same custom property. */
function read_property_selection(): PropertySelection | null {
	const dom_selection = window.getSelection();
	if (!dom_selection?.rangeCount) return null;
	const property_root = (node: Node | null) =>
		node?.parentElement?.closest<HTMLElement>('[data-type="property"]');
	const focus_root = property_root(dom_selection.focusNode);
	if (!focus_root || focus_root !== property_root(dom_selection.anchorNode)) return null;
	const path = own_path_of(focus_root, 'property');
	return path ? { type: 'property', path } : null;
}

/**
 * Node selection of the DOM selection. Both endpoints are projected onto
 * their nodes in the lowest common node array, so selections can span
 * arbitrarily nested node arrays.
 */
function read_node_selection(session: AnySession, canvas_el: HTMLElement): NodeSelection | null {
	const dom_selection = window.getSelection();
	if (!dom_selection?.rangeCount) return null;
	const focus_el = element_of(dom_selection.focusNode!);
	const anchor_el = element_of(dom_selection.anchorNode!);

	// Firefox can put a caret on an empty node array's placeholder itself
	const placeholder = focus_el.closest<HTMLElement>(`.empty-node-placeholder${NODE}`);
	if (placeholder && placeholder === anchor_el.closest(`.empty-node-placeholder${NODE}`)) {
		const array_path = own_path_of(placeholder, 'node')?.slice(0, -1);
		if (array_path && session.get(array_path)?.nodes?.length === 0) {
			return { type: 'node', path: array_path, anchor_offset: 0, focus_offset: 0 };
		}
	}

	// A collapsed caret inside a node gap
	const gap = gap_of(focus_el);
	if (gap && focus_el === anchor_el) {
		return { type: 'node', path: gap.path, anchor_offset: gap.offset, focus_offset: gap.offset };
	}

	// An endpoint inside a gap belongs to the node before it (or the first node)
	const index = dom_index_of(canvas_el);
	const node_root = (el: HTMLElement) => {
		const gap = gap_of(el);
		if (!gap) return el.closest<HTMLElement>(NODE);
		return (
			index?.node_at([...gap.path, gap.offset > 0 ? gap.offset - 1 : 0]) ??
			el.closest<HTMLElement>(NODE)
		);
	};
	let focus_root = node_root(focus_el);
	let anchor_root = node_root(anchor_el);
	if (!focus_root || !anchor_root) return null;
	let focus_path = own_path_of(focus_root, 'node');
	let anchor_path = own_path_of(anchor_root, 'node');
	if (!focus_path || !anchor_path) return null;
	const focus_depth = focus_path.length;
	const anchor_depth = anchor_path.length;
	let focus_walked_up = false;
	let anchor_walked_up = false;

	// Walk the deeper endpoint (or both) up until both share a node array
	while (!paths_equal(focus_path.slice(0, -1), anchor_path.slice(0, -1))) {
		const walk_focus = focus_path.length >= anchor_path.length;
		const walk_anchor = anchor_path.length >= focus_path.length;
		if (walk_focus) {
			focus_root = focus_root.parentElement?.closest<HTMLElement>(NODE) ?? null;
			focus_path = own_path_of(focus_root, 'node');
			if (!focus_path) return null;
			focus_walked_up = true;
		}
		if (walk_anchor) {
			anchor_root = anchor_root.parentElement?.closest<HTMLElement>(NODE) ?? null;
			anchor_path = own_path_of(anchor_root, 'node');
			if (!anchor_path) return null;
			anchor_walked_up = true;
		}
	}

	// Endpoints only sharing the root node have no common node array
	if (anchor_path.length <= 1) return null;
	const array_path = anchor_path.slice(0, -1);
	if (session.inspect(array_path)?.type !== 'node_array') return null;

	let anchor_offset = Number(anchor_path.at(-1));
	let focus_offset = Number(focus_path.at(-1));
	const is_backward = is_dom_selection_backwards();
	if (is_backward) anchor_offset += 1;
	else focus_offset += 1;

	// A range starting in the gap after a node excludes that node. Only
	// relevant while the endpoint was not walked up from a deeper array.
	const in_gap_after = (el: HTMLElement) => el.parentElement?.dataset.type === 'gap-after';
	if (anchor_offset !== focus_offset) {
		if (!anchor_walked_up && !is_backward && in_gap_after(anchor_el)) {
			anchor_offset += 1;
		} else if (
			!focus_walked_up &&
			is_backward &&
			in_gap_after(focus_el) &&
			anchor_depth >= focus_depth
		) {
			focus_offset += 1;
		}
	}
	// A caret that is neither in a text property nor in a gap sits in some
	// other element with a box inside the node, usually a decoration, and
	// the arrow keys stop there. On the node itself, or in an island that is
	// not editable, there is nothing for the node's component to change.
	const stray =
		dom_selection.isCollapsed &&
		!focus_el.matches(NODE) &&
		focus_el.closest('[contenteditable]') === canvas_el;
	if (stray && is_vite_dev()) {
		console.warn(
			'Svedit: the caret landed in an element inside a node that is neither a text property nor a node gap, so the node was selected instead. Draw decorations as pseudo-elements, or make them contenteditable="false" islands with content.',
			focus_el
		);
	}
	return { type: 'node', path: array_path, anchor_offset, focus_offset };
}

export function read_selection<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement
): Selection | null {
	return (
		read_property_selection() || read_text_selection() || read_node_selection(session, canvas_el)
	);
}

/**
 * The node selection a primary pointer press asks for when it lands on a
 * region marked `data-select="node"`: the region's own node, selected as a
 * whole. Returns null for everything the press should handle natively: other
 * buttons, a press with a modifier key (shift-click extends, ctrl-click opens
 * the context menu), a form field, and text, custom properties, node gaps
 * and nested nodes inside the region, which keep their own caret and
 * selection behaviour.
 *
 * Bindings call it on pointerdown to set the selection before they focus the
 * canvas, and again on mousedown to cancel the native caret placement and
 * focus change.
 */
export function node_region_selection<S extends DocumentSchema>(
	session: Session<S>,
	event: MouseEvent,
	canvas_el: HTMLElement | null | undefined
): NodeSelection | null {
	if (!canvas_el || event.button !== 0) return null;
	if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return null;
	if (is_form_field_event(event)) return null;
	const first = event.composedPath()[0] ?? event.target;
	if (!(first instanceof Node)) return null;
	const target = element_of(first);
	const region = target?.closest<HTMLElement>('[data-select="node"]');
	if (!region || region.closest('.svedit-canvas') !== canvas_el) return null;
	const node_el = region.closest<HTMLElement>(NODE);
	if (!node_el) return null;
	// Only the region's own surface: text, properties, gaps and nested nodes
	// inside it are handled by the browser as everywhere else
	const inner = target.closest(
		'[data-type="text"], [data-type="property"], .node-gap, .gap-marker, .empty-node-placeholder'
	);
	if (inner && region.contains(inner)) return null;
	if (target.closest(NODE) !== node_el) return null;
	const node_path = own_path_of(node_el, 'node');
	if (!node_path || node_path.length < 2) return null;
	const array_path = node_path.slice(0, -1);
	if (session.inspect(array_path)?.type !== 'node_array') return null;
	const index = Number(node_path.at(-1));
	return { type: 'node', path: array_path, anchor_offset: index, focus_offset: index + 1 };
}

/** The DOM position of a character offset inside an element's text nodes. */
function find_text_position(
	root: Node,
	char_offset: number
): { node: Node; offset: number } | null {
	let current = 0;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node.textContent ?? '';
		const length = get_char_length(text);
		if (current + length >= char_offset)
			return { node, offset: char_to_utf16_offset(text, char_offset - current) };
		current += length;
	}
	return null;
}

function select_dom(anchor: Node, anchor_offset: number, focus: Node, focus_offset: number): void {
	// setBaseAndExtent replaces the selection (no removeAllRanges needed)
	// and preserves its direction
	window.getSelection()?.setBaseAndExtent(anchor, anchor_offset, focus, focus_offset);
}

const scroll_into_view = (el: Element | null | undefined) =>
	el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

/**
 * The size of the edge gap beside `el`: `--node-caret-edge-gap`, resolved
 * to pixels through a scroll margin set and removed again right away.
 */
function edge_gap_size(el: Element): number {
	const style = (el as HTMLElement).style;
	if (!style) return 24;
	const had_style = el.hasAttribute('style');
	const previous = style.getPropertyValue('scroll-margin-top');
	const priority = style.getPropertyPriority('scroll-margin-top');
	style.setProperty('scroll-margin-top', 'var(--node-caret-edge-gap, 24px)');
	const size = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
	if (previous) style.setProperty('scroll-margin-top', previous, priority);
	else style.removeProperty('scroll-margin-top');
	if (!had_style && !el.getAttribute('style')) el.removeAttribute('style');
	return size;
}

/**
 * Whether a row array runs right to left, read from its flow box, whose
 * left edge sits one pixel along the flow from the array's centre.
 */
function is_reversed_row(array_el: Element): boolean {
	const flow = array_el.querySelector(':scope > .svedit-array-flow');
	if (!flow) return getComputedStyle(array_el).direction === 'rtl';
	const array_rect = array_el.getBoundingClientRect();
	return flow.getBoundingClientRect().left < array_rect.left + array_rect.width / 2;
}

/**
 * Scrolls the edge gap beside an edge node (or an empty array) into view.
 * The gap strip is measured, not the node: a node taller or wider than
 * the scrollport already covers it, and revealing it would leave the gap
 * off-screen. The strip is the edge gap's size (`--node-caret-edge-gap`)
 * before the first node's leading edge or after the last node's trailing
 * edge, along the array's flow. An empty array is revealed whole, with
 * the edge gap around it.
 */
function reveal_edge_gap(
	target: Element,
	array_el: Element,
	at_start: boolean,
	is_empty: boolean
): void {
	const gap = edge_gap_size(target);
	// Row flow unless --row says otherwise, as in the gap styles' var(--row, 1)
	const row = getComputedStyle(array_el).getPropertyValue('--row').trim();
	const is_row = row === '' || parseFloat(row) === 1;
	const reversed = is_row && is_reversed_row(array_el);
	const measure = () => {
		if (!target.isConnected) return null;
		const r = target.getBoundingClientRect();
		if (is_empty)
			return new DOMRect(r.left - gap, r.top - gap, r.width + 2 * gap, r.height + 2 * gap);
		if (!is_row) return new DOMRect(r.left, at_start ? r.top - gap : r.bottom, r.width, gap);
		// The leading edge is the left one unless the row runs right to left
		const at_left = at_start !== reversed;
		return new DOMRect(at_left ? r.left - gap : r.right, r.top, gap, r.height);
	};
	reveal_rect(measure, target);
}

/** The element of the text property a text selection is in. */
function text_element(canvas_el: HTMLElement, selection: TextSelection): HTMLElement | null {
	const el = dom_index_of(canvas_el)?.property_at(selection.path);
	return el?.dataset.type === 'text' ? el : null;
}

function write_text_selection(
	session: AnySession,
	canvas_el: HTMLElement,
	selection: TextSelection,
	scroll: boolean
) {
	const el = text_element(canvas_el, selection);
	if (!el) return;
	let anchor: { node: Node; offset: number } | null;
	let focus: { node: Node; offset: number } | null;
	if (session.get(selection.path).content.length === 0) {
		// Empty text renders `<div data-type="text"><br></div>`, the caret goes after the <br>.
		// While the empty text is focused, TextProperty drops the <br>: the element then
		// holds only comment anchors (Svelte) or no children at all (React, Vue), where the
		// only valid caret position is 0.
		const offset = Math.min(1, el.childNodes.length);
		anchor = focus = { node: el, offset };
	} else {
		anchor = find_text_position(el, selection.anchor_offset);
		focus = find_text_position(el, selection.focus_offset);
	}
	if (!anchor || !focus) return;
	select_dom(anchor.node, anchor.offset, focus.node, focus.offset);
	if (!scroll) return;
	// Captured now: the live selection may be gone when the timeout runs
	const target = focus.node.parentElement;
	const { node: focus_node, offset: focus_offset } = focus;
	setTimeout(() => {
		if (!target?.isConnected) return;
		// Reveal the focus caret itself by the smallest scroll. Revealing the
		// text element instead would align a tall paragraph's nearest edge,
		// moving a visible caret or leaving a hidden one hidden.
		const caret = () => get_caret_rect(focus_node, focus_offset);
		// No caret geometry (empty text, or text changed since): reveal the element
		if (caret()) reveal_rect(caret, target);
		else scroll_into_view(target);
	}, 0);
}

function write_node_selection(
	session: AnySession,
	canvas_el: HTMLElement,
	selection: NodeSelection,
	scroll: boolean
) {
	const index = dom_index_of(canvas_el);
	const array_el = index?.array_at(selection.path);
	if (!index || !array_el) return;
	// The gap wrapper is display:contents; targeting it would make the browser
	// normalize the range into the parent and break read-back
	const gap_selectable = (offset: number) =>
		index.gap_at(selection.path, offset)?.querySelector('.svedit-selectable') ?? null;
	const anchor = gap_selectable(selection.anchor_offset);
	const focus = is_selection_collapsed(selection) ? anchor : gap_selectable(selection.focus_offset);
	if (!anchor || !focus) return;
	select_dom(anchor, 1, focus, 1);
	if (!scroll) return;

	// Scroll is only requested when the logical selection moved. Gaps have
	// no box until they are positioned, so the reveal targets the nodes
	// flanking the cursor (at the focus end of a range), or the array
	// itself when it is empty.
	const length = session.get(selection.path)?.nodes?.length;
	if (length === undefined) return;
	const node_el = (at: number) => (at < 0 ? null : index.node_at([...selection.path, at]));
	const is_backward = selection.anchor_offset > selection.focus_offset;
	const cursor = is_backward ? selection.anchor_offset : selection.focus_offset;
	const node_before = node_el(cursor - 1);
	const node_after = node_el(cursor);
	setTimeout(() => {
		// Read layout once Svelte and the browser have settled
		if (cursor === 0 || cursor >= length) {
			// An edge gap: align the array's own scroll first, since a node
			// clipped by the array still counts as visible in the window
			const at_start = cursor === 0;
			const align_array = () => {
				array_el.scrollLeft = at_start
					? 0
					: Math.max(0, array_el.scrollWidth - array_el.clientWidth);
				array_el.scrollTop = at_start
					? 0
					: Math.max(0, array_el.scrollHeight - array_el.clientHeight);
			};
			align_array();
			// Then scroll the ancestors, the document included, so the edge
			// gap beside the edge node is in view. A no-op when it is.
			const flank = at_start ? node_after : node_before;
			const target = flank?.isConnected ? flank : array_el;
			if (!target.isConnected) return;
			reveal_edge_gap(target, array_el, at_start, length === 0);
			// Revealing the gap can pull the array back from its end
			align_array();
			return;
		}
		// Visible means inside the reveal band: clipped by no scroller around
		// the node, nor by the window, the visual viewport or scroll-padding
		if (is_in_reveal_band(node_before) || is_in_reveal_band(node_after)) return;
		// A selected range's last node is node_before; for a caret, the next node's leading edge is the cursor
		scroll_into_view(is_selection_collapsed(selection) ? node_after : node_before);
	}, 0);
}

function write_property_selection(
	canvas_el: HTMLElement,
	selection: PropertySelection,
	scroll: boolean
) {
	const el = dom_index_of(canvas_el)?.property_at(selection.path);
	const selectable =
		el?.dataset.type === 'property' ? el.querySelector('.svedit-selectable') : null;
	if (!selectable) return;
	// Changes that keep the selection, such as each step of panning an image, find it in place.
	// Setting it again would make the browser lay out the page on every step.
	const dom_selection = window.getSelection();
	const current = dom_selection?.rangeCount === 1 ? dom_selection.getRangeAt(0) : null;
	if (current?.collapsed && current.startContainer === selectable && current.startOffset === 0)
		return;
	select_dom(selectable, 0, selectable, 0);
	if (scroll) setTimeout(() => scroll_into_view(el), 0);
}

/** Render a Svedit selection as the native DOM selection. */
export function write_selection<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement,
	selection: Selection,
	scroll: boolean
): void {
	if (selection.type === 'text') write_text_selection(session, canvas_el, selection, scroll);
	else if (selection.type === 'node') write_node_selection(session, canvas_el, selection, scroll);
	else if (selection.type === 'property') write_property_selection(canvas_el, selection, scroll);
	else console.warn('unsupported selection', selection);
}

/**
 * Render the session's selection into the canvas. A DOM-driven change
 * (`dom_driven`) is already in place and only rerendered when the DOM no
 * longer matches; model-driven changes always rerender, as the DOM can match
 * by coincidence (reused gap elements). Without a model selection the DOM
 * selection is left alone, since clearing it loses the selection when the
 * window is refocused.
 */
export function render_selection<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement | null | undefined,
	dom_driven = false,
	scroll = true
): void {
	const selection = session.selection;
	if (!selection || !canvas_el) return;
	if (dom_driven && canvas_el.contains(document.activeElement)) {
		const is_empty_text =
			selection.type === 'text' && session.get(selection.path).content.length === 0;
		if (!is_empty_text && selections_equal(selection, read_selection(session, canvas_el))) return;
	}
	write_selection(session, canvas_el, selection, scroll);
}

/**
 * Applies a finished composition (e.g. 'à' after a backtick) to the session.
 * The native undo restores the DOM from before the composition, so it is in
 * sync with the model again, then the composed text is inserted where the
 * composition started. The selection the user may have moved to while
 * composing is restored afterwards, assuming the transaction leaves the DOM
 * positions unchanged.
 */
export function apply_composition<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement,
	start_selection: TextSelection | null,
	data: string
): void {
	const user_selection = read_selection(session, canvas_el);
	document.execCommand('undo', false, undefined);
	remove_native_composition_text(session, canvas_el, start_selection, data);
	if (!start_selection) return;
	session.selection = start_selection;
	session.apply(session.tr.insert_text(data));
	session.selection = user_selection;
}

/**
 * Firefox may not undo the DOM of a native composition. Removes the composed
 * text when it is still present, before the Svedit transaction applies it.
 */
function remove_native_composition_text<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement,
	selection: TextSelection | null,
	inserted_text: string
): void {
	if (selection?.type !== 'text' || !inserted_text) return;
	const el = text_element(canvas_el, selection);
	if (!el || (el.textContent ?? '') === session.get(selection.path).content) return;
	const start_offset = Math.min(selection.anchor_offset, selection.focus_offset);
	const start = find_text_position(el, start_offset);
	const end = find_text_position(el, start_offset + get_char_length(inserted_text));
	if (!start || !end) return;
	const range = document.createRange();
	range.setStart(start.node, start.offset);
	range.setEnd(end.node, end.offset);
	range.deleteContents();
}

const MARK_INPUT_TYPES: Record<string, string> = {
	formatBold: 'strong',
	formatItalic: 'emphasis',
	// Underline makes little sense as a semantic mark, so cmd+u toggles highlights
	formatUnderline: 'highlight'
};
const DELETE_INPUT_TYPES: Record<string, 'backward' | 'forward'> = {
	deleteContentBackward: 'backward',
	deleteWordBackward: 'backward',
	deleteContent: 'backward',
	deleteContentForward: 'forward',
	deleteWordForward: 'forward'
};

/** The text a beforeinput event replaces, which may differ from the DOM selection (e.g. autocorrect). */
export function read_target_selection(event: InputEvent): TextSelection | null {
	const range = event.getTargetRanges?.()?.[0];
	return range ? read_text_selection(range) : null;
}

/**
 * Applies a beforeinput event outside a composition to the session (marks,
 * deletions, text insertion) instead of letting the browser edit the DOM.
 */
export function apply_input<S extends DocumentSchema>(
	session: Session<S>,
	event: InputEvent,
	canvas_el: HTMLElement | null | undefined
): void {
	const target_selection = read_target_selection(event);
	if (target_selection) session.selection = target_selection;
	event.preventDefault();
	if (!canvas_el?.contains(document.activeElement)) return;

	const mark_type = MARK_INPUT_TYPES[event.inputType];
	if (mark_type && session.selection?.type === 'text') {
		session.apply(session.tr.toggle_mark(mark_type));
		return event.stopPropagation();
	}
	const direction = DELETE_INPUT_TYPES[event.inputType];
	if (direction) {
		session.apply(session.tr.delete_selection(direction));
		return event.stopPropagation();
	}
	// Drag and drop text movements are not supported
	if (event.inputType === 'deleteByDrag' || event.inputType === 'insertFromDrop') return;
	// Replacements may carry their text in dataTransfer
	const text = event.data || event.dataTransfer?.getData('text/plain');
	if (!text) return;
	const tr = session.tr;
	// Typing at a node caret starts a new node of the array's default type
	if (session.selection?.type === 'node') {
		if (!type_into_new_node(tr)) return;
		// A history entry of its own, which the following keystrokes join
		session.last_batch_started = undefined;
	}
	session.apply(tr.insert_text(text), { batch: true });
}

/**
 * Removing DOM that holds the native selection makes the browser revalidate
 * the selection on each removal, which forces a layout every time (undoing a
 * 100 node paste took three times as long). Call this right before the
 * document rerenders: unless the selection lies in a text whose node keeps
 * its path (e.g. while typing), it is parked on the canvas. The binding
 * renders the model selection again afterwards.
 */
export function park_dom_selection<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement
): void {
	const dom_selection = window.getSelection();
	const anchor = dom_selection?.rangeCount ? dom_selection.anchorNode : null;
	if (!anchor || !canvas_el.contains(anchor)) return;
	const text_el = element_of(anchor).closest<HTMLElement>('[data-type="text"]');
	if (text_el?.contains(dom_selection!.focusNode)) {
		const owner_el = text_el.parentElement?.closest<HTMLElement>(NODE);
		try {
			const owner_path = own_path_of(text_el, 'text')?.slice(0, -1);
			if (owner_path && owner_el && session.get(owner_path)?.id === owner_el.dataset.nodeId) return;
		} catch {
			// The path no longer resolves
		}
	}
	dom_selection!.setBaseAndExtent(canvas_el, 0, canvas_el, 0);
}

// The fields Tab moves between: text properties, custom properties and
// the placeholders of empty node arrays
const FIELD = '[data-type="text"], [data-type="property"], .empty-node-placeholder';

/**
 * Where a field lies relative to a boundary in the canvas: just before
 * `el` (`side` 'before') or just after it and all it contains ('after').
 */
function is_past(
	field: Element,
	el: Element,
	side: 'before' | 'after',
	direction: 'next' | 'previous'
): boolean {
	const position = el.compareDocumentPosition(field);
	const inside = field === el || (position & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0;
	const following = (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && !inside;
	const preceding = (position & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
	if (direction === 'next') return side === 'before' ? following || inside : following;
	return side === 'before' ? preceding && !inside : preceding || inside;
}

/** The selection that puts the caret into a field (see find_adjacent_field). */
function field_selection(
	session: AnySession,
	field: HTMLElement,
	direction: 'next' | 'previous'
): Selection | null {
	const path = own_path_of(field);
	if (!path) return null;
	if (field.dataset.type === 'text') {
		const offset = direction === 'next' ? 0 : get_char_length(session.get(path).content);
		return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
	}
	if (field.dataset.type === 'property') return { type: 'property', path };
	// An empty node array's placeholder carries the path of its first slot
	return { type: 'node', path: path.slice(0, -1), anchor_offset: 0, focus_offset: 0 };
}

/**
 * Whether a node caret is at the first (`direction` 'previous') or last
 * ('next') caret stop of the canvas: no field and no other node gap lies
 * before or after its gap. ArrowUp and ArrowDown have nowhere to go there.
 * Chrome and Safari keep the caret; Firefox moves it to the start or end of
 * the line, which from a gap is a position in the node next to it or one no
 * selection maps to, so a binding stops the key there.
 */
export function is_node_caret_at_canvas_edge<S extends DocumentSchema>(
	session: Session<S>,
	canvas_el: HTMLElement,
	direction: 'next' | 'previous'
): boolean {
	const selection = session.selection;
	if (selection?.type !== 'node' || selection.anchor_offset !== selection.focus_offset) {
		return false;
	}
	const gap = dom_index_of(canvas_el)?.gap_at(selection.path, selection.anchor_offset);
	if (!gap) return false;
	const is_stop = (el: Element) =>
		el.matches(`${FIELD}, .node-gap`) &&
		el.closest('.svedit-canvas') === canvas_el &&
		el.getAttribute('contenteditable') !== 'false';
	// Walks from the canvas's start or end and stops at the first stop, so
	// a keystroke does not visit the whole document
	const walker = document.createTreeWalker(canvas_el, NodeFilter.SHOW_ELEMENT);
	let el: Node | null;
	if (direction === 'previous') {
		el = walker.nextNode();
		while (el && !is_stop(el as Element)) el = walker.nextNode();
	} else {
		let last: Element = canvas_el;
		while (last.lastElementChild) last = last.lastElementChild;
		walker.currentNode = last;
		el = last;
		while (el && el !== canvas_el && !is_stop(el as Element)) el = walker.previousNode();
	}
	return el === gap;
}

/**
 * The selection Tab (`direction` 'next') or Shift+Tab ('previous') moves
 * to: the next or previous field of the canvas in document order, a text
 * property (the caret at its start, or at its end going back), a custom
 * property, or an empty node array (its node caret). From a node caret it
 * is the first field after it, or going back the last one before it; from a
 * selection of nodes the first field of the first selected node, or going
 * back the last field of the last one. Null past the first or last field,
 * so the key can move the focus out of the editor.
 */
export function find_adjacent_field(
	session: AnySession,
	canvas_el: HTMLElement,
	direction: 'next' | 'previous'
): Selection | null {
	const fields = [...canvas_el.querySelectorAll<HTMLElement>(FIELD)].filter(
		(field) =>
			field.closest('.svedit-canvas') === canvas_el &&
			field.getAttribute('contenteditable') !== 'false'
	);
	const pick = (field: HTMLElement | undefined) =>
		field ? field_selection(session, field, direction) : null;
	const selection = session.selection;
	if (!selection) return pick(direction === 'next' ? fields[0] : fields.at(-1));

	const dom_index = dom_index_of(canvas_el);
	if (!dom_index) return null;
	if (selection.type === 'text' || selection.type === 'property') {
		const el = dom_index.property_at(selection.path);
		const index = el?.dataset.type === selection.type ? fields.indexOf(el) : -1;
		if (index === -1) return null;
		return pick(fields[index + (direction === 'next' ? 1 : -1)]);
	}

	const array_el = dom_index.array_at(selection.path);
	if (!array_el) return null;
	const nodes = session.get(selection.path)?.nodes as unknown[] | undefined;
	const start = Math.min(selection.anchor_offset, selection.focus_offset);
	const end = Math.max(selection.anchor_offset, selection.focus_offset);
	const node_el = (index: number) => dom_index.node_at([...selection.path, index]);
	let el: Element | null;
	let side: 'before' | 'after';
	if (!nodes?.length) {
		// An empty array's caret is in its placeholder, which is a field itself
		const placeholder = array_el.querySelector(':scope > .empty-node-placeholder');
		const index = placeholder ? fields.indexOf(placeholder as HTMLElement) : -1;
		if (index !== -1) return pick(fields[index + (direction === 'next' ? 1 : -1)]);
		[el, side] = [array_el, direction === 'next' ? 'after' : 'before'];
	} else if (direction === 'next') {
		[el, side] = start < nodes.length ? [node_el(start), 'before'] : [array_el, 'after'];
	} else {
		[el, side] = end > 0 ? [node_el(end - 1), 'after'] : [array_el, 'before'];
	}
	if (!el) return null;
	const candidates = fields.filter((field) => is_past(field, el!, side, direction));
	return pick(direction === 'next' ? candidates[0] : candidates.at(-1));
}
