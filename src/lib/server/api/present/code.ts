/** Codebase exploration's names, definitions and references (DESIGN 8.7) as the API sends them. */
import type { DefinitionView, NamesView, ReferencesView } from '#lib/api/schemas.ts';
import { fileCountOf } from '#lib/core/file-count.tiny.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { DefinitionAnswer, NamesOnLines } from '../../reports/definitions.ts';
import type { ReferencesAnswer } from '../../reports/references.ts';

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
										},
							colours: [...(c.colours ?? [])]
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

export function referencesView(answer: ReferencesAnswer): ReferencesView {
	const { found } = answer;
	switch (found.kind) {
		case 'found':
			return {
				name: answer.name,
				side: answer.side,
				index: answer.index ?? null,
				found: {
					kind: 'found',
					local: found.local,
					lines: found.lines,
					files: found.files,
					stopped: found.stopped ?? null,
					notReadYet: found.notReadYet,
					groups: found.groups.map(({ group, files }) => ({
						group,
						files: files.map((file) => ({
							path: escapedRepoPath(file.path),
							diffPath: file.diffPath === undefined ? null : escapedRepoPath(file.diffPath),
							lines: file.lines.map((line) => ({
								number: line.number,
								text: line.text,
								cutBefore: line.cutBefore,
								cutAfter: line.cutAfter,
								marks: line.marks.map(({ start, length }) => ({ start, length }))
							}))
						}))
					}))
				}
			};
		case 'not read':
			return {
				name: answer.name,
				side: answer.side,
				index: answer.index ?? null,
				found: { kind: 'not read', later: found.later }
			};
		case 'gone':
			return {
				name: answer.name,
				side: answer.side,
				index: answer.index ?? null,
				found: { kind: 'gone' }
			};
	}
}
