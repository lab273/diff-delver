/**
 * What makes a row of Declarations changed the same row to read (DESIGN 8.7):
 * where it is listed, its file, and what it says, its state and headers and
 * what holds it, but never its lines, which move as the code around it
 * changes. A panel whose rows all say what they said when the reviewer was
 * last at it is read; a row that now says something else, or is new to it,
 * makes it unread again. A row is listed by section, not by the view's
 * group, so a section's tests shown apart or with it are the same list.
 */
import type { GroupKey } from '../diff/slices.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { DeclarationRow } from './declarations.ts';

/** The rows of a section, by its id; those not sorted yet, and ignored, by their own words. */
function listedIn(group: GroupKey): string {
	switch (group.kind) {
		case 'section':
		case 'tests':
			return `section:${group.section}`;
		case 'uncategorised':
		case 'ignored':
			return group.kind;
	}
}

/** The text a row's token is made from: the same for the same row where it is listed, in any version. */
export function declarationReadText(
	group: GroupKey,
	path: RepoPath,
	row: Pick<DeclarationRow, 'kind' | 'name' | 'header' | 'state' | 'before' | 'containers'>
): string {
	return JSON.stringify([
		listedIn(group),
		path,
		row.kind,
		row.name,
		row.state,
		row.header,
		row.before?.path ?? null,
		row.before?.header ?? null,
		row.containers.map((c) => [c.kind, c.name])
	]);
}
