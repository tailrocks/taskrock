use toml::Spanned;
use toml::de::{DeString, DeTable, DeValue};

use super::line_at;
use crate::plan::model::{Findings, error};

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

#[derive(Clone, Copy)]
enum Open {
    Engine,
    Snapshot,
    Data,
}

impl Open {
    fn misplaced(self, key: &str, value: &DeValue<'_>) -> bool {
        match key {
            "hold" | "moves" | "seen" | "started_at" | "tracks" | "wave" => true,
            "blocked_by" | "deadline" => !matches!(self, Self::Snapshot),
            "milestone" => !matches!(self, Self::Snapshot) && matches!(value, DeValue::String(_)),
            "parent" | "repo" | "repos" | "owners" | "agent" | "runtime" | "model" | "effort"
            | "review_agent" | "review_runtime" | "review_model" | "review_effort" => {
                matches!(self, Self::Engine)
            }
            _ => false,
        }
    }

    fn below(self, key: &str) -> Option<Self> {
        match (self, key) {
            (Self::Engine, "base" | "observed") => Some(Self::Snapshot),
            (Self::Engine | Self::Data, _) => Some(Self::Data),
            (Self::Snapshot, _) => None,
        }
    }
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
        } else if value.get_ref().is_table() || !Open::Engine.misplaced(name, value.get_ref()) {
            fields.open(&path, value.get_ref(), Open::Engine);
        } else {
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
    fn open(&mut self, path: &str, value: &DeValue<'_>, scope: Open) {
        match value {
            DeValue::Table(table) => {
                for (key, value) in table {
                    let name = key.get_ref().as_ref();
                    let path = format!("{path}.{name}");
                    if scope.misplaced(name, value.get_ref()) {
                        self.misplaced(key, &path);
                    } else if let Some(scope) = scope.below(name) {
                        self.open(&path, value.get_ref(), scope);
                    }
                }
            }
            DeValue::Array(entries) => {
                for entry in entries {
                    self.open(path, entry.get_ref(), scope);
                }
            }
            _ => {}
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
            (Field::Binding, DeValue::Array(entries)) => {
                for entry in entries {
                    self.reference(path, entry);
                    if entry.get_ref().get("repo").is_none() {
                        self.finding(
                            entry.span().start,
                            format_args!("{path} requires a repo for each entry of a list"),
                        );
                    }
                }
            }
            (Field::Bindings, DeValue::Array(entries)) => {
                for entry in entries {
                    self.reference(path, entry);
                }
            }
            (Field::Observations, value @ DeValue::Table(_)) => {
                self.open(path, value, Open::Snapshot);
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

fn scalar(value: &DeValue<'_>) -> bool {
    !matches!(value, DeValue::Table(_) | DeValue::Array(_))
}
