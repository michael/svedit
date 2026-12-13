/**
 * The playground and the nesting lab render: each page mounts a canvas with
 * its node arrays and logs no error while doing so.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Component } from 'svelte';
import PlaygroundPage from '../routes/playground/+page.svelte';
import NestingLabPage from '../routes/lab/nesting/+page.svelte';
import { settle } from './test_utils.js';

async function renders_without_errors(page: Component) {
	const console_error = vi.spyOn(console, 'error');
	const { container, unmount } = await render(page);
	await settle();
	expect(container.querySelector('.svedit-canvas')).toBeTruthy();
	expect(container.querySelectorAll('[data-type="node_array"]').length).toBeGreaterThan(0);
	expect(console_error.mock.calls).toEqual([]);
	unmount();
}

describe('playground routes', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('renders the playground', async () => {
		await renders_without_errors(PlaygroundPage);
	});

	it('renders the nesting lab', async () => {
		await renders_without_errors(NestingLabPage);
	});

	it("spans a table's column lines over the whole table", async () => {
		const { container, unmount } = await render(PlaygroundPage);
		await settle();
		const frame = container.querySelector<HTMLElement>('.pg-table-frame')!;
		frame.scrollIntoView({ block: 'center' });
		for (let frame_count = 0; frame_count < 4; frame_count++) {
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		await settle();
		// The column gaps and the side lines anchor to the table's own box
		const table = frame.closest<HTMLElement>('[data-type="node"]')!;
		const box_name = getComputedStyle(frame).getPropertyValue('--pg-table-box').trim();
		expect(box_name).toMatch(/^--box-/);
		expect(getComputedStyle(table).anchorName).toContain(box_name);
		unmount();
	});
});
