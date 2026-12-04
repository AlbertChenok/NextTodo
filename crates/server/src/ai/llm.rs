//! The providers' OpenAI-compatible chat APIs: what to send each of them, and reading the answer.
//! See `docs/ai.md#模型配置`.

use std::io::{BufRead, BufReader, ErrorKind};
use std::net::IpAddr;
use std::time::{Duration, Instant};

use nexttodo_core::tr;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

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
pub struct Prompt {
    pub system: String,
    pub user: String,
    pub pictures: Vec<Picture>,
}

/// A picture the user gives: the words saying which it is, then the picture as a `data:` URL.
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

/// Where chats go: the provider's API, or a stand-in in tests. Calls block.
pub trait Api: Send + Sync {
    /// The model's answer, with `json` when the prompt asks for JSON.
    fn chat(&self, c: &Config, prompt: &Prompt, json: bool, timeout: Duration) -> Result<Reply, Failure>;
    fn models(&self, e: Endpoint) -> Result<Vec<String>, Failure>;
}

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

/// The API at the address the user gives: no redirects, and only so much read back.
pub struct Http {
    /// Public addresses over HTTPS only, on a server: several people use it, and none of them is to
    /// reach into the network it runs in. Not where its administrator allows that, for a model on
    /// that network, nor in local mode, where the device's user is the only one, and a proxy there
    /// may give every name an address of its own (fake-ip, in `198.18.0.0/15`).
    pub public_only: bool,
}

/// How much of the model's answer is taken.
const MAX_ANSWER: usize = 1 << 20;
/// How much is read from a stream, which repeats a lot around the few characters of each piece.
const MAX_STREAM: u64 = 64 << 20;
/// How much of an error answer is read.
const MAX_ERROR: u64 = 64 << 10;

/// IPv4 blocks not reachable from anywhere, from IANA's special-purpose registry: address and
/// prefix length. Multicast and the reserved 240.0.0.0/4, the broadcast address in it, close it.
const V4_NOT_PUBLIC: [([u8; 4], u32); 15] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 0, 2, 0], 24),
    ([192, 88, 99, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([198, 51, 100, 0], 24),
    ([203, 0, 113, 0], 24),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

/// Whether `ip` is reachable from anywhere, not only from the server or its network. IPv6 has to
/// be global unicast (`2000::/3`), outside the blocks in it set aside for protocols (`2001::/23`),
/// documentation (`2001:db8::/32`, `3fff::/20`) and 6to4 (`2002::/16`), which may lead to IPv4 ones.
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let n = u32::from(v4);
            !V4_NOT_PUBLIC.iter().any(|&(block, len)| n >> (32 - len) == u32::from_be_bytes(block) >> (32 - len))
        }
        IpAddr::V6(v6) => match (v6.to_ipv4_mapped(), v6.segments()) {
            (Some(v4), _) => public(v4.into()),
            (None, [a, b, ..]) => {
                a & 0xe000 == 0x2000 && !(a == 0x2001 && (b < 0x200 || b == 0xdb8)) && a != 0x2002 && !(a == 0x3fff && b < 0x1000)
            }
        },
    }
}

fn not_public() -> String {
    tr!("接口地址不是公网地址，服务器不会访问；内网里的模型要服务器管理员放行")
}

fn not_https() -> String {
    tr!("服务器只访问 https:// 的接口地址；内网里的模型要服务器管理员放行")
}

/// Resolves names as usual and, told to, keeps only public addresses, whatever a name resolves to.
/// The connection goes to the addresses kept, so a name resolving differently later changes nothing.
#[derive(Debug)]
struct Addresses {
    names: DefaultResolver,
    public_only: bool,
}

impl Resolver for Addresses {
    fn resolve(&self, uri: &Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let mut kept = self.empty();
        for addr in self.names.resolve(uri, config, timeout)?.iter().filter(|a| !self.public_only || public(a.ip())) {
            kept.push(*addr);
        }
        if kept.is_empty() {
            return Err(ureq::Error::Io(std::io::Error::new(ErrorKind::PermissionDenied, not_public())));
        }
        Ok(kept)
    }
}

fn agent(timeout: Duration, public_only: bool) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .https_only(public_only)
        // It connects itself, so that the addresses are the ones checked.
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(timeout))
        .build();
    ureq::Agent::with_parts(config, DefaultConnector::default(), Addresses { names: DefaultResolver::default(), public_only })
}

/// Why the API could not be reached, in words for the user. The network's own go to the log, where
/// they help: to the user they mean little.
fn transport(e: ureq::Error) -> Failure {
    Failure::new(match e {
        ureq::Error::Timeout(_) => tr!("接口超时，请稍后重试"),
        ureq::Error::BodyExceedsLimit(_) => tr!("接口的回复过长"),
        ureq::Error::Io(e) if e.kind() == ErrorKind::PermissionDenied => not_public(),
        ureq::Error::RequireHttpsOnly(_) => not_https(),
        ureq::Error::HostNotFound => tr!("无法解析接口地址的域名，请检查接口地址"),
        ureq::Error::Tls(_) | ureq::Error::Rustls(_) => tr!("接口的 HTTPS 证书无效，请检查接口地址"),
        e => {
            tracing::warn!("can't reach the model's API: {e}");
            tr!("无法连接接口，请检查接口地址和网络")
        }
    })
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
        // Not followed: the address is another than the provider's own.
        300..=399 => tr!("接口地址有误，请按服务商的文档填写"),
        401 => tr!("API 密钥无效"),
        402 => tr!("账户余额不足"),
        403 => tr!("API 密钥没有权限"),
        404 => tr!("接口地址或模型名称有误"),
        429 => tr!("请求过于频繁或额度已用完，请稍后重试"),
        500..=599 => tr!("服务商暂时不可用，请稍后重试"),
        _ => return None,
    })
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

impl Http {
    fn send(&self, c: &Config, req: ureq::RequestBuilder<ureq::typestate::WithBody>, body: &Value) -> Result<ureq::Body, Failure> {
        let res = req
            .header("Authorization", format!("Bearer {}", c.api_key))
            .content_type("application/json")
            .send(body.to_string())
            .map_err(transport)?;
        Self::accepted(res)
    }

    fn accepted(res: ureq::http::Response<ureq::Body>) -> Result<ureq::Body, Failure> {
        let status = res.status().as_u16();
        let mut body = res.into_body();
        if (200..300).contains(&status) {
            return Ok(body);
        }
        let text = body.with_config().limit(MAX_ERROR).lossy_utf8(true).read_to_string().unwrap_or_default();
        Err(refused(status, &text))
    }

    fn answer(&self, c: &Config, prompt: &Prompt, json: bool, timeout: Duration) -> Result<Reply, Failure> {
        let p = c.check().map_err(Failure::new)?;
        let path = match c.format {
            Format::Chat => "/chat/completions",
            Format::Responses => "/responses",
        };
        let began = Instant::now();
        let body = self.send(c, agent(timeout, self.public_only).post(c.endpoint().url(path)), &body(c, p, prompt, json))?;
        let streamed = body.mime_type() == Some("text/event-stream");
        let reader = body.into_with_config().limit(MAX_STREAM).reader();
        let reply = if streamed { read_stream(BufReader::new(reader), c.format, began)? } else { read_whole(reader)? };
        if reply.text.len() > MAX_ANSWER {
            return Err(Failure { spent: reply.spent, ..Failure::new(tr!("模型的回复过长")) });
        }
        Ok(reply)
    }

    fn list(&self, e: Endpoint) -> Result<Vec<String>, Failure> {
        let res = agent(Duration::from_secs(20), self.public_only)
            .get(e.url("/models"))
            .header("Authorization", format!("Bearer {}", e.api_key))
            .call()
            .map_err(transport)?;
        let text = Self::accepted(res)?.with_config().limit(MAX_ERROR * 16).read_to_string().map_err(transport)?;
        let v: Value = serde_json::from_str(&text).map_err(|_| Failure::new(tr!("接口返回的模型列表无法识别")))?;
        let mut ids: Vec<String> = v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(str::to_owned)).collect();
        ids.sort();
        Ok(ids)
    }
}

impl Api for Http {
    fn chat(&self, c: &Config, prompt: &Prompt, json: bool, timeout: Duration) -> Result<Reply, Failure> {
        self.answer(c, prompt, json, timeout).map_err(|f| f.without(&c.api_key))
    }

    fn models(&self, e: Endpoint) -> Result<Vec<String>, Failure> {
        self.list(e).map_err(|f| f.without(e.api_key))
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

/// What a stream of server-sent events adds up to, begun at `began`, and what it took, cut off or not.
fn read_stream(reader: impl BufRead, format: Format, began: Instant) -> Result<Reply, Failure> {
    let mut spent = Spent::default();
    match read_events(reader, format, began, &mut spent) {
        Ok(text) => Ok(Reply { text, spent }),
        Err(f) => Err(Failure { spent, ..f }),
    }
}

/// The text of a stream of server-sent events, `spent` keeping what it took as it comes. In the Responses
/// format it ends saying what became of the answer, and what it took: without that, it was cut off. In
/// the Chat format, what it took comes in a piece of its own, the last.
fn read_events(reader: impl BufRead, format: Format, began: Instant, spent: &mut Spent) -> Result<String, Failure> {
    let mut answer = String::new();
    for line in reader.lines() {
        let line = line.map_err(|e| Failure::new(tr!("读取接口回复时出错：{{error}}", error = e)))?;
        let Some(data) = line.strip_prefix("data:").map(str::trim) else { continue };
        if data == "[DONE]" {
            break;
        }
        let v: Value = serde_json::from_str(data).map_err(|_| unreadable())?;
        // The Chat format's, or the Responses format's, at its end however it ends.
        spent.usage = Usage::of(&v["usage"]).or_else(|| Usage::of(&v["response"]["usage"])).or(spent.usage);
        if !v["error"].is_null() {
            return Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v))));
        }
        // The Responses format's ends and the text as it comes, else the Chat format's.
        match v["type"].as_str() {
            Some("error") => return Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v)))),
            Some("response.failed") => return Err(Failure::new(tr!("接口报错：{{message}}", message = api_message(&v["response"])))),
            Some("response.incomplete") => return Err(incomplete(&v["response"])),
            Some("response.completed") => return Ok(answer),
            _ => {}
        }
        let delta = &v["choices"][0]["delta"];
        let said = |key| delta[key].as_str().is_some_and(|s| !s.is_empty());
        if spent.first.is_none()
            && (v["type"].as_str().is_some_and(|t| t.ends_with(".delta"))
                || ["content", "reasoning_content", "reasoning"].into_iter().any(said))
        {
            spent.first = Some(began.elapsed());
        }
        let piece = if v["type"] == "response.output_text.delta" { v["delta"].as_str() } else { delta["content"].as_str() };
        if let Some(piece) = piece {
            answer.push_str(piece);
            if answer.len() > MAX_ANSWER {
                return Err(Failure::new(tr!("模型的回复过长")));
            }
        }
    }
    match format {
        Format::Chat => Ok(answer),
        Format::Responses => Err(Failure::new(tr!("接口的回复不完整"))),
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
    use super::*;
    use std::io::{Read, Write};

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
    fn only_public_addresses_are_called() {
        let public_ones =
            ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "223.255.255.255", "2606:4700::1111", "2001:4860::8888", "::ffff:1.1.1.1"];
        for ip in public_ones {
            assert!(public(ip.parse().unwrap()), "{ip}");
        }
        let private = [
            "127.0.0.1",
            "10.1.2.3",
            "172.17.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.100.1.1",
            "0.0.0.0",
            "198.18.0.1",
            "198.19.255.255",
            "192.0.2.1",
            "240.0.0.1",
            "255.255.255.255",
            "224.0.0.1",
            "::",
            "::1",
            "fd00::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
            "2002:a00:1::",
            "3fff::1",
            "64:ff9b::a00:1",
            "::ffff:10.0.0.1",
        ];
        for ip in private {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        for url in ["https://127.0.0.1:9/v1", "https://localhost:9/v1", "https://[::1]:9/v1"] {
            let e = Endpoint { base_url: url, api_key: "k" };
            assert_eq!(Http { public_only: true }.models(e).unwrap_err().message, not_public(), "{url}");
            // In local mode it is called: nothing listens there.
            assert!(Http { public_only: false }.models(e).unwrap_err().message.starts_with("无法连接接口"), "{url}");
        }
    }

    /// Plain HTTP, such as a local model's, only where the network is open too.
    #[test]
    fn plain_http_only_where_the_network_is_open() {
        let model = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", model.local_addr().unwrap());
        let e = Endpoint { base_url: &url, api_key: "k" };
        assert_eq!(Http { public_only: true }.models(e).unwrap_err().message, not_https());
        std::thread::spawn(move || {
            let (mut s, _) = model.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            let body = r#"{"data":[{"id":"llama3"}]}"#;
            write!(s, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
        });
        assert_eq!(Http { public_only: false }.models(e).unwrap(), ["llama3"]);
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
