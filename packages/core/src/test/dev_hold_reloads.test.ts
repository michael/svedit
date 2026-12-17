import { describe, it, expect, afterEach } from 'vitest';
import create_test_session from './create_test_session.js';
import { create_reload_hold, held_button_id } from '../lib/dev_hold_reloads.js';
import type { HotContext } from '../lib/dev_hold_reloads.js';

// Records the listeners the hold registers, so tests can fire Vite's events
function create_fake_hot() {
	const listeners = new Map<string, Array<(payload: any) => unknown>>();
	const hot: HotContext = {
		on(event, callback) {
			listeners.set(event, [...(listeners.get(event) ?? []), callback]);
		}
	};
	function fire(event: string, payload?: unknown) {
		return (listeners.get(event) ?? []).map((callback) => callback(payload));
	}
	return { hot, listeners, fire };
}

function edited_session(config_overrides: Record<string, unknown> = {}) {
	const session = create_test_session();
	if (Object.keys(config_overrides).length > 0) {
		session.config = { ...session.config, ...config_overrides };
	}
	const tr = session.tr;
	tr.set(['button_1', 'content'], { content: 'Edited', marks: [], annotations: [] });
	session.apply(tr);
	return session;
}

function update_payload() {
	return {
		type: 'update',
		updates: [
			{ type: 'js-update', path: '/src/A.svelte' },
			{ type: 'js-update', path: '/src/A.svelte?svelte&type=style&lang.css' },
			{ type: 'css-update', path: '/src/app.css' },
			{ type: 'js-update', path: '/src/B.vue?vue&type=style&index=0&lang.css' },
			{ type: 'js-update', path: '/src/C.tsx' }
		]
	};
}

function held_buttons() {
	return document.querySelectorAll(`#${held_button_id}`);
}

const pending = Symbol('pending');

async function settles(value: unknown) {
	const timeout = new Promise((resolve) => setTimeout(() => resolve(pending), 20));
	return (await Promise.race([value, timeout])) !== pending;
}

afterEach(() => {
	for (const button of held_buttons()) button.remove();
	for (const overlay of document.querySelectorAll('vite-error-overlay')) overlay.remove();
});

describe('hold_dev_reloads', () => {
	it('does nothing without a hot context', () => {
		const { register } = create_reload_hold(undefined);
		expect(register(edited_session())).toBeUndefined();
	});

	it('leaves updates alone while no session has edits', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(create_test_session());
		const payload = update_payload();
		fire('vite:beforeUpdate', payload);
		expect(payload.updates).toHaveLength(5);
		const reload = { type: 'full-reload', path: '*' };
		fire('vite:beforeFullReload', reload);
		expect(reload.path).toBe('*');
		const [result] = fire('vite:ws:disconnect', { webSocket: null });
		expect(result).toBeUndefined();
		expect(held_buttons()).toHaveLength(0);
	});

	it('lets style updates through and holds the rest while a session has edits', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		const payload = update_payload();
		fire('vite:beforeUpdate', payload);
		expect(payload.updates.map((update) => update.path)).toEqual([
			'/src/A.svelte?svelte&type=style&lang.css',
			'/src/app.css',
			'/src/B.vue?vue&type=style&index=0&lang.css'
		]);
		expect(held_buttons()).toHaveLength(1);
		fire('vite:beforeUpdate', update_payload());
		expect(held_buttons()).toHaveLength(1);
	});

	it('does not show the button for a style-only update', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		const payload = { updates: [{ type: 'css-update', path: '/src/app.css' }] };
		fire('vite:beforeUpdate', payload);
		expect(payload.updates).toHaveLength(1);
		expect(held_buttons()).toHaveLength(0);
	});

	it('holds a full reload by pointing it at another page', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		const reload = { type: 'full-reload', path: '*' };
		fire('vite:beforeFullReload', reload);
		expect(reload.path).toMatch(/\.html$/);
		expect(reload.path).not.toBe(location.pathname);
		expect(held_buttons()).toHaveLength(1);
	});

	it('keeps what the held page uses from being pruned', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		const prune = { type: 'prune', paths: ['/src/x.css'] };
		fire('vite:beforePrune', prune);
		expect(prune.paths).toEqual([]);
	});

	it('holds the reload after a server restart', async () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		const [result] = fire('vite:ws:disconnect', { webSocket: null });
		expect(result).toBeInstanceOf(Promise);
		expect(await settles(result)).toBe(false);
		expect(held_buttons()).toHaveLength(1);
	});

	it('closes the error overlay when an update arrives while holding', () => {
		const { hot, fire } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		// Vite's client defines the overlay element in the test browser too
		const ErrorOverlay = customElements.get('vite-error-overlay');
		expect(ErrorOverlay).toBeDefined();
		const overlay = new ErrorOverlay!({
			message: 'Broken',
			stack: '',
			frame: ''
		}) as HTMLElement & {
			close: () => void;
		};
		const close = overlay.close.bind(overlay);
		let closed = 0;
		overlay.close = () => {
			closed++;
			close();
		};
		document.body.append(overlay);
		fire('vite:beforeUpdate', update_payload());
		expect(closed).toBe(1);
		expect(document.querySelector('vite-error-overlay')).toBeNull();
	});

	it('keeps the error overlay when an error is reported', () => {
		const { hot, listeners } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		expect(listeners.has('vite:error')).toBe(false);
	});

	it('keeps holding once an update was held, after the session is released', () => {
		const { hot, fire } = create_fake_hot();
		const { register, holds } = create_reload_hold(hot);
		const release = register(edited_session());
		fire('vite:beforeUpdate', update_payload());
		release?.();
		expect(holds()).toBe(true);
		const payload = update_payload();
		fire('vite:beforeUpdate', payload);
		expect(payload.updates).toHaveLength(3);
	});

	it('counts two editors on one session', () => {
		const { hot } = create_fake_hot();
		const { register, holds } = create_reload_hold(hot);
		const session = edited_session();
		const release_first = register(session);
		const release_second = register(session);
		release_first?.();
		release_first?.();
		expect(holds()).toBe(true);
		release_second?.();
		expect(holds()).toBe(false);
	});

	it('registers its listeners once', () => {
		const { hot, listeners } = create_fake_hot();
		const { register } = create_reload_hold(hot);
		register(edited_session());
		register(create_test_session());
		for (const callbacks of listeners.values()) expect(callbacks).toHaveLength(1);
	});

	it('lets every update through for a session that opts out', async () => {
		const { hot, fire } = create_fake_hot();
		const { register, holds } = create_reload_hold(hot);
		register(edited_session({ hold_dev_reloads: false }));
		expect(holds()).toBe(false);
		const payload = update_payload();
		fire('vite:beforeUpdate', payload);
		expect(payload.updates).toHaveLength(5);
		const reload = { type: 'full-reload', path: '*' };
		fire('vite:beforeFullReload', reload);
		expect(reload.path).toBe('*');
		const prune = { type: 'prune', paths: ['/src/x.css'] };
		fire('vite:beforePrune', prune);
		expect(prune.paths).toEqual(['/src/x.css']);
		const [result] = fire('vite:ws:disconnect', { webSocket: null });
		expect(result).toBeUndefined();
		expect(held_buttons()).toHaveLength(0);
	});
});
