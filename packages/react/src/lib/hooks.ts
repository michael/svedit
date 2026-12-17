import { useRef } from 'react';
import { useSveditContext } from './context.js';
import { useSnapshot, shallow_equal } from './reactive.js';
import type { Store } from '@svedit/core';
import type {
	DocumentPath,
	DocumentSchema,
	Listener,
	Subscribable,
	SveditContext
} from './types.js';

/**
 * Reads a value derived from the editor context and re-renders the
 * component only when that value changes. Subscribes to both the session
 * (document, selection, history, commands) and the context's own state
 * (editable, canvas focus, composition). The React equivalent of reading
 * `$derived` state from Svedit's context.
 *
 * Use `shallow_equal` as `is_equal` when the selector returns a fresh
 * object or array per call.
 *
 * @example
 * const editable = useSvedit((ctx) => ctx.editable);
 * const node = useSvedit((ctx) => ctx.session.get(path));
 */
export function useSvedit<T, S extends DocumentSchema = DocumentSchema>(
	selector: (context: SveditContext<S>) => T,
	is_equal: (a: T, b: T) => boolean = Object.is
): T {
	const context = useSveditContext<S>();
	const session = context.session;
	// The session keys the selector read on its last run (see Store.collect).
	// The component subscribes to those keys only, so a change that touches
	// none of them wakes no listener of it at all: typing in one text or
	// moving the caret wakes only the readers of what changed, however large
	// the document. Kept with the store list in one ref: a document renders
	// thousands of these, so every hook and object counts.
	const ref = useRef<{
		context: SveditContext<S>;
		session: unknown;
		stores: Subscribable[];
	} | null>(null);
	/* eslint-disable react-hooks/refs -- identity cache for the subscription */
	let state = ref.current;
	if (state === null || state.context !== context || state.session !== session) {
		state = ref.current = {
			context,
			session,
			stores: [context, new KeyedSubscription(session.store)]
		};
	}
	const stores = state.stores;
	const keyed = stores[1] as KeyedSubscription;
	return useSnapshot(
		stores,
		() => {
			const { value, keys } = session.store.collect(() => selector(context));
			keyed.set_keys(keys);
			return value;
		},
		is_equal
	);
	/* eslint-enable react-hooks/refs */
}

/**
 * One component's subscription to the session keys its selector read last.
 * The keys may change on every run; the subscription follows them while a
 * listener is attached. A selector that read no key may depend on untracked
 * state, so it is woken by every change.
 */
class KeyedSubscription implements Subscribable {
	#store: Store;
	#keys: KeySet | null = null;
	#listener: Listener | null = null;
	// The keys subscribed to, or 'all' for every change
	#subscribed: KeySet | 'all' | null = null;

	constructor(store: Store) {
		this.#store = store;
	}

	// One function for every key, so a flush that changed several of them
	// wakes the component once (see Store.subscribe_key)
	#deliver = (changed_keys: readonly string[]) => this.#listener?.(changed_keys);

	subscribe(listener: Listener): () => void {
		this.#listener = listener;
		this.#sync();
		return () => {
			this.#listener = null;
			this.#sync();
		};
	}

	set_keys(keys: Set<string>): void {
		// Most runs read the keys of the run before: keep those, and the subscription
		const previous = this.#keys;
		if (previous && same_keys(previous, keys)) return;
		this.#keys = keys.size <= SMALL_KEY_SET ? [...keys] : keys;
		if (this.#listener) this.#sync();
	}

	#sync(): void {
		const keys = this.#keys;
		const next: KeySet | 'all' | null = !this.#listener
			? null
			: !keys || key_count(keys) === 0
				? 'all'
				: keys;
		const previous = this.#subscribed;
		if (previous === next) return;
		const store = this.#store;
		if (previous === 'all') store.unsubscribe(this.#deliver);
		else if (previous) {
			for (const key of previous) {
				if (next === 'all' || !next || !has_key(next, key))
					store.unsubscribe_key(key, this.#deliver);
			}
		}
		if (next === 'all') store.subscribe(this.#deliver);
		else if (next) {
			for (const key of next) {
				if (previous === 'all' || !previous || !has_key(previous, key))
					store.subscribe_key(key, this.#deliver);
			}
		}
		this.#subscribed = next;
	}
}

/**
 * The keys one selector read. Most selectors read a handful, which an array
 * holds in a fraction of a set's memory; a document renders thousands of
 * these. A selector that read many (a node array reads every child's type)
 * keeps the set it was collected into.
 */
type KeySet = readonly string[] | Set<string>;
const SMALL_KEY_SET = 12;

const key_count = (keys: KeySet) =>
	Array.isArray(keys) ? keys.length : (keys as Set<string>).size;

const has_key = (keys: KeySet, key: string) =>
	Array.isArray(keys) ? keys.includes(key) : (keys as Set<string>).has(key);

function same_keys(a: KeySet, b: Set<string>): boolean {
	if (key_count(a) !== b.size) return false;
	for (const key of a) if (!b.has(key)) return false;
	return true;
}

/**
 * Reads the node (or property value) at `path` and re-renders when it
 * changes. Values are copy-on-write, so an unchanged node keeps its
 * reference and the component stays put.
 *
 * @example
 * const node = useNode<Nodes['story']>(path);
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useNode<T = any>(path: DocumentPath | string): T {
	return useSvedit((context) => context.session.get<T>(path));
}

export { shallow_equal };
