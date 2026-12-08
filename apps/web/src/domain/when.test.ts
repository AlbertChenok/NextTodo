import { describe, expect, test } from "vitest";
import { without } from "./text";
import { findDue } from "./when";

// Tuesday 8 December 2026, 10:00.
const now = { today: "2026-12-08", time: "10:00" };
const read = (text: string, weekStart: "monday" | "sunday" = "monday") => {
  const w = findDue(text, now, weekStart);
  return w && { written: text.slice(w.from, w.to), date: w.date, time: w.time, rest: without(text, w).trim() };
};

describe("a due written in a title", () => {
  test.each([
    ["明天下午 3 点交报告", "明天下午 3 点", "2026-12-09", "15:00", "交报告"],
    ["交报告 后天", "后天", "2026-12-10", undefined, "交报告"],
    ["大后天上午10点体检", "大后天上午10点", "2026-12-11", "10:00", "体检"],
    ["今晚8点看球", "今晚8点", "2026-12-08", "20:00", "看球"],
    ["明早 7:30 跑步", "明早 7:30", "2026-12-09", "07:30", "跑步"],
    ["明晚聚餐", "明晚", "2026-12-09", undefined, "聚餐"],
    ["中午1点吃饭", "中午1点", "2026-12-08", "13:00", "吃饭"],
    ["周五开会", "周五", "2026-12-11", undefined, "开会"],
    ["星期二交", "星期二", "2026-12-08", undefined, "交"],
    ["礼拜一 15:00 例会", "礼拜一 15:00", "2026-12-14", "15:00", "例会"],
    ["周日打扫", "周日", "2026-12-13", undefined, "打扫"],
    ["下周五复盘", "下周五", "2026-12-18", undefined, "复盘"],
    ["12月25日聚会", "12月25日", "2026-12-25", undefined, "聚会"],
    ["12/1 续费", "12/1", "2027-12-01", undefined, "续费"],
    ["12月8号晚上9点半", "12月8号晚上9点半", "2026-12-08", "21:30", ""],
    ["12 月 25 日 聚会", "12 月 25 日", "2026-12-25", undefined, "聚会"],
    ["25号还信用卡", "25号", "2026-12-25", undefined, "还信用卡"],
    ["5号交房租", "5号", "2027-01-05", undefined, "交房租"],
    ["15:00 面试", "15:00", "2026-12-08", "15:00", "面试"],
    ["9点30分 站会", "9点30分", "2026-12-09", "09:30", "站会"],
    ["10:00 站会", "10:00", "2026-12-09", "10:00", "站会"],
    ["11点15 取快递", "11点15", "2026-12-08", "11:15", "取快递"],
    ["Call Bob tomorrow 3pm", "tomorrow 3pm", "2026-12-09", "15:00", "Call Bob"],
    ["Report today", "today", "2026-12-08", undefined, "Report"],
    ["Pay rent next Friday at 9:30am", "next Friday at 9:30am", "2026-12-18", "09:30", "Pay rent"],
    ["Gym fri", "fri", "2026-12-11", undefined, "Gym"],
    ["Lunch 12pm", "12pm", "2026-12-08", "12:00", "Lunch"],
    ["Flight 12am", "12am", "2026-12-09", "00:00", "Flight"],
    ["Call team 2 tomorrow 3pm", "tomorrow 3pm", "2026-12-09", "15:00", "Call team 2"],
    ["Release v2 friday 3pm", "friday 3pm", "2026-12-11", "15:00", "Release v2"],
  ])("%s", (text, written, date, time, rest) => {
    expect(read(text)).toEqual({ written, date, time, rest });
  });

  test("next week's day is of the week as the calendar starts it", () => {
    expect(read("下周日")?.date).toBe("2026-12-20");
    expect(read("下周日", "sunday")?.date).toBe("2026-12-13");
  });

  test.each([
    "每周五开会",
    "上周五的会",
    "去 3 号楼开会",
    "坐2号线",
    "today's report",
    "Thus it goes",
    "sat on it",
    "Buy sun cream",
    "2月30日",
    "13月1日",
    "2025年12月25日",
    "3点5",
    "版本 1.2.3",
    "中午3点",
    "2025年12月25号的发票",
    "复查2月30号的记录",
    "检查第3点建议",
    "检查第 3 点建议",
  ])("not in %s", (text) => {
    expect(findDue(text, now, "monday")).toBeNull();
  });

  test("only the first counts, and one left as words is passed over, all of it", () => {
    expect(read("明天 周五")?.written).toBe("明天");
    const w = findDue("明天下午3点 周五", now, "monday", ["明天下午3点"]);
    expect(w).toMatchObject({ from: 7, date: "2026-12-11" });
  });

  test("an emoji beside it is a character apart, whole", () => {
    expect(read("😀tomorrow 3pm report")).toMatchObject({ written: "tomorrow 3pm", date: "2026-12-09", time: "15:00" });
  });

  test("none is read in what is taken, as a tag", () => {
    const text = "任务 #周五 明天";
    expect(findDue(text, now, "monday", [], [{ from: 3, to: 6 }])).toMatchObject({ from: 7, date: "2026-12-09" });
  });

  test("a time without a day is today's while still to come", () => {
    expect(findDue("10:01", now, "monday")?.date).toBe("2026-12-08");
    expect(findDue("10:01", { today: now.today }, "monday")?.date).toBe("2026-12-09");
  });
});
