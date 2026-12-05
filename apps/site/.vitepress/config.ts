// The website at juniexd.github.io/NextTodo (docs/deploy.md#官网): Chinese, and English under /en/ with the
// same pages and anchors (docs/design/languages.md#官网readme-和更新日志).

import { defineConfig } from "vitepress";

const releases = "https://github.com/JunieXD/NextTodo/releases/latest";
const qq = "https://qm.qq.com/q/yz6W1Q9NFS";

export default defineConfig({
  base: "/NextTodo/",
  cleanUrls: true,
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/NextTodo/icon.svg" }]],
  // The sponsor page's payment code and avatars go in the page itself (docs/deploy.md#赞助页).
  vite: { build: { assetsInlineLimit: (file) => (file.includes("/sponsors/") ? true : undefined) } },
  locales: {
    root: {
      label: "简体中文",
      lang: "zh-CN",
      title: "NextTodo",
      description: "以先后关系为核心的待办应用，可在本机使用，也可自行部署、多端同步",
      themeConfig: {
        nav: [
          { text: "快速上手", link: "/guide/" },
          { text: "常见问题", link: "/guide/faq" },
          { text: "下载", link: releases },
          { text: "QQ 群", link: qq },
          { text: "赞助", link: "/sponsor" },
        ],
        sidebar: [
          {
            text: "开始",
            items: [
              { text: "快速上手", link: "/guide/" },
              { text: "下载和安装", link: "/guide/install" },
              { text: "基本用法", link: "/guide/basics" },
              { text: "常见问题", link: "/guide/faq" },
            ],
          },
          {
            text: "进阶",
            items: [
              { text: "共享文件夹", link: "/guide/share" },
              { text: "AI 整理", link: "/guide/ai" },
              { text: "接入 agent", link: "/guide/agent" },
            ],
          },
          {
            text: "数据",
            items: [
              { text: "在本机使用", link: "/guide/local" },
              { text: "部署服务器", link: "/guide/server" },
            ],
          },
        ],
        outline: { level: [2, 3], label: "本页内容" },
        docFooter: { prev: "上一篇", next: "下一篇" },
        langMenuLabel: "语言",
        darkModeSwitchLabel: "外观",
        lightModeSwitchTitle: "切换到浅色",
        darkModeSwitchTitle: "切换到深色",
        sidebarMenuLabel: "目录",
        returnToTopLabel: "回到顶部",
        notFound: { title: "页面不存在", quote: "这个地址没有内容，可能已经移走了。", linkText: "回到首页" },
        footer: { message: "以 MIT 许可证开源" },
      },
    },
    en: {
      label: "English",
      lang: "en-US",
      link: "/en/",
      title: "NextTodo",
      description: "A to-do app built around what comes before what. Use it on one device, or run your own server and sync everywhere",
      themeConfig: {
        nav: [
          { text: "Get started", link: "/en/guide/" },
          { text: "FAQ", link: "/en/guide/faq" },
          { text: "Download", link: releases },
          { text: "Sponsor", link: "/en/sponsor" },
        ],
        sidebar: [
          {
            text: "Start",
            items: [
              { text: "Get started", link: "/en/guide/" },
              { text: "Download and install", link: "/en/guide/install" },
              { text: "The basics", link: "/en/guide/basics" },
              { text: "FAQ", link: "/en/guide/faq" },
            ],
          },
          {
            text: "More",
            items: [
              { text: "Shared folders", link: "/en/guide/share" },
              { text: "AI", link: "/en/guide/ai" },
              { text: "Connect agents", link: "/en/guide/agent" },
            ],
          },
          {
            text: "Data",
            items: [
              { text: "Use on this device", link: "/en/guide/local" },
              { text: "Deploy a server", link: "/en/guide/server" },
            ],
          },
        ],
        outline: { level: [2, 3], label: "On this page" },
        footer: { message: "Open source under the MIT license" },
      },
    },
  },
  themeConfig: {
    logo: "/icon.svg",
    socialLinks: [{ icon: "github", link: "https://github.com/JunieXD/NextTodo" }],
    search: {
      provider: "local",
      options: {
        // Chinese has no spaces between words: split it into words as the browser does, English too.
        miniSearch: {
          options: {
            tokenize: (text: string) =>
              [...new Intl.Segmenter("zh", { granularity: "word" }).segment(text)].filter((s) => s.isWordLike).map((s) => s.segment),
          },
        },
        locales: {
          root: {
            translations: {
              button: { buttonText: "搜索", buttonAriaLabel: "搜索" },
              modal: {
                displayDetails: "显示详细列表",
                resetButtonTitle: "清除",
                backButtonTitle: "关闭",
                noResultsText: "没有找到",
                footer: { selectText: "选择", navigateText: "切换", closeText: "关闭" },
              },
            },
          },
        },
      },
    },
  },
});
