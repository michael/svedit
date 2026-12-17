import { useRef, useSyncExternalStore } from 'react';
import { shallow_equal } from '@svedit/core';
import type { Listener, Subscribable } from '@svedit/core';

// The store primitives live in the @svedit/core package; this module adds the
// React hooks that subscribe to them.
export { Store, derived, shallow_equal } from '@svedit/core';
export type { Listener, Subscribable } from '@svedit/core';

/**
 * Subscribes `listener` to every store. One store, the common case, needs
 * no wrapper around its own unsubscribe.
 */
function subscribe_all(stores: Subscribable[], listener: Listener): () => void {
	if (stores.length === 1) return stores[0].subscribe(listener);
	const unsubscribes = stores.map((store) => store.subscribe(listener));
	return () => {
		for (const unsubscribe of unsubscribes) unsubscribe();
	};
}

/**
 * What one useSnapshot call keeps between renders, in a single ref: a
 * document renders thousands of them, so every hook and object counts.
 */
type SnapshotState<T> = {
	// The stores subscribed to. An inline `[a, b]` argument with the same
	// members keeps the previous array, so it doesn't resubscribe on every render.
	stores: Subscribable[];
	// Replaced with the stores, which makes useSyncExternalStore resubscribe
	subscribe: (listener: Listener) => () => void;
	has_value: boolean;
	// Only read once has_value is true
	value: T;
};

/**
 * Subscribes a component to one or more stores and returns `get_snapshot()`.
 * The component re-renders only when the snapshot changes according to
 * `is_equal` (defaults to `Object.is`); the previous snapshot is returned
 * otherwise, so selectors may return fresh objects as long as `is_equal`
 * knows how to compare them.
 */
export function useSnapshot<T>(
	stores: Subscribable[],
	get_snapshot: () => T,
	is_equal: (a: T, b: T) => boolean = Object.is
): T {
	const ref = useRef<SnapshotState<T> | null>(null);
	/* eslint-disable react-hooks/refs, react-hooks/immutability -- one mutable holder for the subscription list and the snapshot cache, read and written during render by design */
	let state = ref.current;
	if (state === null) {
		state = ref.current = {
			stores,
			subscribe: (listener) => subscribe_all(stores, listener),
			has_value: false,
			value: undefined as T
		};
	} else if (state.stores !== stores && !shallow_equal(state.stores, stores)) {
		state.stores = stores;
		state.subscribe = (listener) => subscribe_all(stores, listener);
	}
	const current = state;
	const get = () => {
		const next = get_snapshot();
		if (current.has_value && is_equal(current.value, next)) return current.value;
		// A snapshot that differs from the cached one must at least equal the
		// next call's result, or React's consistency check after every commit
		// sees a new value each time and re-renders until "Maximum update
		// depth exceeded". Catch it here with a message that names the cause:
		// a selector that builds a fresh array or object per call must be
		// paired with an `is_equal` that compares its contents (shallow_equal
		// for one level; nested arrays need a key such as serialize_path()).
		if (!is_equal(next, get_snapshot())) {
			throw new Error(
				'useSnapshot: the selector returns a value that is never equal to itself. Return stable references (session values are copy-on-write) or pass an is_equal that compares the returned value by content.'
			);
		}
		current.has_value = true;
		current.value = next;
		return next;
	};
	return useSyncExternalStore(current.subscribe, get, get);
	/* eslint-enable react-hooks/refs, react-hooks/immutability */
}

/**
 * Subscribes a component to a store and returns its version, so the
 * component re-renders on every change.
 */
export function useVersion(store: Subscribable & { version: number }): number {
	return useSyncExternalStore(
		store.subscribe,
		() => store.version,
		() => store.version
	);
}
