<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Class 4, free placement. Notes carry pixel coordinates; the array is
	 * membership. Insertion is a click on empty canvas (the pointer position
	 * becomes the note's x/y), moving is a drag (Sticky.svelte). The node gaps
	 * are switched off, only the empty-array placeholder remains.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let items_path = $derived([...path, 'items']);

	function on_pointerdown(event: PointerEvent) {
		if (!svedit.editable || event.target !== event.currentTarget) return;
		event.preventDefault();
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		// A new note stays on the board too (see Sticky.svelte); 11rem by
		// about 5rem is the note's size before it exists.
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		const clamp = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max));
		const count: number = svedit.session.get(items_path)?.nodes?.length ?? 0;
		const tr = svedit.session.tr;
		tr.set_selection({ type: 'node', path: items_path, anchor_offset: count, focus_offset: count });
		svedit.session.config.inserters.sticky(tr, {
			x: clamp(Math.round(event.clientX - rect.left), rect.width - 11 * rem),
			y: clamp(Math.round(event.clientY - rect.top), rect.height - 5 * rem)
		});
		svedit.session.apply(tr);
	}
</script>

<Node {path}>
	<NodeArrayProperty class="pg-canvas" path={items_path} onpointerdown={on_pointerdown} />
</Node>

<style>
	:global {
		.pg-canvas {
			--row: 0;
			display: block;
			min-height: 22rem;
			border: 1px dashed var(--border);
			border-radius: var(--s-2);
			background-image: radial-gradient(
				color-mix(in oklch, var(--foreground) 12%, transparent) 1px,
				transparent 1px
			);
			background-size: 16px 16px;
		}
		.svedit.editable .pg-canvas {
			cursor: crosshair;
		}
		.pg-canvas > .node-gap .svedit-selectable,
		.pg-canvas > .gap-marker {
			display: none;
		}
	}
</style>
