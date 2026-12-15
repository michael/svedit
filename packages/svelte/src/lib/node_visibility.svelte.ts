/**
 * Viewport visibility tracking for node arrays.
 *
 * CSS anchor positioning is O(N): the browser resolves every anchor() of
 * every positioned element on every layout pass. Node gaps therefore only
 * get their `.positioned` class (which activates anchor positioning) and
 * gap markers only render while their nodes are near the viewport. The DOM
 * structure stays stable either way.
 *
 * Node elements register with `{@attach registry.track_node(array, key, pin)}`,
 * node array containers with `{@attach registry.track_array(array)}`, so
 * observation follows the actual DOM lifecycle, including DOM recreation
 * without a document change (e.g. dev-mode HMR). Registrations are keyed by
 * the rendered node array (a NodeArrayState) and the item key (the node's
 * name, see `node_key_of`), never by index: inserting or deleting a node
 * leaves the registrations and flags of the nodes after it untouched.
 *
 * Sources of truth:
 * - An overscan IntersectionObserver (500px margin) sets the near flags of
 *   items. New nodes are measured right after the update that rendered
 *   them, all in one pass, so they share one layout and there's no flash.
 * - An optional viewport IntersectionObserver toggles view classes
 *   (`.in-view`, `.seen`, `.fully-in-view`, `.visible-top`,
 *   `.visible-bottom`) of near nodes. Opt out with
 *   `session.config.view_classes = false`.
 * - `NodeArrayState.edge` holds whether an array's first and last nodes
 *   reached the container edges. It is recomputed on scroll inside the
 *   array (the IO does not fire there), on array resize, and after document
 *   changes.
 *
 * Anchor names cost every layout pass O(N) too, so nodes and their
 * properties only carry their `anchor-name` while near the viewport, while
 * they hold or contain the selection (overlays anchor to it), or as one of
 * the first two nodes of their array (gap markers measure row gaps with
 * them). See Node.svelte.
 *
 * State lives in KeyedState stores, which track reads per key, so only
 * components whose own entries changed re-evaluate.
 *
 * @module
 */

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import {
	active_arrays,
	array_id_of,
	flow_axis_of,
	get_anchor_pins,
	selected_keys,
	selection_array_paths,
	selection_endpoint_keys
} from '@svedit/core';
import type { DocumentPath, FlowAxis, NameSource, Selection, SelectionPin } from './types.js';

/** Nodes within this distance (px) of the viewport count as near. */
const OVERSCAN_PX = 500;

/**
 * How far (px) an edge node may overshoot its container edge while still
 * counting as "at the edge". Absorbs sub-pixel layout and scroll jitter.
 */
const EDGE_TOLERANCE_PX = 10;

/** Item key of the placeholder of an empty node array. */
export const EMPTY_KEY = '';

/** End flags of an item, see NodeArrayState.ends. */
export const FIRST = 1;
export const SECOND = 2;
export const LAST = 4;
/** Flag of an item whose gap (the one before it) holds an endpoint of a node selection. */
export const ENDPOINT = 8;

type EdgeState = { first: boolean; last: boolean };

function intersects_viewport(rect: DOMRectReadOnly, margin: number): boolean {
	return (
		rect.bottom > -margin &&
		rect.top < window.innerHeight + margin &&
		rect.right > -margin &&
		rect.left < window.innerWidth + margin
	);
}

function apply_view_classes(el: HTMLElement, in_viewport: boolean, rect: DOMRectReadOnly): void {
	const classes = el.classList;
	classes.toggle('in-view', in_viewport);
	if (!in_viewport) {
		classes.remove('fully-in-view', 'visible-top', 'visible-bottom');
		return;
	}
	const top_clipped = rect.top < -0.5;
	const bottom_clipped = rect.bottom > window.innerHeight + 0.5;
	classes.add('seen');
	classes.toggle('fully-in-view', !top_clipped && !bottom_clipped);
	classes.toggle('visible-top', !top_clipped && bottom_clipped);
	classes.toggle('visible-bottom', top_clipped && !bottom_clipped);
}

class Cell<V> {
	value: V | undefined = $state.raw();
}

/**
 * Reactive values, read per key: only readers of a changed key re-run (a
 * SvelteMap or SvelteSet makes every miss depend on every change). Cells
 * are created by writers, since Svelte doesn't track state created inside
 * the reaction that reads it. A reader of a key without a cell yet re-checks
 * once new cells were added, notified once per microtask: during a mount,
 * every reader misses and is notified only once.
 */
export class KeyedState<K, V> {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Reactivity lives in the cells.
	#cells = new Map<K, Cell<V>>();
	// Keys holding a value other than undefined or false
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Reactivity lives in #changed.
	#keys = new Set<K>();
	#added = $state.raw(0);
	#added_pending = false;
	#changed = $state.raw(0);

	get(key: K): V | undefined {
		const cell = this.#cells.get(key);
		if (cell) return cell.value;
		void this.#added;
		return undefined;
	}

	has(key: K): boolean {
		const value = this.get(key);
		return value !== undefined && value !== false;
	}

	set(key: K, value: V | undefined): void {
		untrack(() => {
			let cell = this.#cells.get(key);
			if (!cell) {
				this.#cells.set(key, (cell = new Cell()));
				if (!this.#added_pending) {
					this.#added_pending = true;
					queueMicrotask(() => {
						this.#added_pending = false;
						this.#added += 1;
					});
				}
			}
			if (cell.value === value) return;
			cell.value = value;
			// Only a key entering or leaving the set notifies its iterators. Each node
			// sets its new cell to false while it mounts, and writing #changed for that
			// would re-run every iterating block once per node.
			const held = value !== undefined && value !== false;
			if (held === this.#keys.has(key)) return;
			if (held) this.#keys.add(key);
			else this.#keys.delete(key);
			this.#changed += 1;
		});
	}

	/** Clears the value of a key, without creating its cell. */
	delete(key: K): void {
		if (this.#cells.has(key)) this.set(key, undefined);
	}

	/** Drops the cell of a key. Only for a key nothing reads anymore. */
	drop(key: K): void {
		untrack(() => {
			if (!this.#cells.delete(key)) return;
			if (this.#keys.delete(key)) this.#changed += 1;
		});
	}

	/** Creates the cell of a key, so its readers depend on it alone. */
	ensure(key: K, value: V): void {
		if (!this.#cells.has(key)) this.set(key, value);
	}

	/** Drops the cells of all other keys. Only for keys nothing reads anymore. */
	retain(keys: Set<K>): void {
		untrack(() => {
			for (const key of this.#cells.keys()) {
				if (keys.has(key)) continue;
				this.#cells.delete(key);
				if (this.#keys.delete(key)) this.#changed += 1;
			}
		});
	}

	clear(): void {
		for (const key of [...this.#keys]) this.set(key, undefined);
	}

	/** Whether any key holds a value. Not tracked. */
	any(): boolean {
		return this.#keys.size > 0;
	}

	/** The keys holding a value. Depends on every change. */
	[Symbol.iterator](): IterableIterator<K> {
		void this.#changed;
		return this.#keys.values();
	}
}

/**
 * The items of a rendered node array, by item key (the node's name): their
 * neighbors, ends and visibility. Updating the keys only
 * notifies the items next to a change, so the nodes after an inserted or
 * deleted node don't re-evaluate.
 */
export class NodeArrayState {
	/** Item keys of the nodes near the viewport */
	near = new KeyedState<string, boolean>();
	/** The key of the item before each item, null for the first */
	prev = new KeyedState<string, string | null>();
	/** FIRST, SECOND and LAST flags of the items at the array's ends */
	ends = new KeyedState<string, number>();
	keys: readonly string[] = $state.raw([]);
	/** Whether the first/last node reached the container edges */
	edge: EdgeState | undefined = $state.raw();
	// The keys flagged ENDPOINT, see set_selection
	#endpoint_keys: string[] = [];
	// Called when a key was given a near flag before its element rendered
	on_seed: (() => void) | null = null;
	/**
	 * The items inside a node selection. Cells of their own, as the flags of
	 * `ends` are read by every gap: a node selection over the whole array
	 * would re-evaluate each of them.
	 */
	selected = new KeyedState<string, boolean>();
	// The keys held by `selected`, see set_selection
	#selected_keys: readonly string[] = [];
	// Whether every key has its cell in `selected`. They are made with the
	// first node selection in the array, not while it mounts: a cell per node
	// is paid for by every document, a node selection in most arrays never comes.
	#selects = false;
	/** The element owning each item key (see track_node) */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive registry map.
	owners = new Map<string, HTMLElement>();
	// Keys given a near flag before their element rendered, see set_keys
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive registry set.
	#seeded = new Set<string>();
	el: Element | null = null;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Rebuilt with the keys.
	#index_of = $derived(new Map(this.keys.map((key, index) => [key, index])));

	set_keys(keys: readonly string[]): void {
		const previous = this.keys;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local set.
		const present = new Set(keys).add(EMPTY_KEY);
		for (const state of [this.near, this.prev, this.ends, this.selected]) state.retain(present);
		this.ends.ensure(EMPTY_KEY, 0);
		keys.forEach((key, index) => {
			this.prev.set(key, index ? keys[index - 1] : null);
			// Readers of keys without a cell would re-check on every new cell
			this.ends.ensure(key, 0);
			if (this.#selects) this.selected.ensure(key, false);
		});
		// A key new to the array starts near beside a near item, before its node
		// first renders (a split text, a pasted node), so the gaps around it are
		// positioned by the render that mounts it. A flag set once the element
		// is there would position them in a second render, after the selection
		// was written: a second layout of the page for one insert. Of a run of
		// new keys only the two at its ends are beside a known item: the rest
		// is flagged by the measurement that follows the update, as a long run
		// started near would name every node of it, far ones included.
		if (previous.length > 0) {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local set.
			const known = new Set(previous);
			keys.forEach((key, index) => {
				if (known.has(key)) return;
				const before = index ? keys[index - 1] : undefined;
				const after = keys[index + 1];
				const is_near = (neighbor: string | undefined) =>
					neighbor !== undefined &&
					known.has(neighbor) &&
					untrack(() => this.near.get(neighbor)) === true;
				if (!is_near(before) && !is_near(after)) return;
				this.near.set(key, true);
				if (this.#seeded.size === 0) this.on_seed?.();
				this.#seeded.add(key);
			});
		}
		// Only the items at the ends, before or after the change, have flags
		for (const key of [previous[0], previous[1], previous.at(-1), keys[0], keys[1], keys.at(-1)]) {
			if (key === undefined || !present.has(key)) continue;
			const flags =
				(keys[0] === key ? FIRST : 0) |
				(keys[1] === key ? SECOND : 0) |
				(keys.at(-1) === key ? LAST : 0);
			this.ends.set(key, flags | ((untrack(() => this.ends.get(key)) ?? 0) & ENDPOINT));
		}
		this.keys = keys;
	}

	/**
	 * Takes back the near flags given to keys whose node rendered no element
	 * of its own (see set_keys). Called once the update that set them is done.
	 */
	settle_seeds(): void {
		if (this.#seeded.size === 0) return;
		for (const key of this.#seeded) if (!this.owners.has(key)) this.near.delete(key);
		this.#seeded.clear();
	}

	/**
	 * Takes the node selection in this array (null when there is none): flags
	 * the items whose gap holds one of its endpoints (ENDPOINT, on EMPTY_KEY
	 * for the gap after the last item) and the items inside it (`selected`).
	 * Both are read per key, so a selection that moves re-evaluates the gaps
	 * and nodes it leaves and enters, not every item of the array.
	 */
	set_selection(
		selection: { anchor_offset: number; focus_offset: number } | null,
		keys: readonly string[]
	): void {
		const flag = (key: string, on: boolean) => {
			const flags = untrack(() => this.ends.get(key));
			// A key that left the array has no cell to clear
			if (flags === undefined) return;
			this.ends.set(key, on ? flags | ENDPOINT : flags & ~ENDPOINT);
		};
		const next = selection_endpoint_keys(selection, keys, EMPTY_KEY);
		for (const key of this.#endpoint_keys) if (!next.includes(key)) flag(key, false);
		for (const key of next) flag(key, true);
		this.#endpoint_keys = next;
		const selected = selected_keys(selection, keys);
		if (selected.length && !this.#selects) {
			this.#selects = true;
			// Readers of keys without a cell would re-check on every new cell
			for (const key of keys) this.selected.ensure(key, false);
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local set.
		const still = new Set(selected);
		for (const key of this.#selected_keys) if (!still.has(key)) this.selected.delete(key);
		for (const key of selected) this.selected.set(key, true);
		this.#selected_keys = selected;
	}

	/** Whether the item lies inside the node selection of this array. Read per key. */
	is_selected(key: string): boolean {
		return this.selected.get(key) === true;
	}

	/** The index of an item, -1 if absent. Depends on every change. */
	index_of(key: string): number {
		return this.#index_of.get(key) ?? -1;
	}

	/** The indexes of the near items, ascending. Depends on every change. */
	near_indices(): number[] {
		const indices: number[] = [];
		for (const key of this.near) {
			const index =
				key === EMPTY_KEY ? (this.keys.length ? undefined : 0) : this.#index_of.get(key);
			if (index !== undefined) indices.push(index);
		}
		return indices.sort((a, b) => a - b);
	}
}

type NodeRegistration = { array: NodeArrayState | null; key: string; near: boolean };

class VisibilityRegistry {
	/** Toggle view classes on nodes (opt out via config.view_classes = false). */
	view_classes = true;
	/**
	 * Gate gaps and markers by viewport proximity. Disabling it (via
	 * config.visibility_culling = false) positions every gap, which makes
	 * large documents slow; intended for debugging only.
	 */
	visibility_culling = true;

	#pins = new KeyedState<string, SelectionPin | false>();
	#pinned = new Map<string, SelectionPin>();
	// The number of registered nodes per pin key, whose cells are kept
	#pin_users = new Map<string, number>();
	#nodes = new Map<HTMLElement, NodeRegistration>();
	#arrays = new Map<Element, NodeArrayState>();
	// The array holding the node selection, see set_array_selection
	#selecting = $state.raw<NodeArrayState | null>(null);
	// The active arrays, by array id (see activate_selection)
	#active = new KeyedState<string, boolean>();
	#active_ids: string[] = [];
	#has_active = $state.raw(false);
	// Arrays held active for a hit test. Kept apart from #active, whose new
	// cells reach their readers a microtask late, and the hit test renders
	// at once.
	#forced = $state.raw<readonly string[]>([]);
	// Each array element's flow axis, read on first use and again with its edge state
	#axes = new WeakMap<Element, FlowAxis>();
	#reactivate: (() => void) | null = null;
	// The ids of the arrays the selection is in, outermost first
	#selection_arrays: string[] = [];
	// A breakpoint can turn an array without resizing it, so the axes of the
	// selection's arrays are read again whenever the window resizes
	#on_window_resize = () => this.#reactivate?.();
	#io: IntersectionObserver | null = null;
	#view_io: IntersectionObserver | null = null;
	#resize_observer: ResizeObserver | null = null;
	// Node and array elements to measure after the current update, see #measure
	#unmeasured = new Set<HTMLElement>();
	#unsynced = new Set<Element>();
	#measure_pending = false;
	// Arrays resized since the last frame, synced together in the next one
	#resized_arrays = new Set<Element>();
	#resize_frame = 0;

	/** Called by the editor when it mounts; `stop` when it unmounts. */
	start() {
		if (typeof window === 'undefined') return;
		window.addEventListener('resize', this.#on_window_resize);
		this.#observe();
	}

	/**
	 * Creates the observers. Elements attach before the editor's `start`,
	 * so each attachment asks for them. Nothing here outlives the elements
	 * it observes: what does (the window listener) is the editor's.
	 */
	#observe() {
		if (typeof window === 'undefined') return;
		this.#io ??= this.visibility_culling
			? new IntersectionObserver((entries) => this.#process_near(entries), {
					rootMargin: `${OVERSCAN_PX}px`,
					threshold: [0]
				})
			: null;
		// Threshold 1 is needed for .fully-in-view
		this.#view_io ??= this.view_classes
			? new IntersectionObserver((entries) => this.#process_view(entries), { threshold: [0, 1] })
			: null;
		// Edge state changes which gaps are shown, which can resize the arrays again. Syncing in
		// the next frame keeps that out of the observer's own pass, where the browser reports it
		// as a ResizeObserver loop.
		this.#resize_observer ??= new ResizeObserver((entries) => {
			for (const entry of entries) this.#resized_arrays.add(entry.target);
			this.#resize_frame ||= requestAnimationFrame(() => {
				this.#resize_frame = 0;
				for (const el of this.#resized_arrays) if (el.isConnected) this.sync_edge_state(el);
				this.#resized_arrays.clear();
			});
		});
	}

	stop() {
		this.#io?.disconnect();
		this.#view_io?.disconnect();
		this.#resize_observer?.disconnect();
		window.removeEventListener('resize', this.#on_window_resize);
		this.#reactivate = null;
		this.#io = this.#view_io = this.#resize_observer = null;
		cancelAnimationFrame(this.#resize_frame);
		this.#resize_frame = 0;
		this.#resized_arrays.clear();
		for (const array of this.#arrays.values()) {
			array.near.clear();
			array.owners.clear();
			array.edge = undefined;
		}
		this.#nodes.clear();
		this.#arrays.clear();
		this.#unmeasured.clear();
		this.#unsynced.clear();
	}

	/** The state of a registered node array element. */
	array_state(el: Element): NodeArrayState | undefined {
		return this.#arrays.get(el);
	}

	/**
	 * Whether the item (by its key) keeps its anchor name wherever it is:
	 * it holds or borders the selection, or ends a node selection (see SelectionPin).
	 */
	is_pinned(key: string): boolean {
		return !!this.#pins.get(key);
	}

	/** Whether the item (by its key) is inside a node selection. */
	is_selected(key: string): boolean {
		return this.#selecting?.is_selected(key) ?? false;
	}

	/**
	 * Takes the node selection in an array (null when there is none). The
	 * array hands it over itself, so an array that mounts, or renders on the
	 * server, has its selected nodes and endpoint gaps marked. Only the two
	 * ends of a node selection are pinned (see SelectionPin); the nodes
	 * between them are known to their array, which is kept here to ask.
	 */
	set_array_selection(
		array: NodeArrayState,
		selection: { anchor_offset: number; focus_offset: number } | null,
		keys: readonly string[]
	): void {
		if (selection && untrack(() => this.#selecting) !== array) this.#selecting = array;
		array.set_selection(selection, keys);
	}

	/**
	 * The names of the selected nodes that carry their anchor name, which get a
	 * selection frame (see NodeSelectionMarkers): selected nodes far from the
	 * viewport have no anchor name and need no frame.
	 */
	readonly selection_frames = new SvelteSet<string>();

	/**
	 * Whether the item (by its key) holds the selection at any depth, see
	 * selection_holds.
	 */
	holds_selection(key: string): boolean {
		return this.#pins.get(key) === 'holds';
	}

	/** The side of a node caret the item (by its key) lies on, see caret_side. */
	caret_side(key: string): 'before' | 'after' | null {
		const pin = this.#pins.get(key);
		return pin === 'caret_before' ? 'before' : pin === 'caret_after' ? 'after' : null;
	}

	/**
	 * Whether the node before a gap is lifted over the node after it, so the
	 * seam between two overlapping nodes is the trailing edge of the first.
	 * A consumer lifts the node that holds the selection and selected
	 * nodes. Selected nodes share one lift, so of two selected neighbours
	 * the later one is on top: only the last node of a selected range moves
	 * the seam after it. A gap and its marker both ask here, so they stand
	 * on the same seam.
	 */
	lifts_previous(previous: string, next: string): boolean {
		return (
			(this.holds_selection(previous) || this.is_selected(previous)) && !this.is_selected(next)
		);
	}

	/** Pins the items holding or containing the selection, see is_pinned. */
	pin_selection(selection: Selection | null, source: NameSource): void {
		const pins = get_anchor_pins(selection, source);
		for (const key of this.#pinned.keys()) {
			if (pins.has(key)) continue;
			if (this.#pin_users.has(key)) this.#pins.set(key, false);
			else this.#pins.drop(key);
		}
		for (const [key, pin] of pins) this.#pins.set(key, pin);
		this.#pinned = pins;
	}

	/**
	 * Whether the array (by its id) is active: the innermost array the
	 * selection is in, or the nearest enclosing one across its axis (see
	 * core's nesting.ts). Where a gap could share its line with another
	 * array's, only an active array shows it.
	 */
	is_active(array_id: string): boolean {
		return this.#active.get(array_id) === true || this.#forced.includes(array_id);
	}

	/** Whether any array is active. While none is, the top-level arrays are. */
	get has_active_array(): boolean {
		return this.#has_active;
	}

	/**
	 * Makes the arrays of the selection active. `array_el_at` finds a rendered
	 * array by its path; an array not rendered yet has no known axis, and the
	 * arrays are chosen again once it is first read (#read_edge). `fresh`
	 * reads the axes again instead of taking them from the cache.
	 */
	activate_selection(
		selection: Selection | null,
		source: NameSource,
		array_el_at: (path: DocumentPath) => Element | null,
		fresh = false
	): void {
		this.#reactivate = () => this.activate_selection(selection, source, array_el_at, true);
		let next: string[] = [];
		this.#selection_arrays = [];
		try {
			const arrays = selection_array_paths(selection);
			this.#selection_arrays = arrays.map((path) => array_id_of(source, path));
			const paths = active_arrays(arrays, (path) => {
				const el = array_el_at(path);
				if (el && fresh) this.#axes.delete(el);
				return el ? this.#axis_of(el) : undefined;
			});
			next = paths.map((path) => array_id_of(source, path));
		} catch {
			// A selection that no longer resolves activates nothing
		}
		for (const id of this.#active_ids) if (!next.includes(id)) this.#active.set(id, false);
		for (const id of next) this.#active.set(id, true);
		this.#active_ids = next;
		this.#has_active = next.length > 0;
	}

	/**
	 * Makes arrays active for the length of a hit test (see
	 * hidden_gap_selection in Svedit.svelte). Returns a function that puts
	 * them back, or null when all of them are active already.
	 */
	force_active(array_ids: string[]): (() => void) | null {
		const forced = array_ids.filter((id) => !untrack(() => this.is_active(id)));
		if (forced.length === 0) return null;
		this.#forced = forced;
		return () => {
			this.#forced = [];
		};
	}

	#axis_of(el: Element): FlowAxis {
		let axis = this.#axes.get(el);
		if (!axis) this.#axes.set(el, (axis = flow_axis_of(getComputedStyle(el))));
		return axis;
	}

	/** Drops the cell of a pin key once no node renders it and it's unpinned. */
	#release_pin(pin: string): void {
		const users = (this.#pin_users.get(pin) ?? 1) - 1;
		if (users > 0) return void this.#pin_users.set(pin, users);
		this.#pin_users.delete(pin);
		if (!this.#pinned.has(pin)) this.#pins.drop(pin);
	}

	/**
	 * Attachment for node elements (Node.svelte and the empty-array
	 * placeholder). Nodes outside node arrays (no `array`) only get view
	 * classes.
	 */
	track_node(array: NodeArrayState | null, key: string, pin?: string) {
		return (el: HTMLElement) => {
			this.#observe();
			untrack(() => {
				// The flag its key has: that of the element it replaces, or the one
				// a new key was given beside a near item (NodeArrayState.set_keys)
				const near = !this.#io || array?.near.get(key) === true;
				this.#nodes.set(el, { array, key, near });
				this.#io?.observe(el);
				if (pin) {
					this.#pin_users.set(pin, (this.#pin_users.get(pin) ?? 0) + 1);
					this.#pins.ensure(pin, false);
				}
				if (array) {
					array.owners.set(key, el);
					array.near.set(key, near);
				}
				if (this.#io || this.#view_io) this.#schedule_measure(el);
			});
			return () => {
				this.#nodes.delete(el);
				this.#unmeasured.delete(el);
				if (pin) this.#release_pin(pin);
				this.#io?.unobserve(el);
				this.#view_io?.unobserve(el);
				if (array?.owners.get(key) !== el) return;
				array.owners.delete(key);
				array.near.delete(key);
			};
		};
	}

	/** Attachment for node array containers. */
	track_array(array: NodeArrayState) {
		return (el: Element) => {
			this.#observe();
			array.el = el;
			this.#arrays.set(el, array);
			this.#resize_observer?.observe(el);
			array.on_seed = () => this.#schedule_measure(null, el);
			// Right after the update, as the ResizeObserver's first callback comes a frame later
			this.#schedule_measure(null, el);
			return () => {
				array.on_seed = null;
				if (untrack(() => this.#selecting) === array) this.#selecting = null;
				this.#arrays.delete(el);
				this.#resize_observer?.unobserve(el);
				if (array.el === el) array.el = null;
			};
		};
	}

	/**
	 * Re-sync the edge state of arrays after the current update (content
	 * changes alter scroll extents). Only arrays with near nodes matter; the
	 * others sync once one of their nodes comes near.
	 */
	sync_all_edge_states() {
		for (const [el, array] of this.#arrays) if (array.near.any()) this.#schedule_measure(null, el);
	}

	/**
	 * Measures the new nodes and the arrays to sync once the current update
	 * is done, together, so they share one layout instead of each forcing
	 * one between the update's DOM writes. Runs before the next paint.
	 */
	#schedule_measure(el: HTMLElement | null, array_el?: Element): void {
		if (el) this.#unmeasured.add(el);
		if (array_el) this.#unsynced.add(array_el);
		if (this.#measure_pending) return;
		this.#measure_pending = true;
		queueMicrotask(() => this.#measure());
	}

	#measure(): void {
		this.#measure_pending = false;
		// All reads come before the first write
		const measured: [HTMLElement, boolean, DOMRectReadOnly][] = [];
		for (const el of this.#unmeasured) {
			const registration = this.#nodes.get(el);
			if (!registration || !el.isConnected) continue;
			const rect = el.getBoundingClientRect();
			const near = !this.#io || intersects_viewport(rect, OVERSCAN_PX);
			measured.push([el, near, rect]);
			// The edge state of an array without near nodes may be outdated
			if (near && registration.array?.el) this.#unsynced.add(registration.array.el);
		}
		const edges = [...this.#unsynced].map(
			(array_el) => [array_el, this.#read_edge(array_el)] as const
		);
		this.#unmeasured.clear();
		this.#unsynced.clear();
		for (const [array_el, edge] of edges) {
			this.#set_edge(array_el, edge);
			this.#arrays.get(array_el)?.settle_seeds();
		}
		for (const [el, near, rect] of measured) this.#set_near(el, near, rect);
	}

	/** Update an array's edge state, see #read_edge. */
	sync_edge_state(array_el: Element): void {
		this.#set_edge(array_el, this.#read_edge(array_el));
	}

	/**
	 * An array's edge state from its own scroll metrics. Arrays that don't
	 * clip their overflow are always at both edges, which is resolved from
	 * computed style alone (no forced layout).
	 */
	#read_edge(array_el: Element): EdgeState | null {
		if (!array_el.isConnected || !this.#arrays.has(array_el)) return null;
		const style = getComputedStyle(array_el);
		const axis = flow_axis_of(style);
		const known = this.#axes.get(array_el);
		this.#axes.set(array_el, axis);
		// An array that turned at a breakpoint changes which arrays are active.
		// So does the first reading of an array the selection is in: a
		// transaction can create an array and place the selection in it, and
		// the arrays were chosen before that array had an element to read.
		const array_id = array_el.getAttribute('data-array-id');
		const awaited = !known && array_id !== null && this.#selection_arrays.includes(array_id);
		if (awaited || (known && known !== axis)) this.#reactivate?.();
		let first = true;
		let last = true;
		if (style.overflowX !== 'visible') {
			const { scrollLeft, clientWidth, scrollWidth } = array_el;
			first = scrollLeft <= EDGE_TOLERANCE_PX;
			last = scrollLeft + clientWidth >= scrollWidth - EDGE_TOLERANCE_PX;
		}
		if (style.overflowY !== 'visible') {
			const { scrollTop, clientHeight, scrollHeight } = array_el;
			first &&= scrollTop <= EDGE_TOLERANCE_PX;
			last &&= scrollTop + clientHeight >= scrollHeight - EDGE_TOLERANCE_PX;
		}
		return { first, last };
	}

	#set_edge(array_el: Element, edge: EdgeState | null): void {
		const array = this.#arrays.get(array_el);
		if (!array || !edge) return;
		const previous = untrack(() => array.edge);
		if (previous?.first === edge.first && previous?.last === edge.last) return;
		array.edge = edge;
	}

	#set_near(el: HTMLElement, near: boolean, rect: DOMRectReadOnly): void {
		const registration = this.#nodes.get(el)!;
		const { array, key } = registration;
		registration.near = near;
		if (array?.owners.get(key) === el) array.near.set(key, near);
		this.#watch_view(el, near, rect);
	}

	#process_near(entries: IntersectionObserverEntry[]): void {
		// A callback can hold several entries of a target, of which the last counts
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local map.
		const latest = new Map<HTMLElement, IntersectionObserverEntry>();
		for (const entry of entries) latest.set(entry.target as HTMLElement, entry);
		const changed: [HTMLElement, boolean, DOMRectReadOnly][] = [];
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local set.
		const arrays = new Set<Element>();
		for (const [el, { isIntersecting, boundingClientRect }] of latest) {
			const registration = this.#nodes.get(el);
			if (!registration || !el.isConnected || isIntersecting === registration.near) continue;
			changed.push([el, isIntersecting, boundingClientRect]);
			// The edge state of an array without near nodes may be outdated
			if (isIntersecting && registration.array?.el) arrays.add(registration.array.el);
		}
		// Edge reads before the view class writes, so they don't force a layout
		for (const array_el of arrays) this.sync_edge_state(array_el);
		for (const [el, near, rect] of changed) this.#set_near(el, near, rect);
	}

	/**
	 * The viewport observer only watches near nodes, since nodes in view are
	 * near, which spares it most targets on every frame. View classes are
	 * applied right away, as its first callback comes a frame later.
	 */
	#watch_view(el: HTMLElement, near: boolean, rect: DOMRectReadOnly): void {
		if (!this.#view_io) return;
		if (near) this.#view_io.observe(el);
		else this.#view_io.unobserve(el);
		if (near || el.classList.contains('in-view'))
			apply_view_classes(el, near && intersects_viewport(rect, 0), rect);
	}

	#process_view(entries: IntersectionObserverEntry[]): void {
		for (const { target, isIntersecting, boundingClientRect } of entries) {
			const el = target as HTMLElement;
			if (this.#nodes.has(el) && el.isConnected)
				apply_view_classes(el, isIntersecting, boundingClientRect);
		}
	}
}

/**
 * Install the visibility registry on the svedit context.
 *
 * @param svedit - Svedit context (session, editable)
 */
export function create_node_visibility(svedit: {
	session: NameSource & {
		config?: { view_classes?: boolean; visibility_culling?: boolean };
		doc: unknown;
		selection: Selection | null;
	};
	editable: boolean;
	visibility_registry?: VisibilityRegistryApi;
	dom_index: { array_at(path: DocumentPath): Element | null };
}): VisibilityRegistryApi {
	const registry = new VisibilityRegistry();
	registry.view_classes = svedit.session?.config?.view_classes !== false;
	registry.visibility_culling = svedit.session?.config?.visibility_culling !== false;
	svedit.visibility_registry = registry;

	$effect(() => {
		if (typeof window === 'undefined') return;
		registry.start();
		// The IntersectionObserver doesn't fire for scrolling inside nested
		// scroll containers, so array scrolls are caught in the capture phase
		// and coalesced into one frame.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local set.
		const pending = new Set<Element>();
		let frame = 0;
		const flush = () => {
			frame = 0;
			for (const array_el of pending) if (array_el.isConnected) registry.sync_edge_state(array_el);
			pending.clear();
		};
		const on_scroll = (event: Event) => {
			const array_el = (event.target as Element | null)?.closest?.('[data-type="node_array"]');
			if (!array_el || !registry.array_state(array_el)) return;
			pending.add(array_el);
			frame ||= requestAnimationFrame(flush);
		};
		document.addEventListener('scroll', on_scroll, { capture: true, passive: true });
		return () => {
			document.removeEventListener('scroll', on_scroll, true);
			cancelAnimationFrame(frame);
			registry.stop();
		};
	});

	// The nodes along the selection can change without the selection (e.g. `session.doc = ...`)
	$effect.pre(() => {
		const selection = svedit.session.selection;
		void svedit.session.doc;
		untrack(() => {
			registry.pin_selection(selection, svedit.session);
			registry.activate_selection(selection, svedit.session, (path) =>
				svedit.dom_index.array_at(path)
			);
		});
	});

	$effect(() => {
		if (typeof window === 'undefined') return;
		// Content changes alter array scroll extents without recreating arrays
		void svedit.session.doc;
		void svedit.editable;
		untrack(() => registry.sync_all_edge_states());
	});
	return registry;
}

export type VisibilityRegistryApi = {
	array_state(el: Element): NodeArrayState | undefined;
	is_pinned(key: string): boolean;
	is_selected(key: string): boolean;
	set_array_selection(
		array: NodeArrayState,
		selection: { anchor_offset: number; focus_offset: number } | null,
		keys: readonly string[]
	): void;
	readonly selection_frames: SvelteSet<string>;
	holds_selection(key: string): boolean;
	caret_side(key: string): 'before' | 'after' | null;
	lifts_previous(previous: string, next: string): boolean;
	is_active(array_id: string): boolean;
	readonly has_active_array: boolean;
	force_active(array_ids: string[]): (() => void) | null;
	track_node(
		array: NodeArrayState | null,
		key: string,
		pin?: string
	): (el: HTMLElement) => () => void;
	track_array(array: NodeArrayState): (el: Element) => () => void;
};
