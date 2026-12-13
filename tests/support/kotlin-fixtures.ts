/**
 * Kotlin shops, for reading code (DESIGN 8.7): one for Declarations changed
 * (J33), one to go from name to definition in (J34, J35), one with more
 * files than a test lets a tree index, one with a renamed file, and one
 * whose functions change only in their bodies.
 *
 * The first is a shop whose cart takes discounts, uncommitted on top of a
 * commit (J33, Declarations changed): in `Cart.kt`, `total()` takes a discount, a
 * signature change whose header and body the journey puts in two sections,
 * `count()` is changed, `isEmpty()` removed, `clear()` renamed to `emptied()`
 * and `add()` added; in `Receipt.kt`, `formatLine()` moved into the object
 * `Receipt`; and `Discount.kt` added, with more declarations than the block
 * shows at first. `Money.kt` is not changed.
 */
import { defineFixture, type Fixture, type GitRepo } from './git-repo.ts';

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

const MONEY = lines(
	'package shop',
	'',
	'@JvmInline',
	'value class Money(val cents: Long) {',
	'    operator fun plus(other: Money) = Money(cents + other.cents)',
	'',
	'    companion object {',
	'        val ZERO = Money(0)',
	'    }',
	'}',
	'',
	'data class Item(val name: String, val price: Money)'
);

const CART_BEFORE = lines(
	'package shop',
	'',
	'class Cart(val items: List<Item>) {',
	'    fun total(): Money {',
	'        val sum = items.fold(Money.ZERO) { all, item -> all + item.price }',
	'        return sum',
	'    }',
	'',
	'    fun count(): Int = items.size',
	'',
	'    fun isEmpty(): Boolean = items.isEmpty()',
	'',
	'    fun clear(): Cart = Cart(emptyList())',
	'}'
);

const CART_AFTER = lines(
	'package shop',
	'',
	'class Cart(val items: List<Item>) {',
	'    fun total(discount: Discount? = null): Money {',
	'        val sum = items.fold(Money.ZERO) { all, item -> all + item.price }',
	'        return discount?.applyTo(sum) ?: sum',
	'    }',
	'',
	'    fun count(): Int = items.sumOf { it.name.length.coerceAtMost(1) }',
	'',
	'    fun emptied(): Cart = Cart(emptyList())',
	'',
	'    fun add(item: Item): Cart = Cart(items + item)',
	'}'
);

const RECEIPT_BEFORE = lines(
	'package shop',
	'',
	'fun formatLine(item: Item): String = "${item.name}: ${item.price.cents}"',
	'',
	'object Receipt {',
	'    fun print(cart: Cart): String = cart.items.joinToString("\\n") { formatLine(it) }',
	'}'
);

const RECEIPT_AFTER = lines(
	'package shop',
	'',
	'object Receipt {',
	'    fun formatLine(item: Item): String = "${item.name}: ${item.price.cents}"',
	'',
	'    fun print(cart: Cart): String = cart.items.joinToString("\\n") { formatLine(it) }',
	'}'
);

const CODES = ['SPRING', 'SUMMER', 'AUTUMN', 'WINTER', 'WELCOME', 'FRIEND', 'STAFF', 'BIRTHDAY'];

const DISCOUNT = lines(
	'package shop',
	'',
	'/** Something taken off a sum. */',
	'sealed interface Discount {',
	'    fun applyTo(sum: Money): Money',
	'}',
	'',
	'data class Percent(val rate: Int) : Discount {',
	'    override fun applyTo(sum: Money) = Money(sum.cents * (100 - rate) / 100)',
	'}',
	'',
	'data class Amount(val off: Money) : Discount {',
	'    override fun applyTo(sum: Money) = Money(maxOf(0, sum.cents - off.cents))',
	'}',
	'',
	...CODES.map((code, i) => `val ${code} = Percent(${String(5 + i)})`),
	'',
	'fun discountFor(code: String): Discount? = CODES[code]',
	'',
	`private val CODES = mapOf(${CODES.map((code) => `"${code}" to ${code}`).join(', ')})`
);

export async function buildKotlinShop(repo: GitRepo): Promise<void> {
	await repo.write('src/main/kotlin/shop/Money.kt', MONEY);
	await repo.write('src/main/kotlin/shop/Cart.kt', CART_BEFORE);
	await repo.write('src/main/kotlin/shop/Receipt.kt', RECEIPT_BEFORE);
	await repo.commit('Add the shop');
	await repo.write('src/main/kotlin/shop/Cart.kt', CART_AFTER);
	await repo.write('src/main/kotlin/shop/Receipt.kt', RECEIPT_AFTER);
	await repo.write('src/main/kotlin/shop/Discount.kt', DISCOUNT);
}

/** The shop as a fixture repository, built once per run. */
export const kotlinShop: Fixture = defineFixture('kotlin-shop', buildKotlinShop);

/**
 * A Kotlin shop to explore (J34, J35, going to a definition), uncommitted on
 * top of a commit. `Checkout.kt`, new, in the package `shop.checkout`, pays
 * for a cart: `cart.total(...)` is defined in `Cart.kt`, whose `total()` the
 * change rewrites; `receipt(...)` in `Receipt.kt`, which is not changed, in
 * the same package; `max` is imported from `kotlin.math`, a library. In
 * `Cart.kt`, a removed line used `Money.ZERO`, defined in `Money.kt`, not
 * changed, and the new `total()` calls `applyTo`, which `Discount.kt`
 * defines three times, once in a class the change adds.
 */
const CART_TO_EXPLORE_BEFORE = lines(
	'package shop',
	'',
	'class Cart(val items: List<Item>) {',
	'    fun total(): Money {',
	'        val sum = items.fold(Money.ZERO) { all, item -> all + item.price }',
	'        return sum',
	'    }',
	'',
	'    fun count(): Int = items.size',
	'}'
);

const CART_TO_EXPLORE_AFTER = lines(
	'package shop',
	'',
	'class Cart(val items: List<Item>) {',
	'    fun total(discount: Discount? = null): Money {',
	'        val sum = subtotal()',
	'        return discount?.applyTo(sum) ?: sum',
	'    }',
	'',
	'    fun subtotal(): Money = items.fold(Money.ZERO) { all, item -> all + item.price }',
	'',
	'    fun count(): Int = items.size',
	'}'
);

const DISCOUNT_TO_EXPLORE_BEFORE = lines(
	'package shop',
	'',
	'sealed interface Discount {',
	'    fun applyTo(sum: Money): Money',
	'}',
	'',
	'data class Percent(val rate: Int) : Discount {',
	'    override fun applyTo(sum: Money) = Money(sum.cents * (100 - rate) / 100)',
	'}'
);

const DISCOUNT_TO_EXPLORE_AFTER = lines(
	'package shop',
	'',
	'sealed interface Discount {',
	'    fun applyTo(sum: Money): Money',
	'}',
	'',
	'data class Percent(val rate: Int) : Discount {',
	'    override fun applyTo(sum: Money) = Money(sum.cents * (100 - rate) / 100)',
	'}',
	'',
	'data class Amount(val off: Money) : Discount {',
	'    override fun applyTo(sum: Money) = Money(maxOf(0, sum.cents - off.cents))',
	'}'
);

const RECEIPT_TO_EXPLORE = lines(
	'package shop.checkout',
	'',
	'import shop.Cart',
	'',
	'fun receipt(cart: Cart, copies: Int): String =',
	'    cart.items.joinToString("\\n") { "${it.name}: ${it.price.cents}" }.repeat(copies)'
);

const CHECKOUT_TO_EXPLORE = lines(
	'package shop.checkout',
	'',
	'import kotlin.math.max',
	'import shop.Cart',
	'import shop.Percent',
	'',
	'fun checkout(cart: Cart): String {',
	'    val due = cart.total(Percent(10))',
	'    println("Paying ${due.cents}")',
	'    return receipt(cart, max(cart.count(), 1))',
	'}'
);

export async function buildKotlinToExplore(repo: GitRepo): Promise<void> {
	await repo.write('src/main/kotlin/shop/Money.kt', MONEY);
	await repo.write('src/main/kotlin/shop/Cart.kt', CART_TO_EXPLORE_BEFORE);
	await repo.write('src/main/kotlin/shop/Discount.kt', DISCOUNT_TO_EXPLORE_BEFORE);
	await repo.write('src/main/kotlin/shop/checkout/Receipt.kt', RECEIPT_TO_EXPLORE);
	await repo.commit('Add the shop');
	await repo.write('src/main/kotlin/shop/Cart.kt', CART_TO_EXPLORE_AFTER);
	await repo.write('src/main/kotlin/shop/Discount.kt', DISCOUNT_TO_EXPLORE_AFTER);
	await repo.write('src/main/kotlin/shop/checkout/Checkout.kt', CHECKOUT_TO_EXPLORE);
}

/** The shop to explore as a fixture repository, built once per run. */
export const kotlinToExplore: Fixture = defineFixture('kotlin-explore', buildKotlinToExplore);

/** How many Kotlin files the large shop has: more than the 10 a test lets a tree index. */
export const MANY_KOTLIN_FILES = 12;

/**
 * A shop with more Kotlin files than a test lets a tree index (J34): twelve
 * products, each in a file of its own, and a change to the last, which uses
 * the first.
 */
export async function buildManyKotlinFiles(repo: GitRepo): Promise<void> {
	for (let n = 1; n <= MANY_KOTLIN_FILES; n += 1) {
		await repo.write(
			`src/main/kotlin/shop/Product${String(n)}.kt`,
			lines('package shop', '', `class Product${String(n)}(val price: Long)`)
		);
	}
	await repo.commit('Add the products');
	await repo.write(
		`src/main/kotlin/shop/Product${String(MANY_KOTLIN_FILES)}.kt`,
		lines(
			'package shop',
			'',
			`class Product${String(MANY_KOTLIN_FILES)}(val price: Long) {`,
			'    fun cheaper(than: Product1): Boolean = price < than.price',
			'}'
		)
	);
}

/** The large shop as a fixture repository, built once per run. */
export const manyKotlinFiles: Fixture = defineFixture('kotlin-many', buildManyKotlinFiles);

/**
 * A Kotlin file renamed, uncommitted, with one line changed (finding
 * references): `Old.kt` becomes `New.kt`, and the line `fun tax(): Money`,
 * which uses `Money` from `Money.kt`, is rewritten to use none.
 */
export async function buildKotlinRenamed(repo: GitRepo): Promise<void> {
	const shop = (tax: string): string =>
		lines(
			'package shop',
			'',
			'fun price(): Money = Money()',
			tax,
			'fun count(): Int = 1',
			'fun name(): String = "shop"'
		);
	await repo.write('src/main/kotlin/shop/Money.kt', lines('package shop', '', 'class Money'));
	await repo.write('src/main/kotlin/shop/Old.kt', shop('fun tax(): Money = Money()'));
	await repo.commit('Add the shop');
	await repo.remove('src/main/kotlin/shop/Old.kt');
	await repo.write('src/main/kotlin/shop/New.kt', shop('fun tax(): Int = 0'));
}

/** The renamed file as a fixture repository, built once per run. */
export const kotlinRenamed: Fixture = defineFixture('kotlin-renamed', buildKotlinRenamed);

/**
 * A Kotlin ledger whose three functions change only in their bodies,
 * uncommitted (commenting on a declaration, DESIGN 8.7): each is Changed, its
 * header unchanged lines, `size()`'s among the lines its hunk shows,
 * `balance()`'s folded away above it, far from its changed line, and
 * `record()`'s over four lines.
 */
export async function buildKotlinBodies(repo: GitRepo): Promise<void> {
	const ledger = (total: string, size: string, record: string): string =>
		lines(
			'package shop',
			'',
			'class Ledger(val entries: List<Long>) {',
			'    fun balance(): Long {',
			'        var sum = 0L',
			'        var count = 0',
			'        var last = 0L',
			'        for (entry in entries) {',
			'            sum += entry',
			'            count += 1',
			'            last = entry',
			'        }',
			total,
			'    }',
			'',
			'    fun size(): Int {',
			'        val seen = entries.size',
			size,
			'    }',
			'',
			'    fun record(',
			'        entry: Long,',
			'        note: String',
			'    ): Ledger {',
			'        val kept = entries + entry',
			record,
			'    }',
			'}'
		);
	await repo.write(
		'src/main/kotlin/shop/Ledger.kt',
		ledger('        return sum', '        return seen', '        return Ledger(kept)')
	);
	await repo.commit('Add the ledger');
	await repo.write(
		'src/main/kotlin/shop/Ledger.kt',
		ledger(
			'        return sum + last',
			'        return seen.coerceAtLeast(0)',
			'        return Ledger(kept.filter { it != 0L })'
		)
	);
}

/** The ledger as a fixture repository, built once per run. */
export const kotlinBodies: Fixture = defineFixture('kotlin-bodies', buildKotlinBodies);
