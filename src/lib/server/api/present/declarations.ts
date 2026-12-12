/** Declarations changed (DESIGN 8.7) as the API sends them. */
import type {
	DeclarationColoursView,
	DeclarationsView,
	DeclarationStateView
} from '#lib/api/schemas.ts';
import type { FileHeaderColours } from '#lib/core/code/header-colours.ts';
import type { DeclarationState } from '#lib/core/code/declarations.ts';
import type { PartDeclarations } from '#lib/core/code/declaration-places.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { TextColumn } from '#lib/core/code/text-column.tiny.ts';
import type { TextPlace } from '#lib/core/code/tags.ts';
import type { DeclarationReadOf } from '#lib/server/reports/index.ts';

function placeView(at: TextPlace): { line: LineNumber; column: TextColumn } {
	return { line: at.line, column: at.column };
}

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
	pending: readonly RepoPath[],
	readOf: DeclarationReadOf
): DeclarationsView {
	return {
		unread: unread.map((path) => escapedRepoPath(path)),
		pending: pending.map((path) => escapedRepoPath(path)),
		parts: parts.map((part) => ({
			group: part.group,
			path: escapedRepoPath(part.path),
			rows: part.rows.map((placed) => {
				const { number, row, at, order, others } = placed;
				const { token, read } = readOf(part, placed);
				return {
					number,
					kind: row.kind,
					name: row.name,
					header: row.header,
					headerAt: row.headerAt.map(placeView),
					headerLead: row.headerLead,
					state: stateView(row.state),
					before:
						row.before === undefined
							? null
							: {
									path: escapedRepoPath(row.before.path),
									header: row.before.header,
									headerAt: row.before.headerAt.map(placeView),
									headerLead: row.before.headerLead
								},
					containers: row.containers.map((c) => ({
						kind: c.kind,
						name: c.name,
						header: c.header,
						old: c.lines.old ?? null,
						new: c.lines.new ?? null,
						column: c.column,
						lead: c.lead
					})),
					side: row.side,
					first: row.first,
					last: row.last,
					at: { side: at.side, line: at.line },
					order,
					others: [...others],
					token,
					read
				};
			})
		}))
	};
}

/** The colours of the headers of Declarations changed, by file and row. */
export function declarationColoursView(
	files: readonly FileHeaderColours[]
): DeclarationColoursView {
	return {
		files: files.map((file) => ({
			path: escapedRepoPath(file.path),
			rows: file.rows.map((row) => ({
				number: row.number,
				header: [...row.header],
				old: [...row.old],
				containers: row.containers.map((runs) => [...runs])
			}))
		}))
	};
}
