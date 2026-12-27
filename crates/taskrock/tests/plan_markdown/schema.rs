use super::{TestResult, folder, invalid, item, valid, write};

const SCHEMAS: &str = "
## Schemas

```sql S1 add after press.booklets
CREATE TABLE press.booklets (pages integer NOT NULL);
```

```graphql S2 rename before catalog.Booklet.sheets base=paper-mill/catalog@proof-8/schema.graphql#11
# Printed sheets
type Booklet { sheets: Int! }
```

```graphql S2 rename after catalog.Booklet.pages
# Printed pages
type Booklet { pages: Int! }
```

```json S2 response
{\"pages\":16}
```

```proto S3 change before print.v1.Booklet
message Booklet { int32 pages = 1; bool draft = 2; }
```

```proto S3 change after print.v1.Booklet
message Booklet { int32 pages = 1; reserved 2; reserved \"draft\"; }
```

```graphql S4 remove before catalog.Query.legacyCount
type Query { legacyCount: Int }
```
";

#[test]
fn reads_and_pairs_only_schema_section_fences_with_exact_source() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let body =
        item("A", "Project", "") + "\n## Notes\n```graphql harmless example\npass\n```\n" + SCHEMAS;
    write(root, "items/project.md", &body)?;
    let report = valid(root)?;
    let schemas = report["items"][0]["schemas"]
        .as_array()
        .expect("schema changes");
    assert_eq!(schemas.len(), 4);
    let rename = &schemas[1];
    assert_eq!(rename["action"], "rename");
    assert_eq!(rename["before"]["name"], "catalog.Booklet.sheets");
    assert_eq!(
        rename["before"]["base"],
        "paper-mill/catalog@proof-8/schema.graphql#11"
    );
    assert_eq!(
        rename["after"]["text"],
        "# Printed pages\ntype Booklet { pages: Int! }\n"
    );
    assert_eq!(rename["response"]["text"], "{\"pages\":16}\n");
    let start = body
        .lines()
        .position(|line| line.contains("rename before"))
        .expect("opening fence")
        + 1;
    assert_eq!(rename["before"]["source"]["line"], start);
    assert_eq!(rename["before"]["end_line"], start + 3);
    Ok(())
}

#[test]
fn reports_missing_repeated_contradictory_and_unsupported_schema_parts() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    let before = "```graphql S2 rename before catalog.Booklet.sheets\na\n```\n";
    let after = "```graphql S2 rename after catalog.Booklet.pages\nb\n```\n";
    for (fences, rule) in [
        (before.to_owned(), "schema-pair"),
        (format!("{before}{before}{after}"), "schema-fence"),
        (
            format!("{before}{}", after.replace("rename", "change")),
            "schema-fence",
        ),
        (
            format!("{before}{}", after.replace("pages", "sheets")),
            "schema-pair",
        ),
        (
            format!("{before}{}", after.replace("graphql", "other")),
            "schema-fence",
        ),
        (
            format!(
                "{before}{}",
                after.replace("catalog.Booklet.pages", "pages")
            ),
            "schema-fence",
        ),
        (
            format!("{before}{}", after.replace("pages", "pages base=bad")),
            "schema-fence",
        ),
        (
            format!("{before}{after}```json Missing request\n{{}}\n```\n"),
            "schema-pair",
        ),
        (
            format!("{before}{after}```sql S5 add after press.pages\nno close\n"),
            "schema-fence",
        ),
    ] {
        write(
            root,
            "items/project.md",
            &(item("A", "Project", "") + SCHEMAS),
        )?;
        valid(root)?;
        write(
            root,
            "items/project.md",
            &(item("A", "Project", "") + "\n## Schemas\n" + &fences),
        )?;
        invalid(root, rule)?;
    }
    Ok(())
}

#[test]
fn schema_fences_require_the_schemas_section() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for heading in ["## schemas", "### Schemas", "## Notes"] {
        let body = format!("\n{heading}\n\n```sql S1 change before db.t\nold\n```\n");
        write(
            root,
            "items/project.md",
            &(item("P", "Project", "") + &body),
        )?;
        invalid(root, "schema-section")?;
    }
    Ok(())
}

#[test]
fn schema_pairs_require_nonempty_sides() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for (before, after) in [("", ""), ("old\n", "   \n"), ("", "new\n")] {
        let body = format!(
            "\n## Schemas\n\n```sql S1 change before db.t\n{before}```\n\n```sql S1 change after db.t\n{after}```\n"
        );
        write(
            root,
            "items/project.md",
            &(item("P", "Project", "") + &body),
        )?;
        invalid(root, "schema-fence")?;
    }
    Ok(())
}

#[test]
fn schema_bases_and_scope_accept_the_same_repository_paths() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for repo in [
        "group/sub/project",
        "group",
        "group//project",
        "group/../project",
        "group/sub/",
    ] {
        let base = format!("{repo}@abc123/db.sql#3");
        let body = format!(
            "
## Schemas

```sql S1 add after press.b base={base}
CREATE TABLE press.b (pages integer);
```
"
        );
        write(
            root,
            "items/project.md",
            &(item("P", "Project", &format!("repo = \"{repo}\"")) + &body),
        )?;
        if repo == "group/sub/project" {
            let report = valid(root)?;
            assert_eq!(report["items"][0]["schemas"][0]["after"]["base"], base);
        } else {
            invalid(root, "repo")?;
            invalid(root, "schema-fence")?;
        }
    }
    Ok(())
}
