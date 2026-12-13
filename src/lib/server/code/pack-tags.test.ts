/**
 * The packs other than Kotlin's (`packs/`), each over a fixture of its own
 * language (`fixtures/`), as `kotlin-tags.test.ts` holds Kotlin's: every
 * kind of definition, with its container, its lines and whether it is
 * local; each local's scope; headers up to the body, without comments; the
 * names used; and the imports and package where the language has them.
 * The fixtures in JavaScript and TypeScript end in `.txt`, so that the
 * project's own type check, lint and formatting leave them alone.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GrammarName } from '#lib/core/code/grammars.ts';
import { PACK_GRAMMARS } from '#lib/core/code/packs.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { CodeReader } from './code-reader.ts';
import { PACKS } from './packs/packs.ts';

// One code worker for the file, and each fixture read once.
let code: CodeReader | undefined;
afterAll(async () => {
	await code?.close();
});

function linesOf(text: string): readonly LineText[] {
	return text.split('\n').map((line) => {
		const parsed = parseLineText(line);
		if (!parsed.ok) throw new Error(line);
		return parsed.value;
	});
}

async function tagsOf(text: string, grammar: GrammarName): Promise<CodeTags> {
	code ??= new CodeReader(() => undefined);
	const read = value(await code.read(linesOf(text), grammar));
	if (read?.tags === undefined) throw new Error('No tags');
	expect(read.hasErrors).toBe(false);
	return read.tags;
}

/** An import of a declaration or a package, as every language but Java's static imports has. */
function plain(name: string): { name: string; member: boolean } {
	return { name, member: false };
}

const fixtures = new Map<string, Promise<CodeTags>>();

function fixture(name: string, grammar: GrammarName): Promise<CodeTags> {
	const key = `${grammar} ${name}`;
	let tags = fixtures.get(key);
	if (tags === undefined) {
		tags = readFile(join(import.meta.dirname, 'fixtures', name), 'utf8').then((text) =>
			tagsOf(text, grammar)
		);
		fixtures.set(key, tags);
	}
	return tags;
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

/** Each definition that has the code it is defined from, with where that is. */
function values(tags: CodeTags): readonly string[] {
	return tags.definitions.flatMap((d) =>
		d.value === undefined
			? []
			: [
					`${d.name} ${String(d.value.from.line)}:${String(d.value.from.column)}-${String(d.value.to.line)}:${String(d.value.to.column)}`
				]
	);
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

describe("Go's pack", () => {
	it('finds types, members, grouped declarations and locals with their scopes', async () => {
		const tags = await fixture('checkout.go', 'go');
		expect(described(tags)).toMatchInlineSnapshot(`
			[
			  "type Money 3",
			  "type alias Cents 4",
			  "struct Cart 6-9",
			  "parameter Cart.T 6 local",
			  "field Cart.Net 7",
			  "field Cart.Tax 7",
			  "field Cart.items 8",
			  "interface Pricer 11-13",
			  "method Pricer.Total 12",
			  "parameter Pricer.Total.rate 12 local",
			  "constant Zero 15",
			  "constant One 15",
			  "constant Standard 17",
			  "constant Premium 18",
			  "variable Subtotal 21",
			  "variable TaxTotal 21",
			  "variable Final 22",
			  "method Total 25-38",
			  "parameter Total.c 25 local",
			  "parameter Total.rate 25 local",
			  "parameter Total.total 25 local",
			  "variable Total.base 26 local in 25-38",
			  "variable Total.extra 27 local in 27-30",
			  "variable Total.base 28 local in 27-30",
			  "variable Total.i 31 local in 31-33",
			  "variable Total.item 31 local in 31-33",
			  "function Sum 40-43",
			  "parameter Sum.first 40 local",
			  "parameter Sum.rest 40 local",
			  "variable Sum.copy 41 local in 40-43",
			]
		`);
		const found = headers(tags);
		expect(found.get('Money')).toBe('type Money int');
		expect(found.get('Cents')).toBe('type Cents = Money');
		expect(found.get('Cart')).toBe('type Cart[T any] struct');
		expect(found.get('Pricer')).toBe('type Pricer interface');
		expect(found.get('Pricer.Total')).toBe('Total(rate Money) Money');
		expect(found.get('Zero')).toBe('const Zero, One Money');
		expect(found.get('Subtotal')).toBe('Subtotal, TaxTotal Money');
		expect(found.get('Total')).toBe('func (c *Cart[T]) Total(rate Money) (total Money)');
	});

	it('keeps references to types, fields and locals and preserves the initializer scope', async () => {
		const tags = await fixture('checkout.go', 'go');
		expect(namesOn(tags, 25)).toEqual(['Cart', 'T', 'Money', 'Money']);
		expect(namesOn(tags, 26)).toEqual(['c', 'Net', 'c', 'Tax']);
		expect(namesOn(tags, 28)).toEqual(['base', 'extra']);
		expect(namesOn(tags, 34)).toEqual(['base', 'Money', 'c', 'Net', 'c', 'Tax']);
		expect(values(tags)).toMatchInlineSnapshot(`
			[
			  "base 26:12-26:24",
			  "extra 27:13-27:17",
			  "base 28:10-28:22",
			  "i 31:22-31:29",
			  "item 31:22-31:29",
			  "copy 41:12-41:17",
			]
		`);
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
		expect(tags.imports).toEqual([
			plain('java.util.List'),
			{ name: 'java.lang.Math.max', member: true },
			plain('shop.model.*')
		]);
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

	it('keeps a class’s own text when only a member changed, however deep', async () => {
		const [before, after] = await Promise.all(
			[
				'class Cart {\n    int MOST = 1, LEAST = 0;\n    int total() { return 1; }\n    class Line { int count() { return 1; } }\n}',
				'class Cart {\n    int MOST = 2, LEAST = 0;\n    int total() { return 2; }\n    class Line { int count() { return 2; } }\n}'
			].map(async (source) => (await tagsOf(source, 'java')).definitions)
		);
		const text = (definitions: typeof before, name: string): string | undefined =>
			definitions?.find((d) => d.name === name)?.text;
		expect(text(before, 'Cart')).toBe(text(after, 'Cart'));
		expect(text(before, 'LEAST')).toBe(text(after, 'LEAST'));
		expect(text(before, 'MOST')).not.toBe(text(after, 'MOST'));
		expect(text(before, 'total')).not.toBe(text(after, 'total'));
		expect(text(before, 'Line')).toBe(text(after, 'Line'));
		expect(text(before, 'count')).not.toBe(text(after, 'count'));
	});

	it('marks a static import as one, of a member or of all a class has', async () => {
		const tags = await tagsOf(
			[
				'import static shop.Util.max;',
				'import static shop.Prices.*;',
				'',
				'class Till {}',
				''
			].join('\n'),
			'java'
		);
		expect(tags.imports).toEqual([
			{ name: 'shop.Util.max', member: true },
			{ name: 'shop.Prices.*', member: true }
		]);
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
		expect(tags.imports).toEqual(
			['os', 'shop.model.Item', 'shop.model.Money', 'decimal.*'].map(plain)
		);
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

	it('gives a variable the code it is defined from, an assignment’s value or a loop’s iterable', async () => {
		const tags = await tagsOf(
			[
				'def f(items, x):',
				'    items = sorted(items)',
				'    for x in x:',
				'        print([y for y in x])',
				''
			].join('\n'),
			'python'
		);
		expect(values(tags)).toEqual(['items 2:12-2:25', 'x 3:13-3:14', 'y 4:26-4:27']);
	});

	it('gives a parameter its default value, and a variable `:=` assigns its value', async () => {
		const tags = await tagsOf(
			[
				'x = 1',
				'',
				'def f(x=x, y: int = x):',
				'    if (x := x + 1) > 2:',
				'        return x',
				''
			].join('\n'),
			'python'
		);
		expect(values(tags)).toEqual(['x 3:8-3:9', 'y 3:20-3:21', 'x 4:13-4:18']);
		expect(described(tags)).toEqual([
			'variable x 1',
			'function f 3-5',
			'parameter f.x 3 local',
			'parameter f.y 3 local',
			'variable f.x 4 local'
		]);
		expect(headers(tags).get('f.x')).toBe('x');
	});

	it('defines a name `:=` assigns in a comprehension in the code around it', async () => {
		const tags = await tagsOf(
			[
				'def f(xs):',
				'    if any((hit := x) > 3 for x in xs):',
				'        print(hit)',
				'',
				'if any((found := y) for y in []):',
				'    print(found)',
				''
			].join('\n'),
			'python'
		);
		expect(described(tags)).toEqual([
			'function f 1-3',
			'parameter f.xs 1 local',
			'variable f.hit 2 local',
			'variable f.x 2 local in 2',
			'variable found 5',
			'variable y 5 local in 5'
		]);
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
			'impl Line<T> 27-46',
			'constant Line<T>.MOST 28',
			'method Line<T>.next 31-45',
			'parameter Line<T>.next.by 31 local',
			'variable Line<T>.next.more 32 local in 31-45',
			'variable Line<T>.next.low 33 local in 31-45',
			'variable Line<T>.next.high 33 local in 31-45',
			'variable Line<T>.next.i 34 local in 34-36',
			'variable Line<T>.next.each 34 local in 34-36',
			'variable Line<T>.next.times 37 local in 31-45',
			'parameter Line<T>.next.times.n 37 local in 37',
			'variable Line<T>.next.found 38 local in 38-40',
			'variable Line<T>.next.money 42 local in 42',
			'impl Display for Line<T> 48-52',
			'method Display for Line<T>.fmt 49-51',
			'parameter Display for Line<T>.fmt.f 49 local',
			'type alias Lines 54',
			'variable OPENED 56',
			'module rules 58-60',
			'function rules.check 59',
			'macro log 62-64',
			// Two impls of one trait for one type are told apart by the trait's arguments.
			'impl From<u64> for Cents 66-70',
			'method From<u64> for Cents.from 67-69',
			'parameter From<u64> for Cents.from.n 67 local',
			'impl From<&Line<Cents>> for Cents 72-76',
			'method From<&Line<Cents>> for Cents.from 73-75',
			'parameter From<&Line<Cents>> for Cents.from.line 73 local',
			'function first 78-83',
			'parameter first.lines 78 local'
		]);
		// What a use takes from this crate is left out.
		expect(tags.imports).toEqual(
			['std::fmt', 'std::fmt::Display', 'std::collections::HashMap'].map(plain)
		);
	});

	it('gives each header up to its body, with its attributes and without its comments', async () => {
		const found = headers(await fixture('checkout.rs', 'rust'));
		expect(found.get('Line')).toBe('#[derive(Debug, Clone)]\npub struct Line<T: Item>');
		expect(found.get('Cents')).toBe('pub struct Cents(u64)');
		expect(found.get('Priced.price')).toBe('fn price(&self) -> Money');
		expect(found.get('Line<T>.MOST')).toBe('pub const MOST: u32');
		expect(found.get('Line<T>.next')).toBe(
			'pub fn next(&mut self, by: u32 ) -> Result<Money, Oops>'
		);
		expect(found.get('Line<T>.next.more')).toBe('let more');
		expect(found.get('Display for Line<T>')).toBe('impl<T: Item> fmt::Display for Line<T>');
		expect(found.get('Lines')).toBe('type Lines = Vec<Line<Cents>>');
		expect(found.get('log')).toBe('macro_rules! log');
	});

	it('takes a macro for a name used, and an enum variant matched for no binding', async () => {
		const tags = await fixture('checkout.rs', 'rust');
		expect(namesOn(tags, 35)).toEqual(['log', 'i', 'each']);
		expect(namesOn(tags, 43)).toEqual(['None', 'Err', 'Oops', 'new', 'times', 'more']);
		expect(tags.definitions.map((d) => d.name)).not.toContain('None');
	});

	it('takes no lifetime and no loop label for a name used', async () => {
		const tags = await fixture('checkout.rs', 'rust');
		// fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		expect(namesOn(tags, 49)).toEqual(['fmt', 'Formatter', 'fmt', 'Result']);
		// fn first<'a>(lines: &'a [Lines]) -> Option<&'a Lines> {
		expect(namesOn(tags, 78)).toEqual(['Lines', 'Option', 'Lines']);
		expect(namesOn(tags, 79)).toEqual(['lines']);
		expect(namesOn(tags, 80)).toEqual([]);
	});

	it('gives a variable the code a let, an if let or a for binds it from', async () => {
		const tags = await tagsOf(
			[
				'fn f(x: Option<u32>, xs: Vec<u32>) {',
				'    if let Some(x) = x {',
				'        let x = x * 2;',
				'    }',
				'    for x in xs {}',
				'}',
				''
			].join('\n'),
			'rust'
		);
		expect(values(tags)).toEqual(['x 2:21-2:22', 'x 3:16-3:21', 'x 5:13-5:15']);
	});
});

describe("TypeScript's pack", () => {
	it('finds every definition, by kind, in its container, with its lines and its scope', async () => {
		const tags = await fixture('checkout.ts.txt', 'typescript');
		expect(described(tags)).toEqual([
			'class Line 4-26',
			'property Line.items 6',
			'property Line.MOST 7',
			'constructor Line.constructor 9-11',
			'parameter Line.constructor.store 9 local',
			// A parameter with `private` is a property of the class too.
			'property Line.store 9',
			'parameter Line.constructor.label 9 local',
			'method Line.next 14-25',
			'parameter Line.next.by 14 local',
			'constant Line.next.more 15 local in 14-25',
			'function Line.next.times 15-16 local in 14-25',
			'parameter Line.next.times.n 16 local in 16',
			'variable Line.next.i 17 local in 17-19',
			'variable Line.next.item 17 local in 17-19',
			'parameter Line.next.e 22 local in 22-24',
			'interface Discount 28-31',
			'method Discount.apply 29',
			'parameter Discount.apply.money 29 local',
			'property Discount.name 30',
			'type alias Lines 33',
			'type alias Options 35-37',
			'property Options.retries 36',
			'enum Tier 39-42',
			'enum entry Tier.GOLD 40',
			'enum entry Tier.SILVER 41',
			// An object literal's keys are not definitions; what they hold is the constant's.
			'constant retry 44',
			'parameter retry.n 44 local',
			'function total 46-48',
			'parameter total.items 46 local in 46-48',
			'parameter total.rate 46 local in 46-48',
			'parameter total.rest 46 local in 46-48',
			'function checkout 50',
			'parameter checkout.cart 50 local',
			'function audit 52',
			'parameter audit.cart 52 local',
			'class Shape 54-56',
			'method Shape.area 55',
			'module Units 58-60',
			'constant Units.CENT 59',
			// The members of each object type a type alias may be are the alias's.
			'type alias Shipping 62-64',
			'property Shipping.kind 63',
			'property Shipping.days 63',
			'property Shipping.kind 64',
			'property Shipping.store 64',
			'class Till 66-68',
			'constructor Till.constructor 67',
			'parameter Till.constructor.opened 67 local',
			'property Till.opened 67',
			'parameter Till.constructor.drawer 67 local',
			'property Till.drawer 67'
		]);
		expect(tags.imports).toEqual([]);
	});

	it('gives each header up to its body, with its decorators and export and without its comments', async () => {
		const found = headers(await fixture('checkout.ts.txt', 'typescript'));
		expect(found.get('Line')).toBe(
			'@sealed\nexport class Line<T extends Item> extends Base implements Priced'
		);
		expect(found.get('Line.items')).toBe('private readonly items: T[]');
		expect(found.get('Line.constructor')).toBe('constructor(private store: Store, label?: string)');
		expect(found.get('Line.next')).toBe('next(by: number = 1 ): Money');
		expect(found.get('Line.next.more')).toBe('const more');
		expect(found.get('Line.next.times')).toBe('const times = (n: number) =>');
		expect(found.get('Discount')).toBe('export interface Discount extends Rule');
		expect(found.get('Lines')).toBe('export type Lines = Line<Item>[]');
		expect(found.get('Options')).toBe('export type Options =');
		expect(found.get('retry')).toBe('export const retry');
		expect(found.get('total')).toBe(
			'export const total = async ({ items, rate = 1 }: Cart, ...rest: Money[]): Promise<Money> =>'
		);
		expect(found.get('checkout')).toBe('export default function checkout(cart: Cart): void');
		expect(found.get('audit')).toBe('declare function audit(cart: Cart): void');
		expect(found.get('Shape.area')).toBe('abstract area(): number');
		expect(found.get('Shipping')).toBe('export type Shipping =');
		expect(found.get('Line.store')).toBe('private store: Store');
		expect(found.get('Till.opened')).toBe('readonly opened: number');
	});

	it('gives what a header’s first line has before it as white space, tabs kept and other text as spaces', async () => {
		const tags = await tagsOf(
			'class Names {\n\tasync of(\n\t\tside: Side,\n\t): Promise<X> {}\n}\nconst x = 1; function f(): void {}',
			'typescript'
		);
		const of = tags.definitions.find((d) => d.name === 'of');
		expect(of?.header).toBe('async of(\n\t\tside: Side,\n\t): Promise<X>');
		expect(of?.headerLead).toBe('\t');
		expect(of?.headerAt.map((place) => place.column)).toEqual([1, 0, 0]);
		expect(tags.definitions.find((d) => d.name === 'Names')?.headerLead).toBe('');
		expect(tags.definitions.find((d) => d.name === 'f')?.headerLead).toBe(' '.repeat(13));
	});

	it('lists the names a file uses, types, calls and keys alike', async () => {
		const tags = await fixture('checkout.ts.txt', 'typescript');
		expect(namesOn(tags, 5)).toEqual(['T', 'Item', 'Base', 'Priced']);
		expect(namesOn(tags, 44)).toEqual(['delay', 'limit', 'n']);
		expect(namesOn(tags, 47)).toEqual(['Money', 'items', 'length', 'rate', 'add', 'rest']);
	});
});

describe("TSX's pack", () => {
	it('takes JSX elements for names used, and a type written in place for no definitions', async () => {
		const tags = await fixture('Palette.tsx.txt', 'tsx');
		expect(described(tags)).toEqual([
			'function Palette 3-14',
			'parameter Palette.items 3 local',
			'variable Palette.open 4 local in 3-14',
			'variable Palette.setOpen 4 local in 3-14',
			'parameter Palette.item 7 local in 7-11'
		]);
		expect(headers(tags).get('Palette')).toBe(
			'export function Palette({ items }: { items: string[] })'
		);
		expect(namesOn(tags, 8)).toEqual([
			'Command',
			'Item',
			'key',
			'item',
			'onSelect',
			'choose',
			'item'
		]);
		expect(namesOn(tags, 12)).toEqual(['Command', 'Dialog']);
	});

	it('takes the members of every object of a union or intersection, however many, and ends the header before them', async () => {
		const tags = await tagsOf(
			[
				'type Event =',
				'\t| { kind: "a"; one: number }',
				'\t| { kind: "b"; two: number }',
				'\t| { kind: "c"; three: number }',
				'\t| { kind: "d"; four: number }',
				'\t| { kind: "e"; five: number };',
				'type Picked = Base & { picked: boolean } & { more: string };',
				''
			].join('\n'),
			'typescript'
		);
		expect(described(tags).filter((each) => !each.startsWith('property Event.kind'))).toEqual([
			'type alias Event 1-6',
			'property Event.one 2',
			'property Event.two 3',
			'property Event.three 4',
			'property Event.four 5',
			'property Event.five 6',
			'type alias Picked 7',
			'property Picked.picked 7',
			'property Picked.more 7'
		]);
		const found = headers(tags);
		expect(found.get('Event')).toBe('type Event =');
		expect(found.get('Picked')).toBe('type Picked = Base');
	});
});

describe("JavaScript's pack", () => {
	it('finds every definition, by kind, in its container, with its lines and its scope', async () => {
		const tags = await fixture('cart.js.txt', 'javascript');
		expect(described(tags)).toEqual([
			'class Cart 4-29',
			'property Cart.#items 5',
			'property Cart.MOST 6',
			'constructor Cart.constructor 8-11',
			'parameter Cart.constructor.store 8 local',
			'method Cart.size 13-15',
			'method Cart.next 18-28',
			'parameter Cart.next.by 18 local',
			'parameter Cart.next.more 18 local',
			'variable Cart.next.price 19 local in 18-28',
			'variable Cart.next.n 19 local in 18-28',
			'variable Cart.next.i 20 local in 20-22',
			'variable Cart.next.item 20 local in 20-22',
			'parameter Cart.next.e 25 local in 25-27',
			'function delay 31',
			'parameter delay.ms 31 local in 31',
			'parameter delay.done 31 local in 31',
			'constant retry 33',
			'parameter retry.n 33 local',
			'variable opened 35',
			'variable closed 35-36',
			'function lines 38-40',
			'parameter lines.cart 38 local'
		]);
	});

	it('gives each header up to its body, a function value’s with its parameters', async () => {
		const found = headers(await fixture('cart.js.txt', 'javascript'));
		expect(found.get('Cart')).toBe('export class Cart extends Base');
		expect(found.get('Cart.size')).toBe('get size()');
		expect(found.get('Cart.next')).toBe('next(by = 1 , ...more)');
		expect(found.get('delay')).toBe('export const delay = (ms) =>');
		expect(found.get('closed')).toBe('let closed');
		expect(found.get('lines')).toBe('export default function* lines(cart)');
	});

	it('takes private names for names used, and an assignment for no definition', async () => {
		const tags = await fixture('cart.js.txt', 'javascript');
		expect(namesOn(tags, 14)).toEqual(['#items', 'length']);
		expect(namesOn(tags, 42)).toEqual(['opened', 'closed', 'closed', 'opened']);
	});
});
