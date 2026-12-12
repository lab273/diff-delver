/** Declarations changed (DESIGN 8.7) as the API sends them. */
import type { DeclarationsView, DeclarationStateView } from '#lib/api/schemas.ts';
import type { DeclarationState } from '#lib/core/code/declarations.ts';
import type { PartDeclarations } from '#lib/core/code/declaration-places.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';

function stateView(state: DeclarationState): DeclarationStateView {
	switch (state.kind) {
		case 'moved': {
			const { from } = state;
			switch (from.kind) {
				case 'file':
					return { kind: 'moved', from: { kind: 'file', path: escapedRepoPath(from.path) } };
				case 'container':
				case 'top':
					return { kind: 'moved', from };
			}
			break;
		}
		case 'added':
		case 'removed':
		case 'changed':
		case 'signature changed':
		case 'renamed':
			return state;
	}
}

export function declarationsView(
	parts: readonly PartDeclarations[],
	unread: readonly RepoPath[],
	pending: readonly RepoPath[]
): DeclarationsView {
	return {
		unread: unread.map((path) => escapedRepoPath(path)),
		pending: pending.map((path) => escapedRepoPath(path)),
		parts: parts.map((part) => ({
			group: part.group,
			path: escapedRepoPath(part.path),
			rows: part.rows.map(({ number, row, at, others }) => ({
				number,
				kind: row.kind,
				name: row.name,
				header: row.header,
				state: stateView(row.state),
				containers: row.containers.map((c) => ({ kind: c.kind, name: c.name, header: c.header })),
				side: row.side,
				first: row.first,
				last: row.last,
				at: { side: at.side, line: at.line },
				others: [...others]
			}))
		}))
	};
}
