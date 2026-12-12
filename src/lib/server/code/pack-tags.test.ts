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
import { PACK_GRAMMARS } from '#lib/core/code/packs.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { CodeReader } from './code-reader.ts';
import { PACKS } from './packs/packs.ts';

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

/** Each definition's header, by its containers' names and its own: the first, where two share them. */
function headers(tags: CodeTags): ReadonlyMap<string, string> {
	const { definitions } = tags;
	const found = new Map<string, string>();
	for (const d of definitions) {
		const names: string[] = [d.name];
		for (let at = d.parent; at !== undefined; at = definitions[at]?.parent) {
			names.unshift(definitions[at]?.name ?? '?');
		}
		const key = names.join('.');
		if (!found.has(key)) found.set(key, d.header);
	}
	return found;
}

/** The names used on a line, in order. */
function namesOn(tags: CodeTags, line: number): readonly string[] {
	return tags.references.filter((r) => r.line === line).map((r) => r.name);
}

describe('the packs', () => {
	it('are the ones the pages and the routes take a language to have', () => {
		expect([...PACKS.keys()].sort()).toEqual([...PACK_GRAMMARS].sort());
	});
});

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

describe("Python's pack", () => {
	it('finds every definition, by kind, in its container, with its lines and its scope', async () => {
		const tags = await fixture('checkout.py', 'python');
		expect(described(tags)).toEqual([
			'constant MOST 7',
			'variable opened 8',
			'class Line 11-34',
			'field Line.count 15',
			'method Line.__init__ 17-18',
			'parameter Line.__init__.self 17 local',
			'parameter Line.__init__.item 17 local',
			'parameter Line.__init__.args 17 local',
			'parameter Line.__init__.count 17 local',
			'parameter Line.__init__.options 17 local',
			'method Line.next 21-34',
			'parameter Line.next.self 22 local',
			'parameter Line.next.by 22 local',
			'variable Line.next.total 23 local',
			'variable Line.next.i 24 local',
			'variable Line.next.each 24 local',
			'variable Line.next.total 25 local',
			'variable Line.next.f 26 local',
			'parameter Line.next.error 30 local in 30-31',
			'variable Line.next.times 32 local',
			'parameter Line.next.times.n 32 local in 32',
			'variable Line.next.squares 33 local',
			'variable Line.next.squares.x 33 local in 33',
			'function checkout 37-38',
			'parameter checkout.cart 37 local',
			'parameter checkout.pick 37 local',
			'variable checkout.line 38 local in 38'
		]);
		// A relative import names the repository's own module; a module's loop variable is no definition.
		expect(tags.imports).toEqual(['os', 'shop.model.Item', 'shop.model.Money', 'decimal.*']);
		expect(tags.package).toBeUndefined();
	});

	it('gives each header up to its colon, with its decorators and without its comments', async () => {
		const found = headers(await fixture('checkout.py', 'python'));
		expect(found.get('MOST')).toBe('MOST: int');
		expect(found.get('Line')).toBe('@dataclass(frozen=True)\nclass Line(Base)');
		expect(found.get('Line.next')).toBe('@property\n    def next(self, by: int = 1) -> Money');
		expect(found.get('Line.__init__')).toBe('def __init__(self, item, *args, count=1, **options)');
		expect(found.get('checkout')).toBe('def checkout(cart: Cart, /, *, pick=None) -> Money');
	});

	it('lists every name a file uses, not only those called', async () => {
		const tags = await fixture('checkout.py', 'python');
		expect(namesOn(tags, 38)).toEqual(['sum', 'line', 'next', 'cart', 'lines']);
	});
});

describe("Rust's pack", () => {
	it('finds every definition, by kind, in its container, an impl block’s in it, with its lines and its scope', async () => {
		const tags = await fixture('checkout.rs', 'rust');
		expect(described(tags)).toEqual([
			'struct Line 6-10',
			'field Line.item 8',
			'field Line.count 9',
			'struct Cents 12',
			'enum Tier 14-17',
			'enum entry Tier.Gold 15',
			'enum entry Tier.Silver 16',
			'field Tier.Silver.off 16',
			'trait Priced 19-25',
			'method Priced.price 20',
			'method Priced.twice 22-24',
			'impl Line 27-46',
			'constant Line.MOST 28',
			'method Line.next 31-45',
			'parameter Line.next.by 31 local',
			'variable Line.next.more 32 local in 31-45',
			'variable Line.next.low 33 local in 31-45',
			'variable Line.next.high 33 local in 31-45',
			'variable Line.next.i 34 local in 34-36',
			'variable Line.next.each 34 local in 34-36',
			'variable Line.next.times 37 local in 31-45',
			'parameter Line.next.times.n 37 local in 37',
			'variable Line.next.found 38 local in 38-40',
			'variable Line.next.money 42 local in 42',
			'impl Display for Line 48-52',
			'method Display for Line.fmt 49-51',
			'parameter Display for Line.fmt.f 49 local',
			'type alias Lines 54',
			'variable OPENED 56',
			'module rules 58-60',
			'function rules.check 59',
			'macro log 62-64'
		]);
		// What a use takes from this crate is left out.
		expect(tags.imports).toEqual(['std::fmt', 'std::fmt::Display', 'std::collections::HashMap']);
	});

	it('gives each header up to its body, with its attributes and without its comments', async () => {
		const found = headers(await fixture('checkout.rs', 'rust'));
		expect(found.get('Line')).toBe('#[derive(Debug, Clone)]\npub struct Line<T: Item>');
		expect(found.get('Cents')).toBe('pub struct Cents(u64)');
		expect(found.get('Priced.price')).toBe('fn price(&self) -> Money');
		expect(found.get('Line.MOST')).toBe('pub const MOST: u32');
		expect(found.get('Line.next')).toBe('pub fn next(&mut self, by: u32 ) -> Result<Money, Oops>');
		expect(found.get('Line.next.more')).toBe('let more');
		expect(found.get('Display for Line')).toBe('impl<T: Item> fmt::Display for Line<T>');
		expect(found.get('Lines')).toBe('type Lines = Vec<Line<Cents>>');
		expect(found.get('log')).toBe('macro_rules! log');
	});

	it('takes a macro for a name used, and an enum variant matched for no binding', async () => {
		const tags = await fixture('checkout.rs', 'rust');
		expect(namesOn(tags, 35)).toEqual(['log', 'i', 'each']);
		expect(namesOn(tags, 43)).toEqual(['None', 'Err', 'Oops', 'new', 'times', 'more']);
		expect(tags.definitions.map((d) => d.name)).not.toContain('None');
	});
});
