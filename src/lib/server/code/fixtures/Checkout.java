package shop.checkout;

import java.util.List;
import static java.lang.Math.max;
import shop.model.*;

/** A line of an order. */
@Audited
public final class Line<T extends Item> extends Base implements Priced {
    private static final int MOST = 99, LEAST = 1;
    private final List<T> items = List.of();

    public Line(List<T> items) {
        this.items = items;
    }

    // How much one more would cost.
    @Override
    public Money next(int by /* at least one */) throws Oops {
        int more = items.size() + by;
        for (T item : items) {
            log(item);
        }
        try (Reader in = open()) {
            read(in);
        } catch (IOException | Oops e) {
            log(e);
        }
        Function<Integer, Integer> times = n -> n * more;
        return price(times.apply(max(more, 1)));
    }

    abstract void close();

    interface Discount {
        Money apply(Money money);
    }

    enum Tier {
        GOLD(10),
        SILVER(5) {
            int off() { return 1; }
        };

        final int percent;

        Tier(int percent) { this.percent = percent; }
    }

    record Cents(long value, String... notes) implements Priced {
        Cents {
            assert value >= 0;
        }
    }

    @interface Audited {
        String value() default "";
    }
}
