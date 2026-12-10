import { useMemo, useRef } from 'react';
import { useSveditContext } from './context.js';
import { useSnapshot, shallow_equal } from './reactive.js';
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
	// Session changes that touch none of them skip this component without
	// running its selector, so typing in one text wakes only its readers.
	const read_keys = useRef<Set<string> | null>(null);
	const session_source = useMemo<Subscribable>(
		() => ({
			subscribe: (listener: Listener) =>
				session.subscribe((changed_keys) => {
					const keys = read_keys.current;
					// A selector that read no key may depend on untracked state
					if (keys && keys.size > 0 && !changed_keys.some((key) => keys.has(key))) return;
					listener(changed_keys);
				})
		}),
		[session]
	);
	const stores = useMemo(() => [context, session_source], [context, session_source]);
	return useSnapshot(
		stores,
		() => {
			const { value, keys } = session.store.collect(() => selector(context));
			read_keys.current = keys;
			return value;
		},
		is_equal
	);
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
