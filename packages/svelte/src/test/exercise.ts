/**
 * The exercise: editing commands through the real keymap and input path at
 * positions all over a document, with the view checked against the model
 * after every step.
 *
 * At the end of text properties: Enter (a keydown on the canvas, which the
 * keymap resolves), typing and Backspace (beforeinput events on the canvas),
 * then undo back to where it started. At node carets: Enter, deleting a single
 * node, and undo. After every step `check` runs `expect_rendering_matches`
 * (ids, paths, first/last, gaps, text content, anchor names), then checks that
 * a text selection has exactly one focused property holding the DOM caret, and
 * that a node caret's DOM caret sits in the gap at its offset. Console errors
 * and `[svedit]` warnings fail the test.
 *
 * Opt-in, since it is slow: exercise.svelte.test.ts runs only when
 * VITE_EXERCISE is set. `VITE_EXERCISE=every` visits every text property and
 * every array offset; any other value samples one position per structural
 * context (the node types and properties along a path) and only an array's
 * first and last offsets.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import Session from '../lib/Session.svelte.js';
import { serialize_path } from '@svedit/core/src/lib/utils.js';
import type { DocumentPath, PropertyDefinition } from '../lib/types.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.svelte';
import { expect_rendering_matches } from './test_utils.js';

/** The exercise can run over documents of any schema, so the session is untyped here. */
type AnySession = Session<any>;

export type ExerciseOptions = {
	/** Every offset of every array, or only the first and last. */
	arrays: 'every offset' | 'edges';
	/** Every position, or the first per structural context. */
	positions: 'every' | 'one per signature';
};

/** Every text property path and every node array (path and length) of the document, in reading order. */
function positions(session: AnySession) {
	const texts: DocumentPath[] = [];
	const arrays: { path: DocumentPath; length: number }[] = [];
	const walk_node = (path: DocumentPath) => {
		const node = session.get(path);
		const properties: Record<string, PropertyDefinition> = session.schema[node.type].properties;
		for (const [property, definition] of Object.entries(properties)) {
			if (definition.type === 'text') texts.push([...path, property]);
			else if (definition.type === 'node') walk_node([...path, property]);
			else if (definition.type === 'node_array') {
				const ids: string[] = node[property].nodes;
				arrays.push({ path: [...path, property], length: ids.length });
				ids.forEach((_, index) => walk_node([...path, property, index]));
			}
		}
	};
	walk_node([session.document_id]);
	return { texts, arrays };
}

/**
 * The structural context of a path: the node types and properties it passes
 * through, indexes dropped (`page.body/story.buttons/button.content`). Two
 * positions with one signature exercise the same components and nesting, so
 * a sampled sweep keeps the first of each.
 */
function signature(session: AnySession, path: DocumentPath): string {
	const parts: string[] = [];
	for (let i = 1; i < path.length; i++) {
		if (typeof path[i] === 'number') continue;
		const holder = session.get(path.slice(0, i)) as { type: string };
		parts.push(`${holder.type}.${path[i]}`);
	}
	return parts.join('/');
}

function first_per_signature<T>(
	session: AnySession,
	items: T[],
	path_of: (item: T) => DocumentPath
) {
	const seen = new Set<string>();
	return items.filter((item) => {
		const key = signature(session, path_of(item));
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * Svelte's flush, then one macrotask, by which the selection has rendered.
 * The check reads no geometry, so it waits for no frame.
 */
async function flush() {
	await tick();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The view against the model, after any step. */
export function check(container: HTMLElement, session: AnySession, label: string) {
	try {
		expect_rendering_matches(container, session);
	} catch (error) {
		if (error instanceof Error) error.message = `${label}: ${error.message}`;
		throw error;
	}
	const selection = session.selection;
	const anchor = window.getSelection()?.anchorNode ?? null;
	if (selection?.type === 'text') {
		const focused = [...container.querySelectorAll<HTMLElement>('[data-type="text"].focused')];
		expect(focused.length, `${label}: one focused property`).toBe(1);
		expect(focused[0].dataset.path, `${label}: the focused property is the selection's`).toBe(
			serialize_path(selection.path)
		);
		expect(
			anchor !== null && focused[0].contains(anchor),
			`${label}: the DOM caret sits in the selected property`
		).toBe(true);
	} else if (selection?.type === 'node' && selection.anchor_offset === selection.focus_offset) {
		// In the gap at the caret's offset, not merely somewhere in the array:
		// a nested array's gaps lie inside it too
		const gap = container.querySelector(
			`[data-gap-array-path="${serialize_path(selection.path)}"][data-gap-offset="${selection.anchor_offset}"]`
		);
		expect(gap, `${label}: the node caret's gap is mounted`).not.toBeNull();
		expect(
			anchor !== null && gap!.contains(anchor),
			`${label}: the node caret is rendered in its gap`
		).toBe(true);
	}
}

/** A keydown on the canvas, which bubbles to the window's KeyMapper. */
function press(target: Element, key: string) {
	target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** A beforeinput on the canvas, handled as the browser's own would be. */
function input(target: Element, input_type: string, data: string | null = null) {
	target.dispatchEvent(
		new InputEvent('beforeinput', { inputType: input_type, data, bubbles: true, cancelable: true })
	);
}

/** Undoes every history entry added since `mark`, checking after each. */
async function undo_to(container: HTMLElement, session: AnySession, mark: number, label: string) {
	while (session.history_index > mark) {
		session.undo();
		await flush();
		check(container, session, `${label}, undone to ${session.history_index}`);
	}
}

/** Renders the session and focuses its canvas. */
async function mount(session: AnySession) {
	const { container } = await render(SveditTestWithKeymap, { session });
	await flush();
	const canvas = container.querySelector<HTMLElement>('.svedit-canvas')!;
	canvas.focus();
	await flush();
	return { container, canvas };
}

/**
 * Defines the two exercise tests for the documents `make` builds. `make`
 * should turn visibility culling off, since the check needs every node
 * mounted.
 */
export function exercise(title: string, make: () => AnySession, options: ExerciseOptions) {
	const pick = <T>(session: AnySession, items: T[], path_of: (item: T) => DocumentPath) =>
		options.positions === 'every' ? items : first_per_signature(session, items, path_of);

	describe(title, () => {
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

		it('Enter, typing and Backspace at the end of text properties, then undone', async () => {
			watch_console();
			const session = make();
			const { container, canvas } = await mount(session);
			check(container, session, 'fresh');
			const texts = pick(session, positions(session).texts, (path) => path);
			expect(texts.length).toBeGreaterThan(5);
			for (const path of texts) {
				const label = JSON.stringify(path);
				const mark = session.history_index;
				const end = session.get(path).content.length;
				session.selection = { type: 'text', path, anchor_offset: end, focus_offset: end };
				await flush();
				check(container, session, `${label}: caret`);
				press(canvas, 'Enter');
				await flush();
				check(container, session, `${label}: Enter`);
				const before_typing = session.history_index;
				input(canvas, 'insertText', 'x');
				await flush();
				expect(session.history_index, `${label}: typing changed the document`).toBeGreaterThan(
					before_typing
				);
				check(container, session, `${label}: typed`);
				input(canvas, 'deleteContentBackward');
				await flush();
				check(container, session, `${label}: Backspace`);
				await undo_to(container, session, mark, label);
			}
		}, 180_000);

		it('Enter at node carets and deleting single nodes, then undone', async () => {
			watch_console();
			const session = make();
			const { container, canvas } = await mount(session);
			const arrays = pick(session, positions(session).arrays, (array) => array.path);
			expect(arrays.length).toBeGreaterThan(3);
			for (const { path, length } of arrays) {
				const offsets =
					options.arrays === 'every offset'
						? Array.from({ length: length + 1 }, (_, i) => i)
						: [...new Set([0, length])];
				for (const offset of offsets) {
					const label = `${JSON.stringify(path)} @ ${offset}`;
					const mark = session.history_index;
					session.selection = { type: 'node', path, anchor_offset: offset, focus_offset: offset };
					await flush();
					check(container, session, `${label}: node caret`);
					press(canvas, 'Enter');
					await flush();
					// A full array (max_items) refuses the insert; any other must take it
					const max_items = session.inspect(path).max_items;
					if (max_items === undefined || length < max_items) {
						expect(session.history_index, `${label}: Enter inserted a node`).toBe(mark + 1);
					}
					check(container, session, `${label}: Enter`);
					await undo_to(container, session, mark, label);
					if (offset < length) {
						session.selection = {
							type: 'node',
							path,
							anchor_offset: offset,
							focus_offset: offset + 1
						};
						await flush();
						check(container, session, `${label}: node selected`);
						input(canvas, 'deleteContentBackward');
						await flush();
						check(container, session, `${label}: deleted`);
						await undo_to(container, session, mark, label);
					}
				}
			}
		}, 180_000);
	});
}
