// Framework-free core of Svedit: document model, Session, Transaction,
// commands, transforms, paste and export utilities and all types. The
// framework bindings (svedit for Svelte) add components and reactivity.

export { default as Session } from './Session.js';
export { default as Transaction } from './Transaction.js';

// Change notification, for framework bindings
export { Store, derived, shallow_equal } from './reactive.js';
export type { Listener, Subscribable, Tracker, DerivedSource } from './reactive.js';

// Public types
export type * from './types.js';
export type { SelectedAttachment } from './doc_utils.js';
export type { Keymap } from './KeyMapper.js';

// Document utilities
export {
	define_document_schema,
	is_primitive_type,
	get_default_node_type,
	get_property_default,
	fill_node_defaults,
	fill_document_defaults,
	validate_document_schema,
	validate_document,
	validate_node,
	get_referencing_node_ids,
	op_node_id,
	root_path,
	// Insertability of node types (custom inserter or schema defaults)
	get_default_construction_error,
	is_node_type_insertable,
	// Config and schema checks
	check_config_completeness,
	validate_config_components
} from './doc_utils.js';
export { apply_ops } from './ops.js';

// Command system
export { default as Command } from './Command.js';
export * from './Command.js';

// Keyboard handling
export { KeyMapper, define_keymap } from './KeyMapper.js';

// Transforms and utilities
export * from './transforms.js';
export * from './utils.js';

// Clipboard and DOM selection mapping, for framework bindings
export { copy_selection, paste } from './clipboard.js';
export {
	selections_equal,
	is_dom_selection_backwards,
	read_text_selection,
	read_selection,
	write_selection,
	render_selection,
	apply_composition,
	read_target_selection,
	apply_input,
	park_dom_selection,
	find_adjacent_field,
	node_region_selection
} from './dom_selection.js';
export { DomIndex, dom_index_of, path_of, gap_of } from './dom_index.js';
export type { GapPosition } from './dom_index.js';
export {
	flow_axis_of,
	selection_array_paths,
	get_selection_pins,
	get_anchor_pins,
	node_selection_marks,
	selected_keys,
	selection_endpoint_keys,
	should_position_gap,
	active_arrays,
	arrays_under_press,
	gap_at_point
} from './nesting.js';
export type { FlowAxis, GapKind, NodeSelectionMarks, SelectionPin } from './nesting.js';

export type {
	HtmlPasteConfig,
	HtmlBlockTag,
	HtmlBlockMapping,
	HtmlMarkMapping,
	HtmlListTag,
	HtmlListMapping,
	HtmlContainerMapping
} from './html_paste.js';

export { export_text_html } from './html_export.js';
export type { MarkHtmlExporter } from './html_export.js';
export { escape_html, safe_html_href } from './html_utils.js';

// Dev reload hold, called by the editors
export { hold_dev_reloads } from './dev_hold_reloads.js';
