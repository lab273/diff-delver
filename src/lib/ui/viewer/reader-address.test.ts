/**
 * Opening the file reader, or closing it, keeps what else the Delve's address
 * says, such as the view and the filter, and forgets the line and the words a
 * search of the repository chose for the file it was open on.
 */
import { describe, expect, it } from 'vitest';
import { parseEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { readerQuery, withoutReader } from './reader-address.ts';

function path(text: string): EscapedPath {
	const parsed = parseEscapedPath(text);
	if (!parsed.ok) throw new Error(`not a path: ${text}`);
	return parsed.value;
}

function version(value: number): RevisionNumber {
	const parsed = parseRevisionNumber(value);
	if (!parsed.ok) throw new Error(`not a version: ${String(value)}`);
	return parsed.value;
}

const DELVE = 'http://127.0.0.1:12321/diffs/r1';

describe('the reader’s address', () => {
	it('opens a file with the view and filter kept', () => {
		const query = readerQuery(
			new URL(`${DELVE}?view=files&only=unreviewed`),
			path('src/a b.ts'),
			'old',
			version(2)
		);
		expect(Object.fromEntries(query)).toEqual({
			view: 'files',
			only: 'unreviewed',
			file: 'src/a b.ts',
			side: 'old',
			version: '2'
		});
	});

	it('opens another file without the line and words a search chose for the last', () => {
		const query = readerQuery(
			new URL(`${DELVE}?file=a.ts&side=new&version=1&line=12&search=total&matchCase=true`),
			path('b.ts'),
			'new',
			version(3)
		);
		expect(Object.fromEntries(query)).toEqual({ file: 'b.ts', side: 'new', version: '3' });
	});

	it('closes the reader keeping the version and the view', () => {
		const query = withoutReader(
			new URL(`${DELVE}?view=files&file=a.ts&side=old&version=2&line=4&search=x&matchCase=false`)
		);
		expect(Object.fromEntries(query)).toEqual({ view: 'files', version: '2' });
		expect(withoutReader(new URL(`${DELVE}?file=a.ts&side=new`)).size).toBe(0);
	});
});
