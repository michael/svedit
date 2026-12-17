import { describe, it, expect, vi, afterEach } from 'vitest';
import { KeyMapper, define_keymap } from '../lib/KeyMapper.js';

function command(name: string, ran: string[]) {
	return { is_enabled: () => true, execute: () => ran.push(name) } as any;
}

function press(key: string, shift: boolean) {
	const event = new KeyboardEvent('keydown', { key, shiftKey: shift, cancelable: true });
	return event;
}

describe('KeyMapper with a virtual keyboard open', () => {
	afterEach(() => vi.restoreAllMocks());

	it('ignores Shift on letters, but not on Tab', () => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPad) Mobile');
		vi.spyOn(window.visualViewport!, 'height', 'get').mockReturnValue(
			document.documentElement.clientHeight - 300
		);
		const ran: string[] = [];
		const key_mapper = new KeyMapper();
		key_mapper.push_scope(
			define_keymap({
				tab: [command('next', ran)],
				'shift+tab': [command('previous', ran)],
				enter: [command('enter', ran)]
			})
		);
		key_mapper.handle_keydown(press('Tab', true));
		key_mapper.handle_keydown(press('Tab', false));
		// Shift from auto-capitalization does not keep Enter from matching
		key_mapper.handle_keydown(press('Enter', true));
		expect(ran).toEqual(['previous', 'next', 'enter']);
	});
});
