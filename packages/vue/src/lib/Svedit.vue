<script setup lang="ts" generic="S extends DocumentSchema">
import {
	computed,
	inject,
	nextTick,
	onBeforeUnmount,
	onMounted,
	provide,
	ref,
	toRaw,
	watch,
	watchEffect
} from 'vue';

import {
	copy_selection,
	paste,
	is_form_field_event,
	is_selection_collapsed,
	read_selection,
	read_target_selection,
	render_selection,
	selections_equal,
	apply_composition,
	apply_input,
	paths_equal,
	DomIndex,
	hold_dev_reloads,
	node_region_selection,
	arrays_under_press,
	gap_at_point
} from '@svedit/core';
import { create_node_visibility } from './node_visibility.js';
import DefaultNodeSelectionMarkers from './NodeSelectionMarkers.vue';
import './styles/svedit-colors.css';
import './styles/svedit-animations.css';
import './styles/svedit-nesting.css';

import type {
	DocumentSchema,
	NodeSelection,
	Selection,
	TextSelection,
	DocumentPath,
	SveditContext
} from './types.js';
import type { KeyMapper, Keymap } from '@svedit/core';
import type Session from './Session.js';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
	defineProps<{
		/** The schema-typed session instance */
		session: Session<S>;
		/** The path to the root element (e.g. ['page_1']) */
		path: DocumentPath;
		/** The `autocapitalize` attribute on the canvas element */
		autocapitalize?: 'on' | 'off';
		/** The `spellcheck` attribute on the canvas element */
		spellcheck?: 'true' | 'false';
	}>(),
	{ autocapitalize: 'on', spellcheck: 'true' }
);

/** Determines wether the document should be editable or read-only. Two-way bindable. */
const editable = defineModel<boolean>('editable', { default: false });

const canvas_el = ref<HTMLElement>();
// Every node path derives from the root path, so it keeps its identity
// while its segments stay the same. Apps may pass an expression that
// depends on the whole document (e.g. `:path="[session.doc.document_id]"`),
// a fresh array on every edit, which would otherwise re-render every node.
const root_path = computed<DocumentPath>((previous) =>
	previous && paths_equal(previous, props.path) ? previous : props.path
);
const root_node = computed(() => props.session.get(root_path.value));
const Overlays = computed(() => props.session.config.system_components?.overlays);
const NodeSelectionMarkers = computed(
	() =>
		props.session.config.system_components?.node_selection_markers ?? DefaultNodeSelectionMarkers
);
const RootComponent = computed(() => props.session.config.node_components[root_node.value.type]);

const is_composing = ref(false);
const canvas_focused = ref(false);
let before_composition_selection: TextSelection | null = null;
// Selection restoration and selection revealing are separate concerns.
// DOM changes (for example, toggling an annotation) can require rebuilding
// the native selection even when the logical selection did not move. Keep
// the last selection rendered while focused so those rebuilds do not also
// move the viewport.
let last_rendered_selection_snapshot: string | null = null;
// Set by onselectionchange before it commits a DOM-derived selection
// to the model. The selection watcher consumes-and-clears it to skip
// rerender on DOM-driven changes (the DOM is already in place).
let selection_source_is_dom = false;
// The selection's change stamp right after the latest ingest (see
// session.ingest), until a local change. A selection that hasn't changed since
// is the ingest's: it moved only to stay on its nodes, so rendering it never
// scrolls and leaves a DOM selection alone that already matches. The selection
// watcher consumes-and-clears it.
let ingested_selection_version: number | null = null;
// Set when the selection changes outside an ingest (a transaction, an
// assignment, a host moving it), until the next render. A pending local move
// scrolls even when an ingest moved the selection after it.
let local_move_pending = false;
// Set by a pointer down inside the canvas, cleared when the canvas gains or
// loses focus.
let pointer_down_inside = false;
// Set when a click returns focus to the canvas from an element inside it (an
// input, a <summary>). The browser places the clicked caret, so the render on
// refocus must not put the old selection back over it. The selection watcher
// consumes-and-clears it.
let focus_returned_by_pointer = false;

// let is_mobile = computed(() => is_mobile_browser());
// let is_chrome_desktop = computed(() => is_chrome_desktop_browser());

const context: SveditContext<S> = {
	get session() {
		return props.session;
	},
	get editable() {
		return editable.value;
	},
	set editable(value) {
		editable.value = value;
	},
	get is_composing() {
		return is_composing.value;
	},
	get canvas_el() {
		return canvas_el.value;
	},
	get canvas_focused() {
		return canvas_focused.value;
	},
	focus_canvas,
	// The lookups between the DOM and the document
	dom_index: new DomIndex(() => props.session),
	path_of: (element: Element | null | undefined) => context.dom_index.path_of(element),
	element_at: (path: DocumentPath) => context.dom_index.element_at(path)
};

provide('svedit', context);
const visibility_registry = create_node_visibility(context);

/** Expose function so parent can call it */
defineExpose({ focus_canvas });

// The selection mapping finds the index through the canvas element
let detach_dom_index: (() => void) | undefined;
onMounted(() => {
	if (canvas_el.value) detach_dom_index = context.dom_index.attach(canvas_el.value);
});
onBeforeUnmount(() => detach_dom_index?.());

// In vite dev, hold code updates while this session has unsaved edits.
// Post flush, so it never runs during server rendering.
watchEffect(
	(on_cleanup) => {
		const release = hold_dev_reloads(props.session);
		if (release) on_cleanup(release);
	},
	{ flush: 'post' }
);

// Notes the selection each ingest leaves, see ingested_selection_version,
// and each selection change outside an ingest, see local_move_pending. An
// ingest's change event comes before the store's other subscribers in its
// flush, so the subscriber can tell the ingest's move from a local one. Post
// flush, so it never runs during server rendering.
watchEffect(
	(on_cleanup) => {
		const session = props.session;
		let seen_version = session.store.key_version('selection');
		const stop_changes = session.on_change(({ origin }) => {
			const local = origin === 'transaction' || origin === 'undo' || origin === 'redo';
			if (local) ingested_selection_version = null;
			else ingested_selection_version = session.store.key_version('selection');
		});
		const stop_flushes = session.store.subscribe(() => {
			const version = session.store.key_version('selection');
			if (version !== seen_version && version !== ingested_selection_version)
				local_move_pending = true;
			seen_version = version;
		});
		on_cleanup(() => {
			stop_changes();
			stop_flushes();
		});
	},
	{ flush: 'post' }
);

// Get KeyMapper from context (may be undefined if not provided)
const key_mapper = inject<KeyMapper | undefined>('key_mapper', undefined);

// Initialize commands and keymap on the session. Runs after mount and
// re-runs when the session or its config changes.
watchEffect(
	() => {
		props.session.initialize_commands(context);
	},
	{ flush: 'post' }
);

function onbeforeinput(event: InputEvent) {
	// Read mode has no editing host of its own, and a form field edits itself
	if (!editable.value || is_form_field_event(event)) return;
	// Let the native undo through that oncompositionend triggers
	if (event.inputType === 'historyUndo' && is_composing.value) return;
	// While composing, only remember where the composition started;
	// oncompositionend makes the final replacement
	if (event.isComposing) {
		before_composition_selection ??= read_target_selection(event);
		return;
	}
	apply_input(props.session, event, canvas_el.value);
}

/**
 * Handles composition start events for input methods like dead keys
 * This occurs when user starts typing a composed character (e.g., backtick for accents)
 */
function oncompositionstart(event: CompositionEvent) {
	if (!editable.value || is_form_field_event(event)) return;
	if (props.session.selection?.type !== 'text') {
		// Remove all ranges - completely clears the selection
		window.getSelection()?.removeAllRanges();

		// Restore
		setTimeout(() => {
			render_selection(props.session, canvas_el.value);
		}, 0);
		return;
	}

	// Disable keydown event handling during composition. This way, you can confirm
	// a diacritic (a->ä) with ENTER without causing a line break.
	if (key_mapper) key_mapper.skip_onkeydown = true;
	is_composing.value = true;
	return;
}

/**
 * Handles composition end events for input methods like dead keys
 * This occurs when composition is complete (e.g., after typing 'a' following backtick to get 'à')
 */
function oncompositionend(event: CompositionEvent) {
	const session = props.session;
	if (is_form_field_event(event)) return;
	// Read mode never starts a composition and applies none, but one that
	// started while editing must still end, or keydowns stay skipped
	if (!editable.value) {
		if (is_composing.value) end_composition();
		before_composition_selection = null;
		return;
	}
	if (!canvas_el.value?.contains(document.activeElement)) return;
	if (session.selection?.type === 'text') {
		apply_composition(session, canvas_el.value, before_composition_selection, event.data);
		end_composition();
	}

	// Reset before_composition_selection, so we are ready for capturing the starting selection
	// of the next composition.
	before_composition_selection = null;
	return;
}

function end_composition() {
	// NOTE: We need a little timeout to nudge Safari into not handling the
	// ENTER press when confirming a diacritic
	setTimeout(() => {
		if (key_mapper) key_mapper.skip_onkeydown = false;
		is_composing.value = false;
	}, 100);
}

// Map DOM selection to internal model
function onselectionchange() {
	if (!editable.value) return;
	if (!canvas_focused.value) return;
	if (is_composing.value) return;
	const dom_selection = window.getSelection();
	if (!dom_selection?.rangeCount) return;

	// Only handle selection changes if selection is within the canvas
	const range = dom_selection.getRangeAt(0);
	if (!canvas_el.value?.contains(range.commonAncestorContainer)) return;
	const selection = read_selection(props.session, canvas_el.value);
	// An unchanged selection is not reassigned, to avoid a needless rerender
	if (!selection || selections_equal(selection, props.session.selection)) return;
	selection_source_is_dom = true;
	props.session.selection = selection;
}

/**
 * @param event - The clipboard event
 * @param delete_selection - used by oncut()
 */
function oncopy(event: ClipboardEvent, delete_selection = false) {
	const session = props.session;
	// Only handle copy events if editable and focus is within the canvas
	if (!editable.value) return;
	if (!canvas_el.value?.contains(document.activeElement)) return;
	if (is_form_field_event(event)) return;
	// A caret selects nothing: let the event pass, so neither the clipboard
	// nor the document changes (a cut would delete like Backspace)
	if (!session.selection || is_selection_collapsed(session.selection)) return;

	event.preventDefault();
	event.stopPropagation();
	copy_selection(session, event.clipboardData);
	if (delete_selection) session.apply(session.tr.delete_selection());
}

function oncut(event: ClipboardEvent) {
	if (!editable.value) return;
	oncopy(event, true);
}

async function onpaste(event: ClipboardEvent) {
	const session = props.session;
	// Only handle paste events if editable and focus is within the canvas
	if (!editable.value) return;
	if (!canvas_el.value?.contains(document.activeElement)) return;
	if (is_form_field_event(event)) return;
	event.preventDefault();
	await paste(session, event.clipboardData, root_path.value);
}

// The keymap pushed on focus. Blur removes exactly this one: session.keymap
// may be reassigned while focused, and other scopes (e.g. a modal's) may
// have been pushed on top of it in the meantime.
let pushed_keymap: Keymap | null = null;

// Handle focus - push session's keymap onto stack.
// The focused state flips synchronously; Vue flushes the DOM update (e.g.
// removal of selection highlight spans) in the microtask right after this
// event handler, before the browser processes the click's selection.
function handle_canvas_focus(event: FocusEvent) {
	// Only a click: focus that returns by keyboard or script gets the model selection
	focus_returned_by_pointer =
		pointer_down_inside &&
		!canvas_focused.value &&
		event.relatedTarget instanceof Node &&
		!!canvas_el.value?.contains(event.relatedTarget);
	pointer_down_inside = false;
	canvas_focused.value = true;
	if (key_mapper && !pushed_keymap) {
		pushed_keymap = props.session.keymap;
		key_mapper.push_scope(pushed_keymap);
	}
}

// Handle blur - remove the document's keymap from the stack.
function handle_canvas_blur() {
	pointer_down_inside = false;
	canvas_focused.value = false;
	if (key_mapper && pushed_keymap) {
		key_mapper.remove_scope(pushed_keymap);
		pushed_keymap = null;
	}
}

// A press on a region marked data-select="node" selects its node, and a
// press in empty space lands in the gap there (see hidden_gap_selection).
// The canvas takes focus after the DOM update, so the focus already sees the
// node selection (inputmode "none": no virtual keyboard on iOS).
//
// A mouse press lands on pointerdown. A finger or a pen that goes down may
// be starting a scroll, so its press lands only as a tap: once the browser
// has sent both the pointerup and the mousedown of the press. A scroll
// cancels the first or never sends the second. The mousedown of a finger
// follows its pointerup, that of a hovering pen its pointerdown.
//
// A mousedown cannot wait for the render a hidden gap is found by. The gap
// of a press that lifted first is looked up on its pointerup, which the
// browser follows with a microtask checkpoint: the answer is there by the
// mousedown. A mousedown that still comes sooner is cancelled, and the press
// lands once the answer is.
type GapLookup = {
	session: typeof props.session;
	done: boolean;
	selection: NodeSelection | null;
	awaited: boolean;
};
let press: {
	pointer_id: number;
	lifted: boolean;
	mouse_down: boolean;
	lookup: GapLookup | null;
} | null = null;
function land(selection: NodeSelection) {
	props.session.selection = selection;
	void nextTick(focus_canvas);
}
function land_press(event: MouseEvent) {
	const selection = node_region_selection(props.session, event, canvas_el.value);
	if (selection) land(selection);
	else void land_in_hidden_gap(event);
}

function onpointerdown(event: PointerEvent) {
	pointer_down_inside = true;
	landed_in_hidden_gap = false;
	press =
		event.pointerType === 'mouse'
			? null
			: { pointer_id: event.pointerId, lifted: false, mouse_down: false, lookup: null };
	cancel_hidden_gap_press?.();
	if (editable.value && !press) land_press(event);
}

function onpointerup(event: PointerEvent) {
	const tap = press;
	if (tap?.pointer_id !== event.pointerId) return;
	tap.lifted = true;
	if (!editable.value) return;
	if (tap.mouse_down) {
		press = null;
		land_press(event);
		return;
	}
	if (node_region_selection(props.session, event, canvas_el.value)) return;
	const lookup: GapLookup = {
		session: props.session,
		done: false,
		selection: null,
		awaited: false
	};
	tap.lookup = lookup;
	void hidden_gap_selection(event).then((selection) => {
		lookup.done = true;
		lookup.selection = selection;
		if (lookup.awaited) land_lookup(lookup);
	});
}

function onpointercancel(event: PointerEvent) {
	if (press?.pointer_id === event.pointerId) press = null;
}

// The gap a lookup found, unless the editor turned read-only, took another
// session or left the page since
function land_lookup(lookup: GapLookup): boolean {
	const selection = lookup.selection;
	if (!selection || !editable.value || props.session !== lookup.session) return false;
	if (!canvas_el.value?.isConnected) return false;
	land(selection);
	return true;
}

// Cancels the native caret placement and focus change of that press
function onmousedown(event: MouseEvent) {
	const tap = press;
	if (tap?.lifted) press = null;
	else if (tap) tap.mouse_down = true;
	if (!editable.value) return;
	if (tap?.lifted) {
		const region = node_region_selection(props.session, event, canvas_el.value);
		const lookup = tap.lookup;
		if (region) land(region);
		else if (lookup?.done) landed_in_hidden_gap = land_lookup(lookup);
		else if (lookup) landed_in_hidden_gap = lookup.awaited = true;
	}
	if (landed_in_hidden_gap || node_region_selection(props.session, event, canvas_el.value)) {
		event.preventDefault();
	}
	landed_in_hidden_gap = false;
}

// A press in empty space lands in the gap there, even while it is hidden.
// Where two gaps could share a line only the active array shows its own
// (NodeGap, "Which gaps show"), so the space at the edge of another array
// may hold nothing to press. A press on an array's own box, or on a
// node's box around its arrays, makes those arrays active, waits for Vue
// to render them and asks the browser what is under the pointer: the gaps'
// own CSS decides, nothing is measured here. Vue renders in a microtask,
// which the browser runs after the pointerdown listeners and before it
// dispatches mousedown, so the flag is set by the time mousedown reads it.
// The arrays go back before anything paints; a gap that was hit gets the
// node caret, which makes its array active again.
let landed_in_hidden_gap = false;
// Puts the arrays of a press still waiting for its render back and drops
// the press: a newer press or the unmount came first
let cancel_hidden_gap_press: (() => void) | null = null;
async function hidden_gap_selection(event: MouseEvent): Promise<NodeSelection | null> {
	const session = props.session;
	const arrays = arrays_under_press(event, canvas_el.value);
	const restore = visibility_registry.force_active(arrays.map((el) => el.dataset.arrayId ?? ''));
	if (!restore) return null;
	const { clientX, clientY } = event;
	let cancelled = false;
	cancel_hidden_gap_press = () => {
		cancelled = true;
		cancel_hidden_gap_press = null;
		restore();
	};
	await nextTick();
	if (cancelled) return null;
	cancel_hidden_gap_press = null;
	let gap;
	try {
		// The editor may have turned read-only or taken another session meanwhile
		if (!editable.value || props.session !== session) return null;
		gap = gap_at_point(arrays, clientX, clientY);
	} finally {
		restore();
	}
	if (!gap) return null;
	return { type: 'node', path: gap.path, anchor_offset: gap.offset, focus_offset: gap.offset };
}
async function land_in_hidden_gap(event: MouseEvent) {
	const selection = await hidden_gap_selection(event);
	if (!selection) return;
	landed_in_hidden_gap = true;
	land(selection);
}
onBeforeUnmount(() => cancel_hidden_gap_press?.());

function focus_canvas() {
	canvas_focused.value = true;
	// The selection is rendered after the focus change. Until then the
	// browser would scroll to the canvas's start, so the render reveals
	// the caret instead.
	canvas_el.value?.focus({ preventScroll: true });
}

// Whenever the model selection, the document (which may have rebuilt the DOM
// under an unchanged selection, e.g. an annotation toggle) or the canvas focus
// changes, render the selection. Runs after the DOM has been updated
// (flush: 'post').
// Skip when canvas is not focused to avoid stealing focus back
// (e.g., when a dialog is open and selection highlight fragments re-render).
// Only local moves scroll; an ingest's never do.
// Consume the dom-driven and ingest flags at the top so they never carry
// stale state into the next change, even when we early-return.
watch(
	[() => props.session.selection, () => props.session.doc, canvas_focused],
	() => {
		const dom_driven = selection_source_is_dom;
		selection_source_is_dom = false;
		const ingest_driven =
			!local_move_pending &&
			ingested_selection_version !== null &&
			props.session.store.key_version('selection') === ingested_selection_version;
		ingested_selection_version = null;
		local_move_pending = false;
		const returned_by_pointer = focus_returned_by_pointer;
		focus_returned_by_pointer = false;
		if (!canvas_focused.value || returned_by_pointer) return;
		const selection_snapshot = JSON.stringify(props.session.selection);
		const moved = selection_snapshot !== last_rendered_selection_snapshot;
		render_selection(
			props.session,
			canvas_el.value,
			dom_driven || (ingest_driven && !moved),
			!dom_driven && !ingest_driven && moved
		);
		last_rendered_selection_snapshot = selection_snapshot;
	},
	{ flush: 'post' }
);

// TODO: We must get rid of the global handlers here, so Svedit doesn't conflict
// with any app-specific event handling.
onMounted(() => {
	document.addEventListener('selectionchange', onselectionchange);
	document.addEventListener('cut', oncut);
	document.addEventListener('copy', oncopy);
	document.addEventListener('paste', onpaste);
});

onBeforeUnmount(() => {
	document.removeEventListener('selectionchange', onselectionchange);
	document.removeEventListener('cut', oncut);
	document.removeEventListener('copy', oncopy);
	document.removeEventListener('paste', onpaste);
	// Unmounting while focused (route change, remount with a new key) must
	// not leave the session keymap on the app's KeyMapper stack.
	if (key_mapper && pushed_keymap) {
		key_mapper.remove_scope(pushed_keymap);
		pushed_keymap = null;
	}
});
</script>

<!-- TODO: move oncut/copy/paste handlers inside .svedit -->
<template>
	<div class="svedit" :class="{ editable }">
		<!-- Overlays must be before canvas so they initialize first. -->
		<component :is="NodeSelectionMarkers" v-if="editable" />
		<component :is="Overlays" v-if="Overlays" />
		<!--
			inputmode follows the model selection: for custom property and node
			gap selections it is "none", so iOS does not open the virtual
			keyboard. With a text selection, or no selection yet, it is "text":
			iOS 27 Safari decides on the keyboard from the inputmode at the time
			the tap focuses the canvas, so a fresh document needs "text" for the
			first tap into text to open the keyboard.
		-->
		<div
			ref="canvas_el"
			class="svedit-canvas"
			:class="[
				$attrs.class,
				{
					'hide-selection': editable && session.selection?.type === 'node',
					'node-caret':
						session.selection?.type === 'node' &&
						session.selection.anchor_offset === session.selection.focus_offset,
					'property-selection': session.selection?.type === 'property'
				}
			]"
			:inputmode="session.selection && session.selection.type !== 'text' ? 'none' : 'text'"
			:contenteditable="editable ? 'true' : 'false'"
			tabindex="-1"
			:autocapitalize="autocapitalize"
			:spellcheck="spellcheck"
			@beforeinput="onbeforeinput"
			@compositionstart="oncompositionstart"
			@compositionend="oncompositionend"
			@focus="handle_canvas_focus"
			@blur="handle_canvas_blur"
			@pointerdown="onpointerdown"
			@pointerup="onpointerup"
			@pointercancel="onpointercancel"
			@mousedown="onmousedown"
		>
			<component :is="RootComponent" :path="root_path" />
		</div>
	</div>
</template>

<style scoped>
/* The editor is the containing block of the overlays rendered inside it
   (node selection markers, an app's overlays), so in a scrolling pane
   they scroll natively with the content instead of following it a frame
   behind. No isolation: overlays must still stack above app chrome. */
.svedit {
	position: relative;
}

.svedit-canvas {
	caret-color: var(--editing);
	caret-shape: bar;
	/* Default to vertical/ column flow with: --row: 0; (the most common case)
		Prevents silent failures when developers forget to set the row property in their top level node component.
		TODO: Warn developers in dev mode via console if they forget to set the --row property and use a different flow.*/
	--row: 0;
}
.svedit-canvas:focus {
	outline: none;
}

@media not (pointer: coarse) {
	.svedit-canvas.hide-selection {
		caret-color: transparent;
	}
}

/* When the caret is in a node gap we never want to see the caret */
.svedit-canvas.node-caret,
.svedit-canvas.property-selection {
	caret-color: transparent;
}
</style>

<style>
/* Selection paint — wrapped in :where() so consumers can override with
	   a plain `::selection` rule. Final specificity is just (0,0,1),
	   trivially beatable. */
:where(.svedit-canvas) ::selection {
	background: var(--editing-muted);
}

/* The canvas's children take their caret color from --editing instead of
   inheriting the canvas's, so the selection state classes restyle the
   canvas alone, not the whole document. The canvas's own caret color still
   follows them, which is the one iOS Safari uses. Elsewhere, the caret can
   only be in the selectables of node gaps and properties, or in unfocused
   texts, in those states, which hide it on their own. */
:where(.svedit-canvas) > * {
	caret-color: var(--editing);
}
:where(.svedit-canvas .svedit-selectable:not(.text)) {
	caret-color: transparent;
}

/* A node selection only spans the selected nodes and the gaps between
   them, so hiding its native highlight there, rather than everywhere in
   the canvas, keeps a selection change from restyling the document. */
@media not (pointer: coarse) {
	@supports (anchor-name: --test) {
		.svedit-canvas [data-selected]::selection,
		.svedit-canvas [data-selected] ::selection,
		.svedit-canvas .svedit-selectable:not(.text)::selection,
		.svedit-canvas .svedit-selectable:not(.text) ::selection {
			background: transparent;
		}
	}
}
</style>
