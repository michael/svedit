import { useMemo } from 'react';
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
	// the document.
	const keyed = useMemo(() => new KeyedSubscription(session.store), [session]);
	const session_source = useMemo<Subscribable>(
		() => ({ subscribe: (listener: Listener) => keyed.subscribe(listener) }),
		[keyed]
	);
	const stores = useMemo(() => [context, session_source], [context, session_source]);
	return useSnapshot(
		stores,
		() => {
			const { value, keys } = session.store.collect(() => selector(context));
			keyed.set_keys(keys);
			return value;
		},
		is_equal
	);
}

/**
 * One component's subscription to the session keys its selector read last.
 * The keys may change on every run; the subscription follows them while a
 * listener is attached. A selector that read no key may depend on untracked
 * state, so it is woken by every change.
 */
class KeyedSubscription {
	#store: Store;
	#keys: Set<string> | null = null;
	#listener: Listener | null = null;
	// The keys subscribed to, or 'all' for every change
	#subscribed: Set<string> | 'all' | null = null;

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
		this.#keys = keys;
		if (this.#listener) this.#sync();
	}

	#sync(): void {
		const keys = this.#keys;
		const next: Set<string> | 'all' | null = !this.#listener
			? null
			: !keys || keys.size === 0
				? 'all'
				: keys;
		const previous = this.#subscribed;
		if (previous === next) return;
		const store = this.#store;
		if (previous === 'all') store.unsubscribe(this.#deliver);
		else if (previous) {
			for (const key of previous) {
				if (next === 'all' || !next?.has(key)) store.unsubscribe_key(key, this.#deliver);
			}
		}
		if (next === 'all') store.subscribe(this.#deliver);
		else if (next) {
			for (const key of next) {
				if (previous === 'all' || !previous?.has(key)) store.subscribe_key(key, this.#deliver);
			}
		}
		this.#subscribed = next;
	}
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
