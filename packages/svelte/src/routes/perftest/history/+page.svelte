<script lang="ts">
	// The benchmark history (bench/history/*.jsonl at the repository root, see
	// bench/README.md): one chart per metric over the measured commits, one
	// line per binding. The files are read at build time.

	type Result = {
		framework: string;
		nodes: number;
		metric: string;
		kind: 'time' | 'count';
		unit: string;
		value: number;
		min: number;
		max: number;
		reference?: { value: number; min: number; max: number };
		ratio?: number | null;
		verdict?: string;
	};
	type Record = {
		v: number;
		kind: 'record' | 'backfill';
		recorded_at: string;
		label: string | null;
		machine: { id: string; cpu: string; memory_gb: number; browser: string };
		suite_version: number;
		config: { sizes: number[] };
		target: {
			commit: string;
			commit_date: string;
			subject: string;
			branch: string | null;
			dirty: boolean;
		};
		reference: { commit: string; subject: string } | null;
		results: Result[];
		warnings: string[];
	};

	const files = import.meta.glob('../../../../../../bench/history/*.jsonl', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as { [path: string]: string };

	// A line left broken by a merge is skipped, not fatal
	const records: Record[] = Object.values(files)
		.flatMap((text) => text.split('\n'))
		.flatMap((line) => {
			try {
				return line.trim() ? [JSON.parse(line)] : [];
			} catch {
				return [];
			}
		});

	const FRAMEWORKS = ['Svelte', 'React', 'Vue'];
	const LABELS: { [metric: string]: string } = {
		mount: 'Initial render',
		layout: 'Layout after touching one node',
		caret: 'Move caret',
		type: 'Type a character',
		enter: 'Press Enter',
		select_all: 'Select all blocks',
		resize: 'Relayout on resize',
		scroll: 'Rendering work per scroll step (90th percentile)',
		paste: 'Paste 100 paragraphs',
		delete: 'Delete 100 blocks',
		undo: 'Undo the delete',
		enter_start: 'Press Enter in the first block',
		enter_mid: 'Press Enter mid-document',
		caret_across: 'Move caret into the next block',
		extend_selection: 'Extend a selection across blocks',
		drag_select: 'Drag a selection across blocks',
		caret_frame_work: 'Move caret',
		caret_across_frame_work: 'Move caret into the next block',
		extend_selection_frame_work: 'Extend a selection across blocks',
		drag_select_frame_work: 'Drag a selection across blocks',
		document_nodes: 'Nodes in the generated document',
		dom_elements: 'DOM elements',
		anchor_names: 'Elements with an anchor name',
		shared_anchor_names: 'Anchor names used twice',
		heap_mb: 'JavaScript heap after mount',
		js_kb: 'JavaScript loaded',
		css_kb: 'CSS loaded'
	};
	const METRIC_ORDER = Object.keys(LABELS);
	// The charts in sections
	const GROUPS: { title: string; note?: string; metrics: string[] }[] = [
		{
			title: 'Interaction latency',
			note: 'From the input until the change is in the DOM and laid out.',
			metrics: ['caret', 'type', 'enter_mid', 'caret_across', 'extend_selection', 'drag_select']
		},
		{
			title: 'Frame work after a short interaction',
			note: 'Main-thread work of the frame that follows: style, layout, painting and observer callbacks. No wait for the frame, no compositor time.',
			metrics: [
				'caret_frame_work',
				'caret_across_frame_work',
				'extend_selection_frame_work',
				'drag_select_frame_work'
			]
		},
		{
			title: 'Document operations',
			metrics: ['enter', 'enter_start', 'select_all', 'paste', 'delete', 'undo']
		},
		{ title: 'Rendering', metrics: ['mount', 'layout', 'resize', 'scroll'] },
		{
			title: 'Counts and sizes',
			metrics: [
				'document_nodes',
				'dom_elements',
				'anchor_names',
				'shared_anchor_names',
				'heap_mb',
				'js_kb',
				'css_kb'
			]
		}
	];

	const machines = [...new Set(records.map((record) => record.machine.id))];
	let machine = $state(machines[0] ?? '');
	// Numbers from different suite versions measure different things: show the
	// latest version this machine recorded
	let machine_records = $derived.by(() => {
		const own = records.filter((record) => record.machine.id === machine);
		const version = Math.max(0, ...own.map((record) => record.suite_version));
		return own.filter((record) => record.suite_version === version);
	});
	let sizes = $derived(
		[...new Set(machine_records.flatMap((record) => record.config.sizes))].sort((a, b) => a - b)
	);
	let size = $state(2000);
	let show = $state<'time' | 'count'>('time');
	let mode = $state<'value' | 'ratio'>('value');
	let log_scale = $state(true);
	let include = $state<'all' | 'record' | 'backfill'>('all');

	$effect(() => {
		if (sizes.length && !sizes.includes(size)) size = sizes.includes(2000) ? 2000 : sizes[0];
	});

	// Ratios only compare against one reference build: the backfill's anchor,
	// or main at the time of a record. Ratio mode shows one reference at a time.
	let references = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- A local map inside a derived.
		const by_commit = new Map<string, { commit: string; subject: string; count: number }>();
		for (const record of machine_records) {
			if (!record.reference || (include !== 'all' && record.kind !== include)) continue;
			const entry = by_commit.get(record.reference.commit) ?? {
				commit: record.reference.commit,
				subject: record.reference.subject,
				count: 0
			};
			entry.count += 1;
			by_commit.set(entry.commit, entry);
		}
		return [...by_commit.values()].sort((a, b) => b.count - a.count);
	});
	let reference = $state('');
	$effect(() => {
		if (references.length && !references.some((entry) => entry.commit === reference))
			reference = references[0].commit;
	});
	let shown_records = $derived(
		mode === 'ratio'
			? machine_records.filter((record) => record.reference?.commit === reference)
			: machine_records
	);

	// One column per measured state of the code: a commit, or a commit with
	// uncommitted changes. Ordered by commit date, then by when it was measured.
	type Column = {
		key: string;
		commit: string;
		date: string;
		subject: string;
		dirty: boolean;
		label: string | null;
		kind: string;
		records: Record[];
	};
	let columns = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- A local map inside a derived.
		const by_key = new Map<string, Column>();
		for (const record of shown_records) {
			if (include !== 'all' && record.kind !== include) continue;
			const key = record.target.dirty
				? `${record.target.commit}+${record.recorded_at}`
				: record.target.commit;
			if (!by_key.has(key)) {
				by_key.set(key, {
					key,
					commit: record.target.commit,
					date: record.target.commit_date,
					subject: record.target.subject,
					dirty: record.target.dirty,
					label: record.label,
					kind: record.kind,
					records: []
				});
			}
			by_key.get(key)!.records.push(record);
		}
		return [...by_key.values()].sort(
			(a, b) =>
				Date.parse(a.date) - Date.parse(b.date) ||
				Date.parse(a.records[0].recorded_at) - Date.parse(b.records[0].recorded_at)
		);
	});

	// Where the browser changed between columns: a step there may be the engine, not the code
	let browser_changes = $derived.by(() => {
		const changes: { index: number; text: string }[] = [];
		let previous = '';
		columns.forEach((column, index) => {
			const browser = column.records[0].machine.browser?.split('.')[0] ?? '';
			if (previous && browser !== previous) changes.push({ index, text: `Chromium ${browser}` });
			previous = browser;
		});
		return changes;
	});

	/** The value of a metric in a column: the median over its records. */
	function value_at(column: Column, framework: string, metric: string): number | null {
		const values: number[] = [];
		for (const record of column.records) {
			const result = record.results.find(
				(entry) => entry.framework === framework && entry.nodes === size && entry.metric === metric
			);
			if (!result) continue;
			const value = mode === 'ratio' ? result.ratio : result.value;
			if (typeof value === 'number' && Number.isFinite(value)) values.push(value);
		}
		if (!values.length) return null;
		values.sort((a, b) => a - b);
		return values[values.length >> 1];
	}

	let metrics = $derived(
		METRIC_ORDER.filter((metric) =>
			shown_records.some((record) =>
				record.results.some(
					(entry) => entry.metric === metric && entry.kind === show && entry.nodes === size
				)
			)
		)
	);
	let unit_of = $derived(
		Object.fromEntries(
			machine_records.flatMap((record) => record.results.map((entry) => [entry.metric, entry.unit]))
		)
	);

	// ===== Chart geometry =====

	const WIDTH = 340;
	const HEIGHT = 190;
	const PAD = { top: 12, right: 12, bottom: 24, left: 46 };

	function nice_ticks(min: number, max: number, log: boolean): number[] {
		if (log) {
			const ticks: number[] = [];
			for (let power = Math.floor(Math.log10(min)); power <= Math.ceil(Math.log10(max)); power++) {
				for (const step of [1, 2, 5]) {
					const tick = step * 10 ** power;
					if (tick >= min * 0.999 && tick <= max * 1.001) ticks.push(tick);
				}
			}
			// Over a wide range, powers of ten only, and at most about six of them
			if (ticks.length > 7) {
				const powers = ticks.filter((tick) => tick === 10 ** Math.round(Math.log10(tick)));
				const step = Math.ceil(powers.length / 6);
				return powers.filter((_, i) => i % step === 0);
			}
			if (ticks.length >= 2) return ticks;
		}
		const span = max - min || 1;
		const step = 10 ** Math.floor(Math.log10(span / 4));
		const nice = [1, 2, 5, 10]
			.map((factor) => factor * step)
			.find((candidate) => span / candidate <= 5)!;
		const ticks = [];
		for (let tick = Math.ceil(min / nice) * nice; tick <= max + 1e-9; tick += nice)
			ticks.push(tick);
		return ticks;
	}

	function format(value: number): string {
		if (value === 0) return '0';
		if (Math.abs(value) >= 100) return String(Math.round(value));
		if (Math.abs(value) >= 10) return value.toFixed(1).replace(/\.0$/, '');
		return value.toFixed(2).replace(/0$/, '').replace(/\.0$/, '');
	}

	// eslint-disable-next-line no-unused-vars -- A parameter name in a function type.
	type Scale = (value: number) => number;

	type Chart = {
		metric: string;
		series: { framework: string; points: { index: number; value: number }[] }[];
		y: Scale;
		x: Scale;
		ticks: number[];
	};

	let charts: Chart[] = $derived(
		metrics.flatMap((metric) => {
			const series = FRAMEWORKS.map((framework) => ({
				framework,
				points: columns
					.map((column, index) => ({ index, value: value_at(column, framework, metric) }))
					.filter((point): point is { index: number; value: number } => point.value !== null)
			})).filter((entry) => entry.points.length);
			const values = series.flatMap((entry) => entry.points.map((point) => point.value));
			if (!values.length) return [];
			const log = log_scale && values.every((value) => value > 0);
			let min = Math.min(...values, mode === 'ratio' ? 1 : Infinity);
			let max = Math.max(...values, mode === 'ratio' ? 1 : -Infinity);
			if (min === max) {
				min = log ? min / 2 : min - 1;
				max = log ? max * 2 : max + 1;
			}
			// Some room above and below the lines
			if (log) {
				min /= 1.15;
				max *= 1.15;
			} else {
				const room = (max - min) * 0.1;
				min = min >= 0 && min - room < 0 ? 0 : min - room;
				max += room;
			}
			const to = (value: number) => (log ? Math.log10(value) : value);
			const plot_height = HEIGHT - PAD.top - PAD.bottom;
			const plot_width = WIDTH - PAD.left - PAD.right;
			const count = Math.max(columns.length - 1, 1);
			return [
				{
					metric,
					series,
					y: (value: number) =>
						PAD.top + plot_height - ((to(value) - to(min)) / (to(max) - to(min))) * plot_height,
					x: (index: number) =>
						PAD.left + (columns.length === 1 ? plot_width / 2 : (index / count) * plot_width),
					ticks: nice_ticks(min, max, log)
				}
			];
		})
	);

	let chart_groups = $derived(
		GROUPS.map((group) => ({
			...group,
			charts: group.metrics.flatMap((metric) => charts.filter((chart) => chart.metric === metric))
		})).filter((group) => group.charts.length)
	);

	/** A few dates along the x axis, at the first column of each new month. */
	let date_ticks = $derived.by(() => {
		const ticks: { index: number; text: string }[] = [];
		let previous = '';
		columns.forEach((column, index) => {
			const month = column.date.slice(0, 7);
			if (month !== previous) ticks.push({ index, text: month });
			previous = month;
		});
		// Columns are evenly spaced: keep labels at least 70 units apart so they never touch
		const spacing = (WIDTH - PAD.left - PAD.right) / Math.max(columns.length - 1, 1);
		const kept: typeof ticks = [];
		for (const tick of ticks) {
			const last = kept.at(-1);
			if (!last || (tick.index - last.index) * spacing >= 70) kept.push(tick);
		}
		return kept;
	});

	// ===== Hover =====

	let hover = $state<{ metric: string; index: number; left: number } | null>(null);

	function on_pointer_move(event: PointerEvent, chart: Chart) {
		const svg = event.currentTarget as SVGSVGElement;
		const box = svg.getBoundingClientRect();
		const x = ((event.clientX - box.left) / box.width) * WIDTH;
		let nearest = 0;
		let distance = Infinity;
		columns.forEach((_, index) => {
			const d = Math.abs(chart.x(index) - x);
			if (d < distance) {
				distance = d;
				nearest = index;
			}
		});
		hover = {
			metric: chart.metric,
			index: nearest,
			left: (chart.x(nearest) / WIDTH) * box.width
		};
	}

	// ===== Latest record =====

	let latest = $derived(
		[...machine_records]
			.filter((record) => record.kind === 'record')
			.sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
			.at(-1)
	);
	// Timings that stand out of the noise, and counts that grew by more than 5%
	let latest_flags = $derived(
		latest
			? latest.results.filter(
					(entry) =>
						entry.verdict === 'slower' ||
						(entry.verdict === 'more' && (entry.ratio == null || entry.ratio > 1.05))
				)
			: []
	);
</script>

<svelte:head>
	<title>Svedit benchmark history</title>
</svelte:head>

<div class="history">
	<header>
		<h1>Benchmark history</h1>
		<p>
			Every recorded benchmark run on this machine: one point per measured commit, one line per
			binding. Record a run with <code>pnpm bench:record</code>; <code>bench/README.md</code>
			explains the metrics and how to read them. Back to the
			<a href="/perftest">live comparison</a>.
		</p>
	</header>

	{#if !records.length}
		<p class="notice">
			No history yet. Run <code>pnpm bench:record</code>, then rebuild the site.
		</p>
	{:else}
		<div class="controls">
			{#if machines.length > 1}
				<label>
					Machine
					<select bind:value={machine}>
						{#each machines as id (id)}<option value={id}>{id}</option>{/each}
					</select>
				</label>
			{/if}
			<label>
				Document
				<select bind:value={size}>
					{#each sizes as option (option)}<option value={option}>{option} blocks</option>{/each}
				</select>
			</label>
			<label>
				Metrics
				<select bind:value={show}>
					<option value="time">Timings</option>
					<option value="count">Counts and sizes</option>
				</select>
			</label>
			<label>
				Show
				<select bind:value={mode}>
					<option value="value">Measured value</option>
					<option value="ratio">Ratio to the reference build</option>
				</select>
			</label>
			{#if mode === 'ratio' && references.length > 1}
				<label>
					Reference
					<select bind:value={reference}>
						{#each references as entry (entry.commit)}
							<option value={entry.commit}>
								{entry.commit.slice(0, 10)}
								{entry.subject.slice(0, 40)} ({entry.count} runs)
							</option>
						{/each}
					</select>
				</label>
			{/if}
			<label>
				Runs
				<select bind:value={include}>
					<option value="all">All</option>
					<option value="record">Recorded</option>
					<option value="backfill">Backfilled</option>
				</select>
			</label>
			<label class="check"><input type="checkbox" bind:checked={log_scale} /> Log scale</label>
		</div>

		<ul class="legend">
			{#each FRAMEWORKS as framework, i (framework)}
				<li><span class="swatch" style:background="var(--series-{i + 1})"></span>{framework}</li>
			{/each}
		</ul>

		{#if latest}
			<section class="latest">
				<h2>Latest recorded run</h2>
				<p>
					{latest.target.subject}
					<code>{latest.target.commit.slice(0, 10)}</code>{latest.target.dirty
						? ' with uncommitted changes'
						: ''}{latest.label ? `, ${latest.label}` : ''}, against
					{latest.reference
						? `${latest.reference.subject} (${latest.reference.commit.slice(0, 10)})`
						: 'no reference'}.
				</p>
				{#if latest_flags.length}
					<ul class="flags">
						{#each latest_flags as entry (`${entry.framework}${entry.nodes}${entry.metric}`)}
							<li>
								<span class="flag" aria-hidden="true">▲</span>
								<strong>{entry.verdict === 'slower' ? 'Slower' : 'More'}:</strong>
								{entry.framework}, {entry.nodes} blocks, {LABELS[entry.metric] ?? entry.metric}:
								{format(entry.value)}{entry.unit ? ` ${entry.unit}` : ''} against {format(
									entry.reference!.value
								)}{entry.unit ? ` ${entry.unit}` : ''}{entry.ratio == null
									? ''
									: ` (${entry.ratio}×)`}
							</li>
						{/each}
					</ul>
				{:else}
					<p>Nothing slower or larger stands out against the reference.</p>
				{/if}
			</section>
		{/if}

		{#if !charts.length}
			<p>No runs match these settings.</p>
		{/if}
		{#each chart_groups as group (group.title)}
			<section class="group">
				<h2>{group.title}</h2>
				{#if group.note}<p class="note">{group.note}</p>{/if}
				<div class="charts">
					{#each group.charts as chart (chart.metric)}
						{@render figure(chart)}
					{/each}
				</div>
			</section>
		{/each}
	{/if}
</div>

{#snippet figure(chart: Chart)}
	<figure>
		<figcaption>
			{LABELS[chart.metric] ?? chart.metric}<span class="unit">
				{mode === 'ratio' ? 'target ÷ reference' : unit_of[chart.metric] || 'count'}
			</span>
		</figcaption>
		<div class="plot">
			<svg
				viewBox="0 0 {WIDTH} {HEIGHT}"
				role="img"
				aria-label="{LABELS[chart.metric] ?? chart.metric} over {columns.length} measured commits"
				onpointermove={(event) => on_pointer_move(event, chart)}
				onpointerleave={() => (hover = null)}
			>
				{#each chart.ticks as tick (tick)}
					<line
						class="grid"
						x1={PAD.left}
						x2={WIDTH - PAD.right}
						y1={chart.y(tick)}
						y2={chart.y(tick)}
					/>
					<text class="tick" x={PAD.left - 6} y={chart.y(tick)} dy="0.32em" text-anchor="end">
						{format(tick)}
					</text>
				{/each}
				{#if mode === 'ratio'}
					<line
						class="baseline"
						x1={PAD.left}
						x2={WIDTH - PAD.right}
						y1={chart.y(1)}
						y2={chart.y(1)}
					/>
				{/if}
				{#each date_ticks as tick (tick.index)}
					<text class="tick" x={chart.x(tick.index)} y={HEIGHT - 6} text-anchor="middle">
						{tick.text}
					</text>
				{/each}
				{#each browser_changes as change (change.index)}
					<line
						class="engine"
						x1={chart.x(change.index)}
						x2={chart.x(change.index)}
						y1={PAD.top}
						y2={HEIGHT - PAD.bottom}
					>
						<title>{change.text} from here</title>
					</line>
				{/each}
				{#if hover?.metric === chart.metric}
					<line
						class="crosshair"
						x1={chart.x(hover.index)}
						x2={chart.x(hover.index)}
						y1={PAD.top}
						y2={HEIGHT - PAD.bottom}
					/>
				{/if}
				{#each chart.series as series (series.framework)}
					{@const color = `var(--series-${FRAMEWORKS.indexOf(series.framework) + 1})`}
					<polyline
						class="line"
						stroke={color}
						points={series.points
							.map((point) => `${chart.x(point.index)},${chart.y(point.value)}`)
							.join(' ')}
					/>
					{#each series.points as point (point.index)}
						<circle
							class="dot"
							class:backfill={columns[point.index].kind === 'backfill'}
							fill={color}
							cx={chart.x(point.index)}
							cy={chart.y(point.value)}
							r={hover?.metric === chart.metric && hover.index === point.index ? 4.5 : 3}
						/>
					{/each}
				{/each}
			</svg>
			{#if hover?.metric === chart.metric && columns[hover.index]}
				{@const column = columns[hover.index]}
				<div
					class="tooltip"
					style:left="{hover.left}px"
					class:flip={hover.index > columns.length / 2}
				>
					<div class="subject">{column.subject}</div>
					<div class="meta">
						<code>{column.commit.slice(0, 10)}</code>
						{column.date.slice(0, 10)}{column.dirty ? ', uncommitted changes' : ''}{column.kind ===
						'backfill'
							? ', backfilled'
							: ''}{column.label ? `, ${column.label}` : ''}
					</div>
					{#each FRAMEWORKS as framework, i (framework)}
						{@const value = value_at(column, framework, chart.metric)}
						{#if value !== null}
							<div class="row">
								<span class="swatch" style:background="var(--series-{i + 1})"></span>{framework}
								<span class="value">
									{format(value)}{mode === 'ratio'
										? '×'
										: unit_of[chart.metric]
											? ` ${unit_of[chart.metric]}`
											: ''}
								</span>
							</div>
						{/if}
					{/each}
				</div>
			{/if}
		</div>
		<details>
			<summary>Data table</summary>
			<table>
				<thead>
					<tr>
						<th>Commit</th>{#each chart.series as series (series.framework)}<th>
								{series.framework}
							</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each columns as column, index (column.key)}
						<tr>
							<td><code>{column.commit.slice(0, 8)}</code> {column.subject}</td>
							{#each chart.series as series (series.framework)}
								{@const point = series.points.find((entry) => entry.index === index)}
								<td class="number">{point ? format(point.value) : ''}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</details>
	</figure>
{/snippet}

<style>
	.history {
		--series-1: #257de0;
		--series-2: #f47230;
		--series-3: #00b894;
		--grid: color-mix(in oklch, var(--foreground) 10%, var(--background));
		--muted: color-mix(in oklch, var(--foreground) 60%, var(--background));
		--critical: #d92d20;
		max-width: 1140px;
		margin: 0 auto;
		padding: 4.5rem 1rem 3rem;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
		font-size: 14px;
		line-height: 1.5;
		color: var(--foreground);
	}
	@media (prefers-color-scheme: dark) {
		.history {
			--series-1: #338ced;
			--series-2: #e76624;
			--series-3: #00a888;
			--critical: #f0605a;
		}
	}
	h1 {
		font-size: 1.8rem;
		font-weight: 700;
		margin-bottom: 0.5rem;
	}
	h2 {
		font-size: 1rem;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}
	header p {
		max-width: 72ch;
		margin-bottom: 1rem;
	}
	code {
		font-size: 0.9em;
		background: color-mix(in oklch, var(--background) 92%, var(--foreground));
		padding: 0.05em 0.3em;
		border-radius: 3px;
	}
	.notice {
		padding: 0.6rem 0.8rem;
		border-radius: 6px;
		border: 1px solid color-mix(in oklch, var(--accent) 40%, transparent);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
		align-items: center;
		margin-bottom: 0.75rem;
	}
	.controls label {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		color: var(--muted);
	}
	.controls select {
		color: var(--foreground);
	}
	.legend {
		display: flex;
		gap: 1.25rem;
		list-style: none;
		padding: 0;
		margin: 0 0 1rem;
	}
	.legend li,
	.tooltip .row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.swatch {
		width: 12px;
		height: 3px;
		border-radius: 2px;
		flex: none;
	}
	.latest {
		margin-bottom: 1.5rem;
		max-width: 80ch;
	}
	.flags {
		list-style: none;
		padding: 0;
		margin: 0.25rem 0 0;
	}
	.flag {
		color: var(--critical);
		margin-right: 0.25rem;
	}
	.group {
		margin-top: 1.75rem;
	}
	.group .note {
		color: var(--muted);
		margin-bottom: 0.5rem;
	}
	.charts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
		gap: 1.5rem 1.25rem;
	}
	figure {
		margin: 0;
		min-width: 0;
	}
	figcaption {
		font-weight: 600;
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.unit {
		font-weight: 400;
		color: var(--muted);
	}
	.plot {
		position: relative;
	}
	svg {
		display: block;
		width: 100%;
		height: auto;
		overflow: visible;
		touch-action: pan-y;
	}
	.grid {
		stroke: var(--grid);
		stroke-width: 1;
	}
	.baseline {
		stroke: var(--muted);
		stroke-width: 1;
	}
	.crosshair {
		stroke: var(--muted);
		stroke-width: 1;
	}
	.engine {
		stroke: var(--muted);
		stroke-width: 1;
		stroke-dasharray: 2 3;
	}
	.tick {
		font-size: 10px;
		fill: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.line {
		fill: none;
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.dot {
		stroke: var(--background);
		stroke-width: 2;
	}
	.dot.backfill {
		fill-opacity: 0.55;
	}
	.tooltip {
		position: absolute;
		top: 0;
		transform: translateX(12px);
		min-width: 180px;
		max-width: 260px;
		padding: 0.5rem 0.6rem;
		border-radius: 6px;
		background: var(--background);
		border: 1px solid var(--grid);
		box-shadow: 0 4px 16px color-mix(in oklch, var(--foreground) 12%, transparent);
		pointer-events: none;
		font-size: 12px;
		z-index: 1;
	}
	.tooltip.flip {
		transform: translateX(calc(-100% - 12px));
	}
	.tooltip .subject {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.tooltip .meta {
		color: var(--muted);
		margin-bottom: 0.3rem;
	}
	.tooltip .value,
	.number {
		margin-left: auto;
		font-variant-numeric: tabular-nums;
	}
	details {
		margin-top: 0.25rem;
		font-size: 12px;
		color: var(--muted);
	}
	details table {
		width: 100%;
		border-collapse: collapse;
		color: var(--foreground);
	}
	details th,
	details td {
		text-align: left;
		padding: 0.15rem 0.3rem;
		border-bottom: 1px solid var(--grid);
	}
	.number {
		text-align: right;
	}
</style>
