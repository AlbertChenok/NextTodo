//! The settings that go with the account, the same on each of the user's devices
//! (docs/ui/settings.md#跟着账号的设置).

use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{DefaultReminders, FolderColor, FolderId, JobText, Tag, line};
use crate::holidays::Region;
use crate::{i18n, tr};

/// What the user has set: anything not set is the app's default.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Prefs {
    /// The interface's language (docs/design/languages.md#用哪种); each device's system's unless set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub language: Option<Language>,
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
    /// Whose days off calendars mark while `holidays` is on (docs/design/repeat.md#其他地区); mainland
    /// China's unless set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub holiday_region: Option<Region>,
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
    /// Where a task made with no place given goes in its folder's list (docs/ui/settings.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub new_tasks: Option<NewTasks>,
    /// The folders whose tasks, those in their subfolders too, are not in “接下来” unless picked from within
    /// (docs/design.md#接下来).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub hidden_from_next: Option<Vec<FolderId>>,
    /// The shared folders whose tasks are on the user's calendars only if they are theirs to do
    /// (docs/design/sharing.md).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub calendar_only_mine: Option<Vec<FolderId>>,
    /// The requests a tidying can be started with, picked by name (docs/ai.md#整理文件夹).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tidy_prompts: Option<TidyPrompts>,
    /// What becomes of the pictures the model saw once a request is organized (docs/ai.md#附件).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ai_pictures: Option<AiPictures>,
    /// The user's colours and marks for tags (docs/design/tags.md#颜色和日历标记).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tag_styles: Option<TagStyles>,
    /// The filters kept to be picked by name (docs/design/tags.md#保存的筛选).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub filters: Option<Filters>,
    /// Where the device last opened is, for email reminders to come on time (docs/design/email.md#什么时候发).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time_zone: Option<TimeZone>,
    /// The language the system of the device opened last has, for what the server writes while
    /// `language` follows the systems (docs/design/languages.md#用哪种).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub system_language: Option<Language>,
}

impl Prefs {
    /// These, with what a change from `before` to `after` did to the tag styles and kept filters put back,
    /// one by one where still as it left them (docs/design/tags.md#颜色和日历标记); as undoing renaming or
    /// deleting a tag has it.
    pub fn put_back(&self, before: &Prefs, after: &Prefs) -> Result<Prefs, String> {
        let styles = |p: &Prefs| p.tag_styles.as_ref().map_or(Vec::new(), |s| s.0.clone());
        let filters = |p: &Prefs| p.filters.as_ref().map_or(Vec::new(), |f| f.0.clone());
        let back_styles = put_back(styles(self), &styles(before), &styles(after), |s| s.name.clone());
        let back_filters = put_back(filters(self), &filters(before), &filters(after), |f| f.name.clone());
        Ok(Prefs {
            tag_styles: if back_styles == styles(self) { self.tag_styles.clone() } else { Some(back_styles.try_into()?) },
            filters: if back_filters == filters(self) { self.filters.clone() } else { Some(back_filters.try_into()?) },
            ..self.clone()
        })
    }

    /// Whose days off a 每个法定工作日 set now goes by (docs/design/repeat.md#其他地区).
    pub fn region(&self) -> Region {
        self.holiday_region.unwrap_or(Region::CHINA)
    }

    /// Whose days off calendars mark, unless they mark none.
    pub fn marked_region(&self) -> Option<Region> {
        (self.holidays != Some(false)).then(|| self.region())
    }

    /// The user's quick instructions, or until they change them, the one the app comes with, in the
    /// language spoken.
    pub fn tidy_prompts(&self) -> &[TidyPrompt] {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct BuiltIn {
            zh: TidyPrompts,
            en: TidyPrompts,
        }
        static BUILT_IN: LazyLock<BuiltIn> =
            LazyLock::new(|| serde_json::from_str(include_str!("tidy-prompts.json")).expect("the built-in ones are valid"));
        let built_in = match i18n::speaking() {
            Language::Zh => &BUILT_IN.zh,
            Language::En => &BUILT_IN.en,
        };
        &self.tidy_prompts.as_ref().unwrap_or(built_in).0
    }
}

text_enum!(
    /// An accent from the presets (docs/ui.md#颜色).
    AccentPreset { Emerald = "emerald", Lime = "lime", Cyan = "cyan", Blue = "blue", Indigo = "indigo", Purple = "purple", Pink = "pink", Gray = "gray" }
);

text_enum!(
    /// A language the interface is written in (docs/design/languages.md).
    Language { Zh = "zh", En = "en" }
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

/// What becomes of the pictures the model saw once a request is organized: put with the tasks like
/// the other attachments, deleted, or put only where the model says, the others deleted.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum AiPictures {
    Keep,
    Drop,
    #[default]
    Auto,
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
            .ok_or_else(|| tr!("主题色要是预设的一种，或者 # 加六位十六进制数"))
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
    type Error = String;

    fn try_from(n: u8) -> Result<Self, Self::Error> {
        if n <= 20 { Ok(KeepDone(n)) } else { Err(tr!("保留最近完成的事项最多 20 项")) }
    }
}

impl From<KeepDone> for u8 {
    fn from(k: KeepDone) -> u8 {
        k.0
    }
}

/// Where new tasks go: before the others in their folder, or after them.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum NewTasks {
    #[default]
    Top,
    Bottom,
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
            Err(tr!("时区“{{s}}”不是 IANA 时区名", s = s))
        }
    }
);
text_type!(
    /// A quick instruction's name, on its chip.
    PromptName,
    |s| line(s, || tr!("名字"), 20)
);
text_type!(
    /// What a quick instruction puts in the request: as a tidying's request may be, but not empty.
    PromptText,
    |s| if s.trim().is_empty() { Err(tr!("内容不能为空")) } else { JobText::try_from(s).map(String::from) }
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
        if v.len() > MAX_TIDY_PROMPTS {
            Err(tr!("快捷指令最多 {{MAX_TIDY_PROMPTS}} 条", MAX_TIDY_PROMPTS = MAX_TIDY_PROMPTS))
        } else {
            Ok(Self(v))
        }
    }
}

/// How the user shows a tag: in which of their groups, in a colour, whether the days its tasks are due on
/// are marked on the month calendar, and whether its tasks are due in so many days rather than on a date
/// (docs/design/tags.md#颜色和日历标记); where it is among them, the order of the tags.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct TagStyle {
    pub name: Tag,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub group: Option<TagGroup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub color: Option<FolderColor>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub mark: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub countdown: bool,
}

impl TagStyle {
    fn bare(name: &Tag) -> TagStyle {
        TagStyle { name: name.clone(), group: None, color: None, mark: false, countdown: false }
    }
}

text_type!(
    /// A group of the user's tags (docs/design/tags.md#分组和顺序).
    TagGroup,
    |s| line(s, || tr!("分组名"), 20)
);

/// Where a tag goes among the others: just before one, into its group, or last in a group.
pub enum TagPlace {
    Before(Tag),
    Last(Option<TagGroup>),
}

const MAX_TAG_STYLES: usize = 200;

/// The tags the user has styled, each once.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "Vec<TagStyle>")]
#[ts(export)]
pub struct TagStyles(Vec<TagStyle>);

impl TagStyles {
    pub fn get(&self) -> &[TagStyle] {
        &self.0
    }

    /// As they are once tag `from` is renamed `to`, or with none deleted: its style goes to the new
    /// name where it was, unless that has a group, a colour or a mark of its own
    /// (docs/design/tags.md#颜色和日历标记).
    pub fn renamed(&self, from: &Tag, to: Option<&Tag>) -> TagStyles {
        let own = |s: &TagStyle| s.group.is_some() || s.color.is_some() || s.mark || s.countdown;
        let to = to.filter(|to| self.0.iter().any(|s| s.name == *from) && !self.0.iter().any(|s| s.name == **to && own(s)));
        let kept = self.0.iter().filter_map(|s| {
            if s.name == *from {
                to.map(|to| TagStyle { name: to.clone(), ..s.clone() })
            } else if Some(&s.name) == to {
                None
            } else {
                Some(s.clone())
            }
        });
        TagStyles(kept.collect())
    }

    /// With tag `name` in the colour `color` gives, marked and counting down as `mark` and `countdown` say,
    /// where given; kept with none of them too, as a tag made before any task has it
    /// (docs/design/tags.md#标签是什么).
    pub fn styled(
        &self,
        name: &Tag,
        color: Option<Option<FolderColor>>,
        mark: Option<bool>,
        countdown: Option<bool>,
    ) -> Result<TagStyles, String> {
        let was = self.0.iter().find(|s| s.name == *name);
        let style = TagStyle {
            name: name.clone(),
            group: was.and_then(|s| s.group.clone()),
            color: color.unwrap_or_else(|| was.and_then(|s| s.color)),
            mark: mark.unwrap_or_else(|| was.is_some_and(|s| s.mark)),
            countdown: countdown.unwrap_or_else(|| was.is_some_and(|s| s.countdown)),
        };
        let mut kept = self.0.clone();
        match kept.iter_mut().find(|s| s.name == *name) {
            Some(s) => *s = style,
            None => kept.push(style),
        }
        kept.try_into()
    }

    /// With tag `name` moved `to` its place (docs/design/tags.md#分组和顺序); the tag it goes before kept
    /// here too, should it not be yet.
    pub fn placed(&self, name: &Tag, to: &TagPlace) -> Result<TagStyles, String> {
        let mut kept: Vec<TagStyle> = self.0.iter().filter(|s| s.name != *name).cloned().collect();
        let mut style = self.0.iter().find(|s| s.name == *name).cloned().unwrap_or_else(|| TagStyle::bare(name));
        let at = match to {
            TagPlace::Before(other) if other == name => return Err(tr!("不能排到自己前面")),
            TagPlace::Before(other) => {
                let at = kept.iter().position(|s| s.name == *other).unwrap_or_else(|| {
                    kept.push(TagStyle::bare(other));
                    kept.len() - 1
                });
                style.group = kept[at].group.clone();
                at
            }
            TagPlace::Last(group) => {
                style.group = group.clone();
                kept.iter().rposition(|s| s.group == *group).map_or(kept.len(), |i| i + 1)
            }
        };
        kept.insert(at, style);
        kept.try_into()
    }
}

/// `now`, with what a change made of `before` into `after` put back entry by entry, told apart by `key`:
/// each it changed that is still as it left it. One it took away comes back where it was: after the one
/// before it then that is still there, else first.
fn put_back<T: Clone + PartialEq, K: PartialEq>(now: Vec<T>, before: &[T], after: &[T], key: impl Fn(&T) -> K) -> Vec<T> {
    let find = |list: &[T], k: &K| list.iter().find(|x| key(x) == *k).cloned();
    let mut keys: Vec<K> = Vec::new();
    for k in before.iter().chain(after).map(&key) {
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    let mut back = now.clone();
    for k in keys {
        let (b, a) = (find(before, &k), find(after, &k));
        if b == a || find(&now, &k) != a {
            continue;
        }
        match (b, back.iter().position(|x| key(x) == k)) {
            (None, Some(i)) => {
                back.remove(i);
            }
            (Some(b), Some(i)) => back[i] = b,
            (Some(b), None) => {
                let earlier: Vec<&T> = before.iter().take_while(|x| key(x) != k).collect();
                let at = earlier.iter().rev().find_map(|x| back.iter().position(|y| key(y) == key(x))).map_or(0, |i| i + 1);
                back.insert(at, b);
            }
            (None, None) => {}
        }
    }
    back
}

impl TryFrom<Vec<TagStyle>> for TagStyles {
    type Error = String;

    fn try_from(v: Vec<TagStyle>) -> Result<Self, String> {
        if v.len() > MAX_TAG_STYLES {
            Err(tr!("设置里的标签最多 {{MAX_TAG_STYLES}} 个", MAX_TAG_STYLES = MAX_TAG_STYLES))
        } else if v.iter().enumerate().any(|(i, s)| v[..i].iter().any(|t| t.name == s.name)) {
            Err(tr!("同一个标签只能设一次"))
        } else {
            Ok(Self(v))
        }
    }
}

text_type!(
    /// A kept filter's name.
    FilterName,
    |s| line(s, || tr!("名字"), 20)
);

/// A filter kept to be picked by name: the tasks in some folders and those inside them, all of them
/// when none is given; and of those, the ones with any of some tags, when any is given
/// (docs/design/tags.md#筛选).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct Filter {
    pub name: FilterName,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<FolderId>>", optional)]
    pub folders: Vec<FolderId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tags: Vec<Tag>,
}

const MAX_FILTERS: usize = 20;

/// The user's kept filters, in the order shown, each named once and each picking something.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "Vec<Filter>")]
#[ts(export)]
pub struct Filters(Vec<Filter>);

impl Filters {
    pub fn get(&self) -> &[Filter] {
        &self.0
    }
}

impl TryFrom<Vec<Filter>> for Filters {
    type Error = String;

    fn try_from(v: Vec<Filter>) -> Result<Self, String> {
        if v.len() > MAX_FILTERS {
            Err(tr!("最多保存 {{MAX_FILTERS}} 个筛选", MAX_FILTERS = MAX_FILTERS))
        } else if v.iter().enumerate().any(|(i, f)| v[..i].iter().any(|g| g.name == f.name)) {
            Err(tr!("已有同名的筛选"))
        } else if v.iter().any(|f| f.folders.is_empty() && f.tags.is_empty()) {
            Err(tr!("筛选要选文件夹或标签"))
        } else {
            Ok(Self(v))
        }
    }
}
