import { useContext, useMemo } from 'react';
import NodeCaret from './NodeCaret.js';
import { NodeArrayMetaContext, useSveditContext } from './context.js';
import { useSvedit } from './hooks.js';
import { keys_source } from './node_visibility.js';
import { shallow_equal, useSnapshot, useVersion } from './reactive.js';
import { class_names } from './react_utils.js';
import { serialize_path } from '@svedit/core';
import type { CSSProperties, ReactNode } from 'react';
import type { DocumentPath, Subscribable, SveditRenderContext } from './types.js';
import './NodeGapMarkers.css';

/**
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ MUST RULES — do not violate when modifying this file            │
 * ├─────────────────────────────────────────────────────────────────┤
 * │ 1. Edge markers (gap-edge.first / gap-edge.last) MUST render    │
 * │    OUTSIDE the node-array container — they extend into the     │
 * │    whitespace above/below (column) or left/right (row) of the  │
 * │    first/last node. They only clamp inward when the consumer   │
 * │    explicitly opts in via --node-caret-boundary(-x/-y).        │
 * │ 2. Markers MUST NEVER cover nodes. Mid markers stay in the      │
 * │    whitespace between nodes, edge markers outside the node      │
 * │    array bounds. They follow the gaps, with the same intended   │
 * │    overlaps (markers have pointer-events: none, so these only   │
 * │    paint):                                                      │
 * │    - A mid marker whose whitespace is narrower than --_gm is    │
 * │      centred on it and may overlap each neighbour by up to      │
 * │      --_gm / 2.                                                 │
 * │    - An edge marker clamped by --node-caret-boundary closer     │
 * │      than --_gm to its node reaches into the node by up to      │
 * │      --_gm.                                                     │
 * │    - Edge markers of a nested array extend outward (rule 1), so │
 * │      they may lie over a touching node of the enclosing array.  │
 * │ 3. Nodes that overlap each other leave no whitespace. The mid   │
 * │    marker then sits on the seam one sees, with its gap: the     │
 * │    next node's leading edge, or the previous node's trailing    │
 * │    edge while that node is lifted (NodeGap, lifts_previous).    │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Renders insertion gap markers for a single node_array.
 *
 * Lives inside NodeArrayProperty so it inherits the --row CSS variable.
 * Uses var(--row, 1) with the * 9999999 multiplier trick to switch between
 * column and row positioning/visuals in pure CSS — no container queries.
 *
 * Reads visibility state directly from the registry and subscribes to
 * this array's store only, so the component re-evaluates when THIS
 * array's visible-index set or edge state changes.
 *
 * The active marker (the one carrying the caret) additionally renders the
 * consumer's `system_components.node_gap_tools` component when configured
 * — an extension point for gap-scoped tools (e.g. an insert button).
 * Rendering inside the marker means the tool inherits --row for
 * orientation-aware styling and shows/hides together with the caret.
 * The marker has pointer-events: none — interactive tools must set
 * pointer-events: auto themselves.
 *
 * In a full array (`full`, schema max_items) the markers are hidden,
 * except the active one, so the caret stays visible.
 */
type GapMarker = {
	key: string;
	offset: number;
	type: string;
	vars: CSSProperties;
	is_first: boolean;
	is_last: boolean;
	has_pair: boolean;
	/** An edge marker of an array that is not active, see "Which gaps show" in NodeGap */
	idle: boolean;
	/** The nodes before and after a marker between two nodes, by key */
	previous?: string;
	next?: string;
};

const NO_GAP_CLASSES: Array<string | undefined> = [];
const NO_SOURCES: Subscribable[] = [];

export type NodeGapMarkersProps = {
	path: DocumentPath;
	count: number;
	/** Whether the array holds its schema's max_items, so its markers offer no insertion point */
	full?: boolean;
};

function parse_vars(vars: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const declaration of vars.split(';')) {
		if (!declaration) continue;
		const index = declaration.indexOf(':');
		result[declaration.slice(0, index)] = declaration.slice(index + 1);
	}
	return result;
}

export default function NodeGapMarkers({ path, count, full = false }: NodeGapMarkersProps) {
	const svedit = useSveditContext() as SveditRenderContext;
	const registry = svedit.visibility_registry;
	const path_str = serialize_path(path);
	const visible = registry.get_array_indices(path_str);
	const array_version = useVersion(registry.get_array_store(path_str));
	// The array's id and item keys, as rendered with these markers
	const node_array = useContext(NodeArrayMetaContext)!;
	const keys = node_array.keys;
	const array_id = node_array.array_id;
	const placeholder_key = node_array.placeholder_key;

	const { NodeGapTools, caret_offset } = useSvedit((context) => {
		// Only a node caret in this array marks one of its gaps, so read the
		// selection while it is in this array: a caret moving elsewhere then
		// skips the markers of every other array
		const s = context.session.selection_at(path);
		const caret_offset =
			s?.type === 'node' && s.anchor_offset === s.focus_offset ? s.anchor_offset : null;
		return {
			NodeGapTools: context.session.config.system_components?.node_gap_tools,
			caret_offset
		};
	}, shallow_equal);

	const active = useSnapshot([node_array.active_source], () => node_array.active);
	// A marker follows its gap, which steps back beside a node that holds
	// the selection while the array is not active (NodeGap, "Which gaps
	// show"). At most one node of the array holds it. Read for the near nodes
	// of an array that is not active only, and subscribed to by their keys,
	// so a caret moving elsewhere wakes no markers.
	const holder_sources = useMemo(() => {
		void array_version;
		if (active) return NO_SOURCES;
		const near_keys: string[] = [];
		for (const index of visible) if (index >= 0 && index < keys.length) near_keys.push(keys[index]);
		return near_keys.length ? [keys_source(registry.pins, near_keys)] : NO_SOURCES;
	}, [registry, visible, array_version, keys, active]);
	const holder = useSnapshot(holder_sources, () => {
		if (active) return null;
		for (const index of visible) {
			const key: string | undefined = keys[index];
			if (key !== undefined && registry.holds_selection(key)) return key;
		}
		return null;
	});

	const my_gaps = useMemo<GapMarker[]>(() => {
		void array_version;
		const edge_state = registry.edge_map.get(path_str);
		const shows = (index: number) => keys[index] !== holder;
		// A marker is known by the node after its gap, never by its offset, so
		// an insert elsewhere in the array keeps the markers on screen as they are
		const slot_of = (offset: number) => `${array_id}-${keys[offset] ?? '__end'}`;
		const anchor = (index: number) => `--n-${keys[index]}`;
		const array_vars = `;--_array:--a-${array_id};--_flow:--flow-${array_id}`;
		const has_pair = count >= 2;

		const result: GapMarker[] = [];

		if (count === 0) {
			if (visible.has(0)) {
				const key = slot_of(0);
				result.push({
					key,
					offset: 0,
					type: 'gap-empty',
					vars: {
						...parse_vars(
							`--_ct:--g-${placeholder_key}-before;--_ref:--n-${placeholder_key}${array_vars}`
						),
						anchorName: `--gm-${key}`
					} as CSSProperties,
					is_first: true,
					is_last: true,
					has_pair: false,
					idle: false
				});
			}
			return result;
		}

		// Iterate visible indices (O(K)) instead of 0..count (O(N)) — at
		// 1000 nodes with ~30 visible, this drops 1001 set/map reads per
		// re-derivation to ~30. Filter stale indices >= count that may
		// briefly remain after a node delete.
		const sorted: number[] = [];
		for (const i of visible) {
			if (i >= 0 && i < count) sorted.push(i);
		}
		sorted.sort((a, b) => a - b);
		if (sorted.length === 0) return result;

		const offsets: number[] = [];
		function add_offset(offset: number) {
			if (!offsets.includes(offset)) offsets.push(offset);
		}

		// Emissions accumulate in ascending offset order, so iterating
		// `offsets` later doesn't need a sort.
		// Edge gap-before: emit if node 0 is in the near set AND the
		// edge_map says the first node has reached the array's leading
		// edge. edge_map is the scroll-aware BCR check that replaces
		// the stale IO clip_map for edge nodes.
		if (sorted[0] === 0 && edge_state?.first === true && shows(0)) {
			add_offset(0);
		}
		// Mid gaps: between consecutive visible nodes. The gap at offset N
		// sits between node N-1 and node N — emit when both are visible.
		for (let i = 0; i < sorted.length - 1; i++) {
			if (sorted[i + 1] !== sorted[i] + 1) continue;
			if (shows(sorted[i]) && shows(sorted[i + 1])) add_offset(sorted[i + 1]);
		}
		// Edge gap-after.last: same gate as gap-before but on the trailing edge.
		if (sorted[sorted.length - 1] === count - 1 && edge_state?.last === true && shows(count - 1)) {
			add_offset(count);
		}

		for (const offset of offsets) {
			const is_first = offset === 0;
			const is_last = offset === count;

			let type: string, vars: string;
			if (is_first || is_last) {
				type = 'gap-edge';
				const adjacent = is_first ? 0 : count - 1;
				vars = `--_ct:--g-${keys[adjacent]}-${is_first ? 'before' : 'after'};--_ref:${anchor(adjacent)}${array_vars}`;
			} else {
				type = 'gap-mid';
				vars = `--_ct:--g-${keys[offset - 1]}-after;--_ref:${anchor(offset - 1)};--_next:${anchor(offset)}${array_vars}`;
			}

			const key = slot_of(offset);
			result.push({
				key,
				offset,
				type,
				vars: { ...parse_vars(vars), anchorName: `--gm-${key}` } as CSSProperties,
				is_first,
				is_last,
				has_pair,
				idle: type === 'gap-edge' && !active,
				previous: type === 'gap-mid' ? keys[offset - 1] : undefined,
				next: type === 'gap-mid' ? keys[offset] : undefined
			});
		}
		return result;
	}, [
		registry,
		visible,
		path_str,
		count,
		array_version,
		keys,
		array_id,
		placeholder_key,
		active,
		holder
	]);

	// The seam after a lifted node is that node's trailing edge, see
	// `lifts_previous` in NodeGap, which decides the same for the gap.
	// Subscribed to the pins of the nodes beside the markers on screen, and
	// read as the slots of the lifted markers, joined: the markers render
	// again when that set changes, not whenever the selection moves.
	const lift_sources = useMemo(() => {
		const beside = new Set<string>();
		for (const gap of my_gaps) {
			if (gap.previous === undefined || gap.next === undefined) continue;
			beside.add(gap.previous);
			beside.add(gap.next);
		}
		return beside.size ? [keys_source(registry.pins, [...beside])] : NO_SOURCES;
	}, [registry, my_gaps]);
	const lifted = useSnapshot(lift_sources, () => {
		let slots = '';
		for (const gap of my_gaps) {
			if (gap.previous === undefined || gap.next === undefined) continue;
			if (
				(registry.holds_selection(gap.previous) || registry.is_selected(gap.previous)) &&
				!registry.is_selected(gap.next)
			) {
				slots += `${gap.key} `;
			}
		}
		return slots;
	});
	const lifted_slots = useMemo(() => (lifted ? new Set(lifted.split(' ')) : null), [lifted]);

	// Extra classes from the consumer's node_gap_class, one per gap. Computed
	// in a selector so session state it reads keeps the classes current.
	const gap_classes = useSvedit((context) => {
		const node_gap_class = context.session.config.node_gap_class;
		if (!node_gap_class) return NO_GAP_CLASSES;
		return my_gaps.map((gap) => node_gap_class(path, gap.offset, context.session));
	}, shallow_equal);

	return (
		<>
			{my_gaps.map((gap, index) => {
				const is_active = gap.offset === caret_offset;
				// A marker must never be empty: Chrome treats an empty non-editable element as a
				// caret stop, so ArrowRight in the last gap would move the caret into the node array
				const children: ReactNode[] = [<span key="anchor" className="gap-marker-anchor" />];
				if (is_active) {
					children.push(<NodeCaret key="caret" />);
					if (NodeGapTools) {
						children.push(
							<NodeGapTools
								key="tools"
								path={path}
								offset={gap.offset}
								is_first={gap.is_first}
								is_last={gap.is_last}
							/>
						);
					}
				}
				return (
					<div
						key={gap.key}
						className={class_names(
							'gap-marker',
							gap.type,
							gap_classes[index],
							is_active && 'active',
							gap.is_first && 'first',
							gap.is_last && 'last',
							gap.has_pair && 'pair',
							gap.idle && 'idle',
							full && 'full'
						)}
						style={
							lifted_slots?.has(gap.key)
								? ({ ...gap.vars, '--_pf': '1' } as CSSProperties)
								: gap.vars
						}
						ref={(el) =>
							el
								? svedit.dom_index.register_marker(
										el,
										() => path,
										() => gap.offset
									)
								: undefined
						}
						contentEditable={false}
					>
						{children}
					</div>
				);
			})}
		</>
	);
}
