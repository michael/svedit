/**
 * Where the DOM and the document meet.
 *
 * No element carries its path: a path holds indexes, and an index changes
 * for every node after an insert, so a path written into the DOM has to be
 * rewritten below every insert. Instead each element of the editor (node,
 * node array, text or custom property, node gap) registers here with a
 * function that computes its path when asked, and under a slot built from
 * its name, which no insert elsewhere changes (see `node_key_of`).
 *
 * - From the DOM to the document: `path_of(element)` and `gap_of(element)`.
 * - From the document to the DOM: `node_at(path)`, `array_at(path)`,
 *   `property_at(path)`, `gap_at(array_path, offset)`, `element_at(path)`.
 *
 * One index per editor; the framework bindings create it and register their
 * elements as they mount.
 */

import { array_id_of, node_key_at, node_key_of } from './utils.js';
import type { DocumentPath, NameSource } from './types.js';

type PathEntry = {
	kind: 'node' | 'node_array' | 'text' | 'property';
	path: () => DocumentPath;
};
type GapEntry = {
	kind: 'gap';
	/** The path of the gap's node array. */
	path: () => DocumentPath;
	offset: () => number;
};
type Entry = PathEntry | GapEntry;

/** A node gap's place in the document: its node array and the offset in it. */
export type GapPosition = { path: DocumentPath; offset: number };

// Elements of every editor on the page; an element belongs to one editor
const entries = new WeakMap<Element, Entry>();

// The index of each editor, by its canvas element
const indexes = new WeakMap<Element, DomIndex>();

/** The index of the editor whose canvas element this is. */
export function dom_index_of(canvas_el: Element | null | undefined): DomIndex | undefined {
	return canvas_el ? indexes.get(canvas_el) : undefined;
}

// Separates the parts of a slot. A control character: no name contains it.
const SEPARATOR = '\u0000';

/**
 * The path of the node, node array, text or custom property an element is
 * or lies inside, null outside every editor. Computed when called, from the
 * paths of the latest render.
 */
export function path_of(element: Element | null | undefined): DocumentPath | null {
	for (let el = element; el; el = el.parentElement) {
		const entry = entries.get(el);
		if (entry && entry.kind !== 'gap') return entry.path();
	}
	return null;
}

/** The path of exactly this element, null when it is not registered as `kind`. */
export function own_path_of(
	element: Element | null | undefined,
	kind?: PathEntry['kind']
): DocumentPath | null {
	const entry = element ? entries.get(element) : undefined;
	if (!entry || entry.kind === 'gap' || (kind && entry.kind !== kind)) return null;
	return entry.path();
}

/** The node gap an element is or lies inside, null when it is in none. */
export function gap_of(element: Element | null | undefined): GapPosition | null {
	for (let el = element; el; el = el.parentElement) {
		const entry = entries.get(el);
		if (!entry) continue;
		if (entry.kind !== 'gap') return null;
		return { path: entry.path(), offset: entry.offset() };
	}
	return null;
}

/** The registered gap element an element is or lies inside. */
export function gap_element_of(element: Element | null | undefined): HTMLElement | null {
	for (let el = element; el; el = el.parentElement) {
		const entry = entries.get(el);
		if (!entry) continue;
		return entry.kind === 'gap' ? (el as HTMLElement) : null;
	}
	return null;
}

export class DomIndex {
	#source: () => NameSource;
	#slots = new Map<string, HTMLElement>();
	#checking = new Set<string>();
	#canvas: Element | null = null;
	// The elements this editor registered, to tell them from a nested editor's
	#own = new WeakSet<Element>();

	/** @param source - Returns the session the editor renders now; an editor can be handed another */
	constructor(source: () => NameSource) {
		this.#source = source;
	}

	/**
	 * Makes the index the one of the editor with this canvas element, for the
	 * selection mapping in `dom_selection.ts`. Returns the function that
	 * undoes it.
	 */
	attach(canvas_el: Element): () => void {
		indexes.set(canvas_el, this);
		this.#canvas = canvas_el;
		return () => {
			if (indexes.get(canvas_el) === this) indexes.delete(canvas_el);
			if (this.#canvas === canvas_el) this.#canvas = null;
		};
	}

	/**
	 * `path_of` for this editor alone: null for an element outside its canvas,
	 * and an element of an editor nested in this one reads as the node of this
	 * editor that holds it.
	 */
	path_of(element: Element | null | undefined): DocumentPath | null {
		if (!element || !this.#canvas?.contains(element)) return null;
		for (let el: Element | null = element; el && el !== this.#canvas; el = el.parentElement) {
			const entry = this.#own.has(el) ? entries.get(el) : undefined;
			if (entry && entry.kind !== 'gap') return entry.path();
		}
		return null;
	}

	// A path that no longer resolves has no element
	#find(slot: () => string): HTMLElement | null {
		try {
			return this.#slots.get(slot()) ?? null;
		} catch {
			return null;
		}
	}

	#register(el: HTMLElement, slot: string, entry: Entry): () => void {
		const claimed = this.#slots.get(slot);
		if (claimed && claimed !== el) this.#check_duplicate(slot);
		this.#slots.set(slot, el);
		entries.set(el, entry);
		this.#own.add(el);
		return () => {
			if (entries.get(el) === entry) entries.delete(el);
			if (this.#slots.get(slot) === el) this.#slots.delete(slot);
		};
	}

	// A framework mounts the element that replaces another before it removes the
	// old one, so a second claim is judged once the update is over: two
	// connected elements for one slot then mean one path rendered twice.
	#check_duplicate(slot: string): void {
		if (this.#checking.has(slot)) return;
		this.#checking.add(slot);
		const previous = this.#slots.get(slot)!;
		queueMicrotask(() => {
			this.#checking.delete(slot);
			const current = this.#slots.get(slot);
			if (!current || current === previous) return;
			if (!previous.isConnected || !current.isConnected) return;
			if (entries.get(previous) === undefined) return;
			console.warn(
				`[svedit] "${slot.split(SEPARATOR).slice(1).join(' ')}" is rendered more than once. Each path may be rendered once per editor. To show the same content in two places (a nav in the header and the footer), reference the node from both places instead of rendering one path twice.`
			);
		});
	}

	/**
	 * Registers a node element under its name (see `node_key_of`). Returns the
	 * function that removes it.
	 */
	register_node(el: HTMLElement, name: string, path: () => DocumentPath): () => void {
		return this.#register(el, `node${SEPARATOR}${name}`, { kind: 'node', path });
	}

	/** Registers the placeholder of an empty node array; its path is the array's first slot. */
	register_placeholder(el: HTMLElement, array_id: string, path: () => DocumentPath): () => void {
		return this.#register(el, `placeholder${SEPARATOR}${array_id}`, { kind: 'node', path });
	}

	/** Registers a node array element under its id (see `array_id_of`). */
	register_array(el: HTMLElement, array_id: string, path: () => DocumentPath): () => void {
		return this.#register(el, `node_array${SEPARATOR}${array_id}`, { kind: 'node_array', path });
	}

	/** Registers a text or custom property element under its node's name and its own. */
	register_property(
		el: HTMLElement,
		kind: 'text' | 'property',
		owner_name: string,
		property: string,
		path: () => DocumentPath
	): () => void {
		return this.#register(el, `property${SEPARATOR}${owner_name}${SEPARATOR}${property}`, {
			kind,
			path
		});
	}

	/**
	 * Registers a node gap element. `next_name` is the name of the node after
	 * the gap, or an empty string for the gap at the end of the array and for
	 * the one of an empty array. `path` is the path of the node array.
	 */
	register_gap(
		el: HTMLElement,
		array_id: string,
		next_name: string,
		path: () => DocumentPath,
		offset: () => number
	): () => void {
		return this.#register(el, `gap${SEPARATOR}${array_id}${SEPARATOR}${next_name}`, {
			kind: 'gap',
			path,
			offset
		});
	}

	/**
	 * Registers the marker drawn for a gap, so a position inside the marker
	 * (the node caret and the gap's tools render there) reads as the gap's.
	 * `gap_at` finds the gap, never its marker.
	 */
	register_marker(el: HTMLElement, path: () => DocumentPath, offset: () => number): () => void {
		const entry: Entry = { kind: 'gap', path, offset };
		entries.set(el, entry);
		this.#own.add(el);
		return () => {
			if (entries.get(el) === entry) entries.delete(el);
		};
	}

	/** The element of the node at `path`. */
	node_at(path: DocumentPath): HTMLElement | null {
		return this.#find(() => `node${SEPARATOR}${node_key_of(this.#source(), path)}`);
	}

	/** The placeholder element of the empty node array at `path`. */
	placeholder_at(path: DocumentPath): HTMLElement | null {
		return this.#find(() => `placeholder${SEPARATOR}${array_id_of(this.#source(), path)}`);
	}

	/** The element of the node array at `path`. */
	array_at(path: DocumentPath): HTMLElement | null {
		return this.#find(() => `node_array${SEPARATOR}${array_id_of(this.#source(), path)}`);
	}

	/** The element of the text or custom property at `path`. */
	property_at(path: DocumentPath): HTMLElement | null {
		if (path.length < 2) return null;
		return this.#find(() => {
			const owner = node_key_of(this.#source(), path.slice(0, -1));
			return `property${SEPARATOR}${owner}${SEPARATOR}${path[path.length - 1]}`;
		});
	}

	/** The element of the gap at `offset` of the node array at `path`. */
	gap_at(path: DocumentPath, offset: number): HTMLElement | null {
		return this.#find(() => {
			const next = node_key_at(this.#source(), path, offset) ?? '';
			return `gap${SEPARATOR}${array_id_of(this.#source(), path)}${SEPARATOR}${next}`;
		});
	}

	/**
	 * The element rendering the node, node array, text or custom property at
	 * `path`, null when nothing renders it.
	 */
	element_at(path: DocumentPath): HTMLElement | null {
		if (path.length === 0) return null;
		if (path.length === 1 || typeof path[path.length - 1] === 'number') return this.node_at(path);
		return this.property_at(path) ?? this.array_at(path) ?? this.node_at(path);
	}
}
