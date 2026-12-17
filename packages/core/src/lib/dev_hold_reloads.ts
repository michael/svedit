/**
 * Keeps unsaved edits safe from code updates in `vite dev`.
 *
 * Saving a code file makes Vite remount the page or reload it, and an open
 * editor loses its document. While a mounted session has edits, these updates
 * are held and an "Updated · Reload" button appears instead. Stylesheet
 * updates still apply. Sessions without edits hot reload as usual. A session
 * opts out with `hold_dev_reloads: false` in its config.
 *
 * Vite has no API to cancel an update or reload (vitejs/vite#5763). This relies
 * on its client awaiting these listeners and reading the payload after them,
 * which holds for Vite 6 to 8:
 * - vite:beforeUpdate: entries removed from payload.updates are not applied
 * - vite:beforePrune: an emptied payload.paths keeps what the held page still uses
 * - vite:beforeFullReload: Vite only reloads when payload.path is empty or names
 *   this page, so pointing it at another .html file skips the reload
 * - vite:ws:disconnect: Vite waits for the listeners before it polls for the
 *   restarted server and reloads, so a promise that never settles holds it
 *
 * Compile errors keep Vite's overlay. The overlay is only closed when an update
 * arrives while holding, because Vite reloads a page that shows it on the next
 * update.
 *
 * import.meta.hot is undefined in production builds, so all of this is dropped
 * there. This module lives in the core package, which is compiled with tsc and
 * keeps import.meta.hot as written, so the Svelte, React and Vue editors share it
 * and a consuming app's dev server provides the hot context.
 */
import type { SessionConfig } from './types.js';

/** The part of Vite's hot context this module uses */
export type HotContext = {
	// Payloads are Vite's, typed loosely so core needs no Vite types
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	on(event: string, callback: (payload: any) => unknown): void;
};

/** The part of a session the hold reads: whether it has edits, and its opt-out */
export type HeldSession = {
	readonly history: readonly unknown[];
	readonly config?: SessionConfig;
};

type HotUpdate = { path: string };

export const held_button_id = 'svedit-reload-held';

function is_style(path: string) {
	return /\.(css|scss|sass|less|styl|stylus|pcss|postcss)(?:$|\?)/.test(path);
}

// Vite reloads a page that shows its error overlay on the next update
function close_error_overlay() {
	for (const overlay of document.querySelectorAll('vite-error-overlay')) {
		const closable = overlay as Element & { close?: () => void };
		if (typeof closable.close === 'function') closable.close();
		else overlay.remove();
	}
}

/**
 * Creates a hold on one hot context. Each call to `register` counts, so a
 * session rendered by two editors stays protected until both release it.
 * Returns the cleanup, or undefined when there is nothing to hold (no hot
 * context, or no document, as during server rendering).
 */
export function create_reload_hold(hot: HotContext | undefined) {
	const registrations = new Map<HeldSession, number>();
	let listening = false;
	// Once an update was skipped the page runs outdated code, so later updates are held too
	let stale = false;

	function holds() {
		if (stale) return true;
		for (const session of registrations.keys()) {
			if (session.config?.hold_dev_reloads === false) continue;
			if (session.history.length > 0) return true;
		}
		return false;
	}

	function hold() {
		stale = true;
		if (document.getElementById(held_button_id)) return;
		const button = document.createElement('button');
		button.id = held_button_id;
		button.type = 'button';
		button.textContent = 'Updated · Reload';
		button.style.cssText = 'position:fixed;top:12px;left:50%;translate:-50% 0;z-index:2147483000';
		button.addEventListener('click', () => location.reload());
		document.body.append(button);
	}

	function listen(hot: HotContext) {
		hot.on('vite:beforeUpdate', (payload: { updates: HotUpdate[] }) => {
			if (!holds()) return;
			const styles = payload.updates.filter((update) => is_style(update.path));
			if (styles.length < payload.updates.length) hold();
			payload.updates.splice(0, payload.updates.length, ...styles);
			close_error_overlay();
		});
		hot.on('vite:beforePrune', (payload: { paths: string[] }) => {
			if (holds()) payload.paths.length = 0;
		});
		hot.on('vite:beforeFullReload', (payload: { path?: string }) => {
			if (!holds()) return;
			hold();
			payload.path = '/__svedit_held__.html';
		});
		hot.on('vite:ws:disconnect', () => {
			if (!holds()) return;
			hold();
			return new Promise(() => {});
		});
	}

	function register(session: HeldSession): (() => void) | undefined {
		if (!hot || typeof document === 'undefined') return undefined;
		registrations.set(session, (registrations.get(session) ?? 0) + 1);
		if (!listening) {
			listening = true;
			listen(hot);
		}
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const count = (registrations.get(session) ?? 1) - 1;
			if (count > 0) registrations.set(session, count);
			else registrations.delete(session);
		};
	}

	return { register, holds };
}

/** Whether this runs in `vite dev`, where the editors warn about markup they can only work around. */
export function is_vite_dev(): boolean {
	return !!import.meta.hot;
}

let default_hold: ReturnType<typeof create_reload_hold> | undefined;

/**
 * Holds code updates and reloads in `vite dev` while the session has edits.
 * The editors call this on mount; apps don't need to. Returns the cleanup.
 */
export function hold_dev_reloads(session: HeldSession): (() => void) | undefined {
	default_hold ??= create_reload_hold(import.meta.hot);
	return default_hold.register(session);
}
