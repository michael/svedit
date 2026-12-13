/**
 * The arrow keys walk the positions where levels meet (LevelStepCommand):
 * out of an array at its first or last gap, into the array a neighbouring
 * node starts or ends with, one level per press, the same positions both
 * ways. The native caret skips the gaps of arrays the selection is not in.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-vue';
import { nesting_levels_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import { LevelStepCommand } from '../lib/index.js';
import type { DocumentPath, NodeSelection } from '../lib/types.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.vue';
import { make_nesting_session } from './nesting_session.js';
import { settle } from './test_utils.js';

/**
 *   body       [p_top, sec_a, p_end, list]
 *   sec_a      [p_a1, sec_b]
 *   sec_b      [p_b1, p_b2]
 *   list       [item]      an item: a question, then its answer
 *   item       answer [p_ans]
 */
const make_session = () => make_nesting_session(nesting_levels_doc());

const body: DocumentPath = ['page_1', 'body'];
const a = [...body, 1, 'children'];
const b = [...a, 1, 'children'];
const answer = [...body, 3, 'items', 0, 'answer'];
const caret = (path: DocumentPath, offset: number): NodeSelection => ({
	type: 'node',
	path,
	anchor_offset: offset,
	focus_offset: offset
});

/** Presses a direction until it is disabled, and returns every caret on the way. */
function walk(session: ReturnType<typeof make_session>, direction: 'before' | 'after') {
	const step = new LevelStepCommand(direction, { session, editable: true });
	const seen = [];
	while (step.is_enabled()) {
		step.execute();
		seen.push(session.selection);
	}
	return seen;
}

describe('the arrow keys walk the positions where levels meet', () => {
	it('walks out of the levels that end together and back in, the same positions both ways', () => {
		const session = make_session();
		session.selection = caret(b, 2);
		expect(walk(session, 'after'), 'out').toEqual([caret(a, 2), caret(body, 2)]);
		expect(walk(session, 'before'), 'and back in').toEqual([caret(a, 2), caret(b, 2)]);
		// At sec_b's last gap, the node before is a text: the native caret
		// takes over and goes into its text.
		expect(new LevelStepCommand('before', { session, editable: true }).is_enabled()).toBe(false);
	});

	it('walks into the levels that start together and back out', () => {
		const session = make_session();
		session.selection = caret(body, 1);
		expect(walk(session, 'after'), 'in').toEqual([caret(a, 0)]);
		expect(walk(session, 'before'), 'and back out').toEqual([caret(body, 1)]);
	});

	it('leaves an array only across its node’s edge', () => {
		const session = make_session();
		// The answer is not where the item starts (its question is), so its
		// first gap keeps the native caret, which goes into the question.
		session.selection = caret(answer, 0);
		expect(new LevelStepCommand('before', { session, editable: true }).is_enabled()).toBe(false);
		// It is where the item ends: out after the item, and back in.
		session.selection = caret(answer, 1);
		expect(walk(session, 'after')).toEqual([caret([...body, 3, 'items'], 1), caret(body, 4)]);
		expect(walk(session, 'before')).toEqual([caret([...body, 3, 'items'], 1), caret(answer, 1)]);
	});

	it('is what ArrowDown and ArrowUp do at a node caret', async () => {
		const session = make_session();
		const { container } = await render(SveditTestWithKeymap, { props: { session } });
		await settle();
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		session.selection = caret(b, 2);
		await settle();
		const press = (key: string) => {
			const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			document.activeElement!.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(press('ArrowDown')).toBe(true);
		await settle();
		expect(session.selection).toEqual(caret(a, 2));
		expect(press('ArrowUp')).toBe(true);
		await settle();
		expect(session.selection).toEqual(caret(b, 2));
	});
});
