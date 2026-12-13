/**
 * A reaction that reads a node re-runs when that node changes, and only
 * then: the session notifies one key per node (`node:<id>`), and the Svelte
 * tracker holds one signal per key. A signal created while a reaction runs
 * is left out of that reaction's dependencies, so a signal made lazily by
 * its first reader would run that reader once and never again. The first
 * reader of a node a transaction created is in
 * fine_grained_reactivity.svelte.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import create_test_session from './create_test_session.js';
import { t } from './test_utils.js';

type TextNode = { content: { content: string } };

describe('readers of a node', () => {
	it('re-runs the first reaction that read a node on that node’s next change', () => {
		const session = create_test_session();
		let runs = 0;
		let seen: string | undefined;
		const stop = $effect.root(() => {
			$effect(() => {
				seen = (session.get(['list_item_1']) as TextNode).content.content;
				runs += 1;
			});
		});
		flushSync();
		expect(runs).toBe(1);
		expect(seen).toBe('first list item');

		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		flushSync();
		expect(runs).toBe(2);
		expect(seen).toBe('changed');
		stop();
	});

	/** Counts the runs of one reaction per node id. */
	function count_readers(session: ReturnType<typeof create_test_session>, ids: string[]) {
		const runs = ids.map(() => 0);
		const stop = $effect.root(() => {
			ids.forEach((id, index) => {
				$effect(() => {
					session.get([id]);
					runs[index] += 1;
				});
			});
		});
		flushSync();
		return { runs, stop };
	}

	it('re-runs only the readers of the nodes a change touched, on apply, undo and redo', () => {
		const session = create_test_session();
		const { runs, stop } = count_readers(session, ['list_item_1', 'list_item_2', 'list_1']);
		const tr = session.tr;
		tr.set(['list_item_1', 'content'], t('changed'));
		session.apply(tr);
		flushSync();
		session.undo();
		flushSync();
		session.redo();
		flushSync();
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
		flushSync();
		expect(runs).toEqual([2, 1, 1]);
		stop();
	});
});
