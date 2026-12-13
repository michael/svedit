/**
 * Regression coverage for node-selection scroll-into-view and trailing-
 * gap visibility across insert / delete cycles.
 *
 * Bugs these cover:
 *
 * 1. Insert at the trailing gap of a horizontally-overflowing array
 *    didn't scroll the array to expose the new node + cursor. Root
 *    cause: render_selection's skip condition matched after the insert
 *    because Svelte reuses the trailing-gap DOM element with a shifted
 *    its offset, so __get_node_selection_from_dom() reads back
 *    the new offset and the JSON compare against the new model passed.
 *
 * 2. After add-then-delete back to a non-overflowing state, the
 *    trailing `.gap-after.last` element lost its `.positioned` class.
 *    Root cause: sync_array_edge_gaps early-exited when edge_map
 *    didn't change, missing the case where the trailing-gap DOM
 *    element was reused with a different anchor relationship after a
 *    structural mutation.
 *
 * 3. Insert at the trailing gap of an image grid (wrap-flow array
 *    that isn't its own scroll container — the document scrolls
 *    instead) didn't bring the new node into view. Root cause: a
 *    "set scrollLeft/Top to max" alone is a no-op when the array
 *    itself isn't scrollable; the document needs scrollIntoView on
 *    the last node to scroll.
 *
 * 4. Drag-selecting across nodes scrolled the document on every frame
 *    because render_selection re-ran scrollIntoView while the user was
 *    still dragging. Fix: distinguish DOM-driven updates (onselectionchange)
 *    from model-driven updates (insert / undo) and skip rerender on the
 *    former when the DOM already matches the model.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import SveditTest from './testing_components/SveditTest.svelte';
import SveditTestInScroller from './testing_components/SveditTestInScroller.svelte';
import {
	context,
	settle,
	settle_grid,
	make_story_session,
	make_image_grid_session,
	find_buttons_array,
	find_image_grid_array,
	find_last_gap,
	find_first_gap
} from './test_utils.js';
import { element_at } from '@svedit/demo-shared/src/test_dom.js';

function insert_button(session) {
	const tr = session.tr;
	session.config.inserters.button(tr);
	session.apply(tr);
}

function insert_image_grid_item(session) {
	const tr = session.tr;
	session.config.inserters.image_grid_item(tr);
	session.apply(tr);
}

function delete_selection(session) {
	const tr = session.tr;
	tr.delete_selection();
	session.apply(tr);
}

describe('node-selection scroll-into-view (row buttons array)', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('scrolls the array to its end after inserting at the trailing gap of an overflowing array', async () => {
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();

		const arr = find_buttons_array(container);
		expect(arr).not.toBeNull();
		expect(arr.scrollWidth).toBeGreaterThan(arr.clientWidth + 100);

		// Start scrolled to max — i.e. the cursor sits on the trailing
		// gap (only visible when the array is at the end).
		arr.scrollLeft = arr.scrollWidth;
		await settle();
		const scroll_before = arr.scrollLeft;

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();
		const trailing_offset = 20;
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: trailing_offset,
			focus_offset: trailing_offset
		};
		await settle();

		insert_button(session);
		await settle();

		// New button pushes scrollWidth past the old max, and the array
		// rescrolls to the new max so the new node + trailing gap are
		// exposed.
		expect(arr.scrollLeft).toBeGreaterThan(scroll_before);
		const new_max = arr.scrollWidth - arr.clientWidth;
		expect(arr.scrollLeft).toBeGreaterThanOrEqual(new_max - 5);

		const lg = find_last_gap(arr);
		expect(lg).not.toBeNull();
		expect(lg.classList.contains('positioned')).toBe(true);
	});

	it('scrolls the array back to its start when the cursor moves to offset 0', async () => {
		// Covers the leading-cursor branch in __render_node_selection.
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();

		const arr = find_buttons_array(container);
		expect(arr.scrollWidth).toBeGreaterThan(arr.clientWidth + 100);
		// Start scrolled away from the leading edge.
		arr.scrollLeft = arr.scrollWidth;
		await settle();
		expect(arr.scrollLeft).toBeGreaterThan(0);

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();

		expect(arr.scrollLeft).toBe(0);
	});

	it('keeps the trailing gap .positioned through a delete-cycle back to non-overflow', async () => {
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();

		const arr = find_buttons_array(container);
		expect(arr.scrollWidth).toBeGreaterThan(arr.clientWidth + 100);
		arr.scrollLeft = arr.scrollWidth;
		await settle();

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: session.doc.nodes.story_1.buttons.nodes.length,
			focus_offset: session.doc.nodes.story_1.buttons.nodes.length
		};
		await settle();

		let safety = 25;
		while (safety-- > 0) {
			if (arr.scrollWidth <= arr.clientWidth + 5) break;
			if (session.doc.nodes.story_1.buttons.nodes.length <= 1) break;
			delete_selection(session);
			await settle();
		}

		expect(arr.scrollWidth).toBeLessThanOrEqual(arr.clientWidth + 5);
		const lg = find_last_gap(arr);
		expect(lg).not.toBeNull();
		expect(lg.classList.contains('positioned')).toBe(true);
	});
});

describe('node-selection scroll-into-view (wrap-grid image_grid)', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('brings the newly-inserted item into the viewport when inserting at the trailing gap of a page-scrolling grid', async () => {
		const session = make_image_grid_session(12);
		const { container } = await render(SveditTest, { session });
		await settle_grid();

		const arr = find_image_grid_array(container);
		expect(arr).not.toBeNull();
		const arr_rect = arr.getBoundingClientRect();
		// Sanity: trailing items are below the fold before we insert.
		expect(arr_rect.height).toBeGreaterThan(window.innerHeight - 100);

		window.scrollTo(0, 0);
		await settle_grid();

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();
		const trailing_offset = 12;
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'image_grid_items'],
			anchor_offset: trailing_offset,
			focus_offset: trailing_offset
		};
		await settle_grid();

		insert_image_grid_item(session);
		await settle_grid();

		const new_item_path = `page_1__body__0__image_grid_items__${trailing_offset}`;
		const new_item = element_at(container, new_item_path, 'node');
		expect(new_item).not.toBeNull();

		const r = new_item.getBoundingClientRect();
		const in_viewport = r.bottom > 0 && r.top < window.innerHeight;
		expect(
			in_viewport,
			`new item rect=${JSON.stringify({ t: r.top, b: r.bottom, vh: window.innerHeight })}`
		).toBe(true);
	});
});

describe('node-selection: DOM-driven vs. model-driven', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('does not scrollIntoView when a DOM-driven selection change leaves the DOM in sync (drag-loop guard)', async () => {
		// Regression for the drag-loop scroll. During drag the browser
		// updates the DOM selection and onselectionchange echoes it to
		// the model. The DOM already reflects the new selection, so
		// rerunning scrollIntoView is wasted work and (worse) yanks the
		// viewport away while the user is still dragging.
		//
		// The fix: onselectionchange marks the model update as
		// DOM-driven, and render_selection only applies the skip in
		// that case — if the DOM already matches, no rerender.
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();

		const arr = find_buttons_array(container);
		expect(arr.scrollWidth).toBeGreaterThan(arr.clientWidth + 100);
		arr.scrollLeft = 0;
		await settle();

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();

		// Simulate the DOM-driven path: set the DOM selection directly,
		// then dispatch selectionchange so the editor's handler echoes
		// it into the model. By the time render_selection runs the
		// model already matches the DOM and the skip should fire.
		const trailing_gap = arr.querySelector(':scope > .node-gap.gap-after.last .svedit-selectable');
		expect(trailing_gap).not.toBeNull();
		const range = document.createRange();
		range.setStart(trailing_gap, 1);
		range.setEnd(trailing_gap, 1);
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(range);
		document.dispatchEvent(new Event('selectionchange'));
		const scroll_before = arr.scrollLeft;
		await settle();

		// DOM-driven path → skip fires → no scroll.
		expect(arr.scrollLeft).toBe(scroll_before);
	});

	it('does scrollIntoView when a model-driven selection change leaves the DOM at a stale scroll (insert)', async () => {
		// Regression for the original bug: Svelte reuses the trailing
		// gap DOM element with a shifted offset after an
		// insert, so a DOM readback matches the new model — but the
		// scroll position is stale and the new node + cursor are off-
		// screen. Model-driven path must skip the skip.
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();

		const arr = find_buttons_array(container);
		arr.scrollLeft = arr.scrollWidth;
		await settle();
		const scroll_before = arr.scrollLeft;

		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: 20,
			focus_offset: 20
		};
		await settle();

		insert_button(session);
		await settle();

		// Model-driven (inserter) → render runs → array rescrolls to
		// new max → new node + trailing cursor visible.
		expect(arr.scrollLeft).toBeGreaterThan(scroll_before);
	});
});

describe('node-selection scroll-into-view (edge gaps of off-screen arrays)', () => {
	const buttons_path = ['page_1', 'body', 0, 'buttons'];

	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	/** A tall block before or after the editor, so the page can scroll the editor out of view. */
	function add_spacer(where: 'before' | 'after') {
		const spacer = document.createElement('div');
		spacer.style.height = '5000px';
		if (where === 'before') document.body.prepend(spacer);
		else document.body.append(spacer);
		return spacer;
	}

	function intersects_window(el: Element) {
		const r = el.getBoundingClientRect();
		return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
	}

	function max_scroll_left(el: Element) {
		return Math.max(0, el.scrollWidth - el.clientWidth);
	}

	// Focus moves first, with preventScroll: a later focus() would scroll
	// the canvas back into view by itself and hide a missing reveal
	function focus_canvas(container: HTMLElement) {
		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus({ preventScroll: true });
	}

	it('reveals the trailing gap of an off-screen row when undo restores a selection of its last node', async () => {
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();
		const arr = find_buttons_array(container);
		expect(arr.scrollWidth).toBeGreaterThan(arr.clientWidth + 100);
		focus_canvas(container);
		session.selection = { type: 'node', path: buttons_path, anchor_offset: 19, focus_offset: 20 };
		await settle();
		delete_selection(session);
		await settle();

		const spacer = add_spacer('after');
		try {
			window.scrollTo(0, document.documentElement.scrollHeight);
			await settle();
			expect(intersects_window(arr)).toBe(false);

			session.undo();
			await settle();

			expect(intersects_window(arr)).toBe(true);
			expect(arr.scrollLeft).toBeGreaterThanOrEqual(max_scroll_left(arr) - 1);
			expect(find_last_gap(arr).classList.contains('positioned')).toBe(true);
		} finally {
			spacer.remove();
		}
	});

	it('reveals the leading gap of an off-screen row when undo restores a caret at gap 0', async () => {
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();
		const arr = find_buttons_array(container);
		focus_canvas(container);
		session.selection = { type: 'node', path: buttons_path, anchor_offset: 0, focus_offset: 0 };
		await settle();
		insert_button(session);
		await settle();

		const spacer = add_spacer('after');
		try {
			arr.scrollLeft = arr.scrollWidth;
			window.scrollTo(0, document.documentElement.scrollHeight);
			await settle();
			expect(arr.scrollLeft).toBeGreaterThan(0);
			expect(intersects_window(arr)).toBe(false);

			session.undo();
			await settle();

			expect(session.selection).toMatchObject({ type: 'node', anchor_offset: 0, focus_offset: 0 });
			expect(intersects_window(arr)).toBe(true);
			expect(arr.scrollLeft).toBe(0);
			expect(find_first_gap(arr).classList.contains('positioned')).toBe(true);
		} finally {
			spacer.remove();
		}
	});

	it('scrolls a row clipped by its own overflow to its end even when the last node peeks into the window', async () => {
		const session = make_story_session(20);
		const { container } = await render(SveditTest, { session });
		await settle();
		const arr = find_buttons_array(container);
		arr.scrollLeft = max_scroll_left(arr) - 40;
		await settle();
		const last_button = element_at(
			container,
			'page_1__body__0__buttons__19',
			'node'
		) as HTMLElement;
		// The last button is cut off by the row but lies inside the window
		expect(intersects_window(last_button)).toBe(true);
		expect(find_last_gap(arr).classList.contains('positioned')).toBe(false);

		focus_canvas(container);
		session.selection = { type: 'node', path: buttons_path, anchor_offset: 20, focus_offset: 20 };
		await settle();

		expect(arr.scrollLeft).toBeGreaterThanOrEqual(max_scroll_left(arr) - 1);
		expect(find_last_gap(arr).classList.contains('positioned')).toBe(true);
	});

	it('reveals an empty off-screen array', async () => {
		const session = make_story_session(0);
		const { container } = await render(SveditTest, { session });
		await settle();
		const arr = container.querySelector(
			'[data-type="node_array"][data-array-id$="__buttons"]'
		) as HTMLElement;
		expect(arr).not.toBeNull();
		focus_canvas(container);

		const spacer = add_spacer('after');
		try {
			window.scrollTo(0, document.documentElement.scrollHeight);
			await settle();
			expect(intersects_window(arr)).toBe(false);

			session.selection = { type: 'node', path: buttons_path, anchor_offset: 0, focus_offset: 0 };
			await settle();

			expect(intersects_window(arr)).toBe(true);
		} finally {
			spacer.remove();
		}
	});

	it('brings the caret gap below the last node into the window, not only the node', async () => {
		const session = make_story_session(3);
		const { container } = await render(SveditTest, { session });
		await settle();
		const body = element_at(container, 'page_1__body', 'node_array') as HTMLElement;
		expect(body).not.toBeNull();
		focus_canvas(container);

		// Content after the editor too, so the page can scroll past its end
		const spacer = add_spacer('before');
		const spacer_after = add_spacer('after');
		try {
			window.scrollTo(0, 0);
			await settle();
			expect(intersects_window(body)).toBe(false);

			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 1,
				focus_offset: 1
			};
			await settle();

			const gap = find_last_gap(body);
			expect(gap.classList.contains('positioned')).toBe(true);
			const r = gap.querySelector('.svedit-selectable')!.getBoundingClientRect();
			expect(r.height).toBeGreaterThan(0);
			expect(
				r.top >= 0 && r.bottom <= window.innerHeight,
				`gap rect=${JSON.stringify({ t: r.top, b: r.bottom, vh: window.innerHeight })}`
			).toBe(true);
		} finally {
			spacer.remove();
			spacer_after.remove();
		}
	});
	/** Renders a story whose only body node is three windows tall. */
	async function render_tall_body_node() {
		const session = make_story_session(3);
		const { container } = await render(SveditTest, { session });
		await settle();
		const body = element_at(container, 'page_1__body', 'node_array') as HTMLElement;
		const node = element_at(body, 'page_1__body__0', 'node') as HTMLElement;
		node.style.minHeight = `${window.innerHeight * 3}px`;
		await settle();
		expect(node.getBoundingClientRect().height).toBeGreaterThan(window.innerHeight * 2);
		focus_canvas(container);
		return { session, body };
	}

	function expect_gap_in_window(gap: Element | null) {
		expect(gap).not.toBeNull();
		expect(gap!.classList.contains('positioned')).toBe(true);
		const r = gap!.querySelector('.svedit-selectable')!.getBoundingClientRect();
		expect(r.height).toBeGreaterThan(0);
		expect(
			r.top >= 0 && r.bottom <= window.innerHeight,
			`gap rect=${JSON.stringify({ t: r.top, b: r.bottom, vh: window.innerHeight })}`
		).toBe(true);
	}

	it('brings the caret gap below a last node taller than the window into the window', async () => {
		const { session, body } = await render_tall_body_node();
		const spacer = add_spacer('before');
		const spacer_after = add_spacer('after');
		try {
			window.scrollTo(0, 0);
			await settle();
			expect(intersects_window(body)).toBe(false);

			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 1,
				focus_offset: 1
			};
			await settle();

			expect_gap_in_window(find_last_gap(body));
		} finally {
			spacer.remove();
			spacer_after.remove();
		}
	});

	it('brings the caret gap above a first node taller than the window into the window', async () => {
		const { session, body } = await render_tall_body_node();
		const spacer = add_spacer('before');
		const spacer_after = add_spacer('after');
		try {
			// Focusing the canvas may already put the caret at offset 0, so
			// start elsewhere: only a selection that moves is revealed
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 1,
				focus_offset: 1
			};
			await settle();
			window.scrollTo(0, document.documentElement.scrollHeight);
			await settle();
			expect(intersects_window(body)).toBe(false);

			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 0
			};
			await settle();

			expect_gap_in_window(find_first_gap(body));
		} finally {
			spacer.remove();
			spacer_after.remove();
		}
	});
});

describe('text caret reveal', () => {
	const description_path = ['page_1', 'body', 0, 'description'];
	const sentence =
		'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor. ';
	const spacers: HTMLElement[] = [];

	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	afterEach(() => {
		for (const spacer of spacers.splice(0)) spacer.remove();
		window.scrollTo(0, 0);
	});

	/** A story whose description holds `sentences` sentences. */
	function long_text_session(sentences: number) {
		const session = make_story_session(0);
		const tr = session.tr;
		tr.set(description_path, {
			content: sentence.repeat(sentences),
			marks: [],
			annotations: []
		});
		session.apply(tr);
		return session;
	}

	/** A tall block before or after the editor, so the page can scroll it anywhere. */
	function add_page_spacer(where: 'before' | 'after' = 'after') {
		const spacer = document.createElement('div');
		spacer.style.height = '5000px';
		if (where === 'before') document.body.prepend(spacer);
		else document.body.append(spacer);
		spacers.push(spacer);
	}

	function text_el(container: HTMLElement) {
		return element_at(container, 'page_1__body__0__description', 'text') as HTMLElement;
	}

	/** The rect of a collapsed range at a character offset of the description. */
	function caret_rect(container: HTMLElement, offset: number) {
		const walker = document.createTreeWalker(text_el(container), NodeFilter.SHOW_TEXT);
		let current = 0;
		for (let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
			if (current + node.length >= offset) {
				const range = document.createRange();
				range.setStart(node, offset - current);
				range.collapse(true);
				return range.getBoundingClientRect();
			}
			current += node.length;
		}
		throw new Error(`no text at offset ${offset}`);
	}

	function in_window(r: DOMRect) {
		return r.top >= 0 && r.bottom <= window.innerHeight;
	}

	function describe_rect(r: DOMRect) {
		return JSON.stringify({ top: r.top, bottom: r.bottom, vh: window.innerHeight });
	}

	function focus_canvas(container: HTMLElement) {
		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus({ preventScroll: true });
	}

	/** Scrolls the window by `delta`, waiting for the layout to settle. */
	async function scroll_window_by(delta: number) {
		window.scrollTo(0, window.scrollY + delta);
		await settle();
	}

	function set_caret(session, offset: number) {
		session.selection = {
			type: 'text',
			path: description_path,
			anchor_offset: offset,
			focus_offset: offset
		};
	}

	/** The largest offset, in steps of 10, whose caret lies above `max_bottom`. */
	function offset_above(container: HTMLElement, length: number, max_bottom: number) {
		let found = 0;
		for (let offset = 0; offset <= length; offset += 10) {
			if (caret_rect(container, offset).bottom < max_bottom) found = offset;
			else break;
		}
		return found;
	}

	it('reveals a caret at the start of a paragraph taller than the window', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		const el = text_el(container);
		expect(el.getBoundingClientRect().height).toBeGreaterThan(window.innerHeight * 2);
		focus_canvas(container);
		add_page_spacer();
		// Both edges of the paragraph off-screen
		const r = el.getBoundingClientRect();
		await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
		expect(in_window(caret_rect(container, 0))).toBe(false);

		set_caret(session, 0);
		await settle();

		const caret = caret_rect(container, 0);
		expect(in_window(caret), describe_rect(caret)).toBe(true);
	});

	it('reveals the caret after undo near the start of a long paragraph scrolled to its end', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		focus_canvas(container);
		set_caret(session, 0);
		await settle();
		session.apply(session.tr.insert_text('x'));
		await settle();

		add_page_spacer();
		const r = text_el(container).getBoundingClientRect();
		await scroll_window_by(r.bottom - window.innerHeight + 20);
		expect(in_window(caret_rect(container, 1))).toBe(false);

		session.undo();
		await settle();

		expect(session.selection).toMatchObject({ anchor_offset: 0, focus_offset: 0 });
		const caret = caret_rect(container, 0);
		expect(in_window(caret), describe_rect(caret)).toBe(true);
	});

	it('reveals the caret when typing wraps it below the window', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		focus_canvas(container);
		add_page_spacer();
		const length = sentence.length * 150;
		// The paragraph's last line sits at the bottom of the window
		await scroll_window_by(caret_rect(container, length).bottom - window.innerHeight + 2);
		set_caret(session, length);
		await settle();
		const height_before = text_el(container).getBoundingClientRect().height;

		session.apply(session.tr.insert_text(sentence.repeat(2)));
		await settle();

		expect(text_el(container).getBoundingClientRect().height).toBeGreaterThan(height_before);
		const caret = caret_rect(container, length + sentence.length * 2);
		expect(in_window(caret), describe_rect(caret)).toBe(true);
	});

	it('keeps a visible caret in place when typing in a tall paragraph whose top is visible', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		focus_canvas(container);
		add_page_spacer();
		await scroll_window_by(text_el(container).getBoundingClientRect().top - 50);
		const offset = offset_above(container, sentence.length * 150, window.innerHeight - 10);
		expect(offset).toBeGreaterThan(0);
		const scroll_before = window.scrollY;

		set_caret(session, offset);
		await settle();
		session.apply(session.tr.insert_text('x'));
		await settle();

		expect(window.scrollY).toBe(scroll_before);
	});

	it('keeps a visible caret in place when typing in a short paragraph cut off at the bottom', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		// Shorten the paragraph to half the window
		const half = offset_above(
			container,
			sentence.length * 150,
			text_el(container).getBoundingClientRect().top + window.innerHeight / 2
		);
		const tr = session.tr;
		tr.set(description_path, {
			content: sentence.repeat(150).slice(0, half),
			marks: [],
			annotations: []
		});
		session.apply(tr);
		await settle();
		focus_canvas(container);
		add_page_spacer('before');
		add_page_spacer('after');
		const r = text_el(container).getBoundingClientRect();
		expect(r.height).toBeLessThan(window.innerHeight);
		// Only the paragraph's top half is in the window
		await scroll_window_by(r.top - (window.innerHeight - r.height / 2));
		expect(text_el(container).getBoundingClientRect().bottom).toBeGreaterThan(window.innerHeight);
		expect(in_window(caret_rect(container, 0))).toBe(true);
		const scroll_before = window.scrollY;

		set_caret(session, 0);
		await settle();
		session.apply(session.tr.insert_text('x'));
		await settle();

		expect(window.scrollY).toBe(scroll_before);
	});

	it('reveals the caret by the adjacent character when the collapsed range has no box', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		focus_canvas(container);
		add_page_spacer();
		const r = text_el(container).getBoundingClientRect();
		await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
		// Collapsed ranges measure empty, as in Safari
		const original = Range.prototype.getBoundingClientRect;
		Range.prototype.getBoundingClientRect = function () {
			return this.collapsed ? new DOMRect(0, 0, 0, 0) : original.call(this);
		};
		try {
			set_caret(session, 0);
			await settle();
		} finally {
			Range.prototype.getBoundingClientRect = original;
		}

		const caret = caret_rect(container, 0);
		expect(in_window(caret), describe_rect(caret)).toBe(true);
	});

	it('keeps the revealed caret above a visual viewport shrunk by the keyboard', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTest, { session });
		await settle();
		focus_canvas(container);
		add_page_spacer();
		const keyboard_top = 300;
		expect(window.innerHeight).toBeGreaterThan(keyboard_top + 200);
		await scroll_window_by(text_el(container).getBoundingClientRect().top - 20);
		// A caret below the keyboard's top edge but inside the layout viewport
		const offset = offset_above(container, sentence.length * 150, window.innerHeight - 10);
		expect(caret_rect(container, offset).top).toBeGreaterThan(keyboard_top + 100);

		Object.defineProperty(window, 'visualViewport', {
			configurable: true,
			value: {
				offsetLeft: 0,
				offsetTop: 0,
				width: window.innerWidth,
				height: keyboard_top,
				scale: 1,
				addEventListener() {},
				removeEventListener() {}
			}
		});
		try {
			set_caret(session, offset);
			await settle();
		} finally {
			delete (window as { visualViewport?: unknown }).visualViewport;
		}

		const caret = caret_rect(container, offset);
		expect(caret.top >= 0 && caret.bottom <= keyboard_top + 1, describe_rect(caret)).toBe(true);
	});

	it('scrolls an embedding scroller, not the window, to reveal the caret', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTestInScroller, { session, height: 300 });
		await settle();
		const scroller = container.querySelector('.test-scroller') as HTMLElement;
		focus_canvas(container);
		const r = text_el(container).getBoundingClientRect();
		scroller.scrollTop += r.top - scroller.getBoundingClientRect().top + r.height / 2;
		await settle();
		const scroll_y = window.scrollY;
		const inside_scroller = (c: DOMRect) => {
			const s = scroller.getBoundingClientRect();
			return c.top >= s.top && c.bottom <= s.bottom;
		};
		expect(inside_scroller(caret_rect(container, 0))).toBe(false);

		set_caret(session, 0);
		await settle();

		const caret = caret_rect(container, 0);
		expect(inside_scroller(caret), describe_rect(caret)).toBe(true);
		expect(window.scrollY).toBe(scroll_y);
	});

	it('keeps the revealed caret clear of the scroller scroll-padding', async () => {
		const session = long_text_session(150);
		const { container } = await render(SveditTestInScroller, {
			session,
			height: 400,
			scroll_padding_bottom: 100
		});
		await settle();
		const scroller = container.querySelector('.test-scroller') as HTMLElement;
		focus_canvas(container);
		// Halfway, so the scroller has room to scroll past it
		const offset = sentence.length * 75;
		expect(caret_rect(container, offset).top).toBeGreaterThan(
			scroller.getBoundingClientRect().bottom
		);

		set_caret(session, offset);
		await settle();

		const caret = caret_rect(container, offset);
		const band_bottom = scroller.getBoundingClientRect().bottom - 100;
		// Inside the band, and moved no further than needed
		expect(caret.bottom, describe_rect(caret)).toBeLessThanOrEqual(band_bottom + 1);
		expect(caret.bottom, describe_rect(caret)).toBeGreaterThan(band_bottom - 5);
	});

	describe('after an ingest', () => {
		const text = (content: string) => ({ content, marks: [], annotations: [] });

		/** The collapsed DOM selection's rect, or null without one. */
		function dom_caret_rect() {
			const dom_selection = window.getSelection();
			if (!dom_selection?.rangeCount || !dom_selection.isCollapsed) return null;
			return dom_selection.getRangeAt(0).getBoundingClientRect();
		}

		/** Counts DOM selection writes while `fn` runs and the bindings settle. */
		async function count_dom_selection_writes(fn: () => void) {
			const original = Selection.prototype.setBaseAndExtent;
			let writes = 0;
			Selection.prototype.setBaseAndExtent = function (...args) {
				writes++;
				return original.apply(this, args);
			};
			try {
				fn();
				await settle();
			} finally {
				Selection.prototype.setBaseAndExtent = original;
			}
			return writes;
		}

		it('does not scroll to a caret that a remote insert before it moved', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			// The user scrolls away to read further down
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 10))).toBe(false);
			const scroll_before = window.scrollY;

			const content = session.get(description_path).content;
			session.ingest([['set', ['story_1', 'description'], text('ab' + content)]], {
				origin: 'peer'
			});
			await settle();

			expect(session.selection).toMatchObject({ anchor_offset: 12, focus_offset: 12 });
			expect(window.scrollY).toBe(scroll_before);
			// The DOM selection still follows the moved caret
			const caret = dom_caret_rect();
			expect(caret).not.toBeNull();
			expect(caret.top).toBeCloseTo(caret_rect(container, 12).top, 0);
			expect(caret.left).toBeCloseTo(caret_rect(container, 12).left, 0);
		});

		it('does not rewrite the DOM selection when a remote change leaves the caret alone', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			set_caret(session, 5);
			await settle();
			const selection_before = session.selection;

			const writes = await count_dom_selection_writes(() =>
				session.ingest([['set', ['story_1', 'title'], text('Remote title')]], { origin: 'peer' })
			);

			expect(session.get(['story_1', 'title']).content).toBe('Remote title');
			expect(session.selection).toBe(selection_before);
			expect(writes).toBe(0);
			const caret = dom_caret_rect();
			expect(caret).not.toBeNull();
			expect(caret.top).toBeCloseTo(caret_rect(container, 5).top, 0);
			expect(caret.left).toBeCloseTo(caret_rect(container, 5).left, 0);
		});

		it('reveals a caret that the user moves after an ingest', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			session.ingest([['set', ['story_1', 'title'], text('Remote title')]], { origin: 'peer' });
			await settle();
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 0))).toBe(false);

			set_caret(session, 0);
			await settle();

			const caret = caret_rect(container, 0);
			expect(in_window(caret), describe_rect(caret)).toBe(true);
		});

		it('reveals the caret when a local change follows an ingest in the same task', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 0))).toBe(false);

			session.ingest([['set', ['story_1', 'title'], text('Remote title')]], { origin: 'peer' });
			set_caret(session, 0);
			session.apply(session.tr.insert_text('x'));
			await settle();

			const caret = caret_rect(container, 1);
			expect(in_window(caret), describe_rect(caret)).toBe(true);
		});

		it('reveals the caret when an ingest that keeps the selection follows a local change in the same task', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 0))).toBe(false);

			// As a host flushing queued peer ops after the composed text applied
			set_caret(session, 0);
			session.apply(session.tr.insert_text('x'));
			session.ingest([['set', ['story_1', 'title'], text('Remote title')]], { origin: 'peer' });
			await settle();

			const caret = caret_rect(container, 1);
			expect(in_window(caret), describe_rect(caret)).toBe(true);
		});

		it('reveals the caret when an ingest that keeps the selection follows a selection-only move in the same task', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 0))).toBe(false);

			// As a host moving the caret, then flushing queued peer ops
			set_caret(session, 0);
			session.ingest([['set', ['story_1', 'title'], text('Remote title')]], { origin: 'peer' });
			await settle();

			const caret = caret_rect(container, 0);
			expect(in_window(caret), describe_rect(caret)).toBe(true);
		});

		it('reveals the caret when an ingest that moves the selection follows a local change in the same task', async () => {
			const session = long_text_session(150);
			const { container } = await render(SveditTest, { session });
			await settle();
			focus_canvas(container);
			add_page_spacer();
			set_caret(session, 10);
			await settle();
			const r = text_el(container).getBoundingClientRect();
			await scroll_window_by(r.top + r.height / 2 - window.innerHeight / 2);
			expect(in_window(caret_rect(container, 0))).toBe(false);

			set_caret(session, 0);
			session.apply(session.tr.insert_text('x'));
			// A queued peer splice at the start of the same text shifts the caret
			const description_id = session.get(['page_1', 'body', 0]).id;
			session.ingest([['splice', [description_id, 'description'], 0, 0, 'ab']], {
				origin: 'peer'
			});
			const shifted = session.selection;
			expect(shifted?.type === 'text' && shifted.anchor_offset).toBe(3);
			await settle();

			const caret = caret_rect(container, 3);
			expect(in_window(caret), describe_rect(caret)).toBe(true);
		});
	});
});

describe('node caret reveal in an embedding scroller', () => {
	it('reveals a middle gap whose flank nodes are clipped by the scroller but inside the window', async () => {
		const session = make_story_session(3);
		const { container } = await render(SveditTestInScroller, { session, height: 120 });
		await settle();
		const scroller = container.querySelector('.test-scroller') as HTMLElement;
		const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
		canvas.focus({ preventScroll: true });
		scroller.scrollTop = 0;
		await settle();
		const node_after = element_at(container, 'page_1__body__0__buttons__1', 'node') as HTMLElement;
		const s = scroller.getBoundingClientRect();
		const before = node_after.getBoundingClientRect();
		// Hidden by the scroller, though the window alone would show it
		expect(before.top).toBeGreaterThanOrEqual(s.bottom);
		expect(before.top).toBeLessThan(window.innerHeight);

		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await settle();

		const after = node_after.getBoundingClientRect();
		expect(after.bottom > s.top && after.top < s.bottom, JSON.stringify(after)).toBe(true);
	});
});

describe('focus_canvas', () => {
	it('does not scroll to the canvas, which the selection render does where needed', async () => {
		// Below the fold, so focusing the canvas would bring it into view
		const spacer = document.createElement('div');
		spacer.style.height = '3000px';
		document.body.prepend(spacer);
		try {
			const session = make_story_session(2);
			await render(SveditTest, { session });
			await settle();
			window.scrollTo(0, 0);
			await settle();
			context().focus_canvas();
			await settle();
			expect(document.activeElement?.classList.contains('svedit-canvas')).toBe(true);
			expect(window.scrollY).toBe(0);
		} finally {
			spacer.remove();
		}
	});
});
