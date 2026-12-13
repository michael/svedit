/**
 * The node the selection lies in, and the nodes of a node selection, carry
 * `data-holds-selection` and `data-selected`, which a consumer lifts above
 * their siblings (a fanned deck). The gap on the seam after a lifted node
 * then moves onto that node's trailing edge (`--_pf`), and the gap and its
 * marker must agree on it, or the marker is drawn on one seam and the click
 * lands on the other. `data-select="node"` selects a node with a pointer down.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode, DocumentPath, Selection } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import SveditTest from './testing_components/SveditTest.svelte';
import {
	settle,
	make_story_session,
	find_buttons_array,
	find_marker,
	find_mid_gap,
	find_nodes,
	t,
	arr
} from './test_utils.js';

/** A paragraph and a deck of three cards. */
function make_deck_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const cards = [0, 1, 2].map((i) => add({ id: `card_${i}`, type: 'card', title: t(`Card ${i}`) }));
	const body = [
		add({ id: 'p_1', type: 'paragraph', content: t('Before.') }),
		add({ id: 'deck_1', type: 'deck', cards: arr(cards) })
	];
	add({ id: 'page_1', type: 'playground', body: arr(body) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

const cards_path: DocumentPath = ['page_1', 'body', 1, 'cards'];
const flags = (els: HTMLElement[], name: string) => els.map((el) => el.hasAttribute(name));
const lifted = (el: HTMLElement | null) => el?.style.getPropertyValue('--_pf').trim() === '1';

describe('the lifted node and the seam after it', () => {
	it('follow text selections, node selections and node carets, gap and marker alike', async () => {
		const session = make_deck_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const deck = container.querySelector<HTMLElement>('[data-array-id="deck_1__cards"]')!;
		const deck_node = deck.closest<HTMLElement>('[data-type="node"]')!;
		const cards = find_nodes(deck);
		const state = async (selection: Selection | null) => {
			session.selection = selection;
			await settle();
			return {
				deck: deck_node.hasAttribute('data-holds-selection'),
				holds: flags(cards, 'data-holds-selection'),
				selected: flags(cards, 'data-selected'),
				// The seams after card 0 and card 1.
				gaps: [1, 2].map((offset) => lifted(find_mid_gap(deck, offset))),
				markers: [1, 2].map((offset) => lifted(find_marker(deck, offset)))
			};
		};
		const title = (i: number): Selection => ({
			type: 'text',
			path: [...cards_path, i, 'title'],
			anchor_offset: 0,
			focus_offset: 0
		});
		const nodes = (anchor_offset: number, focus_offset: number): Selection => ({
			type: 'node',
			path: cards_path,
			anchor_offset,
			focus_offset
		});

		expect(await state(null)).toEqual({
			deck: false,
			holds: [false, false, false],
			selected: [false, false, false],
			gaps: [false, false],
			markers: [false, false]
		});
		expect(await state(title(0)), 'text in the first card').toEqual({
			deck: true,
			holds: [true, false, false],
			selected: [false, false, false],
			gaps: [true, false],
			markers: [true, false]
		});
		// Between two selected cards the later one is on top: no lift.
		expect(await state(nodes(0, 2)), 'the first two cards').toEqual({
			deck: true,
			holds: [false, false, false],
			selected: [true, true, false],
			gaps: [false, true],
			markers: [false, true]
		});
		expect(await state(nodes(2, 0)), 'the same, backwards').toEqual({
			deck: true,
			holds: [false, false, false],
			selected: [true, true, false],
			gaps: [false, true],
			markers: [false, true]
		});
		expect(await state(nodes(1, 1)), 'a node caret').toEqual({
			deck: true,
			holds: [false, false, false],
			selected: [false, false, false],
			gaps: [false, false],
			markers: [false, false]
		});
		expect(await state(title(2)), 'text in the last card').toEqual({
			deck: true,
			holds: [false, false, true],
			selected: [false, false, false],
			gaps: [false, false],
			markers: [false, false]
		});
	});

	it('a property selection and a node caret in an inner array hold their node too', async () => {
		const session = make_story_session(2);
		const { container } = await render(SveditTest, { session });
		await settle();
		const story = find_buttons_array(container)!.closest<HTMLElement>('[data-type="node"]')!;
		const holds = async (selection: Selection) => {
			session.selection = selection;
			await settle();
			return story.hasAttribute('data-holds-selection');
		};
		const story_path: DocumentPath = ['page_1', 'body', 0];
		expect(await holds({ type: 'property', path: [...story_path, 'image'] }), 'image').toBe(true);
		expect(
			await holds({
				type: 'node',
				path: [...story_path, 'buttons'],
				anchor_offset: 1,
				focus_offset: 1
			}),
			'node caret among the buttons'
		).toBe(true);
		expect(
			await holds({ type: 'node', path: ['page_1', 'body'], anchor_offset: 0, focus_offset: 1 }),
			'the story itself selected'
		).toBe(false);
	});
});

describe('data-select="node"', () => {
	it('selects the node on a pointer down, and leaves a pointer down on its text alone', async () => {
		const session = make_deck_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const cards = find_nodes(
			container.querySelector<HTMLElement>('[data-array-id="deck_1__cards"]')!
		);
		const pointer_down = (el: Element) =>
			el.dispatchEvent(
				new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse' })
			);

		pointer_down(cards[1]);
		await settle();
		expect(session.selection).toEqual({
			type: 'node',
			path: cards_path,
			anchor_offset: 1,
			focus_offset: 2
		});

		session.selection = null;
		await settle();
		const default_prevented = !pointer_down(cards[2].querySelector('[data-type="text"]')!);
		await settle();
		expect(default_prevented).toBe(false);
		expect(session.selection).toBe(null);
	});
});
