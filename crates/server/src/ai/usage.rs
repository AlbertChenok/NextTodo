//! What each call to a model took (docs/ai.md#用量): kept for each user 90 days, on this device alone
//! when syncing through a drive, and read back by the settings page, the API and the `ai_usage` tool.

use std::time::Duration;

use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use nexttodo_core::tr;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSqlOutput, ValueRef};
use rusqlite::{Connection, ToSql, params};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::llm::Spent;
use crate::AppState;
use crate::auth::Auth;
use crate::error::{ApiError, Json};

const DAY_MS: i64 = 86_400_000;
const KEPT_DAYS: i64 = 90;
/// How many calls are listed at a time.
const PAGE: i64 = 50;

/// What a call was made for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AiUsageKind")]
pub enum Kind {
    /// AI 添加.
    Organize,
    /// AI 整理事项.
    Tidy,
    /// Trying a config out.
    Test,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Organize => "organize",
            Kind::Tidy => "tidy",
            Kind::Test => "test",
        }
    }

    /// In the language spoken, as the settings name it.
    pub fn name(self) -> String {
        match self {
            Kind::Organize => tr!("AI 添加"),
            Kind::Tidy => tr!("AI 整理事项"),
            Kind::Test => tr!("测试"),
        }
    }
}

impl ToSql for Kind {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(self.as_str().into())
    }
}

impl FromSql for Kind {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        let s = v.as_str()?;
        [Kind::Organize, Kind::Tidy, Kind::Test].into_iter().find(|k| k.as_str() == s).ok_or(FromSqlError::InvalidType)
    }
}

/// A call to a model, as it ended: begun at `at`, it took `took`, and `spent` what the API says;
/// `error` is why it failed, in words without the user's content.
pub(crate) struct Call {
    pub at: i64,
    pub kind: Kind,
    pub model: String,
    pub spent: Spent,
    pub took: Duration,
    pub error: Option<String>,
}

/// Keeps `call` of `user`'s, and forgets their calls older than those kept.
pub(crate) fn record(c: &Connection, user: &str, call: &Call, now: i64) -> rusqlite::Result<()> {
    let ms = |d: Duration| i64::try_from(d.as_millis()).unwrap_or(i64::MAX);
    let u = call.spent.usage;
    c.execute(
        "INSERT INTO ai_usage (user_id, at, kind, model, error, input_tokens, cached_tokens, output_tokens, reasoning_tokens, first_ms, total_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            user,
            call.at,
            call.kind,
            call.model,
            call.error,
            u.map(|u| u.input),
            u.and_then(|u| u.cached),
            u.map(|u| u.output),
            u.and_then(|u| u.reasoning),
            call.spent.first.map(ms),
            ms(call.took),
        ],
    )?;
    c.execute("DELETE FROM ai_usage WHERE user_id = ?1 AND at < ?2", params![user, now - KEPT_DAYS * DAY_MS])?;
    Ok(())
}

/// The calls of the days asked for, those asked for, all added up.
#[derive(Serialize, TS)]
#[ts(export, rename = "AiUsageTotal")]
pub struct Total {
    pub calls: i64,
    pub failed: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
}

/// One call, as listed: the tokens and times the API did not say are `null`.
#[derive(Serialize, TS)]
#[ts(export, rename = "AiCall")]
pub struct CallView {
    pub id: i64,
    pub at: i64,
    pub kind: Kind,
    pub model: String,
    pub error: Option<String>,
    pub input_tokens: Option<i64>,
    pub cached_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub reasoning_tokens: Option<i64>,
    pub first_ms: Option<i64>,
    pub total_ms: i64,
    /// Output tokens a second, once the first piece came, to one decimal place.
    pub tps: Option<f64>,
}

#[derive(Serialize, TS)]
#[ts(export, rename = "AiUsage")]
pub struct UsageView {
    pub total: Total,
    /// The models used in those days, whatever the kind and model asked for, by name.
    pub models: Vec<String>,
    /// Latest first, a page of them.
    pub calls: Vec<CallView>,
    /// Whether there are more after them.
    pub more: bool,
}

/// Which calls to list: the API's query, and the `ai_usage` tool's arguments.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct UsageArgs {
    #[schemars(description = "列近几天的，默认 30，最多 90", range(min = 1, max = 90))]
    pub days: Option<u32>,
    #[schemars(description = "只列这种调用：organize 是 AI 添加，tidy 是 AI 整理事项，test 是测试配置")]
    pub kind: Option<Kind>,
    #[schemars(description = "只列这个模型的调用")]
    pub model: Option<String>,
    #[schemars(description = "上一页最后一条的 id：只列它之前的，用来往后翻")]
    pub before: Option<i64>,
}

impl UsageArgs {
    /// How many days back to list.
    pub fn days(&self) -> u32 {
        self.days.unwrap_or(30)
    }
}

/// `user`'s calls of the last `days` days, of the kind and model asked for, a page at a time.
pub fn usage(c: &Connection, user: &str, now: i64, a: &UsageArgs) -> Result<UsageView, ApiError> {
    let days = i64::from(a.days());
    if !(1..=KEPT_DAYS).contains(&days) {
        return Err(ApiError::invalid(tr!("天数要在 1 到 {{KEPT_DAYS}} 之间", KEPT_DAYS = KEPT_DAYS), Some("days".into())));
    }
    let since = now - days * DAY_MS;
    let which = "user_id = ?1 AND at >= ?2 AND (?3 IS NULL OR kind = ?3) AND (?4 IS NULL OR model = ?4)";
    let total = c.query_row(
        &format!(
            "SELECT count(*), count(error), coalesce(sum(input_tokens), 0), coalesce(sum(output_tokens), 0) FROM ai_usage WHERE {which}"
        ),
        params![user, since, a.kind, a.model],
        |r| Ok(Total { calls: r.get(0)?, failed: r.get(1)?, input_tokens: r.get(2)?, output_tokens: r.get(3)? }),
    )?;
    let models = c
        .prepare_cached("SELECT DISTINCT model FROM ai_usage WHERE user_id = ?1 AND at >= ?2 ORDER BY model")?
        .query_map(params![user, since], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut calls = c
        .prepare(&format!(
            "SELECT id, at, kind, model, error, input_tokens, cached_tokens, output_tokens, reasoning_tokens, first_ms, total_ms
             FROM ai_usage WHERE {which}
               AND (?5 IS NULL OR (at, id) < (SELECT at, id FROM ai_usage WHERE id = ?5 AND user_id = ?1))
             ORDER BY at DESC, id DESC LIMIT ?6"
        ))?
        .query_map(params![user, since, a.kind, a.model, a.before, PAGE + 1], |r| {
            let (output, first, total): (Option<i64>, Option<i64>, i64) = (r.get(7)?, r.get(9)?, r.get(10)?);
            let tps = match (output, first) {
                (Some(output), Some(first)) if total > first => Some((output as f64 * 10_000.0 / (total - first) as f64).round() / 10.0),
                _ => None,
            };
            Ok(CallView {
                id: r.get(0)?,
                at: r.get(1)?,
                kind: r.get(2)?,
                model: r.get(3)?,
                error: r.get(4)?,
                input_tokens: r.get(5)?,
                cached_tokens: r.get(6)?,
                output_tokens: output,
                reasoning_tokens: r.get(8)?,
                first_ms: first,
                total_ms: total,
                tps,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let more = calls.len() as i64 > PAGE;
    calls.truncate(PAGE as usize);
    Ok(UsageView { total, models, calls, more })
}

/// What the user's calls to their models took. Any token can read it: there are no keys in it.
pub async fn get_usage(
    State(st): State<AppState>,
    auth: Auth,
    query: Result<Query<UsageArgs>, QueryRejection>,
) -> Result<Json<UsageView>, ApiError> {
    let Query(args) = query.map_err(|e| ApiError::invalid(e.body_text(), None))?;
    let now = st.clock.now();
    st.db.call(move |c| usage(c, &auth.user_id, now, &args)).await.map(Json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::llm::Usage;
    use crate::auth::create_user;
    use crate::db::Db;

    #[test]
    fn the_speed_is_of_the_output_once_the_first_piece_came() {
        Db::open_in_memory().unwrap().hold(|c| {
            let user = create_user(c, "u", "U", "", false, 0).unwrap();
            let tokens = Some(Usage { input: 10, output: 200, cached: None, reasoning: None });
            let call = |first| Call {
                at: 0,
                kind: Kind::Organize,
                model: "m".into(),
                spent: Spent { usage: tokens, first },
                took: Duration::from_millis(2500),
                error: None,
            };
            record(c, &user, &call(Some(Duration::from_millis(500))), 0).unwrap();
            // Not streamed.
            record(c, &user, &call(None), 0).unwrap();
            let all = UsageArgs { days: None, kind: None, model: None, before: None };
            let tps: Vec<_> = usage(c, &user, 0, &all).unwrap().calls.iter().map(|c| c.tps).collect();
            assert_eq!(tps, [None, Some(100.0)]);
        });
    }
}
