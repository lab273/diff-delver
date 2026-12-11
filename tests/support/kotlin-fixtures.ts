/**
 * A Kotlin shop whose cart takes discounts, uncommitted on top of a commit
 * (J33, Declarations changed): in `Cart.kt`, `total()` takes a discount, a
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
