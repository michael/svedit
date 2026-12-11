import { useEffect, useRef, useState } from 'react';
import Svedit from '../../lib/Svedit.js';
import { KeyMapper } from '../../lib/index.js';
import { KeyMapperContext } from '../../lib/context.js';
import Layout from '../../routes/components/Layout.js';
import type { Session } from '@svedit/core';

export default function SveditTestWithInnerInput({
	session,
	editable: initial_editable = true,
	key_mapper: provided_key_mapper
}: {
	session: Session<any>;
	editable?: boolean;
	key_mapper?: KeyMapper;
}) {
	const [key_mapper] = useState(() => provided_key_mapper ?? new KeyMapper());
	// Commands and tests switch modes through the context, like bind:editable
	const [editable, set_editable] = useState(initial_editable);
	const wrapper_ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handle_keydown = (event: KeyboardEvent) => key_mapper.handle_keydown(event);
		window.addEventListener('keydown', handle_keydown);
		return () => window.removeEventListener('keydown', handle_keydown);
	}, [key_mapper]);

	// A form an app renders inside the canvas: an input in a non-editable island
	useEffect(() => {
		const island = document.createElement('div');
		island.contentEditable = 'false';
		const input = document.createElement('input');
		input.dataset.testid = 'inner-input';
		input.setAttribute('aria-label', 'Inner input');
		island.appendChild(input);
		wrapper_ref.current!.querySelector('.svedit-canvas')!.appendChild(island);
		return () => island.remove();
	}, []);

	return (
		<div ref={wrapper_ref}>
			<KeyMapperContext.Provider value={key_mapper}>
				<Layout>
					<Svedit
						session={session}
						editable={editable}
						on_editable_change={set_editable}
						path={[session.doc.document_id]}
					/>
				</Layout>
			</KeyMapperContext.Provider>
		</div>
	);
}
