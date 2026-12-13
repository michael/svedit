// Geometry and paint oracle for the node gap chrome.
//
// It reads state only (getBoundingClientRect and getComputedStyle) over every
// gap marker, gap selectable, node caret (`.caret`, or `.svedit-caret` in
// React), node and property selection overlay
// and empty-array placeholder, including their ::before and ::after boxes.
// A value-preserving CSS rewrite leaves a capture identical; a slip shows up
// as one moved or repainted box.
//
// Two ways to run it:
//
// - Headless, over the demo document, in each binding (the usual way):
//     VITE_ORACLE=before pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
//     VITE_ORACLE=before pnpm --filter @svedit/react exec vitest run src/test/oracle_capture.test.ts
//     VITE_ORACLE=before pnpm --filter @svedit/vue exec vitest run src/test/oracle_capture.test.ts
//   Each writes one JSON file per selection state to
//   .vitest/oracle/<binding>/<VITE_ORACLE>/ at the repository root. Compare
//   two captures with scripts/oracle_diff.mjs (it exits 1 on any difference).
//
// - In a page: paste this whole file into the browser console on a page
//   whose gaps are all positioned (a session with `visibility_culling: false`),
//   with a fixed viewport, after `await document.fonts.ready` and
//   `scrollTo(0, 0)`. Then:
//     window.__oracle_capture()     -> { n, digest, bytes, collisions, boxes }
//     window.__oracle_save_base()   -> stores the capture in localStorage
//     window.__oracle_check(limit)  -> diffs the page against the stored base
//     window.__oracle_keys()        -> one hash per box
//     window.__oracle_diff(a, b)    -> differences between two captures
//     window.__oracle_states(session) -> the selection states the headless
//                                      capture walks, for a given session
//
// Keys look like `marker <array id> <slot>`, with the array id spelled
// `<owner node id>__<property>` and the slot counted in nodes, and an overlay
// is keyed by what its anchor points at. Nothing in a key or a box is a path or
// an anchor name, so a build that names by path and one that names by key
// produce comparable captures. Two elements that resolve to
// the same key (two editors on one document, an array that cannot be read) are
// never overwritten: the second gets a `#2` suffix and the key is listed in
// `collisions`, which the headless capture requires to be empty.
//
// `calc(0% + 1px)` and `1px` are the same background-size; `norm` folds that
// serialization difference.
(() => {
	const PROPS = [
		'display',
		'position',
		'visibility',
		'opacity',
		'z-index',
		'top',
		'right',
		'bottom',
		'left',
		'width',
		'height',
		'min-width',
		'min-height',
		'color',
		'background-color',
		'background-image',
		'background-size',
		'background-position',
		'background-repeat',
		'mask-image',
		'mask-size',
		'mask-position',
		'mask-composite',
		'mask-repeat',
		'border-top-width',
		'border-top-style',
		'border-top-color',
		'border-right-width',
		'border-right-style',
		'border-right-color',
		'border-bottom-width',
		'border-bottom-style',
		'border-bottom-color',
		'border-left-width',
		'border-left-style',
		'border-left-color',
		'border-top-left-radius',
		'border-top-right-radius',
		'border-bottom-left-radius',
		'border-bottom-right-radius',
		'outline-width',
		'outline-style',
		'outline-color',
		'outline-offset',
		'box-shadow',
		'transform',
		'pointer-events',
		'cursor',
		'clip-path',
		'box-sizing',
		'padding-top',
		'padding-right',
		'padding-bottom',
		'padding-left',
		'content',
		'position-anchor',
		'position-visibility',
		'user-select',
		'overflow'
	];
	const SELECTOR = [
		'.gap-marker',
		'.node-gap .svedit-selectable',
		'.gap-marker .caret',
		'.gap-marker .svedit-caret',
		'.selected-node-overlay',
		'.selected-property-overlay',
		'.empty-node-placeholder'
	].join(', ');
	const r2 = (v) => Math.round(v * 100) / 100;
	const hash = (text) => {
		let h = 0;
		for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
		return h;
	};
	const norm = (s) => s.replace(/calc\(0% \+ ([-0-9.]+px)\)/g, '$1');
	// A resolved length in px as a number; anything else (auto, a percentage,
	// an unresolved anchor()) is kept as its string, never as NaN.
	const length_of = (value) => (/^-?[0-9.e+-]+px$/.test(value) ? r2(parseFloat(value)) : value);
	// The id of an array, `<owner node id>__<property>`: read from
	// `data-array-id` where the build writes it, built from the owning node's
	// id and the last segment of the array's path where it does not.
	const array_id_of = (arr) => {
		if (!arr) return '?';
		if (arr.dataset.arrayId) return arr.dataset.arrayId;
		const marker = arr.querySelector(':scope > .gap-marker');
		const path = arr.dataset.path ?? (marker ? marker.dataset.gapArrayPath : undefined);
		if (!path) return '?';
		const segments = path.split('__');
		const owner = arr.parentElement ? arr.parentElement.closest('[data-type="node"]') : null;
		const owner_id = owner && owner.dataset.nodeId ? owner.dataset.nodeId : segments[0];
		return owner_id + '__' + segments[segments.length - 1];
	};
	// A gap's slot is the number of the array's own nodes before it in DOM order.
	const gap_slot_of = (g) => {
		// An empty array's only gap sits inside the placeholder, which is a
		// node element but not a node: slot 0, not counted.
		if (g.closest('.empty-node-placeholder') || g.classList.contains('empty')) return '0';
		const arr = g.closest('[data-type="node_array"]');
		if (!arr) return '?';
		let slot = 0;
		for (const el of arr.querySelectorAll('.node-gap, [data-type="node"]')) {
			if (el.closest('[data-type="node_array"]') !== arr) continue;
			if (el === g) return String(slot);
			if (el.dataset.type === 'node') slot++;
		}
		return '?';
	};
	// A marker's offset: an attribute in builds that stamp it; else read from
	// the marker's own anchor name, which ends in the name of the node after
	// its gap (the node's element id), or in `__end` after the last node.
	const marker_offset_of = (m, arr) => {
		if (m.dataset.gapOffset !== undefined) return m.dataset.gapOffset;
		const nodes = [...arr.querySelectorAll('[data-type="node"]')].filter(
			(el) =>
				el.closest('[data-type="node_array"]') === arr && !el.matches('.empty-node-placeholder')
		);
		const name = getComputedStyle(m).anchorName;
		const prefix = '--gm-' + arr.dataset.arrayId + '-';
		if (!name.startsWith(prefix)) return '?';
		const next = name.slice(prefix.length);
		if (next === '__end') return String(nodes.length);
		const index = nodes.findIndex((el) => el.id === next);
		return index === -1 ? '?' : String(index);
	};
	const marker_key_of = (m) => {
		const arr = m?.closest('[data-type="node_array"]');
		return arr ? array_id_of(arr) + ' ' + marker_offset_of(m, arr) : '?';
	};
	// What an element is in the document, in words no build spells differently:
	// a node by its id, an array by its id, a text or custom property by its
	// owning node and its position among that node's own properties.
	const describe = (el) => {
		const own = el.closest(
			'[data-type="node"], [data-type="node_array"], [data-type="text"], [data-type="property"]'
		);
		if (!own) return '?';
		const part = own === el ? '' : ' part';
		const type = own.dataset.type;
		if (type === 'node') return 'node ' + (own.dataset.nodeId || '?') + part;
		if (type === 'node_array') return 'array ' + array_id_of(own) + part;
		const owner = own.parentElement ? own.parentElement.closest('[data-type="node"]') : null;
		if (!owner) return 'property ? 0' + part;
		let index = 0;
		for (const candidate of owner.querySelectorAll('[data-type="text"], [data-type="property"]')) {
			if (candidate.parentElement.closest('[data-type="node"]') !== owner) continue;
			if (candidate === own) break;
			index++;
		}
		return 'property ' + (owner.dataset.nodeId || '?') + ' ' + index + part;
	};
	// Anchor names are spelled by path in one build and by key in another, so
	// a capture records what a name points at, never the name. Built once per
	// capture from every element inside an editor that carries a name.
	let anchor_targets = new Map();
	const read_anchor_targets = () => {
		anchor_targets = new Map();
		for (const el of document.querySelectorAll('.svedit *')) {
			const names = getComputedStyle(el).anchorName;
			if (!names || names === 'none') continue;
			for (const name of names.split(',')) {
				const trimmed = name.trim();
				if (!anchor_targets.has(trimmed)) anchor_targets.set(trimmed, el);
			}
		}
	};
	const anchor_target_of = (name) => {
		const el = anchor_targets.get(name);
		return el ? describe(el) : name;
	};
	const key_of = (el) => {
		const list = el.classList;
		if (list.contains('gap-marker')) return 'marker ' + marker_key_of(el);
		if (list.contains('svedit-selectable')) {
			const g = el.closest('.node-gap');
			return 'sel ' + array_id_of(g.closest('[data-type="node_array"]')) + ' ' + gap_slot_of(g);
		}
		if (list.contains('caret') || list.contains('svedit-caret'))
			return 'caret ' + marker_key_of(el.closest('.gap-marker'));
		const anchor = getComputedStyle(el).getPropertyValue('position-anchor').trim();
		if (list.contains('selected-node-overlay')) return 'node-overlay ' + anchor_target_of(anchor);
		if (list.contains('selected-property-overlay'))
			return 'property-overlay ' + anchor_target_of(anchor);
		if (list.contains('empty-node-placeholder'))
			return 'placeholder ' + array_id_of(el.closest('[data-type="node_array"]'));
		return 'el ' + el.className;
	};
	const rect_of = (el) => {
		const r = el.getBoundingClientRect();
		return [r2(r.left), r2(r.top), r2(r.width), r2(r.height)];
	};
	const paint_of = (cs) => {
		const o = {};
		for (const p of PROPS) o[p] = norm(cs.getPropertyValue(p));
		const anchor = o['position-anchor'];
		if (anchor.startsWith('--')) o['position-anchor'] = anchor_target_of(anchor);
		return o;
	};
	// A pseudo-element's box. A fixed one reads its insets directly (viewport
	// coordinates), an absolute one adds its host's padding-box origin. An
	// in-flow one (static, relative, sticky) has no readable origin, so only
	// its used size is recorded, marked `flow`.
	const pseudo_of = (el, which, host_cs) => {
		const cs = getComputedStyle(el, which);
		if (cs.content === 'none' || cs.display === 'none') return null;
		const paint = paint_of(cs);
		const l = length_of(cs.left),
			t = length_of(cs.top),
			w = length_of(cs.width),
			h = length_of(cs.height);
		const numeric = (...values) => values.every((v) => typeof v === 'number');
		let box;
		if (cs.position === 'fixed') {
			box = numeric(l, t) ? [l, t, w, h] : { fixed: [l, t, w, h] };
		} else if (cs.position === 'absolute') {
			const hr = el.getBoundingClientRect();
			const bl = parseFloat(host_cs.borderLeftWidth) || 0;
			const bt = parseFloat(host_cs.borderTopWidth) || 0;
			box = numeric(l, t)
				? [r2(hr.left + bl + l), r2(hr.top + bt + t), w, h]
				: { absolute: [l, t, w, h] };
		} else {
			box = { flow: [w, h] };
		}
		return { box, paint };
	};
	window.__oracle_capture = () => {
		const boxes = {};
		const collisions = [];
		const put = (key, entry) => {
			if (!(key in boxes)) {
				boxes[key] = entry;
				return;
			}
			let n = 2;
			while (key + ' #' + n in boxes) n++;
			collisions.push(key);
			boxes[key + ' #' + n] = entry;
		};
		read_anchor_targets();
		for (const el of document.querySelectorAll(SELECTOR)) {
			const cs = getComputedStyle(el);
			const key = key_of(el);
			if (cs.display === 'none') {
				put(key, { none: true });
				continue;
			}
			const entry = { rect: rect_of(el), paint: paint_of(cs) };
			// The node caret's class differs between bindings; record which one
			// rendered, so a capture compares its geometry and still shows the name.
			if (key.startsWith('caret '))
				entry.class = el.classList.contains('caret') ? 'caret' : 'svedit-caret';
			for (const which of ['::before', '::after']) {
				const p = pseudo_of(el, which, cs);
				if (p) entry[which] = p;
			}
			put(key, entry);
		}
		const json = JSON.stringify(boxes);
		return {
			n: Object.keys(boxes).length,
			digest: hash(json),
			bytes: json.length,
			collisions,
			boxes
		};
	};
	window.__oracle_diff = (a, b, limit = 40) => {
		const out = [];
		let count = 0;
		const keys = new Set([...Object.keys(a.boxes), ...Object.keys(b.boxes)]);
		for (const k of keys) {
			const x = a.boxes[k],
				y = b.boxes[k];
			if (!x || !y) {
				count++;
				if (out.length < limit) out.push((x ? 'removed ' : 'added ') + k);
				continue;
			}
			const walk = (p, q, path) => {
				if (Array.isArray(p) || typeof p !== 'object' || p === null) {
					if (JSON.stringify(p) !== JSON.stringify(q)) {
						count++;
						if (out.length < limit)
							out.push(k + ' ' + path + ': ' + JSON.stringify(p) + ' -> ' + JSON.stringify(q));
					}
					return;
				}
				for (const kk of new Set([...Object.keys(p), ...Object.keys(q || {})]))
					walk(p[kk], q ? q[kk] : undefined, path + '/' + kk);
			};
			walk(x, y, '');
		}
		return { count, out };
	};
	window.__oracle_keys = () => {
		const c = window.__oracle_capture();
		const out = {};
		for (const [k, v] of Object.entries(c.boxes)) out[k] = hash(JSON.stringify(v));
		return { n: c.n, digest: c.digest, collisions: c.collisions, keys: out };
	};
	window.__oracle_save_base = () => {
		const c = window.__oracle_capture();
		try {
			localStorage.setItem('oracle_base', JSON.stringify(c));
			return { saved: true, n: c.n, digest: c.digest, bytes: c.bytes };
		} catch (e) {
			return { saved: false, error: String(e), bytes: c.bytes };
		}
	};
	window.__oracle_check = (limit) => {
		const stored = localStorage.getItem('oracle_base');
		if (!stored) return { error: 'no base saved; call __oracle_save_base() first' };
		const base = JSON.parse(stored);
		const now = window.__oracle_capture();
		return {
			base_n: base.n,
			now_n: now.n,
			base_digest: base.digest,
			now_digest: now.digest,
			collisions: now.collisions,
			diff: window.__oracle_diff(base, now, limit)
		};
	};
	// The selection states a capture walks: a text caret in the deepest text,
	// node carets at both ends of the deepest non-empty array, and, for the
	// first four arrays nested below the root with two or more nodes, a node
	// selection of their first node and a text caret inside it. Uses only the
	// framework-free session API (get, schema, document_id).
	window.__oracle_states = (session) => {
		const texts = [];
		const arrays = [];
		const visit = (path, depth) => {
			const node = session.get(path);
			const properties = session.schema[node.type].properties;
			for (const [property, definition] of Object.entries(properties)) {
				if (definition.type === 'text') texts.push({ path: [...path, property], depth });
				else if (definition.type === 'node') {
					if (node[property]) visit([...path, property], depth);
				} else if (definition.type === 'node_array') {
					const ids = node[property].nodes;
					arrays.push({ path: [...path, property], depth: depth + 1, length: ids.length });
					ids.forEach((_, i) => visit([...path, property, i], depth + 1));
				}
			}
		};
		visit([session.document_id], 0);
		const by_depth = (a, b) => b.depth - a.depth;
		const deepest_text = [...texts].sort(by_depth)[0];
		const deepest_array = arrays.filter((a) => a.length > 0).sort(by_depth)[0];
		const nested = arrays.filter((a) => a.depth > 1 && a.length >= 2).slice(0, 4);
		const out = [];
		if (deepest_text) {
			out.push([
				'text caret, deepest',
				{ type: 'text', path: deepest_text.path, anchor_offset: 0, focus_offset: 0 }
			]);
		}
		if (deepest_array) {
			const end = deepest_array.length;
			out.push([
				'node caret, deepest array end',
				{ type: 'node', path: deepest_array.path, anchor_offset: end, focus_offset: end }
			]);
			out.push([
				'node caret, deepest array start',
				{ type: 'node', path: deepest_array.path, anchor_offset: 0, focus_offset: 0 }
			]);
		}
		for (const array of nested) {
			const label = array.path.join('.');
			out.push([
				'node selected, ' + label,
				{ type: 'node', path: array.path, anchor_offset: 0, focus_offset: 1 }
			]);
			const text = texts.find(
				(t) =>
					t.path.length > array.path.length + 1 &&
					t.path.slice(0, array.path.length).join('.') === label &&
					t.path[array.path.length] === 0
			);
			if (text) {
				out.push([
					'text in first node of ' + label,
					{ type: 'text', path: text.path, anchor_offset: 0, focus_offset: 0 }
				]);
			}
		}
		return out;
	};
	return 'oracle installed';
})();
