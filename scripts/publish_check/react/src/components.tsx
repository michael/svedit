import type { ReactNode } from 'react';
import { Node, NodeArrayProperty, TextProperty } from '@svedit/react';
import type { DocumentPath } from '@svedit/react';

export function Page({ path }: { path: DocumentPath }) {
	return (
		<Node path={path}>
			<NodeArrayProperty path={[...path, 'body']} />
		</Node>
	);
}

export function Paragraph({ path }: { path: DocumentPath }) {
	return (
		<Node path={path}>
			<TextProperty tag="p" path={[...path, 'content']} placeholder="Paragraph" />
		</Node>
	);
}

export function Strong({ children }: { children?: ReactNode }) {
	return <strong>{children}</strong>;
}
