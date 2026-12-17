<script lang="ts">
	import { getContext } from 'svelte';
	import { owner_name_of } from '@svedit/core';
	import { Stable } from './stable.svelte.js';
	import type { CustomPropertyProps, NodeRenderContext, SveditRenderContext } from './types.js';

	let {
		path,
		tag = 'div',
		class: css_class,
		children,
		style,
		...rest
	}: CustomPropertyProps = $props();
	const svedit = getContext<SveditRenderContext>('svedit');
	const owner = getContext<NodeRenderContext | undefined>('node_anchor');
	let anchored = $derived(owner?.anchored ?? true);
	// Named after its node, so its anchor and registration hold when the path shifts
	const owner_name = new Stable(() => owner_name_of(svedit.session, path, owner));
	let property = $derived(String(path[path.length - 1]));
</script>

<svelte:element
	this={tag}
	class={css_class}
	data-type="property"
	style="{anchored ? `anchor-name: --p-${owner_name.current}__${property};` : ''}{style
		? ` ${style}`
		: ''}"
	{...rest}
	{@attach (el: HTMLElement) =>
		svedit.dom_index.register_property(el, 'property', owner_name.current, property, () => path)}
>
	<!-- A single caret position that represents the selected property in the DOM -->
	<div class="property-selectable">
		<div class="svedit-selectable"><br /></div>
	</div>
	{@render children()}
</svelte:element>

<style>
	[data-type='property'] {
		position: relative;
	}
	.property-selectable {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 1;
		outline: none;
		/* Position the hidden selectable element at the bottom so the
		   browser's native scroll-to-caret ensures the full property
		   is visible, not just the top edge. */
		display: none;
		align-items: flex-end;
		justify-content: center;
	}
	:global(.svedit.editable) .property-selectable {
		display: flex;
	}
	.svedit-selectable {
		caret-color: transparent;
	}
</style>
