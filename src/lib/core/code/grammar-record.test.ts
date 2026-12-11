/** Kotlin's grammar's record: read with every field checked, and written back in one form. */
import { describe, expect, it } from 'vitest';
import { grammarRecordText, parseGrammarRecord } from './grammar-record.ts';

const RECORD = {
	grammar: 'kotlin',
	repository: 'https://github.com/fwcd/tree-sitter-kotlin',
	branch: 'main',
	commit: 'd6af96d2e23ef0a8ff5ab512864378cf08fba311',
	licence: 'MIT',
	cli: {
		version: '0.27.2',
		asset: 'tree-sitter-linux-x64.gz',
		sha256: '7ed56d152c52437397b9fcaa43cf341f49933cecc1ca291843f0d347c6e2cb3a'
	},
	file: 'tree-sitter-kotlin.wasm',
	sha256: '6228e2730d03587f6601d7bafb9af147b269b040cd934273eee7753c22b4656c'
};

function refusal(value: unknown): string {
	const read = parseGrammarRecord(JSON.stringify(value));
	return read.ok ? 'read' : read.error;
}

describe("Kotlin's grammar's record", () => {
	it('is read, and written back as it was, in any order of its fields', () => {
		const text = `${JSON.stringify(RECORD, null, '\t')}\n`;
		const read = parseGrammarRecord(text);
		if (!read.ok) throw new Error(read.error);
		expect(read.value).toEqual(RECORD);
		expect(grammarRecordText(read.value)).toBe(text);
		const { sha256, ...rest } = RECORD;
		const shuffled = parseGrammarRecord(JSON.stringify({ sha256, ...rest }));
		if (!shuffled.ok) throw new Error(shuffled.error);
		expect(grammarRecordText(shuffled.value)).toBe(text);
	});

	it('is refused, saying which field is wrong, when a field is missing or malformed', () => {
		expect(parseGrammarRecord('{').ok).toBe(false);
		expect(refusal({ ...RECORD, grammar: 'java' })).toBe('its grammar, "java", is not built');
		expect(refusal({ ...RECORD, commit: 'd6af96d' })).toBe('its commit, "d6af96d", is not one');
		expect(refusal({ ...RECORD, sha256: undefined })).toBe('it has no sha256');
		expect(refusal({ ...RECORD, repository: 'git@github.com:fwcd/x' })).toMatch(/^its repository/);
		expect(refusal({ ...RECORD, file: '../x.wasm' })).toMatch(/^its file/);
		expect(refusal({ ...RECORD, cli: { ...RECORD.cli, version: 'latest' } })).toBe(
			'its cli: its version, "latest", is not one'
		);
		expect(refusal({ ...RECORD, cli: undefined })).toBe('its cli: it has no version');
	});
});
