/**
 * The packs other than Kotlin's (`packs/`), each over a fixture of its own
 * language (`fixtures/`), as `kotlin-tags.test.ts` holds Kotlin's: every
 * kind of definition, with its container, its lines and whether it is
 * local; each local's scope; headers up to the body, without comments; the
 * names used; and the imports and package where the language has them.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GrammarName } from '#lib/core/code/grammars.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { CodeReader } from './code-reader.ts';

const readers: CodeReader[] = [];
afterEach(async () => {
	await Promise.all(readers.splice(0).map((each) => each.close()));
});

function linesOf(text: string): readonly LineText[] {
	return text.split('\n').map((line) => {
		const parsed = parseLineText(line);
		if (!parsed.ok) throw new Error(line);
		return parsed.value;
	});
}

async function tagsOf(text: string, grammar: GrammarName): Promise<CodeTags> {
	const code = new CodeReader(() => undefined);
	readers.push(code);
	const read = value(await code.read(linesOf(text), grammar));
	if (read?.tags === undefined) throw new Error('No tags');
	expect(read.hasErrors).toBe(false);
	return read.tags;
}

async function fixture(name: string, grammar: GrammarName): Promise<CodeTags> {
	return tagsOf(await readFile(join(import.meta.dirname, 'fixtures', name), 'utf8'), grammar);
}

/**
 * Each definition as a line: its kind, its containers' names and its own,
 * its lines, whether it is local and, where it is narrower than its
 * holder's, the scope it is local to.
 */
function described(tags: CodeTags): readonly string[] {
	const { definitions } = tags;
	const span = (first: number, last: number): string =>
		first === last ? String(first) : `${String(first)}-${String(last)}`;
	return definitions.map((d) => {
		const names: string[] = [d.name];
		for (let at = d.parent; at !== undefined; at = definitions[at]?.parent) {
			names.unshift(definitions[at]?.name ?? '?');
		}
		const scope = d.scope === undefined ? '' : ` in ${span(d.scope.first, d.scope.last)}`;
		return `${d.kind} ${names.join('.')} ${span(d.first, d.last)}${d.local ? ' local' : ''}${scope}`;
	});
}

/** Each definition's header, by its containers' names and its own. */
function headers(tags: CodeTags): ReadonlyMap<string, string> {
	const { definitions } = tags;
	return new Map(
		definitions.map((d) => {
			const names: string[] = [d.name];
			for (let at = d.parent; at !== undefined; at = definitions[at]?.parent) {
				names.unshift(definitions[at]?.name ?? '?');
			}
			return [names.join('.'), d.header];
		})
	);
}

/** The names used on a line, in order. */
function namesOn(tags: CodeTags, line: number): readonly string[] {
	return tags.references.filter((r) => r.line === line).map((r) => r.name);
}

describe("Java's pack", () => {
	it('finds every definition, by kind, in its container, with its lines and its scope', async () => {
		const tags = await fixture('Checkout.java', 'java');
		expect(described(tags)).toEqual([
			'class Line 8-59',
			'field Line.MOST 10',
			'field Line.LEAST 10',
			'field Line.items 11',
			'constructor Line.constructor 13-15',
			'parameter Line.constructor.items 13 local',
			'method Line.next 18-31',
			'parameter Line.next.by 19 local',
			'variable Line.next.more 20 local in 19-31',
			'parameter Line.next.item 21 local in 21-23',
			'variable Line.next.in 24 local in 24-28',
			'parameter Line.next.e 26 local in 26-28',
			'variable Line.next.times 29 local in 19-31',
			'parameter Line.next.times.n 29 local in 29',
			'method Line.close 33',
			'interface Line.Discount 35-37',
			'method Line.Discount.apply 36',
			'parameter Line.Discount.apply.money 36 local',
			'enum Line.Tier 39-48',
			'enum entry Line.Tier.GOLD 40',
			'enum entry Line.Tier.SILVER 41-43',
			'method Line.Tier.SILVER.off 42',
			'field Line.Tier.percent 45',
			'constructor Line.Tier.constructor 47',
			'parameter Line.Tier.constructor.percent 47 local',
			'record Line.Cents 50-54',
			'field Line.Cents.value 50',
			'field Line.Cents.notes 50',
			'constructor Line.Cents.constructor 51-53',
			'annotation Line.Audited 56-58',
			'method Line.Audited.value 57'
		]);
		expect(tags.package).toBe('shop.checkout');
		expect(tags.imports).toEqual(['java.util.List', 'java.lang.Math.max', 'shop.model.*']);
	});

	it('gives each header up to its body, with its annotations and modifiers and without its comments', async () => {
		const found = headers(await fixture('Checkout.java', 'java'));
		expect(found.get('Line')).toBe(
			'@Audited\npublic final class Line<T extends Item> extends Base implements Priced'
		);
		expect(found.get('Line.MOST')).toBe('private static final int MOST');
		expect(found.get('Line.LEAST')).toBe('private static final int LEAST');
		expect(found.get('Line.next')).toBe('@Override\n    public Money next(int by ) throws Oops');
		expect(found.get('Line.close')).toBe('abstract void close()');
		expect(found.get('Line.Tier.GOLD')).toBe('GOLD');
		expect(found.get('Line.Cents')).toBe(
			'record Cents(long value, String... notes) implements Priced'
		);
		expect(found.get('Line.Audited.value')).toBe('String value()');
	});

	it('lists the names a file uses, types and calls alike, but not a definition’s own', async () => {
		const tags = await fixture('Checkout.java', 'java');
		expect(namesOn(tags, 9)).toEqual(['T', 'Item', 'Base', 'Priced']);
		expect(namesOn(tags, 30)).toEqual(['price', 'times', 'apply', 'max', 'more']);
	});

	it('keeps a class’s own text when only a member changed', async () => {
		const [before, after] = await Promise.all(
			[
				'class Cart {\n    int MOST = 1, LEAST = 0;\n    int total() { return 1; }\n}',
				'class Cart {\n    int MOST = 2, LEAST = 0;\n    int total() { return 2; }\n}'
			].map(async (source) => (await tagsOf(source, 'java')).definitions)
		);
		const text = (definitions: typeof before, name: string): string | undefined =>
			definitions?.find((d) => d.name === name)?.text;
		expect(text(before, 'Cart')).toBe(text(after, 'Cart'));
		expect(text(before, 'LEAST')).toBe(text(after, 'LEAST'));
		expect(text(before, 'MOST')).not.toBe(text(after, 'MOST'));
		expect(text(before, 'total')).not.toBe(text(after, 'total'));
	});
});
