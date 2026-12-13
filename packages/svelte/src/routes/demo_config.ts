import {
	export_text_html,
	escape_html,
	safe_html_href,
	SelectAllCommand,
	InsertDefaultNodeCommand,
	InsertDefaultNodeBeforeCommand,
	ExitBreakCommand,
	AddNewLineCommand,
	BreakTextNodeCommand,
	ToggleMarkCommand,
	ToggleAnnotationCommand,
	UndoCommand,
	RedoCommand,
	SelectParentCommand,
	SelectAdjacentFieldCommand,
	LevelStepCommand,
	define_keymap,
	can_insert_nodes
} from 'svedit';
import type { DocumentNode, HtmlPasteConfig } from 'svedit';
import type { Component } from 'svelte';
import { CycleLayoutCommand, CycleNodeTypeCommand, ToggleLinkCommand } from './commands.svelte.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import nanoid from '@svedit/demo-shared/src/nanoid.js';

import Overlays from './components/Overlays.svelte';
import GapInsertTool from './components/GapInsertTool.svelte';
import Page from './components/Page.svelte';
import Story from './components/Story.svelte';
import Button from './components/Button.svelte';
import Paragraph from './components/Paragraph.svelte';
import Heading1 from './components/Heading1.svelte';
import Heading2 from './components/Heading2.svelte';
import Heading3 from './components/Heading3.svelte';
import List from './components/List.svelte';
import ListItem from './components/ListItem.svelte';
import ImageGrid from './components/ImageGrid.svelte';
import ImageGridItem from './components/ImageGridItem.svelte';
import Hero from './components/Hero.svelte';
import Strong from './components/Strong.svelte';
import Emphasis from './components/Emphasis.svelte';
import Code from './components/Code.svelte';
import Highlight from './components/Highlight.svelte';
import Link from './components/Link.svelte';
import Section from './components/Section.svelte';

type NodeType = keyof typeof document_schema;
type AnnotationNodeType = {
	[T in NodeType]: (typeof document_schema)[T]['kind'] extends 'annotation' ? T : never;
}[NodeType];
type RenderableNodeType = Exclude<NodeType, AnnotationNodeType>;

// App-specific config object, always available via doc.config for introspection
export const app_config = {
	html_paste: {
		blocks: {
			p: { type: 'paragraph', text_property: 'content' },
			h1: { type: 'heading_1', text_property: 'content' },
			h2: { type: 'heading_2', text_property: 'content' },
			h3: { type: 'heading_3', text_property: 'content' }
		},
		marks: {
			bold: { type: 'strong' },
			link: ({ href }) => ({ type: 'link', properties: { href } })
		}
	} satisfies HtmlPasteConfig,
	// Custom ID generator function
	generate_id: nanoid,
	// Provide overrides for system components (node_gap, node_gap_markers,
	// node_selection_markers), user-land overlays (link previews, etc.) or
	// gap-scoped tools (node_gap_tools, rendered inside the active gap marker)
	system_components: {
		overlays: Overlays,
		node_gap_tools: GapInsertTool
	},
	// Registry of components for each node type
	node_components: {
		page: Page,
		button: Button,
		paragraph: Paragraph,
		heading_1: Heading1,
		heading_2: Heading2,
		heading_3: Heading3,
		story: Story,
		list: List,
		list_item: ListItem,
		image_grid: ImageGrid,
		image_grid_item: ImageGridItem,
		hero: Hero,
		strong: Strong,
		emphasis: Emphasis,
		code: Code,
		highlight: Highlight,
		link: Link,
		section: Section
		// NOTE: `marker` must not have a component: it is an annotation, so it
		// is data-only and may overlap marks (e.g. a section) and other
		// annotations. Covered node wrappers get `anno-marker` classes
		// automatically — see demo-shared/styles/annotations.css for how it's styled with
		// pure CSS.
	} satisfies Record<RenderableNodeType, Component>,
	// Toggle view classes for the editor. On by default.
	view_classes: true,
	handle_property_deletion: (tr, path) => {
		const property_definition = tr.inspect(path);
		if (property_definition?.type !== 'string' || property_definition?.name !== 'image') return;
		tr.set(path, '');
	},
	handle_media_paste: async (doc, pasted_media) => {
		// ATTENTION: In a real-world-app, you may want to upload `pasted_media` here,
		// before referencing them from the document.

		if (doc.selection.type === 'property') {
			const property_definition = doc.inspect(doc.selection.path);
			if (property_definition.name === 'image') {
				const tr = doc.tr;
				tr.set(doc.selection.path, pasted_media[0].data_url);
				doc.apply(tr);
			}
			return null;
		} else {
			const pasted_json: { main_nodes: string[]; nodes: Record<string, DocumentNode> } = {
				main_nodes: [],
				nodes: {}
			};
			// When caret inside an image grid we want to insert an image_grid_item
			// otherwise we want to insert a story, as that is the only body node,
			// that can carry an image.
			let target_node_type;
			if (doc.can_insert('image_grid_item')) {
				target_node_type = 'image_grid_item';
			} else {
				target_node_type = 'story';
			}
			for (let i = 0; i < pasted_media.length; i++) {
				const pasted_image = pasted_media[i];
				pasted_json.nodes['node_' + i] = {
					id: 'node_' + i,
					type: target_node_type,
					image: pasted_image.data_url
				};
				pasted_json.main_nodes.push('node_' + i);
			}
			return pasted_json;
		}
	},

	mark_html_exporters: {
		strong: (_node, content) => `<strong>${content}</strong>`,
		emphasis: (_node, content) => `<em>${content}</em>`,
		code: (_node, content) => `<code>${content}</code>`,
		highlight: (_node, content) => `<mark>${content}</mark>`,
		link: (node, content) => {
			const href = safe_html_href(node.href || '');
			return href ? `<a href="${escape_html(href)}">${content}</a>` : content;
		}
	} satisfies Record<string, import('svedit').MarkHtmlExporter>,

	// HTML exporters for different node types
	html_exporters: {
		hero: (node, doc) => {
			let html = '';
			if (node.title.content.trim()) {
				html += `<h1>${export_text_html(node.title, doc)}</h1>\n`;
			}
			if (node.description.content.trim()) {
				html += `<p>${export_text_html(node.description, doc)}</p>\n`;
			}
			return html;
		},

		list: (node, doc, html_exporters) => {
			const { list_item } = html_exporters;
			let html = '<ul>\n';
			for (const list_item_id of node.list_items.nodes) {
				html += list_item(doc.get(list_item_id), doc, html_exporters);
			}
			return html + '</ul>';
		},
		story: (node, doc, html_exporters) => {
			const { button } = html_exporters;
			let html = '';
			if (node.image) {
				html += `<img src="${escape_html(node.image)}" alt="${escape_html(node.title.content)}" style="max-width: 200px; height: auto;" />\n`;
			}
			html += `<h2>${export_text_html(node.title, doc)}</h2>\n`;
			if (node.description) {
				html += `<p>${export_text_html(node.description, doc)}</p>\n`;
			}
			for (const button_id of node.buttons.nodes) {
				html += button(doc.get(button_id), doc, html_exporters);
			}
			return html;
		},
		paragraph: (node, doc) => {
			return `<p>${export_text_html(node.content, doc)}</p>\n`;
		},
		heading_1: (node, doc) => {
			return `<h1>${export_text_html(node.content, doc)}</h1>\n`;
		},
		heading_2: (node, doc) => {
			return `<h2>${export_text_html(node.content, doc)}</h2>\n`;
		},
		heading_3: (node, doc) => {
			return `<h3>${export_text_html(node.content, doc)}</h3>\n`;
		},
		button: (node, doc) => {
			const content = export_text_html(node.content, doc);
			const href = safe_html_href(node.href || '');
			return href ? `<a href="${escape_html(href)}">${content}</a>\n` : content;
		},
		image_grid_item: (node, doc) => {
			let html = '<div class="image-grid-item">\n';
			if (node.image) {
				html += `<img src="${escape_html(node.image)}" alt="${escape_html(node.title.content)}" style="max-width: 200px; height: auto;" />\n`;
			}
			if (node.title.content.trim()) {
				html += `<h3>${export_text_html(node.title, doc)}</h3>\n`;
			}
			if (node.description.content.trim()) {
				html += `<p>${export_text_html(node.description, doc)}</p>\n`;
			}
			return html + '</div>';
		},
		list_item: (node, doc) => {
			const content =
				typeof node.content === 'object' && node.content
					? export_text_html(node.content, doc)
					: escape_html(String(node.content || ''));
			return `<li>${content}</li>\n`;
		}
	},
	// Custom functions to insert new "blank" nodes and set the selection for
	// the intended behavior. Inserters are optional: a type without one is
	// built from its schema defaults (see insert_node_of_type). These are kept
	// as examples of the API. Each returns false without any change when the
	// node selection has no room (max_items), so the selection stays put.
	inserters: {
		paragraph: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_paragraph: DocumentNode = {
				id: tr.generate_id(),
				type: 'paragraph'
			};
			if (content !== undefined) new_paragraph.content = content;
			tr.create(new_paragraph);
			if (tr.insert_nodes([new_paragraph.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		heading_1: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_heading_1: DocumentNode = {
				id: tr.generate_id(),
				type: 'heading_1'
			};
			if (content !== undefined) new_heading_1.content = content;
			tr.create(new_heading_1);
			if (tr.insert_nodes([new_heading_1.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		heading_2: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_heading_2: DocumentNode = {
				id: tr.generate_id(),
				type: 'heading_2'
			};
			if (content !== undefined) new_heading_2.content = content;
			tr.create(new_heading_2);
			if (tr.insert_nodes([new_heading_2.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		heading_3: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_heading_3: DocumentNode = {
				id: tr.generate_id(),
				type: 'heading_3'
			};
			if (content !== undefined) new_heading_3.content = content;
			tr.create(new_heading_3);
			if (tr.insert_nodes([new_heading_3.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		story: function (tr) {
			// Checked before the button is created, so a refusal leaves no orphan
			if (!can_insert_nodes(tr)) return false;
			const new_button: DocumentNode = {
				id: tr.generate_id(),
				type: 'button'
			};
			tr.create(new_button);
			const new_story: DocumentNode = {
				id: tr.generate_id(),
				type: 'story',
				buttons: { nodes: [new_button.id], marks: [], annotations: [] }
			};
			tr.create(new_story);
			if (tr.insert_nodes([new_story.id]) === false) return false;
		},
		list: function (tr) {
			if (!can_insert_nodes(tr)) return false;
			const new_list_item: DocumentNode = {
				id: tr.generate_id(),
				type: 'list_item'
			};
			tr.create(new_list_item);
			const new_list: DocumentNode = {
				id: tr.generate_id(),
				type: 'list',
				list_items: { nodes: [new_list_item.id], marks: [], annotations: [] },
				layout: 'decimal-leading-zero'
			};
			tr.create(new_list);
			if (tr.insert_nodes([new_list.id]) === false) return false;
		},
		list_item: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_list_item: DocumentNode = {
				id: tr.generate_id(),
				type: 'list_item'
			};
			if (content !== undefined) new_list_item.content = content;
			tr.create(new_list_item);
			if (tr.insert_nodes([new_list_item.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},

		image_grid: function (tr) {
			if (!can_insert_nodes(tr)) return false;
			const new_image_grid_items = [];
			for (let i = 0; i < 6; i++) {
				const image_grid_item: DocumentNode = {
					id: tr.generate_id(),
					type: 'image_grid_item'
				};
				tr.create(image_grid_item);
				new_image_grid_items.push(image_grid_item.id);
			}
			const new_image_grid: DocumentNode = {
				id: tr.generate_id(),
				type: 'image_grid',
				image_grid_items: { nodes: new_image_grid_items, marks: [], annotations: [] }
			};
			tr.create(new_image_grid);
			if (tr.insert_nodes([new_image_grid.id]) === false) return false;
		},
		image_grid_item: function (tr) {
			if (!can_insert_nodes(tr)) return false;
			const new_image_grid_item: DocumentNode = {
				id: tr.generate_id(),
				type: 'image_grid_item'
			};
			tr.create(new_image_grid_item);
			if (tr.insert_nodes([new_image_grid_item.id]) === false) return false;
			tr.set_selection({
				type: 'node',
				path: [...tr.selection.path],
				anchor_offset: tr.selection.focus_offset,
				focus_offset: tr.selection.focus_offset
			});
		},
		button: function (tr, content) {
			if (!can_insert_nodes(tr)) return false;
			const new_button: DocumentNode = {
				id: tr.generate_id(),
				type: 'button'
			};
			if (content !== undefined) new_button.content = content;
			tr.create(new_button);
			if (tr.insert_nodes([new_button.id]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		hero: function (tr) {
			if (!can_insert_nodes(tr)) return false;
			const new_hero: DocumentNode = {
				id: tr.generate_id(),
				type: 'hero'
			};
			tr.create(new_hero);
			if (tr.insert_nodes([new_hero.id]) === false) return false;
		}
	},

	/**
	 * Factory function to create Svedit commands and keymap.
	 * Called by Svedit component with the svedit context.
	 */
	create_commands_and_keymap: (context: import('./commands.svelte.js').AppCommandContext) => {
		// Create command instances with the provided context
		const commands = {
			select_all: new SelectAllCommand(context),
			insert_default_node: new InsertDefaultNodeCommand(context),
			insert_default_node_before: new InsertDefaultNodeBeforeCommand(context),
			exit_break: new ExitBreakCommand(context),
			add_new_line: new AddNewLineCommand(context),
			break_text_node: new BreakTextNodeCommand(context),
			toggle_strong: new ToggleMarkCommand('strong', context),
			toggle_emphasis: new ToggleMarkCommand('emphasis', context),
			toggle_code: new ToggleMarkCommand('code', context),
			toggle_highlight: new ToggleMarkCommand('highlight', context),
			toggle_link: new ToggleLinkCommand(context),
			toggle_section: new ToggleMarkCommand('section', context),
			// Annotations only compete with same-type annotations, so the
			// marker toggle never conflicts with sections or other marks.
			toggle_marker: new ToggleAnnotationCommand('marker', context),
			undo: new UndoCommand(context),
			redo: new RedoCommand(context),
			select_parent: new SelectParentCommand(context),
			select_next_field: new SelectAdjacentFieldCommand('next', context),
			select_previous_field: new SelectAdjacentFieldCommand('previous', context),
			step_after: new LevelStepCommand('after', context),
			step_before: new LevelStepCommand('before', context),
			next_layout: new CycleLayoutCommand('next', context),
			previous_layout: new CycleLayoutCommand('previous', context),
			next_type: new CycleNodeTypeCommand('next', context),
			previous_type: new CycleNodeTypeCommand('previous', context)
		};

		// Define keymap binding keys to commands
		const keymap = define_keymap({
			'meta+a,ctrl+a': [commands.select_all],
			enter: [commands.break_text_node, commands.add_new_line, commands.insert_default_node],
			'shift+enter': [commands.add_new_line],
			'meta+enter,ctrl+enter': [commands.exit_break],
			'meta+shift+enter,ctrl+shift+enter': [commands.insert_default_node_before],
			'meta+b,ctrl+b': [commands.toggle_strong],
			'meta+i,ctrl+i': [commands.toggle_emphasis],
			'meta+shift+c,ctrl+shift+c': [commands.toggle_code],
			'meta+u,ctrl+u': [commands.toggle_highlight],
			'meta+k,ctrl+k': [commands.toggle_link],
			'meta+shift+s,ctrl+shift+s': [commands.toggle_section],
			'meta+shift+m,ctrl+shift+m': [commands.toggle_marker],
			'meta+z,ctrl+z': [commands.undo],
			'meta+shift+z,ctrl+shift+z': [commands.redo],
			escape: [commands.select_parent],
			tab: [commands.select_next_field],
			'shift+tab': [commands.select_previous_field],
			'arrowdown,arrowright': [commands.step_after],
			'arrowup,arrowleft': [commands.step_before],
			'ctrl+shift+arrowright': [commands.next_layout],
			'ctrl+shift+arrowleft': [commands.previous_layout],
			'ctrl+shift+arrowdown': [commands.next_type],
			'ctrl+shift+arrowup': [commands.previous_type]
		});

		return { commands, keymap };
	}
};
