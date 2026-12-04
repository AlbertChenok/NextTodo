//! Tags taken from text as `fixtures/tags.json` has it; the web app checks the same.

use nexttodo_core::tags::take_tags;
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    name: String,
    text: String,
    rest: String,
    tags: Vec<String>,
}

#[test]
fn tags_are_taken_from_text_as_the_fixtures_say() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/tags.json")).unwrap();
    for c in cases {
        let (rest, tags) = take_tags(&c.text);
        let tags: Vec<String> = tags.into_iter().map(String::from).collect();
        assert_eq!((rest, tags), (c.rest, c.tags), "{}", c.name);
    }
}
