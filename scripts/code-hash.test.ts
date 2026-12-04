import { describe, expect, it } from 'vitest';
import { pathsInStatus } from './code-hash.ts';

describe('pathsInStatus', () => {
	it('reads each path as it is, with spaces and characters git would quote', () => {
		expect(pathsInStatus(' M src/a b.ts\0?? src/ünïcode.ts\0')).toEqual([
			'src/a b.ts',
			'src/ünïcode.ts'
		]);
	});

	it('reads both paths of a rename or a copy', () => {
		expect(pathsInStatus('R  src/new.ts\0src/old.ts\0C  src/copy.ts\0src/kept.ts\0 M x\0')).toEqual(
			['src/new.ts', 'src/old.ts', 'src/copy.ts', 'src/kept.ts', 'x']
		);
	});

	it('reads a rename in the working tree as a rename', () => {
		expect(pathsInStatus(' R src/new.ts\0src/old.test.ts\0')).toEqual([
			'src/new.ts',
			'src/old.test.ts'
		]);
	});

	it('reads an unmerged path as one path', () => {
		expect(pathsInStatus('UU src/a.ts\0AA b\0DD c\0')).toEqual(['src/a.ts', 'b', 'c']);
	});

	it('reads a path with a line break in it', () => {
		expect(pathsInStatus('?? src/n\nl.test.ts\0 M src/x.ts\0')).toEqual([
			'src/n\nl.test.ts',
			'src/x.ts'
		]);
	});

	it('reads an ignored path', () => {
		expect(pathsInStatus('!! src/.env\0')).toEqual(['src/.env']);
	});

	it('finds nothing in no output', () => {
		expect(pathsInStatus('')).toEqual([]);
	});
});
