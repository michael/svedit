/* eslint-disable react-hooks/refs, react-hooks/immutability --
 * Svedit keeps its imperative editor state (canvas element, composition and
 * focus flags, the latest props) in stable mutable objects held in refs, and
 * assigns session.selection, which is the Session API. Both are deliberate
 * (see CLAUDE.md, "Component authoring"). These two rules only matter for the
 * React Compiler, which is not used. */
import {
	useCallback,
	useContext,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState
} from 'react';
import { flushSync } from 'react-dom';
import {
	serialize_path,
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
	DomIndex,
	hold_dev_reloads,
	node_region_selection,
	arrays_under_press,
	gap_at_point
} from '@svedit/core';
import { useNodeVisibility } from './node_visibility.js';
import { KeyMapperContext, SveditContextObject } from './context.js';
import { Store, useVersion } from './reactive.js';
import { class_names } from './react_utils.js';
import DefaultNodeSelectionMarkers from './NodeSelectionMarkers.js';
import './styles/svedit-colors.css';
import './styles/svedit-animations.css';
import './styles/svedit-nesting.css';
import './Svedit.css';

import type {
	AnyComponent,
	DocumentPath,
	DocumentSchema,
	NodeSelection,
	TextSelection,
	SveditContext,
	SveditProps
} from './types.js';
import type { Keymap } from '@svedit/core';
import type { FocusEvent, MouseEvent, PointerEvent } from 'react';

type Locals = {
	before_composition_selection: TextSelection | null;
	// The keymap pushed on focus. Blur removes exactly this one: session.keymap
	// may be reassigned while focused, and other scopes (e.g. a modal's) may
	// have been pushed on top of it in the meantime.
	pushed_keymap: Keymap | null;
	// Selection restoration and selection revealing are separate concerns.
	// DOM changes (for example, toggling an annotation) can require rebuilding
	// the native selection even when the logical selection did not move. Keep
	// the last selection rendered while focused so those rebuilds do not also
	// move the viewport.
	last_rendered_selection_snapshot: string | null;
	// Set by onselectionchange before it commits a DOM-derived selection
	// to the model. The selection layout effect consumes-and-clears it to
	// skip rerender on DOM-driven changes (the DOM is already in place).
	selection_source_is_dom: boolean;
	// The selection's change stamp right after the latest ingest (see
	// session.ingest), until a local change. A selection that hasn't changed
	// since is the ingest's: it moved only to stay on its nodes, so rendering
	// it never scrolls and leaves a DOM selection alone that already matches.
	// The selection layout effect consumes-and-clears it.
	ingested_selection_version: number | null;
	// Set when the selection changes outside an ingest (a transaction, an
	// assignment, a host moving it), until the next render. A pending local
	// move scrolls even when an ingest moved the selection after it.
	local_move_pending: boolean;
	// Set by a pointer down inside the canvas, cleared when the canvas gains
	// or loses focus.
	pointer_down_inside: boolean;
	// Set by a press that landed in a hidden gap (see hidden_gap_selection),
	// consumed by the mousedown of that press.
	landed_in_hidden_gap: boolean;
	// The press of a finger or a pen that has not landed yet (see land_press)
	press: { pointer_id: number; lifted: boolean; mouse_down: boolean } | null;
	// Set when a click returns focus to the canvas from an element inside it
	// (an input, a <summary>). The browser places the clicked caret, so the
	// render on refocus must not put the old selection back over it. The
	// selection layout effect consumes-and-clears it.
	focus_returned_by_pointer: boolean;
};

type CanvasState = {
	editable: boolean;
	is_composing: boolean;
	canvas_focused: boolean;
	canvas_el: HTMLElement | undefined;
	detach_index?: () => void;
};

/**
 * The editor component: renders the document root inside a contenteditable
 * canvas, maps native DOM selections to the session's selection model (and
 * back), and handles input, composition and clipboard events.
 *
 * The React port of Svedit.svelte. Reactive state that descendants and
 * commands read (editable, canvas focus, composition) lives in a mutable
 * state object exposed through the stable context object; every write
 * notifies the context store so `useSvedit` subscribers re-render.
 */
export default function Svedit<S extends DocumentSchema>(props: SveditProps<S>) {
	const { session, path, className, autocapitalize = 'on', spellcheck = 'true', ref } = props;
	const [store] = useState(() => new Store());
	const [local_editable, set_local_editable] = useState(false);
	// `editable` is controlled when the prop is passed, otherwise the editor
	// keeps the flag itself (mirrors Svelte's bind:editable / Vue's v-model).
	const editable = props.editable !== undefined ? props.editable : local_editable;

	// Mutable state shared with the stable context object. `editable` is
	// synced during render so descendants rendering in the same pass see
	// the current prop; the layout effect below wakes bailed-out
	// subscribers afterwards.
	const state = useRef<CanvasState>({
		editable,
		is_composing: false,
		canvas_focused: false,
		canvas_el: undefined
	}).current;
	state.editable = editable;
	const latest = useRef(props);
	latest.current = props;
	const locals = useRef<Locals>({
		before_composition_selection: null,
		pushed_keymap: null,
		last_rendered_selection_snapshot: null,
		selection_source_is_dom: false,
		ingested_selection_version: null,
		local_move_pending: false,
		pointer_down_inside: false,
		landed_in_hidden_gap: false,
		press: null,
		focus_returned_by_pointer: false
	}).current;

	function set_is_composing(value: boolean) {
		if (state.is_composing === value) return;
		state.is_composing = value;
		store.notify();
	}

	function set_canvas_focused(value: boolean) {
		if (state.canvas_focused === value) return;
		state.canvas_focused = value;
		store.notify();
	}

	const context = useMemo<SveditContext<S>>(() => {
		// The lookups between the DOM and the document
		const dom_index = new DomIndex(() => latest.current.session);
		return {
			get session() {
				return latest.current.session;
			},
			get editable() {
				return state.editable;
			},
			set editable(value: boolean) {
				const current = latest.current;
				// Reflect the write at once, like Svelte's bindable: a command that
				// sets `editable` and reads it back in the same tick (or a second
				// command in the same keydown) must see the new value. The next
				// render re-syncs with the prop in controlled mode.
				if (state.editable !== value) {
					state.editable = value;
					store.notify();
				}
				if (current.editable === undefined) set_local_editable(value);
				current.on_editable_change?.(value);
			},
			get is_composing() {
				return state.is_composing;
			},
			get canvas_el() {
				return state.canvas_el;
			},
			get canvas_focused() {
				return state.canvas_focused;
			},
			focus_canvas() {
				set_canvas_focused(true);
				// The selection is rendered after the focus change. Until then the
				// browser would scroll to the canvas's start, so the render reveals
				// the caret instead.
				state.canvas_el?.focus({ preventScroll: true });
			},
			subscribe: store.subscribe,
			get version() {
				return store.version;
			},
			visibility_registry: undefined,
			dom_index,
			path_of: (element: Element | null | undefined) => dom_index.path_of(element),
			element_at: (element_path: DocumentPath) => dom_index.element_at(element_path)
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	const focus_canvas = context.focus_canvas;

	// Must run during render: descendants read the registry while rendering.
	const visibility_registry = useNodeVisibility(context, {
		doc: session.doc,
		selection: session.selection,
		editable
	});

	/** Expose function so parent can call it */
	useImperativeHandle(ref, () => ({ focus_canvas }), [focus_canvas]);

	// Re-render on every session and canvas-state change; descendants are
	// memoized and subscribe to what they need themselves.
	useVersion(session);
	useVersion(store);
	const selection = session.selection;
	const doc = session.doc;
	const canvas_focused = state.canvas_focused;

	const root_node = session.get(path);
	const Overlays: AnyComponent | undefined = session.config.system_components?.overlays;
	const NodeSelectionMarkers: AnyComponent =
		session.config.system_components?.node_selection_markers ?? DefaultNodeSelectionMarkers;
	const RootComponent: AnyComponent | undefined = session.config.node_components[root_node.type];
	const path_str = serialize_path(path);
	// The root element is memoized so an unchanged root bails out of
	// reconciliation; node components re-render through their own
	// subscriptions.
	const root_element = useMemo(
		() => (RootComponent ? <RootComponent path={path} /> : null),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[RootComponent, path_str]
	);
	const overlays_element = useMemo(() => (Overlays ? <Overlays /> : null), [Overlays]);

	// Get KeyMapper from context (may be undefined if not provided)
	const key_mapper = useContext(KeyMapperContext);

	function onbeforeinput(event: InputEvent) {
		// Read mode has no editing host of its own, and a form field edits itself
		if (!state.editable || is_form_field_event(event)) return;
		// Let the native undo through that oncompositionend triggers
		if (event.inputType === 'historyUndo' && state.is_composing) return;
		// While composing, only remember where the composition started;
		// oncompositionend makes the final replacement
		if (event.isComposing) {
			locals.before_composition_selection ??= read_target_selection(event);
			return;
		}
		apply_input(session, event, state.canvas_el);
	}

	/**
	 * Handles composition start events for input methods like dead keys
	 * This occurs when user starts typing a composed character (e.g., backtick for accents)
	 */
	function oncompositionstart(event: CompositionEvent) {
		if (!state.editable || is_form_field_event(event)) return;
		if (session.selection?.type !== 'text') {
			// Remove all ranges - completely clears the selection
			window.getSelection()?.removeAllRanges();

			// Restore
			setTimeout(() => {
				render_selection(session, state.canvas_el);
			}, 0);
			return;
		}

		// Disable keydown event handling during composition. This way, you can confirm
		// a diacritic (a->ä) with ENTER without causing a line break.
		if (key_mapper) key_mapper.skip_onkeydown = true;
		set_is_composing(true);
		return;
	}

	/**
	 * Handles composition end events for input methods like dead keys
	 * This occurs when composition is complete (e.g., after typing 'a' following backtick to get 'à')
	 */
	function oncompositionend(event: CompositionEvent) {
		if (is_form_field_event(event)) return;
		// Read mode never starts a composition and applies none, but one that
		// started while editing must still end, or keydowns stay skipped
		if (!state.editable) {
			if (state.is_composing) end_composition();
			locals.before_composition_selection = null;
			return;
		}
		if (!state.canvas_el?.contains(document.activeElement)) return;
		if (session.selection?.type === 'text') {
			apply_composition(session, state.canvas_el, locals.before_composition_selection, event.data);
			end_composition();
		}

		// Reset locals.before_composition_selection, so we are ready for capturing the starting selection
		// of the next composition.
		locals.before_composition_selection = null;
		return;
	}

	function end_composition() {
		// NOTE: We need a little timeout to nudge Safari into not handling the
		// ENTER press when confirming a diacritic
		setTimeout(() => {
			if (key_mapper) key_mapper.skip_onkeydown = false;
			set_is_composing(false);
		}, 100);
	}

	// Map DOM selection to internal model
	function onselectionchange() {
		if (!state.editable) return;
		if (!state.canvas_focused) return;
		if (state.is_composing) return;
		const dom_selection = window.getSelection();
		if (!dom_selection?.rangeCount) return;

		// Only handle selection changes if selection is within the canvas
		const range = dom_selection.getRangeAt(0);
		if (!state.canvas_el?.contains(range.commonAncestorContainer)) return;
		const selection = read_selection(session, state.canvas_el);
		// An unchanged selection is not reassigned, to avoid a needless rerender
		if (!selection || selections_equal(selection, session.selection)) return;
		locals.selection_source_is_dom = true;
		session.selection = selection;
	}

	/**
	 * @param event - The clipboard event
	 * @param delete_selection - used by oncut()
	 */
	function oncopy(event: ClipboardEvent, delete_selection = false) {
		// Only handle copy events if editable and focus is within the canvas
		if (!state.editable) return;
		if (!state.canvas_el?.contains(document.activeElement)) return;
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
		if (!state.editable) return;
		oncopy(event, true);
	}

	async function onpaste(event: ClipboardEvent) {
		// Only handle paste events if editable and focus is within the canvas
		if (!state.editable) return;
		if (!state.canvas_el?.contains(document.activeElement)) return;
		if (is_form_field_event(event)) return;
		event.preventDefault();
		await paste(session, event.clipboardData, path);
	}

	// Handle focus - push session's keymap onto stack.
	// The focused state flips synchronously; React flushes the DOM update (e.g.
	// removal of selection highlight spans) at the end of this discrete event,
	// before the browser processes the click's selection.
	function handle_canvas_focus(related_target: EventTarget | null) {
		// Only a click: focus that returns by keyboard or script gets the model selection
		locals.focus_returned_by_pointer =
			locals.pointer_down_inside &&
			!state.canvas_focused &&
			related_target instanceof Node &&
			!!state.canvas_el?.contains(related_target);
		locals.pointer_down_inside = false;
		set_canvas_focused(true);
		if (key_mapper && !locals.pushed_keymap) {
			locals.pushed_keymap = session.keymap;
			key_mapper.push_scope(locals.pushed_keymap);
		}
	}

	// Handle blur - remove the document's keymap from the stack.
	function handle_canvas_blur() {
		locals.pointer_down_inside = false;
		set_canvas_focused(false);
		if (key_mapper && locals.pushed_keymap) {
			key_mapper.remove_scope(locals.pushed_keymap);
			locals.pushed_keymap = null;
		}
	}

	// Whenever the model selection, the document (which may have rebuilt the
	// DOM under an unchanged selection, e.g. an annotation toggle) or the
	// canvas focus changes, render the selection. Runs after React committed
	// the DOM (layout effect).
	// Skip when canvas is not focused to avoid stealing focus back
	// (e.g., when a dialog is open and selection highlight fragments re-render).
	// Only local moves scroll; an ingest's never do.
	// Consume the dom-driven and ingest flags at the top so they never carry
	// stale state into the next change, even when we early-return.
	useLayoutEffect(() => {
		const dom_driven = locals.selection_source_is_dom;
		locals.selection_source_is_dom = false;
		const ingest_driven =
			!locals.local_move_pending &&
			locals.ingested_selection_version !== null &&
			session.store.key_version('selection') === locals.ingested_selection_version;
		locals.ingested_selection_version = null;
		locals.local_move_pending = false;
		const focus_returned_by_pointer = locals.focus_returned_by_pointer;
		locals.focus_returned_by_pointer = false;
		if (!canvas_focused || focus_returned_by_pointer) return;
		const selection_snapshot = JSON.stringify(session.selection);
		const moved = selection_snapshot !== locals.last_rendered_selection_snapshot;
		render_selection(
			session,
			state.canvas_el,
			dom_driven || (ingest_driven && !moved),
			!dom_driven && !ingest_driven && moved
		);
		locals.last_rendered_selection_snapshot = selection_snapshot;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [selection, doc, canvas_focused]);

	// Wake subscribers of the context store when the editable prop or the
	// session changes; descendants that rendered in the same pass already saw
	// the new value. A session swap must go through here: the memoized root
	// element bails the subtree out of reconciliation, and every `useSvedit`
	// subscribes to this store, so this notify is what makes descendants
	// re-read `context.session` and resubscribe to the new session.
	useLayoutEffect(() => {
		store.notify();
	}, [store, editable, session]);

	// Unmounting while focused (route change, remount with a new key) must not
	// leave the session keymap on the app's KeyMapper stack.
	useEffect(() => {
		return () => {
			if (key_mapper && locals.pushed_keymap) {
				key_mapper.remove_scope(locals.pushed_keymap);
				locals.pushed_keymap = null;
			}
		};
	}, [key_mapper, locals]);

	// Initialize commands and keymap on the session. Runs after mount and
	// re-runs when the session or its config changes.
	const config = session.config;
	useEffect(() => {
		session.initialize_commands(context);
	}, [session, config, context]);

	// In vite dev, hold code updates while this session has unsaved edits
	useEffect(() => hold_dev_reloads(session), [session]);

	// Notes the selection each ingest leaves, see ingested_selection_version,
	// and each selection change outside an ingest, see local_move_pending. An
	// ingest's change event comes before the store's other subscribers in its
	// flush, so the subscriber can tell the ingest's move from a local one.
	useEffect(() => {
		let seen_version = session.store.key_version('selection');
		const stop_changes = session.on_change(({ origin }) => {
			const local = origin === 'transaction' || origin === 'undo' || origin === 'redo';
			if (local) locals.ingested_selection_version = null;
			else locals.ingested_selection_version = session.store.key_version('selection');
		});
		const stop_flushes = session.store.subscribe(() => {
			const version = session.store.key_version('selection');
			if (version !== seen_version && version !== locals.ingested_selection_version)
				locals.local_move_pending = true;
			seen_version = version;
		});
		return () => {
			stop_changes();
			stop_flushes();
		};
	}, [session, locals]);

	// Native listeners delegate to the handlers of the latest render, so
	// they always see the current session and props.
	const handlers = useRef({
		onbeforeinput,
		oncompositionstart,
		oncompositionend,
		onselectionchange,
		oncut,
		oncopy,
		onpaste
	});
	handlers.current = {
		onbeforeinput,
		oncompositionstart,
		oncompositionend,
		onselectionchange,
		oncut,
		oncopy,
		onpaste
	};

	// TODO: We must get rid of the global handlers here, so Svedit doesn't conflict
	// with any app-specific event handling.
	useEffect(() => {
		const on_selectionchange = () => handlers.current.onselectionchange();
		const on_cut = (event: ClipboardEvent) => handlers.current.oncut(event);
		const on_copy = (event: ClipboardEvent) => handlers.current.oncopy(event);
		const on_paste = (event: ClipboardEvent) => handlers.current.onpaste(event);
		document.addEventListener('selectionchange', on_selectionchange);
		document.addEventListener('cut', on_cut);
		document.addEventListener('copy', on_copy);
		document.addEventListener('paste', on_paste);
		return () => {
			document.removeEventListener('selectionchange', on_selectionchange);
			document.removeEventListener('cut', on_cut);
			document.removeEventListener('copy', on_copy);
			document.removeEventListener('paste', on_paste);
		};
	}, []);

	// beforeinput and composition events are attached natively: React's
	// synthetic onBeforeInput is a polyfill that does not expose
	// inputType or getTargetRanges().
	useEffect(() => {
		const canvas = state.canvas_el;
		if (!canvas) return;
		const on_beforeinput = (event: Event) => handlers.current.onbeforeinput(event as InputEvent);
		const on_compositionstart = (event: Event) =>
			handlers.current.oncompositionstart(event as CompositionEvent);
		const on_compositionend = (event: Event) =>
			handlers.current.oncompositionend(event as CompositionEvent);
		canvas.addEventListener('beforeinput', on_beforeinput);
		canvas.addEventListener('compositionstart', on_compositionstart);
		canvas.addEventListener('compositionend', on_compositionend);
		return () => {
			canvas.removeEventListener('beforeinput', on_beforeinput);
			canvas.removeEventListener('compositionstart', on_compositionstart);
			canvas.removeEventListener('compositionend', on_compositionend);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const canvas_ref = useCallback(
		(el: HTMLDivElement | null) => {
			if (state.canvas_el === (el ?? undefined)) return;
			state.canvas_el = el ?? undefined;
			// Makes the index the one of this canvas, for the selection mapping
			state.detach_index?.();
			state.detach_index = el ? context.dom_index.attach(el) : undefined;
			// Descendants rendered before the ref attached; wake readers of
			// `context.canvas_el`.
			store.notify();
		},
		[state, store, context]
	);

	// React's onFocus/onBlur are focusin/focusout: they also fire for
	// descendants (an input inside a node component). Only the canvas itself
	// gaining or losing focus counts, like the native focus/blur listeners of
	// the Svelte and Vue editors.
	const on_focus = (event: FocusEvent<HTMLDivElement>) => {
		if (event.target !== event.currentTarget) return;
		handle_canvas_focus(event.relatedTarget);
	};
	const on_blur = (event: FocusEvent<HTMLDivElement>) => {
		if (event.target !== event.currentTarget) return;
		handle_canvas_blur();
	};

	// A press on a region marked data-select="node" selects its node, and a
	// press in empty space lands in the gap there (see hidden_gap_selection).
	// The selection is committed before the canvas takes focus, so the focus
	// already sees the node selection (inputmode "none": no virtual keyboard
	// on iOS).
	//
	// A mouse press lands on pointerdown. A finger or a pen that goes down may
	// be starting a scroll, so its press lands only as a tap: once the browser
	// has sent both the pointerup and the mousedown of the press. A scroll
	// cancels the first or never sends the second. The mousedown of a finger
	// follows its pointerup, that of a hovering pen its pointerdown.
	function land_press(event: MouseEvent<HTMLDivElement>) {
		const selection =
			node_region_selection(session, event.nativeEvent, state.canvas_el) ??
			hidden_gap_selection(event);
		if (!selection) return;
		flushSync(() => {
			session.selection = selection;
		});
		focus_canvas();
	}
	const on_pointer_down = (event: PointerEvent<HTMLDivElement>) => {
		locals.pointer_down_inside = true;
		locals.landed_in_hidden_gap = false;
		locals.press =
			event.pointerType === 'mouse'
				? null
				: { pointer_id: event.pointerId, lifted: false, mouse_down: false };
		if (state.editable && !locals.press) land_press(event);
	};
	const on_pointer_up = (event: PointerEvent<HTMLDivElement>) => {
		const press = locals.press;
		if (press?.pointer_id !== event.pointerId) return;
		press.lifted = true;
		if (!press.mouse_down) return;
		locals.press = null;
		if (state.editable) land_press(event);
	};
	const on_pointer_cancel = (event: PointerEvent<HTMLDivElement>) => {
		if (locals.press?.pointer_id === event.pointerId) locals.press = null;
	};
	// Cancels the native caret placement and focus change of that press
	const on_mouse_down = (event: MouseEvent<HTMLDivElement>) => {
		const tap = locals.press;
		if (tap?.lifted) locals.press = null;
		else if (tap) tap.mouse_down = true;
		if (!state.editable) return;
		if (tap?.lifted) land_press(event);
		if (
			locals.landed_in_hidden_gap ||
			node_region_selection(session, event.nativeEvent, state.canvas_el)
		) {
			event.preventDefault();
		}
		locals.landed_in_hidden_gap = false;
	};

	// A press in empty space lands in the gap there, even while it is hidden.
	// Where two gaps could share a line only the active array shows its own
	// (NodeGap, "Which gaps show"), so the space at the edge of another array
	// may hold nothing to press. A press on an array's own box, or on a
	// node's box around its arrays, makes those arrays active, renders them
	// and asks the browser what is under the pointer: the gaps' own CSS
	// decides, nothing is measured here. The arrays go back before anything
	// paints; a gap that was hit gets the node caret, which makes its array
	// active again.
	function hidden_gap_selection(event: MouseEvent<HTMLDivElement>): NodeSelection | null {
		const arrays = arrays_under_press(event.nativeEvent, state.canvas_el);
		const forced: { restore: (() => void) | null } = { restore: null };
		let gap;
		try {
			// Rendered at once, so the hit test below meets the gaps of the forced arrays
			flushSync(() => {
				forced.restore = visibility_registry.force_active(
					arrays.map((el) => el.dataset.arrayId ?? '')
				);
			});
			if (!forced.restore) return null;
			gap = gap_at_point(arrays, event.clientX, event.clientY);
		} finally {
			forced.restore?.();
		}
		if (!gap) return null;
		event.preventDefault();
		locals.landed_in_hidden_gap = true;
		return { type: 'node', path: gap.path, anchor_offset: gap.offset, focus_offset: gap.offset };
	}

	return (
		<SveditContextObject.Provider value={context}>
			<div className={class_names('svedit', editable && 'editable')}>
				{/* Overlays must be before canvas so they initialize first. */}
				{editable && <NodeSelectionMarkers />}
				{overlays_element}
				{/*
					inputmode follows the model selection: for custom property and node
					gap selections it is "none", so iOS does not open the virtual
					keyboard. With a text selection, or no selection yet, it is "text":
					iOS 27 Safari decides on the keyboard from the inputmode at the time
					the tap focuses the canvas, so a fresh document needs "text" for the
					first tap into text to open the keyboard.
				*/}
				<div
					ref={canvas_ref}
					className={class_names(
						'svedit-canvas',
						className,
						editable && selection?.type === 'node' && 'hide-selection',
						selection?.type === 'node' &&
							selection.anchor_offset === selection.focus_offset &&
							'node-caret',
						selection?.type === 'property' && 'property-selection'
					)}
					inputMode={selection && selection.type !== 'text' ? 'none' : 'text'}
					contentEditable={editable ? 'true' : 'false'}
					suppressContentEditableWarning
					tabIndex={-1}
					autoCapitalize={autocapitalize}
					spellCheck={spellcheck}
					onFocus={on_focus}
					onBlur={on_blur}
					onPointerDown={on_pointer_down}
					onPointerUp={on_pointer_up}
					onPointerCancel={on_pointer_cancel}
					onMouseDown={on_mouse_down}
				>
					{root_element}
				</div>
			</div>
		</SveditContextObject.Provider>
	);
}
