import Session from '../lib/Session.js';
import {
	make_nesting_config,
	nesting_node_types,
	nesting_schema
} from '@svedit/demo-shared/src/nesting_fixture.js';
import type { Document } from '../lib/types.js';
import NestingFixture from './testing_components/NestingFixture.vue';

/** A session over a document of the nesting fixture. */
export function make_nesting_session(doc: Document) {
	const node_components = Object.fromEntries(
		nesting_node_types.map((type) => [type, NestingFixture])
	);
	return new Session(nesting_schema, doc, make_nesting_config(node_components));
}
