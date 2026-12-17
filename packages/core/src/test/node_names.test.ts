/**
 * One name per mounted node. A node the document references more than once is
 * mounted more than once, and every mount has a name of its own: the id for
 * the first copy in reading order, `<id>__<k>` for the copy with k earlier
 * copies. The names are computed from the document and a path by the helpers
 * in utils.ts, reading the copy numbers the Session keeps.
 */
import { describe, it, expect, vi } from 'vitest';
import {
	Session,
	define_document_schema,
	array_anchor_name,
	array_id_of,
	node_anchor_name,
	node_key_at,
	node_key_of,
	node_keys_of,
	property_anchor_name
} from '../lib/index.js';
import type { Document, DocumentNode } from '../lib/index.js';

const t = (content: string) => ({ content, marks: [], annotations: [] });
const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/** The `node:<id>` keys a change notified, without the `node:` prefix. */
function notified_nodes(session: Session<any>, change: () => void): string[] {
	const keys: string[] = [];
	const stop = session.subscribe((changed) => keys.push(...changed));
	try {
		change();
	} finally {
		stop();
	}
	return keys
		.filter((key) => key.startsWith('node:'))
		.map((key) => key.slice(5))
		.sort();
}

const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['paragraph', 'media', 'table', 'holder', 'nav', 'loop', 'pair'],
				mark_types: ['strong'],
				default_node_type: 'paragraph'
			}
		}
	},
	site: {
		kind: 'document',
		properties: {
			header: { type: 'node', node_types: ['nav'] },
			body: {
				type: 'node_array',
				node_types: ['paragraph', 'media', 'table', 'holder', 'nav'],
				default_node_type: 'paragraph'
			},
			footer: { type: 'node', node_types: ['nav'] }
		}
	},
	paragraph: {
		kind: 'text',
		properties: { content: { type: 'text', mark_types: ['strong'], allow_newlines: true } }
	},
	strong: { kind: 'mark', properties: {} },
	nav: {
		kind: 'block',
		properties: { items: { type: 'node_array', node_types: ['nav_item'] } }
	},
	nav_item: { kind: 'block', properties: { label: { type: 'text', allow_newlines: false } } },
	media: {
		kind: 'block',
		properties: { credits: { type: 'node_array', node_types: ['credit'] } }
	},
	credit: { kind: 'block', properties: { text: { type: 'text', allow_newlines: false } } },
	table: { kind: 'block', properties: { rows: { type: 'node_array', node_types: ['row'] } } },
	row: { kind: 'block', properties: { cells: { type: 'node_array', node_types: ['cell'] } } },
	cell: { kind: 'block', properties: { content: { type: 'text', allow_newlines: false } } },
	holder: { kind: 'block', properties: { child: { type: 'node', node_types: ['media'] } } },
	loop: { kind: 'block', properties: { next: { type: 'node_array', node_types: ['loop'] } } },
	pair: {
		kind: 'block',
		properties: {
			left: { type: 'node_array', node_types: ['paragraph'] },
			right: { type: 'node_array', node_types: ['paragraph'] }
		}
	}
});

function build(...list: DocumentNode[]): Record<string, DocumentNode> {
	const nodes: Record<string, DocumentNode> = {};
	for (const node of list) nodes[node.id] = node;
	return nodes;
}
function paragraph(id: string) {
	return { id, type: 'paragraph', content: t(id) };
}
function media(id: string, credit_id: string) {
	return [
		{ id: credit_id, type: 'credit', text: t('credit') },
		{ id, type: 'media', credits: arr([credit_id]) }
	];
}
function nav(id: string, item_ids: string[]) {
	return [
		...item_ids.map((item) => ({ id: item, type: 'nav_item', label: t(item) })),
		{ id, type: 'nav', items: arr(item_ids) }
	];
}
function table(id: string) {
	const nodes: DocumentNode[] = [];
	const rows = [0, 1].map((r) => {
		const cells = [0, 1].map((c) => {
			nodes.push({ id: `cell_${r}_${c}`, type: 'cell', content: t(`${r}.${c}`) });
			return `cell_${r}_${c}`;
		});
		nodes.push({ id: `row_${r}`, type: 'row', cells: arr(cells) });
		return `row_${r}`;
	});
	nodes.push({ id, type: 'table', rows: arr(rows) });
	return nodes;
}
function session_of(doc: Document) {
	return new Session(schema, doc, {});
}
function page(body: string[], ...nodes: DocumentNode[]) {
	return session_of({
		document_id: 'page_1',
		nodes: build(...nodes, { id: 'page_1', type: 'page', body: arr(body) })
	});
}

describe('one name per mounted node', () => {
	it('A: an unshared document names every node by its id and reads nothing else', () => {
		const session = page(['p_1', 'story_1'], paragraph('p_1'), ...media('story_1', 'credit_1'));
		expect(session.shares_nodes).toBe(false);
		expect(node_key_at(session, ['page_1', 'body'], 1)).toBe('story_1');
		expect(node_key_of(session, ['page_1', 'body', 1])).toBe('story_1');
		expect(node_key_of(session, ['page_1'])).toBe('page_1');
		expect(node_anchor_name(session, ['page_1', 'body', 1])).toBe('--n-story_1');
		expect(array_id_of(session, ['page_1', 'body'])).toBe('page_1__body');
		expect(array_id_of(session, ['page_1', 'body', 1, 'credits'])).toBe('story_1__credits');
		expect(property_anchor_name(session, ['page_1', 'body', 1, 'credits', 0, 'text'])).toBe(
			'--p-credit_1__text'
		);
		expect(session.copy_number('page_1', 'body', 'story_1', 0)).toBe(0);
		expect(node_keys_of(session, ['page_1', 'body'])).toBe(session.get(['page_1', 'body']).nodes);
	});

	it('B: the same node twice in one array numbers the second copy and everything below it', () => {
		const session = page(
			['p_1', 'media_1', 'p_2', 'media_1'],
			paragraph('p_1'),
			paragraph('p_2'),
			...media('media_1', 'credit_1')
		);
		expect(session.shares_nodes).toBe(true);
		const body = ['page_1', 'body'];
		expect(node_key_at(session, body, 1)).toBe('media_1');
		expect(node_key_at(session, body, 3)).toBe('media_1__1');
		expect(array_id_of(session, [...body, 1, 'credits'])).toBe('media_1__credits');
		expect(array_id_of(session, [...body, 3, 'credits'])).toBe('media_1__1__credits');
		expect(node_key_at(session, [...body, 1, 'credits'], 0)).toBe('credit_1');
		expect(node_key_at(session, [...body, 3, 'credits'], 0)).toBe('credit_1__1');
		expect(node_anchor_name(session, [...body, 3, 'credits', 0])).toBe('--n-credit_1__1');
		expect(property_anchor_name(session, [...body, 1, 'credits', 0, 'text'])).toBe(
			'--p-credit_1__text'
		);
		expect(property_anchor_name(session, [...body, 3, 'credits', 0, 'text'])).toBe(
			'--p-credit_1__1__text'
		);
		expect(array_anchor_name(session, [...body, 3, 'credits'])).toBe('--a-media_1__1__credits');
	});

	it('C: a nav in the header and the footer; the header is copy 0 because it comes first in the schema', () => {
		const session = session_of({
			document_id: 'site_1',
			nodes: build(...nav('nav_1', ['home', 'about']), paragraph('p_1'), {
				id: 'site_1',
				type: 'site',
				header: 'nav_1',
				body: arr(['p_1']),
				footer: 'nav_1'
			})
		});
		expect(node_key_of(session, ['site_1', 'header'])).toBe('nav_1');
		expect(node_key_of(session, ['site_1', 'footer'])).toBe('nav_1__1');
		expect(node_anchor_name(session, ['site_1', 'footer'])).toBe('--n-nav_1__1');
		expect(array_id_of(session, ['site_1', 'header', 'items'])).toBe('nav_1__items');
		expect(array_id_of(session, ['site_1', 'footer', 'items'])).toBe('nav_1__1__items');
		expect(node_key_at(session, ['site_1', 'header', 'items'], 0)).toBe('home');
		expect(node_key_at(session, ['site_1', 'footer', 'items'], 0)).toBe('home__1');
		expect(property_anchor_name(session, ['site_1', 'header', 'items', 0, 'label'])).toBe(
			'--p-home__label'
		);
		expect(property_anchor_name(session, ['site_1', 'footer', 'items', 0, 'label'])).toBe(
			'--p-home__1__label'
		);
	});

	it('D: a table twice names the rows and cells of the second copy', () => {
		const session = page(
			['p_1', 'table_1', 'table_1', 'p_2'],
			paragraph('p_1'),
			paragraph('p_2'),
			...table('table_1')
		);
		const first = ['page_1', 'body', 1];
		const second = ['page_1', 'body', 2];
		expect(node_key_of(session, second)).toBe('table_1__1');
		expect(array_id_of(session, [...first, 'rows'])).toBe('table_1__rows');
		expect(array_id_of(session, [...second, 'rows'])).toBe('table_1__1__rows');
		expect(node_key_at(session, [...first, 'rows'], 0)).toBe('row_0');
		expect(node_key_at(session, [...second, 'rows'], 0)).toBe('row_0__1');
		expect(array_id_of(session, [...second, 'rows', 0, 'cells'])).toBe('row_0__1__cells');
		expect(property_anchor_name(session, [...first, 'rows', 0, 'cells', 0, 'content'])).toBe(
			'--p-cell_0_0__content'
		);
		expect(property_anchor_name(session, [...second, 'rows', 0, 'cells', 0, 'content'])).toBe(
			'--p-cell_0_0__1__content'
		);
	});

	it('E: a copy of a copy follows its holder’s copy', () => {
		const session = page(
			['holder_a', 'holder_b', 'holder_b'],
			...media('x', 'credit_x'),
			{ id: 'holder_a', type: 'holder', child: 'x' },
			{ id: 'holder_b', type: 'holder', child: 'x' }
		);
		expect(node_key_of(session, ['page_1', 'body', 0, 'child'])).toBe('x');
		expect(node_key_of(session, ['page_1', 'body', 1, 'child'])).toBe('x__1');
		expect(node_key_of(session, ['page_1', 'body', 2, 'child'])).toBe('x__2');
		expect(node_key_of(session, ['page_1', 'body', 2])).toBe('holder_b__1');
		expect(array_id_of(session, ['page_1', 'body', 2, 'child', 'credits'])).toBe('x__2__credits');
		expect(node_key_at(session, ['page_1', 'body', 2, 'child', 'credits'], 0)).toBe('credit_x__2');
	});

	it('F: a long id costs three characters per copy', () => {
		const id = 'did_plc_ewvi7nxzyoun6zhxrhs64oiz';
		const session = page([id, id], paragraph(id));
		expect(node_key_at(session, ['page_1', 'body'], 0)).toBe(id);
		expect(node_key_at(session, ['page_1', 'body'], 1)).toBe(`${id}__1`);
	});

	it('numbers n mounts 0 to n-1', () => {
		const session = page(['p_1', 'p_1', 'p_1', 'p_1'], paragraph('p_1'));
		const names = [0, 1, 2, 3].map((i) => node_key_at(session, ['page_1', 'body'], i));
		expect(names).toEqual(['p_1', 'p_1__1', 'p_1__2', 'p_1__3']);
	});

	it('names a mark payload referenced by two ranges', () => {
		const session = page(
			['p_1'],
			{ id: 'strong_1', type: 'strong' },
			{
				id: 'p_1',
				type: 'paragraph',
				content: {
					content: 'one two three',
					marks: [
						{ start_offset: 0, end_offset: 3, node_id: 'strong_1' },
						{ start_offset: 8, end_offset: 13, node_id: 'strong_1' }
					],
					annotations: []
				}
			}
		);
		expect(session.shares_nodes).toBe(true);
		const content = ['page_1', 'body', 0, 'content'];
		expect(node_key_of(session, [...content, 'marks', 0, 'node_id'])).toBe('strong_1');
		expect(node_key_of(session, [...content, 'marks', 1, 'node_id'])).toBe('strong_1__1');
	});

	it('skips a cycle with a warning and still names the rest', () => {
		// A document with a cycle does not load; a transaction is not checked for one
		const session = page(
			['loop_a', 'p_1', 'p_1'],
			paragraph('p_1'),
			{ id: 'loop_a', type: 'loop', next: arr(['loop_b']) },
			{ id: 'loop_b', type: 'loop', next: arr([]) }
		);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const tr = session.tr;
			tr.set(['loop_b', 'next'], arr(['loop_a']));
			session.apply(tr);
			expect(warn).toHaveBeenCalledTimes(1);
			expect(String(warn.mock.calls[0][0])).toContain('cycle');
			expect(node_key_at(session, ['page_1', 'body', 0, 'next'], 0)).toBe('loop_b');
			expect(node_key_at(session, ['page_1', 'body'], 2)).toBe('p_1__1');
		} finally {
			warn.mockRestore();
		}
	});

	it('goes back to bare ids when the last second reference is removed, bumping the copy’s holder', () => {
		const session = page(
			['p_1', 'media_1', 'p_2', 'media_1'],
			paragraph('p_1'),
			paragraph('p_2'),
			...media('media_1', 'credit_1')
		);
		const notified = notified_nodes(session, () => {
			const tr = session.tr;
			tr.set(['page_1', 'body'], arr(['p_1', 'media_1', 'p_2']));
			session.apply(tr);
		});
		expect(session.shares_nodes).toBe(false);
		expect(node_key_at(session, ['page_1', 'body', 1, 'credits'], 0)).toBe('credit_1');
		expect(session.copy_number('media_1__1', 'credits', 'credit_1', 0)).toBe(0);
		// The page changed with the edit; media_1 held the renamed credit copy
		expect(notified).toEqual(['media_1', 'page_1']);
	});
});

describe('what an edit notifies', () => {
	const N = 200;
	function big_page() {
		const paragraphs = Array.from({ length: N }, (_, i) => paragraph(`p_${i}`));
		return page(
			paragraphs.map((p) => p.id),
			...paragraphs
		);
	}

	it('a text set in a document that shares nothing notifies its node alone', () => {
		const session = big_page();
		const notified = notified_nodes(session, () => {
			const tr = session.tr;
			tr.set(['p_5', 'content'], t('changed'));
			session.apply(tr);
		});
		expect(notified).toEqual(['p_5']);
		expect(session.shares_nodes).toBe(false);
	});

	it('an insert in a document that shares nothing notifies the holder alone', () => {
		const session = big_page();
		const notified = notified_nodes(session, () => {
			const tr = session.tr;
			tr.create(paragraph('p_new'));
			tr.set(['page_1', 'body'], arr(['p_new', ...Array.from({ length: N }, (_, i) => `p_${i}`)]));
			session.apply(tr);
		});
		expect(notified).toEqual(['page_1']);
	});

	it('an insert inside a copy names the new node in both copies and notifies no other holder', () => {
		const session = page(
			['p_1', 'table_1', 'table_1', 'p_2'],
			paragraph('p_1'),
			paragraph('p_2'),
			...table('table_1')
		);
		const notified = notified_nodes(session, () => {
			const tr = session.tr;
			tr.create({ id: 'cell_new', type: 'cell', content: t('new') });
			tr.set(['row_0', 'cells'], arr(['cell_new', 'cell_0_0', 'cell_0_1']));
			session.apply(tr);
		});
		expect(notified).toEqual(['row_0']);
		expect(node_key_at(session, ['page_1', 'body', 1, 'rows', 0, 'cells'], 0)).toBe('cell_new');
		expect(node_key_at(session, ['page_1', 'body', 2, 'rows', 0, 'cells'], 0)).toBe('cell_new__1');
	});

	it('a reference added before an existing copy renames that copy and notifies the holder of its subtree', () => {
		const session = session_of({
			document_id: 'site_1',
			nodes: build(...nav('nav_1', ['home', 'about']), paragraph('p_1'), {
				id: 'site_1',
				type: 'site',
				header: 'nav_1',
				body: arr(['p_1']),
				footer: 'nav_1'
			})
		});
		const notified = notified_nodes(session, () => {
			const tr = session.tr;
			tr.set(['site_1', 'body'], arr(['nav_1', 'p_1']));
			session.apply(tr);
		});
		expect(node_key_of(session, ['site_1', 'header'])).toBe('nav_1');
		expect(node_key_at(session, ['site_1', 'body'], 0)).toBe('nav_1__1');
		expect(node_key_of(session, ['site_1', 'footer'])).toBe('nav_1__2');
		expect(node_key_at(session, ['site_1', 'footer', 'items'], 0)).toBe('home__2');
		// The site changed with the edit; nav_1 holds the items whose copies moved
		expect(notified).toEqual(['nav_1', 'site_1']);
	});

	it('a shared node moved to another property of its holder keeps its copy number there', () => {
		const session = page(['p_1', 'pair_1'], paragraph('p_1'), {
			id: 'pair_1',
			type: 'pair',
			left: arr(['p_1']),
			right: arr([])
		});
		expect(node_key_at(session, ['page_1', 'body', 1, 'left'], 0)).toBe('p_1__1');
		const tr = session.tr;
		tr.set(['pair_1', 'left'], arr([]));
		tr.set(['pair_1', 'right'], arr(['p_1']));
		session.apply(tr);
		expect(node_key_of(session, ['page_1', 'body', 0])).toBe('p_1');
		expect(node_key_at(session, ['page_1', 'body', 1, 'right'], 0)).toBe('p_1__1');
	});

	it('undo restores the names', () => {
		const session = page(['p_1', 'media_1'], paragraph('p_1'), ...media('media_1', 'credit_1'));
		const tr = session.tr;
		tr.set(['page_1', 'body'], arr(['media_1', 'p_1', 'media_1']));
		session.apply(tr);
		expect(node_keys_of(session, ['page_1', 'body'])).toEqual(['media_1', 'p_1', 'media_1__1']);
		expect(node_key_at(session, ['page_1', 'body', 2, 'credits'], 0)).toBe('credit_1__1');
		session.undo();
		expect(session.shares_nodes).toBe(false);
		expect(node_keys_of(session, ['page_1', 'body'])).toEqual(['p_1', 'media_1']);
		session.redo();
		expect(node_keys_of(session, ['page_1', 'body'])).toEqual(['media_1', 'p_1', 'media_1__1']);
	});
});
