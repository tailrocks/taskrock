use std::collections::BTreeMap;

use serde::de::DeserializeOwned;

use crate::draft::parse::{front_matter, valid_name};
use crate::plan::model::{Findings, Item, Kind, Move, Source, WarningRule, warning};
use crate::plan::time::{Endpoint, Timestamp};

pub(super) struct Baseline<'a> {
    revision: &'a str,
    pub out: &'a mut Findings,
    pub incomplete: bool,
}

pub(super) struct PriorItem<'a> {
    pub file: &'a str,
    pub kind: Option<Kind>,
    pub deadline: Option<Endpoint>,
    pub moves: Option<Vec<Move>>,
    tracks: Result<Option<String>, ()>,
}

pub(super) type PriorItems<'a> = BTreeMap<String, Option<PriorItem<'a>>>;

impl PriorItem<'_> {
    pub(super) fn same_source(&self, item: &Item) -> bool {
        self.tracks.as_ref() == Ok(&item.head.tracks)
    }

    /// The key of the item that supplied the date of `key`.
    pub(super) fn source<'a>(&'a self, key: &'a str) -> &'a str {
        match &self.tracks {
            Ok(Some(task)) => task,
            _ => key,
        }
    }
}

impl<'a> Baseline<'a> {
    pub(super) fn new(revision: &'a str, out: &'a mut Findings) -> Self {
        Self {
            revision,
            out,
            incomplete: false,
        }
    }

    pub(super) fn skip(&mut self, file: &str, reason: impl std::fmt::Display) {
        self.incomplete = true;
        warning(
            self.out,
            &Source::new(file, 1),
            WarningRule::HistoryRead,
            format_args!("baseline {}: {reason}", self.revision),
        );
    }

    pub(super) fn read(&mut self, file: &str, text: Result<&str, &str>) -> Option<toml::Table> {
        let table = text
            .and_then(|text| front_matter(text).map(|(front, _)| front))
            .and_then(|front| {
                toml::from_str(front).map_err(|_| "cannot decode the old front matter")
            });
        match table {
            Ok(table) => Some(table),
            Err(reason) => {
                self.skip(file, reason);
                None
            }
        }
    }

    pub(super) fn field<T: DeserializeOwned>(
        &mut self,
        file: &str,
        head: &toml::Table,
        key: &str,
    ) -> Result<Option<T>, ()> {
        head.get(key)
            .cloned()
            .map(toml::Value::try_into)
            .transpose()
            .map_err(|_| self.skip(file, format_args!("cannot decode old {key}")))
    }

    pub(super) fn item<'file>(
        &mut self,
        file: &'file str,
        head: &toml::Table,
    ) -> Option<(String, PriorItem<'file>)> {
        let Some(key) = self
            .field::<String>(file, head, "key")
            .ok()?
            .filter(|key| valid_name(key))
        else {
            self.skip(file, "the old item has no valid key");
            return None;
        };
        let kind = match self.field(file, head, "type") {
            Ok(Some(kind)) => Some(kind),
            Ok(None) => {
                self.skip(file, "the old item has no type");
                None
            }
            Err(()) => None,
        };
        let item = PriorItem {
            file,
            kind,
            deadline: self
                .field::<Timestamp>(file, head, "deadline")
                .ok()
                .map(|date| date.map_or(Endpoint::Unscheduled, Endpoint::Scheduled)),
            moves: self
                .field(file, head, "moves")
                .ok()
                .map(Option::unwrap_or_default),
            tracks: self.field(file, head, "tracks"),
        };
        Some((key, item))
    }

    pub(super) fn effective<'items, 'file>(
        &mut self,
        item: &'items PriorItem<'file>,
        items: &'items PriorItems<'file>,
    ) -> Option<&'items PriorItem<'file>> {
        let Some(target) = item.tracks.as_ref().ok()?.as_deref() else {
            return Some(item);
        };
        let tracked = items.get(target).and_then(Option::as_ref);
        if item.kind != Some(Kind::Milestone)
            || tracked.is_none_or(|task| task.kind != Some(Kind::Task))
        {
            self.skip(
                item.file,
                format_args!("cannot resolve old tracked task {target}"),
            );
            return None;
        }
        tracked
    }

    pub(super) fn insert<'file>(
        &mut self,
        items: &mut PriorItems<'file>,
        key: String,
        item: PriorItem<'file>,
    ) {
        use std::collections::btree_map::Entry;
        match items.entry(key) {
            Entry::Vacant(entry) => {
                entry.insert(Some(item));
            }
            Entry::Occupied(mut entry) => {
                if let Some(first) = entry.get_mut().take() {
                    self.skip(
                        first.file,
                        format_args!("duplicate old key {}", entry.key()),
                    );
                }
                self.skip(item.file, format_args!("duplicate old key {}", entry.key()));
            }
        }
    }
}
