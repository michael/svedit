import type { Tracker } from '@svedit/core';

/** One Svelte signal, bumped whenever its key changes. */
class Signal {
	version = $state(0);
	// Bookkeeping only: the next version comes from here, so bumping the
	// signal does not read it (see create_tracker)
	count = 0;
}

/**
 * Creates a signal inside a derived. Svelte doesn't record a read of state
 * created by the reaction that is reading it, and a key's signal is created
 * on its first read, usually inside the effect or template that reads it.
 * Created while this derived runs, the signal belongs to the derived's run,
 * so the reaction that asked for it subscribes to it.
 */
class SignalFactory {
	signal = $derived(new Signal());
}

/**
 * Bridges the @svedit/core store to Svelte's reactivity: one signal per
 * tracked key. `track(key)` reads the key's signal, so a `$derived`,
 * `$effect` or template that reads `session.get(path)` depends on exactly
 * the keys of the nodes along the path; `trigger(keys)` bumps the signals of
 * the keys that changed. A key's signal is created on its first read; keys
 * nobody read have no signal, and triggering them costs nothing.
 *
 * `trigger` must only write: an effect that writes session state must not
 * also become a subscriber of that state (which would loop with
 * effect_update_depth_exceeded).
 */
export function create_tracker(): Tracker {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- the signals are the reactivity
	const signals = new Map<string, Signal>();
	return {
		track(key) {
			let signal = signals.get(key);
			if (!signal) signals.set(key, (signal = new SignalFactory().signal));
			void signal.version;
		},
		trigger(keys) {
			for (const key of keys) {
				const signal = signals.get(key);
				if (signal) signal.version = ++signal.count;
			}
		}
	};
}
