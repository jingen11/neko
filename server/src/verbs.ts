import { randomInt } from "node:crypto";
import path from "node:path";
import type { VerbCard, VerbFormId, VerbRound } from "../../shared/protocol.ts";
import { loadTextbook, readProgress } from "../../textbook/src/textbook.ts";
import { FORMS, canAsk, check, conjugate, formInfo, parts, type Verb } from "./conjugate.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import * as pet from "./pet.ts";
import { boxDay } from "./pet.ts";
import { hash, pickWeighted, rng, shuffle } from "./random.ts";
import * as records from "./records.ts";

/**
 * Verb-form flash cards: a verb from the textbook's word lists, a form to put it in, checked by rule
 * (conjugate.ts). Only verbs and forms from lessons up to the learner's current one come up.
 *
 * Each day has one daily round of 20 cards, dealt on first request; "More" deals 10 more. Half a
 * round at most is cards that are due again (a small Leitner schedule: a miss comes back tomorrow, a
 * right answer moves the card a box up and further out), the rest are new pairs of verb and form. A
 * missed card also comes back once at the end of its round; only first tries count.
 *
 * The rounds and the schedule are app state, kept here. When a round is finished, it is written to
 * the day's note (records.logVerbRound) and feeds the cat once.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS verb_rounds (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    lesson INTEGER,
    logged INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS verb_rounds_daily ON verb_rounds(day) WHERE kind = 'daily';
  -- verb: the Verb as JSON, so a round survives edits to the word lists
  CREATE TABLE IF NOT EXISTS verb_cards (
    round INTEGER NOT NULL,
    idx INTEGER NOT NULL,
    verb TEXT NOT NULL,
    form TEXT NOT NULL,
    retry INTEGER NOT NULL DEFAULT 0,
    answer TEXT,
    verdict TEXT,
    ok INTEGER,
    overridden INTEGER NOT NULL DEFAULT 0,
    prev_box INTEGER,
    at INTEGER,
    PRIMARY KEY (round, idx)
  );
  -- card: "<ます kana>|<ます>|<form>"
  CREATE TABLE IF NOT EXISTS verb_schedule (
    card TEXT PRIMARY KEY,
    box INTEGER NOT NULL,
    due TEXT NOT NULL
  );
`);

const DAILY_SIZE = 20;
const MORE_SIZE = 10;
/** Days until a card is due again, by box (1–5). A miss goes back to box 1, due tomorrow. */
const BOX_DAYS = [0, 2, 4, 8, 16, 32];
const MAX_BOX = BOX_DAYS.length - 1;
/** Forms taught in the last few lessons come up twice as often. */
const RECENT_FORM_LESSONS = 8;

const httpError = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

// ── the verbs ───────────────────────────────────────────────────────────────

let verbCache: Verb[] | null = null;

/** Every verb in the word lists, first appearance only, in lesson order. Read once. */
function allVerbs(): Verb[] {
  if (verbCache) return verbCache;
  let words;
  try {
    words = loadTextbook(config.textbookDir).words;
  } catch (err) {
    throw httpError(503, `The textbook isn't there (${config.textbookDir}): ${(err as Error).message}`);
  }
  const seen = new Set<string>();
  const out: Verb[] = [];
  for (const w of [...words].sort((a, b) => a.lesson - b.lesson)) {
    const g = w.pos.match(/^动([123])$/)?.[1];
    if (!g) continue;
    // The book writes する verbs as 勉強～ (and once tags one 动2).
    const suru = w.reading.endsWith("します") && (g === "3" || w.kanji.endsWith("～"));
    const kuru = !suru && g === "3" && w.reading.endsWith("きます");
    if (g === "3" && !suru && !kuru) continue;
    // Honorific and humble verbs (第47–48課: 召し上がります, 伺います, 存じています) have their own
    // usage; plain conjugation drills don't fit them.
    if (/^[（(](尊他|自谦)/.test(w.meaning) || w.reading.endsWith("ています")) continue;
    const v: Verb = {
      masu: w.kanji.endsWith("～") ? w.kanji.slice(0, -1) + "します" : w.kanji || w.reading,
      masuKana: w.reading,
      group: suru || kuru ? 3 : (Number(g) as 1 | 2),
      irregular: suru ? "suru" : kuru ? "kuru" : undefined,
      meaning: w.meaning,
      book: w.book,
      lesson: w.lesson,
    };
    const key = verbKey(v);
    if (seen.has(key) || !parts(v)) continue;
    seen.add(key);
    out.push(v);
  }
  return (verbCache = out);
}

const verbKey = (v: Verb) => `${v.masuKana}|${v.masu}`;
const cardKey = (v: Verb, form: VerbFormId) => `${verbKey(v)}|${form}`;

/** The learner's lesson, from the vault's Notes/Textbook.md; null = not set (every lesson counts). */
function currentLesson(): number | null {
  if (!config.vaultDir) return null;
  return readProgress(path.join(config.vaultDir, "Notes", "Textbook.md"))?.lesson ?? null;
}

// ── dealing a round ─────────────────────────────────────────────────────────

interface Deal {
  verb: Verb;
  form: VerbFormId;
}

function deal(day: string, lesson: number | null, size: number, rand: () => number): Deal[] {
  const forms = FORMS.filter((f) => lesson === null || f.lesson <= lesson);
  const verbs = allVerbs().filter((v) => lesson === null || v.lesson <= lesson);
  if (!forms.length) throw httpError(409, `Verb forms start at 第${FORMS[0].lesson}課 (て形). You're on 第${lesson}課.`);
  if (!verbs.length) throw httpError(409, "No verbs in the word lists yet.");

  const schedule = db.prepare("SELECT card, box, due FROM verb_schedule").all() as { card: string; box: number; due: string }[];
  const scheduled = new Set(schedule.map((r) => r.card));
  const byKey = new Map(verbs.map((v) => [verbKey(v), v]));
  const formIds = new Set(forms.map((f) => f.id));
  const picked: Deal[] = [];
  const used = new Set<string>(); // one card per verb in a round

  const add = (verb: Verb, form: VerbFormId) => {
    picked.push({ verb, form });
    used.add(verbKey(verb));
  };

  // Due cards first, lowest box (most missed) first, up to half the round.
  const due = schedule.filter((r) => r.due <= day).sort((a, b) => a.box - b.box || a.due.localeCompare(b.due));
  for (const r of due) {
    if (picked.length >= Math.ceil(size / 2)) break;
    const cut = r.card.lastIndexOf("|");
    const verb = byKey.get(r.card.slice(0, cut));
    const form = r.card.slice(cut + 1) as VerbFormId;
    if (verb && formIds.has(form) && !used.has(verbKey(verb)) && canAsk(verb, form)) add(verb, form);
  }

  // Then new pairs: a form (recent ones weigh double), then a verb not yet in this round.
  // Once every pair has been seen, cards that aren't due yet fill in.
  for (let tries = 0; picked.length < size && tries < size * 50; tries++) {
    const f = pickWeighted(rand, forms, (x) => (lesson !== null && x.lesson > lesson - RECENT_FORM_LESSONS ? 2 : 1));
    const open = verbs.filter((v) => !used.has(verbKey(v)) && canAsk(v, f.id));
    const fresh = open.filter((v) => !scheduled.has(cardKey(v, f.id)));
    const pool = fresh.length ? fresh : open;
    if (pool.length) add(pool[Math.floor(rand() * pool.length)], f.id);
  }
  return shuffle(rand, picked);
}

function create(kind: "daily" | "extra", day: string, seed: number): number {
  const lesson = currentLesson();
  const cards = deal(day, lesson, kind === "daily" ? DAILY_SIZE : MORE_SIZE, rng(seed));
  db.exec("BEGIN");
  try {
    const { lastInsertRowid } = db.prepare("INSERT INTO verb_rounds (at, day, kind, lesson) VALUES (?, ?, ?, ?)").run(Date.now(), day, kind, lesson);
    const id = Number(lastInsertRowid);
    const ins = db.prepare("INSERT INTO verb_cards (round, idx, verb, form) VALUES (?, ?, ?, ?)");
    cards.forEach((c, i) => ins.run(id, i, JSON.stringify(c.verb), c.form));
    db.exec("COMMIT");
    return id;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// ── reading a round back ────────────────────────────────────────────────────

interface RoundRow {
  id: number;
  day: string;
  kind: "daily" | "extra";
  lesson: number | null;
  logged: number;
}

interface CardRow {
  idx: number;
  verb: string;
  form: VerbFormId;
  retry: number;
  answer: string | null;
  verdict: "right" | "ranuki" | "wrong" | null;
  ok: number | null;
  overridden: number;
  prev_box: number | null;
}

const cardRows = (round: number) => db.prepare("SELECT * FROM verb_cards WHERE round = ? ORDER BY idx").all(round) as unknown as CardRow[];

function toCard(r: CardRow): VerbCard {
  const v = JSON.parse(r.verb) as Verb;
  const f = formInfo(r.form);
  const card: VerbCard = {
    idx: r.idx,
    retry: !!r.retry,
    verb: { masu: v.masu, kana: v.masuKana, meaning: v.meaning, lesson: v.lesson, group: v.group },
    form: { id: f.id, ja: f.ja, en: f.en },
  };
  if (r.answer !== null) {
    const c = conjugate(v, r.form);
    card.result = {
      answer: r.answer, ok: !!r.ok, verdict: r.verdict ?? "wrong", overridden: !!r.overridden,
      kanji: c.kanji, kana: c.kana, rule: c.rule, note: c.note,
    };
  }
  return card;
}

function round(id: number): VerbRound {
  const row = db.prepare("SELECT * FROM verb_rounds WHERE id = ?").get(id) as RoundRow | undefined;
  if (!row) throw httpError(404, "no such round");
  return { id: row.id, kind: row.kind, day: row.day, lesson: row.lesson, cards: cardRows(id).map(toCard) };
}

/** The card's round: the latest one dealt today. The daily round is dealt on the first request of the day. */
export function current(): VerbRound {
  const day = boxDay();
  if (!db.prepare("SELECT 1 FROM verb_rounds WHERE day = ? AND kind = 'daily'").get(day)) create("daily", day, hash(`verbs:${day}`));
  const { id } = db.prepare("SELECT id FROM verb_rounds WHERE day = ? ORDER BY at DESC, id DESC LIMIT 1").get(day) as { id: number };
  return round(id);
}

/** Ten more cards. */
export function more(): VerbRound {
  return round(create("extra", boxDay(), randomInt(2 ** 31)));
}

// ── answering ───────────────────────────────────────────────────────────────

function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Put a card in a box; it's due again that box's number of days from today (a miss: tomorrow). */
function schedule(v: Verb, form: VerbFormId, box: number, days = BOX_DAYS[box]) {
  const due = addDays(boxDay(), days);
  db.prepare("INSERT INTO verb_schedule (card, box, due) VALUES (?, ?, ?) ON CONFLICT(card) DO UPDATE SET box = excluded.box, due = excluded.due")
    .run(cardKey(v, form), box, due);
}

function cardRow(id: number, idx: number): CardRow {
  const r = db.prepare("SELECT * FROM verb_cards WHERE round = ? AND idx = ?").get(id, idx) as CardRow | undefined;
  if (!r) throw httpError(404, "no such card");
  return r;
}

export function answer(id: number, idx: number, text: string): VerbRound {
  text = text.trim();
  if (!text) throw httpError(400, "answer is required");
  const r = cardRow(id, idx);
  if (r.answer !== null) return round(id); // answered already (a double submit): nothing changes
  const v = JSON.parse(r.verb) as Verb;
  const verdict = check(conjugate(v, r.form), text);
  const ok = verdict === "right";

  db.exec("BEGIN");
  try {
    let prev: number | null = null;
    if (!r.retry) {
      // Only first tries move the schedule.
      prev = (db.prepare("SELECT box FROM verb_schedule WHERE card = ?").get(cardKey(v, r.form)) as { box: number } | undefined)?.box ?? 0;
      if (ok) schedule(v, r.form, Math.min(MAX_BOX, prev + 1));
      else schedule(v, r.form, 1, 1);
      // A miss comes back once at the end of the round.
      if (!ok) {
        const { n } = db.prepare("SELECT MAX(idx) + 1 AS n FROM verb_cards WHERE round = ?").get(id) as { n: number };
        db.prepare("INSERT INTO verb_cards (round, idx, verb, form, retry) VALUES (?, ?, ?, ?, 1)").run(id, n, r.verb, r.form);
      }
    }
    db.prepare("UPDATE verb_cards SET answer = ?, verdict = ?, ok = ?, prev_box = ?, at = ? WHERE round = ? AND idx = ?")
      .run(text, verdict, ok ? 1 : 0, prev, Date.now(), id, idx);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  finishIfDone(id);
  return round(id);
}

/** "I was right": count a wrong answer as right (another kanji for the same word, say). */
export function override(id: number, idx: number): VerbRound {
  const r = cardRow(id, idx);
  if (r.answer === null || r.ok) return round(id);
  const v = JSON.parse(r.verb) as Verb;
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE verb_cards SET ok = 1, overridden = 1 WHERE round = ? AND idx = ?").run(id, idx);
    if (!r.retry) {
      // Undo the miss: the card moves up from where it was, and its second try is dropped if not taken yet.
      schedule(v, r.form, Math.min(MAX_BOX, (r.prev_box ?? 0) + 1));
      db.prepare("DELETE FROM verb_cards WHERE round = ? AND retry = 1 AND answer IS NULL AND verb = ? AND form = ?").run(id, r.verb, r.form);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  const logged = (db.prepare("SELECT logged FROM verb_rounds WHERE id = ?").get(id) as { logged: number }).logged;
  if (logged) records.logVerbOverride(describe(v, r.form, r.answer));
  else finishIfDone(id);
  return round(id);
}

/** "書きます → ば形: 書けば; answered 書ければ" */
function describe(v: Verb, form: VerbFormId, answered: string | null) {
  const c = conjugate(v, form);
  return `${v.masu} → ${formInfo(form).ja}: ${c.kanji}${c.kana !== c.kanji ? ` (${c.kana})` : ""}; answered ${answered ?? ""}`;
}

/** Once every card is answered: write the round to the day's note and feed the cat, once. */
function finishIfDone(id: number) {
  const rows = cardRows(id);
  if (rows.some((r) => r.answer === null)) return;
  const claimed = db.prepare("UPDATE verb_rounds SET logged = 1 WHERE id = ? AND logged = 0").run(id).changes;
  if (!claimed) return;
  const row = db.prepare("SELECT * FROM verb_rounds WHERE id = ?").get(id) as unknown as RoundRow;

  const first = rows.filter((r) => !r.retry);
  const second = rows.filter((r) => r.retry);
  const byForm = FORMS.flatMap((f): [string, number, number][] => {
    const of = first.filter((r) => r.form === f.id);
    return of.length ? [[f.ja, of.filter((r) => r.ok).length, of.length]] : [];
  });
  const right = first.filter((r) => r.ok).length;
  records.logVerbRound({
    kind: row.kind,
    lesson: row.lesson,
    byForm,
    right,
    asked: first.length,
    missed: first.filter((r) => !r.ok).map((r) => describe(JSON.parse(r.verb), r.form, r.answer)),
    retries: [second.filter((r) => r.ok).length, second.length],
    overridden: rows.filter((r) => r.overridden).map((r) => describe(JSON.parse(r.verb), r.form, r.answer)),
  });
  pet.recordPractice(right === first.length);
}
