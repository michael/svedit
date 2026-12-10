import { useEffect, useState } from 'react';
import { Svedit, Session, KeyMapper, KeyMapperContext } from '@svedit/react';
import '@svedit/react/svedit.css';
import { document_schema, doc } from './schema.js';
import { config } from './config.js';

export default function App() {
	const [session] = useState(() => new Session(document_schema, doc, config));
	const [key_mapper] = useState(() => new KeyMapper());
	const [editable, set_editable] = useState(true);

	useEffect(() => {
		const handle_keydown = (event: KeyboardEvent) => key_mapper.handle_keydown(event);
		window.addEventListener('keydown', handle_keydown);
		return () => window.removeEventListener('keydown', handle_keydown);
	}, [key_mapper]);

	return (
		<KeyMapperContext.Provider value={key_mapper}>
			<Svedit
				session={session}
				path={[session.doc.document_id]}
				editable={editable}
				on_editable_change={set_editable}
			/>
		</KeyMapperContext.Provider>
	);
}
