/** Codebase exploration's names and definitions (DESIGN 8.7) as the API sends them. */
import type { DefinitionView, NamesView } from '#lib/api/schemas.ts';
import { fileCountOf } from '#lib/core/file-count.tiny.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { DefinitionAnswer, NamesOnLines } from '../../reports/definitions.ts';

export function namesView(names: NamesOnLines): NamesView {
	switch (names.kind) {
		case 'names':
			return {
				kind: 'names',
				lines: names.lines.map(({ line, names: on }) => ({
					line,
					names: on.map(({ name, column }) => ({ name, column }))
				}))
			};
		case 'no pack':
			return { kind: 'no pack' };
		case 'not read':
			return { kind: 'not read', later: names.later };
	}
}

export function definitionView(answer: DefinitionAnswer): DefinitionView {
	const { found } = answer;
	return {
		name: answer.name,
		side: answer.side,
		index: answer.index,
		found:
			found.kind === 'found'
				? {
						kind: 'found',
						more: found.more,
						showFirst: found.showFirst,
						byName: found.byName,
						candidates: found.candidates.map((c) => ({
							kind: c.kind,
							name: c.name,
							header: c.header,
							containers: [...c.containers],
							side: c.side,
							path: escapedRepoPath(c.path),
							first: c.first,
							last: c.last,
							nearness: c.nearness,
							changedAt: c.changedAt ?? null,
							other:
								c.other === undefined
									? null
									: {
											path: escapedRepoPath(c.other.path),
											first: c.other.first,
											last: c.other.last
										}
						}))
					}
				: found.kind === 'none'
					? {
							kind: 'none',
							library: found.library ?? null,
							notRead: fileCountOf(found.notRead),
							otherLanguages: [...found.otherLanguages]
						}
					: { kind: 'not read', later: found.later }
	};
}
