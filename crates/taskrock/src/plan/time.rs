use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize, Serializer};
use toml::value::{Date, Datetime, Offset};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub(super) struct Timestamp {
    text: String,
    nanos: i128,
}

impl Timestamp {
    pub(super) fn nanos(&self) -> i128 {
        self.nanos
    }
}

impl Serialize for Timestamp {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.text)
    }
}

impl TryFrom<String> for Timestamp {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        let invalid = "expected a quoted RFC 3339 timestamp with an offset";
        if !matches!(text.as_bytes().get(10), Some(b'T' | b't'))
            || text.as_bytes().get(16) != Some(&b':')
        {
            return Err(invalid);
        }
        let Datetime {
            date: Some(date),
            time: Some(time),
            offset: Some(offset),
        } = text.parse::<Datetime>().map_err(|_| invalid)?
        else {
            return Err(invalid);
        };
        if !valid_date(date) {
            return Err("timestamp has an invalid calendar date");
        }
        let second = time.second.ok_or(invalid)?;
        let offset_minutes = match offset {
            Offset::Z => 0,
            Offset::Custom { minutes } => i64::from(minutes),
        };
        let seconds = days_from_epoch(date) * 86_400
            + i64::from(time.hour) * 3600
            + i64::from(time.minute) * 60
            + i64::from(second)
            - offset_minutes * 60;
        let nanos =
            i128::from(seconds) * 1_000_000_000 + i128::from(time.nanosecond.unwrap_or_default());
        Ok(Self { text, nanos })
    }
}

fn valid_date(date: Date) -> bool {
    let leap = date.year.is_multiple_of(4)
        && (!date.year.is_multiple_of(100) || date.year.is_multiple_of(400));
    let length = match date.month {
        2 => 28 + u8::from(leap),
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    (1..=length).contains(&date.day)
}

fn days_from_epoch(date: Date) -> i64 {
    let year = i64::from(date.year) - i64::from(date.month <= 2);
    let month = i64::from(date.month);
    let march_month = if month > 2 { month - 3 } else { month + 9 };
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let day_of_year = (153 * march_month + 2) / 5 + i64::from(date.day) - 1;
    era * 146_097 + year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year - 719_468
}

pub(super) fn nanos(now: SystemTime) -> i128 {
    match now.duration_since(UNIX_EPOCH) {
        Ok(duration) => {
            i128::from(duration.as_secs()) * 1_000_000_000 + i128::from(duration.subsec_nanos())
        }
        Err(error) => {
            let duration = error.duration();
            -(i128::from(duration.as_secs()) * 1_000_000_000 + i128::from(duration.subsec_nanos()))
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "String")]
pub(super) enum Endpoint {
    Unscheduled,
    Scheduled(Timestamp),
}

impl Endpoint {
    pub(super) fn nanos(&self) -> Option<i128> {
        match self {
            Self::Unscheduled => None,
            Self::Scheduled(time) => Some(time.nanos()),
        }
    }
}

impl Serialize for Endpoint {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Unscheduled => serializer.serialize_str("unscheduled"),
            Self::Scheduled(time) => time.serialize(serializer),
        }
    }
}

impl TryFrom<String> for Endpoint {
    type Error = &'static str;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        if text == "unscheduled" {
            Ok(Self::Unscheduled)
        } else {
            Timestamp::try_from(text).map(Self::Scheduled)
        }
    }
}
