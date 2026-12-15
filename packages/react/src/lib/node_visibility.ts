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
 * them). See Node.tsx.
 *
 * ## Registration by item key
 *
 * Each rendered node array owns a NodeArrayState. Node elements register
 * with `useAttach(key, registry.track_node(array, key))`, node array
 * containers with `registry.track_array(array)`, so observation follows
 * the actual DOM lifecycle, including DOM recreation without a document
 * change (e.g. dev-mode HMR). Registrations are keyed by the array state
 * and the item key (the node's name, see `node_key_of`), never by path or
 * index: inserting or deleting a node leaves the registrations and near
 * flags of the nodes after it untouched.
 *
 * Gaps and gap markers still look their array up by path
 * (`get_array_indices`, `get_array_store`, `edge_map`). Every array state
 * publishes its near indexes and edge state under its current path after
 * React committed it (`update_array`), and moves them when its path
 * changes.
 *
 * ## Sources of truth
 *
 * - An overscan IntersectionObserver (500px margin) sets the near flags of
 *   items. New nodes are measured right after the commit that rendered
 *   them, all in one pass, so they share one layout and React applies the
 *   result before the next paint.
 * - An optional viewport IntersectionObserver toggles view classes
 *   (`.in-view`, `.seen`, `.fully-in-view`, `.visible-top`,
 *   `.visible-bottom`) of near nodes. Opt out with
 *   `session.config.view_classes = false`.
 * - The edge state holds whether an array's first and last nodes reached
 *   the container edges. It is recomputed on scroll inside the array (the
 *   IO does not fire there), on array resize, and after document changes.
 *
 * ## Reactivity
 *
 * State lives in plain Sets and Maps. Writes notify stores: a per-path
 * store for the gaps and markers of an array, a per-array store keyed by
 * item key for its nodes, and a registry store keyed by item key for the
 * selection pins. Subscribers filter by key (see `keyed_source`), so only
 * the components whose own entries changed re-evaluate.
 *
 * View classes are toggled imperatively (no React consumers, they're pure
 * CSS hooks for app code).
 *
 * @module
 */

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import {
	active_arrays,
	array_id_of,
	flow_axis_of,
	get_anchor_pins,
	node_selection_marks,
	owner_name_of,
	selection_array_paths
} from '@svedit/core';
import { Store } from './reactive.js';
import type { NodeRenderContext } from './types.js';
import type {
	DocumentPath,
	FlowAxis,
	NameSource,
	NodeSelectionMarks,
	Selection,
	SelectionPin
} from '@svedit/core';
import type { Listener, Subscribable } from '@svedit/core';

/** Nodes within this distance (px) of the viewport count as near. */
const OVERSCAN_PX = 500;

/**
 * How far (px) an edge node may overshoot its container edge while still
 * counting as "at the edge". Absorbs sub-pixel layout and scroll jitter.
 */
const EDGE_TOLERANCE_PX = 10;

/** Item key of the placeholder of an empty node array. */
export const EMPTY_KEY = '';

/** The key of the activity store that notifies when the first array turns active or the last one idle. No array id is empty. */
const ANY_ACTIVE = '';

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
 * A subscribable that forwards the changes of `store` touching `key` only,
 * so a component reading one key of a keyed store skips the others.
 */
export function keyed_source(store: Store, key: string): Subscribable {
	return { subscribe: (listener: Listener) => store.subscribe_key(key, listener) };
}

/**
 * A subscribable that forwards the changes of `store` touching one of
 * `keys`, once per flush.
 */
export function keys_source(store: Store, keys: readonly string[]): Subscribable {
	return {
		subscribe: (listener: Listener) => {
			for (const key of keys) store.subscribe_key(key, listener);
			return () => {
				for (const key of keys) store.unsubscribe_key(key, listener);
			};
		}
	};
}

/**
 * Whether the properties and node arrays inside a node carry their anchor
 * names: they follow their owning node (see NodeAnchorContext), and always
 * carry them outside of one.
 */
export function useOwnerAnchored(owner: NodeRenderContext | undefined): boolean {
	// A plain boolean from one store, so useSyncExternalStore directly: a
	// node has a few of these consumers, and the documents thousands of nodes
	const get = () => owner?.anchored ?? true;
	return useSyncExternalStore(owner ? owner.store.subscribe : subscribe_none, get, get);
}

function subscribe_none(): () => void {
	return () => {};
}

/**
 * The name of the node a property or node array at `path` belongs to (see
 * `owner_name_of`). With the property's own name it names the property's
 * anchor and registers its element.
 */
export function useOwnerName(
	svedit: { session: NameSource & Subscribable },
	path: DocumentPath,
	owner: NodeRenderContext | undefined
): string {
	// Directly below its owning node the name is the node's, which the node
	// keeps current. Elsewhere it is read from the document, which any change
	// may alter.
	let direct = !!owner && path.length === owner.path.length + 1;
	for (let index = 0; direct && index < owner!.path.length; index++)
		direct = path[index] === owner!.path[index];
	const get = direct ? key_getter(owner!) : () => owner_name_of(svedit.session, path, owner);
	return useSyncExternalStore(direct ? owner!.store.subscribe : svedit.session.subscribe, get, get);
}

// One getter per node, so the many properties that read their node's name
// hand React the same function on every render and schedule no store check
const key_getters = new WeakMap<NodeRenderContext, () => string>();
function key_getter(owner: NodeRenderContext): () => string {
	let get = key_getters.get(owner);
	if (!get) key_getters.set(owner, (get = () => owner.key));
	return get;
}

/**
 * The items of a rendered node array, by item key (the node's name): which
 * are near the viewport, and which element renders each. Owned by
 * NodeArrayProperty for its lifetime.
 */
export class NodeArrayState {
	/** Item keys of the nodes near the viewport */
	near = new Set<string>();
	/** The item keys as last committed, see VisibilityRegistry.update_array */
	keys: readonly string[] = [];
	/** The element owning each item key (see track_node) */
	owners = new Map<string, HTMLElement>();
	/** Notifies the item keys whose near flag changed */
	store = new Store();
	el: Element | null = null;
	/** The path the array's state is published under, null while unpublished */
	path_str: string | null = null;
	edge: EdgeState | undefined = undefined;
	#index_of = new Map<string, number>();

	set_keys(keys: readonly string[]): void {
		this.keys = keys;
		this.#index_of = new Map(keys.map((key, index) => [key, index]));
	}

	/** The index of an item, -1 if absent. The placeholder of an empty array is at 0. */
	index_of(key: string): number {
		if (key === EMPTY_KEY) return this.keys.length ? -1 : 0;
		return this.#index_of.get(key) ?? -1;
	}
}

/** The context a registry reads the session from, which a new session replaces in place. */
type MarksSource = {
	session: NameSource & {
		selection?: Selection | null;
		doc?: unknown;
		subscribe?: (listener: () => void) => () => void;
	};
};

// The key a gap's endpoint is told under. Item keys repeat across arrays
// (EMPTY_KEY), so the array's id is part of it.
function endpoint_name(array_id: string, key: string): string {
	return `${array_id} ${key}`;
}

type NodeRegistration = { array: NodeArrayState | null; key: string; near: boolean };

/**
 * Single source of truth for "which node DOM elements are near or in the
 * viewport" and for the selection pins. Owns the IntersectionObservers and
 * the per-array state consumed by Node, NodeGap and NodeGapMarkers.
 */
class VisibilityRegistry {
	/** Toggle view classes on nodes (opt out via config.view_classes = false). */
	view_classes = true;
	/**
	 * Gate gaps, markers and anchor names by viewport proximity. Disabling
	 * it (via config.visibility_culling = false) positions every gap and
	 * names every node, which makes large documents slow; intended for
	 * debugging only.
	 */
	visibility_culling = true;

	/**
	 * Per-array edge state, by array path. `first` is true when the first
	 * node's leading edge is within EDGE_TOLERANCE_PX of the array
	 * container's leading edge; `last` is the symmetric trailing-edge check.
	 * NodeGap and NodeGapMarkers read it to show edge gaps only when the
	 * edge node has reached the matching end of its container.
	 */
	edge_map: Map<string, EdgeState> = new Map();

	/** Notifies the item keys whose pin changed (see is_pinned), and those a node selection left or entered. */
	pins = new Store();
	/**
	 * Notifies the gaps that took or lost an endpoint of a node selection,
	 * each by the key `endpoint_source` subscribes it under
	 */
	endpoints = new Store();

	// The session whose selection and document say what is marked
	#source: MarksSource;
	// The marks of a selection and document, kept while both are the same
	#marks_of: { selection: unknown; doc: unknown; marks: NodeSelectionMarks } | null = null;
	// The marks the components were last told of, see sync_selection_marks
	#told: NodeSelectionMarks | null = null;

	constructor(source: MarksSource) {
		this.#source = source;
	}

	/**
	 * What the node selection marks (see core's node_selection_marks): a pure
	 * read of the session's selection and document, so a component that asks
	 * while it mounts, hydrates or renders on the server gets what the
	 * session says, whatever rendered before.
	 */
	#marks(): NodeSelectionMarks {
		const session = this.#source.session;
		const selection = session.selection ?? null;
		const doc = session.doc;
		const kept = this.#marks_of;
		if (kept && kept.selection === selection && kept.doc === doc) return kept.marks;
		const marks = node_selection_marks(selection, session, EMPTY_KEY);
		this.#marks_of = { selection, doc, marks };
		return marks;
	}

	/** Whether the gap before the item `key` of the array holds an endpoint of a node selection. */
	is_selection_endpoint(array_id: string, key: string): boolean {
		const marks = this.#marks();
		return marks.array_id === array_id && marks.endpoints.includes(key);
	}

	/** What wakes the gap before the item `key` of the array when is_selection_endpoint changes. */
	endpoint_source(array_id: string, key: string): Subscribable {
		return keyed_source(this.endpoints, endpoint_name(array_id, key));
	}

	/**
	 * Wakes the nodes and gaps whose mark changed since they were last told:
	 * a selection that moves wakes what it leaves and enters, and nothing
	 * else. Called when the session changes.
	 */
	sync_selection_marks(): void {
		const marks = this.#marks();
		const told = this.#told;
		this.#told = marks;
		if (!told || told === marks) return;
		this.pins.batch(() => {
			for (const key of told.selected) if (!marks.selected.has(key)) this.pins.notify(key);
			for (const key of marks.selected) if (!told.selected.has(key)) this.pins.notify(key);
		});
		this.endpoints.batch(() => {
			for (const side of [told, marks]) {
				if (side.array_id === null) continue;
				for (const key of side.endpoints) this.endpoints.notify(endpoint_name(side.array_id, key));
			}
		});
	}

	// Near indexes and change notifiers per array path, read by gaps and markers
	#array_indices: Map<string, Set<number>> = new Map();
	#array_stores: Map<string, Store> = new Map();
	// The array state publishing each path
	#path_owners: Map<string, NodeArrayState> = new Map();
	#pinned: Map<string, SelectionPin> = new Map();
	#nodes: Map<HTMLElement, NodeRegistration> = new Map();
	#arrays: Map<Element, NodeArrayState> = new Map();
	// The active arrays, by array id (see activate_selection). The store
	// notifies the ids whose flag changed.
	#activity = new Store();
	#active: Set<string> = new Set();
	#active_ids: string[] = [];
	// Each array element's flow axis, read on first use and again with its edge state
	#axes: WeakMap<Element, FlowAxis> = new WeakMap();
	#reactivate: (() => void) | null = null;
	// A breakpoint can turn an array without resizing it, so the axes of the
	// selection's arrays are read again whenever the window resizes
	#on_window_resize = () => this.#reactivate?.();
	#io: IntersectionObserver | null = null;
	#view_io: IntersectionObserver | null = null;
	#resize_observer: ResizeObserver | null = null;
	// Node and array elements to measure after the current commit, see #measure
	#unmeasured: Set<HTMLElement> = new Set();
	#unsynced: Set<Element> = new Set();
	// Items whose element went away, cleared after the commit unless another element took them over
	#released: Map<NodeArrayState, Set<string>> = new Map();
	// The registrations of elements attached for keys their array does not hold yet, until it publishes them
	#attached: Map<NodeArrayState, NodeRegistration[]> = new Map();
	#measure_pending = false;
	// Arrays resized since the last frame, synced together in the next one
	#resized_arrays: Set<Element> = new Set();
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
			const keys = [...array.near];
			array.near.clear();
			array.owners.clear();
			array.edge = undefined;
			array.store.batch(() => {
				for (const key of keys) array.store.notify(key);
			});
		}
		this.#nodes.clear();
		this.#arrays.clear();
		this.#unmeasured.clear();
		this.#unsynced.clear();
		this.#released.clear();
		this.#attached.clear();
		this.edge_map.clear();
		for (const set of this.#array_indices.values()) set.clear();
		for (const store of this.#array_stores.values()) store.notify();
	}

	/**
	 * The (lazily created, stable) Set of near indexes of the array at a
	 * path. Callers should hold the returned reference for the lifetime of
	 * the subscription.
	 */
	get_array_indices(array_path_str: string): Set<number> {
		let set = this.#array_indices.get(array_path_str);
		if (!set) {
			set = new Set<number>();
			this.#array_indices.set(array_path_str, set);
		}
		return set;
	}

	/**
	 * The (lazily created, stable) change notifier of the array at a path.
	 * NodeGap and NodeGapMarkers subscribe to it and re-evaluate only when
	 * this array's near set or edge state changed.
	 */
	get_array_store(array_path_str: string): Store {
		let store = this.#array_stores.get(array_path_str);
		if (!store) {
			store = new Store();
			this.#array_stores.set(array_path_str, store);
		}
		return store;
	}

	#notify_path(path_str: string | null): void {
		if (path_str !== null) this.#array_stores.get(path_str)?.notify();
	}

	/**
	 * Whether the item (by its key) keeps its anchor name wherever it is:
	 * it holds or borders the selection, or ends a node selection (see SelectionPin).
	 */
	is_pinned(key: string): boolean {
		return this.#pinned.has(key);
	}

	/**
	 * The names of the selected nodes that carry their anchor name, which get a
	 * selection frame (see NodeSelectionMarkers): selected nodes far from the
	 * viewport have no anchor name and need no frame. `frames_store`
	 * notifies changes; the list keeps its identity until one.
	 */
	frames_store = new Store();
	#frames: Set<string> = new Set();
	#frames_list: string[] | null = [];

	get selection_frames(): string[] {
		return (this.#frames_list ??= [...this.#frames]);
	}

	/** Gives the named selected node `name` a selection frame; returns its removal. */
	frame_selected(name: string): () => void {
		this.#frames.add(name);
		this.#frames_list = null;
		this.frames_store.notify();
		return () => {
			this.#frames.delete(name);
			this.#frames_list = null;
			this.frames_store.notify();
		};
	}

	/** Whether the item (by its key) is inside a node selection. */
	is_selected(key: string): boolean {
		return this.#marks().selected.has(key);
	}

	/**
	 * Whether the item (by its key) holds the selection at any depth, see
	 * selection_holds.
	 */
	holds_selection(key: string): boolean {
		return this.#pinned.get(key) === 'holds';
	}

	/** The side of a node caret the item (by its key) lies on, see caret_side. */
	caret_side(key: string): 'before' | 'after' | null {
		const pin = this.#pinned.get(key);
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
		const changed: string[] = [];
		for (const key of this.#pinned.keys()) if (!pins.has(key)) changed.push(key);
		for (const [key, pin] of pins) if (this.#pinned.get(key) !== pin) changed.push(key);
		this.#pinned = pins;
		if (!changed.length) return;
		this.pins.batch(() => {
			for (const key of changed) this.pins.notify(key);
		});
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
		return this.#active.size > 0;
	}

	/**
	 * Notifies when the array's activity changes. A top-level array also
	 * follows whether any array is active.
	 */
	active_source(array_id: string, top_level: boolean): Subscribable {
		return keys_source(this.#activity, top_level ? [array_id, ANY_ACTIVE] : [array_id]);
	}

	#set_active(changes: Array<[string, boolean]>): void {
		const had_active = this.#active.size > 0;
		this.#activity.batch(() => {
			for (const [id, active] of changes) {
				if (active === this.#active.has(id)) continue;
				if (active) this.#active.add(id);
				else this.#active.delete(id);
				this.#activity.notify(id);
			}
			if (had_active !== this.#active.size > 0) this.#activity.notify(ANY_ACTIVE);
		});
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
		const changes: Array<[string, boolean]> = [];
		for (const id of this.#active) if (!next.includes(id)) changes.push([id, false]);
		for (const id of next) changes.push([id, true]);
		this.#active_ids = next;
		this.#set_active(changes);
	}

	/**
	 * Makes arrays active for the length of a hit test (see
	 * hidden_gap_selection in Svedit.tsx). Returns a function that puts
	 * them back, or null when all of them are active already.
	 */
	force_active(array_ids: string[]): (() => void) | null {
		const forced = array_ids.filter((id) => !this.#active.has(id));
		if (forced.length === 0) return null;
		this.#set_active(forced.map((id) => [id, true]));
		return () => this.#set_active(forced.map((id) => [id, this.#active_ids.includes(id)]));
	}

	#axis_of(el: Element): FlowAxis {
		let axis = this.#axes.get(el);
		if (!axis) this.#axes.set(el, (axis = flow_axis_of(getComputedStyle(el))));
		return axis;
	}

	/**
	 * Publishes an array's committed item keys and path. Called by
	 * NodeArrayProperty after each commit that changed them: the near
	 * indexes are rebuilt from the near keys, and the state moves to the
	 * new path when the array's path shifted. A path another array state
	 * took over in the same commit is left to it.
	 */
	update_array(array: NodeArrayState, path_str: string, keys: readonly string[]): void {
		const added = this.#attached.get(array);
		this.#attached.delete(array);
		if (array.keys !== keys) {
			array.set_keys(keys);
			if (added) this.#seed_near(array, added);
		}
		const moved = array.path_str !== path_str;
		if (moved) {
			this.#unpublish(array);
			array.path_str = path_str;
			this.#path_owners.set(path_str, array);
			if (array.edge) this.edge_map.set(path_str, array.edge);
			else this.edge_map.delete(path_str);
		}
		this.#publish_indices(array, moved);
	}

	/**
	 * The near flag of a new key until it's measured. It starts near next
	 * to a measured near item (e.g. after splitting a text), so the
	 * measurement rarely changes it, which would cost another layout. The
	 * elements attach before their array publishes its keys, so the flags
	 * are seeded here, with the keys, and not in track_node, which collects
	 * the registrations of new keys for it.
	 */
	#seed_near(array: NodeArrayState, added: NodeRegistration[]): void {
		if (!this.#io) return;
		const seeded: Array<[NodeArrayState, string, boolean]> = [];
		for (const registration of added) {
			const index = array.index_of(registration.key);
			const owner = array.owners.get(registration.key);
			if (index === -1 || !owner || this.#nodes.get(owner) !== registration) continue;
			const beside_near = [array.keys[index - 1], array.keys[index + 1]].some((neighbor) => {
				const el = neighbor === undefined ? undefined : array.owners.get(neighbor);
				return !!el && !this.#unmeasured.has(el) && array.near.has(neighbor!);
			});
			if (!beside_near) continue;
			registration.near = true;
			seeded.push([array, registration.key, true]);
		}
		this.#write_near(seeded);
	}

	/** Withdraws an array's published state, when it unmounts. */
	release_array(array: NodeArrayState): void {
		this.#unpublish(array);
		array.path_str = null;
	}

	#unpublish(array: NodeArrayState): void {
		const path_str = array.path_str;
		if (path_str === null || this.#path_owners.get(path_str) !== array) return;
		this.#path_owners.delete(path_str);
		this.#array_indices.get(path_str)?.clear();
		this.edge_map.delete(path_str);
		this.#notify_path(path_str);
	}

	/** Writes the indexes of an array's near keys to the set of its path. */
	#publish_indices(array: NodeArrayState, notify_always = false): void {
		const path_str = array.path_str;
		if (path_str === null || this.#path_owners.get(path_str) !== array) return;
		const set = this.get_array_indices(path_str);
		const indices: number[] = [];
		for (const key of array.near) {
			const index = array.index_of(key);
			if (index !== -1) indices.push(index);
		}
		const same = indices.length === set.size && indices.every((index) => set.has(index));
		if (same) {
			if (notify_always) this.#notify_path(path_str);
			return;
		}
		set.clear();
		for (const index of indices) set.add(index);
		this.#notify_path(path_str);
	}

	/** Sets the near flags of items, notifying their nodes and gaps once per array. */
	#write_near(changes: Array<[NodeArrayState, string, boolean]>): void {
		const touched = new Map<NodeArrayState, string[]>();
		for (const [array, key, near] of changes) {
			if (near === array.near.has(key)) continue;
			if (near) array.near.add(key);
			else array.near.delete(key);
			let keys = touched.get(array);
			if (!keys) touched.set(array, (keys = []));
			keys.push(key);
		}
		for (const [array, keys] of touched) {
			this.#publish_indices(array);
			array.store.batch(() => {
				for (const key of keys) array.store.notify(key);
			});
		}
	}

	/**
	 * Attachment for node elements (Node.tsx and the empty-array
	 * placeholder), keyed by the item key. Nodes outside node arrays (no
	 * `array`) only get view classes.
	 */
	track_node(array: NodeArrayState | null, key: string) {
		return (el: HTMLElement) => {
			this.#observe();
			// A new element takes over the near flag of its key, e.g. when React
			// recreates it. A new key is near once measured.
			const near = !this.#io || (!!array && array.near.has(key));
			const registration = { array, key, near };
			this.#nodes.set(el, registration);
			this.#io?.observe(el);
			if (array) {
				if (this.#io && array.index_of(key) === -1) {
					const attached = this.#attached.get(array);
					if (attached) attached.push(registration);
					else this.#attached.set(array, [registration]);
				}
				array.owners.set(key, el);
				this.#released.get(array)?.delete(key);
			}
			if (this.#io || this.#view_io || array) this.#schedule_measure(el);
			return () => {
				this.#nodes.delete(el);
				this.#unmeasured.delete(el);
				this.#io?.unobserve(el);
				this.#view_io?.unobserve(el);
				if (array?.owners.get(key) !== el) return;
				array.owners.delete(key);
				// Cleared after the commit, unless a new element of the key takes it over
				let released = this.#released.get(array);
				if (!released) this.#released.set(array, (released = new Set()));
				released.add(key);
				this.#schedule_measure(null);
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
			// Right after the commit, as the ResizeObserver's first callback comes a frame later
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
	 * registry instance. Scopes the document-level scroll listener to this
	 * editor without any DOM traversal.
	 */
	has_array(el: Element): boolean {
		return this.#arrays.has(el);
	}

	/**
	 * Re-sync the edge state of arrays after the current commit (content
	 * changes alter scroll extents). Only arrays with near nodes matter; the
	 * others sync once one of their nodes comes near.
	 */
	sync_all_edge_states() {
		for (const [el, array] of this.#arrays) if (array.near.size) this.#schedule_measure(null, el);
	}

	/**
	 * Measures the new nodes and the arrays to sync once the current commit
	 * is done, together, so they share one layout instead of each forcing
	 * one. Runs in a microtask, before the next paint.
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
		const measured: Array<[HTMLElement, boolean, DOMRectReadOnly]> = [];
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
		const released: Array<[NodeArrayState, string, boolean]> = [];
		for (const [array, keys] of this.#released) {
			for (const key of keys) if (!array.owners.has(key)) released.push([array, key, false]);
		}
		this.#released.clear();
		this.#attached.clear();
		for (const [array_el, edge] of edges) this.#set_edge(array_el, edge);
		this.#write_near(released);
		this.#set_near(measured);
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
		// An array that turned at a breakpoint changes which arrays are active
		if (known && known !== axis) this.#reactivate?.();
		let first = true;
		let last = true;
		// Only use scroll metrics on axes where this array actually clips.
		// Wrapping or grid arrays often overflow harmlessly while overflow
		// stays visible, which is no scroll position.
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
		const previous = array.edge;
		if (previous?.first === edge.first && previous?.last === edge.last) return;
		array.edge = edge;
		const path_str = array.path_str;
		if (path_str === null || this.#path_owners.get(path_str) !== array) return;
		this.edge_map.set(path_str, edge);
		this.#notify_path(path_str);
	}

	#set_near(measured: Array<[HTMLElement, boolean, DOMRectReadOnly]>): void {
		const changes: Array<[NodeArrayState, string, boolean]> = [];
		for (const [el, near] of measured) {
			const registration = this.#nodes.get(el)!;
			const { array, key } = registration;
			registration.near = near;
			if (array?.owners.get(key) === el) changes.push([array, key, near]);
		}
		this.#write_near(changes);
		for (const [el, near, rect] of measured) this.#watch_view(el, near, rect);
	}

	#process_near(entries: IntersectionObserverEntry[]): void {
		// A callback can hold several entries of a target, of which the last counts
		const latest = new Map<HTMLElement, IntersectionObserverEntry>();
		for (const entry of entries) latest.set(entry.target as HTMLElement, entry);
		const changed: Array<[HTMLElement, boolean, DOMRectReadOnly]> = [];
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
		this.#set_near(changed);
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
 * Must be called during the Svedit component's render: it creates the
 * registry synchronously on first render (descendants read it while
 * rendering) and registers lifecycle effects on the component.
 *
 * @param svedit - Svedit context (session, editable)
 * @param inputs - The document, selection and editable flag of this
 *   render. The selection pins follow the selection and the document;
 *   the document and the editable flag alter array scroll extents without
 *   recreating array elements.
 */
export function useNodeVisibility(
	svedit: {
		session: MarksSource['session'] & {
			config?: { view_classes?: boolean; visibility_culling?: boolean };
		};
		visibility_registry?: VisibilityRegistryApi;
		dom_index: { array_at(path: DocumentPath): Element | null };
	},
	inputs: { doc: unknown; selection: Selection | null; editable: boolean }
): VisibilityRegistryApi {
	const [registry] = useState(() => {
		const registry = new VisibilityRegistry(svedit);
		registry.view_classes = svedit.session?.config?.view_classes !== false;
		registry.visibility_culling = svedit.session?.config?.visibility_culling !== false;
		return registry;
	});
	// Installed during render, not in the initializer: StrictMode runs the
	// initializer twice and keeps the first registry, so a side effect there
	// would leave the context pointing at the discarded one.
	if (svedit.visibility_registry !== registry) {
		// eslint-disable-next-line react-hooks/immutability -- installs the registry on the (mutable) context object
		svedit.visibility_registry = registry;
	}

	useEffect(() => {
		if (typeof window === 'undefined') return;
		registry.start();
		// The IntersectionObserver doesn't fire for scrolling inside nested
		// scroll containers, so array scrolls are caught in the capture phase
		// and coalesced into one frame.
		const pending: Set<Element> = new Set();
		let frame = 0;
		const flush = () => {
			frame = 0;
			for (const array_el of pending) if (array_el.isConnected) registry.sync_edge_state(array_el);
			pending.clear();
		};
		const on_scroll = (event: Event) => {
			const array_el = (event.target as Element | null)?.closest?.('[data-type="node_array"]');
			if (!array_el || !registry.has_array(array_el)) return;
			pending.add(array_el);
			frame ||= requestAnimationFrame(flush);
		};
		document.addEventListener('scroll', on_scroll, { capture: true, passive: true });
		return () => {
			document.removeEventListener('scroll', on_scroll, true);
			cancelAnimationFrame(frame);
			pending.clear();
			registry.stop();
		};
	}, [registry]);

	// The nodes and gaps a node selection marks are told as the session
	// changes, ahead of the render that writes the DOM selection
	const session = svedit.session;
	useEffect(() => {
		registry.sync_selection_marks();
		return session.subscribe?.(() => registry.sync_selection_marks());
	}, [registry, session]);

	// The nodes along the selection can change without the selection (e.g.
	// `session.doc = ...`). Pinned before paint, so the nodes re-render with
	// their names in the same frame.
	useLayoutEffect(() => {
		registry.pin_selection(inputs.selection, svedit.session);
		registry.activate_selection(inputs.selection, svedit.session, (path) =>
			svedit.dom_index.array_at(path)
		);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [registry, inputs.selection, inputs.doc]);

	// Content changes alter array scroll extents without recreating arrays
	useEffect(() => {
		if (typeof window === 'undefined') return;
		registry.sync_all_edge_states();
	}, [registry, inputs.doc, inputs.editable]);
	return registry;
}

export type VisibilityRegistryApi = {
	edge_map: Map<string, EdgeState>;
	pins: Store;
	get_array_indices(array_path_str: string): Set<number>;
	get_array_store(array_path_str: string): Store;
	is_pinned(key: string): boolean;
	endpoints: Store;
	is_selection_endpoint(array_id: string, key: string): boolean;
	endpoint_source(array_id: string, key: string): Subscribable;
	frames_store: Store;
	readonly selection_frames: string[];
	frame_selected(name: string): () => void;
	is_selected(key: string): boolean;
	holds_selection(key: string): boolean;
	caret_side(key: string): 'before' | 'after' | null;
	lifts_previous(previous: string, next: string): boolean;
	is_active(array_id: string): boolean;
	readonly has_active_array: boolean;
	active_source(array_id: string, top_level: boolean): Subscribable;
	force_active(array_ids: string[]): (() => void) | null;
	update_array(array: NodeArrayState, path_str: string, keys: readonly string[]): void;
	release_array(array: NodeArrayState): void;
	track_node(array: NodeArrayState | null, key: string): (el: HTMLElement) => () => void;
	track_array(array: NodeArrayState): (el: Element) => () => void;
};
