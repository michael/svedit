import {
	define_keymap,
	UndoCommand,
	RedoCommand,
	ToggleMarkCommand,
	BreakTextNodeCommand,
	InsertDefaultNodeCommand
} from 'svedit';
import type { CommandContext, SessionConfig, Text, Transaction } from 'svedit';
import { Page, Paragraph, Strong } from './components.js';

export const config: SessionConfig = {
	node_components: { page: Page, paragraph: Paragraph, strong: Strong },
	inserters: {
		paragraph: (tr: Transaction, content: Text = { content: '', marks: [], annotations: [] }) => {
			const id = tr.generate_id();
			tr.create({ id, type: 'paragraph', content });
			tr.insert_nodes([id]);
		}
	},
	create_commands_and_keymap: (context: CommandContext) => {
		const commands = {
			undo: new UndoCommand(context),
			redo: new RedoCommand(context),
			toggle_strong: new ToggleMarkCommand('strong', context),
			break_text_node: new BreakTextNodeCommand(context),
			insert_default_node: new InsertDefaultNodeCommand(context)
		};
		const keymap = define_keymap({
			'meta+z,ctrl+z': [commands.undo],
			'meta+shift+z,ctrl+shift+z': [commands.redo],
			'meta+b,ctrl+b': [commands.toggle_strong],
			enter: [commands.break_text_node, commands.insert_default_node]
		});
		return { commands, keymap };
	}
};
