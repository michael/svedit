import {
	Command,
	derived,
	is_selection_collapsed,
	insert_node_of_type,
	is_node_type_insertable
} from '@svedit/react';
import type { CommandContext, Transaction, DocumentNode, DocumentPath } from '@svedit/react';
import {
	get_closest_switchable_layout,
	get_cycle_node_state,
	get_node_layouts,
	is_node_subtree_empty
} from '@svedit/demo-shared/src/app_utils.js';
import { request_link_autofocus } from '@svedit/demo-shared/src/link_autofocus.js';
import type { AppSession } from './demo_session.js';

export type AppCommandContext = CommandContext & { session: AppSession };

/**
 * Command that cycles through available layouts for a node.
 * Direction can be 'next' or 'previous'.
 */
export class CycleLayoutCommand extends Command {
	direction: 'next' | 'previous';

	// Memoized per session change, like a `$derived` field: the ancestor
	// walk runs once per change instead of once per read.
	#closest_switchable_layout: () => ReturnType<typeof get_closest_switchable_layout>;

	constructor(direction: 'next' | 'previous', context: AppCommandContext) {
		super(context);
		this.direction = direction;
		this.#closest_switchable_layout = derived(context.session, () =>
			get_closest_switchable_layout(this.context.session as AppSession)
		);
	}

	get closest_switchable_layout() {
		return this.#closest_switchable_layout();
	}

	is_enabled() {
		return this.context.editable && this.closest_switchable_layout !== null;
	}

	execute() {
		const session = this.context.session as AppSession;
		const closest_switchable_layout = this.closest_switchable_layout;
		if (!closest_switchable_layout) return;

		const { node } = closest_switchable_layout;
		const layouts = get_node_layouts(session, node.type);
		const current_layout_index = layouts.indexOf(node.layout);
		if (current_layout_index === -1) return;

		const offset = this.direction === 'next' ? 1 : -1;
		const new_layout_index = (current_layout_index + offset + layouts.length) % layouts.length;
		this.execute_with_layout(layouts[new_layout_index]);
	}

	execute_with_layout(new_layout: string) {
		const session = this.context.session as AppSession;
		const closest_switchable_layout = this.closest_switchable_layout;
		if (!closest_switchable_layout) return;

		const { node, node_array_path, node_index } = closest_switchable_layout;
		const layouts = get_node_layouts(session, node.type);
		if (!layouts.includes(new_layout) || new_layout === node.layout) return;

		const tr = session.tr;
		// Set node selection so it's clear which node's layout changed
		tr.set_selection({
			type: 'node',
			path: node_array_path,
			anchor_offset: node_index,
			focus_offset: node_index + 1
		});
		tr.set([node.id, 'layout'], new_layout);
		session.apply(tr);
	}
}

/**
 * Replace a node with a schema-equivalent node type while preserving property values.
 */
function replace_node_with_equivalent_type(
	tr: Transaction,
	node_array_path: DocumentPath,
	node_index: number,
	node: DocumentNode,
	new_type: string,
	new_layout: string | null = null
) {
	const node_schema = tr.schema[node.type];
	const new_node_schema = tr.schema[new_type];
	const new_node: DocumentNode = {
		id: tr.generate_id(),
		type: new_type
	};

	for (const property_name of Object.keys(node_schema.properties)) {
		if (property_name in new_node_schema.properties) {
			new_node[property_name] = structuredClone(node[property_name]);
		}
	}
	if (new_layout && 'layout' in new_node_schema.properties) new_node.layout = new_layout;

	tr.create(new_node);

	const node_array = structuredClone(tr.get(node_array_path));
	node_array.nodes[node_index] = new_node.id;
	tr.set(node_array_path, node_array);
	tr.set_selection({
		type: 'node',
		path: node_array_path,
		anchor_offset: node_index,
		focus_offset: node_index + 1
	});
}

/**
 * Command that cycles through available node types in a node array.
 * Direction can be 'next' or 'previous'.
 */
export class CycleNodeTypeCommand extends Command {
	direction: 'next' | 'previous';

	#cycle_node_state: () => ReturnType<typeof get_cycle_node_state>;

	constructor(direction: 'next' | 'previous', context: AppCommandContext) {
		super(context);
		this.direction = direction;
		this.#cycle_node_state = derived(context.session, () =>
			get_cycle_node_state(this.context.session as AppSession)
		);
	}

	get cycle_node_state() {
		return this.#cycle_node_state();
	}

	is_enabled() {
		return this.context.editable && (this.cycle_node_state?.available_types.length ?? 0) > 0;
	}

	execute() {
		const cycle_node_state = this.cycle_node_state;
		if (!cycle_node_state || cycle_node_state.available_types.length === 0) return;

		const { available_types } = cycle_node_state;
		const new_type = this.direction === 'next' ? available_types[0] : available_types.at(-1);
		if (!new_type) return;
		this.execute_with_type(new_type);
	}

	execute_with_type(new_type: string, new_layout: string | null = null) {
		const session = this.context.session as AppSession;
		const cycle_node_state = this.cycle_node_state;
		if (!cycle_node_state?.available_types.includes(new_type)) return;

		const { node, node_array_path, node_index } = cycle_node_state;
		const allowed_layouts = get_node_layouts(session, new_type);
		const selected_layout =
			new_layout !== null && allowed_layouts.includes(new_layout) ? new_layout : null;
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: node_array_path,
			anchor_offset: node_index,
			focus_offset: node_index + 1
		});

		if (is_node_subtree_empty(session, node)) {
			// The empty node is replaced by a blank one of the new type, from its
			// inserter or its schema defaults. A type that can't be built, or a
			// refused insert, leaves the document as it is.
			if (!is_node_type_insertable(session.schema, session.config, new_type)) return;
			if (!insert_node_of_type(tr, new_type)) return;
			const replacement_id = tr.get(node_array_path)?.nodes?.[node_index];
			if (replacement_id && selected_layout && 'layout' in tr.schema[new_type].properties) {
				tr.set([replacement_id, 'layout'], selected_layout);
			}
		} else {
			replace_node_with_equivalent_type(
				tr,
				node_array_path,
				node_index,
				node,
				new_type,
				selected_layout
			);
		}

		session.apply(tr);
	}
}

/**
 * Command that toggles link marks on text selections.
 * Prompts user for URL when creating a link.
 */
export class ToggleLinkCommand extends Command {
	get active(): boolean {
		return this.is_active();
	}

	is_active() {
		const selected_marks = this.context.session.selected_marks;
		return selected_marks.length === 1 && selected_marks[0].node.type === 'link';
	}

	is_enabled() {
		const { session, editable } = this.context;
		if (!session.available_mark_types.includes('link')) return false;
		const selected_marks = session.selected_marks;
		const selection_touches_marks = selected_marks.length > 0;
		const can_remove_link = selected_marks.length === 1 && selected_marks[0].node.type === 'link';
		const can_create_link =
			!selection_touches_marks &&
			session.selection?.type === 'text' &&
			!is_selection_collapsed(session.selection);

		return Boolean(
			editable && session.selection?.type === 'text' && (can_remove_link || can_create_link)
		);
	}

	execute() {
		const session = this.context.session;
		const selected_marks = session.selected_marks;
		const can_remove_link = selected_marks.length === 1 && selected_marks[0].node.type === 'link';

		if (can_remove_link) {
			// Delete link
			session.apply(session.tr.toggle_mark('link'));
		} else {
			// Create the link with an empty href: the link popover picks it up
			// and focuses its URL input (one-shot signal), so the URL is typed
			// inline instead of through a blocking native prompt.
			request_link_autofocus();
			session.apply(session.tr.toggle_mark('link', { href: '' }));
		}
	}
}
