/**
 * A reaction that reads a node re-runs when that node changes, and only
 * then: the session notifies one key per node (`node:<id>`), and the Vue
 * tracker holds one dependency per key. The effects flush synchronously, so
 * every change is counted on its own.
 */
import { describe, it, expect } from 'vitest';
import { watchEffect } from 'vue';
import create_test_session from './create_test_session.js';
import { t } from './test_utils.js';

type TextNode = { content: { content: string } };

describe('readers of a node', () => {
	it('re-runs the first reaction that read a node on that node’s next change', () => {
		const session = create_test_session();
		let runs = 0;
		let seen: string | undefined;
		const stop = watchEffect(
			() => {
				seen = (session.get(['list_item_1']) as TextNode).content.content;
				runs += 1;
			},
			{ flush: 'sync' }
		);
		expect(runs).toBe(1);
		expect(seen).toBe('first list item');

		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		expect(runs).toBe(2);
		expect(seen).toBe('changed');
		stop();
	});

	/** Counts the runs of one reaction per node id. */
	function count_readers(session: ReturnType<typeof create_test_session>, ids: string[]) {
		const runs = ids.map(() => 0);
		const stops = ids.map((id, index) =>
			watchEffect(
				() => {
					session.get([id]);
					runs[index] += 1;
				},
				{ flush: 'sync' }
			)
		);
		return { runs, stop: () => stops.forEach((stop) => stop()) };
	}

	it('re-runs only the readers of the nodes a change touched, on apply, undo and redo', () => {
		const session = create_test_session();
		const { runs, stop } = count_readers(session, ['list_item_1', 'list_item_2', 'list_1']);
		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		session.undo();
		session.redo();
		expect(runs).toEqual([4, 1, 1]);
		stop();
	});

	it('re-runs only the readers of the nodes whose object changed when a document is assigned', () => {
		const session = create_test_session();
		const { runs, stop } = count_readers(session, ['list_item_1', 'list_item_2', 'list_1']);
		const doc = session.doc;
		const item = doc.nodes.list_item_1;
		session.doc = {
			...doc,
			nodes: { ...doc.nodes, list_item_1: { ...item, content: t('assigned') } }
		};
		expect(runs).toEqual([2, 1, 1]);
		stop();
	});
});
