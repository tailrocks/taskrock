//! A point in time as GitHub writes it, in whole seconds. There is no way to read the clock of
//! this machine: every time that a wait is judged against is a time that GitHub wrote, so a
//! clock that runs ahead or behind cannot start or end a wait.

/// Seconds since 1970-01-01T00:00:00Z.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Timestamp(pub i64);

impl Timestamp {
    /// Read the `Date` header of a response: `Wed, 02 Dec 2026 12:00:00 GMT`. Anything else is
    /// `None`.
    #[must_use]
    pub fn parse_http_date(text: &str) -> Option<Self> {
        const MONTHS: [&str; 12] = [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
        ];
        let (_, rest) = text.trim().split_once(", ")?;
        let [day, month, year, clock, "GMT"] = rest.split(' ').collect::<Vec<_>>()[..] else {
            return None;
        };
        let month = MONTHS.iter().position(|name| *name == month)? + 1;
        Self::parse(&format!("{year}-{month:02}-{day}T{clock}Z"))
    }

    /// Read `YYYY-MM-DDTHH:MM:SS` with optional fractional seconds and the zone `Z`, which is
    /// how the REST API of GitHub writes a time. Anything else is `None`.
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.strip_suffix('Z')?;
        let (date, clock) = text.split_once('T')?;
        let clock = clock.split_once('.').map_or(clock, |(whole, _)| whole);
        let number = |part: &str| -> Option<i64> {
            part.bytes()
                .all(|byte| byte.is_ascii_digit())
                .then(|| part.parse().ok())?
        };
        let [year, month, day] = date.split('-').collect::<Vec<_>>()[..] else {
            return None;
        };
        let [hour, minute, second] = clock.split(':').collect::<Vec<_>>()[..] else {
            return None;
        };
        let (year, month, day) = (number(year)?, number(month)?, number(day)?);
        let (hour, minute, second) = (number(hour)?, number(minute)?, number(second)?);
        let valid = (1..=12).contains(&month)
            && (1..=31).contains(&day)
            && hour < 24
            && minute < 60
            && second < 61;
        valid.then(|| Self(days(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second))
    }

    /// Whole seconds from `earlier` to `self`, 0 when `earlier` is later.
    #[must_use]
    pub fn since(self, earlier: Self) -> u64 {
        u64::try_from(self.0.saturating_sub(earlier.0)).unwrap_or(0)
    }
}

/// Days from 1970-01-01 to a date of the proleptic Gregorian calendar.
fn days(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year.rem_euclid(400);
    let shifted = (month + 9) % 12;
    let of_year = (153 * shifted + 2) / 5 + day - 1;
    let of_day = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_day - 719_468
}

#[cfg(test)]
mod tests;
