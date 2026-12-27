use std::collections::BTreeSet;

use toml::Spanned;
use toml::de::{DeString, DeTable, DeValue};

use super::line_at;
use crate::plan::model::{Findings, error};
use crate::plan::validate::repos::{identity, repository};

type Key<'a> = Spanned<DeString<'a>>;

pub(in crate::plan) fn supported(engine: &str) -> bool {
    engine == "github"
}

#[derive(Clone, Copy)]
enum Closed {
    Engine,
    Reference,
    Projection,
}

impl Closed {
    fn field(self, key: &str) -> Option<Field> {
        use Field::{Binding, Bindings, Observations, Scalar, Scalars, Table};
        match (self, key) {
            (Self::Engine, "issue") => Some(Table(Self::Reference)),
            (Self::Engine, "milestone") => Some(Binding),
            (Self::Engine, "pulls") => Some(Bindings),
            (Self::Engine, "base") => Some(Table(Self::Projection)),
            (Self::Engine, "observed") => Some(Observations),
            (Self::Projection, "blocked_by" | "repos") => Some(Scalars),
            (Self::Reference, "id" | "number" | "url" | "repo")
            | (
                Self::Projection,
                "title" | "body" | "description" | "type" | "parent" | "repo" | "milestone"
                | "status" | "deadline" | "agent" | "runtime" | "model" | "effort" | "review_agent"
                | "review_runtime" | "review_model" | "review_effort" | "size" | "project",
            ) => Some(Scalar),
            _ => None,
        }
    }
}

enum Field {
    Table(Closed),
    Binding,
    Bindings,
    Observations,
    Scalar,
    Scalars,
}

fn item_field(name: &str, value: &DeValue<'_>) -> bool {
    match name {
        "milestone" => matches!(value, DeValue::String(_)),
        "blocked_by" | "deadline" | "parent" | "repo" | "repos" | "owners" | "agent"
        | "runtime" | "model" | "effort" | "review_agent" | "review_runtime" | "review_model"
        | "review_effort" => true,
        _ => delivery_field(name),
    }
}

fn delivery_field(name: &str) -> bool {
    matches!(
        name,
        "hold" | "moves" | "seen" | "started_at" | "tracks" | "wave"
    )
}

pub(super) fn check(document: &DeTable<'_>, front: &str, file: &str, out: &mut Findings) {
    let engines = document
        .iter()
        .find(|(key, _)| key.get_ref().as_ref() == "engines")
        .and_then(|(_, value)| value.get_ref().as_table());
    let mut fields = Fields { front, file, out };
    for (key, value) in engines.into_iter().flatten() {
        let name = key.get_ref().as_ref();
        let path = format!("engines.{name}");
        if supported(name) {
            fields.closed(&path, key, value, Field::Table(Closed::Engine));
        } else if let DeValue::Table(table) = value.get_ref() {
            fields.open(&path, table, item_field);
        } else if item_field(name, value.get_ref()) {
            fields.misplaced(key, &path);
        }
    }
}

struct Fields<'a> {
    front: &'a str,
    file: &'a str,
    out: &'a mut Findings,
}

impl Fields<'_> {
    fn open(&mut self, path: &str, table: &DeTable<'_>, misplaced: fn(&str, &DeValue<'_>) -> bool) {
        for (key, value) in table {
            let name = key.get_ref().as_ref();
            if misplaced(name, value.get_ref()) {
                self.misplaced(key, &format!("{path}.{name}"));
            }
        }
    }

    fn table(&mut self, path: &str, table: &DeTable<'_>, shape: Closed) {
        for (key, value) in table {
            let name = key.get_ref().as_ref();
            let path = format!("{path}.{name}");
            if let Some(field) = shape.field(name) {
                self.closed(&path, key, value, field);
            } else {
                self.finding(
                    key.span().start,
                    format_args!("unknown engine field {path}"),
                );
            }
        }
    }

    fn closed(&mut self, path: &str, key: &Key<'_>, value: &Spanned<DeValue<'_>>, field: Field) {
        match (field, value.get_ref()) {
            (Field::Table(shape), DeValue::Table(table)) => self.table(path, table, shape),
            (Field::Binding, DeValue::Table(table)) => {
                self.table(path, table, Closed::Reference);
            }
            (Field::Binding, DeValue::Array(entries)) => self.bindings(path, entries),
            (Field::Bindings, DeValue::Array(entries)) => {
                for entry in entries {
                    self.reference(path, entry);
                }
            }
            (Field::Observations, DeValue::Table(table)) => {
                self.open(path, table, |name, _| delivery_field(name));
            }
            (Field::Scalars, DeValue::Array(entries)) => {
                for entry in entries {
                    if !scalar(entry.get_ref()) {
                        self.finding(
                            entry.span().start,
                            format_args!("{path} requires scalar values"),
                        );
                    }
                }
            }
            (Field::Scalar, value) if scalar(value) => {}
            _ => self.finding(
                key.span().start,
                format_args!("invalid engine field shape for {path}"),
            ),
        }
    }

    fn bindings(&mut self, path: &str, entries: &[Spanned<DeValue<'_>>]) {
        let mut bound = BTreeSet::new();
        for entry in entries {
            self.reference(path, entry);
            let repo = entry.get_ref().get("repo");
            let name = repo.and_then(|repo| repo.get_ref().as_str());
            let Some(name) = name.filter(|name| github(name)) else {
                self.finding(
                    repo.unwrap_or(entry).span().start,
                    format_args!("{path} requires an owner/name repo for each entry of a list"),
                );
                continue;
            };
            if !bound.insert(identity(name)) {
                self.finding(
                    repo.unwrap_or(entry).span().start,
                    format_args!("{path} already has a binding for {name}"),
                );
            }
        }
    }

    fn reference(&mut self, path: &str, entry: &Spanned<DeValue<'_>>) {
        if let DeValue::Table(table) = entry.get_ref() {
            self.table(path, table, Closed::Reference);
        } else {
            self.finding(
                entry.span().start,
                format_args!("{path} requires a table for each reference"),
            );
        }
    }

    fn misplaced(&mut self, key: &Key<'_>, path: &str) {
        self.finding(
            key.span().start,
            format_args!("{path} belongs in item front matter, outside engines"),
        );
    }

    fn finding(&mut self, offset: usize, message: std::fmt::Arguments<'_>) {
        error(
            self.out,
            self.file,
            line_at(self.front, offset) + 1,
            "engine-field",
            message,
        );
    }
}

fn github(repo: &str) -> bool {
    repository(repo).is_some_and(|(_, name)| !name.contains('/'))
}

fn scalar(value: &DeValue<'_>) -> bool {
    !matches!(value, DeValue::Table(_) | DeValue::Array(_))
}
