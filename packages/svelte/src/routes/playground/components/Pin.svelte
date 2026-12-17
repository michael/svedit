<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';
	import { start_drag } from '../drag.js';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));

	// Drag the handle to another cell. The cell under the pointer is read
	// from the board's box: consumer code may measure, Svedit's chrome never
	// does. The pin previews its cell through an inline grid placement, and
	// one transaction commits it on release, so the drag is one undo step.
	function on_handle_pointerdown(event: PointerEvent) {
		if (!svedit.editable) return;
		const node_el = (event.currentTarget as HTMLElement).closest(
			'[data-type="node"]'
		) as HTMLElement;
		const board = node_el.closest('.pg-pinboard') as HTMLElement;
		const rect = board.getBoundingClientRect();
		const style = getComputedStyle(board);
		const columns = Number(style.getPropertyValue('--columns')) || 4;
		const rows = Number(style.getPropertyValue('--rows')) || 3;
		const origin_x = event.clientX;
		const origin_y = event.clientY;
		const pins_path = path.slice(0, -1);
		let at = { x: node.x, y: node.y };
		start_drag(
			event,
			(dx, dy) => {
				const from_left = Math.ceil((origin_x + dx - rect.left) / (rect.width / columns));
				// Grid columns count from the inline start, the right edge in rtl
				const column = style.direction === 'rtl' ? columns + 1 - from_left : from_left;
				const x = Math.min(columns, Math.max(1, column));
				const y = Math.min(
					rows,
					Math.max(1, Math.ceil((origin_y + dy - rect.top) / (rect.height / rows)))
				);
				if (x === at.x && y === at.y) return;
				const taken = (svedit.session.get(pins_path)?.nodes ?? []).some((id: string) => {
					const other = svedit.session.get(id);
					return other.id !== node.id && other.x === x && other.y === y;
				});
				if (taken) return;
				at = { x, y };
				node_el.style.gridArea = `${y} / ${x}`;
			},
			() => {
				node_el.style.removeProperty('grid-area');
				if (at.x === node.x && at.y === node.y) return;
				const tr = svedit.session.tr;
				tr.set([...path, 'x'], at.x);
				tr.set([...path, 'y'], at.y);
				svedit.session.apply(tr);
			}
		);
	}
</script>

<Node {path} class="pg-pin" style="--x: {node.x ?? 1}; --y: {node.y ?? 1};" data-select="node">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="pg-pin-handle" contenteditable="false" onpointerdown={on_handle_pointerdown}>
		&ZeroWidthSpace;
	</div>
	<TextProperty class="pg-pin-text" path={[...path, 'content']} placeholder="Pin" />
</Node>

<style>
	:global {
		.pg-pin {
			grid-column: var(--x);
			grid-row: var(--y);
			display: grid;
			grid-template-rows: auto 1fr;
			border-radius: var(--s-1);
			background: color-mix(in oklch, var(--accent) 14%, var(--background));
			border: 1px solid color-mix(in oklch, var(--accent) 40%, transparent);
			overflow: hidden;
		}
		.pg-pin-handle {
			height: 0.75rem;
			/* Five dashes as stops of one plain gradient: Firefox paints no
			   repeating-linear-gradient whose colour is not opaque. */
			--_grip: color-mix(in oklch, var(--accent) 40%, transparent);
			background: linear-gradient(
				90deg,
				var(--_grip) 0 2px,
				transparent 2px 5px,
				var(--_grip) 5px 7px,
				transparent 7px 10px,
				var(--_grip) 10px 12px,
				transparent 12px 15px,
				var(--_grip) 15px 17px,
				transparent 17px 20px,
				var(--_grip) 20px 22px,
				transparent 22px
			);
			background-size: 24px 3px;
			background-position: center;
			background-repeat: no-repeat;
			cursor: grab;
			user-select: none;
		}
		.svedit:not(.editable) .pg-pin-handle {
			visibility: hidden;
		}
		.pg-pin-text {
			margin: 0;
			padding: 0 var(--s-3) var(--s-2);
		}
	}
</style>
