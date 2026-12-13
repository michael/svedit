<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';
	import { start_drag } from '../drag.js';

	/**
	 * A note on the canvas. The node itself must stay position: static, so the
	 * note's box is an absolutely positioned child of a zero-height, relatively
	 * positioned wrapper, and primitive A moves the node's anchor onto that box.
	 * The wrapper keeps the box's containing block different from the gap
	 * chrome's, which anchor positioning requires of an absolutely positioned
	 * anchor.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));

	// The note follows the pointer through an inline translate on its own box
	// (no transaction, and nothing inherited rewritten), and one transaction
	// commits the new position on release. A transaction per move re-renders
	// the document on every pointer event, which is what made the first
	// version lag.
	//
	// The note stays on the board. An outer array's gap paints above anything
	// that leaves the board's box, and a note dragged past the bottom edge
	// had its handle under the page's gap band, with no way back.
	function on_handle_pointerdown(event: PointerEvent) {
		if (!svedit.editable) return;
		const node_el = (event.currentTarget as HTMLElement).closest(
			'[data-type="node"]'
		) as HTMLElement;
		const box_el = node_el.querySelector('.pg-sticky-box') as HTMLElement;
		const board_el = node_el.closest('.pg-canvas') as HTMLElement;
		const max_x = Math.max(0, board_el.clientWidth - box_el.offsetWidth);
		const max_y = Math.max(0, board_el.clientHeight - box_el.offsetHeight);
		const clamp = (value: number, max: number) => Math.min(Math.max(0, value), max);
		const x0: number = node.x;
		const y0: number = node.y;
		start_drag(
			event,
			(dx, dy) => {
				box_el.style.translate = `${clamp(x0 + dx, max_x) - x0}px ${clamp(y0 + dy, max_y) - y0}px`;
			},
			(dx, dy) => {
				box_el.style.removeProperty('translate');
				const x = clamp(Math.round(x0 + dx), max_x);
				const y = clamp(Math.round(y0 + dy), max_y);
				if (x === x0 && y === y0) return;
				const tr = svedit.session.tr;
				tr.set([...path, 'x'], x);
				tr.set([...path, 'y'], y);
				svedit.session.apply(tr);
			}
		);
	}
</script>

<Node
	{path}
	class="pg-sticky"
	style="--x: {node.x ?? 0}px; --y: {node.y ?? 0}px; --hue: {node.hue ?? 80};"
>
	<div class="pg-sticky-pos">
		<div class="pg-sticky-box" data-select="node">
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="pg-sticky-handle" contenteditable="false" onpointerdown={on_handle_pointerdown}>
				&ZeroWidthSpace;
			</div>
			<div class="pg-sticky-body">
				<TextProperty class="pg-sticky-text" path={[...path, 'content']} placeholder="Note" />
			</div>
		</div>
	</div>
</Node>

<style>
	:global {
		.pg-sticky {
			display: block;
		}
		/* Primitive A on a positioned box. */
		.pg-sticky {
			anchor-name: var(--node-box);
		}
		.pg-sticky .pg-sticky-box {
			anchor-name: var(--node-anchor);
		}
		.pg-sticky-pos {
			position: relative;
			height: 0;
		}
		.pg-sticky-box {
			position: absolute;
			left: var(--x);
			top: var(--y);
			width: 11rem;
			border-radius: var(--s-1);
			background: oklch(0.93 0.11 var(--hue));
			box-shadow: 0 4px 14px oklch(0 0 0 / 0.16);
			pointer-events: auto;
		}
		/* The note being edited or selected comes to the front. */
		.pg-sticky:is([data-holds-selection], [data-selected]) > .pg-sticky-pos > .pg-sticky-box {
			z-index: 1;
		}
		.pg-sticky-handle {
			height: 0.9rem;
			border-radius: var(--s-1) var(--s-1) 0 0;
			background: oklch(0.85 0.13 var(--hue));
			cursor: grab;
			user-select: none;
		}
		.svedit:not(.editable) .pg-sticky-handle {
			cursor: default;
		}
		.pg-sticky-body {
			padding: var(--s-2) var(--s-3) var(--s-3);
		}
		.pg-sticky-text {
			margin: 0;
			white-space: pre-wrap;
		}
	}
</style>
