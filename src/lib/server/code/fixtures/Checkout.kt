@file:JvmName("Checkout")
package shop.checkout

import kotlin.math.max
import shop.model.*

/** A line of an order. */
@Serializable
data class Line(val item: Item, val count: Int) : Priced, Comparable<Line> {
    override val price: Money get() = item.price * count

    override fun compareTo(other: Line): Int = price.compareTo(other.price)

    // How much one more would cost.
    fun next(by: Int = 1 /* at least one */): Money {
        val more = count + by
        fun times(n: Int) = item.price * n
        return times(more)
    }

    companion object {
        const val MOST = 99
        fun of(item: Item) = Line(item, 1)
    }

    constructor(item: Item) : this(item, 1)
}

sealed interface Discount {
    fun apply(money: Money): Money
}

fun interface Rule { fun check(cart: Cart): Boolean }

enum class Tier(val percent: Int) {
    GOLD(10), SILVER(5);

    fun off(money: Money) = money * percent / 100
}

object Checkout {
    var opened = 0
        private set

    val rules: List<Rule> by lazy { listOf() }
}

typealias Lines = List<Line>

annotation class Audited

@JvmInline
value class Cents(val value: Long)

context(log: Logger)
suspend inline fun <reified T : Priced> List<T>.total(noinline pick: (T) -> Money = { it.price }): Money where T : Comparable<T> =
    fold(Money.ZERO) { sum, each -> sum + pick(each) }

val <T> List<T>.second: T get() = this[max(1, 0)]
