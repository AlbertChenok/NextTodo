# /// script
# requires-python = ">=3.9"
# dependencies = ["holidays==0.83"]
# ///
"""Writes src/regions.json, the public holidays of the regions other than mainland China
(docs/design/repeat.md#其他地区), from python-holidays: `uv run crates/core/regions.py`."""

import json
import re
from pathlib import Path

import holidays

YEARS = range(2026, 2036)

# In the order the settings list them, with their names.
REGIONS = {
    "HK": ("香港", "Hong Kong"),
    "MO": ("澳门", "Macao"),
    "TW": ("台湾", "Taiwan"),
    "SG": ("新加坡", "Singapore"),
    "MY": ("马来西亚", "Malaysia"),
    "JP": ("日本", "Japan"),
    "KR": ("韩国", "South Korea"),
    "TH": ("泰国", "Thailand"),
    "VN": ("越南", "Vietnam"),
    "ID": ("印度尼西亚", "Indonesia"),
    "PH": ("菲律宾", "Philippines"),
    "IN": ("印度", "India"),
    "AE": ("阿联酋", "United Arab Emirates"),
    "US": ("美国", "United States"),
    "CA": ("加拿大", "Canada"),
    "MX": ("墨西哥", "Mexico"),
    "BR": ("巴西", "Brazil"),
    "GB": ("英国", "United Kingdom"),
    "IE": ("爱尔兰", "Ireland"),
    "FR": ("法国", "France"),
    "DE": ("德国", "Germany"),
    "IT": ("意大利", "Italy"),
    "ES": ("西班牙", "Spain"),
    "NL": ("荷兰", "Netherlands"),
    "CH": ("瑞士", "Switzerland"),
    "SE": ("瑞典", "Sweden"),
    "RU": ("俄罗斯", "Russia"),
    "AU": ("澳大利亚", "Australia"),
    "NZ": ("新西兰", "New Zealand"),
}

# Chinese names for the English ones, the region's own where one name means different days.
CHINESE = {
    "29 of Lunar New Year": "腊月廿九",
    "All Saints' Day": "诸圣节",
    "All Souls' Day": "万灵节",
    "ANZAC Day": "澳新军团日",
    "Anzac Day": "澳新军团日",
    "Arafat Day": "阿拉法特日",
    "Armistice Day": "停战纪念日",
    "Asarnha Bucha": "三宝佛节",
    "Ascension Day": "耶稣升天节",
    "Ashura": "阿舒拉节",
    "Assumption Day": "圣母升天节",
    "Assunzione della Vergine": "圣母升天节",
    "August Bank Holiday": "八月银行假日",
    "Australia Day": "澳大利亚日",
    "Autumnal Equinox Day": "秋分日",
    "Benito Juárez's birthday": "华雷斯诞辰",
    "Birthday of HM Yang di-Pertuan Agong": "最高元首诞辰",
    "Black Saturday": "黑色星期六",
    "Bonifacio Day": "博尼法西奥日",
    "Boxing Day": "节礼日",
    "Bridge Public Holiday": "特别假日",
    "Buddha Purnima": "佛诞节",
    "Buddha's Birthday": "佛诞",
    "Buddhist Lent Day": "守夏节",
    "Canada Day": "加拿大日",
    "Capodanno": "元旦",
    "Chakri Memorial Day": "却克里王朝纪念日",
    "Change of Federal Government": "联邦政府换届日",
    "Children's Day": "儿童节",
    "Chinese New Year": "春节",
    "Chinese New Year (Second Day)": "年初二",
    "Chinese New Year's Day": "春节",
    "Chinese New Year's Eve": "除夕",
    "Christmas": "圣诞节",
    "Christmas Day": "圣诞节",
    "Christmas Eve": "平安夜",
    "Chuseok": "秋夕",
    "Columbus Day": "哥伦布日",
    "Coming of Age Day": "成人节",
    "Confucius' Birthday": "孔子诞辰",
    "Constitution Day": "宪法日",
    "Coronation Day": "加冕日",
    "Culture Day": "文化日",
    "Day after New Year's Day": "元旦次日",
    "Day of Silence": "静居日",
    "Day of Valor": "英勇日",
    "Deepavali": "屠妖节",
    "Defender of the Fatherland Day": "祖国保卫者日",
    "Diwali": "屠妖节",
    "Double Ninth Festival": "重阳节",
    "Dragon Boat Festival": "端午节",
    "Dussehra": "十胜节",
    "Easter Monday": "复活节星期一",
    "Easter Sunday": "复活节",
    "Eid al-Adha": "宰牲节",
    "Eid al-Adha Holiday": "宰牲节假期",
    "Eid al-Fitr": "开斋节",
    "Eid al-Fitr (Second Day)": "开斋节第二天",
    "Eid al-Fitr Holiday": "开斋节假期",
    "Eid al-Fitr Second Day": "开斋节第二天",
    "Emperor's Birthday": "天皇诞生日",
    "Epifania del Signore": "主显节",
    "Epiphany": "主显节",
    "Festa dei Lavoratori": "劳动节",
    "Festa della Liberazione": "解放日",
    "Festa della Repubblica": "共和国日",
    "Fifth Day of Lunar New Year": "年初五",
    "Foundation Day": "建国纪念日",
    "Founding Day of the Republic of China": "元旦",
    "Fourth Day of Lunar New Year": "年初四",
    "Gandhi Jayanti": "甘地诞辰",
    "German Unity Day": "德国统一日",
    "Good Friday": "耶稣受难日",
    "Greenery Day": "绿之日",
    "Guru Nanak Jayanti": "那纳克诞辰",
    "Hangul Day": "韩文日",
    "HM King Bhumibol Adulyadej Memorial Day": "普密蓬国王纪念日",
    "HM King Bhumibol Adulyadej the Great's Birthday": "普密蓬国王诞辰",
    "HM King Chulalongkorn Memorial Day": "朱拉隆功纪念日",
    "HM King Maha Vajiralongkorn's Birthday": "国王诞辰",
    "HM Queen Sirikit The Queen Mother's Birthday": "太后诞辰",
    "HM Queen Suthida's Birthday": "王后诞辰",
    "Holiday of Spring and Labor": "劳动节",
    "Hong Kong S.A.R. Establishment Day": "回归纪念日",
    "Hung Kings' Commemoration Day": "雄王节",
    "Immacolata Concezione": "圣母无原罪节",
    "Immaculate Conception": "圣母无原罪节",
    "Independence Day": "独立日",
    "Independence Movement Day": "三一节",
    "International Labor Day": "劳动节",
    "International Women's Day": "妇女节",
    "Islamic New Year": "伊斯兰新年",
    "Isra' and Mi'raj": "登霄节",
    "Janmashtami": "黑天节",
    "June Bank Holiday": "六月银行假日",
    "Juneteenth National Independence Day": "六月节",
    "King's Birthday": "国王诞辰",
    "King's Day": "国王节",
    "Korean New Year": "春节",
    "Labor Day": "劳动节",
    "Labor Thanksgiving Day": "勤劳感谢日",
    "Labour Day": "劳动节",
    "Liberation Day": "解放日",
    "Liberation Day/Reunification Day": "南方解放日",
    "Local Election Day": "地方选举日",
    "Lunar New Year": "春节",
    "Lunar New Year's Eve": "除夕",
    "Lunedì dell'Angelo": "复活节星期一",
    "Macao S.A.R. Establishment Day": "回归纪念日",
    "Maha Shivaratri": "湿婆节",
    "Mahavir Jayanti": "大雄诞辰",
    "Makha Bucha": "万佛节",
    "Malaysia Day": "马来西亚日",
    "Marine Day": "海之日",
    "Martin Luther King Jr. Day": "马丁·路德·金日",
    "Matariki": "玛塔里基",
    "Maundy Thursday": "濯足节",
    "May Day": "五一节",
    "Memorial Day": "阵亡将士纪念日",
    "Mid-Autumn Festival": "中秋节",
    "Midsummer Day": "仲夏节",
    "Midsummer Eve": "仲夏夜",
    "Mountain Day": "山之日",
    "Natale": "圣诞节",
    "National Assembly Election Day": "国会选举日",
    "National Children's Day": "儿童节",
    "National Day": "国庆日",
    "National Day of Sweden": "国庆日",
    "National Day of the People's Republic of China": "国庆日",
    "National Day of Zumbi and Black Awareness": "黑人意识日",
    "National Father's Day": "父亲节",
    "National Foundation Day": "开天节",
    "National Heroes Day": "英雄节",
    "National Holiday": "国民休日",
    "National Labor Day": "劳动节",
    "National Mother's Day": "母亲节",
    "New Year Holidays": "新年假期",
    "New Year's Day": "元旦",
    "New Year's Eve": "新年前夜",
    "Ninoy Aquino Day": "阿基诺日",
    "October Bank Holiday": "十月银行假日",
    "Our Lady of Aparecida": "圣母显灵节",
    "Pancasila Day": "建国五原则日",
    "Pasqua di Resurrezione": "复活节",
    "Peace Memorial Day": "和平纪念日",
    "Presidential Election Day": "总统选举日",
    "Prophet Muhammad's Birthday": "圣纪节",
    "Prophet's Birthday": "圣纪节",
    "Republic Day": "共和国日",
    "Republic Proclamation Day": "共和国宣言日",
    "Respect for the Aged Day": "敬老日",
    "Revolution Day": "革命纪念日",
    "Rizal Day": "黎刹日",
    "Russia Day": "俄罗斯日",
    "Saint Brigid's Day": "圣布里吉德节",
    "Saint Patrick's Day": "圣帕特里克节",
    "Saint Stephen's Day": "圣斯德望节",
    "Santo Stefano": "圣斯德望节",
    "Second Day of Christmas": "圣诞节第二天",
    "Second Day of Lunar New Year": "年初二",
    "Showa Day": "昭和日",
    "Songkran Festival": "泼水节",
    "Sports Day": "体育日",
    "Spring Bank Holiday": "春季银行假日",
    "Substitute Holiday": "补假",
    "Taiwan Restoration and Guningtou Victory Memorial Day": "光复节",
    "Thanksgiving Day": "感恩节",
    "The Buddha's Birthday": "佛诞",
    "The day following Good Friday": "耶稣受难节翌日",
    "The Day following Mid-Autumn Festival": "中秋节翌日",
    "The day preceding Chuseok": "秋夕假期",
    "The day preceding Korean New Year": "春节假期",
    "The first weekday after Christmas Day": "节礼日",
    "The fourth day of Chinese New Year": "年初四",
    "The Second Day following Mid-Autumn Festival": "中秋节后第二日",
    "The second day of Chinese New Year": "年初二",
    "The second day of Chuseok": "秋夕假期",
    "The second day of Korean New Year": "春节假期",
    "The third day of Chinese New Year": "年初三",
    "Third Day of Lunar New Year": "年初三",
    "Tiradentes' Day": "拔牙者日",
    "Tomb-Sweeping Day": "清明节",
    "Tutti i Santi": "诸圣节",
    "Unity Day": "民族团结日",
    "Universal Fraternization Day": "元旦",
    "Vernal Equinox Day": "春分日",
    "Vesak Day": "卫塞节",
    "Veterans Day": "退伍军人节",
    "Victory Day": "胜利日",
    "Visakha Bucha": "卫塞节",
    "Waitangi Day": "怀唐伊日",
    "Washington's Birthday": "总统日",
    "Whit Monday": "圣灵降临节星期一",
    "Whit Sunday": "圣灵降临节",
    "Worker's Day": "劳动节",
}
OWN = {
    ("KR", "Liberation Day"): "光复节",
    ("KR", "Memorial Day"): "显忠日",
    ("JP", "Constitution Day"): "宪法纪念日",
    ("TW", "National Day"): "双十节",
    ("TW", "Constitution Day"): "行宪纪念日",
}

# Not days off: Sweden counts every Sunday among its public holidays.
SKIPPED = {"Sunday"}

# What python-holidays adds to the name of a day off in place of one on a weekend, or a date reckoned.
OBSERVED = re.compile(r" \((observed|substitute day|in lieu)(, estimated)?\)$")
ESTIMATED = re.compile(r" \(estimated\)$")
ALTERNATIVE = re.compile(r"^Alternative holiday for (.+)$")


def chinese(region, english):
    """The Chinese name of a holiday: python-holidays' own are not always right."""
    alternative = ALTERNATIVE.match(english)
    if alternative:
        return chinese(region, alternative[1]) + "补假"
    name = OWN.get((region, english)) or CHINESE.get(english)
    if name is None:
        missing.add(english)
    return name or ""


def names(name):
    """A day's names, those of several holidays on it apart, with what python-holidays adds taken off;
    and whether it is one off in place of another."""
    observed = False
    out = []
    for part in name.split("; "):
        part = ESTIMATED.sub("", part)
        part, n = OBSERVED.subn("", part)
        part = ESTIMATED.sub("", part)
        observed |= n > 0
        out.append(part)
    return out, observed


def days(region):
    english = holidays.country_holidays(region, years=YEARS, language="en_US")
    out = []
    for day in sorted(english):
        en, observed = names(english[day])
        kept = [e for e in en if e not in SKIPPED]
        if not kept:
            continue
        zh_text = "、".join(dict.fromkeys(chinese(region, e) for e in kept))
        en_text = ", ".join(dict.fromkeys(kept))
        if observed:
            zh_text += "补假"
            en_text += " (observed)"
        out.append([day.isoformat(), zh_text, en_text])
    return out


missing = set()
table = {code: {"name": zh, "english": en, "days": days(code)} for code, (zh, en) in REGIONS.items()}
if missing:
    raise SystemExit("No Chinese names for: " + ", ".join(sorted(missing)))
out = Path(__file__).parent / "src" / "regions.json"
lines = ["{"]
for i, (code, region) in enumerate(table.items()):
    head = json.dumps({"name": region["name"], "english": region["english"]}, ensure_ascii=False)[:-1]
    lines.append(f'  "{code}": {head}, "days": [')
    lines.append(",\n".join("    " + json.dumps(d, ensure_ascii=False) for d in region["days"]))
    lines.append("  ]}" + ("," if i < len(table) - 1 else ""))
lines.append("}")
out.write_text("\n".join(lines) + "\n")
