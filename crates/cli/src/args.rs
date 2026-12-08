//! The commands and their arguments, as `nexttodo --help` shows them.

use crate::VERSION;
use clap::{Args, Parser, Subcommand};
use nexttodo_core::tr;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "nexttodo", version = VERSION, about = tr!("NextTodo 命令行：查看和管理待办"))]
pub struct Cli {
    #[arg(long, global = true, help = tr!("输出 JSON 数据"))]
    pub json: bool,
    #[arg(
        long,
        global = true,
        value_name = "UUIDv7",
        help = tr!("写操作的改动 ID：报“可能已经生效”时，用错误里给的 ID 重发同一条命令，生效过的不会再生效一次")
    )]
    pub request_id: Option<String>,
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Subcommand)]
pub enum Command {
    #[command(about = tr!("用用户名和密码登录，生成令牌存到配置文件"))]
    Login(LoginArgs),
    #[command(about = tr!("文件夹树"))]
    Tree,
    #[command(about = tr!("列出文件夹里的子文件夹和事项"))]
    Ls(LsArgs),
    #[command(about = tr!("接下来：现在就能做的事项"))]
    Next(NextArgs),
    #[command(about = tr!("日程：今天起几天每天截止的事项，和已逾期的"))]
    Agenda(AgendaArgs),
    #[command(about = tr!("事项详情"))]
    Show(ShowArgs),
    #[command(about = tr!("搜索事项的标题和描述"))]
    Search(SearchArgs),
    #[command(about = tr!("文件夹里的事项和依赖"))]
    Graph(GraphArgs),
    #[command(about = tr!("最近的改动批次，或一个批次的全部改动"))]
    Log(LogArgs),
    #[command(about = tr!("AI 整理的请求：等待、正在整理和失败的"))]
    Jobs,
    #[command(about = tr!("能远程锁定的设备：开没开隐私锁、锁着还是开着"))]
    Devices,
    #[command(about = tr!("远程锁定或解锁一台设备"))]
    Lock(LockArgs),
    #[command(about = tr!("AI 整理调用模型的用量：合计和每次调用的 token、用时和速度"))]
    Usage(UsageArgs),
    #[command(about = tr!("跟着账号的设置：不给选项时列出，给了就改给的，每台设备都跟着变"))]
    Prefs(PrefsArgs),
    #[command(about = tr!("借网盘同步时立即同步"))]
    Sync,
    #[command(about = tr!("添加一个事项"))]
    Add(AddArgs),
    #[command(about = tr!("修改事项"))]
    Edit(EditArgs),
    #[command(about = tr!("标为完成"))]
    Done(DoneArgs),
    #[command(about = tr!("放弃：不做了，和完成一样不再挡着后续；重复的事项整个结束"))]
    Drop(DropArgs),
    #[command(about = tr!("重新打开已完成或放弃的事项"))]
    Reopen(ReopenArgs),
    #[command(about = tr!("跳过重复事项的这一次：顺延到下一次，不算完成"))]
    Skip(SkipArgs),
    #[command(about = tr!("新建文件夹，缺的上级一起建"))]
    Mkdir(MkdirArgs),
    #[command(about = tr!("文件夹或附件改名"))]
    Rename(RenameArgs),
    #[command(about = tr!("移动事项（编号）或文件夹（路径）到另一个文件夹"))]
    Mv(MvArgs),
    #[command(about = tr!("设文件夹的颜色和图标"))]
    Style(StyleArgs),
    #[command(about = tr!("我的标签：各有几项待办，颜色、是否在月历上标出和倒数日"))]
    Tags,
    #[command(about = tr!("新建标签（只给名字），给标签改名（改成已有的就是合并）、设颜色、月历标记和倒数日，或删除标签"))]
    Tag(TagArgs),
    #[command(about = tr!("复制一个事项（编号，带着附件，不连依赖），或者文件夹（路径，连同里面的事项、附件和依赖），事项都是待办"))]
    Cp(CpArgs),
    #[command(about = tr!("删除事项（编号）或文件夹（路径，连同里面的一切）"))]
    Rm(RmArgs),
    #[command(about = tr!("加减依赖"))]
    Dep {
        #[command(subcommand)]
        command: Dep,
    },
    #[command(about = tr!("给事项加附件，每个文件一个批次"))]
    Attach(AttachArgs),
    #[command(about = tr!("删除附件"))]
    Detach(DetachArgs),
    #[command(about = tr!("下载附件"))]
    Download(DownloadArgs),
    #[command(about = tr!("把这个账号自己的数据下载成备份文件：可以在本机模式里恢复，也可以导入别的账号"))]
    Export(ExportArgs),
    #[command(about = tr!("把备份文件（本机模式的备份，或导出的文件）加进这个账号，原有的数据不动"))]
    Import(ImportArgs),
    #[command(about = tr!("按计划批量新建文件夹、事项和依赖"))]
    Apply(ApplyArgs),
    #[command(about = tr!("把自己的文件夹共享给他人，或添加成员、改成员的权限"))]
    Share(ShareArgs),
    #[command(about = tr!("共享人移除成员，不写用户名就是停止共享；成员不写用户名就是自己退出"))]
    Unshare(UnshareArgs),
    #[command(about = tr!("撤销一个批次"))]
    Undo(UndoArgs),
    #[command(about = tr!("MCP 服务器（stdio），转接到 NEXTTODO_URL 的服务器；本机模式的 App 用它接入 agent"))]
    Mcp,
    #[command(about = tr!("教 agent 使用 NextTodo 的 skill"))]
    Skill {
        #[command(subcommand)]
        command: Skill,
    },
}

#[derive(Args)]
pub struct LoginArgs {
    #[arg(long, help = tr!("服务器地址，如 https://todo.example.com"))]
    pub url: Option<String>,
    #[arg(long, default_value = tr!("命令行"), help = tr!("令牌名，会显示在改动记录里"))]
    pub name: String,
    #[arg(long, help = tr!("生成只读令牌"))]
    pub read_only: bool,
}

#[derive(Args)]
pub struct LsArgs {
    #[arg(help = tr!("文件夹路径，默认根目录"))]
    pub folder: Option<String>,
    #[arg(long, help = tr!("包括已完成的"))]
    pub all: bool,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct NextArgs {
    #[arg(long = "folder", num_args = 1.., value_name = tr!("路径"), help = tr!("只列出这些文件夹（含子文件夹）里的事项"))]
    pub folders: Option<Vec<String>>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("只列出带其中任一个标签的事项"))]
    pub tags: Vec<String>,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct AgendaArgs {
    #[arg(long, value_name = tr!("日期"), help = tr!("从哪天起，如 2026-11-01，默认今天；可以早于今天"))]
    pub from: Option<String>,
    #[arg(long, help = tr!("列几天，默认 7，最多 140"))]
    pub days: Option<u32>,
    #[arg(long, help = tr!("每天另列截止在那天、已经完成或放弃的"))]
    pub done: bool,
    #[arg(long = "folder", num_args = 1.., value_name = tr!("路径"), help = tr!("只列出这些文件夹（含子文件夹）里的事项"))]
    pub folders: Option<Vec<String>>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("只列出带其中任一个标签的事项"))]
    pub tags: Vec<String>,
}

#[derive(Args)]
pub struct ShowArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
}

#[derive(Args)]
pub struct SearchArgs {
    #[arg(required = true, help = tr!("关键词"))]
    pub query: Vec<String>,
    #[arg(long, help = tr!("最多列出多少项，默认 50，最多 500"))]
    pub limit: Option<u32>,
}

#[derive(Args)]
pub struct GraphArgs {
    #[arg(help = tr!("文件夹路径，默认全部"))]
    pub folder: Option<String>,
    #[arg(long, help = tr!("包括已完成的"))]
    pub all: bool,
    #[arg(long, help = tr!("输出 Mermaid 流程图"))]
    pub mermaid: bool,
}

#[derive(Args)]
pub struct LogArgs {
    #[arg(help = tr!("只看这一个批次，每类变化列出全部事项"))]
    pub batch: Option<i64>,
    #[arg(short = 'n', default_value_t = 10, help = tr!("条数，最多 100"))]
    pub limit: u32,
    #[arg(long, help = tr!("只列这个批次之前的，用来往前翻"))]
    pub before: Option<i64>,
    #[arg(long, help = tr!("只列删除了事项、文件夹或附件的批次"))]
    pub deleted: bool,
}

#[derive(Args)]
pub struct UsageArgs {
    #[arg(long, help = tr!("列近几天的，默认 30，最多 90"))]
    pub days: Option<u32>,
    #[arg(long, value_parser = ["organize", "tidy", "test"], help = tr!("只列这种调用：organize 是 AI 添加，tidy 是 AI 整理事项，test 是测试配置"))]
    pub kind: Option<String>,
    #[arg(long, help = tr!("只列这个模型的调用"))]
    pub model: Option<String>,
    #[arg(long, value_name = "ID", help = tr!("只列这条之前的，用来往后翻"))]
    pub before: Option<i64>,
}

#[derive(Args)]
pub struct PrefsArgs {
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind_timed", help = tr!("有具体时间的事项默认带的提醒，如 30m 0"))]
    pub remind_timed: Option<Vec<String>>,
    #[arg(long, help = tr!("有具体时间的事项默认不带提醒"))]
    pub no_remind_timed: bool,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind_dated", help = tr!("只有日期的事项默认带的提醒，如 09:00 \"1d 20:00\""))]
    pub remind_dated: Option<Vec<String>>,
    #[arg(long, help = tr!("只有日期的事项默认不带提醒"))]
    pub no_remind_dated: bool,
    #[arg(long, conflicts_with = "no_language", help = tr!("界面的语言，如 zh（{{zh}}）、en（{{en}}）", zh = "简体中文", en = "English"))]
    pub language: Option<String>,
    #[arg(long, help = tr!("语言改回跟随系统"))]
    pub no_language: bool,
    #[arg(long, conflicts_with = "no_accent", help = tr!("主题色：emerald、lime、cyan、blue、indigo、purple、pink、gray，或自己调的 #rrggbb"))]
    pub accent: Option<String>,
    #[arg(long, help = tr!("主题色改回默认"))]
    pub no_accent: bool,
    #[arg(long, value_parser = ["monday", "sunday"], help = tr!("日历里一周从周一还是周日开始"))]
    pub week_start: Option<String>,
    #[arg(long, value_name = "true|false", help = tr!("日历里有没有时间轴视图"))]
    pub time_grid: Option<bool>,
    #[arg(long, value_name = "true|false", help = tr!("日历里标不标节假日"))]
    pub holidays: Option<bool>,
    #[arg(long, value_name = tr!("地区代码"), help = tr!("标哪里的节假日，如 CN（中国大陆，默认）、HK、US，列表见 agent 文档"))]
    pub holiday_region: Option<String>,
    #[arg(long, value_name = "true|false", help = tr!("日历里写不写农历日子和节气"))]
    pub lunar: Option<bool>,
    #[arg(long, value_name = "true|false", help = tr!("事项的勾选圆圈和日历里的事项块用不用所在文件夹的颜色"))]
    pub task_colors: Option<bool>,
    #[arg(long, value_name = "true|false", help = tr!("倒数日：事项行的截止写成还有几天"))]
    pub countdown: Option<bool>,
    #[arg(long, value_name = "0–20", help = tr!("文件夹里最近完成的几项留在原处"))]
    pub keep_done: Option<u8>,
    #[arg(long, value_name = tr!("路径"), conflicts_with = "no_add_to", help = tr!("快速添加固定放进的文件夹，/ 是根目录"))]
    pub add_to: Option<String>,
    #[arg(long, help = tr!("快速添加改回用上次选的文件夹"))]
    pub no_add_to: bool,
    #[arg(long, value_parser = ["top", "bottom"], help = tr!("新建事项没指定位置时排在文件夹的最前 top（默认）还是最后 bottom"))]
    pub new_tasks: Option<String>,
    #[arg(
        long,
        num_args = 1..,
        value_name = tr!("路径"),
        conflicts_with = "no_hidden_from_next",
        help = tr!("不在“接下来”中显示的文件夹，连同子文件夹，整组换掉原来的")
    )]
    pub hidden_from_next: Option<Vec<String>>,
    #[arg(long, help = tr!("每个文件夹都在“接下来”中显示"))]
    pub no_hidden_from_next: bool,
    #[arg(
        long,
        num_args = 1..,
        value_name = tr!("路径"),
        conflicts_with = "no_calendar_only_mine",
        help = tr!("日历和 agenda 里只列我的事项的共享的文件夹，整组换掉原来的")
    )]
    pub calendar_only_mine: Option<Vec<String>>,
    #[arg(long, help = tr!("日历和 agenda 里列出每个共享的文件夹里别人的事项"))]
    pub no_calendar_only_mine: bool,
    #[arg(
        long,
        num_args = 0..,
        value_name = tr!("名字=内容"),
        conflicts_with = "no_tidy_prompts",
        help = tr!("“AI 整理事项”的快捷指令，整组换掉原来的，如 \"整理=把标题改清楚\"；不带值是一条不留")
    )]
    pub tidy_prompts: Option<Vec<String>>,
    #[arg(long, help = tr!("快捷指令改回自带的“整理标题和描述”"))]
    pub no_tidy_prompts: bool,
    #[arg(
        long,
        num_args = 0..,
        value_name = tr!("名字=条件"),
        conflicts_with = "no_filters",
        help = tr!("保存的筛选，整组换掉原来的：条件是文件夹路径和标签，用逗号隔开，如 \"工作早上=/工作,#早上\"；不带值是一个不留")
    )]
    pub filters: Option<Vec<String>>,
    #[arg(long, help = tr!("删掉所有保存的筛选"))]
    pub no_filters: bool,
    #[arg(long, value_parser = ["keep", "drop", "auto"], help = tr!("AI 整理时模型看过的图片整理后留不留：keep 保留，drop 删除，auto 由模型判断（默认）"))]
    pub ai_pictures: Option<String>,
}

#[derive(Args)]
pub struct AddArgs {
    pub title: String,
    #[arg(long, help = tr!("文件夹路径，不存在时一起新建"))]
    pub folder: Option<String>,
    #[arg(short, long, allow_hyphen_values = true, help = tr!("描述，Markdown"))]
    pub description: Option<String>,
    #[arg(
        long,
        help = tr!("开始时间：2026-11-14 或 \"2026-11-14 09:30\"，按农历的写 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天），没到时事项等着", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub start: Option<String>,
    #[arg(
        long,
        conflicts_with = "due_after",
        help = tr!("截止时间：2026-11-20 或 \"2026-11-20 18:00\"，按农历的写 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；配 1lm:1,15 这类重复时，从写的那个月起、不早于开始时间，取这几天里最先到的那天，要定下第一次的写公历日期", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub due: Option<String>,
    #[arg(
        long,
        value_name = tr!("天数"),
        help = tr!("代替 --due：前置（--after）都完成后多久以内截止，30d、2w 或 \"3d 18:00\"，从前置都完成的那天起算，0d 是当天；没有前置时从今天算")
    )]
    pub due_after: Option<String>,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), help = tr!("提醒，可以几个：提前多久 30m、2h、1d、1w 或分钟数（0 是截止时），或截止那天的几点 09:00、提前几天的几点 \"1d 20:00\"；按开始时间算的前面加 start，如 \"start 30m\"；某个时刻提醒一次的写 \"2026-12-15 10:00\""))]
    pub remind: Vec<String>,
    #[arg(
        long,
        value_name = tr!("间隔"),
        help = tr!("重复：1d 每天、2w 每两周、3m 每三个月、1y 每年，1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五，workdays 每个法定工作日（周一到周五，跳过放假、算上补班的周末），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，可以在冒号后写几号（1–30，初一到三十），不写的是截止日期的农历日子：1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五；要有截止时间")
    )]
    pub repeat: Option<String>,
    #[arg(long, requires = "repeat", value_parser = ["due", "done"], help = tr!("下一次从哪天算：due 按截止日期（默认），done 从完成那天"))]
    pub repeat_from: Option<String>,
    #[arg(
        long,
        requires = "repeat",
        value_name = tr!("日期"),
        help = tr!("重复到哪天（YYYY-MM-DD，含这天），不给就一直重复；做完最后一次，事项就完成了")
    )]
    pub repeat_until: Option<String>,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("负责人：共享的文件夹里的共享人或可编辑的成员"))]
    pub assign: Vec<String>,
    #[arg(long = "tag", num_args = 1.., value_name = tr!("标签"), help = tr!("标签，如 早上 电话"))]
    pub tags: Vec<String>,
    #[arg(long, num_args = 1.., value_parser = task, help = tr!("前置事项的编号"))]
    pub after: Vec<String>,
    #[arg(long, num_args = 1.., value_parser = task, help = tr!("后续事项的编号"))]
    pub before: Vec<String>,
}

#[derive(Args)]
pub struct EditArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
    #[arg(long)]
    pub title: Option<String>,
    #[arg(short, long, allow_hyphen_values = true, help = tr!("描述，整段替换"))]
    pub description: Option<String>,
    #[arg(
        long,
        num_args = 2,
        allow_hyphen_values = true,
        value_names = [tr!("原文"), tr!("新文")],
        conflicts_with = "description",
        help = tr!("把描述里恰好出现一次的原文换成新文，可以重复")
    )]
    pub replace: Vec<String>,
    #[arg(long, allow_hyphen_values = true, conflicts_with = "description", help = tr!("在描述末尾另起一行追加"))]
    pub append: Option<String>,
    #[arg(
        long,
        conflicts_with = "no_start",
        help = tr!("开始时间：2026-11-14 或 \"2026-11-14 09:30\"，按农历的写 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；只写日期的去掉原来的几点", lunar = LUNAR, lunar_time = LUNAR_TIME)
    )]
    pub start: Option<String>,
    #[arg(long, help = tr!("清除开始时间"))]
    pub no_start: bool,
    #[arg(long, conflicts_with_all = ["no_due", "due_after"], help = tr!("截止时间：2026-11-20 或 \"2026-11-20 18:00\"，按农历的写 {{lunar}}、\"{{lunar_time}}\"（今天起最近的那天）；配 1lm:1,15 这类重复时，从写的那个月起、不早于开始时间，取这几天里最先到的那天，要定下第一次的写公历日期", lunar = LUNAR, lunar_time = LUNAR_TIME))]
    pub due: Option<String>,
    #[arg(
        long,
        value_name = tr!("天数"),
        conflicts_with = "no_due",
        help = tr!("代替 --due：前置都完成后多久以内截止，30d、2w 或 \"3d 18:00\"，从前置都完成的那天起算，0d 是当天；前置已经都完成或没有前置的，从今天算")
    )]
    pub due_after: Option<String>,
    #[arg(long, help = tr!("清除截止时间，前置完成后几天内的也一样"))]
    pub no_due: bool,
    #[arg(long, num_args = 1.., value_name = tr!("提醒"), conflicts_with = "no_remind", help = tr!("提醒，可以几个：提前多久 30m、2h、1d、1w 或分钟数（0 是截止时），或截止那天的几点 09:00、提前几天的几点 \"1d 20:00\"；按开始时间算的前面加 start，如 \"start 30m\"；某个时刻提醒一次的写 \"2026-12-15 10:00\"，整个换掉原来的"))]
    pub remind: Vec<String>,
    #[arg(long, help = tr!("清除提醒"))]
    pub no_remind: bool,
    #[arg(
        long,
        value_name = tr!("间隔"),
        conflicts_with = "no_repeat",
        help = tr!("重复：1d 每天、2w 每两周、3m 每三个月、1y 每年，1w:1,2,3,4,5 每周一到周五、1w:1,3,5 每周一三五，workdays 每个法定工作日（周一到周五，跳过放假、算上补班的周末），1m:1,15 每月 1 号和 15 号、1m:31 每月最后一天；按农历的在单位前加 l，不写几号的是截止日期的农历日子，1ly 每年农历的这一天、1lm:1,15 农历每月初一和十五")
    )]
    pub repeat: Option<String>,
    #[arg(long, requires = "repeat", value_parser = ["due", "done"], help = tr!("下一次从哪天算：due 按截止日期（默认），done 从完成那天"))]
    pub repeat_from: Option<String>,
    #[arg(
        long,
        requires = "repeat",
        value_name = tr!("日期"),
        help = tr!("重复到哪天（YYYY-MM-DD，含这天），不给就一直重复；做完最后一次，事项就完成了")
    )]
    pub repeat_until: Option<String>,
    #[arg(long, help = tr!("不再重复"))]
    pub no_repeat: bool,
    #[arg(long, requires = "due", help = tr!("重复的事项改截止日期时只改这一次，下一次仍按原来的日子算"))]
    pub this_time: bool,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("加上负责人"))]
    pub assign: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("用户名"), help = tr!("去掉负责人"))]
    pub unassign: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("标签"), help = tr!("加上标签"))]
    pub tag: Vec<String>,
    #[arg(long, num_args = 1.., value_name = tr!("标签"), help = tr!("去掉标签"))]
    pub untag: Vec<String>,
    #[arg(long, num_args = 1..=2, value_name = tr!("时间"), help = tr!("修改完成时间：YYYY-MM-DD 或 YYYY-MM-DD HH:MM"))]
    pub done_at: Vec<String>,
}

#[derive(Args)]
pub struct DoneArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
    #[arg(long, help = tr!("重复的事项结束重复、直接完成，如读完一本书时"))]
    pub end_repeat: bool,
    #[arg(long, num_args = 1..=2, value_name = tr!("时间"), help = tr!("补记完成：YYYY-MM-DD 或 YYYY-MM-DD HH:MM"))]
    pub at: Vec<String>,
}

#[derive(Args)]
pub struct DropArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
    #[arg(long, help = tr!("连同还没结束的后续（后续的后续也算）一起放弃"))]
    pub with_after: bool,
}

#[derive(Args)]
pub struct ReopenArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
}

#[derive(Args)]
pub struct SkipArgs {
    #[arg(required = true, value_parser = task, help = task_help())]
    pub tasks: Vec<String>,
}

#[derive(Args)]
pub struct MkdirArgs {
    pub path: String,
}

#[derive(Args)]
pub struct RenameArgs {
    #[arg(value_name = tr!("文件夹或附件 ID"), help = tr!("文件夹路径；带 --attachment 时是附件 ID"))]
    pub target: String,
    pub name: String,
    #[arg(long, help = tr!("给附件改名"))]
    pub attachment: bool,
}

#[derive(Args)]
pub struct MvArgs {
    #[arg(required = true, num_args = 2.., help = tr!("要移动的事项和文件夹，最后一个是目标文件夹"))]
    pub items: Vec<String>,
}

#[derive(Args)]
pub struct TagArgs {
    #[arg(help = tr!("标签，如 早上"))]
    pub name: String,
    #[arg(long, value_name = tr!("新名字"), help = tr!("改名，我能编辑的事项上都改；改成已有的标签就是合并"))]
    pub rename: Option<String>,
    #[arg(long, value_name = tr!("分组"), conflicts_with_all = ["no_group", "before"], help = tr!("放进这个分组，排在这一组最后"))]
    pub group: Option<String>,
    #[arg(long, conflicts_with = "before", help = tr!("移到未分组"))]
    pub no_group: bool,
    #[arg(long, value_name = tr!("标签"), help = tr!("排到这个标签前面，进它的分组"))]
    pub before: Option<String>,
    #[arg(long, conflicts_with = "no_color", help = tr!("颜色，取值同 style 的 --color"))]
    pub color: Option<String>,
    #[arg(long, help = tr!("改回默认的颜色"))]
    pub no_color: bool,
    #[arg(long, value_name = "true|false", help = tr!("在月历上标出：带这个标签的事项截止的那天，日期下面写上标签名（纪念日、生日）"))]
    pub mark: Option<bool>,
    #[arg(long, value_name = "true|false", help = tr!("倒数日：带这个标签的事项截止显示剩余天数"))]
    pub countdown: Option<bool>,
    #[arg(long, conflicts_with_all = ["rename", "group", "no_group", "before", "color", "no_color", "mark", "countdown"], help = tr!("从我能编辑的事项上去掉这个标签，可以撤销"))]
    pub delete: bool,
}

#[derive(Args)]
pub struct StyleArgs {
    pub folder: String,
    #[arg(
        long,
        conflicts_with = "no_color",
        help = tr!("预设的 red、orange、amber、yellow、lime、green、teal、cyan、blue、indigo、purple、pink、brown、gray，或自己调的 #rrggbb")
    )]
    pub color: Option<String>,
    #[arg(long, help = tr!("改回默认的颜色"))]
    pub no_color: bool,
    #[arg(long, conflicts_with = "no_icon", help = tr!("图标的名字，见 docs/data-model.md 的 folders，如 briefcase、book、house"))]
    pub icon: Option<String>,
    #[arg(long, help = tr!("改回默认的图标"))]
    pub no_icon: bool,
}

#[derive(Args)]
pub struct CpArgs {
    #[arg(value_name = tr!("事项或文件夹"))]
    pub item: String,
    #[arg(value_name = tr!("目标文件夹"), help = tr!("副本放进的文件夹，放在最后；默认事项在原来的文件夹，文件夹在原文件夹的同一层"))]
    pub to: Option<String>,
    #[arg(long, help = tr!("文件夹副本的名字，默认用原名，同一层已有时叫“原名 副本”"))]
    pub name: Option<String>,
}

#[derive(Args)]
pub struct RmArgs {
    #[arg(required = true)]
    pub items: Vec<String>,
}

#[derive(Args)]
pub struct AttachArgs {
    #[arg(value_parser = task, help = task_help())]
    pub task: String,
    #[arg(required = true, value_name = tr!("文件"))]
    pub files: Vec<PathBuf>,
    #[arg(long, help = tr!("附件的名称，默认是文件名；只能和一个文件一起给"))]
    pub name: Option<String>,
}

#[derive(Args)]
pub struct DetachArgs {
    #[arg(required = true, value_name = tr!("附件 ID"))]
    pub attachments: Vec<String>,
}

#[derive(Args)]
pub struct DownloadArgs {
    #[arg(value_name = tr!("附件 ID"))]
    pub id: String,
    #[arg(short, long, help = tr!("存到哪个文件或目录，默认当前目录，用附件的名称"))]
    pub output: Option<PathBuf>,
}

#[derive(Args)]
pub struct ExportArgs {
    #[arg(value_name = tr!("文件"), help = tr!("存到哪个文件，默认当前目录下的 NextTodo-<用户名>-<日期>.tar"))]
    pub file: Option<PathBuf>,
}

#[derive(Args)]
pub struct ImportArgs {
    #[arg(value_name = tr!("备份文件"))]
    pub file: PathBuf,
}

#[derive(Args)]
pub struct ApplyArgs {
    #[arg(help = tr!("YAML 计划文件，- 表示从标准输入读"))]
    pub file: PathBuf,
    #[arg(long, help = tr!("只预览，不保存"))]
    pub dry_run: bool,
}

#[derive(Args)]
pub struct ShareArgs {
    pub folder: String,
    #[arg(required = true, value_name = tr!("用户名"))]
    pub users: Vec<String>,
    #[arg(long, help = tr!("只能查看，不能修改；已是成员的改成这个权限"))]
    pub view: bool,
}

#[derive(Args)]
pub struct UnshareArgs {
    pub folder: String,
    #[arg(value_name = tr!("用户名"))]
    pub users: Vec<String>,
}

#[derive(Args)]
pub struct LockArgs {
    #[arg(help = tr!("设备的名称或 ID，见 nexttodo devices"))]
    pub device: String,
    #[arg(long, help = tr!("解锁：那台设备 2 分钟内联网才会解开"))]
    pub unlock: bool,
}

#[derive(Args)]
pub struct UndoArgs {
    pub batch: i64,
}

#[derive(Subcommand)]
pub enum Skill {
    #[command(about = tr!("装到 agent 的 skill 目录：默认是本机已有的 ~/.claude/skills、~/.codex/skills"))]
    Install {
        #[arg(long, help = tr!("skill 目录，可以给多个"))]
        dir: Vec<PathBuf>,
    },
}

#[derive(Subcommand)]
pub enum Dep {
    #[command(about = tr!("加依赖：前置完成后才能做后续"))]
    Add {
        #[arg(value_parser = task)]
        before: String,
        #[arg(value_parser = task)]
        after: String,
    },
    #[command(about = tr!("删依赖"))]
    Rm {
        #[arg(value_parser = task)]
        before: String,
        #[arg(value_parser = task)]
        after: String,
    },
}

/// Lunar dates as they are written, in Chinese in every language (docs/design/languages.md#翻译哪些).
const LUNAR: &str = "农历八月十五";
const LUNAR_TIME: &str = "农历腊月廿三 18:00";

fn task_help() -> String {
    tr!("事项编号：12 或 #12；他人共享的文件夹里的写成 @alice#42")
}

/// A task by number: `12`, `#12`, or `@alice#42` in a folder someone else shares.
fn task(s: &str) -> Result<String, String> {
    let number = match s.strip_prefix('@') {
        Some(rest) => rest.split_once('#').map(|(_, n)| n),
        None => Some(s.strip_prefix('#').unwrap_or(s)),
    };
    match number.map(str::parse::<i64>) {
        Some(Ok(_)) => Ok(s.to_owned()),
        _ => Err(tr!("“{{s}}”不是事项编号", s = s)),
    }
}

/// Whether an argument is a task rather than a folder path.
pub fn is_task(item: &str) -> bool {
    task(item).is_ok()
}

/// Splits arguments into tasks and folder paths.
pub fn items(items: &[String]) -> (Vec<&str>, Vec<&str>) {
    items.iter().map(String::as_str).partition(|item| is_task(item))
}
