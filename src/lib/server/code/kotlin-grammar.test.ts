/**
 * Kotlin's grammar, which diff delver builds itself (`pnpm grammars:build`):
 * the committed file is the one its record describes, with the grammar's
 * LICENSE beside it, and the record names the file the grammars list gives.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGrammarRecord } from '#lib/core/code/grammar-record.ts';
import { GRAMMARS } from '#lib/core/code/grammars.ts';

describe("Kotlin's grammar, built by diff delver", () => {
	it('is committed as the file its record describes, with its LICENSE', async () => {
		const folder = join(import.meta.dirname, 'grammars', 'kotlin');
		const record = parseGrammarRecord(await readFile(join(folder, 'grammar.json'), 'utf8'));
		if (!record.ok) throw new Error(record.error);
		const kotlin = GRAMMARS.find((grammar) => grammar.name === 'kotlin');
		expect(record.value.file).toBe(kotlin?.file);
		const built = await readFile(join(folder, record.value.file));
		expect(createHash('sha256').update(built).digest('hex')).toBe(record.value.sha256);
		expect(await readFile(join(folder, 'LICENSE'), 'utf8')).toMatch(/^The MIT License/);
		expect(record.value.licence).toBe('MIT');
	});
});
