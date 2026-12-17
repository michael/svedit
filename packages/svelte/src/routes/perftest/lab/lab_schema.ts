import { define_document_schema } from 'svedit';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../../demo_config.js';
import { playground_config } from '../../playground/playground_config.js';
import { playground_schema } from '../../playground/playground_schema.js';
import Table from '../../playground/components/Table.svelte';
import Row from '../../playground/components/Row.svelte';
import TableCell from '../../playground/components/TableCell.svelte';
import LabPage from './LabPage.svelte';
import Nav from './Nav.svelte';

/**
 * The lab's schema: the demo's, plus what a document that shares nodes needs.
 *
 * `?shared=<percent>` generates a `lab_page` instead of a `page`: its nav is
 * one node referenced from two node properties (`header` and `footer`), and
 * the given share of its body slots hold a table that the body references
 * twice, so typing in a cell is editing a copy three levels deep. Without
 * `shared` the document is the demo's `page`, and nothing here is mounted.
 */
export const lab_schema = define_document_schema({
	...document_schema,
	lab_page: {
		kind: 'document',
		properties: {
			header: { type: 'node', node_types: ['nav'] },
			body: {
				...document_schema.page.properties.body,
				node_types: [...document_schema.page.properties.body.node_types, 'table']
			},
			footer: { type: 'node', node_types: ['nav'] },
			keywords: { type: 'string_array' },
			daily_visitors: { type: 'integer_array' },
			created_at: { type: 'datetime' }
		}
	},
	nav: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['button'], default_node_type: 'button' }
		}
	},
	// The playground's table: rows of cells as nested arrays
	table: playground_schema.table,
	row: playground_schema.row,
	table_cell: playground_schema.table_cell
});

export const lab_config = {
	...app_config,
	node_components: {
		...app_config.node_components,
		lab_page: LabPage,
		nav: Nav,
		table: Table,
		row: Row,
		table_cell: TableCell
	},
	// Enter in a table inserts a row or a cell: the playground's inserters,
	// which mirror a new cell across every row. The nav's items are buttons,
	// which the demo already inserts.
	inserters: {
		...app_config.inserters,
		table: playground_config.inserters.table,
		row: playground_config.inserters.row,
		table_cell: playground_config.inserters.table_cell
	}
};
