//! Festivals, solar terms, and the days off and made-up working days the State Council sets around
//! public holidays (docs/design/repeat.md#节日和放假). The web app has a TypeScript twin,
//! `apps/web/src/domain/holidays.ts`; both read `terms.json` and `holidays.json` and are checked
//! against `fixtures/holidays.json`.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::i18n::speaking;
use crate::lunar::LunarDate;
use crate::model::{Date, Language};
use crate::repeat::parts;
use crate::tr;

/// A day the State Council has set: off, or worked to make up for one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Holiday {
    Off,
    Work,
}

/// A holiday of a year's notice: its days off, `from` to `to`, and the days worked for them.
#[derive(Deserialize)]
struct Arrangement {
    from: Date,
    to: Date,
    work: Vec<Date>,
}

static ARRANGEMENTS: LazyLock<Vec<Arrangement>> =
    LazyLock::new(|| serde_json::from_str(include_str!("holidays.json")).expect("the table is valid"));

/// Where calendars mark the days off (docs/design/repeat.md#其他地区): mainland China, by the State
/// Council's notices, or one of the regions in `regions.json`, by its code.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(export, type = "string")]
pub struct Region([u8; 2]);

impl Region {
    pub const CHINA: Region = Region(*b"CN");

    /// Its code: CN, HK.
    pub fn code(&self) -> &str {
        std::str::from_utf8(&self.0).expect("codes are letters")
    }

    /// Its name in the language spoken, as the settings write it: 中国大陆, 香港, Hong Kong.
    pub fn name(self) -> String {
        REGIONS.get(self.code()).map_or_else(|| tr!("中国大陆"), |r| in_language(&r.name, &r.english).to_owned())
    }
}

impl TryFrom<String> for Region {
    type Error = String;

    fn try_from(code: String) -> Result<Self, Self::Error> {
        match code.as_bytes().try_into() {
            Ok(bytes) if code == Region::CHINA.code() || REGIONS.contains_key(&code) => Ok(Region(bytes)),
            _ => Err(tr!("没有这个地区的节假日")),
        }
    }
}

impl From<Region> for String {
    fn from(r: Region) -> Self {
        r.code().to_owned()
    }
}

#[cfg(feature = "sql")]
impl rusqlite::ToSql for Region {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.code().into())
    }
}

#[cfg(feature = "sql")]
impl rusqlite::types::FromSql for Region {
    fn column_result(v: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        Region::try_from(v.as_str()?.to_owned()).map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
    }
}

/// A region's public holidays: each day off, in order, with its Chinese and English names.
#[derive(Deserialize)]
struct RegionDays {
    name: String,
    english: String,
    days: Vec<(Date, String, String)>,
}

/// Of a name the table has in Chinese and English, the one in the language spoken; English for any
/// other, which the table has no names in (docs/design/languages.md#写法).
fn in_language<'a>(chinese: &'a str, english: &'a str) -> &'a str {
    if speaking() == Language::Zh { chinese } else { english }
}

static REGIONS: LazyLock<BTreeMap<String, RegionDays>> =
    LazyLock::new(|| serde_json::from_str(include_str!("regions.json")).expect("the table is valid"));

/// For each year from 1900 to 2100, the day of the month of its solar terms, two digits each.
static TERMS: LazyLock<Vec<&str>> = LazyLock::new(|| serde_json::from_str(include_str!("terms.json")).expect("the table is valid"));

/// The solar terms in a year, two a month, in the language spoken.
static TERM_NAMES: [fn() -> String; 24] = [
    || tr!("小寒"),
    || tr!("大寒"),
    || tr!("立春"),
    || tr!("雨水"),
    || tr!("惊蛰"),
    || tr!("春分"),
    || tr!("清明"),
    || tr!("谷雨"),
    || tr!("立夏"),
    || tr!("小满"),
    || tr!("芒种"),
    || tr!("夏至"),
    || tr!("小暑"),
    || tr!("大暑"),
    || tr!("立秋"),
    || tr!("处暑"),
    || tr!("白露"),
    || tr!("秋分"),
    || tr!("寒露"),
    || tr!("霜降"),
    || tr!("立冬"),
    || tr!("小雪"),
    || tr!("大雪"),
    || tr!("冬至"),
];

impl Date {
    /// The festival on this day, in the language spoken; of two, the lunar one, which moves from year
    /// to year.
    pub fn festival(&self) -> Option<String> {
        let lunar = || match self.lunar().filter(|l| !l.leap).map(|l| (l.month, l.day))? {
            (1, 1) => Some(tr!("春节")),
            (1, 15) => Some(tr!("元宵节")),
            (5, 5) => Some(tr!("端午节")),
            (7, 7) => Some(tr!("七夕")),
            (8, 15) => Some(tr!("中秋节")),
            (9, 9) => Some(tr!("重阳节")),
            (12, 8) => Some(tr!("腊八节")),
            _ => None,
        };
        let eve = || (self.plus(1).lunar() == Some(LunarDate { month: 1, leap: false, day: 1 })).then(|| tr!("除夕"));
        let solar = || match parts(self) {
            (_, 1, 1) => Some(tr!("元旦")),
            (_, 3, 8) => Some(tr!("妇女节")),
            (_, 5, 1) => Some(tr!("劳动节")),
            (_, 6, 1) => Some(tr!("儿童节")),
            (_, 9, 10) => Some(tr!("教师节")),
            (_, 10, 1) => Some(tr!("国庆节")),
            _ => None,
        };
        lunar().or_else(eve).or_else(solar)
    }

    /// The solar term on this day, 1900–2100, in the language spoken.
    pub fn solar_term(&self) -> Option<String> {
        let (y, m, d) = parts(self);
        let days = TERMS.get(y.checked_sub(1900)? as usize)?;
        let i = (2 * m as usize - 2..2 * m as usize).find(|&i| days[2 * i..2 * i + 2].parse() == Ok(d))?;
        Some(TERM_NAMES[i]())
    }

    /// Whether this is a day off in `region`, or, in mainland China, a made-up working day.
    pub fn holiday_in(&self, region: Region) -> Option<Holiday> {
        if region == Region::CHINA {
            return self.holiday();
        }
        self.region_holiday(region).map(|_| Holiday::Off)
    }

    /// The name of the holiday `region` has on this day, in the language spoken; mainland China's are
    /// festivals.
    pub fn holiday_name(&self, region: Region) -> Option<&'static str> {
        self.region_holiday(region).map(|(_, chinese, english)| in_language(chinese, english))
    }

    fn region_holiday(&self, region: Region) -> Option<&'static (Date, String, String)> {
        let days = &REGIONS.get(region.code())?.days;
        days.binary_search_by(|(d, ..)| d.cmp(self)).ok().map(|i| &days[i])
    }

    /// Whether this is a day off or a made-up working day, as the State Council has set it.
    pub fn holiday(&self) -> Option<Holiday> {
        ARRANGEMENTS.iter().find_map(|a| {
            if (&a.from..=&a.to).contains(&self) { Some(Holiday::Off) } else { a.work.contains(self).then_some(Holiday::Work) }
        })
    }
}
