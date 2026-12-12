/**
 * The words of going to a definition (`definition-words.ts`): how far the
 * index has got, and what can be told of a name with no definition.
 */
import { describe, expect, it } from 'vitest';
import { indexWords, kindWords, noDefinitionWords } from './definition-words.ts';

describe('the words of going to a definition', () => {
	it('say how far the index has got, and nothing once it is ready', () => {
		expect(indexWords({ kind: 'ready' })).toBeUndefined();
		expect(indexWords({ kind: 'building', read: 2, files: 5 })).toBe(
			'Reading the repository’s code: 2 of 5 files so far. Until it is done, only the files this Delve changes are looked in.'
		);
		expect(indexWords({ kind: 'too large', files: 12 })).toContain(
			'This repository has more files than diff delver indexes'
		);
		expect(indexWords({ kind: 'too large', files: 12 })).toContain(
			'Declarations changed, going to definitions within those files, and Search still work.'
		);
	});

	it('call a local value so, and other kinds by their names', () => {
		expect(kindWords('property', 'local')).toBe('local value');
		expect(kindWords('property', 'file')).toBe('property');
		expect(kindWords('parameter', 'local')).toBe('parameter');
	});

	it('tell what they can of a name with no definition', () => {
		expect(noDefinitionWords({ library: null, notRead: 0, otherLanguages: [] })).toEqual([]);
		expect(
			noDefinitionWords({
				library: 'kotlin.math.max',
				notRead: 1,
				otherLanguages: ['Java', 'Python', 'TypeScript']
			})
		).toEqual([
			'It is imported from a library: kotlin.math.max.',
			'One file was not read, as generated or too large: it may be there.',
			'diff delver does not read Java, Python and TypeScript yet: it may be defined there.'
		]);
		expect(noDefinitionWords({ library: null, notRead: 3, otherLanguages: ['Java'] })).toEqual([
			'3 files were not read, as generated or too large: it may be in one of them.',
			'diff delver does not read Java yet: it may be defined there.'
		]);
	});
});
