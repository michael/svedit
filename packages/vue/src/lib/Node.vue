<script lang="ts">
import { computed, defineComponent, h, inject, normalizeClass, provide, withDirectives } from 'vue';
import type { PropType } from 'vue';
import { selection_holds, serialize_path } from '@svedit/core';
import { vAttach } from './attach.js';
import { style_to_string } from './vue_utils.js';
import type {
	DocumentPath,
	NodeArrayAttachmentContext,
	NodeAnchorContext,
	NodeArrayRenderContext,
	SveditRenderContext
} from './types.js';

/**
 * Wrapper element for a document node. Rendered with a render function
 * so the default slot is inserted directly, without Vue fragment anchor
 * text nodes inside the contenteditable canvas.
 */
/**
 * The node's anchor names, applied by the rule in the styles below:
 * --node-anchor is the reference box gaps, markers and selection overlays
 * position against, --node-box an opt-in name for the node element.
 * Inherited, so a component can move the reference box to a descendant.
 */
function anchor_vars(path_str: string) {
	return `--node-anchor: --${path_str}; --node-box: --box-${path_str};`;
}

export default defineComponent({
	name: 'Node',
	inheritAttrs: false,
	props: {
		/** The full path to the node */
		path: { type: Array as PropType<DocumentPath>, required: true },
		/** The single node-array mark wrapping this node, if any */
		mark: { type: Object as PropType<NodeArrayAttachmentContext | null>, default: null },
		/** All node-array annotations covering this node */
		annotations: {
			type: Array as PropType<Array<NodeArrayAttachmentContext>>,
			default: () => []
		},
		/** Optional custom HTML tag */
		tag: { type: String, default: 'div' }
	},
	setup(props, { attrs, slots }) {
		const svedit = inject<SveditRenderContext>('svedit')!;

		const path_str = computed(() => serialize_path(props.path));

		const node_array_meta = inject<NodeArrayRenderContext | undefined>(
			'node_array_meta',
			undefined
		);
		// The index of this node in its node array, -1 when it's not an item of
		// one (e.g. the root node, or a node referenced by a node property)
		const child_index = computed(() => {
			const index = props.path.at(-1);
			return node_array_meta && typeof index === 'number' ? index : -1;
		});
		// The item key (node id and occurrence) this node is registered by. An
		// element keeps its key while its index shifts, see NodeArrayProperty.
		const item_key = computed(() =>
			child_index.value < 0 ? undefined : node_array_meta!.item_key(child_index.value)
		);
		// An item reads its node by id (from its key), so it depends on the
		// node, not on the slot of its index, and index shifts don't notify it
		const own_id = computed(() => {
			const key = item_key.value;
			return key === undefined ? undefined : key.slice(0, key.lastIndexOf(':'));
		});
		const node = computed(() =>
			svedit.session.get(own_id.value === undefined ? props.path : [own_id.value])
		);
		// Outside node arrays nodes always carry their anchor name, else while
		// near the viewport, pinned by the selection, or as one of the first two
		// nodes of an anchored array (gap markers measure row gaps with them).
		const anchored = computed(() => {
			const index = child_index.value;
			if (index < 0) return true;
			return (
				node_array_meta!.near.has(index) ||
				svedit.visibility_registry.is_pinned(path_str.value) ||
				(index < 2 && node_array_meta!.anchored)
			);
		});
		// The properties and node arrays of this node carry their anchor names
		// along with it
		provide<NodeAnchorContext>('node_anchor', {
			get anchored() {
				return anchored.value;
			},
			get id() {
				return own_id.value ?? node.value?.id;
			},
			get path() {
				return props.path;
			}
		});
		const is_first = computed(() => node_array_meta && child_index.value === 0);
		// Marks the node inside a node selection, whose native highlight is
		// hidden. Read from the node's pin, so a node selection moving in a
		// large array updates only the nodes entering or leaving it.
		const selected = computed(
			() => child_index.value >= 0 && svedit.visibility_registry.is_selected(path_str.value)
		);
		// Marks the node the selection lies inside, at any depth, and the nodes
		// on either side of a node caret. Items read their pins, so only the
		// nodes whose state flips update; the few nodes outside node arrays
		// (the root, nodes of node properties) check the selection path.
		const holds_selection = computed(() =>
			child_index.value < 0
				? selection_holds(svedit.session.selection, props.path)
				: svedit.visibility_registry.holds_selection(path_str.value)
		);
		const caret_side = computed(() =>
			child_index.value < 0 ? null : svedit.visibility_registry.caret_side(path_str.value)
		);
		const is_last = computed(
			() =>
				!!node_array_meta && child_index.value >= 0 && node_array_meta.is_last(child_index.value)
		);

		// Marks and annotations covering this node become classes automatically:
		// `mark-<type>`/`anno-<type>`, plus `-start`/`-end` variants on the run's
		// first/last covered node. This allows styling ranges (including
		// annotations, which never render wrapper components) with pure CSS. For
		// richer rendering, node components still receive the `mark` and
		// `annotations` props.
		const range_classes = computed(() => {
			if (child_index.value < 0 || !node_array_meta?.annotations_for) return '';
			const classes: string[] = [];

			const add_classes = (
				range: NodeArrayAttachmentContext | null | undefined,
				prefix: string
			) => {
				const range_type = range?.node?.type;
				if (!range_type) return;
				classes.push(`${prefix}-${range_type}`);
				if (range.is_start) classes.push(`${prefix}-${range_type}-start`);
				if (range.is_end) classes.push(`${prefix}-${range_type}-end`);
			};

			add_classes(node_array_meta.mark_for?.(child_index.value), 'mark');
			for (const annotation of node_array_meta.annotations_for(child_index.value)) {
				add_classes(annotation, 'anno');
			}
			return classes.join(' ');
		});

		return () => {
			const { class: css_class, style, ...rest } = attrs;
			const classes = `node-${node.value.type} ${normalizeClass(css_class) || ''}${
				range_classes.value ? ` ${range_classes.value}` : ''
			}${is_first.value ? ' first' : ''}${is_last.value ? ' last' : ''}`;

			return withDirectives(
				h(
					props.tag,
					{
						...rest,
						id: node.value.id,
						class: classes,
						'data-node-id': node.value.id,
						'data-path': path_str.value,
						'data-type': 'node',
						'data-selected': selected.value ? '' : undefined,
						'data-holds-selection': holds_selection.value ? '' : undefined,
						'data-caret-before': caret_side.value === 'before' ? '' : undefined,
						'data-caret-after': caret_side.value === 'after' ? '' : undefined,
						style: `${anchored.value ? anchor_vars(path_str.value) : ''}${style_to_string(style)}`
					},
					slots.default?.()
				),
				[
					[
						vAttach,
						// Items register by key, so index shifts don't register them again
						item_key.value === undefined
							? {
									key: path_str.value,
									attach: svedit.visibility_registry.track_node(null, '')
								}
							: {
									key: item_key.value,
									attach: svedit.visibility_registry.track_node(
										node_array_meta!.items,
										item_key.value
									)
								}
					]
				]
			);
		};
	}
});
</script>

<style scoped>
[data-type='node'] {
	/** any other position than static will break the anchor positioning of node gaps and node gap-marker */
	/* For developers who need to position their node with `position: absolute` or `position: relative`, they need to wrap their node in a div */
	position: static !important;
}
</style>

<style>
/*
 * A node is named by --node-anchor, set inline while it carries its
 * anchor name (near the viewport, pinned by the selection, or one of
 * the first two nodes of an anchored array). Zero specificity, so a
 * node component can move the reference box to a descendant in plain
 * CSS, for a node whose own box is not where it takes part in the flow
 * (a tab whose head sits in a strip):
 *
 *   .tab { anchor-name: var(--node-box); }
 *   .tab > .tab-head { anchor-name: var(--node-anchor); }
 *
 * --node-box names the node element itself and is applied only where a
 * component asks for it, since every anchor name costs each layout
 * pass. Both reset to none on every node, so a node without its own
 * names never takes its parent's. --node-caret-extent (see
 * NodeGapMarkers) is reset too: it applies to the array it is set on,
 * never to an array nested inside one of its nodes.
 */
:where([data-type='node']) {
	--node-anchor: none;
	--node-box: none;
	--node-caret-extent: initial;
	anchor-name: var(--node-anchor);
}
</style>
