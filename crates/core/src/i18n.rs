//! The words of the Rust parts in the language they speak (docs/design/languages.md#实现): the Chinese
//! written in the code, or its translation in `locales/<language>.json`, in the web app's format.

use std::borrow::Cow;
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::fmt::{Display, Write};
use std::sync::{LazyLock, RwLock};

use icu_calendar::Gregorian;
use icu_datetime::FixedCalendarDateTimeFormatter;
use icu_datetime::fieldsets::enums::DateFieldSet;
use icu_datetime::fieldsets::{E, MD, YMD};
use icu_datetime::input::Date as Day;
use icu_datetime::pattern::{DateTimePattern, FixedCalendarDateTimeNames, WeekdayNameLength};
use icu_locale_core::Locale;
use icu_plurals::{PluralCategory, PluralOperands, PluralRules};
use writeable::TryWriteable;

use crate::model::{Date, Language};
use crate::repeat::parts;

/// `key`, the Chinese of the code, in the language spoken now, its `{{name}}`s filled in; with a
/// `count`, first, in the form for that many; with a `context`, first, as said there, where the same
/// Chinese is said otherwise elsewhere (i18next's `key_context`).
#[macro_export]
macro_rules! tr {
    ($key:literal, count = $count:expr $(, $name:ident = $value:expr)* $(,)?) => {{
        let count = $count;
        $crate::i18n::fill(
            $crate::i18n::words($crate::i18n::speaking(), $key, None, Some(count.into())),
            &[("count", &count as &dyn ::std::fmt::Display) $(, (stringify!($name), &$value as &dyn ::std::fmt::Display))*],
        )
    }};
    ($key:literal, context = $context:literal $(, $name:ident = $value:expr)* $(,)?) => {
        $crate::i18n::fill(
            $crate::i18n::words($crate::i18n::speaking(), $key, Some($context), None),
            &[$((stringify!($name), &$value as &dyn ::std::fmt::Display)),*],
        )
    };
    ($key:literal $(, $name:ident = $value:expr)* $(,)?) => {
        $crate::i18n::fill(
            $crate::i18n::words($crate::i18n::speaking(), $key, None, None),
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

/// The words of `key` in `language`, in `context`; with `count`, in its plural form there. The key
/// itself, Chinese, where there are none, as on the web.
#[doc(hidden)]
pub fn words(language: Language, key: &'static str, context: Option<&str>, count: Option<PluralOperands>) -> &'static str {
    let Some(translated) = translations(language) else { return key };
    let full = context.map_or(Cow::Borrowed(key), |context| Cow::Owned(format!("{key}_{context}")));
    let found = match count {
        None => translated.get(full.as_ref()),
        Some(count) => {
            let rules = PluralRules::try_new_cardinal(locale(language).into()).expect("compiled in");
            translated.get(&format!("{full}_{}", suffix(rules.category_for(count))))
        }
    };
    found.map_or(key, String::as_str)
}

fn locale(language: Language) -> Locale {
    Locale::try_from_str(language.as_str()).expect("a language code")
}

/// `date`, in the language spoken, as CLDR writes it (docs/design/languages.md#写法): `12月4日`,
/// `Dec 4`; with the year when it isn't `this_year`: `2027年3月15日`, `Mar 15, 2027`.
pub fn date(date: &Date, this_year: u32) -> String {
    let (y, ..) = parts(date);
    let locale = locale(speaking()).into();
    if y == this_year {
        FixedCalendarDateTimeFormatter::try_new(locale, MD::medium()).expect("compiled in").format(&day(date)).to_string()
    } else {
        FixedCalendarDateTimeFormatter::try_new(locale, YMD::medium()).expect("compiled in").format(&day(date)).to_string()
    }
}

/// The day of the week of `date`, in the language spoken: `周五`, `Fri`.
pub fn weekday_of(date: &Date) -> String {
    FixedCalendarDateTimeFormatter::try_new(locale(speaking()).into(), E::short()).expect("compiled in").format(&day(date)).to_string()
}

/// Day `i` of a week from Monday, 0–6, in the language spoken, by the shortest names that tell the
/// days apart: the narrow ones in Chinese, `五`; in English, where two are `T`, the short ones, `Fri`.
pub fn weekday(i: u32) -> String {
    let week = |length, pattern: &str| {
        let mut names = FixedCalendarDateTimeNames::<Gregorian, DateFieldSet>::new_without_number_formatting(locale(speaking()).into());
        names.include_weekday_names(length).expect("compiled in");
        let pattern: DateTimePattern = pattern.parse().expect("a pattern");
        // 2023-01-02 was a Monday.
        (2..9)
            .map(|d| {
                let day = Day::try_new_gregorian(2023, 1, d).expect("a date");
                names.with_pattern_unchecked(&pattern).format(&day).try_write_to_string().expect("its names are loaded").into_owned()
            })
            .collect::<Vec<_>>()
    };
    let narrow = week(WeekdayNameLength::Narrow, "EEEEE");
    let names = if narrow.iter().collect::<HashSet<_>>().len() == 7 { narrow } else { week(WeekdayNameLength::Abbreviated, "E") };
    names[i as usize].clone()
}

fn day(date: &Date) -> Day<Gregorian> {
    let (y, m, d) = parts(date);
    Day::try_new_gregorian(y as i32, m as u8, d as u8).expect("a valid date")
}

/// `s` with its first letter in capitals, to begin a sentence: words that start one in English and
/// sit lower case in another, `today`; Chinese as it is.
pub fn upper_first(s: &str) -> String {
    let mut chars = s.chars();
    chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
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
    fn dates_and_days_as_cldr_writes_them_in_each_language() {
        let (today, later) = (Date::try_from("2026-12-04".to_owned()).unwrap(), Date::try_from("2027-03-15".to_owned()).unwrap());
        let written = || [date(&today, 2026), date(&later, 2026), weekday_of(&today), weekday(0), weekday(4), upper_first("today")];
        assert_eq!(answering_blocking(Language::Zh, written), ["12月4日", "2027年3月15日", "周五", "一", "五", "Today"]);
        assert_eq!(answering_blocking(Language::En, written), ["Dec 4", "Mar 15, 2027", "Fri", "Mon", "Fri", "Today"]);
    }

    #[test]
    fn values_are_put_in_as_they_are() {
        let filled = tr!("已登录，令牌“{{name}}”存在 {{path}}", name = "{{path}}", path = "/tmp/config.json");
        assert_eq!(filled, "已登录，令牌“{{path}}”存在 /tmp/config.json");
    }
}
