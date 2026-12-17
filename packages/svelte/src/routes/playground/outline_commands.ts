import { Command } from 'svedit';
import type { DocumentPath, TextSelection, Transaction } from 'svedit';

/**
 * Tab and Shift+Tab in the playground's outline: a line moves one level in
 * or out, as in an outliner. A line's own nested outline (the one right
 * after it) moves with it.
 *
 * - In (Tab): the line joins the nested outline of the line before it, or
 *   starts one. The first line of an outline has no line before it and
 *   stays.
 * - Out (Shift+Tab): the line follows the outline it was in, and the lines
 *   after it there become its nested outline, so the order of the lines
 *   stays as it was. A line of the outermost outline stays.
 *
 * While the caret is in an outline line, the key stays with the outline,
 * also where the line cannot move: Tab does not jump to another field
 * there.
 */

type NodeArrayValue = { nodes: string[]; marks: unknown[]; annotations: unknown[] };
type OutlineLine = {
	selection: TextSelection;
	/** The outline holding the line */
	outline_path: DocumentPath;
	outline_id: string;
	ids: string[];
	children: NodeArrayValue;
	/** The line's index in its outline */
	index: number;
};

/** The outline line the text caret or text selection is in, if any. */
function outline_line(tr: Transaction, selection: unknown): OutlineLine | null {
	const text = selection as TextSelection | null;
	if (text?.type !== 'text' || text.path.at(-1) !== 'content') return null;
	const line_path = text.path.slice(0, -1);
	const index = line_path.at(-1);
	if (typeof index !== 'number' || line_path.at(-2) !== 'children') return null;
	const outline_path = line_path.slice(0, -2);
	const outline = tr.get(outline_path);
	if (outline?.type !== 'outline') return null;
	if (tr.get(line_path)?.type !== 'paragraph') return null;
	return {
		selection: text,
		outline_path,
		outline_id: outline.id,
		ids: outline.children.nodes,
		children: outline.children,
		index
	};
}

/** The line and, when an outline follows it, its own nested outline. */
function moving_ids(tr: Transaction, line: OutlineLine): string[] {
	const next = line.ids[line.index + 1];
	return next && tr.get(next)?.type === 'outline'
		? [line.ids[line.index], next]
		: [line.ids[line.index]];
}

function with_nodes(value: NodeArrayValue, nodes: string[]): NodeArrayValue {
	return { ...value, nodes };
}

/** The selection, moved to the line's new path. */
function moved_selection(line: OutlineLine, line_path: DocumentPath): TextSelection {
	return { ...line.selection, path: [...line_path, 'content'] };
}

export class OutlineIndentCommand extends Command {
	direction: 'in' | 'out';

	constructor(direction: 'in' | 'out', context: ConstructorParameters<typeof Command>[0]) {
		super(context);
		this.direction = direction;
	}

	is_enabled() {
		const session = this.context.session;
		return Boolean(this.context.editable && outline_line(session.tr, session.selection));
	}

	execute() {
		const session = this.context.session;
		const tr = session.tr;
		const line = outline_line(tr, session.selection);
		if (!line) return;
		const moved = this.direction === 'in' ? indent(tr, line) : outdent(tr, line);
		if (moved) session.apply(tr);
	}
}

function indent(tr: Transaction, line: OutlineLine): boolean {
	const { index, ids, outline_path, outline_id, children } = line;
	if (index === 0) return false;
	const moving = moving_ids(tr, line);
	const rest = [...ids.slice(0, index), ...ids.slice(index + moving.length)];
	const previous = tr.get(ids[index - 1]);
	if (previous.type === 'outline') {
		// The line before already has a nested outline: the line joins its end
		const length = previous.children.nodes.length;
		tr.set(
			[previous.id, 'children'],
			with_nodes(previous.children, [...previous.children.nodes, ...moving])
		);
		tr.set([outline_id, 'children'], with_nodes(children, rest));
		const path = [...outline_path, 'children', index - 1, 'children', length];
		tr.set_selection(moved_selection(line, path));
		return true;
	}
	// The line starts a nested outline under the line before it
	const id = tr.generate_id();
	tr.create({ id, type: 'outline', children: with_nodes(children, moving) });
	const nodes = [...ids.slice(0, index), id, ...ids.slice(index + moving.length)];
	tr.set([outline_id, 'children'], with_nodes(children, nodes));
	tr.set_selection(moved_selection(line, [...outline_path, 'children', index, 'children', 0]));
	return true;
}

function outdent(tr: Transaction, line: OutlineLine): boolean {
	const { index, ids, outline_path, outline_id, children } = line;
	const outline_index = outline_path.at(-1);
	const parent_path = outline_path.slice(0, -2);
	const parent = tr.get(parent_path);
	if (typeof outline_index !== 'number' || parent?.type !== 'outline') return false;

	// The lines after this one become its nested outline: its own nested
	// outline first, then the lines that followed it
	const head = ids.slice(0, index);
	let tail = ids.slice(index + 1);
	let nested: string[] = [];
	if (tail[0] && tr.get(tail[0]).type === 'outline') {
		nested = tr.get(tail[0]).children.nodes;
		tail = tail.slice(1);
	}
	const below = [...nested, ...tail];
	const new_outline: string[] = [];
	if (below.length) {
		const id = tr.generate_id();
		// Created first, so the lines it takes keep a reference
		tr.create({ id, type: 'outline', children: with_nodes(children, below) });
		new_outline.push(id);
	}

	const parent_ids: string[] = parent.children.nodes;
	const kept = head.length ? [outline_id] : [];
	const line_index = outline_index + kept.length;
	tr.set(
		[parent.id, 'children'],
		with_nodes(parent.children, [
			...parent_ids.slice(0, outline_index),
			...kept,
			ids[index],
			...new_outline,
			...parent_ids.slice(outline_index + 1)
		])
	);
	if (head.length) tr.set([outline_id, 'children'], with_nodes(children, head));
	tr.set_selection(moved_selection(line, [...parent_path, 'children', line_index]));
	return true;
}
