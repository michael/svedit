<script lang="ts">
import { computed, defineComponent, h, inject } from 'vue';
import type { PropType } from 'vue';
import { owner_name_of } from '@svedit/core';
import { use_register } from './attach.js';
import { style_to_string } from './vue_utils.js';
import type { DocumentPath, NodeAnchorContext, SveditRenderContext } from './types.js';

/**
 * Wraps a non-text property (e.g. an image) and gives it a selectable
 * caret position. Rendered with a render function so the default slot
 * is inserted directly, without Vue fragment anchor text nodes inside
 * the contenteditable canvas.
 */
export default defineComponent({
	name: 'CustomProperty',
	inheritAttrs: false,
	props: {
		/** The full path to the property */
		path: { type: Array as PropType<DocumentPath>, required: true },
		/** Optional custom HTML tag */
		tag: { type: String, default: 'div' }
	},
	setup(props, { attrs, slots }) {
		const svedit = inject<SveditRenderContext>('svedit')!;
		// Carries its anchor name along with its node
		const owner = inject<NodeAnchorContext | undefined>('node_anchor', undefined);
		const anchored = computed(() => owner?.anchored ?? true);
		// Named after its node, so its anchor and registration hold when the path shifts
		const owner_name = computed(() => owner_name_of(svedit.session, props.path, owner));
		const property = computed(() => String(props.path[props.path.length - 1]));
		const registration = use_register(
			() => `${owner_name.value}__${property.value}`,
			(el) =>
				svedit.dom_index.register_property(
					el,
					'property',
					owner_name.value,
					property.value,
					() => props.path
				)
		);

		return () => {
			const { class: css_class, style, ...rest } = attrs;
			const extra_style = style_to_string(style);
			const name = `${owner_name.value}__${property.value}`;
			return h(
				props.tag,
				{
					...rest,
					...registration,
					class: css_class,
					'data-type': 'property',
					style: `${anchored.value ? `anchor-name: --p-${name};` : ''}${extra_style ? ` ${extra_style}` : ''}`
				},
				[
					h('div', { class: 'property-selectable' }, [
						h('div', { class: 'svedit-selectable' }, [h('br')])
					]),
					...(slots.default?.() ?? [])
				]
			);
		};
	}
});
</script>

<style scoped>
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
.svedit.editable .property-selectable {
	display: flex;
}
.svedit-selectable {
	caret-color: transparent;
}
</style>
