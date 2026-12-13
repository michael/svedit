import { untrack } from 'svelte';

/**
 * A value computed like a $derived, held in state that only changes when
 * the value changes by `equal`. Readers of a $derived are marked (and
 * checked) whenever its inputs change, even if it then comes out equal,
 * which adds up when the inputs are paths that every index shift changes.
 * Create during component initialization.
 */
export class Stable<T> {
	#current: T = $state.raw()!;

	constructor(compute: () => T, equal: (a: T, b: T) => boolean = Object.is) {
		this.#current = untrack(compute);
		$effect.pre(() => {
			const next = compute();
			untrack(() => {
				if (!equal(this.#current, next)) this.#current = next;
			});
		});
	}

	get current(): T {
		return this.#current;
	}
}
