/**
 * A component that reads a node re-renders when that node changes, and only
 * then: the session notifies one key per node (`node:<id>`), and useSvedit
 * skips the session changes that touch none of the keys its selector read.
 * The first reader of a node a transaction created is in
 * created_node_reader.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { SveditContextObject } from '../lib/context.js';
import { useSvedit } from '../lib/hooks.js';
import create_test_session from './create_test_session.js';
import { t, tick } from './test_utils.js';

type TextNode = { content: { content: string } };
type TestSession = ReturnType<typeof create_test_session>;

/** Renders one reader per node id and counts the renders of each. */
async function count_readers(session: TestSession, ids: string[]) {
	const runs = ids.map(() => 0);
	const seen: (string | undefined)[] = ids.map(() => undefined);
	function Reader({ index }: { index: number }) {
		const node = useSvedit((context) => context.session.get([ids[index]]) as TextNode);
		seen[index] = node.content?.content;
		runs[index] += 1;
		return null;
	}
	// Only what useSvedit reads: the session and a subscribable context
	const context = { session, subscribe: () => () => {} };
	await render(
		createElement(
			SveditContextObject.Provider,
			{ value: context as never },
			ids.map((id, index) => createElement(Reader, { key: id, index }))
		)
	);
	await tick();
	return { runs, seen };
}

describe('readers of a node', () => {
	it('re-renders the first component that read a node on that node’s next change', async () => {
		const session = create_test_session();
		const { runs, seen } = await count_readers(session, ['list_item_1']);
		expect(runs[0]).toBe(1);
		expect(seen[0]).toBe('first list item');

		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		await tick();
		expect(runs[0]).toBe(2);
		expect(seen[0]).toBe('changed');
	});

	it('re-renders only the readers of the nodes a change touched, on apply, undo and redo', async () => {
		const session = create_test_session();
		const { runs } = await count_readers(session, ['list_item_1', 'list_item_2', 'list_1']);
		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		await tick();
		session.undo();
		await tick();
		session.redo();
		await tick();
		expect(runs).toEqual([4, 1, 1]);
	});

	it('re-renders only the readers of the nodes whose object changed when a document is assigned', async () => {
		const session = create_test_session();
		const { runs } = await count_readers(session, ['list_item_1', 'list_item_2', 'list_1']);
		const doc = session.doc;
		const item = doc.nodes.list_item_1;
		session.doc = {
			...doc,
			nodes: { ...doc.nodes, list_item_1: { ...item, content: t('assigned') } }
		};
		await tick();
		expect(runs).toEqual([2, 1, 1]);
	});
});
