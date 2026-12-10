import type { VerbFormId } from "../../shared/protocol.ts";

/**
 * Verb conjugation by rule, for the verb-form flash cards. The textbook's word lists give each verb in
 * its ます form with a group (动1 = 五段, 动2 = 一段, 动3 = する / 来る), which is all the rules need.
 * Everything here is pure: no model, no I/O, the same answer every time.
 *
 * A verb is split into a part that never changes (書, 食べ, 勉強) and a kana tail that the rules change
 * (き→く, ます→る, します→する). The kanji and kana spellings share the tail, so each form comes out in
 * both; only 来る changes the reading of its kanji (来る くる, 来ない こない), and is handled apart.
 */

export type Group = 1 | 2 | 3;

export interface Verb {
  /** ます form as the book writes it: 書きます, 勉強します (the book's 勉強～), or kana when it has no kanji. */
  masu: string;
  /** ます form in kana: かきます. */
  masuKana: string;
  group: Group;
  /** Group 3 only. */
  irregular?: "suru" | "kuru";
  /** Chinese gloss from the word list. */
  meaning: string;
  book: string;
  lesson: number;
}

export interface FormInfo {
  id: VerbFormId;
  /** The book's name for it. */
  ja: string;
  en: string;
  /** The lesson that teaches it: the card only asks for forms up to the learner's lesson. */
  lesson: number;
}

/** In the order the book teaches them. */
export const FORMS: FormInfo[] = [
  { id: "te", ja: "て形", en: "te-form", lesson: 14 },
  { id: "nai", ja: "ない形", en: "negative", lesson: 19 },
  { id: "dict", ja: "基本形", en: "dictionary form", lesson: 20 },
  { id: "ta", ja: "た形", en: "past", lesson: 21 },
  { id: "nakatta", ja: "なかった形", en: "past negative", lesson: 22 },
  { id: "imperative", ja: "命令形", en: "imperative", lesson: 29 },
  { id: "volitional", ja: "意志形", en: "volitional", lesson: 30 },
  { id: "ba", ja: "ば形", en: "conditional", lesson: 37 },
  { id: "potential", ja: "可能形", en: "potential", lesson: 38 },
  { id: "passive", ja: "受身形", en: "passive", lesson: 41 },
  { id: "causative", ja: "使役形", en: "causative", lesson: 43 },
];
export const formInfo = (id: VerbFormId) => FORMS.find((f) => f.id === id)!;

/** The ます-stem's last kana (i-row) → the same consonant's a, i, u, e, o kana. う verbs take わ for the a-row. */
const ROWS: Record<string, string> = {
  き: "かきくけこ", ぎ: "がぎぐげご", し: "さしすせそ", ち: "たちつてと", に: "なにぬねの",
  び: "ばびぶべぼ", み: "まみむめも", り: "らりるれろ", い: "わいうえお",
};
/** て / た after each group 1 ending. */
const TE: Record<string, string> = { き: "いて", ぎ: "いで", し: "して", ち: "って", り: "って", い: "って", に: "んで", び: "んで", み: "んで" };

/**
 * Some forms only make sense for something you do on purpose. Keyed by the ます form as the book
 * writes it (kana alone where it gives no kanji). 降ります is both 降る (rain, ふります) and 降りる
 * (get off, おります): only ふります is listed.
 *
 * STATIVE: states (ある, 分かる, 見える): no imperative, volitional, potential, passive or causative.
 * HAPPENS: things that happen (rain, break, start, get tired): no imperative, volitional or potential;
 * passive (雨に降られた) and causative (花を咲かせる) still work. 死ぬ is here so no card says 死ね.
 */
const STATIVE = new Set([
  "あります", "分かります", "わかります", "できます", "見えます", "聞こえます", "要ります", "違います", "似ます", "似合います",
  "足ります", "間に合います",
]);
const HAPPENS = new Set([
  "始まります", "終わります", "疲れます", "降ります", "かかります", "掛かります", "咲きます", "届きます", "渇きます", "治ります",
  "すきます", "込みます", "決まります", "減ります", "続きます", "なくなります", "増えます", "漏れます", "見つかります", "冷えます",
  "折れます", "浮かびます", "整います", "乾きます", "売れます", "広がります", "曇ります", "済みます", "積もります", "枯れます",
  "生まれます", "困ります", "止まります", "変わります", "そろいます", "壊れます", "つきます", "付きます", "下がります", "上がります",
  "動きます", "やみます", "建ちます", "消えます", "落ちます", "割れます", "汚れます", "残ります", "合います", "効きます",
  "当たります", "空きます", "腐ります", "晴れます", "鳴ります", "役立ちます", "通じます", "ぬれます", "焼けます", "入り組みます",
  "閉まります", "遅れます", "死にます",
]);
const ON_PURPOSE: VerbFormId[] = ["imperative", "volitional", "potential"];
const STATIVE_NO: VerbFormId[] = [...ON_PURPOSE, "passive", "causative"];

/** Honorific verbs with their own rules (いらっしゃいます → いらっしゃる, いらっしゃい): left out of the drill. */
const HONORIFIC = new Set(["いらっしゃいます", "おっしゃいます", "くださいます", "なさいます", "ございます"]);

export interface Parts {
  /** The unchanging part, in kanji and kana: 書 / か, 食べ / たべ, 勉強 / べんきょう. */
  base: string;
  baseKana: string;
  /** Group 1: the ます-stem's last kana (き). */
  stemEnd: string;
}

/** Split a verb, or null if the drill can't use it (honorifics, a word-list row that doesn't parse). */
export function parts(v: Verb): Parts | null {
  if (!v.masuKana.endsWith("ます") || HONORIFIC.has(v.masuKana)) return null;
  const kanji = v.masu.endsWith("ます") ? v.masu : v.masuKana;
  if (v.irregular === "suru") {
    if (!v.masuKana.endsWith("します")) return null;
    return { base: kanji.endsWith("します") ? kanji.slice(0, -3) : v.masuKana.slice(0, -3), baseKana: v.masuKana.slice(0, -3), stemEnd: "" };
  }
  if (v.irregular === "kuru") {
    if (!v.masuKana.endsWith("きます")) return null;
    // 来ます: the kanji 来 itself is the changing part (き / く / こ).
    const base = kanji.endsWith("来ます") ? kanji.slice(0, -3) : kanji.endsWith("きます") ? kanji.slice(0, -3) : v.masuKana.slice(0, -3);
    return { base, baseKana: v.masuKana.slice(0, -3), stemEnd: "" };
  }
  const stemKana = v.masuKana.slice(0, -2);
  const stem = kanji.slice(0, -2);
  if (v.group === 2) return { base: stem, baseKana: stemKana, stemEnd: "" };
  const end = stemKana.slice(-1);
  if (!ROWS[end]) return null;
  // The kanji spelling must end in the same kana (書き); if not, spell the form in kana only.
  const base = stem.endsWith(end) ? stem.slice(0, -1) : stemKana.slice(0, -1);
  return { base, baseKana: stemKana.slice(0, -1), stemEnd: end };
}

const dictKana = (v: Verb, p: Parts) =>
  v.irregular === "suru" ? p.baseKana + "する" : v.irregular === "kuru" ? p.baseKana + "くる"
  : v.group === 2 ? p.baseKana + "る" : p.baseKana + ROWS[p.stemEnd][2];

/** Can this verb be asked in this form? */
export function canAsk(v: Verb, form: VerbFormId): boolean {
  const p = parts(v);
  if (!p) return false;
  if (STATIVE.has(v.masu) && STATIVE_NO.includes(form)) return false;
  if (HAPPENS.has(v.masu) && v.masuKana !== "おります" && ON_PURPOSE.includes(form)) return false;
  if (form === "imperative" && dictKana(v, p) === "くれる") return false; // くれ, not くれろ
  return true;
}

export interface Conjugated {
  kanji: string;
  kana: string;
  /** Other answers that are right too (する's imperative せよ). Kana or kanji. */
  also: string[];
  /** A near miss worth naming: the colloquial ら抜き potential (食べれる). */
  ranuki?: string[];
  /** What changed, for the result card: "く → いて", "る → られる", "する → できる". */
  rule: string;
  /** "Group 1", or the exception that applies ("行く is an exception"). */
  note: string;
}

/** The verb in this form, in kanji and kana, with the rule that made it. */
export function conjugate(v: Verb, form: VerbFormId): Conjugated {
  const p = parts(v);
  if (!p) throw new Error(`can't conjugate ${v.masu}`);
  const make = (tailKana: string, tailKanji = tailKana) => ({ kanji: p.base + tailKanji, kana: p.baseKana + tailKana });

  if (v.irregular === "suru") {
    const tails: Record<VerbFormId, string> = {
      dict: "する", nai: "しない", te: "して", ta: "した", nakatta: "しなかった", imperative: "しろ",
      volitional: "しよう", ba: "すれば", potential: "できる", passive: "される", causative: "させる",
    };
    const t = tails[form];
    return { ...make(t), also: form === "imperative" ? [p.base + "せよ", p.baseKana + "せよ"] : [], rule: `する → ${t}`, note: "Group 3 (する)" };
  }

  if (v.irregular === "kuru") {
    // Reading of 来 in each form, then the rest.
    const tails: Record<VerbFormId, [string, string]> = {
      dict: ["く", "る"], nai: ["こ", "ない"], te: ["き", "て"], ta: ["き", "た"], nakatta: ["こ", "なかった"], imperative: ["こ", "い"],
      volitional: ["こ", "よう"], ba: ["く", "れば"], potential: ["こ", "られる"], passive: ["こ", "られる"], causative: ["こ", "させる"],
    };
    const [r, rest] = tails[form];
    const kanjiBase = v.masu.endsWith("来ます") ? "来" : r;
    return {
      kanji: p.base + kanjiBase + rest, kana: p.baseKana + r + rest, also: [],
      ranuki: form === "potential" ? [p.base + kanjiBase + "れる", p.baseKana + "これる"] : undefined,
      rule: `くる → ${r}${rest}`, note: "Group 3 (来る)",
    };
  }

  if (v.group === 2) {
    const tails: Record<VerbFormId, string> = {
      dict: "る", nai: "ない", te: "て", ta: "た", nakatta: "なかった", imperative: "ろ",
      volitional: "よう", ba: "れば", potential: "られる", passive: "られる", causative: "させる",
    };
    const t = tails[form];
    return {
      ...make(t), also: [],
      ranuki: form === "potential" ? [p.base + "れる", p.baseKana + "れる"] : undefined,
      rule: `る → ${t}`, note: "Group 2",
    };
  }

  // Group 1: the stem's last kana moves along its row.
  const [a, , u, e, o] = ROWS[p.stemEnd];
  const d = p.baseKana + u;
  const iku = d === "いく" || d.endsWith("いく") && v.masu.endsWith("行きます");
  const aru = d === "ある";
  let t: string;
  switch (form) {
    case "dict": t = u; break;
    case "nai": t = aru ? "" : a + "ない"; break;
    case "nakatta": t = aru ? "" : a + "なかった"; break;
    case "te": t = iku ? "って" : TE[p.stemEnd]; break;
    case "ta": t = (iku ? "って" : TE[p.stemEnd]).replace(/て$/, "た").replace(/で$/, "だ"); break;
    case "imperative": t = e; break;
    case "volitional": t = o + "う"; break;
    case "ba": t = e + "ば"; break;
    case "potential": t = e + "る"; break;
    case "passive": t = a + "れる"; break;
    case "causative": t = a + "せる"; break;
  }
  if (aru && (form === "nai" || form === "nakatta")) {
    const word = form === "nai" ? "ない" : "なかった";
    return { kanji: word, kana: word, also: [], rule: `ある → ${word}`, note: "ある is an exception: its negative is ない" };
  }
  return {
    ...make(t), also: [],
    rule: `${u} → ${t}`,
    note: iku && (form === "te" || form === "ta") ? "行く is an exception: 行って, 行った" : "Group 1",
  };
}

// ── checking an answer ──────────────────────────────────────────────────────

/** NFKC, no spaces or end punctuation, katakana → hiragana (コピー stays readable either way). */
export function normAnswer(s: string) {
  return s.normalize("NFKC").replace(/[\s。．.、,!！?？]/g, "")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export type Verdict = "right" | "ranuki" | "wrong";

/** Right if it matches the kanji or kana spelling (or an accepted variant). Other kanji choices need "I was right". */
export function check(c: Conjugated, answer: string): Verdict {
  const a = normAnswer(answer);
  if (!a) return "wrong";
  if ([c.kanji, c.kana, ...c.also].some((x) => normAnswer(x) === a)) return "right";
  if (c.ranuki?.some((x) => normAnswer(x) === a)) return "ranuki";
  return "wrong";
}
