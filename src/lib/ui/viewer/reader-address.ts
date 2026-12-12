/**
 * The address of a Delve's page with the file reader open on it, or closed:
 * `file`, `side` and `version` say what the reader shows, and `line`,
 * `search` and `matchCase` what a search of the repository chose there.
 */

import type { EscapedPath } from '#lib/core/path-bytes.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';

/** An address as the page reads it, which it never changes. */
export interface Address {
	readonly href: string;
	readonly searchParams: Pick<URLSearchParams, 'get' | 'has'>;
}

/** Takes out of a reader's address the line a search of the repository chose, and what it looked for. */
export function forgetSearchResult(query: URLSearchParams): void {
	query.delete('line');
	query.delete('search');
	query.delete('matchCase');
}

/** The query of `address` with the reader open on a file, at no line a search chose. */
export function readerQuery(
	address: Address,
	path: EscapedPath,
	side: Side,
	version: RevisionNumber
): URLSearchParams {
	const query = new URL(address.href).searchParams;
	query.set('file', path);
	query.set('side', side);
	query.set('version', String(version));
	forgetSearchResult(query);
	return query;
}

/** The query of `address` with the reader closed: everything else it says is kept. */
export function withoutReader(address: Address): URLSearchParams {
	const query = new URL(address.href).searchParams;
	query.delete('file');
	query.delete('side');
	forgetSearchResult(query);
	return query;
}

/** The query of `address`, everything it says kept. */
export function queryOf(address: Address): URLSearchParams {
	return new URL(address.href).searchParams;
}

/** The address the window shows now. */
export function shownAddress(): Address {
	return new URL(window.location.href);
}
