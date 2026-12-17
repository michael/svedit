/**
 * The benchmark suite, injected into a harness page of any Svedit build (see
 * README.md in this folder). Plain browser JavaScript without imports, so the
 * same code measures every commit, including old ones: whatever differs
 * between API eras is bridged by the harness (`ops`, `prepare_document`), never
 * by changing this file. Changing what a benchmark does changes its numbers:
 * bump SUITE_VERSION then, so the history page can tell the series apart.
 *
 * A harness is an object on `window.__svedit_bench_harness`:
 *
 *   framework            'Svelte' | 'React' | 'Vue'
 *   mount(doc)           mount a fresh editor for doc, resolve once rendered
 *   session()            the mounted session
 *   focus()              focus the editor canvas
 *   settle()             resolve once pending changes are in the DOM
 *   wrapper()            the element wrapping the editor
 *   prepare_document?    (doc) => doc, adapts the generated document to an older schema
 *   ops?                 overrides for the operations below, by name
 *
 * The runner calls `window.__svedit_bench.run(options)` and gets
 * `{ samples, counts, warnings }`.
 */
(() => {
	const SUITE_VERSION = 1;

	// ===== Document generation (deterministic) =====

	/** A seeded generator, so every run renders the same document with the same ids. */
	function make_random(seed) {
		let state = seed >>> 0;
		return () => {
			state = (state + 0x6d2b79f5) >>> 0;
			let t = state;
			t = Math.imul(t ^ (t >>> 15), t | 1);
			t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}
	const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

	/**
	 * A mixed document with `count` top-level nodes: about 60% paragraphs, 10%
	 * headings, 10% stories with buttons, 5% lists, 5% image grids.
	 */
	function generate_document(count) {
		const random = make_random(count);
		const new_id = () => {
			let id = '';
			for (let i = 0; i < 23; i++) id += ALPHABET[Math.floor(random() * ALPHABET.length)];
			return id;
		};
		const nodes = {};
		const body = [];
		const text = (content) => ({ content, marks: [], annotations: [] });
		const array = (ids) => ({ nodes: ids, marks: [], annotations: [] });
		for (let i = 0; i < count; i++) {
			const id = new_id();
			const mod = i % 20;
			if (mod === 5 || mod === 15) {
				const buttons = [];
				for (let b = 0; b < 1 + (i % 3); b++) {
					const button_id = new_id();
					nodes[button_id] = {
						id: button_id,
						type: 'button',
						content: text(`Action ${b + 1}`),
						href: '#'
					};
					buttons.push(button_id);
				}
				nodes[id] = {
					id,
					type: 'story',
					layout: ['image-left', 'image-right', 'stacked'][i % 3],
					title: text(`Story ${body.length + 1}`),
					description: text(
						'A paragraph of description text for this story block, providing enough content to simulate real editorial use in production.'
					),
					image: '',
					buttons: array(buttons)
				};
			} else if (mod === 10) {
				const items = [];
				for (let j = 0; j < 4; j++) {
					const item_id = new_id();
					nodes[item_id] = {
						id: item_id,
						type: 'list_item',
						content: text(`List item ${j + 1} with sample content`)
					};
					items.push(item_id);
				}
				nodes[id] = { id, type: 'list', list_items: array(items), layout: 'decimal-leading-zero' };
			} else if (mod === 0 && i > 0) {
				const items = [];
				for (let g = 0; g < 3; g++) {
					const item_id = new_id();
					nodes[item_id] = {
						id: item_id,
						type: 'image_grid_item',
						image: '',
						title: text(`Grid ${g + 1}`),
						description: text('Grid item description text')
					};
					items.push(item_id);
				}
				nodes[id] = { id, type: 'image_grid', image_grid_items: array(items) };
			} else {
				nodes[id] = {
					id,
					type: i % 10 === 0 ? 'heading_2' : 'paragraph',
					content: text(
						`Paragraph ${body.length + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`
					)
				};
			}
			body.push(id);
		}
		nodes.perf_page = {
			id: 'perf_page',
			type: 'page',
			body: array(body),
			keywords: [],
			daily_visitors: [],
			created_at: '2026-01-01T00:00:00.000Z'
		};
		return { document_id: 'perf_page', nodes };
	}

	// ===== Operations (a harness may override any of them, see `ops`) =====

	const DEFAULT_OPS = {
		document_id: (session) => session.document_id ?? session.doc?.document_id,
		get: (session, path) => session.get(path),
		is_text_node: (session, node) => session.kind(node) === 'text',
		set_selection: (session, selection) => {
			session.selection = selection;
		},
		get_selection: (session) => session.selection,
		insert_text: (session, text) => {
			const tr = session.tr;
			tr.insert_text(text);
			session.apply(tr, { batch: true });
		},
		break_text_node: (session) => session.commands.break_text_node.execute(),
		insert_nodes: (session, ids, nodes) => {
			const tr = session.tr;
			tr.insert_nodes(ids.map((id) => tr.build(id, nodes)));
			session.apply(tr);
		},
		delete_selection: (session) => session.apply(session.tr.delete_selection()),
		undo: (session) => session.undo()
	};

	// ===== Helpers =====

	function next_frame() {
		return new Promise((resolve) => {
			const id = requestAnimationFrame(() => {
				clearTimeout(timer);
				resolve();
			});
			const timer = setTimeout(() => {
				cancelAnimationFrame(id);
				resolve();
			}, 50);
		});
	}

	/** Let observers, timers and deferred work from the previous step finish. */
	async function quiesce() {
		await next_frame();
		await next_frame();
		await new Promise((resolve) => setTimeout(resolve, 20));
	}

	/** One synchronous layout of the whole page, in ms. */
	function force_layout() {
		const t0 = performance.now();
		void document.documentElement.offsetHeight;
		return performance.now() - t0;
	}

	/** Resolves after one task, so handlers queued as tasks (selectionchange, message) have run. */
	function next_task() {
		return new Promise((resolve) => {
			const channel = new MessageChannel();
			channel.port1.onmessage = () => resolve();
			channel.port2.postMessage(null);
		});
	}

	/**
	 * Runs `op`, flushes the framework, lets one task pass (selectionchange
	 * handlers and other work deferred to a task), flushes again and forces
	 * layout: the time until the change is on screen, short of the next frame.
	 * It starts right after a frame, so no frame is pending inside the timing.
	 */
	async function measure(harness, op) {
		await next_frame();
		await next_task();
		const t0 = performance.now();
		op();
		await harness.settle();
		await next_task();
		await harness.settle();
		void harness.wrapper().getBoundingClientRect();
		return performance.now() - t0;
	}

	/**
	 * The main-thread work of the next frame, in ms: from the start of an
	 * animation frame callback requested now to the first task after the
	 * frame's rendering, and on through the tasks queued behind that one.
	 * Style, layout, the main thread's part of painting, the resize
	 * observers' callbacks (inside the rendering) and the intersection
	 * observers' (tasks it queues) run in that span. It holds neither the wait
	 * for the frame nor what the compositor does. Null where no frame comes
	 * (frames are paused).
	 */
	function frame_work() {
		return new Promise((resolve) => {
			const id = requestAnimationFrame(() => {
				clearTimeout(timer);
				const start = performance.now();
				next_task()
					.then(next_task)
					.then(() => resolve(performance.now() - start));
			});
			const timer = setTimeout(() => {
				cancelAnimationFrame(id);
				resolve(null);
			}, 50);
		});
	}

	/** Fails the benchmark (its samples are dropped) when the work it timed did not happen. */
	function expect(condition, message) {
		if (!condition) throw new Error(message);
	}

	// ===== The suite =====

	/** The benchmark ids, in the order they run on one freshly mounted document. */
	const BENCHES = [
		'mount',
		'layout',
		'caret',
		'type',
		'enter',
		'select_all',
		'resize',
		'scroll',
		'paste',
		'delete',
		'undo',
		'enter_start',
		'caret_across',
		'extend_selection',
		'drag_select',
		'enter_mid',
		'caret_frame_work',
		'caret_across_frame_work',
		'extend_selection_frame_work',
		'drag_select_frame_work'
	];

	async function run({ nodes: node_count, benches = BENCHES }) {
		const harness = window.__svedit_bench_harness;
		if (!harness) throw new Error('No harness on window.__svedit_bench_harness');
		const ops = { ...DEFAULT_OPS, ...harness.ops };
		const enabled = new Set(benches);
		const samples = {};
		const counts = {};
		const warnings = [];
		const record = (id, value) => (samples[id] ??= []).push(Math.round(value * 1000) / 1000);
		const record_frame_work = async (id) => {
			const work = await frame_work();
			if (work !== null) record(id, work);
		};

		let doc = generate_document(node_count);
		if (harness.prepare_document) doc = harness.prepare_document(doc);
		// Older eras lack some node types, so their document is smaller: recorded, so it shows
		const doc_nodes = doc.nodes ?? doc;
		counts.document_nodes = Array.isArray(doc_nodes)
			? doc_nodes.length
			: Object.keys(doc_nodes).length;

		// Initial render
		const t0 = performance.now();
		await harness.mount(doc);
		void harness.wrapper().getBoundingClientRect();
		const mount_ms = performance.now() - t0;
		if (enabled.has('mount')) record('mount', mount_ms);
		await quiesce();

		const wrapper = harness.wrapper();
		const session = harness.session();
		const body = [ops.document_id(session), 'body'];
		const body_length = () => ops.get(session, body).nodes.length;
		const last_text_path = () => {
			const ids = ops.get(session, body).nodes;
			for (let i = ids.length - 1; i >= 0; i--) {
				if (ops.is_text_node(session, ops.get(session, ids[i]))) return [...body, i, 'content'];
			}
			throw new Error('No text node in the document body');
		};

		// Counts: what the binding puts into the page, and what layout has to resolve
		const elements = wrapper.querySelectorAll('*');
		counts.dom_elements = elements.length;
		let anchored = 0;
		const names = new Map();
		for (const element of elements) {
			const name = getComputedStyle(element).anchorName;
			if (!name || name === 'none') continue;
			anchored += 1;
			for (const part of name.split(',')) names.set(part.trim(), (names.get(part.trim()) ?? 0) + 1);
		}
		counts.anchor_names = anchored;
		counts.shared_anchor_names = [...names.values()].filter((count) => count > 1).length;
		if (performance.memory) {
			if (window.gc) window.gc();
			counts.heap_mb = Math.round((performance.memory.usedJSHeapSize / 1048576) * 10) / 10;
		}
		if (counts.dom_elements < 10)
			warnings.push(`mount: only ${counts.dom_elements} elements rendered`);

		harness.focus();
		await harness.settle();

		// Runs a benchmark when enabled; one that throws is reported and the rest go on
		const step = async (ids, body) => {
			if (!ids.some((id) => enabled.has(id))) return;
			try {
				await body();
			} catch (error) {
				warnings.push(`${ids.join('/')}: failed: ${error?.message ?? error}`);
				for (const id of ids) delete samples[id];
				await quiesce();
			}
		};

		// Layout floor: one forced reflow after touching a single node
		await step(['layout'], async () => {
			// The first paragraph, found by its text so every era agrees
			const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
			let text = walker.nextNode();
			while (text && !/^Paragraph \d+\./.test(text.data)) text = walker.nextNode();
			expect(text, 'the first paragraph is not rendered');
			const node = text.parentElement.closest('[data-type="node"]') ?? text.parentElement;
			for (let i = 0; i < 10; i++) {
				node.style.paddingTop = i % 2 ? '' : '1px';
				record('layout', force_layout());
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			node.style.paddingTop = '';
			await quiesce();
		});

		// Caret moves (selection only)
		await step(['caret'], async () => {
			const path = last_text_path();
			for (let offset = 0; offset < 30; offset++) {
				record(
					'caret',
					await measure(harness, () =>
						ops.set_selection(session, {
							type: 'text',
							path,
							anchor_offset: offset,
							focus_offset: offset
						})
					)
				);
			}
			const anchor = window.getSelection()?.anchorNode;
			const expected = ops.get(session, path).content.slice(0, 20);
			expect(
				anchor && wrapper.contains(anchor) && (anchor.textContent ?? '').includes(expected),
				'the DOM selection was not in the text after settle()'
			);
			await quiesce();
		});

		// Typing
		await step(['type'], async () => {
			const path = last_text_path();
			const length = ops.get(session, path).content.length;
			ops.set_selection(session, {
				type: 'text',
				path,
				anchor_offset: length,
				focus_offset: length
			});
			await harness.settle();
			for (let i = 0; i < 30; i++)
				record('type', await measure(harness, () => ops.insert_text(session, 'x')));
			expect(ops.get(session, path).content.endsWith('x'.repeat(30)), 'the text did not grow');
			expect(wrapper.textContent.includes('x'.repeat(30)), 'the DOM did not show the typed text');
			await quiesce();
		});

		// Enter at the end of the last text node
		await step(['enter'], async () => {
			const path = last_text_path();
			const length = ops.get(session, path).content.length;
			ops.set_selection(session, {
				type: 'text',
				path,
				anchor_offset: length,
				focus_offset: length
			});
			await harness.settle();
			const before = body_length();
			for (let i = 0; i < 20; i++)
				record('enter', await measure(harness, () => ops.break_text_node(session)));
			expect(body_length() === before + 20, 'not one new node per keystroke');
			await quiesce();
		});

		// Select every top-level node, then collapse back to a caret
		await step(['select_all'], async () => {
			for (let i = 0; i < 5; i++) {
				const length = body_length();
				record(
					'select_all',
					await measure(harness, () =>
						ops.set_selection(session, {
							type: 'node',
							path: body,
							anchor_offset: 0,
							focus_offset: length
						})
					)
				);
				await quiesce();
				ops.set_selection(session, { type: 'node', path: body, anchor_offset: 0, focus_offset: 0 });
				await harness.settle();
				await quiesce();
			}
		});

		// Resize (synchronous relayout)
		await step(['resize'], async () => {
			for (let i = 0; i < 20; i++) {
				wrapper.style.maxWidth = i % 2 === 0 ? '600px' : '1000px';
				record('resize', force_layout());
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			wrapper.style.maxWidth = '';
			force_layout();
			await quiesce();
		});

		// Scrolling: the main-thread work one scroll step causes, over two frames,
		// without the idle time between them (frame intervals would only show
		// vsync). Timed: the frame that scrolls, from its animation frame
		// callback until the first task after its rendering; the tasks queued
		// behind that (the intersection observers' callbacks and the re-render
		// they cause); then the next frame, from its scroll event (or its
		// animation frame callback) until the first task after its rendering,
		// and the tasks queued behind that.
		await step(['scroll'], async () => {
			const root = document.scrollingElement ?? document.documentElement;
			root.scrollTop = 0;
			await quiesce();
			const max_scroll = root.scrollHeight - window.innerHeight;
			expect(max_scroll > 0, 'the document is not taller than the viewport');
			let scroll_event_at = null;
			const on_scroll = () => (scroll_event_at ??= performance.now());
			window.addEventListener('scroll', on_scroll, { capture: true });
			// From the frame's scroll event (or its callback) to the first task
			// after its rendering, and on through the tasks queued behind that one
			const frame = (action) =>
				new Promise((resolve) => {
					requestAnimationFrame(() => {
						const in_frame = performance.now();
						const t0 = Math.min(in_frame, scroll_event_at ?? in_frame);
						action();
						next_task()
							.then(next_task)
							.then(() => resolve(performance.now() - t0));
					});
				});
			try {
				for (let i = 1; i <= 30; i++) {
					scroll_event_at = null;
					const first = await frame(() => (root.scrollTop = (i / 30) * max_scroll));
					scroll_event_at = null;
					const second = await frame(() => {});
					record('scroll', first + second);
				}
			} finally {
				window.removeEventListener('scroll', on_scroll, { capture: true });
			}
			root.scrollTop = 0;
			await quiesce();
		});

		// Paste 100 paragraphs at the end of the body
		await step(['paste'], async () => {
			const length = body_length();
			ops.set_selection(session, {
				type: 'node',
				path: body,
				anchor_offset: length,
				focus_offset: length
			});
			await harness.settle();
			const pasted = {};
			const ids = [];
			for (let i = 0; i < 100; i++) {
				const id = `paste_src_${i}`;
				pasted[id] = {
					id,
					type: 'paragraph',
					content: {
						content: `Pasted paragraph ${i + 1}. Lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod.`,
						marks: [],
						annotations: []
					}
				};
				ids.push(id);
			}
			record('paste', await measure(harness, () => ops.insert_nodes(session, ids, pasted)));
			expect(body_length() === length + 100, 'the body did not grow by 100 nodes');
			await quiesce();
		});

		// Delete the first 100 nodes, then undo
		await step(['delete', 'undo'], async () => {
			const length = body_length();
			const count = Math.min(100, length - 1);
			ops.set_selection(session, {
				type: 'node',
				path: body,
				anchor_offset: 0,
				focus_offset: count
			});
			await harness.settle();
			const delete_ms = await measure(harness, () => ops.delete_selection(session));
			expect(body_length() === length - count, 'the nodes were not deleted');
			if (enabled.has('delete')) record('delete', delete_ms);
			await quiesce();
			const undo_ms = await measure(harness, () => ops.undo(session));
			expect(body_length() === length, 'the deleted nodes were not restored');
			if (enabled.has('undo')) record('undo', undo_ms);
			await quiesce();
		});

		// Enter at the end of the first text node: every node after it moves one
		// index down. After the benchmarks above, so they keep their document.
		await step(['enter_start'], async () => {
			const ids = ops.get(session, body).nodes;
			const index = ids.findIndex((id) => ops.is_text_node(session, ops.get(session, id)));
			expect(index !== -1, 'no text node in the document body');
			const path = [...body, index, 'content'];
			const length = ops.get(session, path).content.length;
			ops.set_selection(session, {
				type: 'text',
				path,
				anchor_offset: length,
				focus_offset: length
			});
			await harness.settle();
			const before = body_length();
			for (let i = 0; i < 20; i++)
				record('enter_start', await measure(harness, () => ops.break_text_node(session)));
			expect(body_length() === before + 20, 'not one new node per keystroke');
			await quiesce();
		});

		// Caret moves and selections that grow across blocks, in the middle of the
		// document. All change the native selection, as an arrow key, shift+arrow
		// and a drag do, and time the binding's reaction to its selectionchange.
		// The same steps run a second time for the frame work that follows each
		// (`suffix`): a pass of its own, so a timing's samples are what they are
		// without it.
		const across = async (suffix) => {
			const timed = (id) => enabled.has(id + suffix);
			const sample = async (id, ms) => {
				if (suffix) await record_frame_work(id + suffix);
				else record(id, ms);
			};
			const ids = ops.get(session, body).nodes;
			// A text block in the middle and the ten text blocks after it
			const blocks = [];
			for (let i = ids.length >> 1; i < ids.length && blocks.length < 11; i++) {
				if (ops.is_text_node(session, ops.get(session, ids[i]))) blocks.push(i);
			}
			expect(blocks.length === 11, 'fewer than 11 text blocks after the middle of the body');
			// Where the binding renders a caret in each block: the DOM positions a
			// drag would pass over. The first block comes last, so it ends in view.
			const positions = [];
			for (const index of [...blocks.slice(1), blocks[0]]) {
				ops.set_selection(session, {
					type: 'text',
					path: [...body, index, 'content'],
					anchor_offset: 3,
					focus_offset: 3
				});
				await harness.settle();
				await next_task();
				await harness.settle();
				const selection = window.getSelection();
				expect(
					selection?.anchorNode && wrapper.contains(selection.anchorNode),
					'the DOM selection was not in the text after settle()'
				);
				positions.push([selection.anchorNode, selection.anchorOffset]);
			}
			const [anchor_node, anchor_offset] = positions.pop();
			await quiesce();
			await quiesce();
			const place_caret = async () => {
				window
					.getSelection()
					.setBaseAndExtent(anchor_node, anchor_offset, anchor_node, anchor_offset);
				await next_task();
				await harness.settle();
				await quiesce();
			};

			// The caret from one block into the next, ten times
			if (timed('caret_across')) {
				await place_caret();
				const paths = new Set([JSON.stringify(ops.get_selection(session)?.path)]);
				for (const [node, offset] of positions) {
					await sample(
						'caret_across',
						await measure(harness, () =>
							window.getSelection().setBaseAndExtent(node, offset, node, offset)
						)
					);
					paths.add(JSON.stringify(ops.get_selection(session)?.path));
				}
				expect(paths.size === 11, 'the caret did not follow the DOM selection into each block');
				await quiesce();
			}

			// Shift+arrow down until the selection changed ten times: it leaves the
			// text and grows by blocks. A step inside one block changes nothing
			// in the session and is not counted.
			if (timed('extend_selection')) {
				await place_caret();
				let changed = 0;
				for (let i = 0; i < 40 && changed < 10; i++) {
					const before = JSON.stringify(ops.get_selection(session));
					const ms = await measure(harness, () =>
						window.getSelection().modify('extend', 'forward', 'line')
					);
					if (JSON.stringify(ops.get_selection(session)) === before) continue;
					changed += 1;
					await sample('extend_selection', ms);
				}
				expect(changed === 10, 'the selection did not follow the DOM selection ten times');
				const selection = ops.get_selection(session);
				expect(selection && selection.type !== 'text', 'the selection did not grow across blocks');
				await quiesce();
			}

			// A drag from the first block through the ten after it, one block per
			// step. A step that changes nothing in the session is not counted.
			if (timed('drag_select')) {
				await place_caret();
				let changed = 0;
				for (const [step_index, [focus_node, focus_offset]] of positions.entries()) {
					const before = JSON.stringify(ops.get_selection(session));
					const ms = await measure(harness, () =>
						window
							.getSelection()
							.setBaseAndExtent(anchor_node, anchor_offset, focus_node, focus_offset)
					);
					const selection = ops.get_selection(session);
					if (JSON.stringify(selection) === before) continue;
					// The blocks from the first through the one the drag is in
					expect(
						selection.type === 'node' &&
							Math.min(selection.anchor_offset, selection.focus_offset) === blocks[0] &&
							Math.max(selection.anchor_offset, selection.focus_offset) ===
								blocks[step_index + 1] + 1,
						`the drag did not select through block ${step_index + 1}`
					);
					changed += 1;
					await sample('drag_select', ms);
				}
				expect(changed === 10, 'the selection did not follow the drag ten times');
				await quiesce();
			}
			const root = document.scrollingElement ?? document.documentElement;
			root.scrollTop = 0;
			await quiesce();
		};
		await step(['caret_across', 'extend_selection', 'drag_select'], () => across(''));

		// The frame after a caret move, and after each of the steps above
		await step(['caret_frame_work'], async () => {
			const path = last_text_path();
			for (let offset = 0; offset < 30; offset++) {
				await measure(harness, () =>
					ops.set_selection(session, {
						type: 'text',
						path,
						anchor_offset: offset,
						focus_offset: offset
					})
				);
				await record_frame_work('caret_frame_work');
			}
			await quiesce();
		});
		await step(
			['caret_across_frame_work', 'extend_selection_frame_work', 'drag_select_frame_work'],
			() => across('_frame_work')
		);

		// Enter at the end of a text node in the middle of the document, where the
		// blocks around the caret are on screen and half the document moves one
		// index down. Changes the document, so it runs after everything else.
		await step(['enter_mid'], async () => {
			const ids = ops.get(session, body).nodes;
			let index = ids.length >> 1;
			while (index < ids.length && !ops.is_text_node(session, ops.get(session, ids[index])))
				index += 1;
			expect(index < ids.length, 'no text node after the middle of the body');
			const path = [...body, index, 'content'];
			const length = ops.get(session, path).content.length;
			ops.set_selection(session, {
				type: 'text',
				path,
				anchor_offset: length,
				focus_offset: length
			});
			await harness.settle();
			// The binding scrolls the caret into view in a later task
			await quiesce();
			await quiesce();
			const before = body_length();
			for (let i = 0; i < 20; i++)
				record('enter_mid', await measure(harness, () => ops.break_text_node(session)));
			expect(body_length() === before + 20, 'not one new node per keystroke');
			const root = document.scrollingElement ?? document.documentElement;
			root.scrollTop = 0;
			await quiesce();
		});

		return { suite_version: SUITE_VERSION, samples, counts, warnings };
	}

	window.__svedit_bench = { SUITE_VERSION, BENCHES, generate_document, run };
})();
