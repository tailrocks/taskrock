use toml::Spanned;
use toml::de::{DeString, DeTable, DeValue};

use super::line_at;
use crate::plan::model::{Findings, error};

type Key<'a> = Spanned<DeString<'a>>;

#[derive(Clone, Copy)]
enum Table {
    Namespace,
    Engine,
    Reference,
    Projection,
}

impl Table {
    fn field(self, key: &str) -> Option<Field> {
        use Field::{Binding, Bindings, Scalar, Scalars, Subtable};
        match (self, key) {
            (Self::Namespace, _) => Some(Subtable(Self::Engine)),
            (Self::Engine, "issue") => Some(Subtable(Self::Reference)),
            (Self::Engine, "milestone") => Some(Binding),
            (Self::Engine, "pulls") => Some(Bindings),
            (Self::Engine, "base") => Some(Subtable(Self::Projection)),
            (Self::Reference, "id" | "number" | "url" | "repo") => Some(Scalar),
            (Self::Projection, "blocked_by" | "repos") => Some(Scalars),
            (
                Self::Projection,
                "title" | "body" | "type" | "parent" | "repo" | "milestone" | "status" | "deadline"
                | "agent" | "runtime" | "model" | "effort" | "review_agent" | "review_runtime"
                | "review_model" | "review_effort" | "size" | "project",
            ) => Some(Scalar),
            _ => None,
        }
    }
}

enum Field {
    Subtable(Table),
    Binding,
    Bindings,
    Scalar,
    Scalars,
}

pub(super) fn check(document: &DeTable<'_>, front: &str, file: &str, out: &mut Findings) {
    if let Some((key, value)) = document
        .iter()
        .find(|(key, _)| key.get_ref().as_ref() == "engines")
    {
        let mut fields = Fields { front, file, out };
        fields.value("engines", key, value, Field::Subtable(Table::Namespace));
    }
}

struct Fields<'a> {
    front: &'a str,
    file: &'a str,
    out: &'a mut Findings,
}

impl Fields<'_> {
    fn table(&mut self, path: &str, table: &DeTable<'_>, shape: Table) {
        for (key, value) in table {
            let name = key.get_ref().as_ref();
            let path = format!("{path}.{name}");
            if let Some(field) = shape.field(name) {
                self.value(&path, key, value, field);
            } else {
                self.finding(
                    key.span().start,
                    format_args!("unknown engine field {path}"),
                );
            }
        }
    }

    fn value(&mut self, path: &str, key: &Key<'_>, value: &Spanned<DeValue<'_>>, field: Field) {
        match (field, value.get_ref()) {
            (Field::Subtable(shape), DeValue::Table(table)) => self.table(path, table, shape),
            (Field::Binding, DeValue::Table(table)) => self.table(path, table, Table::Reference),
            (Field::Binding | Field::Bindings, DeValue::Array(entries)) => {
                for entry in entries {
                    if let DeValue::Table(table) = entry.get_ref() {
                        self.table(path, table, Table::Reference);
                    } else {
                        self.finding(
                            entry.span().start,
                            format_args!("{path} requires a table for each reference"),
                        );
                    }
                }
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
