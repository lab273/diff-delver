import { describe, expect, it } from 'vitest';
import { baseRefRevision, parseBaseRef } from './base-ref.tiny.ts';

describe('parseBaseRef', () => {
	it('accepts a full branch, remote branch or tag name', () => {
		for (const text of [
			'refs/heads/main',
			'refs/heads/cafe123',
			'refs/heads/release/2.0',
			'refs/remotes/origin/main',
			'refs/tags/v1',
			'refs/tags/v1.2.3'
		]) {
			const parsed = parseBaseRef(text);
			expect(parsed.ok, text).toBe(true);
			if (parsed.ok) expect(baseRefRevision(parsed.value)).toBe(text);
		}
	});

	it('refuses anything else, with the text it was given', () => {
		for (const text of [
			'',
			'main',
			'origin/main',
			'HEAD',
			'refs/heads/',
			'refs/tags/',
			'refs/notes/commits',
			'refs/pull/12/head',
			'REFS/heads/main',
			'Refs/heads/main',
			'refs/heads/a..b',
			'refs/heads/a b',
			'refs/heads/a~1',
			'refs/heads/a^',
			'refs/heads/a@{1}',
			'refs/heads/a/',
			'refs/heads/a.lock',
			'refs/heads/a//b',
			'refs/heads/a\nb',
			'refs/heads/\uD800'
		]) {
			expect(parseBaseRef(text), JSON.stringify(text)).toEqual({
				ok: false,
				error: { kind: 'InvalidBaseRef', value: text }
			});
		}
	});
});
