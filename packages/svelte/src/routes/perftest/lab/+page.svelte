<script lang="ts">
	import { flushSync, onMount, setContext } from 'svelte';
	import { Svedit, Session, KeyMapper } from 'svedit';
	import { generate_perf_document } from '@svedit/demo-shared/src/perftest/suite.js';
	import { lab_config, lab_schema } from './lab_schema.js';
	import {
		bench_enter,
		bench_type,
		bench_paste,
		bench_copy,
		bench_delete,
		bench_undo,
		bench_resize
	} from './bench.js';

	const PRESETS = [50, 100, 200, 500, 1000, 2000];

	type LabState = {
		nodes?: number;
		editable?: boolean;
		culling?: boolean;
		shared?: number;
		ids?: 'nanoid' | 'uuid';
	};

	const clamp_percent = (value: number) => Math.max(0, Math.min(100, value));

	// `?nodes=2000&editable=0&culling=0` sets the initial state from the URL,
	// so a fresh load is measured as it is, without a second mount.
	const url_params = new URLSearchParams(window.location.search);
	let node_count = $state(Number(url_params.get('nodes')) || 200);
	let editable = $state(url_params.get('editable') !== '0');
	let culling = $state(url_params.get('culling') !== '0');
	// `?shared=10`: the page's nav is one node mounted from two node
	// properties, and every tenth body slot holds a table the body references
	// twice (lab_schema.ts). 0 generates the demo's `page`, which shares nothing.
	let shared = $state(clamp_percent(Number(url_params.get('shared')) || 0));
	// `?ids=uuid`: the library's default id shape, `node_` plus a UUID (41
	// characters), against the demo's 23-character nanoids.
	let ids = $state<'nanoid' | 'uuid'>(url_params.get('ids') === 'uuid' ? 'uuid' : 'nanoid');

	let mount_key = $state(0);
	let editor_wrapper = $state<HTMLElement>();
	let svedit_ref = $state<Svedit<typeof lab_schema>>();
	let render_ms = $state<number | null>(null);
	let dom_el_count = $state<number | null>(null);
	let gap_marker_count = $state<number | null>(null);

	function make_session() {
		return new Session(lab_schema, generate_perf_document(node_count, { shared, ids }), {
			...lab_config,
			visibility_culling: culling
		});
	}

	let session = $state.raw(make_session());

	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	function snap_counts() {
		dom_el_count = document.querySelectorAll('.svedit *').length;
		gap_marker_count = document.querySelectorAll('.gap-marker').length;
	}

	/** Next animation frame, or a timeout where frames are paused (a hidden tab). */
	function next_frame() {
		return new Promise<void>((resolve) => {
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

	/** Mount a fresh document with the current settings and time it until it is laid out. */
	async function apply_settings() {
		const t0 = performance.now();
		session = make_session();
		mount_key += 1;
		flushSync();
		void document.documentElement.getBoundingClientRect();
		render_ms = Math.round(performance.now() - t0);
		// Culling mounts gap chrome from observer callbacks, which need a frame
		await next_frame();
		await next_frame();
		flushSync();
		snap_counts();
	}

	async function set_nodes(count: number) {
		node_count = count;
		await apply_settings();
	}

	async function set_state(next: LabState = {}) {
		if (typeof next.nodes === 'number') node_count = next.nodes;
		if (typeof next.editable === 'boolean') editable = next.editable;
		if (typeof next.culling === 'boolean') culling = next.culling;
		if (typeof next.shared === 'number') shared = clamp_percent(next.shared);
		if (next.ids === 'uuid' || next.ids === 'nanoid') ids = next.ids;
		await apply_settings();
	}

	function bench_context() {
		return {
			session,
			focus: () => svedit_ref?.focus_canvas(),
			settle: () => flushSync()
		};
	}

	onMount(() => {
		const lab_window = window as unknown as { __perf?: object; __bench?: object };
		const counts_timer = setTimeout(snap_counts, 500);
		lab_window.__perf = {
			apply_settings,
			set_nodes,
			set_state,
			get session() {
				return session;
			}
		};
		lab_window.__bench = {
			enter: (count?: number) => bench_enter(bench_context(), count),
			type: (count?: number) => bench_type(bench_context(), count),
			paste: (m?: number, mode?: 'append' | 'replace') => bench_paste(bench_context(), m, mode),
			copy: (m?: number) => bench_copy(bench_context(), m),
			del: (m?: number) => bench_delete(bench_context(), m),
			undo: () => bench_undo(bench_context()),
			resize: (steps?: number) => bench_resize(editor_wrapper, steps)
		};
		return () => {
			clearTimeout(counts_timer);
			delete lab_window.__perf;
			delete lab_window.__bench;
		};
	});
</script>

<svelte:head>
	<title>Svedit performance lab</title>
</svelte:head>

<div class="perf-controls" data-testid="perf-controls">
	<div class="control-row">
		<span class="label">Nodes:</span>
		{#each PRESETS as count (count)}
			<button
				class:active={node_count === count}
				onclick={() => (node_count = count)}
				data-node-count={count}
			>
				{count}
			</button>
		{/each}
		<button class="primary" onclick={apply_settings} data-testid="apply-btn">
			Apply and measure
		</button>
		<a href="/perftest">Framework comparison</a>
	</div>
	<div class="metrics-row" data-testid="live-metrics">
		<span>Shared: <strong data-metric="shared">{shared}%</strong></span>
		<span>Ids: <strong data-metric="ids">{ids}</strong></span>
		{#if render_ms !== null}
			<span>Render: <strong data-metric="render">{render_ms}ms</strong></span>
		{/if}
		{#if dom_el_count !== null}
			<span>DOM: <strong data-metric="dom">{dom_el_count}</strong></span>
		{/if}
		{#if gap_marker_count !== null}
			<span>Gaps: <strong data-metric="gaps">{gap_marker_count}</strong></span>
		{/if}
	</div>
</div>

<div class="editor-area" bind:this={editor_wrapper}>
	{#key mount_key}
		<Svedit bind:this={svedit_ref} {session} bind:editable path={[session.doc.document_id]} />
	{/key}
</div>

<svelte:window onkeydown={(event) => key_mapper.handle_keydown(event)} />

<style>
	.perf-controls {
		position: sticky;
		top: 0;
		z-index: 100;
		background: white;
		border-bottom: 2px solid #e0e0e0;
		padding: 8px 16px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
		font-size: 13px;
	}

	.control-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.control-row a {
		margin-left: auto;
	}

	.label {
		font-weight: 600;
		min-width: 60px;
	}

	.perf-controls button {
		padding: 4px 10px;
		border: 1px solid #ccc;
		border-radius: 4px;
		background: #f5f5f5;
		cursor: pointer;
		font-size: 12px;
	}

	.perf-controls button:hover {
		background: #e0e0e0;
	}

	.perf-controls button.active {
		background: #333;
		color: white;
		border-color: #333;
	}

	.perf-controls button.primary {
		background: oklch(59.71% 0.22 283);
		color: white;
		border-color: oklch(59.71% 0.22 283);
	}

	.metrics-row {
		display: flex;
		gap: 16px;
		color: #555;
		flex-wrap: wrap;
	}

	.metrics-row strong {
		color: #111;
	}

	.editor-area {
		margin: 0 auto;
		max-width: 1200px;
	}
</style>
