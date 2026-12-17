import { define_document_schema } from 'svedit';

/**
 * Kitchen-sink schema for the insertion-geometry playground. One block type
 * per class of layout that strains the node gap model. Kept deliberately plain: no marks, single-line
 * text everywhere except paragraphs, so every effect on screen comes from the
 * layout and not from rich text.
 */
export const playground_schema = define_document_schema({
	playground: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: [
					'paragraph',
					'heading',
					'list_item',
					'tabs',
					'deck',
					'stack',
					'carousel',
					'accordion_item',
					'section',
					'outline',
					'pinboard',
					'canvas',
					'table',
					'timeline',
					'grid',
					'wrap'
				],
				default_node_type: 'paragraph'
			}
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: [], allow_newlines: true }
		}
	},
	heading: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: [], allow_newlines: false }
		}
	},
	// A paragraph with a bullet. Items sit in the body directly, like the
	// accordion items: a run of them is the list.
	list_item: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: [], allow_newlines: false }
		}
	},

	// Class 1, split nodes: the label lives in the strip, the panel below.
	tabs: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['tab'], default_node_type: 'tab' }
		}
	},
	tab: {
		kind: 'block',
		properties: {
			label: { type: 'text', mark_types: [], allow_newlines: false },
			content: { type: 'node_array', node_types: ['paragraph'], default_node_type: 'paragraph' }
		}
	},

	// Class 2, overlapping items in a flow: cards fanned with a negative
	// margin. `fan` additionally rotates them (class 7, transformed items).
	deck: {
		kind: 'block',
		properties: {
			fan: { type: 'boolean', default: false },
			cards: { type: 'node_array', node_types: ['card'], default_node_type: 'card' }
		}
	},
	card: {
		kind: 'block',
		properties: {
			title: { type: 'text', mark_types: [], allow_newlines: false },
			hue: { type: 'integer', default: 200 }
		}
	},
	// Class 2 in column flow: cards shingled vertically.
	stack: {
		kind: 'block',
		properties: {
			cards: { type: 'node_array', node_types: ['card'], default_node_type: 'card' }
		}
	},

	// Class 3, one visible at a time: a scroll-snap row whose dots are the
	// browser's own scroll markers (carousel.css).
	carousel: {
		kind: 'block',
		properties: {
			slides: { type: 'node_array', node_types: ['slide'], default_node_type: 'slide' }
		}
	},
	slide: {
		kind: 'block',
		properties: {
			title: { type: 'text', mark_types: [], allow_newlines: false },
			body: { type: 'text', mark_types: [], allow_newlines: true }
		}
	},

	// Class 3, hidden nested arrays: the answer is collapsed until revealed.
	// Items sit in the body directly, with no accordion around them: a
	// wrapper would add an array, and its edge gaps, for no content.
	accordion_item: {
		kind: 'block',
		properties: {
			question: { type: 'text', mark_types: [], allow_newlines: false },
			answer: { type: 'node_array', node_types: ['paragraph'], default_node_type: 'paragraph' }
		}
	},

	// Deep nesting with no padding anywhere: the case for Svedit's own
	// nesting cues. A section holds paragraphs and further sections.
	section: {
		kind: 'block',
		properties: {
			children: {
				type: 'node_array',
				node_types: ['paragraph', 'section'],
				default_node_type: 'paragraph'
			}
		}
	},

	// The same shape with chrome of its own: an outliner, where every
	// paragraph is a bulleted line and a nested outline hangs under the line
	// before it.
	outline: {
		kind: 'block',
		properties: {
			children: {
				type: 'node_array',
				node_types: ['paragraph', 'outline'],
				default_node_type: 'paragraph'
			}
		}
	},

	// Class 4, placement by coordinates: order is bookkeeping, x/y is meaning.
	pinboard: {
		kind: 'block',
		properties: {
			pins: { type: 'node_array', node_types: ['pin'], default_node_type: 'pin' }
		}
	},
	pin: {
		kind: 'block',
		properties: {
			x: { type: 'integer', default: 1 },
			y: { type: 'integer', default: 1 },
			content: { type: 'text', mark_types: [], allow_newlines: false }
		}
	},
	// Class 4, free placement: notes at pixel coordinates on a canvas.
	canvas: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['sticky'], default_node_type: 'sticky' }
		}
	},
	sticky: {
		kind: 'block',
		properties: {
			x: { type: 'integer', default: 16 },
			y: { type: 'integer', default: 16 },
			hue: { type: 'integer', default: 80 },
			content: { type: 'text', mark_types: [], allow_newlines: true }
		}
	},

	// Class 4, a table: rows of cells as nested arrays. A cell gap belongs to
	// one row, but a cell is a column; the inserter mirrors it across rows.
	table: {
		kind: 'block',
		properties: {
			rows: { type: 'node_array', node_types: ['row'], default_node_type: 'row' }
		}
	},
	row: {
		kind: 'block',
		properties: {
			cells: { type: 'node_array', node_types: ['table_cell'], default_node_type: 'table_cell' }
		}
	},
	table_cell: {
		kind: 'block',
		properties: {
			content: { type: 'text', mark_types: [], allow_newlines: false }
		}
	},

	// Class 5, visually merged sequence: a spine runs through the events.
	timeline: {
		kind: 'block',
		properties: {
			events: { type: 'node_array', node_types: ['event'], default_node_type: 'event' }
		}
	},
	event: {
		kind: 'block',
		properties: {
			date: { type: 'text', mark_types: [], allow_newlines: false },
			content: { type: 'text', mark_types: [], allow_newlines: true }
		}
	},

	// Control case: a plain wrapping grid, the layout the gap math was built
	// for. Any change to the row formulas must leave this one untouched.
	grid: {
		kind: 'block',
		properties: {
			cells: { type: 'node_array', node_types: ['cell'], default_node_type: 'cell' }
		}
	},
	cell: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: [], allow_newlines: false }
		}
	},
	// Wrapping rows with a twist: alignment, direction and column count come
	// from the model so one component covers centred, end-aligned,
	// single-column and right-to-left rows.
	wrap: {
		kind: 'block',
		properties: {
			columns: { type: 'integer', default: 3 },
			// Mixed widths (15, 15, 60, 15 percent) put the last row's item to
			// the right of where the previous row's last item starts.
			mixed: { type: 'boolean', default: false },
			align: { type: 'string', default: 'start' },
			dir: { type: 'string', default: 'ltr' },
			// flex-direction: row-reverse, the other way a row runs backwards.
			reverse: { type: 'boolean', default: false },
			cells: { type: 'node_array', node_types: ['cell'], default_node_type: 'cell' }
		}
	}
});
