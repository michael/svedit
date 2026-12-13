/**
 * The documents and selection states the bindings' oracle captures walk on
 * the nesting fixture (nesting_fixture.ts), so the three captures hold the
 * same files and compare across bindings.
 */
import type { Document, Selection } from '@svedit/core';
import {
	nesting_axes_doc,
	nesting_deck_doc,
	nesting_levels_doc,
	nesting_section_doc,
	nesting_texts_doc,
	nesting_wrap_doc
} from './nesting_fixture.js';

type FixtureCapture = {
	name: string;
	doc: () => Document;
	/** The states after the one at rest, by label */
	states: [string, Selection][];
};

const caret = (path: (string | number)[]): Selection => ({
	type: 'text',
	path,
	anchor_offset: 0,
	focus_offset: 0
});
const node = (path: (string | number)[], index: number): Selection => ({
	type: 'node',
	path,
	anchor_offset: index,
	focus_offset: index + 1
});

const BODY = ['page_1', 'body'];

export const nesting_fixture_captures: FixtureCapture[] = [
	{
		name: 'axes',
		doc: nesting_axes_doc,
		states: [
			['caret', caret([...BODY, 0, 'rows', 0, 'cells', 0, 'content'])],
			['node', node([...BODY, 0, 'rows', 1, 'cells'], 0)]
		]
	},
	{
		name: 'section',
		doc: () => nesting_section_doc(true),
		states: [
			['caret', caret([...BODY, 2, 'children', 0, 'content'])],
			['node', node(BODY, 2)]
		]
	},
	{
		name: 'texts',
		doc: nesting_texts_doc,
		states: [
			['caret', caret([...BODY, 0, 'content'])],
			['node', node(BODY, 0)]
		]
	},
	{
		name: 'wrap',
		doc: () => nesting_wrap_doc(2),
		states: [
			['caret', caret([...BODY, 0, 'tiles', 0, 'content'])],
			['node', node([...BODY, 0, 'tiles'], 1)]
		]
	},
	{
		name: 'deck',
		doc: nesting_deck_doc,
		states: [
			['caret', caret([...BODY, 1, 'cards', 1, 'title'])],
			['node', node(BODY, 1)],
			['card', node([...BODY, 1, 'cards'], 1)]
		]
	},
	{
		name: 'levels',
		doc: nesting_levels_doc,
		states: [
			['caret', caret([...BODY, 1, 'children', 1, 'children', 0, 'content'])],
			['node', node([...BODY, 3, 'items', 0, 'answer'], 0)]
		]
	}
];
