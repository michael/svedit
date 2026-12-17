<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Class 4, placement by coordinates. Pins carry x/y and the grid places
	 * them; the array order is bookkeeping. "Insert between pin 2 and pin 3"
	 * has no meaning, and neither has "append", so every node gap is switched
	 * off and the component owns insertion: each free cell is a target while
	 * editing, and a click on it (not a press) adds a pin, so a press that
	 * moves off the cell adds none. Moving a pin is a drag on its handle
	 * (Pin.svelte). Both are transactions on the pin's x/y, nothing else.
	 */
	const COLUMNS = 4;
	const ROWS = 3;
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let pins_path = $derived([...path, 'pins']);
	let pin_ids = $derived<string[]>(svedit.session.get(pins_path)?.nodes ?? []);
	let occupied = $derived(
		new Set(
			pin_ids.map((id) => {
				const pin = svedit.session.get(id);
				return `${pin.x},${pin.y}`;
			})
		)
	);
	let free_cells = $derived.by(() => {
		const cells: Array<{ x: number; y: number }> = [];
		for (let y = 1; y <= ROWS; y++) {
			for (let x = 1; x <= COLUMNS; x++) {
				if (!occupied.has(`${x},${y}`)) cells.push({ x, y });
			}
		}
		return cells;
	});

	function add_pin(x: number, y: number) {
		const count = pin_ids.length;
		const tr = svedit.session.tr;
		tr.set_selection({ type: 'node', path: pins_path, anchor_offset: count, focus_offset: count });
		svedit.session.config.inserters.pin(tr, { x, y });
		svedit.session.apply(tr);
	}
</script>

<Node {path}>
	<div class="pg-pinboard-frame" style="--columns: {COLUMNS}; --rows: {ROWS};">
		<NodeArrayProperty class="pg-pinboard" path={pins_path} />
		<!-- Same DOM in both modes; the targets are hidden by CSS in view mode. -->
		<div class="pg-pinboard-targets" contenteditable="false">
			{#each free_cells as cell (`${cell.x},${cell.y}`)}
				<button
					type="button"
					class="pg-pinboard-target"
					style="--x: {cell.x}; --y: {cell.y};"
					aria-label="Add a pin in column {cell.x}, row {cell.y}"
					onpointerdown={(event) => event.preventDefault()}
					onclick={() => add_pin(cell.x, cell.y)}
				></button>
			{/each}
		</div>
	</div>
</Node>

<style>
	:global {
		.pg-pinboard-frame {
			position: relative;
			border: 1px solid var(--border);
			border-radius: var(--s-2);
		}
		.pg-pinboard,
		.pg-pinboard-targets {
			display: grid;
			grid-template-columns: repeat(var(--columns), 1fr);
			grid-template-rows: repeat(var(--rows), 5.5rem);
			gap: var(--s-2);
			padding: var(--s-2);
		}
		.pg-pinboard {
			--row: 1;
		}
		/* No gaps at all: position is the meaning, the cells are the targets. */
		.pg-pinboard > .node-gap .svedit-selectable,
		.pg-pinboard > .gap-marker {
			display: none;
		}
		.pg-pinboard-targets {
			position: absolute;
			inset: 0;
			pointer-events: none;
		}
		.pg-pinboard-target {
			grid-column: var(--x);
			grid-row: var(--y);
			pointer-events: auto;
			/* Solid, so a cell is not taken for a node gap */
			border: 1px solid var(--border);
			border-radius: var(--s-1);
			background: transparent;
			cursor: pointer;
		}
		.svedit:not(.editable) .pg-pinboard-targets {
			display: none;
		}
	}
</style>
