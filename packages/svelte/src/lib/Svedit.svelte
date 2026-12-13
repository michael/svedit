<script lang="ts" generics="S extends DocumentSchema">
	import { flushSync, getContext, onDestroy, setContext, untrack } from 'svelte';
	import { copy_selection, paste, is_form_field_event, is_selection_collapsed } from '@svedit/core';
	import {
		read_selection,
		read_target_selection,
		render_selection,
		selections_equal,
		apply_composition,
		apply_input,
		park_dom_selection,
		DomIndex,
		hold_dev_reloads,
		node_region_selection,
		arrays_under_press,
		gap_at_point
	} from '@svedit/core';
	import { create_node_visibility } from './node_visibility.svelte.js';
	import { paths_equal } from '@svedit/core';
	import DefaultNodeSelectionMarkers from './NodeSelectionMarkers.svelte';
	import './styles/svedit-colors.css';
	import './styles/svedit-animations.css';
	import './styles/svedit-nesting.css';
	import type {
		DocumentPath,
		DocumentSchema,
		NodeSelection,
		SveditProps,
		TextSelection
	} from './types.js';
	import type { KeyMapper, Keymap } from '@svedit/core';

	let {
		session,
		editable = $bindable(false),
		path,
		class: css_class,
		autocapitalize = 'on',
		spellcheck = 'true'
	}: SveditProps<S> = $props();

	let canvas_el: HTMLElement | undefined;
	// Every node path derives from the root path, so it lives in its own state,
	// updated only when its segments change. Apps may pass an expression that
	// depends on the whole document (e.g. `path={[session.doc.document_id]}`),
	// which would otherwise make every node's path re-check on every edit.
	let root_path: DocumentPath = $state.raw(untrack(() => path));
	$effect.pre(() => {
		const current = untrack(() => root_path);
		if (!paths_equal(current, path)) root_path = path;
	});
	// A new session and path can arrive together, and in async mode blocks update
	// before the effect above, so for one update the old path finds no node.
	let root_node = $derived(session.get(root_path));
	let RootComponent = $derived(root_node && session.config.node_components[root_node.type]);
	let Overlays = $derived(session.config.system_components?.overlays);
	let NodeSelectionMarkers = $derived(
		session.config.system_components?.node_selection_markers ?? DefaultNodeSelectionMarkers
	);
	let is_composing = $state(false);
	let canvas_focused = $state(false);
	let before_composition_selection: TextSelection | null = null;
	// Rebuilding the native selection (e.g. after toggling an annotation)
	// must not move the viewport unless the logical selection moved.
	let last_rendered_selection: string | null = null;
	// Set when a selection change comes from the DOM, which is already in place
	let selection_source_is_dom = false;
	// The selection's change stamp right after the latest ingest (see
	// session.ingest), until a local change. A selection that hasn't changed
	// since is the ingest's: it moved only to stay on its nodes, so rendering
	// it never scrolls and leaves a DOM selection alone that already matches.
	let ingested_selection_version: number | null = null;
	// Set when the selection changes outside an ingest (a transaction, an
	// assignment, a host moving it), until the next render. A pending local
	// move scrolls even when an ingest moved the selection after it.
	let local_move_pending = false;
	// Set by a pointer down inside the canvas, cleared when the canvas gains
	// or loses focus
	let pointer_down_inside = false;
	// Set when a click returns focus to the canvas from an element inside it
	// (an input, a <summary>). The browser places the clicked caret, so the
	// render on refocus must not put the old selection back over it.
	let focus_returned_by_pointer = false;

	/** Expose function so parent can call it */
	export { focus_canvas };

	const context = {
		get session() {
			return session;
		},
		get editable() {
			return editable;
		},
		set editable(value) {
			editable = value;
		},
		get is_composing() {
			return is_composing;
		},
		get canvas_el() {
			return canvas_el;
		},
		get canvas_focused() {
			return canvas_focused;
		},
		focus_canvas,
		// The lookups between the DOM and the document
		dom_index: new DomIndex(() => session),
		path_of: (element: Element | null | undefined) => context.dom_index.path_of(element),
		element_at: (path: DocumentPath) => context.dom_index.element_at(path)
	};
	setContext('svedit', context);
	const visibility_registry = create_node_visibility(context);

	// Optional, provided by the app
	const key_mapper = getContext<KeyMapper | undefined>('key_mapper');
	// The session keymap pushed on focus, removed again on blur
	let pushed_keymap: Keymap | null = null;

	$effect(() => {
		session.initialize_commands(context);
	});

	$effect(() => (canvas_el ? context.dom_index.attach(canvas_el) : undefined));

	// In vite dev, hold code updates while this session has unsaved edits
	$effect(() => hold_dev_reloads(session));

	// Notes the selection each ingest leaves, see ingested_selection_version,
	// and each selection change outside an ingest, see local_move_pending. An
	// ingest's change event comes before the store's other subscribers in its
	// flush, so the subscriber can tell the ingest's move from a local one.
	$effect(() => {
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
		return () => {
			stop_changes();
			stop_flushes();
		};
	});

	const is_focus_inside = () => !!canvas_el?.contains(document.activeElement);

	function onbeforeinput(event: InputEvent) {
		// Read mode has no editing host of its own, and a form field edits itself
		if (!editable || is_form_field_event(event)) return;
		// Let the native undo through that oncompositionend triggers
		if (event.inputType === 'historyUndo' && is_composing) return;
		// While composing, only remember where the composition started;
		// oncompositionend makes the final replacement
		if (event.isComposing) {
			before_composition_selection ??= read_target_selection(event);
			return;
		}
		apply_input(session, event, canvas_el);
	}

	/** Composition (e.g. dead keys for accents) starts */
	function oncompositionstart(event: CompositionEvent) {
		if (!editable || is_form_field_event(event)) return;
		if (session.selection?.type !== 'text') {
			window.getSelection()?.removeAllRanges();
			setTimeout(() => render_selection(session, canvas_el), 0);
			return;
		}
		// So Enter can confirm a composition without breaking the line
		if (key_mapper) key_mapper.skip_onkeydown = true;
		is_composing = true;
	}

	/** Composition (e.g. 'à' after a backtick) is complete */
	function oncompositionend(event: CompositionEvent) {
		if (is_form_field_event(event)) return;
		// Read mode never starts a composition and applies none, but one that
		// started while editing must still end, or keydowns stay skipped
		if (!editable) {
			if (is_composing) end_composition();
			before_composition_selection = null;
			return;
		}
		if (!is_focus_inside()) return;
		if (session.selection?.type === 'text' && canvas_el) {
			apply_composition(session, canvas_el, before_composition_selection, event.data);
			end_composition();
		}
		before_composition_selection = null;
	}

	function end_composition() {
		// A little timeout keeps Safari from handling the Enter that confirmed a diacritic
		setTimeout(() => {
			if (key_mapper) key_mapper.skip_onkeydown = false;
			is_composing = false;
		}, 100);
	}

	/** Map the DOM selection to the model */
	function onselectionchange() {
		if (!editable || !canvas_focused || is_composing || !canvas_el) return;
		const dom_selection = window.getSelection();
		if (
			!dom_selection?.rangeCount ||
			!canvas_el.contains(dom_selection.getRangeAt(0).commonAncestorContainer)
		)
			return;
		const selection = read_selection(session, canvas_el);
		// An unchanged selection is not reassigned, to avoid a needless rerender
		if (!selection || selections_equal(selection, session.selection)) return;
		selection_source_is_dom = true;
		session.selection = selection;
	}

	function oncopy(event: ClipboardEvent, delete_selection = false) {
		if (!editable || !is_focus_inside() || is_form_field_event(event)) return;
		// A caret selects nothing: let the event pass, so neither the clipboard
		// nor the document changes (a cut would delete like Backspace)
		if (!session.selection || is_selection_collapsed(session.selection)) return;
		event.preventDefault();
		event.stopPropagation();
		copy_selection(session, event.clipboardData);
		if (delete_selection) session.apply(session.tr.delete_selection());
	}

	function oncut(event: ClipboardEvent) {
		oncopy(event, true);
	}

	function onpaste(event: ClipboardEvent) {
		if (!editable || !is_focus_inside() || is_form_field_event(event)) return;
		event.preventDefault();
		paste(session, event.clipboardData, root_path);
	}

	// flushSync removes or renders selection highlight spans immediately:
	// before the browser processes a click's selection on focus, and before a
	// popover anchors itself to the highlight on blur.
	function handle_canvas_focus(event: FocusEvent) {
		// Only a click: focus that returns by keyboard or script gets the model selection
		focus_returned_by_pointer =
			pointer_down_inside &&
			!canvas_focused &&
			event.relatedTarget instanceof Node &&
			!!canvas_el?.contains(event.relatedTarget);
		pointer_down_inside = false;
		flushSync(() => (canvas_focused = true));
		// The flush above ran the render: the flag never reaches a later one
		focus_returned_by_pointer = false;
		if (key_mapper && !pushed_keymap) {
			pushed_keymap = session.keymap;
			key_mapper.push_scope(pushed_keymap);
		}
	}

	function handle_canvas_blur() {
		pointer_down_inside = false;
		flushSync(() => (canvas_focused = false));
		remove_keymap();
	}

	// Removes the pushed keymap wherever it is on the stack, since a modal
	// may have pushed its own scope on top in between
	function remove_keymap() {
		if (key_mapper && pushed_keymap) {
			key_mapper.remove_scope(pushed_keymap);
			pushed_keymap = null;
		}
	}

	// Destroying the editor while focused (route change, {#key} remount) must
	// not leave the session keymap on the app's KeyMapper stack
	onDestroy(remove_keymap);

	// A press on a region marked data-select="node" selects its node, and a
	// press in empty space lands in the gap there (see hidden_gap_selection).
	// The selection is set before the canvas takes focus, so the focus already
	// sees the node selection (inputmode "none": no virtual keyboard on iOS).
	//
	// A mouse press lands on pointerdown. A finger or a pen that goes down may
	// be starting a scroll, so its press lands only as a tap: once the browser
	// has sent both the pointerup and the mousedown of the press. A scroll
	// cancels the first or never sends the second. The mousedown of a finger
	// follows its pointerup, that of a hovering pen its pointerdown.
	let press: { pointer_id: number; lifted: boolean; mouse_down: boolean } | null = null;
	function land_press(event: MouseEvent) {
		const selection =
			node_region_selection(session, event, canvas_el) ?? hidden_gap_selection(event);
		if (!selection) return;
		session.selection = selection;
		focus_canvas();
	}

	function onpointerdown(event: PointerEvent) {
		pointer_down_inside = true;
		landed_in_hidden_gap = false;
		press =
			event.pointerType === 'mouse'
				? null
				: { pointer_id: event.pointerId, lifted: false, mouse_down: false };
		if (editable && !press) land_press(event);
	}

	function onpointerup(event: PointerEvent) {
		if (press?.pointer_id !== event.pointerId) return;
		press.lifted = true;
		if (!press.mouse_down) return;
		press = null;
		if (editable) land_press(event);
	}

	function onpointercancel(event: PointerEvent) {
		if (press?.pointer_id === event.pointerId) press = null;
	}

	// Cancels the native caret placement and focus change of that press
	function onmousedown(event: MouseEvent) {
		const tap = press;
		if (tap?.lifted) press = null;
		else if (tap) tap.mouse_down = true;
		if (!editable) return;
		if (tap?.lifted) land_press(event);
		if (landed_in_hidden_gap || node_region_selection(session, event, canvas_el)) {
			event.preventDefault();
		}
		landed_in_hidden_gap = false;
	}

	// A press in empty space lands in the gap there, even while it is hidden.
	// Where two gaps could share a line only the active array shows its own
	// (NodeGap, "Which gaps show"), so the space at the edge of another array
	// may hold nothing to press. A press on an array's own box, or on a
	// node's box around its arrays, makes those arrays active, renders them
	// and asks the browser what is under the pointer: the gaps' own CSS
	// decides, nothing is measured here. The arrays go back before anything
	// paints; a gap that was hit gets the node caret, which makes its array
	// active again.
	let landed_in_hidden_gap = false;
	function hidden_gap_selection(event: MouseEvent): NodeSelection | null {
		const arrays = arrays_under_press(event, canvas_el);
		const restore = visibility_registry.force_active(arrays.map((el) => el.dataset.arrayId ?? ''));
		if (!restore) return null;
		let gap;
		try {
			flushSync();
			gap = gap_at_point(arrays, event.clientX, event.clientY);
		} finally {
			restore();
		}
		if (!gap) return null;
		event.preventDefault();
		landed_in_hidden_gap = true;
		return { type: 'node', path: gap.path, anchor_offset: gap.offset, focus_offset: gap.offset };
	}

	function focus_canvas() {
		flushSync(() => (canvas_focused = true));
		// The selection is rendered after the focus change. Until then the
		// browser would scroll to the canvas's start, so the render reveals
		// the caret instead.
		canvas_el?.focus({ preventScroll: true });
	}

	// Parks the native selection while the document rerenders, see park_dom_selection.
	// The effect below renders it again afterwards.
	$effect.pre(() => {
		void session.doc;
		untrack(() => {
			if (canvas_focused && !is_composing && session.selection && canvas_el)
				park_dom_selection(session, canvas_el);
		});
	});

	// Render the model selection whenever it (or the document) changes. Not
	// while blurred, which would steal focus back (e.g. from a dialog). Only
	// local moves scroll; an ingest's never do.
	$effect(() => {
		const selection = session.selection;
		void session.doc;
		const dom_driven = selection_source_is_dom;
		selection_source_is_dom = false;
		const ingest_driven =
			!local_move_pending &&
			ingested_selection_version !== null &&
			session.store.key_version('selection') === ingested_selection_version;
		ingested_selection_version = null;
		local_move_pending = false;
		if (!canvas_focused || focus_returned_by_pointer) return;
		const snapshot = JSON.stringify(selection);
		const moved = snapshot !== last_rendered_selection;
		untrack(() =>
			render_selection(
				session,
				canvas_el,
				dom_driven || (ingest_driven && !moved),
				!dom_driven && !ingest_driven && moved
			)
		);
		last_rendered_selection = snapshot;
	});
</script>

<!-- TODO: Global handlers can conflict with app-specific event handling -->
<svelte:document {onselectionchange} {oncut} {oncopy} {onpaste} />

<div class="svedit" class:editable>
	<!-- Overlays must be before canvas so they initialize first. -->
	{#if editable}<NodeSelectionMarkers />{/if}
	{#if Overlays}<Overlays />{/if}
	<!--
		inputmode follows the model selection: for custom property and node
		gap selections it is "none", so iOS does not open the virtual
		keyboard. With a text selection, or no selection yet, it is "text":
		iOS 27 Safari decides on the keyboard from the inputmode at the time
		the tap focuses the canvas, so a fresh document needs "text" for the
		first tap into text to open the keyboard.
	-->
	<!-- The pointer down marks where a focus return comes from and selects data-select="node" regions -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="svedit-canvas {css_class}"
		class:hide-selection={editable && session.selection?.type === 'node'}
		class:node-caret={session.selection?.type === 'node' &&
			session.selection.anchor_offset === session.selection.focus_offset}
		class:property-selection={session.selection?.type === 'property'}
		bind:this={canvas_el}
		{onbeforeinput}
		{oncompositionstart}
		{oncompositionend}
		onfocus={handle_canvas_focus}
		onblur={handle_canvas_blur}
		{onpointerdown}
		{onpointerup}
		{onpointercancel}
		{onmousedown}
		inputmode={session.selection && session.selection.type !== 'text' ? 'none' : 'text'}
		contenteditable={editable ? 'true' : 'false'}
		tabindex="-1"
		{autocapitalize}
		{spellcheck}
	>
		{#if RootComponent}
			<RootComponent path={root_path} />
		{/if}
	</div>
</div>

<style>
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
		&:focus {
			outline: none;
		}
	}

	/* Selection paint — wrapped in :where() so consumers can override with
	   a plain `::selection` rule. Svelte still adds the scope hash inside
	   the :where(), but the wrapper zeroes its specificity contribution.
	   Final specificity is just (0,0,1), trivially beatable. */
	:where(.svedit-canvas) :global(::selection) {
		background: var(--editing-muted);
	}

	/* The canvas's children take their caret color from --editing instead of
	   inheriting the canvas's, so the selection state classes below restyle
	   the canvas alone, not the whole document. The canvas's own caret color
	   still follows them, which is the one iOS Safari uses. Elsewhere, the
	   caret can only be in the selectables of node gaps and properties, or
	   in unfocused texts, in those states, which hide it on their own. */
	:where(.svedit-canvas) > :global(*) {
		caret-color: var(--editing);
	}
	:where(.svedit-canvas :global(.svedit-selectable:not(.text))) {
		caret-color: transparent;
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

	/* A node selection only spans the selected nodes and the gaps between
	   them, so hiding its native highlight there, rather than everywhere in
	   the canvas, keeps a selection change from restyling the document. */
	@media not (pointer: coarse) {
		@supports (anchor-name: --test) {
			.svedit-canvas :global([data-selected])::selection,
			.svedit-canvas :global([data-selected] ::selection),
			.svedit-canvas :global(.svedit-selectable:not(.text))::selection,
			.svedit-canvas :global(.svedit-selectable:not(.text) ::selection) {
				background: transparent;
			}
		}
	}
</style>
