//! Tags written in text as `#早上` (docs/design/tags.md#加标签): in what is typed in the quick add bar,
//! and in what is searched for. A twin of apps/web/src/domain/tags.ts; both are checked against
//! fixtures/tags.json.

use std::collections::BTreeMap;

use crate::model::{Tag, TagStyle, Task};

/// How many tasks have a tag, and how many of those are open.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Uses {
    pub all: usize,
    pub open: usize,
}

/// The user's tags (docs/design/tags.md#标签是什么): those on `tasks`, the ones they see, and those
/// `styles` has, the most used first, as `tagsOf` in apps/web/src/domain/tags.ts.
pub fn used<'a>(tasks: impl IntoIterator<Item = &'a Task>, styles: &'a [TagStyle]) -> Vec<(&'a Tag, Uses)> {
    let mut uses: BTreeMap<&Tag, Uses> = styles.iter().map(|s| (&s.name, Uses::default())).collect();
    for t in tasks {
        for g in &t.tags {
            let u = uses.entry(g).or_default();
            u.all += 1;
            u.open += usize::from(t.done_at.is_none());
        }
    }
    let mut used: Vec<_> = uses.into_iter().collect();
    used.sort_by_key(|&(name, u)| (std::cmp::Reverse(u.all), name));
    used
}

/// Whether `c` may not be in a tag, and so ends one written in text (docs/design/tags.md#标点).
pub fn ends_tag(c: char) -> bool {
    c.is_whitespace()
        || c.is_control()
        || c.is_ascii_punctuation() && !matches!(c, '_' | '-')
        || matches!(
            c,
            '\u{3000}'..='\u{303F}'
                | '\u{FF01}'..='\u{FF0F}'
                | '\u{FF1A}'..='\u{FF20}'
                | '\u{FF3B}'..='\u{FF40}'
                | '\u{FF5B}'..='\u{FF65}'
                | '\u{2010}'..='\u{2027}'
                | '\u{B7}'
        )
}

/// `text` without the tags written in it, trimmed, and those tags, each once, in order. A tag goes
/// with the blanks before it, or at the start those after it; a `#` after anything but a blank, or
/// before what is no tag, stays.
pub fn take_tags(text: &str) -> (String, Vec<Tag>) {
    let chars: Vec<char> = text.chars().collect();
    let (mut rest, mut tags) = (String::new(), Vec::new());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace()) {
            let end = (i + 1..chars.len()).find(|&j| ends_tag(chars[j])).unwrap_or(chars.len());
            if let Ok(tag) = Tag::try_from(chars[i + 1..end].iter().collect::<String>()) {
                rest.truncate(rest.trim_end().len());
                if !tags.contains(&tag) {
                    tags.push(tag);
                }
                i = end;
                if rest.is_empty() {
                    while chars.get(i).is_some_and(|c| c.is_whitespace()) {
                        i += 1;
                    }
                }
                continue;
            }
        }
        rest.push(chars[i]);
        i += 1;
    }
    (rest.trim().to_owned(), tags)
}

/// What a search looks for (docs/design/tags.md#搜索): tasks with each of the tags written in it as
/// `#早上`, whose title or description has the rest, any case.
pub struct Query {
    tags: Vec<Tag>,
    text: String,
}

impl Query {
    pub fn new(query: &str) -> Query {
        let (text, tags) = take_tags(query);
        Query { tags, text: text.to_lowercase() }
    }

    pub fn is_empty(&self) -> bool {
        self.tags.is_empty() && self.text.is_empty()
    }

    pub fn finds(&self, t: &Task) -> bool {
        self.tags.iter().all(|g| t.tags.contains(g))
            && (t.title.as_str().to_lowercase().contains(&self.text) || t.description.as_str().to_lowercase().contains(&self.text))
    }
}
