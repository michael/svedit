/**
 * Small documents for the bindings' tests, on the demo schema.
 */

type Nodes = Record<string, { id: string; type: string; [property: string]: unknown }>;

const text = (content: string) => ({ content, marks: [], annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/**
 * A page `page_1` with the stories `story_1` and `story_2`, whose `buttons`
 * arrays hold the given button ids. A button listed twice, in one story or
 * in both, is one node referenced twice.
 */
export function two_stories_nodes(first_buttons: string[], second_buttons: string[]): Nodes {
	const nodes: Nodes = {};
	for (const id of [...first_buttons, ...second_buttons]) {
		nodes[id] = { id, type: 'button', content: text(id), href: '#' };
	}
	for (const [id, buttons] of [
		['story_1', first_buttons],
		['story_2', second_buttons]
	] as const) {
		nodes[id] = {
			id,
			type: 'story',
			layout: 'image-left',
			image: '',
			title: text(id),
			description: text('Description'),
			buttons: array(buttons)
		};
	}
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: array(['story_1', 'story_2']),
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return nodes;
}
