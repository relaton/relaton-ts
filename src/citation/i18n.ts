// Language packs: labels and language-varying punctuation, declarative
// data (the ports of relaton-render's i18n/<lang>.yml). Adding a language
// adds a pack — never code. A style instance's localized strings overlay
// the pack.

import { Punctuation } from "./punctuation.js";

export interface LangPack {
  labels: Record<string, string>;
  punct: Record<string, string>;
  nesting: string[];
}

export const PACKS: Record<string, LangPack> = {
  "en": {
    labels: {"edition": "ed", "ordinal_word_1": "First", "ordinal_word_2": "Second", "ordinal_word_3": "Third", "ordinal_word_4": "Fourth", "ordinal_word_5": "Fifth", "ordinal_word_6": "Sixth", "ordinal_word_7": "Seventh", "ordinal_word_8": "Eighth", "ordinal_word_9": "Ninth", "ordinal_word_10": "Tenth", "size_volume": "vol.", "size_page": "pp.", "page": "p. %", "pages": "pp. %", "volume": "vol. %", "issue": "no. %", "no_place": "n.p.", "version": "Version", "medium_website": "[website]", "viewed": "viewed", "month_1": "January", "month_2": "February", "month_3": "March", "month_4": "April", "month_5": "May", "month_6": "June", "month_7": "July", "month_8": "August", "month_9": "September", "month_10": "October", "month_11": "November", "month_12": "December", "license": "License", "series_no": "no.", "report_no": "Report no.", "available_from": "Available from:", "at_url": "At:", "in": "In:", "relation_includedIn": "In", "and": "and", "oxford_comma": ",", "others": "et al.", "ed": "ed.", "eds": "eds.", "date_range": "–"},
    punct: {},
    nesting: ["open-paren"],
  },
  "fr": {
    labels: {"edition": "éd", "license": "Licence", "series_no": "n°", "report_no": "Rapport no.", "available_from": "Disponible sur :", "in": "Dans :", "and": "et", "oxford_comma": "", "ed": "éd.", "eds": "éd.", "date_range": "–"},
    punct: {"production_sep": " : "},
    nesting: ["open-paren"],
  },
  "ja": {
    labels: {"edition": "版", "size_volume": "巻", "size_page": "頁", "page": "%頁", "pages": "%頁", "volume": "巻%", "issue": "%号", "version": "版", "viewed": "閲覧", "license": "ライセンス", "series_no": "番号", "report_no": "報告番号", "available_from": "入手先：", "at_url": "URL：", "in": "収録：", "ed": "編", "eds": "編", "updated": "更新", "no_place": "出版地不明", "edition_cardinal": "第{{ var1 }}版", "edition_ordinal": "第{{ var1 }}版", "version_cardinal": "第{{ var1 }}版", "in_series": "シリーズ", "and": "", "oxford_comma": "", "date_range": "～"},
    punct: {"period": "。", "comma": "，", "colon": "：", "open-paren": "（", "close-paren": "）", "open-square": "［", "close-square": "］", "open-tortoise": "〔", "close-tortoise": "〕", "open-quote": "“", "close-quote": "”", "separator-space": "", "production_sep": "：", "cjk-latin-separator": "，", "size-join": "", "marker-space": ""},
    nesting: ["open-paren", "open-square", "open-tortoise"],
  },
  "de": {
    labels: {"edition": "Aufl.", "ordinal_word_1": "Erste", "ordinal_word_2": "Zweite", "ordinal_word_3": "Dritte", "ordinal_word_4": "Vierte", "ordinal_word_5": "Fünfte", "ordinal_word_6": "Sechste", "ordinal_word_7": "Siebte", "ordinal_word_8": "Achte", "ordinal_word_9": "Neunte", "ordinal_word_10": "Zehnte", "size_volume": "Bd.", "size_page": "S.", "page": "S. %", "pages": "S. %", "volume": "Bd. %", "issue": "H. %", "no_place": "o. O.", "version": "Version", "medium_website": "[Website]", "viewed": "aufgerufen", "month_1": "Januar", "month_2": "Februar", "month_3": "März", "month_4": "April", "month_5": "Mai", "month_6": "Juni", "month_7": "Juli", "month_8": "August", "month_9": "September", "month_10": "Oktober", "month_11": "November", "month_12": "Dezember", "license": "Lizenz", "series_no": "Nr.", "report_no": "Bericht Nr.", "available_from": "Verfügbar unter:", "at_url": "Unter:", "in": "In:", "relation_includedIn": "In", "and": "und", "oxford_comma": ",", "others": "et al.", "ed": "Hrsg.", "eds": "Hrsg.", "date_range": "–"},
    punct: {},
    nesting: ["open-paren"],
  },
  "et": {
    labels: {"edition": "tr.", "ordinal_word_1": "Esimene", "ordinal_word_2": "Teine", "ordinal_word_3": "Kolmas", "ordinal_word_4": "Neljas", "ordinal_word_5": "Viies", "ordinal_word_6": "Kuues", "ordinal_word_7": "Seitsmes", "ordinal_word_8": "Kaheksas", "ordinal_word_9": "Üheksas", "ordinal_word_10": "Kümnes", "size_volume": "kd.", "size_page": "lk.", "page": "lk. %", "pages": "lk. %", "volume": "kd. %", "issue": "nr. %", "no_place": "s.l.", "version": "Versioon", "medium_website": "[veebisait]", "viewed": "vaadatud", "month_1": "jaanuar", "month_2": "veebruar", "month_3": "märts", "month_4": "aprill", "month_5": "mai", "month_6": "juuni", "month_7": "juuli", "month_8": "august", "month_9": "september", "month_10": "oktoober", "month_11": "november", "month_12": "detsember", "license": "Litsents", "series_no": "nr.", "report_no": "Aruanne nr.", "available_from": "Kättesaadav:", "at_url": "Aadressil:", "in": "Teoses:", "relation_includedIn": "Teoses", "and": "ja", "oxford_comma": "", "others": "et al.", "ed": "toim.", "eds": "toim.", "date_range": "–"},
    punct: {},
    nesting: ["open-paren"],
  },
  "zh": {
    labels: {"edition": "版", "edition_cardinal": "第{{ var1 }}版", "edition_ordinal": "第{{ var1 }}版", "version_cardinal": "第{{ var1 }}版", "version": "版", "updated": "更新", "ordinal_word_1": "第一", "ordinal_word_2": "第二", "ordinal_word_3": "第三", "ordinal_word_4": "第四", "ordinal_word_5": "第五", "ordinal_word_6": "第六", "ordinal_word_7": "第七", "ordinal_word_8": "第八", "ordinal_word_9": "第九", "ordinal_word_10": "第十", "size_volume": "卷", "size_page": "页", "page": "%页", "pages": "%页", "volume": "卷%", "issue": "%期", "no_place": "出版地不详", "no_date": "日期不详", "viewed": "引用日期", "license": "许可", "series_no": "系列号", "report_no": "报告号", "available_from": "获取自：", "at_url": "地址：", "in": "载：", "and": "", "oxford_comma": "", "others": "等", "ed": "编", "eds": "编", "date_range": "～", "month_1": "1月", "month_2": "2月", "month_3": "3月", "month_4": "4月", "month_5": "5月", "month_6": "6月", "month_7": "7月", "month_8": "8月", "month_9": "9月", "month_10": "10月", "month_11": "11月", "month_12": "12月", "medium_website": "[联机]"},
    punct: {"medium-lead-space": "", "cjk-latin-separator": ""},
    nesting: ["open-paren", "open-square", "open-tortoise"],
  },
  "zh-Hant": {
    labels: {"edition": "版", "edition_cardinal": "第{{ var1 }}版", "edition_ordinal": "第{{ var1 }}版", "version_cardinal": "第{{ var1 }}版", "version": "版", "updated": "更新", "ordinal_word_1": "第一", "ordinal_word_2": "第二", "ordinal_word_3": "第三", "ordinal_word_4": "第四", "ordinal_word_5": "第五", "ordinal_word_6": "第六", "ordinal_word_7": "第七", "ordinal_word_8": "第八", "ordinal_word_9": "第九", "ordinal_word_10": "第十", "size_volume": "卷", "size_page": "頁", "page": "%頁", "pages": "%頁", "volume": "卷%", "issue": "%期", "no_place": "出版地不詳", "no_date": "日期不詳", "viewed": "引用日期", "license": "許可", "series_no": "系列號", "report_no": "報告號", "available_from": "獲取自：", "at_url": "位址：", "in": "載：", "and": "", "oxford_comma": "", "others": "等", "ed": "編", "eds": "編", "date_range": "～", "month_1": "1月", "month_2": "2月", "month_3": "3月", "month_4": "4月", "month_5": "5月", "month_6": "6月", "month_7": "7月", "month_8": "8月", "month_9": "9月", "month_10": "10月", "month_11": "11月", "month_12": "12月", "medium_website": "[連線]"},
    punct: {"period": "。", "comma": "，", "colon": "：", "semicolon": "；", "open-paren": "（", "close-paren": "）", "separator-space": "", "medium-lead-space": "", "cjk-latin-separator": ""},
    nesting: ["open-paren", "open-square", "open-tortoise"],
  },
};

export class I18n {
  private labels: Record<string, string>;
  private punct: Record<string, string>;
  readonly lang: string;
  readonly nesting: string[];

  constructor(lang = "en") {
    const code = !lang ? "en" : lang;
    const pack = PACKS[code];
    if (!pack) throw new Error(`no i18n declarations for language ${code}`);
    this.lang = code;
    this.labels = { ...pack.labels };
    this.punct = { ...pack.punct };
    this.nesting = [...pack.nesting];
  }

  label(key: string): string {
    return this.labels[key] ?? key;
  }

  punctFetch(key: string, fallback: string): string {
    return this.punct[key] ?? fallback;
  }

  /** The pack's punctuation profile, resolved on read: a caller's overlay
   * and the style's own locale both land in `punct` after the pack loads,
   * and the profile must see them. The `nesting` list (the bracket-pair
   * order) rides with the punctuation. */
  punctuation(): Punctuation {
    return new Punctuation(this.punct, this.nesting);
  }

  /** Style-instance localized strings win over the language pack: the
   * named connective attributes map to their label keys, then the
   * arbitrary labels and punctuation hashes merge verbatim. */
  overlay(locale: Record<string, unknown>): this {
    const labelFor: Record<string, string> = {
      and: "and",
      others: "others",
      noDate: "no_date",
      noAuthor: "no_author",
      in: "in",
      at: "at",
      availableAt: "available_from",
    };
    for (const [key, label] of Object.entries(labelFor)) {
      const v = locale[key];
      if (typeof v === "string" && v !== "") this.labels[label] = v;
    }
    const labels = locale.labels;
    if (labels && typeof labels === "object") {
      for (const [k, v] of Object.entries(labels as Record<string, unknown>)) {
        if (typeof v === "string") this.labels[k] = v;
      }
    }
    const punct = locale.punct;
    if (punct && typeof punct === "object") {
      for (const [k, v] of Object.entries(punct as Record<string, unknown>)) {
        if (typeof v === "string") this.punct[k] = v;
      }
    }
    return this;
  }
}
