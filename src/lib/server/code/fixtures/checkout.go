package checkout

type Money int
type Cents = Money

type Cart[T any] struct {
	Net, Tax Money
	items    []T
}

type Pricer interface {
	Total(rate Money) Money
}

const Zero, One Money = 0, 1
const (
	Standard = 2
	Premium
)
var (
	Subtotal, TaxTotal Money
	Final              Money = One
)

func (c *Cart[T]) Total(rate Money) (total Money) {
	base, _ := c.Net, c.Tax
	if extra := rate; extra > Zero {
		base := base + extra
		total += base
	}
	for i, item := range c.items {
		_, _ = i, item
	}
	for _, base = range []Money{c.Net, c.Tax} {
		total += base
	}
	return total + base
}

func Sum(first Money, rest ...Money) Money {
	var copy = first
	return copy + rest[0]
}
