/**
 * How the notices read Shiki's grammar files and tm-grammars' NOTICE
 * (`third-party-notices.ts`), on small samples, so a change in either's form
 * is seen to stop the packing rather than leave grammars or licences out.
 */
import { describe, expect, it } from 'vitest';
import { grammarDefinedIn, noticeSections, sameGrammar } from './third-party-notices.ts';

const RULE = '='.repeat(20);
const DASHES = '-'.repeat(20);

describe('noticeSections', () => {
	it('reads each section, the last to the end, whatever the line endings', () => {
		const notice = [
			'Preamble',
			RULE,
			'Files:   a.json, b.json',
			'License: https://example.com/a/LICENSE',
			'SPDX:    MIT',
			DASHES,
			'',
			'MIT text',
			'',
			RULE,
			'Files:   c.json',
			'License: https://example.com/c/LICENSE',
			DASHES,
			'Apache text',
			'more',
			''
		].join('\r\n');
		expect(noticeSections(notice)).toEqual({
			ok: true,
			value: [
				{ files: ['a.json', 'b.json'], from: 'https://example.com/a/LICENSE', text: 'MIT text' },
				{ files: ['c.json'], from: 'https://example.com/c/LICENSE', text: 'Apache text\nmore' }
			]
		});
	});

	it('refuses a NOTICE with no sections, or a section it cannot read', () => {
		expect(noticeSections('nothing here').ok).toBe(false);
		const noRule = [RULE, 'Files: a.json', 'License: https://example.com', 'text'].join('\n');
		expect(noticeSections(noRule)).toEqual({
			ok: false,
			error: 'its section at line 1 could not be read'
		});
		const noLicence = [RULE, 'Files: a.json', 'Licence: https://example.com', DASHES, 'text'];
		expect(noticeSections(noLicence.join('\n')).ok).toBe(false);
	});
});

describe('grammarDefinedIn', () => {
	const grammar = { name: 'demo', scopeName: 'source.demo', patterns: [] };
	const file = `const lang = Object.freeze(JSON.parse(${JSON.stringify(JSON.stringify(grammar))}))\n\nexport default [\nlang\n]\n`;

	it('reads the grammar a file defines', () => {
		expect(grammarDefinedIn(file)).toEqual({ ok: true, value: { name: 'demo', grammar } });
	});

	it('takes an alias to define none', () => {
		const alias = "/* Alias yml for yaml */\nexport { default } from './yaml.mjs'\n";
		expect(grammarDefinedIn(alias)).toEqual({ ok: true, value: undefined });
	});

	it('refuses a file of any other form', () => {
		expect(grammarDefinedIn(`const lang = ${JSON.stringify(grammar)}`).ok).toBe(false);
		expect(grammarDefinedIn("export { default } from './yaml.mjs'").ok).toBe(false);
		expect(grammarDefinedIn('JSON.parse("{\\"scopeName\\":\\"x\\"}")').ok).toBe(false);
	});
});

describe('sameGrammar', () => {
	const listed = { name: 'cpp', patterns: [{ include: '#a' }] };

	it("takes Shiki's copy with fields of its own added", () => {
		expect(sameGrammar({ ...listed, embeddedLangs: ['regexp'] }, listed)).toBe(true);
	});

	it('refuses a copy that differs, lacks a field or is not there', () => {
		expect(sameGrammar({ name: 'cpp', patterns: [{ include: '#b' }] }, listed)).toBe(false);
		expect(sameGrammar({ name: 'cpp' }, listed)).toBe(false);
		expect(sameGrammar(listed, undefined)).toBe(false);
	});
});
