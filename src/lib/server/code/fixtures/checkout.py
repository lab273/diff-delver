"""Checking out an order."""
import os
from shop.model import Item, Money as Cash
from .rules import Rule
from decimal import *

MOST: int = 99
opened = 0


@dataclass(frozen=True)
class Line(Base):
    """A line of an order."""

    count: int = 1

    def __init__(self, item, *args, count=1, **options):
        self.item = item

    # How much one more would cost.
    @property
    def next(self, by: int = 1) -> Money:  # at least one
        total = self.count + by
        for i, each in enumerate(self.items):
            total = total + each
        with open(path) as f:
            log(f)
        try:
            pass
        except ValueError as error:
            log(error)
        times = lambda n: n * total
        squares = [x * x for x in range(3)]
        return Money(times(total))


def checkout(cart: Cart, /, *, pick=None) -> Money:
    return sum(line.next() for line in cart.lines)


for name in os.listdir("."):
    print(name)
