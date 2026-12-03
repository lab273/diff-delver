import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';

/** The reader fetches and draws one page at a time. */
export const FILE_PAGE_LINES = 200;
/**
 * The largest file whose lines the page reads, in the file reader and in the
 * unchanged lines a part opens: a larger one is refused from the size git
 * knows, before any of it is read.
 */
export const MOST_FILE_BYTES: ByteSize = (() => {
	const size = parseByteSize(4_000_000);
	if (!size.ok) throw new RangeError('4,000,000 is a byte size');
	return size.value;
})();
export const FILE_MATCHES = 30;
export const FILE_QUERY_LENGTH = 200;

/** Lower scores are better. Prefer the filename, then compact matches in the path. */
export function fileMatchScore(path: string, query: string): number {
	if (query === '') return 0;
	const name = path.slice(path.lastIndexOf('/') + 1);
	if (name === query) return 0;
	if (name.startsWith(query)) return 1;
	if (name.includes(query)) return 2;
	if (path.includes(query)) return 3;
	let at = 0;
	let first = -1;
	for (const character of query) {
		const found = path.indexOf(character, at);
		if (found === -1) return Infinity;
		if (first === -1) first = found;
		at = found + character.length;
	}
	return 4 + at - first;
}
