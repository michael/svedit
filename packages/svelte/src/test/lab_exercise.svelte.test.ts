/**
 * The lab's shared document, exercised at every position (exercise.ts): one
 * nav mounted from `header` and `footer`, two tables each mounted twice, as
 * `?shared=` builds it (lab_schema.ts). Shared nodes name their copies by
 * position, so every position is its own case. This is the test that catches
 * Enter in a lab table throwing for want of a row inserter.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import Session from '../lib/Session.svelte.js';
import type { Document, DocumentNode } from '../lib/types.js';
import { element_at } from '@svedit/demo-shared/src/test_dom.js';
import { lab_config, lab_schema } from '../routes/perftest/lab/lab_schema.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.svelte';
import { check, exercise } from './exercise.js';

const t = (content: string) => ({ content, marks: [], annotations: [] });
const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/** Svelte's flush, then one macrotask, by which the selection has rendered. */
async function flush() {
	await tick();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

/** A keydown on the canvas, which bubbles to the window's KeyMapper. */
function press_enter(target: Element) {
	target.dispatchEvent(
		new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
	);
}

/** The lab's shared document, small. */
function make_doc(): Document {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const button = (id: string) => add({ id, type: 'button', content: t(id), href: '#' });
	const table = (id: string) =>
		add({
			id,
			type: 'table',
			rows: arr(
				[0, 1].map((r) =>
					add({
						id: `${id}_row_${r}`,
						type: 'row',
						cells: arr(
							[0, 1].map((c) =>
								add({ id: `${id}_cell_${r}_${c}`, type: 'table_cell', content: t(`${r}.${c}`) })
							)
						)
					})
				)
			)
		});
	add({ id: 'nav_1', type: 'nav', items: arr(['nav_home', 'nav_about', 'nav_blog'].map(button)) });
	const body = [
		add({ id: 'p_1', type: 'paragraph', content: t('First paragraph.') }),
		table('table_1'),
		add({ id: 'h_1', type: 'heading_2', content: t('Heading') }),
		add({
			id: 'story_1',
			type: 'story',
			layout: 'image-left',
			image: '',
			title: t('Story'),
			description: t('Story description.'),
			buttons: arr([button('story_btn_1'), button('story_btn_2')])
		}),
		'table_1',
		add({
			id: 'list_1',
			type: 'list',
			layout: 'square',
			list_items: arr(
				['a', 'b'].map((i) => add({ id: `item_${i}`, type: 'list_item', content: t(`Item ${i}`) }))
			)
		}),
		table('table_2'),
		add({ id: 'p_2', type: 'paragraph', content: t('Between the tables.') }),
		'table_2',
		add({ id: 'p_3', type: 'paragraph', content: t('Last paragraph.') })
	];
	add({
		id: 'lab_1',
		type: 'lab_page',
		header: 'nav_1',
		body: arr(body),
		footer: 'nav_1',
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	});
	return { document_id: 'lab_1', nodes };
}

// Culling off: the check needs every node mounted
function make_session() {
	return new Session(lab_schema, make_doc(), { ...lab_config, visibility_culling: false });
}

exercise('the lab’s shared document, exercised', make_session, {
	arrays: 'every offset',
	positions: 'every'
});

describe('the lab’s shared nav', () => {
	let errors: ReturnType<typeof vi.spyOn>;
	let warnings: ReturnType<typeof vi.spyOn>;
	function watch_console() {
		errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
	}
	afterEach(() => {
		const errored = errors.mock.calls.map((call) => String(call[0])).join('\n');
		const warned = warnings.mock.calls
			.map((call) => String(call[0]))
			.filter((message) => message.includes('[svedit]'))
			.join('\n');
		errors.mockRestore();
		warnings.mockRestore();
		expect(errored, 'console errors').toBe('');
		expect(warned, 'svedit warnings').toBe('');
	});

	it('editing the footer nav edits the header nav, and both keep their own chrome', async () => {
		watch_console();
		const session = make_session();
		const { container } = await render(SveditTestWithKeymap, { session });
		await flush();
		const canvas = container.querySelector<HTMLElement>('.svedit-canvas')!;
		canvas.focus();
		await flush();
		// A button added after the footer's first item shows up in the header too
		session.selection = {
			type: 'node',
			path: ['lab_1', 'footer', 'items'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await flush();
		press_enter(canvas);
		await flush();
		expect(session.get(['lab_1', 'header', 'items']).nodes.length).toBe(4);
		check(container, session, 'button added in the footer');
		const header = element_at(container, ['lab_1', 'header'], 'node')!;
		const footer = element_at(container, ['lab_1', 'footer'], 'node')!;
		expect(header.id).toBe('nav_1');
		expect(footer.id).toBe('nav_1__1');
		expect(header.querySelectorAll('[data-type="node"]').length).toBe(4);
		expect(footer.querySelectorAll('[data-type="node"]').length).toBe(4);
		// The caret landed in the footer's new button, and only there
		expect(session.selection?.type).toBe('text');
		const focused = container.querySelectorAll('[data-type="text"].focused');
		expect(focused.length).toBe(1);
		expect(footer.contains(focused[0])).toBe(true);
		// Typing there changes the header's copy of the same node
		const tr = session.tr;
		tr.insert_text('New');
		session.apply(tr);
		await flush();
		check(container, session, 'typed in the footer');
		const header_texts = [...header.querySelectorAll('[data-type="text"]')].map(
			(el) => el.textContent
		);
		expect(header_texts[1]).toBe('New');
	}, 60_000);
});
