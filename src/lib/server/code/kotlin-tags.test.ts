/**
 * Kotlin's pack (`packs/kotlin.ts`, `packs/kotlin-tags.ts`) over Kotlin 2.x
 * as it is written: every definition, of every kind, with its name, its
 * container, its lines and its header, comments taken out and its body left
 * off; locals marked; the names used, the imports and the package; and the
 * hashes, which ignore white space and comments, and, for the shape, the name.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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

async function tagsOf(text: string): Promise<CodeTags> {
	const code = new CodeReader(() => undefined);
	readers.push(code);
	const read = value(await code.read(linesOf(text), 'kotlin'));
	if (read?.tags === undefined) throw new Error('No tags');
	expect(read.hasErrors).toBe(false);
	return read.tags;
}

/** Each definition as a line: its kind, its containers' names and its own, its lines, and whether it is local. */
function described(tags: CodeTags): readonly string[] {
	const { definitions } = tags;
	return definitions.map((d) => {
		const names: string[] = [d.name];
		for (let at = d.parent; at !== undefined; at = definitions[at]?.parent) {
			names.unshift(definitions[at]?.name ?? '?');
		}
		const lines = d.first === d.last ? String(d.first) : `${String(d.first)}-${String(d.last)}`;
		return `${d.kind} ${names.join('.')} ${lines}${d.local ? ' local' : ''}`;
	});
}

describe("Kotlin's tag query", () => {
	it('finds every definition, by kind, in its container, with its lines and whether it is local', async () => {
		const text = await readFile(join(import.meta.dirname, 'fixtures', 'Checkout.kt'), 'utf8');
		const tags = await tagsOf(text);
		expect(described(tags)).toEqual([
			'class Line 8-27',
			'property Line.item 9',
			'property Line.count 9',
			'property Line.price 10',
			'function Line.compareTo 12',
			'parameter Line.compareTo.other 12 local',
			'function Line.next 15-19',
			'parameter Line.next.by 15 local',
			'property Line.next.more 16 local',
			'function Line.next.times 17 local',
			'parameter Line.next.times.n 17 local',
			'object Line.Companion 21-24',
			'property Line.Companion.MOST 22',
			'function Line.Companion.of 23',
			'parameter Line.Companion.of.item 23 local',
			'constructor Line.constructor 26',
			'parameter Line.constructor.item 26 local',
			'interface Discount 29-31',
			'function Discount.apply 30',
			'parameter Discount.apply.money 30 local',
			'interface Rule 33',
			'function Rule.check 33',
			'parameter Rule.check.cart 33 local',
			'enum Tier 35-39',
			'property Tier.percent 35',
			'enum entry Tier.GOLD 36',
			'enum entry Tier.SILVER 36',
			'function Tier.off 38',
			'parameter Tier.off.money 38 local',
			'object Checkout 41-46',
			'property Checkout.opened 42',
			'property Checkout.rules 45',
			'type alias Lines 48',
			'annotation Audited 50',
			'class Cents 52-53',
			'property Cents.value 53',
			'function total 55-57',
			'parameter total.log 55 local',
			'parameter total.pick 56 local',
			'parameter total.sum 57 local',
			'parameter total.each 57 local',
			'property second 59'
		]);
		expect(tags.package).toBe('shop.checkout');
		expect(tags.imports).toEqual([
			{ name: 'kotlin.math.max', member: false },
			{ name: 'shop.model.*', member: false }
		]);
	});

	it('gives each header up to its body, with its annotations and without its comments', async () => {
		const text = await readFile(join(import.meta.dirname, 'fixtures', 'Checkout.kt'), 'utf8');
		const headers = new Map<string, string>(
			(await tagsOf(text)).definitions.map((d) => [d.name, d.header])
		);
		expect(headers.get('Line')).toBe(
			'@Serializable\ndata class Line(val item: Item, val count: Int) : Priced, Comparable<Line>'
		);
		expect(headers.get('price')).toBe('override val price: Money');
		expect(headers.get('compareTo')).toBe('override fun compareTo(other: Line): Int');
		expect(headers.get('next')).toBe('fun next(by: Int = 1 ): Money');
		expect(headers.get('MOST')).toBe('const val MOST');
		expect(headers.get('constructor')).toBe('constructor(item: Item) : this(item, 1)');
		expect(headers.get('Lines')).toBe('typealias Lines = List<Line>');
		expect(headers.get('rules')).toBe('val rules: List<Rule>');
		expect(headers.get('Cents')).toBe('@JvmInline\nvalue class Cents(val value: Long)');
		expect(headers.get('total')).toBe(
			'context(log: Logger)\nsuspend inline fun <reified T : Priced> List<T>.total(noinline pick: (T) -> Money = { it.price }): Money where T : Comparable<T>'
		);
	});

	it('says where each line of a header is written, past the comments taken out', async () => {
		const text = await readFile(join(import.meta.dirname, 'fixtures', 'Checkout.kt'), 'utf8');
		const at = new Map<string, readonly string[]>(
			(await tagsOf(text)).definitions.map((d) => [
				d.name,
				d.headerAt.map((place) => `${String(place.line)}:${String(place.column)}`)
			])
		);
		expect(at.get('Line')).toEqual(['8:0', '9:0']);
		expect(at.get('price')).toEqual(['10:4']);
		expect(at.get('next')).toEqual(['15:4']);
		const tags = await tagsOf(
			'class Box {\n    fun f(\n        // the width\n        a: Int,\n\n        b: Int,\n    ) {}\n}'
		);
		const f = tags.definitions.find((d) => d.name === 'f');
		expect(f?.header).toBe('fun f(\n        a: Int,\n        b: Int,\n    )');
		expect(f?.headerAt.map((place) => `${String(place.line)}:${String(place.column)}`)).toEqual([
			'2:4',
			'4:0',
			'6:0',
			'7:0'
		]);
		expect(f?.headerLead).toBe('    ');
	});

	it('takes parameters for locals, and a class’s val and var parameters for its properties', async () => {
		const tags = await tagsOf(
			'class Box(val size: Int, var label: String, scale: Int) {\n    fun f(a: Int) = listOf(a).map { b -> b + scale }\n}'
		);
		expect(described(tags)).toEqual([
			'class Box 1-3',
			'property Box.size 1',
			'property Box.label 1',
			'parameter Box.scale 1 local',
			'function Box.f 2',
			'parameter Box.f.a 2 local',
			'parameter Box.f.b 2 local'
		]);
		expect(tags.definitions.map((d) => d.header)).toContain('val size: Int');
	});

	it('keeps a lambda’s parameters, a loop’s variables and a caught exception to their own lines', async () => {
		const tags = await tagsOf(
			[
				'fun f(xs: List<Int>) {',
				'    xs.map { item ->',
				'        item + 1',
				'    }',
				'    for ((i, x) in xs.withIndex()) {',
				'        log(i, x)',
				'    }',
				'    try { g() } catch (e: Exception) {',
				'        log(e)',
				'    }',
				'    val total = 1',
				'}'
			].join('\n')
		);
		const scopes = tags.definitions.map(
			(d) =>
				`${d.name} ${d.scope === undefined ? '-' : `${String(d.scope.first)}-${String(d.scope.last)}`}`
		);
		expect(scopes).toEqual(['f -', 'xs -', 'item 2-4', 'i 5-7', 'x 5-7', 'e 8-10', 'total 2-11']);
	});

	it('lists the names a file uses, but not a definition’s own', async () => {
		const tags = await tagsOf('fun total(items: List<Item>) = items.size + max(1, 2)');
		expect(tags.references.map((r) => `${r.name}@${String(r.line)}:${String(r.column)}`)).toEqual([
			'List@1:17',
			'Item@1:22',
			'items@1:31',
			'size@1:37',
			'max@1:44'
		]);
	});

	it('hashes text without white space or comments, and the shape without the name', async () => {
		const [a, b, c, d] = (
			await tagsOf(
				[
					'fun total(x: Int) = x + 1',
					'fun  total( x : Int ) =   x + 1 // the same',
					'fun sum(x: Int) = x + 1',
					'fun total(x: Int) = x + 2'
				].join('\n')
			)
		).definitions.filter((d) => d.kind === 'function');
		expect(a?.text).toBe(b?.text);
		expect(a?.text).not.toBe(c?.text);
		expect(a?.shape).toBe(c?.shape);
		expect(a?.shape).not.toBe(d?.shape);
	});

	it('hashes the own text of a definition without its members, but with its locals', async () => {
		const [before, after] = await Promise.all(
			[
				'class Cart {\n    fun total() = 1\n}\nfun f() {\n    val x = 1\n}',
				'class Cart {\n\n    fun total() = 2\n}\nfun f() {\n    val x = 2\n}'
			].map(async (source) => (await tagsOf(source)).definitions)
		);
		const named = (
			definitions: typeof before,
			name: string
		): { text: string | undefined; shape: string | undefined } => {
			const found = definitions?.find((d) => d.name === name);
			return { text: found?.text, shape: found?.shape };
		};
		// The class's own text is the same: only its member changed.
		expect(named(before, 'Cart').text).toBe(named(after, 'Cart').text);
		expect(named(before, 'Cart').shape).not.toBe(named(after, 'Cart').shape);
		expect(named(before, 'total').text).not.toBe(named(after, 'total').text);
		// A function's local is its own text.
		expect(named(before, 'f').text).not.toBe(named(after, 'f').text);
	});
});
