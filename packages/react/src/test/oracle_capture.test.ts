/**
 * Gap oracle capture (scripts/gap_oracle.js) over the demo document, headless,
 * with every gap positioned, in a fixed viewport, at rest and in a few
 * selection states. Each state is written to
 * `.vitest/oracle/react/<VITE_ORACLE>/<state>.json` at the repository root.
 * The documents of the nesting fixture (demo-shared, nesting_fixture.ts) go
 * to `.vitest/oracle/react/<VITE_ORACLE>-fixture/`, one file per document and
 * state.
 * Skipped unless VITE_ORACLE is set. A run overwrites its own state files but
 * leaves others in place, so reuse a label only for the same states:
 *
 *   VITE_ORACLE=before pnpm --filter @svedit/react exec vitest run src/test/oracle_capture.test.ts
 *   (make the change)
 *   VITE_ORACLE=after pnpm --filter @svedit/react exec vitest run src/test/oracle_capture.test.ts
 *   node scripts/oracle_diff.mjs .vitest/oracle/react/before .vitest/oracle/react/after
 *
 * The Svelte and Vue suites hold the same capture over the same document
 * and stage, so `.vitest/oracle/svelte/<run>` and
 * `.vitest/oracle/react/<run>` compare across bindings too.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { page, commands } from 'vitest/browser';
import oracle_src from '../../../../scripts/gap_oracle.js?raw';
import { Session, fill_document_defaults } from '../lib/index.js';
import type { Selection } from '../lib/index.js';
import { create_demo_doc } from '@svedit/demo-shared/src/demo_doc.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import { nesting_fixture_captures } from '@svedit/demo-shared/src/nesting_fixture_states.js';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.js';
import { NestingStage } from './testing_components/NestingFixture.js';
import { settle, make_nesting_session } from './test_utils.js';

const binding = 'react';
const run = import.meta.env.VITE_ORACLE as string | undefined;

type OracleWindow = Window & {
	__oracle_capture: () => { n: number; collisions: string[]; boxes: Record<string, unknown> };
	__oracle_states: (session: unknown) => [string, Selection][];
};

// The same document in every binding (the Svelte demo's copy): the copy names
// one framework and the
// images are ones every demo ships, so text and image metrics match across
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

type Capture = {
	name: string;
	/** The directory under `.vitest/oracle/react/`. The demo's is the bare run label, which other tools diff. */
	directory: string;
	make_session: () => Session<any>;
	states: (session: Session<any>, oracle: OracleWindow) => [string, Selection][];
	/** The component the session is rendered in */
	stage: typeof SveditTestWithKeymap;
	/** Starts every state file's name, for captures that share a directory. */
	prefix: string;
};

const captures: Capture[] = [
	{
		name: 'demo',
		directory: `${run}`,
		make_session: () =>
			new Session(document_schema, fill_document_defaults(stage_doc, document_schema), {
				...app_config,
				visibility_culling: false
			}),
		states: (session, oracle) => oracle.__oracle_states(session),
		stage: SveditTestWithKeymap,
		prefix: ''
	},
	...nesting_fixture_captures.map((fixture): Capture => ({
		name: `fixture ${fixture.name}`,
		directory: `${run}-fixture`,
		make_session: () => make_nesting_session(fixture.doc()),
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
				const { container } = await render(createElement(capture_of.stage, { session }));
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
					const file = capture_of.prefix + label.replace(/[^\w.-]+/g, '_');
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
