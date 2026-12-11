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
// Keys look like `marker <array path> <offset>`. Two elements that resolve to
// the same key (two editors on one document, a path that cannot be read) are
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
	const array_path_of = (arr) => {
		if (!arr) return '?';
		if (arr.dataset.path) return arr.dataset.path;
		const marker = arr.querySelector(':scope > .gap-marker');
		return marker ? marker.dataset.gapArrayPath : '?';
	};
	const gap_offset_of = (g) => {
		if (g.dataset.gapOffset !== undefined) return g.dataset.gapOffset;
		// An empty array's only gap sits inside the placeholder, which is a
		// node element but not a node: offset 0, not counted.
		if (g.closest('.empty-node-placeholder')) return '0';
		const arr = g.closest('[data-type="node_array"]');
		if (!arr) return '?';
		let offset = 0;
		for (const el of arr.querySelectorAll('.node-gap, [data-type="node"]')) {
			if (el.closest('[data-type="node_array"]') !== arr) continue;
			if (el === g) return String(offset);
			if (el.dataset.type === 'node') offset++;
		}
		return '?';
	};
	// The anchor an overlay is positioned against names the selected node or
	// property: `--page_1__body__0` becomes `page_1__body__0`.
	const overlay_target_of = (el) => {
		const anchor = getComputedStyle(el).getPropertyValue('position-anchor').trim();
		return anchor && anchor !== 'auto' ? anchor.replace(/^--/, '') : '?';
	};
	const key_of = (el) => {
		const list = el.classList;
		if (list.contains('gap-marker'))
			return 'marker ' + el.dataset.gapArrayPath + ' ' + el.dataset.gapOffset;
		if (list.contains('svedit-selectable')) {
			const g = el.closest('.node-gap');
			return 'sel ' + array_path_of(g.closest('[data-type="node_array"]')) + ' ' + gap_offset_of(g);
		}
		if (list.contains('caret') || list.contains('svedit-caret')) {
			const m = el.closest('.gap-marker');
			return 'caret ' + (m ? m.dataset.gapArrayPath + ' ' + m.dataset.gapOffset : '?');
		}
		if (list.contains('selected-node-overlay')) return 'node-overlay ' + overlay_target_of(el);
		if (list.contains('selected-property-overlay'))
			return 'property-overlay ' + overlay_target_of(el);
		if (list.contains('empty-node-placeholder'))
			return 'placeholder ' + array_path_of(el.closest('[data-type="node_array"]'));
		return 'el ' + el.className;
	};
	const rect_of = (el) => {
		const r = el.getBoundingClientRect();
		return [r2(r.left), r2(r.top), r2(r.width), r2(r.height)];
	};
	const paint_of = (cs) => {
		const o = {};
		for (const p of PROPS) o[p] = norm(cs.getPropertyValue(p));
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
