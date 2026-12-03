//! The settings that go with the account, the same on each of the user's devices
//! (docs/ui/settings.md#跟着账号的设置).

use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{DefaultReminders, FolderId, JobText, line};

/// What the user has set: anything not set is the app's default.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Prefs {
    /// The reminders a task gets as it is given a due date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reminders: Option<DefaultReminders>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accent: Option<Accent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub week_start: Option<WeekStart>,
    /// Whether the calendar offers the time grid.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time_grid: Option<bool>,
    /// Whether calendars mark days off and made-up working days.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub holidays: Option<bool>,
    /// Whether calendars write the lunar days and the solar terms, festivals aside (docs/design/repeat.md#农历).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub lunar: Option<bool>,
    /// Whether tasks' marks are drawn in their folder's colour (docs/ui.md#事项的颜色).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub task_colors: Option<bool>,
    /// Whether task rows write how many days are left till they are due, rather than the date
    /// (docs/ui.md#事项行); off by default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub countdown: Option<bool>,
    /// How many of a folder's most recently completed tasks stay in its list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub keep_done: Option<KeepDone>,
    /// The folder the quick add bars put a task in until another is picked, fixed in the settings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub add_to: Option<AddTo>,
    /// The shared folders whose tasks are on the user's calendars only if they are theirs to do
    /// (docs/design/sharing.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub calendar_only_mine: Option<Vec<FolderId>>,
    /// The requests a tidying can be started with, picked by name (docs/ai.md#整理文件夹).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tidy_prompts: Option<TidyPrompts>,
    /// Where the device last opened is, for email reminders to come on time (docs/design/email.md#什么时候发).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time_zone: Option<TimeZone>,
}

impl Prefs {
    /// The user's quick instructions, or until they change them, the one the app comes with.
    pub fn tidy_prompts(&self) -> &[TidyPrompt] {
        static BUILT_IN: LazyLock<TidyPrompts> =
            LazyLock::new(|| serde_json::from_str(include_str!("tidy-prompts.json")).expect("the built-in ones are valid"));
        &self.tidy_prompts.as_ref().unwrap_or(&BUILT_IN).0
    }
}

text_enum!(
    /// An accent from the presets (docs/ui.md#颜色).
    AccentPreset { Emerald = "emerald", Lime = "lime", Cyan = "cyan", Blue = "blue", Indigo = "indigo", Purple = "purple", Pink = "pink", Gray = "gray" }
);

/// The day the calendars' weeks start on (docs/ui/calendar.md): how they are laid out, not what a week is
/// in repeats and dates written out, which start on Monday everywhere.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum WeekStart {
    Monday,
    Sunday,
}

/// The accent colour: a preset by its name, or one of the user's own, `#rrggbb`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(export, type = "string")]
pub enum Accent {
    Preset(AccentPreset),
    Own([u8; 3]),
}

impl TryFrom<String> for Accent {
    type Error = String;

    fn try_from(s: String) -> Result<Self, String> {
        if let Some(hex) = s.strip_prefix('#').filter(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit())) {
            let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex digits");
            return Ok(Self::Own([byte(0), byte(2), byte(4)]));
        }
        AccentPreset::ALL
            .iter()
            .find(|p| p.as_str() == s)
            .map(|&p| Self::Preset(p))
            .ok_or_else(|| "主题色要是预设的一种，或者 # 加六位十六进制数".into())
    }
}

impl From<Accent> for String {
    fn from(a: Accent) -> String {
        match a {
            Accent::Preset(p) => p.as_str().to_owned(),
            Accent::Own([r, g, b]) => format!("#{r:02x}{g:02x}{b:02x}"),
        }
    }
}

/// How many recently completed tasks stay in a folder's list: 0–20.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "u8", into = "u8")]
#[ts(export, type = "number")]
pub struct KeepDone(u8);

impl TryFrom<u8> for KeepDone {
    type Error = &'static str;

    fn try_from(n: u8) -> Result<Self, Self::Error> {
        if n <= 20 { Ok(KeepDone(n)) } else { Err("保留最近完成的事项最多 20 项") }
    }
}

impl From<KeepDone> for u8 {
    fn from(k: KeepDone) -> u8 {
        k.0
    }
}

/// The folder fixed for the quick add bars; `null` is the root.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct AddTo {
    pub folder: Option<FolderId>,
}

text_type!(
    /// A time zone's name in the IANA database, such as `Asia/Shanghai`, as devices give it.
    TimeZone,
    |s| {
        if !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"/_+-".contains(&b)) {
            Ok(s)
        } else {
            Err(format!("时区“{s}”不是 IANA 时区名"))
        }
    }
);
text_type!(
    /// A quick instruction's name, on its chip.
    PromptName,
    |s| line(s, "名字", 20)
);
text_type!(
    /// What a quick instruction puts in the request: as a tidying's request may be, but not empty.
    PromptText,
    |s| if s.trim().is_empty() { Err("内容不能为空".into()) } else { JobText::try_from(s).map(String::from) }
);

/// A request for a tidying kept to be put in by its name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TidyPrompt {
    pub name: PromptName,
    pub text: PromptText,
}

const MAX_TIDY_PROMPTS: usize = 50;

/// The user's quick instructions, in the order shown; none at all once they have deleted each.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "Vec<TidyPrompt>")]
#[ts(export)]
pub struct TidyPrompts(Vec<TidyPrompt>);

impl TryFrom<Vec<TidyPrompt>> for TidyPrompts {
    type Error = String;

    fn try_from(v: Vec<TidyPrompt>) -> Result<Self, String> {
        if v.len() > MAX_TIDY_PROMPTS { Err(format!("快捷指令最多 {MAX_TIDY_PROMPTS} 条")) } else { Ok(Self(v)) }
    }
}
