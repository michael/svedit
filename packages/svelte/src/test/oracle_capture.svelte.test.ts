/**
 * Gap oracle capture (scripts/gap_oracle.js) over the demo document, headless,
 * with every gap positioned, in a fixed viewport, at rest and in a few
 * selection states. Each state is written to
 * `.vitest/oracle/svelte/<VITE_ORACLE>/<state>.json` at the repository root.
 * The playground and the nesting lab are captured the same way, to
 * `.vitest/oracle/svelte/<VITE_ORACLE>-playground/` and
 * `.vitest/oracle/svelte/<VITE_ORACLE>-lab/`: they hold the layouts the demo
 * has none of (decks, stacks, wrapping rows, grids, arrays nested five deep).
 * The documents of the nesting fixture (demo-shared, nesting_fixture.ts) go
 * to `.vitest/oracle/svelte/<VITE_ORACLE>-fixture/`, one file per document
 * and state; the React and Vue suites write the same files.
 * Skipped unless VITE_ORACLE is set. A run overwrites its own state files but
 * leaves others in place, so reuse a label only for the same states:
 *
 *   VITE_ORACLE=before pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
 *   (make the change)
 *   VITE_ORACLE=after pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
 *   node scripts/oracle_diff.mjs .vitest/oracle/svelte/before .vitest/oracle/svelte/after
 *
 * The React and Vue suites hold the same capture (oracle_capture.test.ts) over
 * the same document and stage, so `.vitest/oracle/svelte/<run>` and
 * `.vitest/oracle/react/<run>` compare across bindings too.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, commands } from 'vitest/browser';
import oracle_src from '../../../../scripts/gap_oracle.js?raw';
import { Session, fill_document_defaults } from '../lib/index.js';
import type { DocumentPath, Selection } from '../lib/index.js';
import { create_demo_doc } from '@svedit/demo-shared/src/demo_doc.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import { playground_doc } from '../routes/playground/playground_doc.js';
import { lab_doc } from '../routes/lab/nesting/lab_doc.js';
import {
	make_nesting_config,
	nesting_node_types,
	nesting_schema
} from '@svedit/demo-shared/src/nesting_fixture.js';
import { nesting_fixture_captures } from '@svedit/demo-shared/src/nesting_fixture_states.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.svelte';
import NestingFixture from './testing_components/NestingFixture.svelte';
import NestingStage from './testing_components/NestingStage.svelte';
import { settle } from './test_utils.js';

const binding = 'svelte';
const run = import.meta.env.VITE_ORACLE as string | undefined;

type OracleWindow = Window & {
	__oracle_capture: () => { n: number; collisions: string[]; boxes: Record<string, unknown> };
	__oracle_states: (session: unknown) => [string, Selection][];
};

// The same document in every binding (the Svelte demo's copy): the copy names
// one framework and the images are ones every demo ships, so text and image metrics match across
// bindings.
const stage_doc = create_demo_doc(
	{
		name: 'Svelte',
		version: 'Svelte 5',
		site_url: 'https://svelte.dev',
		logo_image: 'github.svg',
		framework_image: 'editable.svg',
		component_file: 'Svedit.svelte'
	},
	'/'
);

// Brand colors differ per binding (the demo's accent and foreground, the
// library's --editing default); pin them so a cross-binding diff shows chrome
// differences only. Transitions and animations off, so no capture lands
// mid-flight.
const stage_css = `
:root {
	--accent: oklch(65.51% 0.2334 34.36) !important;
	--foreground: oklch(32.11% 0 0) !important;
	--editing: oklch(60% 0.22 283) !important;
	--node-caret-animation: none !important;
}
*, *::before, *::after {
	transition: none !important;
	animation: none !important;
}
`;

async function images_settled() {
	await Promise.all(
		Array.from(document.images, (img) =>
			img.complete
				? null
				: new Promise((resolve) => {
						img.addEventListener('load', resolve, { once: true });
						img.addEventListener('error', resolve, { once: true });
					})
		)
	);
}

/** The capture runs over documents of more than one schema, so the session is untyped here. */
type AnySession = Session<any>;

// The oracle's own states stop at the first four nested arrays. The playground
// lines its layouts up one after another, so its states also select into every
// array of the layouts whose seams move with the selection or run along a row.
const row_and_seam_layouts = new Set(['deck', 'stack', 'wrap', 'grid', 'chips', 'tabs']);

/** The oracle's states, plus a node selection and a text caret in every array of those layouts. */
function layout_states(session: AnySession): [string, Selection][] {
	const texts: { path: DocumentPath; depth: number }[] = [];
	const arrays: { path: DocumentPath; depth: number; length: number }[] = [];
	const visit = (path: DocumentPath, depth: number) => {
		const node = session.get(path);
		const properties: Record<string, { type: string }> = session.schema[node.type].properties;
		for (const [property, definition] of Object.entries(properties)) {
			if (definition.type === 'text') texts.push({ path: [...path, property], depth });
			else if (definition.type === 'node') {
				if (node[property]) visit([...path, property], depth);
			} else if (definition.type === 'node_array') {
				const ids: string[] = node[property].nodes;
				arrays.push({ path: [...path, property], depth: depth + 1, length: ids.length });
				ids.forEach((_, i) => visit([...path, property, i], depth + 1));
			}
		}
	};
	visit([session.document_id], 0);
	const by_depth = (a: { depth: number }, b: { depth: number }) => b.depth - a.depth;
	const deepest_text = [...texts].sort(by_depth)[0];
	const deepest_array = arrays.filter((a) => a.length > 0).sort(by_depth)[0];
	const owner_type = (path: DocumentPath) =>
		(session.get(path.slice(0, -1)) as { type: string }).type;
	const nested = arrays.filter((a) => a.depth > 1 && a.length >= 2);
	const selected = arrays.filter(
		(a) =>
			a.length >= 2 &&
			(nested.slice(0, 4).includes(a) || row_and_seam_layouts.has(owner_type(a.path)))
	);
	const out: [string, Selection][] = [];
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
	for (const array of selected) {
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
}

// Every gap is positioned in every capture, so no box depends on what the
// visibility registry has seen by the time a state is read.
const unculled = <C extends object>(config: C) => ({ ...config, visibility_culling: false });

type Capture = {
	name: string;
	/** The directory under `.vitest/oracle/svelte/`. The demo's is the bare run label, which other tools diff. */
	directory: string;
	make_session: () => AnySession;
	states: (session: AnySession, oracle: OracleWindow) => [string, Selection][];
	/** The component the session is rendered in, the demo's page unless given. */
	stage?: typeof SveditTestWithKeymap;
	/** Starts every state file's name, for captures that share a directory. */
	prefix?: string;
};

const nesting_node_components = Object.fromEntries(
	nesting_node_types.map((type) => [type, NestingFixture])
);

const captures: Capture[] = [
	{
		name: 'demo',
		directory: `${run}`,
		make_session: () =>
			new Session(
				document_schema,
				fill_document_defaults(stage_doc, document_schema),
				unculled(app_config)
			),
		states: (session, oracle) => oracle.__oracle_states(session)
	},
	{
		name: 'playground',
		directory: `${run}-playground`,
		make_session: () =>
			new Session(
				playground_schema,
				fill_document_defaults(playground_doc, playground_schema),
				unculled(playground_config)
			),
		states: layout_states
	},
	{
		name: 'lab',
		directory: `${run}-lab`,
		make_session: () =>
			new Session(
				playground_schema,
				fill_document_defaults(lab_doc, playground_schema),
				unculled(playground_config)
			),
		states: layout_states
	},
	...nesting_fixture_captures.map((fixture): Capture => ({
		name: `fixture ${fixture.name}`,
		directory: `${run}-fixture`,
		make_session: () =>
			new Session(nesting_schema, fixture.doc(), make_nesting_config(nesting_node_components)),
		states: () => fixture.states,
		stage: NestingStage,
		prefix: `${fixture.name}_`
	}))
];

describe.runIf(run)('oracle capture', () => {
	it.each(captures)(
		'captures the $name document in every state',
		async (capture_of) => {
			expect(run).toMatch(/^[\w.-]+$/);
			const previous_viewport = [window.innerWidth, window.innerHeight] as const;
			const stage_style = document.createElement('style');
			stage_style.textContent = stage_css;
			document.head.append(stage_style);
			try {
				await page.viewport(1280, 900);
				(0, eval)(oracle_src);
				const oracle = window as unknown as OracleWindow;
				const session = capture_of.make_session();
				const { container } = await render(capture_of.stage ?? SveditTestWithKeymap, { session });
				// The stage font is the bundled JetBrains Mono, never an OS fallback.
				const faces = await document.fonts.load('16px "JetBrains Mono"');
				expect(faces.length).toBeGreaterThan(0);
				await document.fonts.ready;
				await images_settled();
				const broken = Array.from(document.images)
					.filter((img) => img.naturalWidth === 0 && img.getAttribute('src'))
					.map((img) => img.getAttribute('src'));
				expect(broken).toEqual([]);
				const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
				canvas.focus();
				await settle({ rafs: 6, ms: 50 });

				const states: [string, Selection | null][] = [
					['rest', null],
					...capture_of.states(session, oracle)
				];
				expect(states.length).toBeGreaterThan(2);
				const written = new Set<string>();
				for (const [label, selection] of states) {
					session.selection = selection;
					await settle({ rafs: 6, ms: 50 });
					window.scrollTo(0, 0);
					await settle({ rafs: 6, ms: 50 });
					const capture = oracle.__oracle_capture();
					expect(capture.collisions, label).toEqual([]);
					const file = (capture_of.prefix ?? '') + label.replace(/[^\w.-]+/g, '_');
					expect(written.has(file), label).toBe(false);
					written.add(file);
					await commands.writeFile(
						`../../.vitest/oracle/${binding}/${capture_of.directory}/${file}.json`,
						JSON.stringify(capture.boxes, null, 1)
					);
				}
				session.selection = null;
			} finally {
				stage_style.remove();
				await page.viewport(...previous_viewport);
			}
		},
		120_000
	);
});
