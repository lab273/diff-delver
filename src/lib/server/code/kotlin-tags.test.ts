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
			'property Line.price 10',
			'function Line.compareTo 12',
			'function Line.next 15-19',
			'property Line.next.more 16 local',
			'function Line.next.times 17 local',
			'object Line.Companion 21-24',
			'property Line.Companion.MOST 22',
			'function Line.Companion.of 23',
			'constructor Line.constructor 26',
			'interface Discount 29-31',
			'function Discount.apply 30',
			'interface Rule 33',
			'function Rule.check 33',
			'enum Tier 35-39',
			'enum entry Tier.GOLD 36',
			'enum entry Tier.SILVER 36',
			'function Tier.off 38',
			'object Checkout 41-46',
			'property Checkout.opened 42',
			'property Checkout.rules 45',
			'type alias Lines 48',
			'annotation Audited 50',
			'class Cents 52-53',
			'function total 55-57',
			'property second 59'
		]);
		expect(tags.package).toBe('shop.checkout');
		expect(tags.imports).toEqual(['kotlin.math.max', 'shop.model.*']);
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

	it('lists the names a file uses, but not a definition’s own', async () => {
		const tags = await tagsOf('fun total(items: List<Item>) = items.size + max(1, 2)');
		expect(tags.references.map((r) => `${r.name}@${String(r.line)}:${String(r.column)}`)).toEqual([
			'items@1:10',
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
		).definitions;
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
