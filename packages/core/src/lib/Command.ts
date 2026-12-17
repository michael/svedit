import {
	insert_default_node,
	break_text_node,
	can_break_text_node,
	exit_break,
	insert_default_node_before,
	get_exit_break_caret,
	get_node_insert_caret_before
} from './transforms.js';
import { next_on_enter, resolve_next_on_enter } from './next_on_enter.js';
import {
	can_switch_mark_type,
	get_selected_range_types,
	get_default_node_type,
	is_node_type_insertable
} from './doc_utils.js';
import {
	is_selection_collapsed,
	get_char_length,
	char_slice,
	get_selection_range
} from './utils.js';
import type Session from './Session.js';
import { find_adjacent_field } from './dom_selection.js';
import { dom_index_of } from './dom_index.js';
import type {
	DocumentPath,
	NodeArrayProperty,
	NodeProperty,
	NodeSelection,
	PropertyDefinition,
	Selection
} from './types.js';

// Commands operate on sessions with arbitrary application schemas.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CommandSession = Session<any>;

export type CommandContext = {
	session: CommandSession;
	editable: boolean;
	/** The editor's canvas, for commands that read the rendered document (Tab) */
	canvas_el?: HTMLElement | undefined;
};

/**
 * The default node type of the node array at `array_path` when a new node of
 * it can be made: by a custom inserter or from schema defaults. Null when the
 * array has no default node type or the type can't be built, so a command
 * relying on it is disabled instead of throwing or swallowing its key.
 */
function get_buildable_default_type(
	session: CommandSession,
	array_path: DocumentPath
): string | null {
	const owner = session.get(array_path.slice(0, -1));
	const definition = owner && session.schema[owner.type]?.properties[String(array_path.at(-1))];
	if (!definition) return null;
	const default_type = get_default_node_type(definition as NodeProperty | NodeArrayProperty);
	if (!default_type) return null;
	return is_node_type_insertable(session.schema, session.config, default_type)
		? default_type
		: null;
}

/**
 * Whether the default node type of the array at a node caret can go there:
 * the array has a default node type that can be built.
 */
function can_insert_default_node_at(session: CommandSession, caret: NodeSelection | null): boolean {
	return !!caret && !!get_buildable_default_type(session, caret.path);
}

/**
 * Base class for commands executed in response to user actions such as
 * keyboard shortcuts, menu items or toolbar buttons.
 *
 * Commands are stateful and UI-aware, unlike transforms, which are pure
 * functions. They can have derived state (like is_active for toggle
 * commands) or their own state (like form inputs for prompt-based commands).
 *
 * @example
 * ```js
 * class SaveCommand extends Command {
 *   is_enabled() {
 *     return this.context.editable;
 *   }
 *
 *   async execute() {
 *     await update_document(this.context.session);
 *     this.context.editable = false;
 *   }
 * }
 * ```
 */
export default class Command {
	context: CommandContext;

	/**
	 * Whether the command is disabled, derived from is_enabled(). It is
	 * recomputed on access, so a framework template or effect that reads it
	 * depends on exactly the session state is_enabled() reads.
	 */
	get disabled(): boolean {
		return !this.is_enabled();
	}

	constructor(context: CommandContext) {
		this.context = context;
	}

	/** Whether the command can currently be executed. */
	is_enabled(): boolean {
		return true;
	}

	/** Executes the command. Can be async. */
	execute(): void | Promise<void> {
		throw new Error('Not implemented');
	}
}

/** A text selection, or a node selection that is not collapsed. */
function is_expandable_selection(selection: Selection | null): boolean {
	return (
		selection?.type === 'text' || (selection?.type === 'node' && !is_selection_collapsed(selection))
	);
}

/** Undoes the last change to the document. */
export class UndoCommand extends Command {
	is_enabled() {
		return this.context.editable && this.context.session.can_undo;
	}

	execute() {
		this.context.session.undo();
	}
}

/** Redoes the last undone change to the document. */
export class RedoCommand extends Command {
	is_enabled() {
		return this.context.editable && this.context.session.can_redo;
	}

	execute() {
		this.context.session.redo();
	}
}

/**
 * Selects the parent of the current selection: the node holding it, and
 * from a node selection the node holding its array, up to the top level,
 * where it clears the selection (repeated Esc).
 */
export class SelectParentCommand extends Command {
	is_enabled() {
		return Boolean(this.context.editable && this.context.session.selection);
	}

	execute() {
		const session = this.context.session;
		session.select_parent();
		// Nothing renders a cleared selection, so the editor lets go of the
		// focus and drops the native selection. With the canvas still
		// focused, the browser would put a caret at its start, which then
		// becomes the selection.
		const canvas_el = this.context.canvas_el;
		if (session.selection || !canvas_el) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && canvas_el.contains(active)) active.blur();
		const dom_selection = window.getSelection();
		if (dom_selection?.anchorNode && canvas_el.contains(dom_selection.anchorNode)) {
			dom_selection.removeAllRanges();
		}
	}
}

/**
 * The property a node starts or ends with, among its text and node array
 * properties in schema order, when that property is a node array.
 */
function edge_array(
	session: CommandSession,
	node: { type: string } | undefined,
	edge: 'first' | 'last'
): string | null {
	if (!node) return null;
	const definitions = (session.schema[node.type]?.properties ?? {}) as Record<
		string,
		PropertyDefinition
	>;
	const properties = Object.entries(definitions).filter(
		([, definition]) => definition.type === 'text' || definition.type === 'node_array'
	);
	const entry = edge === 'first' ? properties[0] : properties[properties.length - 1];
	return entry?.[1].type === 'node_array' ? entry[0] : null;
}

/**
 * Steps a node caret one level out or in, where levels meet (the arrow
 * keys).
 *
 * Gaps of arrays nested in each other can share a seam, and the native
 * caret moves by position, not by level. At a node caret this steps one
 * level: out of an array at its last gap (`after`) or
 * its first (`before`), to the gap after or before the node holding it; and
 * into the array the node after the gap starts with (`after`) or the node
 * before it ends with (`before`), to that array's first or last gap. A node
 * starts or ends with an array when that is its first or last text or node
 * array property in schema order, and an array is left only across such an
 * edge, so every step has its reverse and the walk runs through the same
 * positions both ways. Anywhere else the command is disabled and the arrow
 * key keeps its native movement.
 *
 * `right` and `left` are for the horizontal arrow keys: they step `after`
 * and `before` in left-to-right text and the other way round where the
 * array is laid out right to left, as the native caret moves.
 */
export class LevelStepCommand extends Command {
	direction: 'before' | 'after' | 'left' | 'right';

	constructor(direction: 'before' | 'after' | 'left' | 'right', context: CommandContext) {
		super(context);
		this.direction = direction;
	}

	/** Whether the step goes `after`, with `left` and `right` read in the array's writing direction. */
	#steps_after(path: DocumentPath): boolean {
		if (this.direction === 'after' || this.direction === 'before')
			return this.direction === 'after';
		const canvas_el = this.context.canvas_el;
		const element = dom_index_of(canvas_el)?.element_at(path) ?? canvas_el;
		const rtl = !!element && getComputedStyle(element).direction === 'rtl';
		return (this.direction === 'right') !== rtl;
	}

	/** The node caret one level out or in, or null where this does not apply. */
	target(): NodeSelection | null {
		const { session, editable } = this.context;
		const selection = session.selection;
		if (!editable || selection?.type !== 'node') return null;
		if (selection.anchor_offset !== selection.focus_offset) return null;
		const path = selection.path;
		const after = this.#steps_after(path);
		const offset = selection.anchor_offset;
		const ids: string[] = session.get(path)?.nodes ?? [];
		const caret = (at: DocumentPath, index: number): NodeSelection => ({
			type: 'node',
			path: at,
			anchor_offset: index,
			focus_offset: index
		});
		if (offset === (after ? ids.length : 0)) {
			// Out, across the edge of the node holding the array
			const index = path[path.length - 2];
			if (typeof index !== 'number') return null;
			const owner = session.get(path.slice(0, -1));
			if (edge_array(session, owner, after ? 'last' : 'first') !== path[path.length - 1]) {
				return null;
			}
			return caret(path.slice(0, -2), after ? index + 1 : index);
		}
		// In, across the edge of the neighbouring node
		const neighbour = after ? offset : offset - 1;
		const property = edge_array(session, session.get(ids[neighbour]), after ? 'first' : 'last');
		if (property === null) return null;
		const inner: DocumentPath = [...path, neighbour, property];
		return caret(inner, after ? 0 : (session.get(inner)?.nodes?.length ?? 0));
	}

	is_enabled() {
		return this.target() !== null;
	}

	execute() {
		const target = this.target();
		if (target) this.context.session.selection = target;
	}
}

/**
 * Moves the selection to the next or previous field of the editor (Tab and
 * Shift+Tab), see find_adjacent_field. Disabled while the focus is outside
 * the canvas and past the first or last field, so the key moves the focus
 * on as usual.
 */
export class SelectAdjacentFieldCommand extends Command {
	direction: 'next' | 'previous';

	constructor(direction: 'next' | 'previous', context: CommandContext) {
		super(context);
		this.direction = direction;
	}

	#target(): Selection | null {
		const canvas_el = this.context.canvas_el;
		if (!canvas_el?.contains(document.activeElement)) return null;
		return find_adjacent_field(this.context.session, canvas_el, this.direction);
	}

	is_enabled() {
		return this.context.editable && this.#target() !== null;
	}

	execute() {
		const target = this.#target();
		if (target) this.context.session.selection = target;
	}
}

/**
 * Toggles a mark on the current text or node selection. All touched marks
 * compete, since marks are mutually exclusive: same-type marks are removed,
 * a single touched property-less mark may switch type, and mixed touched
 * types disable the command. Annotations never affect mark toggling.
 */
export class ToggleMarkCommand extends Command {
	node_type: string;

	/** Whether the command is active, derived from is_active() on access. */
	get active(): boolean {
		return this.is_active();
	}

	constructor(node_type: string, context: CommandContext) {
		super(context);
		this.node_type = node_type;
	}

	is_active() {
		const marks = this.context.session.selected_marks;
		return marks.length > 0 && marks.every(({ node }) => node?.type === this.node_type);
	}

	is_enabled() {
		const { session, editable } = this.context;
		if (!editable || !is_expandable_selection(session.selection)) return false;
		if (!session.available_mark_types.includes(this.node_type)) return false;
		const marks = session.selected_marks;
		if (get_selected_range_types(marks).size > 1) return false;
		if (marks.length === 0) return !is_selection_collapsed(session.selection);
		const mark_type = marks[0].node.type;
		if (mark_type === this.node_type) return true;
		return marks.length === 1 && can_switch_mark_type(session.schema, mark_type, this.node_type);
	}

	execute() {
		const { session } = this.context;
		session.apply(session.tr.toggle_mark(this.node_type));
	}
}

/**
 * Toggles an annotation on the current text or node selection. Only touched
 * annotations of the same type compete: they are removed, otherwise a new
 * annotation is created. Marks and other annotation types never block it.
 */
export class ToggleAnnotationCommand extends Command {
	node_type: string;

	/** Whether the command is active, derived from is_active() on access. */
	get active(): boolean {
		return this.is_active();
	}

	constructor(node_type: string, context: CommandContext) {
		super(context);
		this.node_type = node_type;
	}

	/** Touched annotations of this type, mirroring tr.toggle_annotation. */
	relevant_annotations() {
		return this.context.session.selected_annotations.filter(
			({ node }) => node?.type === this.node_type
		);
	}

	is_active() {
		return this.relevant_annotations().length > 0;
	}

	is_enabled() {
		const { session, editable } = this.context;
		if (!editable || !is_expandable_selection(session.selection)) return false;
		if (!session.available_annotation_types.includes(this.node_type)) return false;
		// Removing also works from a collapsed caret; creating needs a range
		return this.relevant_annotations().length > 0 || !is_selection_collapsed(session.selection);
	}

	execute() {
		const { session } = this.context;
		session.apply(session.tr.toggle_annotation(this.node_type));
	}
}

/**
 * Inserts a newline at the caret, keeping the current line's indentation.
 * Only works in text properties that allow newlines.
 */
export class AddNewLineCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		const selection = session.selection;
		return editable && selection?.type === 'text' && session.inspect(selection.path).allow_newlines;
	}

	execute() {
		const { session } = this.context;
		const selection = session.selection;
		if (selection?.type !== 'text' || !session.inspect(selection.path).allow_newlines) return;
		const tr = session.tr;
		if (!is_selection_collapsed(selection)) tr.delete_selection();
		if (tr.selection.type !== 'text') return;
		const text_before_caret = char_slice(
			tr.get(tr.selection.path).content,
			0,
			tr.selection.anchor_offset
		);
		const current_line = text_before_caret.slice(text_before_caret.lastIndexOf('\n') + 1);
		tr.insert_text(`\n${current_line.match(/^[\t ]*/)![0]}`);
		session.apply(tr);
	}
}

/**
 * Breaks a text node at the caret, splitting its content between the
 * current and a new node. Only works in text nodes inside a node array.
 */
export class BreakTextNodeCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		return editable && can_break_text_node(session);
	}

	execute() {
		const tr = this.context.session.tr;
		if (break_text_node(tr)) this.context.session.apply(tr);
	}
}

/**
 * Selects all content of the current context, then expands step by step:
 * text → node → parent node array.
 */
export class SelectAllCommand extends Command {
	is_enabled() {
		return Boolean(this.context.editable && this.context.session.selection);
	}

	execute() {
		const { session } = this.context;
		const selection = session.selection;
		if (!selection) return;

		if (selection.type !== 'property') {
			const value = session.get(selection.path);
			const length =
				selection.type === 'text' ? get_char_length(value.content) : value.nodes.length;
			const { start_offset, end_offset } = get_selection_range(selection)!;
			if (start_offset !== 0 || end_offset !== length) {
				session.selection = {
					type: selection.type,
					path: selection.path,
					anchor_offset: 0,
					focus_offset: length
				};
				return;
			}
		}

		// Everything is selected, so select the node owning the property
		const node_path = selection.path.slice(0, -1);
		if (node_path.length >= 2 && session.inspect(node_path.slice(0, -1))?.type === 'node_array') {
			const index = node_path.at(-1) as number;
			session.selection = {
				type: 'node',
				path: node_path.slice(0, -1),
				anchor_offset: index,
				focus_offset: index + 1
			};
		}
	}
}

/**
 * Enter under `config.next_on_enter`: a new node of the mapped type after
 * the one holding the caret (or before it, at its start, or at a node
 * caret right after a listed node), an empty
 * continuing node turned into the array's default type, or an empty last node of a
 * mapped node's array moved out after it (see `resolve_next_on_enter`).
 * Disabled where the map doesn't apply, so Enter falls through to the
 * keymap's other commands.
 */
export class NextOnEnterCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		return editable && resolve_next_on_enter(session) !== null;
	}

	execute() {
		const tr = this.context.session.tr;
		if (next_on_enter(tr)) this.context.session.apply(tr);
	}
}

/** Inserts a default node at a collapsed node caret. */
export class InsertDefaultNodeCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		const selection = session.selection;
		return (
			editable &&
			selection?.type === 'node' &&
			is_selection_collapsed(selection) &&
			can_insert_default_node_at(session, selection)
		);
	}

	execute() {
		const tr = this.context.session.tr;
		if (insert_default_node(tr)) this.context.session.apply(tr);
	}
}

/**
 * Leaves nested content with a new default node right after the outermost
 * node holding the selection (see exit_break), e.g. a paragraph after the
 * list from inside one of its items. Disabled where there is nothing to
 * leave or no default node type, so the key falls through to other keymap
 * scopes.
 */
export class ExitBreakCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		if (!editable) return false;
		return can_insert_default_node_at(session, get_exit_break_caret(session, session.selection));
	}

	execute() {
		const tr = this.context.session.tr;
		if (exit_break(tr)) this.context.session.apply(tr);
	}
}

/**
 * Inserts the default node before the node that owns the text selection,
 * without splitting its text (see insert_default_node_before). Disabled for
 * other selections, outside node arrays or without a default node type, so
 * the key falls through to other keymap scopes.
 */
export class InsertDefaultNodeBeforeCommand extends Command {
	is_enabled() {
		const { session, editable } = this.context;
		const selection = session.selection;
		if (!editable || selection?.type !== 'text') return false;
		return can_insert_default_node_at(session, get_node_insert_caret_before(session, selection));
	}

	execute() {
		const tr = this.context.session.tr;
		if (insert_default_node_before(tr)) this.context.session.apply(tr);
	}
}
