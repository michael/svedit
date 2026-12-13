<script lang="ts">
import {
	computed,
	defineComponent,
	h,
	inject,
	onUnmounted,
	provide,
	shallowReactive,
	shallowRef,
	toRaw,
	watch,
	withDirectives
} from 'vue';
import type { PropType, VNode } from 'vue';
import UnknownNode from './UnknownNode.vue';
import {
	serialize_path,
	calculate_fragment_ranges,
	copy_name,
	fits_cardinality,
	owner_name_of,
	paths_equal
} from '@svedit/core';
import DefaultNodeGap from './NodeGap.vue';
import DefaultNodeGapMarkers from './NodeGapMarkers.vue';
import { vAttach, use_register } from './attach.js';
import { EMPTY_KEY } from './node_visibility.js';
import { rooted_path, style_to_string } from './vue_utils.js';
import type {
	DocumentPath,
	NodeArrayAttachmentContext,
	NodeArrayFragment,
	NodeId,
	Attachment,
	Mark,
	NodeAnchorContext,
	NodeArrayRenderContext,
	NodeSelection,
	SveditRenderContext
} from './types.js';

/** The props of a rendered child node, reused while they stay equal. */
type ChildProps = {
	path: DocumentPath;
	mark: NodeArrayAttachmentContext | null;
	annotations: NodeArrayAttachmentContext[];
};

function attachment_context_equal(
	a: NodeArrayAttachmentContext | null,
	b: NodeArrayAttachmentContext | null
): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.start_offset === b.start_offset &&
		a.end_offset === b.end_offset &&
		a.node_id === b.node_id &&
		a.index === b.index &&
		a.node === b.node &&
		a.is_start === b.is_start &&
		a.is_middle === b.is_middle &&
		a.is_end === b.is_end
	);
}

function attachment_contexts_equal(
	a: NodeArrayAttachmentContext[],
	b: NodeArrayAttachmentContext[]
): boolean {
	if (a.length !== b.length) return false;
	return a.every((context, index) => attachment_context_equal(context, b[index]));
}

/**
 * Renders a node_array property: the child nodes interleaved with node
 * gaps, mark wrappers around marked runs, and the gap markers.
 *
 * Rendered with a render function so all children are inserted as one
 * flat, keyed list — no Vue fragment anchors (empty text nodes) end up
 * between gaps and nodes inside the contenteditable canvas.
 *
 * Child props are cached per key and reused as long as they are equal
 * (path, mark and annotation context). Vue skips updating a child whose
 * props keep their identity, so a change in one node leaves its siblings
 * untouched when the array renders again.
 */
export default defineComponent({
	name: 'NodeArrayProperty',
	inheritAttrs: false,
	props: {
		/** The full path to the property */
		path: { type: Array as PropType<DocumentPath>, required: true },
		/** Optional custom HTML tag */
		tag: { type: String, default: 'div' }
	},
	setup(props, { attrs }) {
		const svedit = inject<SveditRenderContext>('svedit')!;
		const NodeGap = computed(
			() => svedit.session.config.system_components?.node_gap ?? DefaultNodeGap
		);
		const NodeGapMarkers = computed(
			() => svedit.session.config.system_components?.node_gap_markers ?? DefaultNodeGapMarkers
		);

		// A re-render of the parent hands over a new array for the same path.
		// Read from the prop, that would notify every item of the array, and
		// each notified item waits in the scheduler's queue, which every update
		// inside the array then walks. A computed that returns its previous
		// value does not spare them: its readers are queued when its source
		// changes, before it is asked for a value to compare.
		const path = shallowRef(props.path);
		watch(
			() => props.path,
			(next) => {
				if (!paths_equal(path.value, next)) path.value = next;
			},
			{ flush: 'sync' }
		);

		// The path the registry publishes the array's state under
		const path_str = computed(() => serialize_path(path.value));

		// The anchor context of the owning node, if any
		const owner = inject<NodeAnchorContext | undefined>('node_anchor', undefined);
		// Rooted at the owning node, so index shifts of the owner don't re-read it
		const rooted = rooted_path(() => path.value, owner);
		const raw_value = computed(() => svedit.session.get(rooted.value));
		// The array is known by its id, `<name of its node>__<property>`, never
		// by its path: the id names its anchors and registers its element
		// (DomIndex), and no insert above the array changes it.
		const owner_name = computed(() => owner_name_of(svedit.session, path.value, owner));
		const property = computed(() => String(rooted.value[rooted.value.length - 1]));
		const array_id = computed(() => `${owner_name.value}__${property.value}`);
		const placeholder_key = computed(() => `__ph-${array_id.value}`);
		const node_ids = computed<NodeId[]>(() => raw_value.value.nodes);
		const marks = computed<Mark[]>(() => raw_value.value.marks);
		const annotations = computed<Attachment[]>(() => raw_value.value.annotations);

		const fragments = computed(() => get_fragments(node_ids.value, marks.value));

		function get_fragments(node_ids: NodeId[], marks: Mark[]): NodeArrayFragment[] {
			const ranges = calculate_fragment_ranges(node_ids.length, marks);
			const fragments: NodeArrayFragment[] = [];

			for (const range of ranges) {
				const nodes_slice = node_ids.slice(range.start_offset, range.end_offset);

				if (range.type === 'mark') {
					// Mark ranges always carry the mark's node id
					const node = svedit.session.get(range.node_id!);
					fragments.push({
						type: 'mark',
						node,
						nodes: nodes_slice,
						start_index: range.start_offset,
						mark_index: range.mark_index!
					});
				} else if (range.type === 'content') {
					fragments.push({
						type: 'nodes',
						nodes: nodes_slice,
						start_index: range.start_offset
					});
				}
			}
			return fragments;
		}

		// Keyed by the nodes' names: the id, or `<id>__<k>` for a node the
		// document references more than once (see `node_key_of`). While nothing
		// is shared the ids are the keys. The array is read from the session
		// here, not through `raw_value`: when a copy number changes, the session
		// notifies the node that holds the mount, and its array is the same object.
		const keys = computed((): readonly string[] => {
			const session = svedit.session;
			const ids = (session.get(rooted.value) as { nodes: NodeId[] }).nodes;
			if (!session.shares_nodes) return ids;
			const ordinals = new Map<string, number>();
			return ids.map((id) => {
				const ordinal = ordinals.get(id) ?? 0;
				ordinals.set(id, ordinal + 1);
				return copy_name(id, session.copy_number(owner_name.value, property.value, id, ordinal));
			});
		});

		// The array carries its anchor name while its owning node does (always
		// outside nodes), and its first two nodes carry theirs while it does
		const anchored = computed(() => owner?.anchored ?? true);

		// Registry state, by item key. The keys and path reach the registry
		// before the array renders, so its items mount with current keys, and
		// the near indexes move along when they shift.
		const registry = svedit.visibility_registry;
		const items = registry.create_array_state();
		// The node id of each item, in the order of the keys. Not reactive: an
		// item reads its own id, which it keeps while its index shifts.
		let item_ids: readonly NodeId[] = [];
		watch(
			[path_str, keys],
			([path, item_keys]) => {
				item_ids = node_ids.value;
				registry.set_array_keys(items, path, item_keys);
			},
			{ flush: 'pre', immediate: true }
		);
		onUnmounted(() => registry.release_array(items));
		const near = computed(() => registry.get_array_indices(path_str.value));

		// Not reactive: read and written while rendering
		const child_props = new Map<
			string,
			{ parent_path: DocumentPath; index: number; props: ChildProps }
		>();

		// Known cost: an insert or delete gives every later item a new `path`, so
		// Vue updates each of them, and each update scans the whole job queue
		// (flushPreFlushCbs in Vue 3.5). That is quadratic: deleting 100 nodes at
		// the top takes about 0.7 s at 2,000 blocks and 6 s at 6,000.
		// - Live paths (one array per item, index written in place): no child
		//   updates, so no scans. But `path` stops being an immutable value: a
		//   consumer deriving from `path` alone, or keeping it, goes stale silently.
		// - An indexed lookup in Vue's scheduler: 2 to 7 times faster with no
		//   change here, but it has to land upstream.
		// - Fewer queued jobs (keyed gap props, per-key sources): a smaller
		//   constant, still quadratic. Reading the gap index by key queued more
		//   jobs than it saved and was slower at 6,000 blocks.
		function get_child_props(
			key: string,
			index: number,
			mark: NodeArrayAttachmentContext | null,
			annotations: NodeArrayAttachmentContext[]
		): ChildProps {
			const cached = child_props.get(key);
			const parent_path = path.value;
			const same_path =
				!!cached &&
				cached.index === index &&
				(cached.parent_path === parent_path || paths_equal(cached.parent_path, parent_path));
			// An equal parent path compares by identity next time
			if (same_path) cached!.parent_path = parent_path;
			const next: ChildProps = {
				path: same_path ? cached!.props.path : [...parent_path, index],
				mark:
					cached && attachment_context_equal(cached.props.mark, mark) ? cached.props.mark : mark,
				annotations:
					cached && attachment_contexts_equal(cached.props.annotations, annotations)
						? cached.props.annotations
						: annotations
			};
			if (
				!cached ||
				next.path !== cached.props.path ||
				next.mark !== cached.props.mark ||
				next.annotations !== cached.props.annotations
			) {
				child_props.set(key, { parent_path, index, props: next });
				return next;
			}
			return cached.props;
		}

		function get_range_context(
			range: Attachment,
			index: number,
			node_index: number
		): NodeArrayAttachmentContext {
			const node = svedit.session.get(range.node_id);
			const is_start = node_index === range.start_offset;
			const is_end = node_index === range.end_offset - 1;

			return {
				...range,
				index,
				node,
				is_start,
				is_middle: !is_start && !is_end,
				is_end
			};
		}

		function get_covering_ranges(
			ranges: Attachment[],
			node_index: number
		): NodeArrayAttachmentContext[] {
			return ranges
				.map((range, index) => ({ range, index }))
				.filter(({ range }) => range.start_offset <= node_index && node_index < range.end_offset)
				.map(({ range, index }) => get_range_context(range, index, node_index));
		}

		function get_annotation_contexts(node_index: number): NodeArrayAttachmentContext[] {
			return get_covering_ranges(annotations.value, node_index);
		}

		function get_mark(node_index: number): NodeArrayAttachmentContext | null {
			// The single mark wrapping this node, or null. Mark exclusivity
			// guarantees at most one. Annotations never wrap and are exposed via
			// `annotations` instead.
			return get_covering_ranges(marks.value, node_index)[0] ?? null;
		}

		// The classes of the marks and annotations covering each node, see Node.
		// Kept per index, so a change of the array (a delete, say) wakes only
		// the nodes whose classes change, and none while it has no ranges.
		const range_class_map = computed(() => {
			const result = new Map<number, string>();
			const covered = new Set<number>();
			for (const range of [...marks.value, ...annotations.value])
				for (let index = range.start_offset; index < range.end_offset; index++) covered.add(index);
			for (const node_index of covered) {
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
				add_classes(get_mark(node_index), 'mark');
				for (const annotation of get_annotation_contexts(node_index))
					add_classes(annotation, 'anno');
				if (classes.length) result.set(node_index, classes.join(' '));
			}
			return result;
		});
		const range_classes = shallowReactive(new Map<number, string>());
		watch(
			range_class_map,
			(next) => {
				for (const node_index of [...toRaw(range_classes).keys()])
					if (!next.has(node_index)) range_classes.delete(node_index);
				for (const [node_index, classes] of next)
					if (toRaw(range_classes).get(node_index) !== classes)
						range_classes.set(node_index, classes);
			},
			{ flush: 'pre', immediate: true }
		);

		// The node selection in this array. Its gaps read their endpoints from
		// here. Read through the owning node's focus cell, so a selection
		// change re-evaluates only the arrays (and their gaps) of the nodes it
		// enters, leaves or moves in, not every array on every caret move.
		const node_selection = computed<NodeSelection | null>(() => {
			const selection = svedit.session.selection_in(rooted.value.slice(0, -1));
			return selection?.type === 'node' && paths_equal(selection.path, path.value)
				? selection
				: null;
		});
		// One active array per axis (see core's nesting.ts). The document's
		// top-level arrays stand in while the selection is in no array.
		const is_top_level = path.value.every((segment) => typeof segment !== 'number');
		const active = computed(
			() => registry.is_active(array_id.value) || (is_top_level && !registry.has_active_array)
		);
		// Per-offset flags for the items: the offsets holding a node selection
		// endpoint, and the index of the last node. A component checks its own
		// offset (`has`), so a selection or length change wakes only the gaps
		// and nodes whose flag flips. Reading node_selection or the length
		// itself would queue every gap and node of the array, and Vue scans
		// that queue once per component the following patch updates.
		const endpoints = shallowReactive(new Set<number>());
		const last_index = shallowReactive(new Set<number>());
		const sync_flags = (flags: Set<number>, next: number[]) => {
			for (const offset of [...toRaw(flags)]) if (!next.includes(offset)) flags.delete(offset);
			for (const offset of next) flags.add(offset);
		};
		watch(
			node_selection,
			(selection) =>
				sync_flags(endpoints, selection ? [selection.anchor_offset, selection.focus_offset] : []),
			{ flush: 'pre', immediate: true }
		);
		watch(
			() => node_ids.value.length,
			(length) => sync_flags(last_index, length ? [length - 1] : []),
			{ flush: 'pre', immediate: true }
		);
		// Mirrors the TextProperty pattern: a `focused` class follows
		// the model selection. Used by the CSS rule below to hide the empty-array
		// NodeGap while the caret is in the placeholder, so its <br> isn't a
		// second arrow-key stop (issue #260).
		const is_focused = computed(() => node_selection.value !== null);
		// Cardinality from the schema (min_items / max_items). A full array has
		// no room for another node, so its gaps and markers offer no insertion
		// point; at-min lets consumers style an array that can't lose a node.
		const definition = computed(() => svedit.session.inspect(rooted.value));
		const full = computed(() => {
			const length = node_ids.value.length;
			return !fits_cardinality(definition.value, length + 1, length);
		});
		const at_min = computed(() => {
			const length = node_ids.value.length;
			return !fits_cardinality(definition.value, length - 1, length);
		});

		provide<NodeArrayRenderContext>('node_array_meta', {
			items,
			item_key(node_index: number) {
				return items.keys[node_index];
			},
			item_id(node_index: number) {
				return item_ids[node_index];
			},
			get keys() {
				return keys.value;
			},
			get path() {
				return path.value;
			},
			get array_id() {
				return array_id.value;
			},
			get placeholder_key() {
				return placeholder_key.value;
			},
			get near() {
				return near.value;
			},
			get anchored() {
				return anchored.value;
			},
			get node_selection() {
				return node_selection.value;
			},
			get active() {
				return active.value;
			},
			is_endpoint(offset: number) {
				return endpoints.has(offset);
			},
			is_last(node_index: number) {
				return last_index.has(node_index);
			},
			range_classes(node_index: number) {
				return range_classes.get(node_index) ?? '';
			}
		});

		function render_nodes(nodes_slice: NodeId[], start_index: number): VNode[] {
			const children: VNode[] = [];
			const count = node_ids.value.length;
			const gap_key = `gap:${array_id.value}:`;
			nodes_slice.forEach((id, slice_index) => {
				const index = start_index + slice_index;
				const node = svedit.session.get(id);
				const key = keys.value[index];
				const child = get_child_props(key, index, get_mark(index), get_annotation_contexts(index));
				// The gap before a node is keyed with the node, so it stays with
				// the node across reorders (mirrors the keyed each block that
				// owned both the gap and the node), and with the array's id, which
				// it registers under: a gap never has to check either again.
				children.push(
					h(NodeGap.value, {
						key: `${gap_key}${key}`,
						array_path: path.value,
						offset: index,
						count,
						full: full.value
					})
				);
				const Component = svedit.session.config.node_components[node.type];
				if (Component) {
					children.push(h(Component, { key, ...child }));
				} else {
					children.push(h(UnknownNode, { key, path: child.path }));
				}
			});
			return children;
		}

		// The index computes the paths when asked
		const array_registration = use_register(
			() => array_id.value,
			(el) => svedit.dom_index.register_array(el, array_id.value, () => path.value)
		);
		const placeholder_registration = use_register(
			() => array_id.value,
			(el) => svedit.dom_index.register_placeholder(el, array_id.value, () => [...path.value, 0])
		);

		// We use the anchor of node_array in Overlays.vue to position the last insertion point in a horizontal layout based on the right edge of the container
		return () => {
			const { class: css_class, style, ...rest } = attrs;
			const extra_style = style_to_string(style);
			const children: VNode[] = [];
			const count = node_ids.value.length;
			// Drops the props of keys that left the array
			const live_keys = new Set(keys.value);
			for (const key of child_props.keys()) {
				if (!live_keys.has(key)) child_props.delete(key);
			}

			// The array's flow box, which the row gaps and markers read their flow
			// direction and reference gap from (see the styles below). The first
			// child, so it is laid out before every box that anchors to it. Never
			// empty: Chrome treats an empty non-editable element as a caret stop.
			if (svedit.editable && anchored.value) {
				const first = count ? `--n-${keys.value[0]}` : `--a-${array_id.value}`;
				const second = count >= 2 ? ` --_s: --n-${keys.value[1]};` : '';
				children.push(
					h(
						'div',
						{
							key: 'array-flow',
							class: ['svedit-array-flow', { pair: count >= 2 }],
							'aria-hidden': 'true',
							contenteditable: 'false',
							style: `anchor-name: --flow-${array_id.value}; --_array: --a-${array_id.value}; --_f: ${first};${second}`
						},
						[h('span')]
					)
				);
			}

			if (count === 0 && svedit.editable) {
				children.push(
					withDirectives(
						h(
							'div',
							{
								key: 'empty-node-placeholder',
								...placeholder_registration,
								class: 'empty-node-placeholder',
								'data-type': 'node',
								style: `anchor-name: --n-${placeholder_key.value};`
							},
							[
								h(NodeGap.value, {
									key: `gap:${array_id.value}`,
									array_path: path.value,
									offset: 0,
									count: 0,
									empty: true,
									full: full.value
								})
							]
						),
						[
							[
								vAttach,
								{
									key: 'empty-node-placeholder',
									attach: registry.track_node(items, EMPTY_KEY)
								}
							]
						]
					)
				);
			}

			fragments.value.forEach((fragment, fragment_index) => {
				if (fragment.type === 'nodes') {
					children.push(...render_nodes(fragment.nodes, fragment.start_index));
				} else if (fragment.type === 'mark') {
					const MarkComponent = svedit.session.config.node_components[fragment.node.type];
					if (MarkComponent) {
						children.push(
							h(
								MarkComponent,
								{
									key: `fragment:${fragment_index}`,
									path: [...path.value, 'marks', fragment.mark_index, 'node_id']
								},
								{ default: () => render_nodes(fragment.nodes, fragment.start_index) }
							)
						);
					} else {
						children.push(...render_nodes(fragment.nodes, fragment.start_index));
					}
				}
			});

			if (count > 0) {
				children.push(
					h(NodeGap.value, {
						key: `gap:${array_id.value}:`,
						array_path: path.value,
						offset: count,
						count,
						full: full.value
					})
				);
			}
			if (svedit.editable && NodeGapMarkers.value) {
				children.push(
					h(NodeGapMarkers.value, {
						key: 'gap-markers',
						path: path.value,
						count,
						full: full.value
					})
				);
			}

			return withDirectives(
				h(
					props.tag,
					{
						...rest,
						...array_registration,
						class: [
							css_class,
							{ focused: is_focused.value, 'is-full': full.value, 'at-min': at_min.value }
						],
						'data-type': 'node_array',
						'data-array-id': array_id.value,
						style: `${anchored.value ? `anchor-name: --a-${array_id.value};` : ''}${
							extra_style ? ` ${extra_style}` : ''
						}`
					},
					children
				),
				// Registered by its state, so path shifts don't register it again
				[[vAttach, { key: 'node-array', attach: registry.track_array(items) }]]
			);
		};
	}
});
</script>

<style>
/*
 * A node array is not positioned: the gap chrome inside it (gaps,
 * markers, the flow box) is absolutely positioned against an ancestor
 * and anchored to the array and its nodes, and an element can only
 * anchor to descendants of its containing block. Zero specificity, so
 * it only states the default. A consumer who positions an array
 * (position: relative) makes it the chrome's containing block: gaps
 * between nodes keep their place, but the gaps and markers before the
 * first and after the last node can no longer reach outside the array
 * and lie over those nodes instead. To give an array a positioned box,
 * e.g. for an absolutely positioned empty placeholder, position a
 * wrapper around it (the demo's Story does this for its buttons).
 */
:where([data-type='node_array']) {
	position: static;
}

/*
 * The array's flow, measured once (read by row flow only).
 *
 * A hidden box the gaps and markers of a row array read from. Its left
 * edge sits one pixel along the flow from the containing block's centre,
 * so `sign(anchor(flow left) - 50%)` is the flow's sign, one anchor():
 * +1 when the array advances to the right, -1 to the left
 * (`flex-direction: row-reverse`, or `direction: rtl`). Its width is the
 * reference gap, the whitespace between the first two nodes, which a
 * marker at a wrap or after the last node is narrowed to (the minimum
 * gap when the two do not share a row).
 *
 * The sign comes from the first two nodes when they share a row (they
 * do not overlap along it, with half a pixel of tolerance; the second
 * lies further along) and from the writing direction otherwise: the
 * first node's self-end minus its self-start, read in this box's
 * direction, which is the array's (the array's own box when it is
 * empty), or the array's own when the first node has no width; a zero
 * sign (no width anywhere) counts as +1, so the gaps never collapse
 * onto the whole containing block. Both are odd under reflection, so
 * in `right`, where every anchor() is measured from the other edge, the
 * sign flips and the two
 * insets agree. The reference gap takes each node's nearer and further
 * edge (min and max of left and right), which also swap there.
 *
 * A known limit: the writing direction follows `direction`, not
 * `flex-direction`. A `row-reverse` row whose first two nodes do not
 * share a line (a lone node, or the second wrapped away) reads as
 * running the writing direction's way, so its gaps are mirrored until
 * a second node joins the first one's line.
 *
 * Why a box and not a custom property on the array: a custom property
 * holding anchor() is not evaluated where it is declared but
 * substituted, as text, into every declaration that reads it, and read
 * in a dozen places per gap it multiplied every inset into tens of
 * thousands of characters. Measured here, the sign is one anchor()
 * away. Positioned before the gaps, in the same containing block, so it
 * is laid out before them. The array's own anchors fall back to the
 * containing block, which is the array itself when it is positioned.
 */
.svedit-array-flow {
	position: absolute;
	visibility: hidden;
	pointer-events: none;
	margin: 0;
	padding: 0;
	border: 0;
	min-width: 0;
	top: 0;
	height: 0;
	overflow: hidden;
	--_wd: sign(
		2 *
			sign(
				(anchor(var(--_f) self-end, 1px) - anchor(var(--_f) self-start, 0px)) * 1000 +
					anchor(var(--_array) self-end, 1px) - anchor(var(--_array) self-start, 0px)
			) +
			1
	);
	--_d: var(--_wd);
	--_rg: 0px;
	left: calc(50% + var(--_d) * 1px);
	right: calc(50% + var(--_d) * 1px - var(--_rg));
}
.svedit-array-flow.pair {
	--_fl: anchor(var(--_f) left, 0px);
	--_fr: anchor(var(--_f) right, 0px);
	--_sl: anchor(var(--_s) left, 0px);
	--_sr: anchor(var(--_s) right, 0px);
	--_room: max(
		min(var(--_sl), var(--_sr)) - max(var(--_fl), var(--_fr)),
		min(var(--_fl), var(--_fr)) - max(var(--_sl), var(--_sr))
	);
	--_pair: max(0, sign(var(--_room) + 0.5px));
	--_d: sign(var(--_pair) * (var(--_sl) + var(--_sr) - var(--_fl) - var(--_fr)) + var(--_wd) * 1px);
	/* Nodes that do not share a row (one per row, a single column)
	   leave no gap to measure. That is not a zero gap, where markers
	   straddle their seams: the markers take the minimum gap and sit
	   clear of the node, like an edge marker. */
	--_rg: calc(
		var(--_pair) * max(0px, var(--_room)) + (1 - var(--_pair)) *
			var(--node-caret-gap-min-size, 16px)
	);
}
/* No column inset reads the flow box (see the column rules in
   NodeGap), so a column has no box and no anchor name to look up */
@container style(--row: 0) {
	.svedit-array-flow {
		display: none;
	}
}

/* position: relative makes this the containing block for the gap's
   .svedit-selectable, which fills it via inset:0. You may override to
   position: absolute, e.g. so an empty array doesn't occupy flow
   space; it is still a containing block. Then also position a wrapper
   around the node array (not the array itself, see above), so this
   placeholder's inset:0 resolves against it. */
:where(.empty-node-placeholder) {
	position: relative;
	inset: 0;
	min-height: 40px;
	min-width: 24px;
	cursor: pointer;
}
</style>
