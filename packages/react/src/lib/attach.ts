import { useMemo, useRef } from 'react';
import type { RefCallback, RefObject } from 'react';

/**
 * An attachment runs when an element is mounted and returns an optional
 * cleanup that runs when the element is unmounted or re-attached.
 */
export type Attachment = (el: HTMLElement) => (() => void) | void;

/**
 * Element attachment hook, Svedit's equivalent of Svelte's `{@attach}`.
 *
 * Returns a ref callback for the element. The attachment re-runs
 * (cleanup, then attach) whenever `key` changes between renders or React
 * recreates the element; a new `attach` closure with an unchanged key is
 * ignored, so callers can safely create the closure inline in render.
 *
 * Attachments follow the DOM's actual lifecycle: React 19 calls the
 * returned cleanup when the element is removed — including DOM recreation
 * without a document change (e.g. dev-mode HMR component swaps), which a
 * document-driven reconciliation pass would miss.
 *
 * `consumer_ref` is a ref the component's consumer passed for the same
 * element; it receives the element too.
 */
export function useAttach(
	key: string,
	attach: Attachment,
	consumer_ref?: unknown
): RefCallback<HTMLElement> {
	const attach_ref = useRef(attach);
	// eslint-disable-next-line react-hooks/refs -- the ref callback must call the latest attach closure
	attach_ref.current = attach;
	// Read when the element attaches: an inline ref is a new function on every
	// render and must not attach the element again
	const consumer = useRef(consumer_ref);
	// eslint-disable-next-line react-hooks/refs -- as above
	consumer.current = consumer_ref;
	return useMemo<RefCallback<HTMLElement>>(
		() => (el) => {
			// `key` is the memo trigger: a new ref callback identity makes React
			// run the cleanup and re-attach.
			void key;
			if (!el) return;
			const cleanup = attach_ref.current(el);
			const release = set_ref(consumer.current, el);
			return () => {
				if (typeof cleanup === 'function') cleanup();
				release();
			};
		},
		[key]
	);
}

/**
 * Hands the element to a ref a consumer passed to a component that needs the
 * element's ref for itself. Returns what takes it back.
 */
function set_ref(ref: unknown, el: HTMLElement): () => void {
	if (typeof ref === 'function') {
		const cleanup = (ref as RefCallback<HTMLElement>)(el);
		return typeof cleanup === 'function' ? cleanup : () => void ref(null);
	}
	if (ref && typeof ref === 'object' && 'current' in ref) {
		(ref as { current: HTMLElement | null }).current = el;
		return () => {
			(ref as { current: HTMLElement | null }).current = null;
		};
	}
	return () => {};
}

/**
 * A ref holding the value of the latest render, for functions that are
 * called long after the render that created them (e.g. the path function an
 * element registers with the DomIndex).
 */
export function useLatest<T>(value: T): RefObject<T> {
	const ref = useRef(value);
	// eslint-disable-next-line react-hooks/refs -- kept current during render, read outside of it
	ref.current = value;
	return ref;
}
