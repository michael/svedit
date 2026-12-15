import { afterEach, describe, it, expect } from 'vitest';
import {
	arrays_under_press,
	get_anchor_pins,
	get_selection_pins,
	node_selection_marks,
	selected_keys,
	selection_endpoint_keys,
	should_position_gap
} from '../lib/nesting.js';

// A press on empty space of a node or a node array may be meant for a
// hidden gap of an array there (arrays_under_press). A press on a control
// operates the control.

let canvas: HTMLElement | null = null;

function mount(html: string): HTMLElement {
	canvas = document.createElement('div');
	canvas.className = 'svedit-canvas';
	canvas.setAttribute('contenteditable', 'true');
	canvas.innerHTML = html;
	document.body.append(canvas);
	return canvas;
}

function press(target: Element, init: MouseEventInit = {}): MouseEvent {
	const event = new MouseEvent('mousedown', { bubbles: true, button: 0, ...init });
	// An event has a target once it was dispatched
	target.dispatchEvent(event);
	return event;
}

afterEach(() => {
	canvas?.remove();
	canvas = null;
});

const NODE = `
	<div data-type="node_array" data-array-id="page__body">
		<div data-type="node" id="card">
			<div class="surface">surface</div>
			<button class="plain-button">Add</button>
			<a class="link" href="#x"><span class="link-inner">More</span></a>
			<details><summary class="summary">Question</summary></details>
			<label class="label-for" for="field">Label</label>
			<label class="label-around"><i class="label-text">Label</i><input type="checkbox" /></label>
			<input class="input" id="field" />
			<select class="select"></select>
			<textarea class="textarea"></textarea>
			<span class="role-button" role="button">Do</span>
			<span class="role-link" role="link">Go</span>
			<span class="role-checkbox" role="checkbox">On</span>
			<span class="role-switch" role="switch">On</span>
			<span class="role-tab" role="tab">Tab</span>
			<span class="role-menuitem" role="menuitem">Item</span>
			<span class="role-option" role="option">Option</span>
			<span class="focusable" tabindex="0">Focus</span>
			<label class="label-wrapper"><i class="label-wrapper-inner">Wrapper</i></label>
			<span class="scripted-focus" tabindex="-1">Focus</span>
			<a class="anchor-name">No link</a>
			<div class="island" contenteditable="false"><i class="island-inner">::</i></div>
			<div data-type="text" class="text">Text</div>
			<div data-type="node_array" data-array-id="card__items">
				<div data-type="node" id="inner">
					<div data-type="node_array" data-array-id="inner__items"></div>
				</div>
			</div>
		</div>
	</div>`;

describe('arrays_under_press', () => {
	it("takes a press on a node's own surface as a press on its arrays", () => {
		const el = mount(NODE);
		const arrays = arrays_under_press(press(el.querySelector('.surface')!), el);
		expect(arrays.map((array) => array.dataset.arrayId)).toEqual(['card__items']);
	});

	it('takes a press on an array as a press on that array', () => {
		const el = mount(NODE);
		const array = el.querySelector('[data-array-id="card__items"]')!;
		expect(arrays_under_press(press(array), el)).toEqual([array]);
	});

	it('leaves a press on a control inside the node to the control', () => {
		const el = mount(NODE);
		for (const selector of [
			'.plain-button',
			'.link',
			'.link-inner',
			'.summary',
			'.label-for',
			'.label-around',
			'.label-text',
			'.input',
			'.select',
			'.textarea',
			'.role-button',
			'.role-link',
			'.role-checkbox',
			'.role-switch',
			'.role-tab',
			'.role-menuitem',
			'.role-option',
			'.focusable'
		]) {
			const arrays = arrays_under_press(press(el.querySelector(selector)!), el);
			expect(arrays, selector).toEqual([]);
		}
	});

	it('takes a press on an element that operates nothing as a press on the surface', () => {
		const el = mount(NODE);
		for (const selector of [
			'.label-wrapper',
			'.label-wrapper-inner',
			'.scripted-focus',
			'.anchor-name',
			'.island',
			'.island-inner'
		]) {
			const arrays = arrays_under_press(press(el.querySelector(selector)!), el);
			expect(
				arrays.map((array) => array.dataset.arrayId),
				selector
			).toEqual(['card__items']);
		}
	});

	it('takes a node or an array that can be focused as itself', () => {
		const el = mount(NODE);
		const array = el.querySelector<HTMLElement>('[data-array-id="card__items"]')!;
		array.tabIndex = 0;
		expect(arrays_under_press(press(array), el)).toEqual([array]);
		const card = el.querySelector<HTMLElement>('#card')!;
		card.tabIndex = 0;
		expect(arrays_under_press(press(card.querySelector('.surface')!), el)).toEqual([array]);
		el.tabIndex = 0;
		expect(arrays_under_press(press(card.querySelector('.surface')!), el)).toEqual([array]);
	});

	it('still takes a press on a node inside a control of an outer node', () => {
		const el = mount(`
			<div data-type="node" id="outer">
				<label>
					<div data-type="node" id="card">
						<div class="surface">surface</div>
						<div data-type="node_array" data-array-id="card__items"></div>
					</div>
				</label>
			</div>`);
		const arrays = arrays_under_press(press(el.querySelector('.surface')!), el);
		expect(arrays.map((array) => array.dataset.arrayId)).toEqual(['card__items']);
	});

	it('leaves text, another button and a press with a modifier alone', () => {
		const el = mount(NODE);
		expect(arrays_under_press(press(el.querySelector('.text')!), el)).toEqual([]);
		expect(arrays_under_press(press(el.querySelector('.surface')!, { button: 2 }), el)).toEqual([]);
		expect(
			arrays_under_press(press(el.querySelector('.surface')!, { shiftKey: true }), el)
		).toEqual([]);
	});
});

describe('should_position_gap', () => {
	const near = (before: boolean, after: boolean) => (side: 'before' | 'after') =>
		side === 'before' ? before : after;
	const edge = (first: boolean, last: boolean) => () => ({ first, last });

	it('wants both nodes near for a gap between two', () => {
		expect(should_position_gap('mid', near(true, true), edge(false, false))).toBe(true);
		expect(should_position_gap('mid', near(true, false), edge(true, true))).toBe(false);
		expect(should_position_gap('mid', near(false, true), edge(true, true))).toBe(false);
	});

	it('wants an edge gap to have its node near and at the edge of the array', () => {
		expect(should_position_gap('first', near(false, true), edge(true, false))).toBe(true);
		expect(should_position_gap('first', near(false, true), edge(false, true))).toBe(false);
		expect(should_position_gap('first', near(true, false), edge(true, true))).toBe(false);
		expect(should_position_gap('last', near(true, false), edge(false, true))).toBe(true);
		expect(should_position_gap('last', near(true, false), edge(true, false))).toBe(false);
		expect(should_position_gap('last', near(true, false), () => undefined)).toBe(false);
	});

	it('asks an empty array for its placeholder alone', () => {
		const asked: string[] = [];
		const is_near = (side: 'before' | 'after') => (asked.push(side), true);
		expect(should_position_gap('empty', is_near, () => (asked.push('edge'), undefined))).toBe(true);
		expect(asked).toEqual(['after']);
	});
});

describe('selected_keys', () => {
	const keys = ['a', 'b', 'c', 'd', 'e'];

	it('gives the keys between the two offsets, in document order', () => {
		expect(selected_keys({ anchor_offset: 1, focus_offset: 4 }, keys)).toEqual(['b', 'c', 'd']);
		expect(selected_keys({ anchor_offset: 4, focus_offset: 1 }, keys)).toEqual(['b', 'c', 'd']);
		expect(selected_keys({ anchor_offset: 0, focus_offset: 5 }, keys)).toEqual(keys);
	});

	it('gives none for a node caret and without a selection', () => {
		expect(selected_keys({ anchor_offset: 2, focus_offset: 2 }, keys)).toEqual([]);
		expect(selected_keys(null, keys)).toEqual([]);
	});

	it('stops at the end of the array', () => {
		expect(selected_keys({ anchor_offset: 3, focus_offset: 9 }, keys)).toEqual(['d', 'e']);
	});
});

describe('selection_endpoint_keys', () => {
	const keys = ['a', 'b', 'c'];

	it('names each endpoint by the item after its gap', () => {
		expect(selection_endpoint_keys({ anchor_offset: 0, focus_offset: 2 }, keys, '')).toEqual([
			'a',
			'c'
		]);
		expect(selection_endpoint_keys({ anchor_offset: 2, focus_offset: 0 }, keys, '')).toEqual([
			'c',
			'a'
		]);
	});

	it('names the gap after the last item, and that of an empty array, by the end key', () => {
		expect(selection_endpoint_keys({ anchor_offset: 1, focus_offset: 3 }, keys, '')).toEqual([
			'b',
			''
		]);
		expect(selection_endpoint_keys({ anchor_offset: 0, focus_offset: 0 }, [], '')).toEqual(['']);
	});

	it('names the gap of a node caret once, and nothing without a selection', () => {
		expect(selection_endpoint_keys({ anchor_offset: 1, focus_offset: 1 }, keys, '')).toEqual(['b']);
		expect(selection_endpoint_keys(null, keys, '')).toEqual([]);
	});
});

describe('get_selection_pins and get_anchor_pins', () => {
	const source = {
		get: () => ({ nodes: ['a', 'b', 'c', 'd', 'e', 'f'] }),
		shares_nodes: false
	} as never;
	const selection = { type: 'node', path: ['page', 'body'], anchor_offset: 1, focus_offset: 5 };

	it('lists every selected item, the ends apart', () => {
		expect([...get_selection_pins(selection as never, source)]).toEqual([
			['a', 'pinned'],
			['b', 'selected_end'],
			['c', 'selected'],
			['d', 'selected'],
			['e', 'selected_end'],
			['f', 'pinned']
		]);
	});

	it('leaves the items between the ends out of the anchor pins', () => {
		expect([...get_anchor_pins(selection as never, source)]).toEqual([
			['a', 'pinned'],
			['b', 'selected_end'],
			['e', 'selected_end'],
			['f', 'pinned']
		]);
	});
});

describe('node_selection_marks', () => {
	const source = {
		get: (path: unknown[]) => (path.length === 2 ? { nodes: ['a', 'b', 'c'] } : { id: 'page' }),
		shares_nodes: false
	} as never;

	it('gives the selected items, the endpoint gaps and their array', () => {
		const marks = node_selection_marks(
			{ type: 'node', path: ['page', 'body'], anchor_offset: 1, focus_offset: 3 } as never,
			source,
			''
		);
		expect(marks.array_id).toBe('page__body');
		expect([...marks.selected]).toEqual(['b', 'c']);
		expect(marks.endpoints).toEqual(['b', '']);
	});

	it('marks nothing for a text selection, no selection, and one that does not resolve', () => {
		const text = { type: 'text', path: ['page', 'body', 0, 'content'] } as never;
		for (const selection of [text, null]) {
			const marks = node_selection_marks(selection, source, '');
			expect([marks.array_id, marks.selected.size, marks.endpoints]).toEqual([null, 0, []]);
		}
		const broken = {
			get: () => {
				throw new Error('gone');
			},
			shares_nodes: false
		} as never;
		const node = { type: 'node', path: ['page', 'body'], anchor_offset: 0, focus_offset: 1 };
		expect(node_selection_marks(node as never, broken, '').array_id).toBe(null);
	});
});
