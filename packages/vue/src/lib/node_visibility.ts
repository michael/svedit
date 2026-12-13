/**
 * Viewport visibility tracking for node arrays.
 *
 * CSS anchor positioning is O(N): the browser resolves every anchor() of
 * every positioned element on every layout pass. Node gaps therefore only
 * get their `.positioned` class (which activates anchor positioning) and
 * gap markers only render while their nodes are near the viewport. The DOM
 * structure stays stable either way.
 *
 * Anchor names cost every layout pass O(N) too, so nodes and their
 * properties only carry their `anchor-name` while near the viewport, while
 * they hold or contain the selection (overlays anchor to it), or as one of
 * the first two nodes of their array (gap markers measure row gaps with
 * them). See Node.vue.
 *
 * ## Registration by item key
 *
 * Each rendered node array has a NodeArrayState (created by
 * NodeArrayProperty), which holds its item keys (the nodes' names, see
 * `node_key_of`) and the near flag of each key. Node elements register with
 * `v-attach` + `registry.track_node(array, key)`, node array containers
 * with `registry.track_array(array)`. The attachment key is the item key,
 * never the path: inserting or deleting a node shifts the paths of the
 * nodes after it, and of every node array inside them, but none of them
 * registers again. Only the published index sets move (see below).
 *
 * New elements are measured right after the update that mounted them, all
 * in one pass with every read before the first write, so they share one
 * layout and there's no flash.
 *
 * ## Published state, by path
 *
 * The state consumers read stays keyed by serialized path:
 * `get_array_indices(array_path)` holds the indexes of an array's near
 * items, `edge_map` whether its first and last nodes reached the container
 * edges. NodeArrayProperty passes its current path and keys with
 * `set_array_keys`, which re-publishes the indexes when they shift. An
 * array owns the path it publishes under, so arrays trading paths in one
 * update (nested arrays of shifted nodes) never clear each other's state.
 *
 * ## Observers
 *
 * - An overscan IntersectionObserver (500px margin) sets the near flags.
 * - An optional viewport IntersectionObserver toggles view classes
 *   (`.in-view`, `.seen`, `.fully-in-view`, `.visible-top`,
 *   `.visible-bottom`) of near nodes. Opt out with
 *   `session.config.view_classes = false`.
 * - The edge state is recomputed on scroll inside the array (the
 *   IntersectionObserver does not fire there), on array resize (a shared
 *   ResizeObserver), and after document changes.
 *
 * ## Reactivity
 *
 * The index sets, the pinned items and edge_map are shallow-reactive
 * collections. Vue tracks `.has()` and `.get()` per key, so a write only
 * re-evaluates the gaps and nodes whose own entries changed. View classes
 * are toggled imperatively (they are CSS hooks for app code).
 *
 * @module
 */

import {
	markRaw,
	nextTick,
	onBeforeUnmount,
	onMounted,
	shallowReactive,
	shallowRef,
	toRaw,
	watch
} from 'vue';
import {
	active_arrays,
	array_id_of,
	caret_side,
	flow_axis_of,
	node_key_at,
	node_keys_of,
	selection_array_paths
} from '@svedit/core';
import type { DocumentPath, FlowAxis, NameSource, Selection } from '@svedit/core';

/** Nodes within this distance (px) of the viewport count as near. */
const OVERSCAN_PX = 500;

/**
 * How far (px) an edge node may overshoot its container edge while still
 * counting as "at the edge". Absorbs sub-pixel layout and scroll jitter.
 */
const EDGE_TOLERANCE_PX = 10;

/** Item key of the placeholder of an empty node array. */
export const EMPTY_KEY = '';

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

/**
 * The items of a rendered node array, by item key (the node's name). Not
 * reactive: the registry publishes what consumers read
 * (see get_array_indices and edge_map).
 */
export class NodeArrayState {
	/** The serialized path the state is published under */
	path = '';
	/** The item keys, in order */
	keys: readonly string[] = [];
	/** The near flag of each registered item key */
	near: Map<string, boolean> = new Map();
	/** The element owning each item key (see track_node) */
	owners: Map<string, HTMLElement> = new Map();
	/** Whether the first/last node reached the container edges */
	edge: EdgeState | undefined = undefined;
	el: Element | null = null;
	#index_of: Map<string, number> = new Map();

	constructor() {
		markRaw(this);
	}

	set_keys(keys: readonly string[]): void {
		this.keys = keys;
		this.#index_of = new Map(keys.map((key, index) => [key, index]));
	}

	/** The index of an item, -1 if absent. The placeholder is 0 while the array is empty. */
	index_of(key: string): number {
		if (key === EMPTY_KEY) return this.keys.length ? -1 : 0;
		return this.#index_of.get(key) ?? -1;
	}
}

/**
 * Why a node is pinned: it holds the selection (`holds`, see
 * selection_holds), lies inside a node selection (`selected`, or
 * `selected_end` for its first and last node), lies next to a node caret
 * (`caret_before` / `caret_after`, see caret_side), or borders an expanded
 * node selection (`pinned`). All but `selected` keep the node's anchor
 * name wherever it is; the nodes inside a node selection are named only
 * while near the viewport, so selecting thousands of nodes costs what the
 * visible ones cost.
 */
type Pin = 'pinned' | 'selected' | 'selected_end' | 'holds' | 'caret_before' | 'caret_after';

/**
 * The items holding or containing a selection, by item key, which keep
 * their anchor names wherever they are: the items along the selection path
 * (which hold it), and the items around a node selection, of which the ones
 * inside are selected and the two around a node caret mark its sides.
 */
function get_selection_pins(selection: Selection | null, source: NameSource): Map<string, Pin> {
	const pins = new Map<string, Pin>();
	if (!selection) return pins;
	const path = selection.path;
	try {
		for (let index = 1; index < path.length; index++) {
			const segment = path[index];
			if (typeof segment !== 'number') continue;
			const key = node_key_at(source, path.slice(0, index), segment);
			if (key !== undefined) pins.set(key, 'holds');
		}
		if (selection.type === 'node') {
			const start = Math.min(selection.anchor_offset, selection.focus_offset);
			const end = Math.max(selection.anchor_offset, selection.focus_offset);
			const keys = node_keys_of(source, path);
			for (let index = Math.max(0, start - 1); index <= end && index < keys.length; index++) {
				const side = start === end ? caret_side(selection, [...path, index]) : null;
				const pin: Pin =
					index >= start && index < end
						? index === start || index === end - 1
							? 'selected_end'
							: 'selected'
						: side
							? `caret_${side}`
							: 'pinned';
				pins.set(keys[index], pin);
			}
		}
	} catch {
		// A selection that no longer resolves (e.g. after `session.doc = ...`) pins nothing more
	}
	return pins;
}

type NodeRegistration = { array: NodeArrayState | null; key: string; near: boolean };

/**
 * Single source of truth for "which node elements are near the viewport".
 * Owns the observers and the reactive state consumed by Node, NodeGap and
 * NodeGapMarkers. Elements register through the track_node / track_array
 * attachments.
 */
class VisibilityRegistry {
	/**
	 * Per-array set of near child indexes, by serialized array path. Stable
	 * references: once created for a path, a set survives re-renders so its
	 * readers stay subscribed.
	 */
	#array_indices: Map<string, Set<number>> = new Map();
	/** The array state publishing under each path */
	#path_owners: Map<string, NodeArrayState> = new Map();

	/** Per-array edge state, by serialized array path, see NodeArrayState.edge. */
	edge_map: Map<string, EdgeState> = shallowReactive(new Map());

	/** The items holding or containing the selection, by item key */
	#pins: Map<string, Pin> = shallowReactive(new Map());

	/**
	 * Toggle view classes on nodes. Opt out via
	 * `session.config.view_classes = false`, which skips the second observer.
	 */
	view_classes = true;

	/**
	 * Gate gaps, markers and anchor names by viewport proximity. Disabling
	 * it (via `session.config.visibility_culling = false`) positions every
	 * gap and names every node, which makes large documents slow; intended
	 * for debugging only.
	 */
	visibility_culling = true;

	#nodes: Map<HTMLElement, NodeRegistration> = new Map();
	#arrays: Map<Element, NodeArrayState> = new Map();
	// The active arrays, by array id (see activate_selection). Read per id,
	// so a change wakes only the arrays that turn active or idle.
	#active: Set<string> = shallowReactive(new Set());
	#active_ids: string[] = [];
	#has_active = shallowRef(false);
	// Each array element's flow axis, read on first use and again with its edge state
	#axes: WeakMap<Element, FlowAxis> = new WeakMap();
	#reactivate: (() => void) | null = null;
	// A breakpoint can turn an array without resizing it, so the axes of the
	// selection's arrays are read again whenever the window resizes
	#on_window_resize = () => this.#reactivate?.();
	#io: IntersectionObserver | null = null;
	#view_io: IntersectionObserver | null = null;
	#resize_observer: ResizeObserver | null = null;
	// Node and array elements to measure after the current update, see #measure
	#unmeasured: Set<HTMLElement> = new Set();
	#unsynced: Set<Element> = new Set();
	#measure_pending = false;
	// Arrays resized since the last frame, synced together in the next one
	#resized_arrays: Set<Element> = new Set();
	#resize_frame = 0;

	constructor() {
		// Private fields must never be accessed through a reactive proxy
		markRaw(this);
	}

	start() {
		if (typeof window === 'undefined') return;
		window.addEventListener('resize', this.#on_window_resize);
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
		for (const array of new Set(this.#arrays.values())) {
			array.near.clear();
			array.owners.clear();
			array.edge = undefined;
		}
		this.#nodes.clear();
		this.#arrays.clear();
		this.#unmeasured.clear();
		this.#unsynced.clear();
		this.edge_map.clear();
		for (const set of this.#array_indices.values()) set.clear();
	}

	/**
	 * The (lazily created, stable) reactive set of near child indexes of an
	 * array path. Hold the returned reference for the lifetime of the
	 * subscription: Vue's per-key tracking stays intact across
	 * re-evaluations.
	 */
	get_array_indices(array_path_str: string): Set<number> {
		let set = this.#array_indices.get(array_path_str);
		if (!set) {
			set = shallowReactive(new Set<number>());
			this.#array_indices.set(array_path_str, set);
		}
		return set;
	}

	/** Creates the state of a rendered node array, see set_array_keys. */
	create_array_state(): NodeArrayState {
		return new NodeArrayState();
	}

	/**
	 * Sets the path and item keys of a rendered node array, and publishes
	 * its near indexes and edge state under the path. Call it before the
	 * array renders (and its items mount) with every change of either.
	 */
	set_array_keys(array: NodeArrayState, path: string, keys: readonly string[]): void {
		if (array.path !== path) {
			this.#unpublish(array);
			array.path = path;
		}
		array.set_keys(keys);
		this.#path_owners.set(path, array);
		const set = this.get_array_indices(path);
		const target = new Set<number>();
		for (const [key, near] of array.near) {
			if (!near) continue;
			const index = array.index_of(key);
			if (index !== -1) target.add(index);
		}
		for (const index of [...toRaw(set)]) if (!target.has(index)) set.delete(index);
		for (const index of target) set.add(index);
		if (array.edge) this.#publish_edge(array);
	}

	/** Stops publishing an array's state, once its NodeArrayProperty unmounted. */
	release_array(array: NodeArrayState): void {
		this.#unpublish(array);
	}

	#unpublish(array: NodeArrayState): void {
		if (!array.path || this.#path_owners.get(array.path) !== array) return;
		this.#path_owners.delete(array.path);
		this.#array_indices.get(array.path)?.clear();
		this.edge_map.delete(array.path);
	}

	#publish_edge(array: NodeArrayState): void {
		if (this.#path_owners.get(array.path) !== array || !array.edge) return;
		const previous = toRaw(this.edge_map).get(array.path);
		if (previous?.first === array.edge.first && previous?.last === array.edge.last) return;
		this.edge_map.set(array.path, array.edge);
	}

	#publish_near(array: NodeArrayState, key: string, near: boolean): void {
		if (this.#path_owners.get(array.path) !== array) return;
		const index = array.index_of(key);
		if (index === -1) return;
		const set = this.get_array_indices(array.path);
		if (near) set.add(index);
		else set.delete(index);
	}

	/**
	 * Whether the item (by its key) keeps its anchor name wherever it is: it
	 * holds or borders the selection, or ends a node selection (see Pin).
	 */
	is_pinned(key: string): boolean {
		const pin = this.#pins.get(key);
		return pin !== undefined && pin !== 'selected';
	}

	/** Whether the item (by its key) lies inside a node selection. */
	is_selected(key: string): boolean {
		const pin = this.#pins.get(key);
		return pin === 'selected' || pin === 'selected_end';
	}

	/**
	 * The names of the selected nodes that carry their anchor name, which get a
	 * selection frame (see NodeSelectionMarkers): selected nodes far from the
	 * viewport have no anchor name and need no frame.
	 */
	readonly selection_frames: Set<string> = shallowReactive(new Set());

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

	/** Pins the items holding or containing the selection, see is_pinned. */
	pin_selection(selection: Selection | null, source: NameSource): void {
		const pins = get_selection_pins(selection, source);
		for (const key of [...toRaw(this.#pins).keys()]) {
			if (!pins.has(key)) this.#pins.delete(key);
		}
		// Unchanged entries trigger nothing (Vue compares the values)
		for (const [key, pin] of pins) this.#pins.set(key, pin);
	}

	/**
	 * Whether the array (by its id) is active: the innermost array the
	 * selection is in, or the nearest enclosing one across its axis (see
	 * core's nesting.ts). Where a gap could share its line with another
	 * array's, only an active array shows it.
	 */
	is_active(array_id: string): boolean {
		return this.#active.has(array_id);
	}

	/** Whether any array is active. While none is, the top-level arrays are. */
	get has_active_array(): boolean {
		return this.#has_active.value;
	}

	/**
	 * Makes the arrays of the selection active. `array_el_at` finds a rendered
	 * array by its path; an array not rendered yet has no known axis, and the
	 * next selection change picks it up. `fresh` reads the axes again
	 * instead of taking them from the cache.
	 */
	activate_selection(
		selection: Selection | null,
		source: NameSource,
		array_el_at: (path: DocumentPath) => Element | null,
		fresh = false
	): void {
		this.#reactivate = () => this.activate_selection(selection, source, array_el_at, true);
		let next: string[] = [];
		try {
			const paths = active_arrays(selection_array_paths(selection), (path) => {
				const el = array_el_at(path);
				if (el && fresh) this.#axes.delete(el);
				return el ? this.#axis_of(el) : undefined;
			});
			next = paths.map((path) => array_id_of(source, path));
		} catch {
			// A selection that no longer resolves activates nothing
		}
		for (const id of this.#active_ids) if (!next.includes(id)) this.#active.delete(id);
		for (const id of next) this.#active.add(id);
		this.#active_ids = next;
		this.#has_active.value = next.length > 0;
	}

	/**
	 * Makes arrays active for the length of a hit test (see
	 * land_in_hidden_gap in Svedit.vue). Returns a function that puts
	 * them back, or null when all of them are active already.
	 */
	force_active(array_ids: string[]): (() => void) | null {
		const forced = array_ids.filter((id) => !toRaw(this.#active).has(id));
		if (forced.length === 0) return null;
		for (const id of forced) this.#active.add(id);
		return () => {
			for (const id of forced) if (!this.#active_ids.includes(id)) this.#active.delete(id);
		};
	}

	#axis_of(el: Element): FlowAxis {
		let axis = this.#axes.get(el);
		if (!axis) this.#axes.set(el, (axis = flow_axis_of(getComputedStyle(el))));
		return axis;
	}

	/**
	 * Attachment for node elements (Node.vue and the empty-array
	 * placeholder), registered by their array and item key. Nodes outside
	 * node arrays (no `array`) only get view classes.
	 */
	track_node(array: NodeArrayState | null, key: string) {
		return (el: HTMLElement) => {
			this.start();
			const near = !this.#io || (!!array && this.#seed_near(array, key));
			this.#nodes.set(el, { array, key, near });
			this.#io?.observe(el);
			if (array) {
				array.owners.set(key, el);
				array.near.set(key, near);
				this.#publish_near(array, key, near);
			}
			if (this.#io || this.#view_io) this.#schedule_measure(el);
			return () => {
				this.#nodes.delete(el);
				this.#unmeasured.delete(el);
				this.#io?.unobserve(el);
				this.#view_io?.unobserve(el);
				if (array?.owners.get(key) !== el) return;
				array.owners.delete(key);
				array.near.delete(key);
				this.#publish_near(array, key, false);
			};
		};
	}

	/**
	 * The near flag of a new element until it's measured. It takes over its
	 * key's flag, even before the element it replaces is removed. A new key
	 * starts near next to a measured near item (e.g. after splitting a
	 * text), so the measurement rarely changes it, which would cost another
	 * layout.
	 */
	#seed_near(array: NodeArrayState, key: string): boolean {
		const known = array.near.get(key);
		if (known !== undefined) return known;
		const index = array.index_of(key);
		if (index === -1) return false;
		return [array.keys[index - 1], array.keys[index + 1]].some((neighbor) => {
			const el = neighbor === undefined ? undefined : array.owners.get(neighbor);
			return !!el && !this.#unmeasured.has(el) && array.near.get(neighbor!) === true;
		});
	}

	/** Attachment for node array containers. */
	track_array(array: NodeArrayState) {
		return (el: Element) => {
			this.start();
			array.el = el;
			this.#arrays.set(el, array);
			this.#resize_observer?.observe(el);
			// Right after the update, as the ResizeObserver's first callback comes a frame later
			this.#schedule_measure(null, el);
			return () => {
				this.#arrays.delete(el);
				this.#unsynced.delete(el);
				this.#resize_observer?.unobserve(el);
				if (array.el === el) array.el = null;
			};
		};
	}

	/**
	 * Whether an element is a registered node-array container of this
	 * registry instance. Scopes the document-level scroll listener to
	 * this editor without any DOM traversal.
	 */
	has_array(el: Element): boolean {
		return this.#arrays.has(el);
	}

	/**
	 * Re-sync the edge state of arrays after the current update (content
	 * changes alter scroll extents). Only arrays with near nodes matter; the
	 * others sync once one of their nodes comes near.
	 */
	sync_all_edge_states() {
		for (const [el, array] of this.#arrays) {
			if (toRaw(this.#array_indices.get(array.path))?.size) this.#schedule_measure(null, el);
		}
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
		for (const [array_el, edge] of edges) this.#set_edge(array_el, edge);
		for (const [el, near, rect] of measured) this.#set_near(el, near, rect);
	}

	/** Update an array's edge state, see #read_edge. */
	sync_edge_state(array_el: Element): void {
		this.#set_edge(array_el, this.#read_edge(array_el));
	}

	/**
	 * An array's edge state from its own scroll metrics. Arrays that don't
	 * clip their overflow are always at both edges, which is resolved from
	 * computed style alone (no forced layout). Normal wrapping or grid
	 * arrays often overflow harmlessly while overflow stays visible, so
	 * only clipping axes read scroll metrics.
	 */
	#read_edge(array_el: Element): EdgeState | null {
		if (!array_el.isConnected || !this.#arrays.has(array_el)) return null;
		const style = getComputedStyle(array_el);
		const axis = flow_axis_of(style);
		const known = this.#axes.get(array_el);
		this.#axes.set(array_el, axis);
		// An array that turned at a breakpoint changes which arrays are active
		if (known && known !== axis) this.#reactivate?.();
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
		if (array.edge?.first !== edge.first || array.edge?.last !== edge.last) array.edge = edge;
		this.#publish_edge(array);
	}

	#set_near(el: HTMLElement, near: boolean, rect: DOMRectReadOnly): void {
		const registration = this.#nodes.get(el)!;
		const { array, key } = registration;
		registration.near = near;
		if (array?.owners.get(key) === el) {
			array.near.set(key, near);
			this.#publish_near(array, key, near);
		}
		this.#watch_view(el, near, rect);
	}

	#process_near(entries: IntersectionObserverEntry[]): void {
		// A callback can hold several entries of a target, of which the last counts
		const latest = new Map<HTMLElement, IntersectionObserverEntry>();
		for (const entry of entries) latest.set(entry.target as HTMLElement, entry);
		const changed: [HTMLElement, boolean, DOMRectReadOnly][] = [];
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
 * Must be called during the Svedit component's setup: it registers
 * lifecycle hooks and watchers on the current component instance.
 *
 * Elements register themselves via the track_node / track_array
 * attachments, so registration follows the DOM's actual lifecycle.
 * The IntersectionObservers own viewport changes; document changes
 * re-sync the edge state of the arrays with near nodes and the pins.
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

	/**
	 * Scroll listener for nested scroll containers. The IntersectionObserver
	 * doesn't fire for scrolling inside them, so array scrolls are caught in
	 * the capture phase and coalesced into one frame that reads only the
	 * array's scroll metrics. Page scrolls exit at the `.closest()` check.
	 */
	const pending_scroll_arrays: Set<Element> = new Set();
	let scroll_raf = 0;
	function flush_scroll_sync() {
		scroll_raf = 0;
		for (const arr of pending_scroll_arrays) {
			if (arr.isConnected) registry.sync_edge_state(arr);
		}
		pending_scroll_arrays.clear();
	}
	function on_scroll(event: Event) {
		const target = event.target as Element | null;
		const arr = target?.closest?.('[data-type="node_array"]');
		if (!arr || !registry.has_array(arr)) return;
		pending_scroll_arrays.add(arr);
		if (!scroll_raf) scroll_raf = requestAnimationFrame(flush_scroll_sync);
	}

	onMounted(() => {
		if (typeof window === 'undefined') return;
		registry.start();
		document.addEventListener('scroll', on_scroll, { capture: true, passive: true });
	});

	onBeforeUnmount(() => {
		if (typeof window === 'undefined') return;
		document.removeEventListener('scroll', on_scroll, true);
		cancelAnimationFrame(scroll_raf);
		pending_scroll_arrays.clear();
		registry.stop();
	});

	// The nodes along the selection can change without the selection (e.g.
	// `session.doc = ...`). Runs before the nodes render.
	watch(
		() => [svedit.session.selection, svedit.session.doc],
		() => {
			registry.pin_selection(svedit.session.selection, svedit.session);
			registry.activate_selection(svedit.session.selection, svedit.session, (path) =>
				svedit.dom_index.array_at(path)
			);
		},
		{ flush: 'pre', immediate: true }
	);

	// Structural inputs whose changes can alter array scroll extents
	// without recreating array elements. Selection intentionally does
	// not participate; NodeGapMarkers tracks it directly for caret state.
	watch(
		() => [svedit.session.doc, svedit.editable],
		(_value, _previous, on_cleanup) => {
			if (typeof window === 'undefined') return;
			let cancelled = false;
			nextTick().then(() => {
				if (!cancelled) registry.sync_all_edge_states();
			});
			on_cleanup(() => {
				cancelled = true;
			});
		},
		{ flush: 'post' }
	);
	return registry;
}

export type VisibilityRegistryApi = {
	edge_map: Map<string, { first: boolean; last: boolean }>;
	get_array_indices(array_path_str: string): Set<number>;
	create_array_state(): NodeArrayState;
	set_array_keys(array: NodeArrayState, path: string, keys: readonly string[]): void;
	release_array(array: NodeArrayState): void;
	is_pinned(key: string): boolean;
	is_selected(key: string): boolean;
	readonly selection_frames: Set<string>;
	holds_selection(key: string): boolean;
	caret_side(key: string): 'before' | 'after' | null;
	is_active(array_id: string): boolean;
	readonly has_active_array: boolean;
	force_active(array_ids: string[]): (() => void) | null;
	track_node(array: NodeArrayState | null, key: string): (el: HTMLElement) => () => void;
	track_array(array: NodeArrayState): (el: Element) => () => void;
};

/**
 * Pure visibility check for a gap's `.positioned` class. NodeGap calls
 * this from a computed, so the `near.has()` reads are tracked at
 * per-key granularity — a gap re-evaluates only when its own
 * dependencies change. Applying the class declaratively means it
 * survives DOM recreation without a document change (e.g. dev-mode
 * HMR component swaps).
 *
 * @param near - near child indices of the array
 */
export function should_position_gap(
	near: Set<number>,
	edge_state: { first: boolean; last: boolean } | undefined,
	offset: number,
	is_last: boolean,
	empty: boolean
): boolean {
	if (!near) return false;

	if (empty) {
		return near.has(0);
	}

	// Edge gaps gate on nearness AND edge state. edge_state is the
	// scroll-aware check that the adjacent edge node has actually
	// reached the matching end of its array container (within
	// EDGE_TOLERANCE_PX). We can't rely on the IO here because it only
	// fires on intersection-ratio threshold crossings and misses scroll
	// changes within a horizontal-overflow container that don't change
	// the visibility ratio.
	if (offset === 0) {
		if (!near.has(0)) return false;
		return edge_state?.first === true;
	}

	if (is_last) {
		if (!near.has(offset - 1)) return false;
		return edge_state?.last === true;
	}

	return near.has(offset - 1) && near.has(offset);
}
