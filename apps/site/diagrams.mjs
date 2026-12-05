// Draws the guide's diagrams into docs/images, the English ones into docs/images/en, each in light and
// dark: `node apps/site/diagrams.mjs`. Change them here; the SVG files are written over.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "..", "..", "docs", "images");
const FONT = `-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", "Segoe UI", Roboto, sans-serif`;

// The site's colors (.vitepress/theme/style.css).
const THEMES = {
  light: { card: "#f5fbf6", line: "#dbe6df", ink: "#1a211d", muted: "#5a655f", brand: "#1b6b51", tint: "#dcefe5", paper: "#ffffff" },
  dark: { card: "#171d1a", line: "#2c3631", ink: "#e1e7e3", muted: "#9ba7a0", brand: "#8bd6b6", tint: "#1f3a30", paper: "#0f1512" },
};

const style = (c) =>
  `.card{fill:${c.card};stroke:${c.line}}.tile{fill:${c.paper};stroke:${c.line}}.i{fill:${c.tint};stroke:${c.brand};stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}` +
  `.k{fill:none;stroke:${c.brand};stroke-width:2;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}.d{fill:none;stroke:${c.brand};stroke-width:2;stroke-linecap:round;stroke-dasharray:2 6}` +
  `.b{fill:${c.brand}}.p{fill:${c.paper}}.chip{fill:${c.tint}}text{font-family:${FONT}}.t{font-size:17px;font-weight:600;fill:${c.ink}}.s{font-size:15px;font-weight:600;fill:${c.ink}}` +
  `.l{font-size:13px;fill:${c.ink};text-anchor:middle}.c{font-size:13.5px;fill:${c.muted}}.ct{font-size:12px;font-weight:500;fill:${c.brand};text-anchor:middle}` +
  `.n{font-size:13px;font-weight:600;fill:${c.paper};text-anchor:middle}.in{font-size:12.5px;font-weight:500;fill:${c.brand};text-anchor:middle}`;

/** Roughly how wide `s` is: Chinese a full size, Latin a bit over half. */
const width = (s, size) => [...s].reduce((w, ch) => w + (/[⺀-￯]/.test(ch) ? size : ch === " " ? size * 0.3 : size * 0.58), 0);

const text = (x, y, cls, s) => `<text x="${x}" y="${y}" class="${cls}">${s}</text>`;
const lines = (x, y, cls, ls, gap = 20) => ls.map((s, i) => text(x, y + i * gap, cls, s)).join("");
const line = (x1, y1, x2, y2, cls = "k") => `<path d="M${x1} ${y1} ${x2} ${y2}" class="${cls}"/>`;
/** A line with an arrowhead at its end. */
function arrow(x1, y1, x2, y2) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const end = (da) => `${(x2 - 7 * Math.cos(a + da)).toFixed(1)} ${(y2 - 7 * Math.sin(a + da)).toFixed(1)}`;
  return `${line(x1, y1, x2, y2)}<path d="M${end(0.6)} ${x2} ${y2} ${end(-0.6)}" class="k"/>`;
}
/** An icon `by` times its size, its lines as thick. */
const scaled = (by, x, y, draw) => `<g transform="translate(${x} ${y}) scale(${by})">${draw(0, 0)}</g>`;

// Icons, centred on (x, y).
const icon = {
  phone: (x, y) => `<rect x="${x - 14}" y="${y - 24}" width="28" height="48" rx="6" class="i"/>${line(x - 5, y + 17, x + 5, y + 17)}`,
  laptop: (x, y) => `<rect x="${x - 28}" y="${y - 22}" width="56" height="36" rx="4" class="i"/><rect x="${x - 36}" y="${y + 16}" width="72" height="6" rx="3" class="b"/>`,
  browser: (x, y) =>
    `<rect x="${x - 28}" y="${y - 20}" width="56" height="40" rx="5" class="i"/>${line(x - 28, y - 9, x + 28, y - 9)}` +
    [0, 5, 10].map((d) => `<circle cx="${x - 21 + d}" cy="${y - 14.5}" r="1.6" class="b"/>`).join(""),
  cloud: (x, y) =>
    `<path d="M${x - 24} ${y + 20}H${x + 26}a15 15 0 0 0 1-30a21 21 0 0 0-40-7a16 16 0 0 0-11 37z" class="i"/>`,
  server: (x, y) =>
    [y - 22, y + 2]
      .map((top) => `<rect x="${x - 26}" y="${top}" width="52" height="20" rx="4" class="i"/><circle cx="${x - 16}" cy="${top + 10}" r="2.2" class="b"/>${line(x + 4, top + 10, x + 16, top + 10)}`)
      .join(""),
  person: (x, y) => `<circle cx="${x}" cy="${y - 9}" r="8" class="i"/><path d="M${x - 15} ${y + 17}c0-16 30-16 30 0z" class="i"/>`,
  agent: (x, y) =>
    `${line(x, y - 13, x, y - 19)}<circle cx="${x}" cy="${y - 21}" r="2.6" class="b"/><rect x="${x - 17}" y="${y - 13}" width="34" height="28" rx="8" class="i"/>` +
    `<circle cx="${x - 7}" cy="${y + 1}" r="2.6" class="b"/><circle cx="${x + 7}" cy="${y + 1}" r="2.6" class="b"/>`,
  file: (x, y) =>
    `<path d="M${x - 14} ${y - 20}h18l10 10v30h-28z" class="i"/><path d="M${x + 4} ${y - 20}v10h10" class="k"/>${line(x - 7, y + 2, x + 7, y + 2)}${line(x - 7, y + 9, x + 7, y + 9)}`,
  key: (x, y) => `<circle cx="${x - 8}" cy="${y}" r="7" class="i"/><path d="M${x - 1} ${y}h15m-4 0v5m-5-5v4" class="k"/>`,
  qr: (x, y, s = 20) => {
    const u = s / 5;
    const cells = ["11101", "10111", "11010", "00111", "11101"];
    return `<rect x="${x - s / 2 - 3}" y="${y - s / 2 - 3}" width="${s + 6}" height="${s + 6}" rx="2" class="p"/>` +
      cells.flatMap((row, r) => [...row].map((on, c) => (on === "1" ? `<rect x="${x - s / 2 + c * u}" y="${y - s / 2 + r * u}" width="${u}" height="${u}" class="b"/>` : ""))).join("");
  },
  folder: (x, y) => `<path d="M${x - 24} ${y - 17}h16l5 6h27v28h-48z" class="i"/>`,
  list: (x, y) =>
    `<rect x="${x - 22}" y="${y - 24}" width="44" height="48" rx="6" class="i"/>` +
    [-11, 1, 13].map((d) => `<circle cx="${x - 10}" cy="${y + d}" r="3" class="b"/>${line(x - 3, y + d, x + 12, y + d)}`).join(""),
  toggle: (x, y) => `<rect x="${x - 12}" y="${y - 7}" width="24" height="14" rx="7" class="b"/><circle cx="${x + 5}" cy="${y}" r="5" class="p"/>`,
};

function svg(w, h, body, c) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><style>${style(c)}</style>${body}</svg>\n`;
}

// The ways to use it, a card each, shown two by two: where the data is and how devices sync.
const MODES = {
  zh: {
    alone: { title: "只用一台设备", chip: "在本机使用", labels: ["手机或电脑", "备份文件"], over: "备份、恢复", caption: ["不用账号，数据只存在这台设备上，", "可以备份成文件，到别处恢复。"] },
    drive: { title: "借网盘同步", chip: "在本机使用", labels: ["手机", "电脑"], inner: "网盘", caption: ["几台设备借坚果云、七牛云这类网盘", "同步，改动几十秒内到。"] },
    lan: { title: "手机连电脑", chip: "在本机使用", labels: ["手机", "电脑", "浏览器"], around: "同一个网络", caption: ["电脑上的 App 当服务器，手机和浏览器", "连进来，实时同步。"] },
    server: { title: "自己的服务器", chip: "连接服务器", labels: ["手机", "电脑和网页", "别人", "agent"], caption: ["各设备和网页版实时同步，能和别人", "共享文件夹，agent 也能接入。"] },
  },
  en: {
    alone: { title: "One device", chip: "On this device", labels: ["Phone or computer", "Backup file"], over: "Back up", caption: ["No account: the data stays on this", "device. Back it up to a file."] },
    drive: { title: "Through a drive", chip: "On this device", labels: ["Phone", "Computer"], inner: "Drive", caption: ["Devices sync through a cloud drive like", "Nutstore or Qiniu, within tens of seconds."] },
    lan: { title: "Phone to computer", chip: "On this device", labels: ["Phone", "Computer", "Browser"], around: "Same network", caption: ["The app on a computer serves phones and", "browsers on the same network, in real time."] },
    server: { title: "Your own server", chip: "Server", labels: ["Phone", "Computer, web", "Others", "Agent"], caption: ["Devices and the web version sync in real", "time; share folders, and connect agents."] },
  },
};

const DRAW = {
  alone: (m) =>
    icon.phone(100, 128) + icon.file(220, 130) + line(126, 130, 194, 130, "d") + text(160, 118, "ct", m.over) + text(100, 176, "l", m.labels[0]) + text(220, 176, "l", m.labels[1]),
  drive: (m) =>
    icon.cloud(160, 86) + text(160, 100, "in", m.inner) + icon.phone(66, 130) + icon.laptop(254, 132) +
    line(86, 116, 128, 102) + line(226, 112, 192, 102) + text(66, 176, "l", m.labels[0]) + text(254, 176, "l", m.labels[1]),
  lan: (m) => {
    const chip = width(m.around, 12) + 20;
    return `<rect x="16" y="66" width="288" height="88" rx="14" class="d"/><rect x="${160 - chip / 2}" y="55" width="${chip}" height="22" rx="11" class="chip"/>${text(160, 70, "ct", m.around)}` +
      icon.phone(52, 112) + icon.laptop(160, 110) + icon.browser(268, 112) + line(72, 112, 116, 112) + line(204, 112, 232, 112) +
      text(52, 176, "l", m.labels[0]) + text(160, 176, "l", m.labels[1]) + text(268, 176, "l", m.labels[2]);
  },
  server: (m) => {
    const xs = [44, 122, 200, 276];
    return icon.server(160, 72) + [icon.phone(44, 136), icon.laptop(122, 136), icon.person(200, 136), icon.agent(276, 138)].join("") +
      [[44, 108], [122, 110], [200, 114], [276, 112]].map(([x, y]) => line(160 + (x - 160) * 0.12, 100, x, y)).join("") +
      xs.map((x, i) => text(x, 176, "l", m.labels[i])).join("");
  },
};

function mode(m, kind, c, captionLines) {
  const h = 206 + captionLines * 20;
  const chip = width(m.chip, 12) + 20;
  const body =
    `<rect x="0.5" y="0.5" width="319" height="${h - 1}" rx="16" class="card"/>${text(20, 38, "t", m.title)}` +
    `<rect x="${300 - chip}" y="22" width="${chip}" height="22" rx="11" class="chip"/>${text(300 - chip / 2, 37, "ct", m.chip)}` +
    DRAW[kind](m) + lines(20, 214, "c", m.caption);
  return svg(320, h, body, c);
}

// Steps, one under another: a picture on the left, what to do on the right.
const STEPS = {
  lan: {
    zh: [
      ["在电脑上打开", ["设置 → 本机模式，打开", "“让其他设备连接”"]],
      ["添加设备", ["点“添加设备”，弹出二维码", "和配对码，10 分钟内有效"]],
      ["手机扫码", ["在手机的登录页点“扫码连接”，", "扫电脑上的二维码"]],
    ],
    en: [
      ["Turn it on", ["Settings → Local mode: turn on", "\"Let other devices connect\""]],
      ["Add a device", ["Click \"Add a device\" for a QR code", "and a pairing code, good for", "10 minutes"]],
      ["Scan on the phone", ["On the phone's sign-in page, tap", "\"Connect by QR code\" and scan"]],
    ],
    tiles: [
      (x, y) => icon.laptop(x, y) + icon.toggle(x, y - 4),
      (x, y) => icon.laptop(x, y) + icon.qr(x, y - 4, 20),
      (x, y) => icon.phone(x, y) + icon.qr(x, y - 2, 15),
    ],
  },
  drive: {
    zh: [
      ["准备网盘", ["坚果云要生成应用密码；", "七牛云、阿里云 OSS 要密钥"]],
      ["第一台设备", ["设置 → 本机模式 → 借网盘", "同步，填好后点“开启同步”"]],
      ["其他设备", ["填同一个网盘和文件夹，", "换上网盘里的数据"]],
    ],
    en: [
      ["Get the drive ready", ["Nutstore needs an app password;", "Qiniu and Aliyun OSS, access keys"]],
      ["The first device", ["Settings → Local mode → Sync", "through a cloud drive: fill it in", "and tap \"Turn on sync\""]],
      ["Other devices", ["Fill in the same drive and folder:", "they take the data on the drive"]],
    ],
    tiles: [
      (x, y) => icon.cloud(x, y + 6) + icon.key(x + 2, y + 10),
      (x, y) => scaled(0.7, x - 18, y + 20, icon.laptop) + scaled(0.55, x + 18, y - 22, icon.cloud) + arrow(x - 10, y + 2, x + 6, y - 10),
      (x, y) => scaled(0.55, x - 18, y - 22, icon.cloud) + scaled(0.75, x + 22, y + 16, icon.phone) + arrow(x - 8, y - 6, x + 8, y + 6),
    ],
  },
  agent: {
    zh: [
      ["生成令牌", ["设置 → agent 接入，", "在“令牌”一组点“生成令牌”"]],
      ["交给 agent", ["复制令牌页上 Claude Code 或", "Codex 的配置，或者用命令行"]],
      ["让 agent 干活", ["改动同步到各台设备，", "提示条上点“撤销”能撤回"]],
    ],
    en: [
      ["Create a token", ["Settings → Agents: click", "\"Create token\" under \"Token\""]],
      ["Give it to the agent", ["Copy the Claude Code or Codex", "setup from the token page, or", "use the command line"]],
      ["Put it to work", ["Its changes sync to every device;", "\"Undo\" on the bar takes them back"]],
    ],
    tiles: [
      (x, y) => scaled(1.7, x + 2, y, icon.key),
      (x, y) => icon.agent(x - 16, y + 4) + icon.key(x + 22, y + 16),
      (x, y) => icon.agent(x - 20, y + 6) + scaled(0.75, x + 22, y + 2, icon.list),
    ],
  },
  share: {
    zh: [
      ["共享文件夹", ["文件夹的“…”菜单里选“共享…”，", "输入对方的用户名"]],
      ["对方马上看到", ["在对方的“共享给我”里，", "可编辑还是只能看由你选"]],
      ["分工", ["设了负责人的事项，只列在", "负责人的“接下来”里"]],
    ],
    en: [
      ["Share a folder", ["In the folder's \"…\" menu, pick", "\"Share…\" and enter a username"]],
      ["They see it at once", ["In their \"Shared with me\"; you", "pick \"Can edit\" or \"View only\""]],
      ["Split the work", ["A task with assignees is listed", "only in their \"Next\""]],
    ],
    tiles: [
      (x, y) => icon.folder(x - 4, y + 2) + scaled(0.6, x + 24, y + 22, icon.person),
      (x, y) => icon.person(x - 22, y + 2) + scaled(0.8, x + 18, y + 4, icon.folder),
      (x, y) => icon.list(x - 8, y + 2) + scaled(0.55, x + 24, y + 24, icon.person),
    ],
  },
};

/** How wide the steps are: English takes more room. */
const STEPS_WIDTH = { zh: 360, en: 400 };

function steps(w, rows, tiles, c) {
  const h = 16 + rows.length * 112;
  let body = `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="16" class="card"/>`;
  rows.forEach(([title, more], i) => {
    const y = 16 + i * 112;
    if (i > 0) body += line(66, y - 16, 66, y, "d");
    body += `<rect x="16.5" y="${y + 0.5}" width="99" height="95" rx="12" class="tile"/>${tiles[i](66, y + 50)}`;
    body += `<circle cx="140" cy="${y + 21}" r="11" class="b"/>${text(140, y + 25.5, "n", i + 1)}${text(160, y + 27, "s", title)}${lines(132, y + 54, "c", more)}`;
  });
  return svg(w, h, body, c);
}

for (const [lang, dir] of [["zh", OUT], ["en", join(OUT, "en")]]) {
  for (const [theme, c] of Object.entries(THEMES)) {
    const captionLines = Math.max(...Object.values(MODES[lang]).map((m) => m.caption.length));
    for (const kind of Object.keys(DRAW)) writeFileSync(join(dir, `modes-${kind}-${theme}.svg`), mode(MODES[lang][kind], kind, c, captionLines));
    for (const [name, s] of Object.entries(STEPS)) writeFileSync(join(dir, `steps-${name}-${theme}.svg`), steps(STEPS_WIDTH[lang], s[lang], s.tiles, c));
  }
}
