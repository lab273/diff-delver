use std::fmt::{self, Display};
use std::collections::HashMap as Map;
use crate::model::Item;

/// A line of an order.
#[derive(Debug, Clone)]
pub struct Line<T: Item> {
    pub item: T,
    count: u32,
}

pub struct Cents(u64);

pub enum Tier {
    Gold = 10,
    Silver { off: u8 },
}

pub trait Priced: Display {
    fn price(&self) -> Money;

    fn twice(&self) -> Money {
        self.price() * 2
    }
}

impl<T: Item> Line<T> {
    pub const MOST: u32 = 99;

    // How much one more would cost.
    pub fn next(&mut self, by: u32 /* at least one */) -> Result<Money, Oops> {
        let more = self.count + by;
        let (low, high) = (1, more);
        for (i, each) in self.items.iter().enumerate() {
            log!(i, each);
        }
        let times = |n: u32| n * more;
        if let Some(found) = self.find(low) {
            return Ok(found);
        }
        match self.check(high) {
            Ok(money) => Ok(money),
            None => Err(Oops::new(times(more))),
        }
    }
}

impl<T: Item> fmt::Display for Line<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.count)
    }
}

type Lines = Vec<Line<Cents>>;

static OPENED: u32 = 0;

mod rules {
    pub fn check() {}
}

macro_rules! log {
    ($($t:tt)*) => {};
}
