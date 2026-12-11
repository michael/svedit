/**
 * The demo document, exercised (exercise.ts). Skipped unless VITE_EXERCISE is
 * set, since it is slow:
 *
 *   VITE_EXERCISE=1 pnpm --filter svedit exec vitest run --project browser src/test/exercise.svelte.test.ts
 *
 * samples one position per structural context and an array's first and last
 * offsets; `VITE_EXERCISE=every` visits every text property and every offset.
 */
import { describe } from 'vitest';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import { create_demo_doc } from '@svedit/demo-shared/src/demo_doc.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import { exercise } from './exercise.js';

const mode = import.meta.env.VITE_EXERCISE as string | undefined;

function make_demo_session() {
	const demo_doc = create_demo_doc(
		{
			name: 'Svelte',
			version: 'Svelte 5',
			site_url: 'https://svelte.dev',
			logo_image: 'svelte-logo.svg',
			framework_image: 'svelte-framework.svg',
			component_file: 'Svedit.svelte'
		},
		'/'
	);
	return new Session(document_schema, fill_document_defaults(demo_doc, document_schema), {
		...app_config,
		visibility_culling: false
	});
}

describe.runIf(mode)('exercise', () => {
	exercise(
		'the demo, exercised',
		make_demo_session,
		mode === 'every'
			? { arrays: 'every offset', positions: 'every' }
			: { arrays: 'edges', positions: 'one per signature' }
	);
});
