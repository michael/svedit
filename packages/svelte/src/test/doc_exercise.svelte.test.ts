/**
 * The playground and the demo, exercised once per structural context (the
 * node types and properties along a path) at a text and at the edges of an
 * array (exercise.ts).
 */
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import { create_demo_doc } from '@svedit/demo-shared/src/demo_doc.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import { playground_doc } from '../routes/playground/playground_doc.js';
import { app_config } from '../routes/demo_config.js';
import { exercise } from './exercise.js';

function make_playground_session() {
	return new Session(playground_schema, fill_document_defaults(playground_doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}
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

exercise('the playground, exercised', make_playground_session, {
	arrays: 'edges',
	positions: 'one per signature'
});
exercise('the demo, exercised', make_demo_session, {
	arrays: 'edges',
	positions: 'one per signature'
});
