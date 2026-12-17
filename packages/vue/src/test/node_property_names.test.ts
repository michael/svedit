/**
 * A `node` property mounted as a copy: the page shows one nav from `header`
 * and from `footer`. The footer is copy 1, the DOM index finds it by its
 * path, and when the header stops referencing the nav the footer is renamed
 * and remounted, so its properties register under the new name.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-vue';
import { define_document_schema } from '@svedit/core';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import Session from '../lib/Session.js';
import type { Document, DocumentNode, SveditContext } from '../lib/types.js';
import { app_config } from '../routes/demo_config.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.vue';
import SveditContextProbe from './testing_components/SveditContextProbe.vue';
import NavPage from './testing_components/NavPage.vue';
import Nav from './testing_components/Nav.vue';
import { settle } from './test_utils.js';

// The demo's schema with a page whose nav is one node referenced from two
// node properties
const nav_schema = define_document_schema({
	...document_schema,
	lab_page: {
		kind: 'document',
		properties: {
			header: { type: 'node', node_types: ['nav'] },
			body: document_schema.page.properties.body,
			footer: { type: 'node', node_types: ['nav'] },
			keywords: { type: 'string_array' },
			daily_visitors: { type: 'integer_array' },
			created_at: { type: 'datetime' }
		}
	},
	nav: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['button'], default_node_type: 'button' }
		}
	}
});

const t = (content: string) => ({ content, marks: [], annotations: [] });
const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/** The Svedit context, published by the context probe (the config's `overlays`). */
function context(): SveditContext {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const items = ['home', 'about'].map((id) =>
		add({ id, type: 'button', content: t(id), href: '#' })
	);
	add({ id: 'nav_1', type: 'nav', items: arr(items) });
	add({ id: 'p_1', type: 'paragraph', content: t('Body.') });
	add({
		id: 'perf_page',
		type: 'lab_page',
		header: 'nav_1',
		body: arr(['p_1']),
		footer: 'nav_1',
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	});
	const doc: Document = { document_id: 'perf_page', nodes };
	return new Session(nav_schema, doc, {
		...app_config,
		node_components: { ...app_config.node_components, lab_page: NavPage, nav: Nav },
		system_components: { ...app_config.system_components, overlays: SveditContextProbe },
		visibility_culling: false
	});
}

describe('a node property mounted twice', () => {
	it('names the copies and finds each by its path', async () => {
		const session = make_session();
		const { container } = await render(SveditTestWithKeymap, { props: { session } });
		await settle();
		const ctx = context();
		const navs = [...container.querySelectorAll<HTMLElement>('[data-node-id="nav_1"]')];
		expect(navs.map((el) => el.id)).toEqual(['nav_1', 'nav_1__1']);
		expect(ctx.element_at(['perf_page', 'header'])).toBe(navs[0]);
		expect(ctx.element_at(['perf_page', 'footer'])).toBe(navs[1]);
		expect(ctx.path_of(navs[1])).toEqual(['perf_page', 'footer']);
		const footer_text = navs[1].querySelector<HTMLElement>('[data-type="text"]')!;
		expect(ctx.element_at(['perf_page', 'footer', 'items', 0, 'content'])).toBe(footer_text);
		expect(getComputedStyle(footer_text).getPropertyValue('anchor-name')).toBe(
			'--p-home__1__content'
		);
	});

	it('renames and remounts the footer when the header stops sharing its nav', async () => {
		const session = make_session();
		const { container } = await render(SveditTestWithKeymap, { props: { session } });
		await settle();
		const ctx = context();
		const tr = session.tr;
		tr.create({ id: 'other', type: 'button', content: t('other'), href: '#' });
		tr.create({ id: 'nav_2', type: 'nav', items: arr(['other']) });
		tr.set(['perf_page', 'header'], 'nav_2');
		session.apply(tr);
		await settle();
		// The footer is copy 0 now: its name is the bare id, and it remounted
		const footer = container.querySelector<HTMLElement>('[data-node-id="nav_1"]')!;
		expect(footer.id).toBe('nav_1');
		expect(ctx.element_at(['perf_page', 'footer'])).toBe(footer);
		expect(ctx.element_at(['perf_page', 'header'])!.id).toBe('nav_2');
		const footer_text = footer.querySelector<HTMLElement>('[data-type="text"]')!;
		expect(getComputedStyle(footer_text).getPropertyValue('anchor-name')).toBe('--p-home__content');
		expect(ctx.element_at(['perf_page', 'footer', 'items', 0, 'content'])).toBe(footer_text);
		// The remounted copy holds its own selection
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		await settle();
		session.selection = {
			type: 'text',
			path: ['perf_page', 'footer', 'items', 0, 'content'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await settle();
		const focused = [...container.querySelectorAll<HTMLElement>('[data-type="text"].focused')];
		expect(focused).toEqual([footer_text]);
	});
});
