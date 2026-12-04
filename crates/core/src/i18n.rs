//! The words of the Rust parts in the language they speak (docs/design/languages.md#实现): the Chinese
//! written in the code, or its translation in `locales/<language>.json`, in the web app's format.

use std::cell::Cell;
use std::collections::HashMap;
use std::fmt::{Display, Write};
use std::sync::{LazyLock, RwLock};

use icu_locale_core::Locale;
use icu_plurals::{PluralCategory, PluralOperands, PluralRules};

use crate::model::Language;

/// `key`, the Chinese of the code, in the language spoken now, its `{{name}}`s filled in; with a
/// `count`, first, in the form for that many.
#[macro_export]
macro_rules! tr {
    ($key:literal, count = $count:expr $(, $name:ident = $value:expr)* $(,)?) => {{
        let count = $count;
        $crate::i18n::fill(
            $crate::i18n::words($crate::i18n::speaking(), $key, Some(count.into())),
            &[("count", &count as &dyn ::std::fmt::Display) $(, (stringify!($name), &$value as &dyn ::std::fmt::Display))*],
        )
    }};
    ($key:literal $(, $name:ident = $value:expr)* $(,)?) => {
        $crate::i18n::fill(
            $crate::i18n::words($crate::i18n::speaking(), $key, None),
            &[$((stringify!($name), &$value as &dyn ::std::fmt::Display)),*],
        )
    };
}

tokio::task_local! {
    /// The language of the request being answered: the one it asks for, then its account's once known.
    static ANSWERING: Cell<Language>;
}

static PROCESS: RwLock<Language> = RwLock::new(Language::Zh);

/// The language to write in now: the request's, else the process's.
pub fn speaking() -> Language {
    answered().unwrap_or_else(|| *PROCESS.read().expect("never held across a panic"))
}

/// The language of the request being answered, if any.
pub fn answered() -> Option<Language> {
    ANSWERING.try_with(Cell::get).ok()
}

/// Makes `language` the process's: an app's, as it tells its native part, or the command line's system's.
pub fn speak(language: Language) {
    *PROCESS.write().expect("never held across a panic") = language;
}

/// The system's language, as `LC_ALL`, `LC_MESSAGES` and `LANG` give it, for a command line
/// (docs/design/languages.md#翻译哪些): one there are words in, else English.
pub fn system() -> Language {
    let locale = ["LC_ALL", "LC_MESSAGES", "LANG"].into_iter().find_map(|name| std::env::var(name).ok().filter(|v| !v.is_empty()));
    let code = locale.as_deref().unwrap_or_default().split(['_', '-', '.', '@']).next().unwrap_or_default();
    language(code).unwrap_or(Language::En)
}

/// The language of `code`, as `Language::as_str` writes it.
pub fn language(code: &str) -> Option<Language> {
    Language::ALL.iter().copied().find(|l| l.as_str() == code)
}

/// Answers a request, `answer`, in `language`, or as `answer_in` says within it.
pub async fn answering<F: Future>(language: Language, answer: F) -> F::Output {
    ANSWERING.scope(Cell::new(language), answer).await
}

/// `answering` for the part of a request done on a blocking thread, which the request's language
/// doesn't reach by itself.
pub fn answering_blocking<T>(language: Language, answer: impl FnOnce() -> T) -> T {
    ANSWERING.sync_scope(Cell::new(language), answer)
}

/// Answers the request being answered in `language` from here on.
pub fn answer_in(language: Language) {
    ANSWERING.with(|answering| answering.set(language));
}

/// The words of `key` in `language`; with `count`, in its plural form there. The key itself, Chinese,
/// where there are none, as on the web.
#[doc(hidden)]
pub fn words(language: Language, key: &'static str, count: Option<PluralOperands>) -> &'static str {
    let Some(translated) = translations(language) else { return key };
    let found = match count {
        None => translated.get(key),
        Some(count) => {
            let rules = PluralRules::try_new_cardinal(Locale::try_from_str(language.as_str()).expect("a language code").into())
                .expect("compiled in");
            translated.get(&format!("{key}_{}", suffix(rules.category_for(count))))
        }
    };
    found.map_or(key, String::as_str)
}

fn translations(language: Language) -> Option<&'static HashMap<String, String>> {
    fn parse(json: &str) -> HashMap<String, String> {
        serde_json::from_str(json).expect("checked by pnpm check")
    }
    static EN: LazyLock<HashMap<String, String>> = LazyLock::new(|| parse(include_str!("../locales/en.json")));
    match language {
        Language::Zh => None,
        Language::En => Some(&EN),
    }
}

/// The ending of a plural form's key, as i18next writes it.
fn suffix(category: PluralCategory) -> &'static str {
    match category {
        PluralCategory::Zero => "zero",
        PluralCategory::One => "one",
        PluralCategory::Two => "two",
        PluralCategory::Few => "few",
        PluralCategory::Many => "many",
        PluralCategory::Other => "other",
    }
}

/// `words` with each `{{name}}` of `values` put in; a value put in isn't read for names again.
#[doc(hidden)]
pub fn fill(words: &str, values: &[(&str, &dyn Display)]) -> String {
    let mut parts = words.split("{{");
    let mut filled = parts.next().expect("split yields one part at least").to_owned();
    for part in parts {
        let named = part.split_once("}}").and_then(|(name, after)| Some((values.iter().find(|(n, _)| *n == name)?.1, after)));
        match named {
            Some((value, after)) => write!(filled, "{value}{after}").expect("writing to a String"),
            None => filled.extend(["{{", part]),
        }
    }
    filled
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn in_the_language_of_the_request_with_its_plural_forms() {
        let shown = |count: usize| tr!("最多可放 {{count}} 个桌面小组件", count = count);
        assert_eq!(shown(6), "最多可放 6 个桌面小组件");
        let english = answering(Language::En, async { (shown(1), shown(6), tr!("没有这句的译文 {{name}}", name = "x")) }).await;
        assert_eq!(english, ("Up to 1 desktop widget".into(), "Up to 6 desktop widgets".into(), "没有这句的译文 x".into()));
    }

    #[test]
    fn values_are_put_in_as_they_are() {
        let filled = tr!("已登录，令牌“{{name}}”存在 {{path}}", name = "{{path}}", path = "/tmp/config.json");
        assert_eq!(filled, "已登录，令牌“{{path}}”存在 /tmp/config.json");
    }
}
