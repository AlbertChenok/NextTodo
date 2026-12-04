//! The providers' OpenAI-compatible chat APIs: what to send each of them, and reading the answer.
//! See `docs/ai.md#模型配置`.

use std::pin::Pin;
use std::time::Duration;

use nexttodo_core::tr;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use crate::rt::Instant;

#[cfg(target_family = "wasm")]
mod browser;
#[cfg(not(target_family = "wasm"))]
mod native;
#[cfg(target_family = "wasm")]
pub use browser::Http;
#[cfg(not(target_family = "wasm"))]
pub use native::Http;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "AiThinking")]
pub enum Thinking {
    Off,
    Low,
    High,
}

impl Thinking {
    pub fn as_str(self) -> &'static str {
        match self {
            Thinking::Off => "off",
            Thinking::Low => "low",
            Thinking::High => "high",
        }
    }

    pub fn parse(s: &str) -> Option<Thinking> {
        [Thinking::Off, Thinking::Low, Thinking::High].into_iter().find(|t| t.as_str() == s)
    }
}

/// How a provider is told how much to think.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AiThinkingParam")]
pub enum ThinkingParam {
    /// `thinking: {type}`, and `reasoning_effort` when on.
    Toggle,
    /// `enable_thinking`.
    Enable,
    /// `reasoning_effort` alone.
    Effort,
    /// Nothing is sent: the model thinks as it does by default.
    None,
}

/// When a provider takes `response_format: {type: "json_object"}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AiJsonMode")]
pub enum JsonMode {
    Always,
    WithoutThinking,
    Never,
}

/// How a provider's API takes a chat: the endpoint, and the shape of what goes and comes back.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, rename = "AiFormat")]
pub enum Format {
    /// `/chat/completions`.
    #[default]
    Chat,
    /// `/responses`, which some services alone have.
    Responses,
}

impl Format {
    pub fn as_str(self) -> &'static str {
        match self {
            Format::Chat => "chat",
            Format::Responses => "responses",
        }
    }

    /// Where on the API a chat goes.
    fn path(self) -> &'static str {
        match self {
            Format::Chat => "/chat/completions",
            Format::Responses => "/responses",
        }
    }
}

#[derive(Debug, Serialize, TS)]
#[ts(export, rename = "AiProvider")]
pub struct Provider {
    pub id: &'static str,
    /// In the language spoken.
    #[serde(serialize_with = "said")]
    #[ts(type = "string")]
    pub name: fn() -> String,
    /// Empty for one of the user's own.
    pub base_url: &'static str,
    pub model: &'static str,
    pub thinking: ThinkingParam,
    pub json: JsonMode,
    /// The one it takes; none for one of the user's own, who says which.
    pub format: Option<Format>,
}

fn said<S: serde::Serializer>(name: &fn() -> String, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_str(&name())
}

pub const PROVIDERS: &[Provider] = &[
    Provider {
        id: "deepseek",
        name: || "DeepSeek".to_owned(),
        base_url: "https://api.deepseek.com",
        model: "deepseek-flash",
        thinking: ThinkingParam::Toggle,
        json: JsonMode::Always,
        format: Some(Format::Chat),
    },
    Provider {
        id: "qwen",
        name: || tr!("通义千问"),
        base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        model: "qwen-plus",
        thinking: ThinkingParam::Enable,
        json: JsonMode::WithoutThinking,
        format: Some(Format::Chat),
    },
    Provider {
        id: "openai",
        name: || "OpenAI".to_owned(),
        base_url: "https://api.openai.com/v1",
        model: "gpt-5-mini",
        thinking: ThinkingParam::Effort,
        json: JsonMode::Always,
        format: Some(Format::Chat),
    },
    Provider {
        id: "custom",
        name: || tr!("自定义"),
        base_url: "",
        model: "",
        thinking: ThinkingParam::None,
        json: JsonMode::Never,
        format: None,
    },
];

/// What to call a provider with.
#[derive(Clone, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "AiConfig")]
pub struct Config {
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub thinking: Thinking,
    /// Whether the model sees pictures: a job's are sent with it then (docs/ai.md#附件). Apps from
    /// before there was this hand over none.
    #[serde(default)]
    pub vision: bool,
    /// Apps from before there was a choice hand over none.
    #[serde(default)]
    pub format: Format,
    pub api_key: String,
}

/// One line of printable text without spaces, as addresses, model names and keys are.
fn word(s: &str, max: usize) -> bool {
    !s.is_empty() && s.chars().count() <= max && !s.chars().any(|c| c.is_whitespace() || c.is_control())
}

impl Config {
    /// The provider, once the rest is checked too.
    pub fn check(&self) -> Result<&'static Provider, String> {
        check_key(&self.api_key)?;
        self.check_but_key()
    }

    /// As `check`, but for the key: one kept as it is, checked when it was given.
    pub fn check_but_key(&self) -> Result<&'static Provider, String> {
        let p = PROVIDERS.iter().find(|p| p.id == self.provider).ok_or_else(|| tr!("未知的服务商"))?;
        check_url(&self.base_url)?;
        if !word(&self.model, 100) {
            return Err(tr!("模型名称不能为空，不含空格，最多 100 个字符"));
        }
        if p.format.is_some_and(|f| f != self.format) {
            return Err(tr!("预设的服务商不能改接口格式"));
        }
        Ok(p)
    }

    pub fn endpoint(&self) -> Endpoint<'_> {
        Endpoint { base_url: &self.base_url, api_key: &self.api_key }
    }
}

/// Where a provider's API is, and the key to it: all that listing its models takes.
#[derive(Clone, Copy)]
pub struct Endpoint<'a> {
    pub base_url: &'a str,
    pub api_key: &'a str,
}

impl Endpoint<'_> {
    pub fn check(self) -> Result<(), String> {
        check_url(self.base_url)?;
        check_key(self.api_key)
    }

    fn url(self, path: &str) -> String {
        format!("{}{path}", self.base_url.trim_end_matches('/'))
    }
}

fn check_url(base_url: &str) -> Result<(), String> {
    if !(base_url.starts_with("https://") || base_url.starts_with("http://")) || !word(base_url, 300) {
        return Err(tr!("接口地址要以 http:// 或 https:// 开头，不含空格"));
    }
    Ok(())
}

fn check_key(api_key: &str) -> Result<(), String> {
    if !word(api_key, 500) {
        return Err(tr!("API 密钥不能为空，不含空格"));
    }
    Ok(())
}

/// A chat: the instructions, and what the user gives, with pictures after their words.
#[derive(Clone)]
pub struct Prompt {
    pub system: String,
    pub user: String,
    pub pictures: Vec<Picture>,
}

/// A picture the user gives: the words saying which it is, then the picture as a `data:` URL.
#[derive(Clone)]
pub struct Picture {
    pub caption: String,
    pub url: String,
}

/// Why a call failed, in words for the user; with the HTTP status when the API answered one, and what
/// it took up to then.
#[derive(Debug)]
pub struct Failure {
    pub status: Option<u16>,
    pub message: String,
    pub spent: Spent,
}

impl Failure {
    fn new(message: impl Into<String>) -> Self {
        Failure { status: None, message: message.into(), spent: Spent::default() }
    }

    /// Without the key, should the API have repeated it, and short: the message is kept with the
    /// job, where anyone with a token reads it.
    fn without(self, key: &str) -> Self {
        Failure { message: self.message.replace(key, "***").chars().take(300).collect(), ..self }
    }
}

/// The tokens a call took, as the API says (docs/ai.md#用量).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Usage {
    pub input: i64,
    pub output: i64,
    /// Of the input, those the provider had cached.
    pub cached: Option<i64>,
    /// Of the output, the model's thinking.
    pub reasoning: Option<i64>,
}

impl Usage {
    /// The `usage` of an answer, in the Chat format or the Responses one; none when it is not there.
    fn of(usage: &Value) -> Option<Usage> {
        let n = |v: &Value| v.as_i64();
        let first = |vs: [&Value; 2]| vs.into_iter().find_map(n);
        Some(Usage {
            input: first([&usage["prompt_tokens"], &usage["input_tokens"]])?,
            output: first([&usage["completion_tokens"], &usage["output_tokens"]])?,
            cached: [
                &usage["prompt_tokens_details"]["cached_tokens"],
                &usage["input_tokens_details"]["cached_tokens"],
                &usage["prompt_cache_hit_tokens"],
            ]
            .into_iter()
            .find_map(n),
            reasoning: first([
                &usage["completion_tokens_details"]["reasoning_tokens"],
                &usage["output_tokens_details"]["reasoning_tokens"],
            ]),
        })
    }
}

/// What a call took, as far as it went.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Spent {
    /// None when the API does not say.
    pub usage: Option<Usage>,
    /// How long it took for the first piece to come, thinking or not; none when it did not stream.
    pub first: Option<Duration>,
}

/// A model's answer, and what it took.
#[derive(Debug)]
pub struct Reply {
    pub text: String,
    pub spent: Spent,
}

/// Where chats go: the provider's API, or a stand-in in tests.
pub trait Api: Send + Sync {
    /// The model's answer, with `json` when the prompt asks for JSON.
    fn chat(&self, c: Config, prompt: Prompt, json: bool, timeout: Duration) -> Calling<'_, Reply>;
    /// The models at `base_url`, which takes `api_key`.
    fn models(&self, base_url: String, api_key: String) -> Calling<'_, Vec<String>>;
}

/// A call to an API under way.
pub type Calling<'a, T> = Pin<Box<dyn Future<Output = Result<T, Failure>> + Send + 'a>>;

/// The request body for `c`'s provider: its way to set the thinking level, and JSON mode where it
/// has one that goes with that level. In the Responses format, only the user's own provider, there
/// are neither.
pub fn body(c: &Config, p: &Provider, prompt: &Prompt, json: bool) -> Value {
    if c.format == Format::Responses {
        let mut parts = vec![json!({ "type": "input_text", "text": prompt.user })];
        for p in &prompt.pictures {
            parts.push(json!({ "type": "input_text", "text": p.caption }));
            parts.push(json!({ "type": "input_image", "image_url": p.url }));
        }
        return json!({
            "model": c.model,
            "instructions": prompt.system,
            "input": [{ "role": "user", "content": parts }],
            "stream": true,
        });
    }
    let user = if prompt.pictures.is_empty() {
        prompt.user.as_str().into()
    } else {
        let mut parts = vec![json!({ "type": "text", "text": prompt.user })];
        for p in &prompt.pictures {
            parts.push(json!({ "type": "text", "text": p.caption }));
            parts.push(json!({ "type": "image_url", "image_url": { "url": p.url } }));
        }
        Value::Array(parts)
    };
    let mut b = json!({
        "model": c.model,
        "messages": [{ "role": "system", "content": prompt.system }, { "role": "user", "content": user }],
        "stream": true,
        // For the tokens it took, in the last piece.
        "stream_options": { "include_usage": true },
    });
    let effort = |t: Thinking| match t {
        Thinking::Off => "minimal",
        Thinking::Low => "low",
        Thinking::High => "high",
    };
    match (p.thinking, c.thinking) {
        // DeepSeek thinks unless told not to.
        (ThinkingParam::Toggle, Thinking::Off) => b["thinking"] = json!({ "type": "disabled" }),
        (ThinkingParam::Toggle, t) => {
            b["thinking"] = json!({ "type": "enabled" });
            b["reasoning_effort"] = effort(t).into();
        }
        (ThinkingParam::Enable, t) => b["enable_thinking"] = (t != Thinking::Off).into(),
        (ThinkingParam::Effort, t) => b["reasoning_effort"] = effort(t).into(),
        (ThinkingParam::None, _) => {}
    }
    let json_mode = match p.json {
        JsonMode::Always => true,
        JsonMode::WithoutThinking => c.thinking == Thinking::Off,
        JsonMode::Never => false,
    };
    if json && json_mode {
        b["response_format"] = json!({ "type": "json_object" });
    }
    b
}

/// How much of the model's answer is taken.
const MAX_ANSWER: usize = 1 << 20;
/// How much is read from a stream, which repeats a lot around the few characters of each piece.
const MAX_STREAM: u64 = 64 << 20;
/// How much of an error answer is read.
const MAX_ERROR: u64 = 64 << 10;
/// How long listing the models may take.
const LIST_TIMEOUT: Duration = Duration::from_secs(20);

/// `reply`, unless it is longer than is taken.
fn kept(reply: Reply) -> Result<Reply, Failure> {
    if reply.text.len() > MAX_ANSWER {
        return Err(Failure { spent: reply.spent, ..Failure::new(tr!("模型的回复过长")) });
    }
    Ok(reply)
}

/// The models a listing of an API's names, in order.
fn listed(text: &str) -> Result<Vec<String>, Failure> {
    let v: Value = serde_json::from_str(text).map_err(|_| Failure::new(tr!("接口返回的模型列表无法识别")))?;
    let mut ids: Vec<String> = v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(str::to_owned)).collect();
    ids.sort();
    Ok(ids)
}

/// The message in an API's error answer: OpenAI's `error.message`, or what others write, such as
/// FastAPI's `detail`.
fn api_message(v: &Value) -> &str {
    [&v["error"]["message"], &v["error"], &v["message"], &v["detail"], &v["detail"][0]["msg"]]
        .into_iter()
        .find_map(Value::as_str)
        .unwrap_or_default()
}

/// What an error status of an API most likely means, for the user: its own message follows, which
/// says more, but often in English, and in its terms.
fn meaning(status: u16) -> Option<String> {
    Some(match status {
        300..=399 => redirected(),
        401 => tr!("API 密钥无效"),
        402 => tr!("账户余额不足"),
        403 => tr!("API 密钥没有权限"),
        404 => tr!("接口地址或模型名称有误"),
        429 => tr!("请求过于频繁或额度已用完，请稍后重试"),
        500..=599 => tr!("服务商暂时不可用，请稍后重试"),
        _ => return None,
    })
}

/// What a redirect means: not followed, the address is another than the provider's own.
fn redirected() -> String {
    tr!("接口地址有误，请按服务商的文档填写")
}

/// The error an API answered with: what its status means, then its message, or just the status.
fn refused(status: u16, body: &str) -> Failure {
    let v: Value = serde_json::from_str(body).unwrap_or_default();
    let said = match api_message(&v) {
        "" => tr!("接口返回 {{status}}", status = status),
        message => tr!("接口返回 {{status}}：{{message}}", status = status, message = message),
    };
    Failure {
        status: Some(status),
        ..Failure::new(meaning(status).map_or_else(|| said.clone(), |m| tr!("{{meaning}}（{{said}}）", meaning = m, said = said)))
    }
}

fn unreadable() -> Failure {
    Failure::new(tr!("接口返回的内容无法识别"))
}

/// A Responses answer that stopped before it was done, and why.
fn incomplete(response: &Value) -> Failure {
    Failure::new(match response["incomplete_details"]["reason"].as_str() {
        Some("content_filter") => tr!("回复被服务商的内容审核拦下"),
        Some("max_output_tokens") => tr!("模型的回复过长"),
        _ => tr!("模型没有写完回复"),
    })
}

/// A stream of server-sent events, read a line at a time as they come: the answer so far, and what it
/// took. In the Responses format it ends saying what became of the answer, and what it took: without
/// that, it was cut off. In the Chat format, what it took comes in a piece of its own, the last.
struct Stream {
    format: Format,
    began: Instant,
    answer: String,
    spent: Spent,
}

impl Stream {
    fn new(format: Format, began: Instant) -> Self {
        Stream { format, began, answer: String::new(), spent: Spent::default() }
    }

    /// Reads the next line: how the stream ended, once it says.
    fn read(&mut self, line: &str) -> Option<Result<(), Failure>> {
        let data = line.strip_prefix("data:")?.trim();
        if data == "[DONE]" {
            return Some(self.ended());
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else { return Some(Err(unreadable())) };
        let spent = &mut self.spent;
        // The Chat format's, or the Responses format's, at its end however it ends.
        spent.usage = Usage::of(&v["usage"]).or_else(|| Usage::of(&v["response"]["usage"])).or(spent.usage);
        if !v["error"].is_null() {
            return Some(Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v)))));
        }
        // The Responses format's ends and the text as it comes, else the Chat format's.
        match v["type"].as_str() {
            Some("error") => return Some(Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v))))),
            Some("response.failed") => return Some(Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v["response"]))))),
            Some("response.incomplete") => return Some(Err(incomplete(&v["response"]))),
            Some("response.completed") => return Some(Ok(())),
            _ => {}
        }
        let delta = &v["choices"][0]["delta"];
        let said = |key| delta[key].as_str().is_some_and(|s| !s.is_empty());
        if spent.first.is_none()
            && (v["type"].as_str().is_some_and(|t| t.ends_with(".delta"))
                || ["content", "reasoning_content", "reasoning"].into_iter().any(said))
        {
            spent.first = Some(self.began.elapsed());
        }
        let piece = if v["type"] == "response.output_text.delta" { v["delta"].as_str() } else { delta["content"].as_str() };
        if let Some(piece) = piece {
            self.answer.push_str(piece);
            if self.answer.len() > MAX_ANSWER {
                return Some(Err(Failure::new(tr!("模型的回复过长"))));
            }
        }
        None
    }

    /// How the stream ended where it says no more.
    fn ended(&self) -> Result<(), Failure> {
        match self.format {
            Format::Chat => Ok(()),
            Format::Responses => Err(Failure::new(tr!("接口的回复不完整"))),
        }
    }

    /// The answer, once the stream `ended`; what it took either way.
    fn reply(self, ended: Result<(), Failure>) -> Result<Reply, Failure> {
        match ended {
            Ok(()) => Ok(Reply { text: self.answer, spent: self.spent }),
            Err(f) => Err(Failure { spent: self.spent, ..f }),
        }
    }
}

/// The answer of an API that does not stream.
fn read_whole(mut reader: impl std::io::Read) -> Result<Reply, Failure> {
    let mut text = String::new();
    reader.read_to_string(&mut text).map_err(|e| Failure::new(tr!("读取接口回复时出错：{{error}}", error = e)))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| unreadable())?;
    let spent = Spent { usage: Usage::of(&v["usage"]), first: None };
    match whole_text(&v) {
        Ok(text) => Ok(Reply { text, spent }),
        Err(f) => Err(Failure { spent, ..f }),
    }
}

/// The text of an answer that did not stream.
fn whole_text(v: &Value) -> Result<String, Failure> {
    if let Some(output) = v["output"].as_array() {
        // The Responses format: the text of its messages, once it is done.
        match v["status"].as_str() {
            Some("failed") => return Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(v)))),
            Some("incomplete") => return Err(incomplete(v)),
            _ => {}
        }
        let texts = output.iter().filter(|o| o["type"] == "message").flat_map(|o| o["content"].as_array().into_iter().flatten());
        return Ok(texts.filter(|c| c["type"] == "output_text").filter_map(|c| c["text"].as_str()).collect());
    }
    v["choices"][0]["message"]["content"].as_str().map(str::to_owned).ok_or_else(unreadable)
}

#[cfg(test)]
mod tests {
    use super::native::read_stream;
    use super::*;

    fn config(provider: &str, thinking: Thinking) -> Config {
        Config {
            provider: provider.into(),
            base_url: "https://x.test/v1".into(),
            model: "m".into(),
            thinking,
            vision: false,
            format: Format::Chat,
            api_key: "k".into(),
        }
    }

    fn sent(provider: &str, thinking: Thinking) -> Value {
        let c = config(provider, thinking);
        let mut b = body(&c, c.check().unwrap(), &Prompt { system: "s".into(), user: "u".into(), pictures: Vec::new() }, true);
        b.as_object_mut().unwrap().retain(|k, _| !["model", "messages", "stream", "stream_options"].contains(&k.as_str()));
        b
    }

    #[test]
    fn each_provider_gets_its_own_thinking_and_json_parameters() {
        let fmt = json!({ "type": "json_object" });
        assert_eq!(sent("deepseek", Thinking::Off), json!({ "thinking": { "type": "disabled" }, "response_format": fmt }));
        assert_eq!(
            sent("deepseek", Thinking::High),
            json!({ "thinking": { "type": "enabled" }, "reasoning_effort": "high", "response_format": fmt })
        );
        assert_eq!(sent("qwen", Thinking::Off), json!({ "enable_thinking": false, "response_format": fmt }));
        assert_eq!(sent("qwen", Thinking::Low), json!({ "enable_thinking": true }), "no JSON mode while thinking");
        assert_eq!(sent("openai", Thinking::Off), json!({ "reasoning_effort": "minimal", "response_format": fmt }));
        assert_eq!(sent("custom", Thinking::High), json!({}));
    }

    #[test]
    fn pictures_go_after_the_words_each_with_its_caption() {
        let c = config("openai", Thinking::Off);
        let picture = |n: u8| Picture { caption: format!("附件 {n}"), url: format!("data:image/png;base64,{n}") };
        let prompt = Prompt { system: "s".into(), user: "u".into(), pictures: vec![picture(1), picture(2)] };
        assert_eq!(
            body(&c, c.check().unwrap(), &prompt, true)["messages"][1]["content"],
            json!([
                { "type": "text", "text": "u" },
                { "type": "text", "text": "附件 1" },
                { "type": "image_url", "image_url": { "url": "data:image/png;base64,1" } },
                { "type": "text", "text": "附件 2" },
                { "type": "image_url", "image_url": { "url": "data:image/png;base64,2" } },
            ])
        );
        let words = Prompt { pictures: Vec::new(), ..prompt };
        assert_eq!(body(&c, c.check().unwrap(), &words, true)["messages"][1]["content"], json!("u"), "words alone without pictures");
    }

    #[test]
    fn the_responses_format_takes_the_instructions_and_the_input_on_their_own() {
        let c = Config { format: Format::Responses, ..config("custom", Thinking::High) };
        let picture = Picture { caption: "附件 1".into(), url: "data:image/png;base64,1".into() };
        let prompt = Prompt { system: "s".into(), user: "u".into(), pictures: vec![picture] };
        assert_eq!(
            body(&c, c.check().unwrap(), &prompt, true),
            json!({
                "model": "m",
                "instructions": "s",
                "input": [{ "role": "user", "content": [
                    { "type": "input_text", "text": "u" },
                    { "type": "input_text", "text": "附件 1" },
                    { "type": "input_image", "image_url": "data:image/png;base64,1" },
                ] }],
                "stream": true,
            })
        );
        // A provider of its own takes the one it has.
        assert!(Config { format: Format::Responses, ..config("deepseek", Thinking::Off) }.check().unwrap_err().contains("接口格式"));
        // The answer, streamed or whole; the reasoning is not in it.
        let stream = "event: response.output_text.delta\n\
                      data: {\"type\":\"response.output_text.delta\",\"delta\":\"{\\\"a\\\"\"}\n\n\
                      data: {\"type\":\"response.reasoning_summary_text.delta\",\"delta\":\"想\"}\n\
                      data: {\"type\":\"response.output_text.delta\",\"delta\":\": 1}\"}\n\
                      data: {\"type\":\"response.completed\",\"response\":{}}\n";
        assert_eq!(read_stream(stream.as_bytes(), Format::Responses, Instant::now()).unwrap().text, "{\"a\": 1}");
        // Cut off, it fails even with what could be taken for the whole answer.
        let (begun, end) = stream.rsplit_once("data:").unwrap();
        assert!(read_stream(begun.as_bytes(), Format::Responses, Instant::now()).unwrap_err().message.contains("不完整"));
        assert!(end.contains("response.completed"));
        let stopped = format!(
            "{begun}data: {{\"type\":\"response.incomplete\",\"response\":{{\"incomplete_details\":{{\"reason\":\"content_filter\"}}}}}}\n"
        );
        assert!(read_stream(stopped.as_bytes(), Format::Responses, Instant::now()).unwrap_err().message.contains("内容审核"));
        let whole = r#"{"output": [{"type": "reasoning", "summary": []},
            {"type": "message", "content": [{"type": "output_text", "text": "{\"a\""}, {"type": "output_text", "text": ": 1}"}]}]}"#;
        assert_eq!(read_whole(whole.as_bytes()).unwrap().text, "{\"a\": 1}");
        let stopped = whole.replacen("{", r#"{"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"}, "#, 1);
        assert!(read_whole(stopped.as_bytes()).unwrap_err().message.contains("过长"));
        let failed = r#"{"status": "failed", "error": {"code": "server_error", "message": "服务器出错"}, "output": []}"#;
        assert!(read_whole(failed.as_bytes()).unwrap_err().message.contains("服务器出错"));
        for failed in [
            r#"data: {"type":"error","code":"rate_limit","message":"请求过多"}"#,
            r#"data: {"type":"response.failed","response":{"error":{"code":"server_error","message":"请求过多"}}}"#,
        ] {
            let f = read_stream(failed.as_bytes(), Format::Responses, Instant::now()).unwrap_err();
            assert!(f.message.contains("请求过多"), "{}", f.message);
        }
    }

    #[test]
    fn checks_the_config() {
        assert!(config("deepseek", Thinking::Off).check().is_ok());
        assert!(config("anthropic", Thinking::Off).check().is_err());
        assert!(Config { base_url: "http://x.test/v1".into(), ..config("custom", Thinking::Off) }.check().is_ok());
        for url in ["https://x.test/ v1", "ftp://x", "x.test/v1"] {
            assert!(Config { base_url: url.into(), ..config("custom", Thinking::Off) }.check().is_err(), "{url}");
        }
        assert!(Config { api_key: "a b".into(), ..config("deepseek", Thinking::Off) }.check().is_err());
        assert!(Config { model: String::new(), ..config("deepseek", Thinking::Off) }.check().is_err());
    }

    #[test]
    fn a_key_in_a_message_is_not_kept() {
        let echoed = refused(401, r#"{"error":{"message":"invalid token: sk-secret-1234"}}"#).without("sk-secret-1234");
        assert!(echoed.message.contains("invalid token: ***"), "{}", echoed.message);
    }

    #[test]
    fn reads_streams_and_errors() {
        let stream = "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"想\"}}]}\n\n\
                      data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"a\\\"\"}}]}\n\
                      : keep-alive\n\
                      data: {\"choices\":[{\"delta\":{\"content\":\": 1}\"}}]}\n\
                      data: [DONE]\n";
        assert_eq!(read_stream(stream.as_bytes(), Format::Chat, Instant::now()).unwrap().text, "{\"a\": 1}");
        let failed = read_stream("data: {\"error\":{\"message\":\"余额不足\"}}\n".as_bytes(), Format::Chat, Instant::now()).unwrap_err();
        assert!(failed.message.contains("余额不足"), "{}", failed.message);
        // What the status means first, then what the API said: whatever is in its answer.
        for (status, body, said) in [
            (401, "{\"error\":{\"message\":\"invalid key\"}}", "invalid key"),
            (401, "{\"detail\":\"token 无效或已过期\"}", "token 无效或已过期"),
        ] {
            let f = refused(status, body);
            assert!(f.message.contains(said) && !f.message.starts_with("接口返回"), "{}", f.message);
        }
        assert!(refused(502, "<html>").message.contains("502"));
        assert_eq!(refused(418, "{}").message, refused(418, "<html>").message);
        assert_eq!(read_whole("{\"choices\":[{\"message\":{\"content\":\"好\"}}]}".as_bytes()).unwrap().text, "好");
    }

    #[test]
    fn reads_what_a_call_took() {
        // In the Chat format, in a piece of its own after the answer. Thinking is the first piece too, an
        // empty one is not.
        let usage = r#"{"prompt_tokens":100,"completion_tokens":30,"prompt_tokens_details":{"cached_tokens":64},"completion_tokens_details":{"reasoning_tokens":20}}"#;
        let stream = format!(
            "data: {{\"choices\":[{{\"delta\":{{\"role\":\"assistant\",\"content\":\"\"}}}}]}}\n\
             data: {{\"choices\":[{{\"delta\":{{\"reasoning_content\":\"想\"}}}}]}}\n\
             data: {{\"choices\":[{{\"delta\":{{\"content\":\"好\"}}}}]}}\n\
             data: {{\"choices\":[],\"usage\":{usage}}}\n\
             data: [DONE]\n"
        );
        let r = read_stream(stream.as_bytes(), Format::Chat, Instant::now()).unwrap();
        assert_eq!((r.text.as_str(), r.spent.usage), ("好", Some(Usage { input: 100, output: 30, cached: Some(64), reasoning: Some(20) })));
        assert!(r.spent.first.is_some());
        let empty = "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n";
        let r = read_stream(empty.as_bytes(), Format::Chat, Instant::now()).unwrap();
        assert_eq!((r.spent.usage, r.spent.first), (None, None), "not said, nor guessed");
        // In the Responses format, at the end.
        let stream = r#"data: {"type":"response.reasoning_summary_text.delta","delta":"想"}
data: {"type":"response.output_text.delta","delta":"好"}
data: {"type":"response.completed","response":{"usage":{"input_tokens":100,"input_tokens_details":{"cached_tokens":0},"output_tokens":30,"output_tokens_details":{"reasoning_tokens":20}}}}
"#;
        let r = read_stream(stream.as_bytes(), Format::Responses, Instant::now()).unwrap();
        assert_eq!(r.spent.usage, Some(Usage { input: 100, output: 30, cached: Some(0), reasoning: Some(20) }));
        assert!(r.spent.first.is_some());
        // Whole, with DeepSeek's cache hits: no first piece.
        let whole = r#"{"choices":[{"message":{"content":"好"}}],"usage":{"prompt_tokens":100,"completion_tokens":30,"prompt_cache_hit_tokens":64}}"#;
        let r = read_whole(whole.as_bytes()).unwrap();
        assert_eq!((r.spent.usage, r.spent.first), (Some(Usage { input: 100, output: 30, cached: Some(64), reasoning: None }), None));
        // Cut short, what it took up to then: a reply too long for the limit has taken the most.
        let cut = format!(
            "{}data: {{\"type\":\"response.incomplete\",\"response\":{{\"incomplete_details\":{{\"reason\":\"max_output_tokens\"}},\"usage\":{{\"input_tokens\":100,\"output_tokens\":4096}}}}}}\n",
            stream.lines().take(2).collect::<Vec<_>>().join("\n") + "\n"
        );
        let f = read_stream(cut.as_bytes(), Format::Responses, Instant::now()).unwrap_err();
        assert_eq!((f.spent.usage.map(|u| u.output), f.spent.first.is_some()), (Some(4096), true), "{}", f.message);
        let whole = r#"{"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"}, "output": [], "usage": {"input_tokens": 100, "output_tokens": 4096}}"#;
        assert_eq!(read_whole(whole.as_bytes()).unwrap_err().spent.usage.map(|u| u.output), Some(4096));
    }
}
