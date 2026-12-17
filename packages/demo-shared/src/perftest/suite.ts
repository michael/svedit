/**
 * The performance benchmark suite shared by the Svelte, React and Vue demos.
 *
 * Each framework provides a small harness (a route that mounts the editor and
 * implements `PerfHarness`); the suite runs the same operations against all
 * three. The comparison page (`/perftest` in the Svelte demo) loads each
 * harness in an iframe and calls `run_suite` through `window.__svedit_perf`.
 *
 * Every measured operation includes the framework's DOM update: the harness's
 * `settle()` resolves once pending session changes have been applied to the
 * DOM, effects included (Svelte and React: `flushSync`, Vue: `nextTick`). The
 * suite checks that the DOM really reflects each change right after
 * `settle()`, so a framework cannot look fast by deferring work.
 */
import { dom_index_of } from '@svedit/core';
import type { Document, DocumentNode, DocumentPath } from '@svedit/core';
import nanoid from '../nanoid.js';

export type Framework = 'Svelte' | 'React' | 'Vue';

export type PerfHarness = {
	framework: Framework;
	/** Build mode of the harness page; only production numbers are meaningful. */
	mode: 'development' | 'production';
	/** Mount a fresh editor for `doc`; resolves once it is rendered (settled). */
	mount(doc: Document): Promise<void>;
	/** The mounted editor's session. */
	session(): any;
	/** Focus the editor canvas, like a click into the document. */
	focus(): void;
	/** Resolve once pending session changes are applied to the DOM, effects included. */
	settle(): Promise<void>;
	/** The element wrapping the editor (resized by the resize benchmark). */
	wrapper(): HTMLElement;
};

export type BenchId =
	| 'mount'
	| 'caret'
	| 'type'
	| 'enter'
	| 'resize'
	| 'scroll'
	| 'paste'
	| 'delete'
	| 'undo'
	| 'caret_across'
	| 'extend_selection'
	| 'drag_select'
	| 'enter_mid'
	| FrameWorkId;

/** The benchmarks whose following frame is timed too, see frame_work. */
type FramedId = 'caret' | 'caret_across' | 'extend_selection' | 'drag_select';
type FrameWorkId = `${FramedId}_frame_work`;

export type BenchDefinition = {
	id: BenchId;
	label: string;
	description: string;
};

/** The benchmarks, in the order they run on a freshly mounted document. */
export const BENCHES: BenchDefinition[] = [
	{
		id: 'mount',
		label: 'Initial render',
		description: 'Mount the editor with the generated document until it is rendered.'
	},
	{
		id: 'caret',
		label: 'Move caret',
		description: 'Move a text caret one character (selection-only change), per step.'
	},
	{
		id: 'type',
		label: 'Type a character',
		description: 'Insert one character with batching, like typing, per keystroke.'
	},
	{
		id: 'enter',
		label: 'Press Enter',
		description: 'Split the last text node (break_text_node command), per keystroke.'
	},
	{
		id: 'resize',
		label: 'Relayout on resize',
		description: 'Synchronous layout after changing the editor width, per step.'
	},
	{
		id: 'scroll',
		label: 'Scroll step',
		description:
			'Main-thread work of the two frames one scroll step causes, over 30 steps through the document.'
	},
	{
		id: 'paste',
		label: 'Paste 100 paragraphs',
		description: 'Insert 100 paragraphs at the end of the body in one transaction.'
	},
	{
		id: 'delete',
		label: 'Delete 100 nodes',
		description: 'Delete the first 100 top-level nodes in one transaction.'
	},
	{
		id: 'undo',
		label: 'Undo the delete',
		description: 'Restore the 100 deleted nodes.'
	},
	{
		id: 'caret_across',
		label: 'Move caret across blocks',
		description:
			'Move the DOM caret into the next block in the middle of the document, as an arrow key does, per step.'
	},
	{
		id: 'extend_selection',
		label: 'Extend a selection',
		description:
			'Extend the DOM selection by a line in the middle of the document, as shift+arrow does, per step that changes the selection.'
	},
	{
		id: 'drag_select',
		label: 'Drag-select blocks',
		description:
			'Set the DOM selection from one block to each of the ten after it, as a drag does, per step. It reaches the selectionchange handling, not the pointer handlers.'
	},
	{
		id: 'enter_mid',
		label: 'Press Enter mid-document',
		description: 'Split a text node in the middle of the document, per keystroke.'
	},
	...(
		[
			['caret', 'move caret'],
			['caret_across', 'move caret across blocks'],
			['extend_selection', 'extend a selection'],
			['drag_select', 'drag-select blocks']
		] as const
	).map(([id, label]) => ({
		id: `${id}_frame_work` as const,
		label: `Frame work after: ${label}`,
		description:
			'Main-thread work of the frame that follows the interaction: from the start of an animation frame callback requested after it through its rendering and the tasks queued behind it. No wait for the frame, no compositor time.'
	}))
];

export type SuiteResult = {
	framework: Framework;
	mode: PerfHarness['mode'];
	node_count: number;
	/** Durations in ms per benchmark, one entry per measured step. */
	samples: Partial<Record<BenchId, number[]>>;
	/** Elements inside the editor after mounting (DOM overhead of the binding). */
	dom_elements: number;
	/** Problems detected while running, e.g. the DOM not reflecting a change. */
	warnings: string[];
};

// ===== Document generation =====

export type PerfDocumentOptions = {
	/** Percent of body slots (0 to 100) that hold a table the body references twice. */
	shared?: number;
	/** `uuid` makes ids `node_<UUID>`, the shape of the library's default ids. */
	ids?: 'nanoid' | 'uuid';
};

/**
 * A mixed document with `count` top-level nodes: about 60% paragraphs, 10%
 * headings, 10% stories with buttons, 5% lists, 5% image grids (the mix the
 * per-framework perf pages used).
 *
 * With `options.shared` the document shares nodes: its root is a `lab_page`
 * whose `header` and `footer` reference one `nav`, and every
 * `round(100 / shared)`-th body slot holds a 3×3 table that the body
 * references twice. Rendering it needs a schema with `lab_page`, `nav`,
 * `table`, `row` and `table_cell`.
 */
export function generate_perf_document(count: number, options: PerfDocumentOptions = {}): Document {
	const nodes: Record<string, DocumentNode> = {};
	const body: string[] = [];
	const text = (content: string) => ({ content, marks: [], annotations: [] });
	const make_id = options.ids === 'uuid' ? () => `node_${crypto.randomUUID()}` : nanoid;
	const shared = Math.max(0, Math.min(100, options.shared ?? 0));
	// A fresh table at one such slot and the same table again at the next, so
	// every table is mounted twice and its rows and cells are copies
	const shared_every = shared > 0 ? Math.max(2, Math.round(100 / shared)) : 0;
	let pending_table: string | null = null;

	for (let i = 0; i < count; i++) {
		const id = make_id();
		const mod = i % 20;
		if (shared_every > 0 && i % shared_every === 0) {
			if (pending_table) {
				body.push(pending_table);
				pending_table = null;
				continue;
			}
			const rows = [];
			for (let r = 0; r < 3; r++) {
				const cells = [];
				for (let c = 0; c < 3; c++) {
					const cell_id = make_id();
					nodes[cell_id] = { id: cell_id, type: 'table_cell', content: text(`${r}.${c}`) };
					cells.push(cell_id);
				}
				const row_id = make_id();
				nodes[row_id] = {
					id: row_id,
					type: 'row',
					cells: { nodes: cells, marks: [], annotations: [] }
				};
				rows.push(row_id);
			}
			nodes[id] = { id, type: 'table', rows: { nodes: rows, marks: [], annotations: [] } };
			body.push(id);
			pending_table = id;
			continue;
		}
		if (mod === 5 || mod === 15) {
			const button_ids = [];
			for (let b = 0; b < 1 + (i % 3); b++) {
				const button_id = make_id();
				nodes[button_id] = {
					id: button_id,
					type: 'button',
					content: text(`Action ${b + 1}`),
					href: '#'
				};
				button_ids.push(button_id);
			}
			nodes[id] = {
				id,
				type: 'story',
				layout: ['image-left', 'image-right', 'stacked'][i % 3],
				title: text(`Story ${body.length + 1}`),
				description: text(
					'A paragraph of description text for this story block, providing enough content to simulate real editorial use in production.'
				),
				image: '',
				buttons: { nodes: button_ids, marks: [], annotations: [] }
			};
		} else if (mod === 10) {
			const items = [];
			for (let j = 0; j < 4; j++) {
				const item_id = make_id();
				nodes[item_id] = {
					id: item_id,
					type: 'list_item',
					content: text(`List item ${j + 1} with sample content`)
				};
				items.push(item_id);
			}
			nodes[id] = {
				id,
				type: 'list',
				list_items: { nodes: items, marks: [], annotations: [] },
				layout: 'decimal-leading-zero'
			};
		} else if (mod === 0 && i > 0) {
			const grid_items = [];
			for (let g = 0; g < 3; g++) {
				const grid_id = make_id();
				nodes[grid_id] = {
					id: grid_id,
					type: 'image_grid_item',
					image: '',
					title: text(`Grid ${g + 1}`),
					description: text('Grid item description text')
				};
				grid_items.push(grid_id);
			}
			nodes[id] = {
				id,
				type: 'image_grid',
				image_grid_items: { nodes: grid_items, marks: [], annotations: [] }
			};
		} else {
			nodes[id] = {
				id,
				type: i % 10 === 0 ? 'heading_2' : 'paragraph',
				content: text(
					`Paragraph ${body.length + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`
				)
			};
		}
		body.push(id);
	}

	if (shared_every > 0) {
		const items = [];
		for (let b = 0; b < 4; b++) {
			const button_id = make_id();
			nodes[button_id] = {
				id: button_id,
				type: 'button',
				content: text(`Nav ${b + 1}`),
				href: '#'
			};
			items.push(button_id);
		}
		const nav_id = make_id();
		nodes[nav_id] = {
			id: nav_id,
			type: 'nav',
			items: { nodes: items, marks: [], annotations: [] }
		};
		nodes['perf_page'] = {
			id: 'perf_page',
			type: 'lab_page',
			header: nav_id,
			body: { nodes: body, marks: [], annotations: [] },
			footer: nav_id,
			keywords: [],
			daily_visitors: [],
			created_at: new Date().toISOString()
		};
		return { document_id: 'perf_page', nodes };
	}

	nodes['perf_page'] = {
		id: 'perf_page',
		type: 'page',
		body: { nodes: body, marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: new Date().toISOString()
	};
	return { document_id: 'perf_page', nodes };
}

// ===== Helpers =====

/** Next animation frame, falling back to a timeout where rAF is paused. */
function next_frame(): Promise<void> {
	return new Promise((resolve) => {
		const id = requestAnimationFrame(() => {
			clearTimeout(timer);
			resolve();
		});
		const timer = setTimeout(() => {
			cancelAnimationFrame(id);
			resolve();
		}, 50);
	});
}

/** Force a synchronous layout and return its duration in ms. */
function force_layout(): number {
	const t0 = performance.now();
	void document.documentElement.offsetHeight;
	return performance.now() - t0;
}

/** Let observers, timers and deferred work from the previous step finish. */
async function quiesce() {
	await next_frame();
	await next_frame();
	await new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * The main-thread work of the next frame, in ms: from the start of an
 * animation frame callback requested now to the first task after the
 * frame's rendering, and on through the tasks queued behind that one.
 * Style, layout, the main thread's part of painting, the resize observers'
 * callbacks (inside the rendering) and the intersection observers' (tasks it
 * queues) run in that span. It holds neither the wait for the frame nor
 * what the compositor does. Null where no frame comes (frames are paused).
 */
function frame_work(): Promise<number | null> {
	return new Promise((resolve) => {
		const id = requestAnimationFrame(() => {
			clearTimeout(timer);
			const start = performance.now();
			next_task()
				.then(next_task)
				.then(() => resolve(performance.now() - start));
		});
		const timer = setTimeout(() => {
			cancelAnimationFrame(id);
			resolve(null);
		}, 50);
	});
}

/** Resolves after one task, so handlers queued as tasks (selectionchange) have run. */
function next_task(): Promise<void> {
	return new Promise((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => resolve();
		channel.port2.postMessage(null);
	});
}

/**
 * Measures `op` as `scripts/bench/suite.js` does: it starts right after a
 * frame, runs `op`, flushes the framework, lets one task pass (the binding
 * hears of a DOM selection change in one), flushes again and forces layout.
 */
async function measure(harness: PerfHarness, op: () => void): Promise<number> {
	await next_frame();
	await next_task();
	const t0 = performance.now();
	op();
	await harness.settle();
	await next_task();
	await harness.settle();
	void harness.wrapper().getBoundingClientRect();
	return performance.now() - t0;
}

function body_path(session: any): DocumentPath {
	return [session.document_id, 'body'];
}

/** Path of the content property of the last text node in the body. */
function last_text_path(session: any): DocumentPath {
	const nodes: string[] = session.get(body_path(session)).nodes;
	for (let i = nodes.length - 1; i >= 0; i--) {
		if (session.kind(session.get(nodes[i])) === 'text') {
			return [...body_path(session), i, 'content'];
		}
	}
	throw new Error('No text node in the document body');
}

function text_element(harness: PerfHarness, path: DocumentPath): HTMLElement | null {
	const canvas_el = harness.wrapper().querySelector('.svedit-canvas');
	return dom_index_of(canvas_el)?.property_at(path) ?? null;
}

// ===== The suite =====

/**
 * Mount a fresh document with `node_count` nodes and run the benchmarks in
 * order (they build on each other: paste adds nodes, delete removes them,
 * undo restores them).
 */
export async function run_suite(
	harness: PerfHarness,
	node_count: number,
	bench_ids: BenchId[] = BENCHES.map((bench) => bench.id)
): Promise<SuiteResult> {
	const enabled = new Set(bench_ids);
	const samples: SuiteResult['samples'] = {};
	const warnings: string[] = [];
	const record = (id: BenchId, value: number) => {
		(samples[id] ??= []).push(Math.round(value * 1000) / 1000);
	};
	const record_frame_work = async (id: FrameWorkId) => {
		const work = await frame_work();
		if (work !== null) record(id, work);
	};

	// Initial render
	const doc = generate_perf_document(node_count);
	const t0 = performance.now();
	await harness.mount(doc);
	void harness.wrapper().getBoundingClientRect();
	const mount_ms = performance.now() - t0;
	if (enabled.has('mount')) record('mount', mount_ms);
	const dom_elements = harness.wrapper().querySelectorAll('*').length;
	if (dom_elements < 10) warnings.push(`mount: only ${dom_elements} elements rendered`);
	await quiesce();

	const session = harness.session();
	harness.focus();
	await harness.settle();

	// Caret moves (selection only)
	if (enabled.has('caret')) {
		const path = last_text_path(session);
		for (let offset = 0; offset < 30; offset++) {
			record(
				'caret',
				await measure(harness, () => {
					session.selection = { type: 'text', path, anchor_offset: offset, focus_offset: offset };
				})
			);
		}
		const anchor = window.getSelection()?.anchorNode;
		const element = text_element(harness, path);
		if (!anchor || !element?.contains(anchor)) {
			warnings.push('caret: the DOM selection was not rendered into the text node after settle()');
		}
		await quiesce();
	}

	// Typing
	if (enabled.has('type')) {
		const path = last_text_path(session);
		const length = session.get(path).content.length;
		session.selection = { type: 'text', path, anchor_offset: length, focus_offset: length };
		await harness.settle();
		for (let i = 0; i < 30; i++) {
			record(
				'type',
				await measure(harness, () => {
					const tr = session.tr;
					tr.insert_text('x');
					session.apply(tr, { batch: true });
				})
			);
		}
		if (!text_element(harness, path)?.textContent?.includes('x'.repeat(30))) {
			warnings.push('type: the DOM did not show the typed text after settle()');
		}
		await quiesce();
	}

	// Enter
	if (enabled.has('enter')) {
		const path = last_text_path(session);
		const length = session.get(path).content.length;
		session.selection = { type: 'text', path, anchor_offset: length, focus_offset: length };
		await harness.settle();
		const before = session.get(body_path(session)).nodes.length;
		for (let i = 0; i < 20; i++) {
			record('enter', await measure(harness, () => session.commands.break_text_node.execute()));
		}
		if (session.get(body_path(session)).nodes.length !== before + 20) {
			warnings.push('enter: break_text_node did not add a node per keystroke');
		}
		await quiesce();
	}

	// Resize (synchronous relayout)
	if (enabled.has('resize')) {
		const wrapper = harness.wrapper();
		for (let i = 0; i < 20; i++) {
			wrapper.style.maxWidth = i % 2 === 0 ? '600px' : '1000px';
			record('resize', force_layout());
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
		wrapper.style.maxWidth = '';
		force_layout();
		await quiesce();
	}

	// Scrolling: the main-thread work one scroll step causes, over two frames,
	// without the idle time between them. Each frame is timed from its scroll
	// event (or its animation frame callback) until the second task after its
	// rendering, where the observers' callbacks and the re-render they cause run.
	if (enabled.has('scroll')) {
		const root = document.scrollingElement ?? document.documentElement;
		root.scrollTop = 0;
		await quiesce();
		const max_scroll = root.scrollHeight - window.innerHeight;
		if (max_scroll <= 0) {
			warnings.push('scroll: the document is not taller than the viewport');
		} else {
			let scroll_event_at: number | null = null;
			const on_scroll = () => (scroll_event_at ??= performance.now());
			window.addEventListener('scroll', on_scroll, { capture: true });
			const frame = (action: () => void) =>
				new Promise<number>((resolve) => {
					requestAnimationFrame(() => {
						const in_frame = performance.now();
						const start = Math.min(in_frame, scroll_event_at ?? in_frame);
						action();
						next_task()
							.then(next_task)
							.then(() => resolve(performance.now() - start));
					});
				});
			try {
				for (let i = 1; i <= 30; i++) {
					scroll_event_at = null;
					const first = await frame(() => (root.scrollTop = (i / 30) * max_scroll));
					scroll_event_at = null;
					const second = await frame(() => {});
					record('scroll', first + second);
				}
			} finally {
				window.removeEventListener('scroll', on_scroll, { capture: true });
			}
		}
		root.scrollTop = 0;
		await quiesce();
	}

	// Paste 100 paragraphs at the end of the body
	if (enabled.has('paste')) {
		const path = body_path(session);
		const length = session.get(path).nodes.length;
		session.selection = { type: 'node', path, anchor_offset: length, focus_offset: length };
		await harness.settle();
		const pasted: Record<string, DocumentNode> = {};
		const pasted_ids: string[] = [];
		for (let i = 0; i < 100; i++) {
			const id = `paste_src_${i}`;
			pasted[id] = {
				id,
				type: 'paragraph',
				content: {
					content: `Pasted paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod.`,
					marks: [],
					annotations: []
				}
			};
			pasted_ids.push(id);
		}
		record(
			'paste',
			await measure(harness, () => {
				const tr = session.tr;
				tr.insert_nodes(pasted_ids.map((id) => tr.build(id, pasted)));
				session.apply(tr);
			})
		);
		if (session.get(path).nodes.length !== length + 100) {
			warnings.push('paste: the body did not grow by 100 nodes');
		}
		await quiesce();
	}

	// Delete the first 100 nodes, then undo
	if (enabled.has('delete') || enabled.has('undo')) {
		const path = body_path(session);
		const length = session.get(path).nodes.length;
		const count = Math.min(100, length - 1);
		session.selection = { type: 'node', path, anchor_offset: 0, focus_offset: count };
		await harness.settle();
		const delete_ms = await measure(harness, () => session.apply(session.tr.delete_selection()));
		if (enabled.has('delete')) record('delete', delete_ms);
		await quiesce();
		const undo_ms = await measure(harness, () => session.undo());
		if (enabled.has('undo')) record('undo', undo_ms);
		if (session.get(path).nodes.length !== length) {
			warnings.push('undo: the deleted nodes were not restored');
		}
		await quiesce();
	}

	// The selection benchmarks run in the middle of the document, where
	// every block before and after the selection is one that must stay untouched
	const body = body_path(session);
	const middle = () => Math.floor(session.get(body).nodes.length / 2);
	const text_index_from = (start: number): number => {
		const nodes: string[] = session.get(body).nodes;
		for (let i = start; i < nodes.length; i++) {
			if (session.kind(session.get(nodes[i])) === 'text') return i;
		}
		throw new Error('No text node after the middle of the document body');
	};
	// Caret moves and selections that grow across blocks. All change the
	// native selection, as an arrow key, shift+arrow and a drag do, and time
	// the binding's reaction to its selectionchange.
	// The same steps run a second time for the frame work that follows each
	// (`suffix`): a pass of its own, so a timing's samples are what they are
	// without it.
	const across = async (suffix: '' | '_frame_work') => {
		type AcrossId = 'caret_across' | 'extend_selection' | 'drag_select';
		const timed = (id: AcrossId) => enabled.has(`${id}${suffix}`);
		if (!timed('caret_across') && !timed('extend_selection') && !timed('drag_select')) return;
		const sample = async (id: AcrossId, ms: number) => {
			if (suffix) await record_frame_work(`${id}${suffix}`);
			else record(id, ms);
		};
		// A text block in the middle and the ten text blocks after it
		const blocks: number[] = [];
		for (let index = text_index_from(middle()); blocks.length < 11;) {
			blocks.push(index);
			if (blocks.length < 11) index = text_index_from(index + 1);
		}
		// Where the binding renders a caret in each block: the DOM positions a
		// drag would pass over. The first block comes last, so it ends in view.
		const positions: Array<[Node, number]> = [];
		for (const index of [...blocks.slice(1), blocks[0]]) {
			session.selection = {
				type: 'text',
				path: [...body, index, 'content'],
				anchor_offset: 3,
				focus_offset: 3
			};
			await harness.settle();
			await next_task();
			await harness.settle();
			const selection = window.getSelection();
			if (!selection?.anchorNode || !harness.wrapper().contains(selection.anchorNode)) {
				throw new Error('The DOM selection was not in the text after settle()');
			}
			positions.push([selection.anchorNode, selection.anchorOffset]);
		}
		const [anchor_node, anchor_offset] = positions.pop()!;
		await quiesce();
		await quiesce();
		const place_caret = async () => {
			window
				.getSelection()!
				.setBaseAndExtent(anchor_node, anchor_offset, anchor_node, anchor_offset);
			await next_task();
			await harness.settle();
			await quiesce();
		};
		const selection_json = () => JSON.stringify(session.selection);

		// The caret from one block into the next, ten times
		if (timed('caret_across')) {
			await place_caret();
			const paths = new Set([JSON.stringify(session.selection?.path)]);
			for (const [node, offset] of positions) {
				await sample(
					'caret_across',
					await measure(harness, () =>
						window.getSelection()!.setBaseAndExtent(node, offset, node, offset)
					)
				);
				paths.add(JSON.stringify(session.selection?.path));
			}
			if (paths.size !== 11) {
				warnings.push('caret_across: the caret did not follow the DOM selection into each block');
			}
			await quiesce();
		}

		// Shift+arrow down until the selection changed ten times: it leaves the
		// text and grows by blocks. A step inside one block changes nothing in
		// the session and is not counted.
		if (timed('extend_selection')) {
			await place_caret();
			let changed = 0;
			for (let i = 0; i < 40 && changed < 10; i++) {
				const before = selection_json();
				const ms = await measure(harness, () =>
					window.getSelection()!.modify('extend', 'forward', 'line')
				);
				if (selection_json() === before) continue;
				changed += 1;
				await sample('extend_selection', ms);
			}
			if (changed !== 10 || session.selection?.type === 'text') {
				warnings.push('extend_selection: the selection did not grow across blocks');
			}
			await quiesce();
		}

		// A drag from the first block through the ten after it, one block per
		// step. A step that changes nothing in the session is not counted.
		if (timed('drag_select')) {
			await place_caret();
			let changed = 0;
			let through = true;
			for (const [step_index, [focus_node, focus_offset]] of positions.entries()) {
				const before = selection_json();
				const ms = await measure(harness, () =>
					window
						.getSelection()!
						.setBaseAndExtent(anchor_node, anchor_offset, focus_node, focus_offset)
				);
				if (selection_json() === before) continue;
				// The blocks from the first through the one the drag is in
				const selection = session.selection;
				through &&=
					selection?.type === 'node' &&
					Math.min(selection.anchor_offset, selection.focus_offset) === blocks[0] &&
					Math.max(selection.anchor_offset, selection.focus_offset) === blocks[step_index + 1] + 1;
				changed += 1;
				await sample('drag_select', ms);
			}
			if (changed !== 10 || !through) {
				warnings.push('drag_select: the drag did not select across blocks');
			}
			await quiesce();
		}
		(document.scrollingElement ?? document.documentElement).scrollTop = 0;
		await quiesce();
	};
	await across('');

	// The frame after a caret move, and after each of the steps above
	if (enabled.has('caret_frame_work')) {
		const path = last_text_path(session);
		for (let offset = 0; offset < 30; offset++) {
			await measure(harness, () => {
				session.selection = { type: 'text', path, anchor_offset: offset, focus_offset: offset };
			});
			await record_frame_work('caret_frame_work');
		}
		await quiesce();
	}
	await across('_frame_work');

	// Enter in the middle of the document
	if (enabled.has('enter_mid')) {
		const index = text_index_from(middle());
		const path = [...body, index, 'content'];
		const length = session.get(path).content.length;
		session.selection = { type: 'text', path, anchor_offset: length, focus_offset: length };
		await harness.settle();
		// The binding scrolls the caret into view in a later task
		await quiesce();
		await quiesce();
		const before = session.get(body).nodes.length;
		for (let i = 0; i < 20; i++) {
			record('enter_mid', await measure(harness, () => session.commands.break_text_node.execute()));
		}
		if (session.get(body).nodes.length !== before + 20) {
			warnings.push('enter_mid: break_text_node did not add a node per keystroke');
		}
		(document.scrollingElement ?? document.documentElement).scrollTop = 0;
		await quiesce();
	}

	return {
		framework: harness.framework,
		mode: harness.mode,
		node_count,
		samples,
		dom_elements,
		warnings
	};
}

// ===== Wiring =====

export type PerfHarnessHandle = {
	framework: Framework;
	mode: PerfHarness['mode'];
	run_suite: (node_count: number, bench_ids?: BenchId[]) => Promise<SuiteResult>;
};

/** What the comparison page publishes when a run finishes (read by `pnpm perftest`). */
export type PerfReport = {
	error: string | null;
	results: SuiteResult[];
	markdown: string;
};

declare global {
	interface Window {
		__svedit_perf?: PerfHarnessHandle;
		__svedit_perf_report?: PerfReport;
		/** The harness itself, for the injected benchmark suite (scripts/bench) */
		__svedit_bench_harness?: PerfHarness;
	}
}

/** Expose a harness to the comparison page (and to `pnpm perftest`). */
export function install_harness(harness: PerfHarness): () => void {
	window.__svedit_bench_harness = harness;
	window.__svedit_perf = {
		framework: harness.framework,
		mode: harness.mode,
		run_suite: (node_count, bench_ids) => run_suite(harness, node_count, bench_ids)
	};
	return () => {
		delete window.__svedit_perf;
		delete window.__svedit_bench_harness;
	};
}
