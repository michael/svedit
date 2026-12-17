/**
 * Editing benchmarks for the perftest lab (`window.__bench`).
 *
 * Each step is timed in two parts with `performance.now()`: the session
 * change (`data`) and the update it causes (`update`): the DOM update until
 * `settle()` returns (Svelte's `flushSync`, as in the comparison suite's
 * harness) and one forced layout. See MEASURING.md, "Time one change".
 */
import type { DocumentNode, DocumentPath } from 'svedit';

export type BenchContext = {
	/** The mounted editor's session. */
	session: any;
	/** Focus the editor canvas, like a click into the document. */
	focus: () => void;
	/** Apply pending session changes to the DOM, effects included. */
	settle: () => void;
};

/** Force a synchronous layout of the document and return its duration in ms. */
function force_layout(): number {
	const t0 = performance.now();
	void document.documentElement.getBoundingClientRect();
	return performance.now() - t0;
}

function stats(values: number[]) {
	if (values.length === 0) return { avg: 0, p50: 0, p95: 0, max: 0 };
	const sorted = [...values].sort((a, b) => a - b);
	const sum = sorted.reduce((total, value) => total + value, 0);
	const pick = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
	const round = (value: number) => Math.round(value * 100) / 100;
	return {
		avg: round(sum / sorted.length),
		p50: round(pick(0.5)),
		p95: round(pick(0.95)),
		max: round(sorted[sorted.length - 1])
	};
}

function body_path(session: any): DocumentPath {
	return [session.document_id, 'body'];
}

/** Put a collapsed text caret at the end of the last text node in the body. */
function place_caret_in_last_text_node(session: any) {
	const body: string[] = session.get(body_path(session)).nodes;
	for (let i = body.length - 1; i >= 0; i--) {
		if (session.kind(session.get(body[i])) !== 'text') continue;
		const path = [...body_path(session), i, 'content'];
		// Offsets count graphemes; the generated text is ASCII, so the length fits
		const end = session.get(path).content.length;
		session.selection = { type: 'text', path, anchor_offset: end, focus_offset: end };
		return;
	}
	throw new Error('No text node in the document body');
}

/** Select the first `m` nodes of the body. */
function select_first_nodes(session: any, m: number) {
	const path = body_path(session);
	const length = session.get(path).nodes.length;
	session.selection = { type: 'node', path, anchor_offset: 0, focus_offset: Math.min(m, length) };
}

/**
 * Time `op` on its own, then the update it causes: the DOM update and one
 * forced layout together, since the editor's own effects read layout while
 * the DOM updates and a figure for layout alone would be near zero.
 */
function time_step(ctx: BenchContext, op: () => void) {
	const t0 = performance.now();
	op();
	const t1 = performance.now();
	ctx.settle();
	force_layout();
	return { data: t1 - t0, update: performance.now() - t1 };
}

/** Run `op` `count` times and summarize the two parts. */
function time_steps(ctx: BenchContext, name: string, count: number, op: () => void) {
	const data: number[] = [];
	const update: number[] = [];
	const t_start = performance.now();
	for (let i = 0; i < count; i++) {
		const step = time_step(ctx, op);
		data.push(step.data);
		update.push(step.update);
	}
	return {
		op: name,
		count,
		total_ms: Math.round(performance.now() - t_start),
		data: stats(data),
		update: stats(update)
	};
}

/** One change, with its two parts rounded to whole milliseconds. */
function time_once(ctx: BenchContext, op: () => void) {
	const step = time_step(ctx, op);
	return {
		data_ms: Math.round(step.data),
		update_ms: Math.round(step.update)
	};
}

/** Holding Enter: the break_text_node command, as the keymap runs it on a keydown. */
export function bench_enter(ctx: BenchContext, count = 20) {
	ctx.focus();
	place_caret_in_last_text_node(ctx.session);
	ctx.settle();
	return time_steps(ctx, 'enter', count, () => ctx.session.commands.break_text_node.execute());
}

/** Fast typing: one character per step, batched as the input handler does. */
export function bench_type(ctx: BenchContext, count = 30) {
	const { session } = ctx;
	ctx.focus();
	place_caret_in_last_text_node(session);
	ctx.settle();
	return time_steps(ctx, 'type', count, () => {
		const tr = session.tr;
		tr.insert_text('x');
		session.apply(tr, { batch: true });
	});
}

/**
 * Pasting `m` paragraphs in one transaction, the data path of a node paste
 * (`tr.build` per node, then `insert_nodes`): appended to the body, or over
 * its first `m` nodes with mode `replace`.
 */
export function bench_paste(ctx: BenchContext, m = 100, mode: 'append' | 'replace' = 'append') {
	const { session } = ctx;
	ctx.focus();
	const path = body_path(session);
	const length = session.get(path).nodes.length;
	if (mode === 'replace') select_first_nodes(session, m);
	else session.selection = { type: 'node', path, anchor_offset: length, focus_offset: length };
	ctx.settle();

	const pasted: Record<string, DocumentNode> = {};
	const pasted_ids: string[] = [];
	for (let i = 0; i < m; i++) {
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
	const timing = time_once(ctx, () => {
		const tr = session.tr;
		tr.insert_nodes(pasted_ids.map((id) => tr.build(id, pasted)));
		session.apply(tr);
	});
	return { op: `paste_${mode}`, m, ...timing };
}

/** Copying the first `m` nodes: collecting each one's subgraph, as copy does. No DOM change. */
export function bench_copy(ctx: BenchContext, m = 100) {
	const { session } = ctx;
	ctx.focus();
	select_first_nodes(session, m);
	ctx.settle();

	const t0 = performance.now();
	const nodes: Record<string, DocumentNode> = {};
	for (const node_id of session.get_selected_nodes() ?? []) {
		for (const node of session.traverse(node_id) as DocumentNode[]) nodes[node.id] ??= node;
	}
	const t1 = performance.now();
	return { op: 'copy', m, payload_nodes: Object.keys(nodes).length, data_ms: Math.round(t1 - t0) };
}

/** Deleting the first `m` nodes in one transaction. */
export function bench_delete(ctx: BenchContext, m = 100) {
	const { session } = ctx;
	ctx.focus();
	select_first_nodes(session, m);
	ctx.settle();
	return { op: 'delete', m, ...time_once(ctx, () => session.apply(session.tr.delete_selection())) };
}

/** Undoing the last change; after a paste or delete it replays the inverse ops. */
export function bench_undo(ctx: BenchContext) {
	return { op: 'undo', ...time_once(ctx, () => ctx.session.undo()) };
}

/**
 * Synchronous relayout while the editor's wrapper alternates between two
 * widths: what a window resize costs, without depending on frames.
 */
export async function bench_resize(wrapper: HTMLElement | undefined, steps = 20) {
	if (!wrapper) throw new Error('No editor wrapper');
	const layout: number[] = [];
	force_layout();
	for (let i = 0; i < steps; i++) {
		wrapper.style.maxWidth = i % 2 === 0 ? '700px' : '1100px';
		layout.push(force_layout());
		// A task between steps, so style recalculation does not coalesce across them
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
	wrapper.style.maxWidth = '';
	force_layout();
	return { op: 'resize_layout', steps, layout: stats(layout) };
}
