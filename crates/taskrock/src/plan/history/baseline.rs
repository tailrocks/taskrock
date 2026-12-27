use serde::de::DeserializeOwned;

use crate::draft::parse::front_matter;
use crate::plan::model::{Kind, Move};
use crate::plan::time::{Endpoint, Timestamp};

pub(super) struct Baseline(toml::Table);

pub(super) struct PriorItem {
    pub key: String,
    pub kind: Option<Kind>,
    pub deadline: Option<Endpoint>,
    pub moves: Option<Vec<Move>>,
}

impl Baseline {
    pub(super) fn read(text: &str) -> Option<Self> {
        let (front, _) = front_matter(text).ok()?;
        toml::from_str(front).ok().map(Self)
    }

    pub(super) fn field<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        self.0.get(key)?.clone().try_into().ok()
    }

    pub(super) fn item(&self) -> Option<PriorItem> {
        let deadline = if self.0.contains_key("deadline") {
            self.field::<Timestamp>("deadline").map(Endpoint::Scheduled)
        } else {
            Some(Endpoint::Unscheduled)
        };
        let moves = if self.0.contains_key("moves") {
            self.field("moves")
        } else {
            Some(Vec::new())
        };
        Some(PriorItem {
            key: self.field("key")?,
            kind: self.field("type"),
            deadline,
            moves,
        })
    }
}
