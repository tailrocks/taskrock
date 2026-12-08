use super::canonical_latin;

pub(super) fn collision(
    prefix: &[u8],
    ignored: &[&[u8]],
    ignore_case: bool,
    precompose: bool,
) -> bool {
    prefix.ends_with(b"~")
        && ignored.iter().any(|entry| {
            let entry = entry.strip_suffix(b"/").unwrap_or(entry);
            if ignore_case || precompose {
                canonical_latin(entry, ignore_case)
                    .starts_with(&canonical_latin(prefix, ignore_case))
            } else {
                entry.starts_with(prefix)
            }
        })
}
