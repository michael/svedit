import { useContext, useMemo } from 'react';
import { useAttach, useLatest } from './attach.js';
import { NodeArrayMetaContext, useSveditContext } from './context.js';
import { useSnapshot, shallow_equal } from './reactive.js';
import { serialize_path, should_position_gap } from '@svedit/core';
import { EMPTY_KEY, keys_source } from './node_visibility.js';
import { class_names } from './react_utils.js';
import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import type {
	DocumentPath,
	NodeArrayRenderContext,
	Subscribable,
	SveditRenderContext
} from './types.js';
import './NodeGap.css';

/**
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ MUST RULES — do not violate when modifying this file            │
 * ├─────────────────────────────────────────────────────────────────┤
 * │ 1. Edge gaps (gap-before at offset 0 / gap-after.last) MUST      │
 * │    render OUTSIDE the node-array container — they extend into   │
 * │    the whitespace above/below (column) or left/right (row) of   │
 * │    the first/last node. They only clamp when the consumer       │
 * │    explicitly opts in via --node-caret-boundary(-x/-y).         │
 * │ 2. Gaps MUST NEVER cover nodes. They render in the whitespace   │
 * │    between nodes (mid gaps) or outside the node array bounds    │
 * │    (edge gaps). The geometry allows three overlaps; they are    │
 * │    intended, do not "fix" them:                                 │
 * │    - A mid gap whose whitespace is narrower than --_gm is       │
 * │      centred on it and may overlap each neighbour by up to      │
 * │      --_gm / 2 (touching nodes, zero-gap grids).                │
 * │    - An edge gap clamped by --node-caret-boundary closer than   │
 * │      --_eg to its node keeps its size and reaches into the      │
 * │      node by up to --_eg.                                       │
 * │    - Edge gaps of a nested array extend outward (rule 1), so    │
 * │      they may lie over a touching node of the enclosing array.  │
 * │ 3. Nodes that overlap each other leave no whitespace. The gap   │
 * │    then sits on the seam one sees: the next node's leading      │
 * │    edge, or the previous node's trailing edge while that node   │
 * │    is lifted (lifts_previous).                                  │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Invisible keyboard caret selectable and gap hit area.
 *
 * Rendered as a sibling of Node elements inside NodeArrayProperty,
 * interleaved between nodes in DOM order. This ensures:
 * - Correct DOM order for native drag-to-select across nodes
 * - No containing-block issues from transform/filter/will-change on nodes
 *
 * Always present in the DOM when editable (stable structure for
 * selection anchoring, scrollTo, etc.). Anchor positioning is
 * activated lazily via the `.positioned` class, derived from the
 * visibility registry's array_indices / edge_map through a snapshot
 * subscribed to this array's store, so a registry write only
 * re-evaluates the gaps of the affected array. Applying the class
 * declaratively (instead of imperative classList toggles) means it
 * survives DOM recreation without a document change (e.g. dev-mode HMR).
 *
 * A gap holding a node selection endpoint is never culled: the browser
 * moves a selection endpoint out of a display:none element on the next
 * drag or shift+click, which pulls the adjacent node into the selection.
 * The registry derives the endpoints from the session, by the key of the
 * item after the gap; the gap reads its own there, and a custom gap is
 * passed `is_selection_endpoint`. The gap then carries
 * `.selection-endpoint` and keeps a 0×0 box. A custom gap that culls must
 * keep that gap rendered too.
 *
 * `position-visibility: anchor-visible` does NOT skip anchor
 * resolution — the browser resolves all anchor() then hides the
 * result. The `.positioned` class toggle is required to prevent
 * O(N) anchor resolution on every layout pass.
 *
 * Row/column detection uses var(--row, 1) with the * 9999999px multiplier
 * trick, which works in every browser. A column (a literal `--row: 0`)
 * also gets cheaper insets through a @container style() query, where the
 * browser supports one (see the styles).
 *
 * If you override this component via `system_components.node_gap`, make
 * sure your custom component also handles read-only mode by rendering a
 * plain `.node-gap` placeholder without editable internals.
 */
export type NodeGapProps = {
	array_path: DocumentPath;
	offset: number;
	count: number;
	empty?: boolean;
	/** Whether this gap holds the anchor or focus of a node selection in its array */
	is_selection_endpoint?: boolean;
};

const NO_SOURCES: Subscribable[] = [];

// The key a gap's selection endpoint is known by: that of the node after it
function endpoint_key(node_array: NodeArrayRenderContext, offset: number, empty: boolean): string {
	return (empty ? undefined : node_array.keys[offset]) ?? EMPTY_KEY;
}

/**
 * Whether the gap at `offset` holds an endpoint of a node selection in its
 * array, for a custom gap component (see NodeArrayProperty). A selection
 * that moves wakes the gaps it leaves and enters, and no others.
 */
export function useSelectionEndpoint(offset: number, empty: boolean): boolean {
	const registry = (useSveditContext() as SveditRenderContext).visibility_registry;
	const node_array = useContext(NodeArrayMetaContext)!;
	const array_id = node_array.array_id;
	const key = endpoint_key(node_array, offset, empty);
	const sources = useMemo(
		() => [node_array.store, registry.endpoint_source(array_id, key)],
		[node_array, registry, array_id, key]
	);
	return useSnapshot(sources, () =>
		registry.is_selection_endpoint(node_array.array_id, endpoint_key(node_array, offset, empty))
	);
}

// Where gaps of nested arrays share a spot, the deepest is on top and
// takes the press. Pressing again on the same spot sends it to the back,
// so the press reaches the next one. That lasts only while the pointer
// stays: a press somewhere else, or after the pointer has moved away,
// starts at the deepest gap again.
let pressed_at: { x: number; y: number } | null = null;
function forget_presses(event: { clientX: number; clientY: number }) {
	if (!pressed_at) return;
	if (Math.hypot(event.clientX - pressed_at.x, event.clientY - pressed_at.y) < 4) return;
	pressed_at = null;
	document.removeEventListener('pointermove', forget_presses);
	document.querySelectorAll('.svedit-selectable[data-sent-to-back]').forEach((prev) => {
		prev.removeAttribute('data-sent-to-back');
	});
}
function cycle_z_index(event: PointerEvent<HTMLDivElement>) {
	// A touch sends no move before its press
	forget_presses(event);
	const el = event.currentTarget;
	if (el.hasAttribute('data-sent-to-back')) {
		document.querySelectorAll('.svedit-selectable[data-sent-to-back]').forEach((prev) => {
			prev.removeAttribute('data-sent-to-back');
		});
	}
	el.setAttribute('data-sent-to-back', '');
	// Once every gap under the press has had its turn, the next press
	// starts at the deepest again
	const under = document
		.elementsFromPoint(event.clientX, event.clientY)
		.filter((other) => other.matches('.svedit-selectable'));
	if (under.every((other) => other.hasAttribute('data-sent-to-back'))) {
		for (const other of under) other.removeAttribute('data-sent-to-back');
	}
	pressed_at = { x: event.clientX, y: event.clientY };
	document.addEventListener('pointermove', forget_presses);
}

// A second or third press in quick succession is a double or triple click
// to the browser, which then selects a word or a block around the gap: a
// range across the neighbouring nodes. On a gap such a press steps to the
// next level like any other, so the gap places the caret itself.
function keep_caret(event: MouseEvent<HTMLDivElement>) {
	if (event.detail < 2) return;
	event.preventDefault();
	window.getSelection()?.collapse(event.currentTarget, 0);
}

export default function NodeGap({
	array_path,
	offset,
	count,
	empty = false,
	is_selection_endpoint: endpoint_prop
}: NodeGapProps) {
	const svedit = useSveditContext() as SveditRenderContext;
	const registry = svedit.visibility_registry;
	const is_first = offset === 0;
	const is_last = offset === count;
	const type = is_first ? 'gap-before' : 'gap-after';
	const path_str = serialize_path(array_path);
	// get_array_indices / get_array_store lazily create the (stable) state
	// for this array; the snapshot below re-evaluates only on its writes.
	const near_indices = registry.get_array_indices(path_str);
	const array_store = registry.get_array_store(path_str);

	// The array's id and item keys, shared by its gaps
	const node_array = useContext(NodeArrayMetaContext)!;

	// Whether the gap holds an endpoint of a node selection is read in the
	// gap's one subscription, unless a wrapper passes it
	const own_array_id = node_array.array_id;
	const own_key = endpoint_key(node_array, offset, empty);
	const gap_sources = useMemo(
		() => [svedit, array_store, node_array.store, registry.endpoint_source(own_array_id, own_key)],
		[svedit, array_store, node_array, registry, own_array_id, own_key]
	);

	const {
		is_editable,
		near,
		array_id,
		placeholder_key,
		next_key,
		previous_key,
		before_last,
		is_selection_endpoint
	} = useSnapshot(
		gap_sources,
		() => {
			const is_selection_endpoint =
				endpoint_prop ??
				registry.is_selection_endpoint(
					node_array.array_id,
					endpoint_key(node_array, offset, empty)
				);
			const is_editable = svedit.editable;
			const near =
				is_editable &&
				should_position_gap(
					empty ? 'empty' : is_first ? 'first' : is_last ? 'last' : 'mid',
					(side) => near_indices.has(side === 'before' ? offset - 1 : offset),
					() => registry.edge_map.get(path_str)
				);
			const keys = node_array.keys;
			// The node after the gap, none after the last node and in an empty array
			const next_key: string | undefined = empty ? undefined : keys[offset];
			// The other names the gap's anchors are made of. Only gaps that
			// can have a box need them. Leaving them out elsewhere spares
			// off-screen gaps a render when their neighbors change.
			let previous_key = '';
			let before_last: string | null = null;
			if (near || is_selection_endpoint) {
				if (!empty && offset > 0) previous_key = String(keys[offset - 1] ?? '');
				// The last gap also needs the node before the last one, which it must not cover
				if (is_last && count >= 2) before_last = String(keys.at(-2));
			}
			return {
				is_editable,
				near,
				array_id: node_array.array_id,
				placeholder_key: node_array.placeholder_key,
				next_key: next_key ?? '',
				previous_key,
				before_last,
				is_selection_endpoint
			};
		},
		shallow_equal
	);

	// Which gaps show.
	//
	// Every gap shows wherever the selection is, so the insertion points do
	// not come and go with the caret. Where an edge gap of a nested array
	// shares its seam with a gap of an array around it that flows the same
	// way, both show: the nested edge keeps to a narrow band at its own node
	// and the deepest gap under a press takes it. Which way the arrays flow
	// is CSS and changes with the layout, so NodeGap.css tells such an edge
	// by a style query (see "Where arrays nest" in docs/insertion-geometry.md).
	//
	// Nearness alone decides whether the gap has a box. A gap off screen
	// does not subscribe to the selection.
	const positioned = near;
	const reads_holders = near && !empty;
	const sources = useMemo(() => {
		if (!reads_holders) return NO_SOURCES;
		const beside = [next_key, previous_key].filter((key) => key !== '');
		return [keys_source(registry.pins, beside)];
	}, [registry, reads_holders, next_key, previous_key]);

	// Whether the seam between two overlapping nodes is the trailing edge of
	// the node before the gap (the registry's `lifts_previous`, which the
	// marker asks too). A gap between two nodes only, and read only while
	// positioned, from the pins of its own two neighbours.
	const lifts_previous = useSnapshot(
		sources,
		() =>
			reads_holders &&
			next_key !== '' &&
			previous_key !== '' &&
			registry.lifts_previous(previous_key, next_key)
	);

	// The gap's anchors, by the names of the nodes beside it, never by their
	// indexes: an insert elsewhere in the array rewrites no gap. Only gaps
	// with a box carry them, which spares the others an anchor name.
	let owner: string | null = null;
	let next: string | null = null;
	if (positioned || is_selection_endpoint || empty) {
		// A name no element carries stands in after the last node, so
		// anchor() takes its fallback
		next = (empty ? placeholder_key : next_key) || '__no-anchor';
		// The node the gap belongs to: the first node for the gap before
		// it, else the previous node; the placeholder in an empty array
		owner = empty ? placeholder_key : previous_key || next_key;
	}

	// Registered by the array's id and the name of the node after the gap, so
	// index shifts don't register the gap again
	const latest = useLatest({ array_path, offset });
	const ref = useAttach(`${array_id}:${next_key}`, (el) =>
		svedit.dom_index.register_gap(
			el,
			array_id,
			next_key,
			() => latest.current.array_path,
			() => latest.current.offset
		)
	);

	if (!is_editable) return <div className="node-gap"></div>;

	let gap_style: CSSProperties | undefined;
	if (owner !== null) {
		const vars: Record<string, string> = {
			'--_ref': `--n-${owner}`,
			'--_next': `--n-${next}`,
			'--_array': `--a-${array_id}`,
			'--_flow': `--flow-${array_id}`
		};
		if (before_last !== null) vars['--_bl'] = `--n-${before_last}`;
		if (lifts_previous) vars['--_pf'] = '1';
		gap_style = vars as CSSProperties;
	}

	return (
		<div
			className={class_names(
				'node-gap',
				is_first ? 'gap-before' : 'gap-after',
				empty && 'empty',
				is_last && 'last',
				positioned && 'positioned',
				is_selection_endpoint && 'selection-endpoint'
			)}
			ref={ref}
			data-type={type}
			style={gap_style}
		>
			<div
				className="svedit-selectable"
				style={
					owner !== null
						? ({ anchorName: `--g-${owner}-${is_first ? 'before' : 'after'}` } as CSSProperties)
						: undefined
				}
				onPointerDown={cycle_z_index}
				onMouseDown={keep_caret}
			>
				<br />
			</div>
		</div>
	);
}
