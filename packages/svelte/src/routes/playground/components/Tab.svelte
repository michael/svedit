<script lang="ts">
	import { Node, NodeArrayProperty, TextProperty } from 'svedit';
	import type { DocumentPath, NodeRenderContext, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	const svedit = getContext<SveditContext>('svedit');
	// The enclosing node's handle: the tabs node this tab sits in.
	const tabs = getContext<NodeRenderContext | undefined>('node_anchor');
	let { path }: { path: DocumentPath } = $props();
	// While editing, a click in the summary places the caret and the selection
	// decides what is open: it must not toggle the details as well.
	function keep_open_state(event: MouseEvent) {
		if (svedit.editable) event.preventDefault();
	}
	let index = $derived(Number(path.at(-1)) || 0);
	// A name, not an id: a tabs node mounted twice is two groups.
	let group = $derived(tabs?.key ?? 'tabs');
</script>

<!--
	Each tab is a <details> in one named group, so one is open at a time. The
	head is its summary and takes one column of row 1, the panel spans row 2.
	Which panel is open is the group's state in view mode, and find in page
	opens a closed one on a match. In edit mode it is selection state
	(`.focused`, `data-holds-selection`, `data-selected`, `data-caret-after`,
	`data-caret-before`, see the rules below).
-->
<Node
	{path}
	tag="details"
	name="pg-tabs-{group}"
	open={index === 0}
	class="pg-tab"
	style="--tab-col: {index + 1};"
>
	<summary class="pg-tab-head" onclick={keep_open_state}>
		<div class="pg-tab-label-wrap">
			<TextProperty class="pg-tab-label" path={[...path, 'label']} placeholder="Tab" />
		</div>
	</summary>
	<div class="pg-tab-panel">
		<NodeArrayProperty class="pg-tab-content" path={[...path, 'content']} />
	</div>
</Node>

<style>
	:global {
		.pg-tab {
			grid-column: 1 / -1;
			grid-row: 1 / 3;
			display: grid;
			grid-template-columns: subgrid;
			grid-template-rows: subgrid;
			pointer-events: none;
		}

		/* Primitive A: in a strip the head is the part of this node that sits
		   in the flow, so it carries the node's anchor. Gaps, markers, the
		   caret and the selection outline all follow it. Only in a strip: in
		   a stack (below) the whole tab is its box, and the defaults apply. */
		@media (width > 48rem) {
			.pg-tab {
				anchor-name: var(--node-box);
			}
			.pg-tab > .pg-tab-head {
				anchor-name: var(--node-anchor);
			}
		}

		/* The head stays position: static, as the anchor of the node, and is
		   not the direct parent of the TextProperty either. Grid, not
		   list-item: no disclosure marker. */
		.pg-tab-head {
			grid-column: var(--tab-col);
			grid-row: 1;
			display: grid;
			pointer-events: auto;
			padding: var(--s-2) var(--s-4);
			border-block-end: 2px solid transparent;
		}
		.pg-tab-head::-webkit-details-marker {
			display: none;
		}
		.svedit:not(.editable) .pg-tab-head {
			cursor: pointer;
		}
		/* An open tab's head would close it, and a strip always shows a tab. */
		.svedit:not(.editable) .pg-tab[open] > .pg-tab-head {
			pointer-events: none;
		}
		.pg-tab-label {
			margin: 0;
			opacity: 0.55;
		}

		.pg-tab::details-content {
			grid-column: 1 / -1;
			grid-row: 2;
		}
		.pg-tab-panel {
			pointer-events: auto;
			padding-block: var(--s-4) var(--s-6);
			/* Panels are stacks again. */
			--row: 0;
		}
		.pg-tab-content {
			display: grid;
			row-gap: var(--s-3);
		}

		/* Which tab is open. In view mode, and while editing outside the set,
		   the group decides. While the set holds the selection (`.focused` on
		   the strip for a node selection or caret, a tab with
		   `data-holds-selection` for anything inside), the selection decides: every tab closes, open or not, and
		   the tab that claims the selection opens. Zero specificity, so every
		   rule that opens a tab wins. */
		:where(.svedit.editable .pg-tabs:is(.focused, :has(> [data-holds-selection])))
			> .pg-tab::details-content {
			content-visibility: hidden;
		}
		/* A tab claims the selection when it holds a text caret or a selection
		   inside it (`data-holds-selection`), when it is the last selected tab of
		   a node selection (`data-selected`), or when it is next to a node caret (the
		   two rules below). The sibling `:has()` stays cheap because it only
		   ever runs over a handful of tabs. */
		.pg-tabs:not(.svedit.editable :is(.focused, :has(> [data-holds-selection]))) > .pg-tab[open],
		.svedit.editable
			.pg-tab:is([data-holds-selection], [data-selected]:not(:has(~ .pg-tab[data-selected]))) {
			& > .pg-tab-head {
				border-block-end-color: var(--foreground);
			}
			& > .pg-tab-head .pg-tab-label {
				opacity: 1;
			}
			&::details-content {
				content-visibility: visible;
			}
		}
		/* In a strip the panels sit below every head, so opening one moves no
		   gap: the tab before a node caret stays open, and the first tab for a
		   caret before it. */
		@media (width > 48rem) {
			.svedit.editable .pg-tab:is([data-caret-after], .first[data-caret-before]) {
				& > .pg-tab-head {
					border-block-end-color: var(--foreground);
				}
				& > .pg-tab-head .pg-tab-label {
					opacity: 1;
				}
				&::details-content {
					content-visibility: visible;
				}
			}
		}
		/* In a stack each panel sits under its own head, so the tab after a node
		   caret opens, below the caret's gap, and the gap stays where it was
		   clicked. A caret after the last tab opens none. */
		@media (max-width: 48rem) {
			.svedit.editable .pg-tab[data-caret-before] {
				& > .pg-tab-head {
					border-block-end-color: var(--foreground);
				}
				& > .pg-tab-head .pg-tab-label {
					opacity: 1;
				}
				&::details-content {
					content-visibility: visible;
				}
			}
		}

		/* Narrow: a stack. The whole tab is its box again, so it keeps the
		   default anchors (both names on the node). */
		@media (max-width: 48rem) {
			.pg-tab {
				display: block;
			}
			/* The divider between stacked heads. */
			.pg-tab > .pg-tab-head {
				border-block-end: 1px solid var(--border);
			}
			.pg-tab-panel {
				padding-inline: var(--s-4);
			}
		}
	}
</style>
