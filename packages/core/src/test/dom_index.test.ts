/**
 * The lookups between the DOM and the document. No element carries a path:
 * each registers under its name with a function that computes its path, so
 * an insert elsewhere changes no element and every lookup is current.
 */
import { describe, it, expect, vi } from 'vitest';
import {
	DomIndex,
	Session,
	define_document_schema,
	dom_index_of,
	gap_of,
	path_of
} from '../lib/index.js';
import type { DocumentPath } from '../lib/index.js';

const t = (content: string) => ({ content, marks: [], annotations: [] });
const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: { type: 'node_array', node_types: ['paragraph'], default_node_type: 'paragraph' }
		}
	},
	paragraph: {
		kind: 'text',
		properties: { content: { type: 'text', allow_newlines: true } }
	}
});

function make_session(ids: string[]) {
	const nodes: Record<string, any> = {
		page_1: { id: 'page_1', type: 'page', body: arr(ids) }
	};
	for (const id of ids) nodes[id] = { id, type: 'paragraph', content: t(id) };
	return new Session(schema, { document_id: 'page_1', nodes }, {} as any);
}

const BODY: DocumentPath = ['page_1', 'body'];

/** Renders the body the way a binding does: every element registered by name, its path read from the session. */
function mount(session: Session<any>, index: DomIndex) {
	const canvas = document.createElement('div');
	const array_el = document.createElement('div');
	canvas.append(array_el);
	const stops = [index.attach(canvas), index.register_array(array_el, 'page_1__body', () => BODY)];
	const index_of = (id: string) => (session.get(BODY).nodes as string[]).indexOf(id);
	const elements = new Map<string, { node: HTMLElement; text: HTMLElement; gap: HTMLElement }>();
	const add = (id: string) => {
		const gap = document.createElement('div');
		const node = document.createElement('div');
		const text = document.createElement('p');
		const inner = document.createElement('span');
		text.append(inner);
		node.append(text);
		array_el.append(gap, node);
		stops.push(
			index.register_gap(
				gap,
				'page_1__body',
				id,
				() => BODY,
				() => index_of(id)
			),
			index.register_node(node, id, () => [...BODY, index_of(id)]),
			index.register_property(text, 'text', id, 'content', () => [...BODY, index_of(id), 'content'])
		);
		elements.set(id, { node, text, gap });
	};
	for (const id of session.get(BODY).nodes as string[]) add(id);
	const last_gap = document.createElement('div');
	array_el.append(last_gap);
	stops.push(
		index.register_gap(
			last_gap,
			'page_1__body',
			'',
			() => BODY,
			() => session.get(BODY).nodes.length
		)
	);
	return { canvas, array_el, elements, last_gap, add, stop: () => stops.forEach((stop) => stop()) };
}

describe('DomIndex', () => {
	it('maps elements to paths and paths to elements', () => {
		const session = make_session(['a', 'b', 'c']);
		const index = new DomIndex(() => session);
		const { canvas, array_el, elements, last_gap } = mount(session, index);
		const b = elements.get('b')!;

		expect(dom_index_of(canvas)).toBe(index);
		expect(path_of(b.node)).toEqual([...BODY, 1]);
		expect(path_of(b.text)).toEqual([...BODY, 1, 'content']);
		// An element inside a property has the property's path
		expect(path_of(b.text.firstElementChild)).toEqual([...BODY, 1, 'content']);
		expect(path_of(array_el)).toEqual(BODY);
		expect(path_of(canvas)).toBeNull();
		expect(path_of(null)).toBeNull();

		expect(index.node_at([...BODY, 1])).toBe(b.node);
		expect(index.property_at([...BODY, 1, 'content'])).toBe(b.text);
		expect(index.array_at(BODY)).toBe(array_el);
		expect(index.element_at([...BODY, 1])).toBe(b.node);
		expect(index.element_at([...BODY, 1, 'content'])).toBe(b.text);
		expect(index.element_at(BODY)).toBe(array_el);

		expect(gap_of(b.gap)).toEqual({ path: BODY, offset: 1 });
		expect(gap_of(last_gap)).toEqual({ path: BODY, offset: 3 });
		expect(gap_of(b.node)).toBeNull();
		expect(index.gap_at(BODY, 1)).toBe(b.gap);
		expect(index.gap_at(BODY, 3)).toBe(last_gap);
		// A gap is not part of a node or a property
		expect(path_of(b.gap)).toEqual(BODY);
	});

	it('follows an insert without any element changing', () => {
		const session = make_session(['a', 'b']);
		const index = new DomIndex(() => session);
		const { elements, last_gap, add } = mount(session, index);
		const b = elements.get('b')!;
		const before = b.node.outerHTML;

		const tr = session.tr;
		tr.create({ id: 'new', type: 'paragraph', content: t('new') });
		tr.set(BODY, arr(['new', 'a', 'b']));
		session.apply(tr);
		add('new');

		expect(b.node.outerHTML).toBe(before);
		expect(path_of(b.node)).toEqual([...BODY, 2]);
		expect(path_of(b.text)).toEqual([...BODY, 2, 'content']);
		expect(index.node_at([...BODY, 2])).toBe(b.node);
		expect(index.node_at([...BODY, 0])).toBe(elements.get('new')!.node);
		expect(gap_of(b.gap)).toEqual({ path: BODY, offset: 2 });
		expect(index.gap_at(BODY, 2)).toBe(b.gap);
		expect(index.gap_at(BODY, 3)).toBe(last_gap);
	});

	it('finds nothing at a path nothing renders, or that no longer resolves', () => {
		const session = make_session(['a']);
		const index = new DomIndex(() => session);
		mount(session, index);
		expect(index.node_at([...BODY, 5])).toBeNull();
		expect(index.property_at([...BODY, 5, 'content'])).toBeNull();
		expect(index.element_at(['nowhere', 'body', 0])).toBeNull();
		expect(index.element_at([])).toBeNull();
	});

	it('forgets an element when its registration ends', () => {
		const session = make_session(['a']);
		const index = new DomIndex(() => session);
		const { canvas, elements, stop } = mount(session, index);
		const a = elements.get('a')!;
		stop();
		expect(path_of(a.node)).toBeNull();
		expect(index.node_at([...BODY, 0])).toBeNull();
		expect(dom_index_of(canvas)).toBeUndefined();
	});

	it('hands a name over to the element that replaces another', () => {
		const session = make_session(['a']);
		const index = new DomIndex(() => session);
		const { elements } = mount(session, index);
		const old = elements.get('a')!.node;
		// A framework mounts the replacement first and removes the old element after
		const replacement = document.createElement('div');
		const stop_new = index.register_node(replacement, 'a', () => [...BODY, 0]);
		expect(index.node_at([...BODY, 0])).toBe(replacement);
		old.remove();
		expect(path_of(replacement)).toEqual([...BODY, 0]);
		stop_new();
		expect(index.node_at([...BODY, 0])).toBeNull();
	});

	it('warns when one path is rendered twice', async () => {
		const session = make_session(['a']);
		const index = new DomIndex(() => session);
		const { canvas, array_el } = mount(session, index);
		document.body.append(canvas);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const twin = document.createElement('div');
			array_el.append(twin);
			index.register_node(twin, 'a', () => [...BODY, 0]);
			await Promise.resolve();
			expect(warn).toHaveBeenCalledTimes(1);
			expect(String(warn.mock.calls[0][0])).toContain('rendered more than once');
		} finally {
			warn.mockRestore();
			canvas.remove();
		}
	});

	it('answers for its own editor when another is nested in one of its nodes', () => {
		const outer_session = make_session(['a']);
		const outer = new DomIndex(() => outer_session);
		const { elements } = mount(outer_session, outer);
		const inner_session = make_session(['x']);
		const inner = new DomIndex(() => inner_session);
		const inner_mount = mount(inner_session, inner);
		elements.get('a')!.node.append(inner_mount.canvas);
		const x = inner_mount.elements.get('x')!;

		expect(inner.path_of(x.text)).toEqual([...BODY, 0, 'content']);
		// To the outer editor the inner one is content of its node
		expect(outer.path_of(x.text)).toEqual([...BODY, 0]);
		expect(outer.path_of(inner_mount.canvas)).toEqual([...BODY, 0]);
		// The inner editor knows nothing outside its canvas
		expect(inner.path_of(inner_mount.canvas)).toBeNull();
		expect(inner.path_of(elements.get('a')!.node)).toBeNull();
	});
});
