import type { VerbCard, VerbRound } from "../../shared/protocol.ts";

/**
 * Verb-form flash cards: a verb in its ます form and a form to put it in. Type it, Enter to check,
 * Enter again for the next card. A missed card comes back once at the end; the score counts first
 * tries. The server keeps the round, so a refresh (or another device) carries on where you were.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function initVerbs(demo: boolean, toast: (msg: string) => void) {
  const meta = $("vbMeta");
  const count = $("vbCount");
  const bar = $("vbBar");
  const task = $("vbTask");
  const verbEl = $("vbVerb");
  const meaning = $("vbMeaning");
  const formEl = $("vbForm");
  const formEn = $("vbFormEn");
  const retryTag = $("vbRetry");
  const hintBtn = $<HTMLButtonElement>("vbHintBtn");
  const hint = $("vbHint");
  const input = $<HTMLInputElement>("vbAnswer");
  const checkBtn = $<HTMLButtonElement>("vbCheck");
  const nextBtn = $<HTMLButtonElement>("vbNext");
  const done = $("vbDone");
  const moreBtn = $<HTMLButtonElement>("vbMore");
  const result = $("vbResult");
  let round: VerbRound | null = null;
  let card: VerbCard | null = null; // the card on screen
  let busy = false;

  const EMPTY = `<p class="empty">Type the form and press Enter. Kana or kanji both count. A card you miss comes back once at the end of the round.</p>`;

  const firstTries = (r: VerbRound) => r.cards.filter((c) => !c.retry);
  const nextCard = (r: VerbRound) => r.cards.find((c) => !c.result) ?? null;

  function header(r: VerbRound) {
    const first = firstTries(r);
    const answered = r.cards.filter((c) => c.result).length;
    meta.textContent = `${r.kind === "daily" ? `Today's ${first.length}` : `${first.length} more`}${r.lesson ? ` · up to 第${r.lesson}課` : ""}`;
    count.textContent = `${answered} / ${r.cards.length}`;
    bar.style.width = `${r.cards.length ? (answered / r.cards.length) * 100 : 0}%`;
  }

  /** Put a card up to answer. */
  function ask(c: VerbCard) {
    card = c;
    task.hidden = false;
    done.hidden = true;
    verbEl.classList.remove("skel");
    verbEl.innerHTML = ruby(c.verb.masu, c.verb.kana);
    meaning.textContent = c.verb.meaning;
    formEl.textContent = c.form.ja;
    formEn.textContent = c.form.en;
    retryTag.hidden = !c.retry;
    hint.textContent = `Group ${c.verb.group} verb · from 第${c.verb.lesson}課`;
    hint.hidden = true;
    hintBtn.setAttribute("aria-pressed", "false");
    hintBtn.disabled = false;
    input.disabled = false;
    input.readOnly = false;
    input.value = "";
    checkBtn.hidden = false;
    checkBtn.disabled = false;
    nextBtn.hidden = true;
  }

  function finished(r: VerbRound) {
    card = null;
    task.hidden = true;
    done.hidden = false;
    const first = firstTries(r);
    const right = first.filter((c) => c.result?.ok).length;
    const missed = first.filter((c) => !c.result?.ok);
    $("vbScore").textContent = String(right);
    $("vbOf").textContent = ` /${first.length}`;
    const pill = $("vbVerdict");
    pill.textContent = right === first.length ? "All right" : right / first.length >= 0.8 ? "Good" : right / first.length >= 0.5 ? "Getting there" : "Keep at it";
    pill.className = `pill ${right / first.length >= 0.8 ? "good" : right / first.length < 0.5 ? "bad" : ""}`;
    result.innerHTML = missed.length
      ? `<p class="meta">To look at again</p><ul class="vb-missed">${missed
          .map((c) => `<li><span lang="ja">${esc(c.verb.masu)}</span> → <b lang="ja">${esc(c.form.ja)}</b> <span class="vb-ans" lang="ja">${ruby(c.result!.kanji, c.result!.kana)}</span><span class="why"><span lang="ja">${esc(c.result!.rule)}</span> · ${esc(c.result!.note)}</span></li>`)
          .join("")}</ul>`
      : `<p class="empty">No misses this round. They come back on a schedule: tomorrow if missed, further out each time you get one right.</p>`;
  }

  function show(r: VerbRound) {
    round = r;
    header(r);
    const c = nextCard(r);
    if (c) {
      ask(c);
      result.innerHTML = EMPTY;
    } else finished(r);
  }

  function showResult(c: VerbCard) {
    const res = c.result!;
    const verdict = res.ok
      ? `<span class="pill good">${res.overridden ? "Counted as right" : "Right"}</span>`
      : res.verdict === "ranuki"
        ? `<span class="pill">ら抜き</span>`
        : `<span class="pill bad">Not quite</span>`;
    const said = res.ok && !res.overridden ? "" : `<p class="vb-said">You wrote <span lang="ja">${esc(res.answer)}</span></p>`;
    const ranuki = res.verdict === "ranuki" ? `<p class="why">That's the colloquial ら抜き form (第38課). The textbook form is <span lang="ja">${esc(res.kanji)}</span>.</p>` : "";
    result.innerHTML = `<div class="vb-top">${verdict}${c.retry ? `<span class="meta">Second try</span>` : ""}</div>
      <p class="vb-answer" lang="ja">${ruby(res.kanji, res.kana)}</p>
      ${said}${ranuki}
      <p class="vb-rule"><b lang="ja">${esc(res.rule)}</b> · ${esc(res.note)}</p>
      <div class="msg-tools"><button class="chip-btn" type="button" data-act="listen">Listen</button>${res.ok ? "" : `<button class="chip-btn" type="button" data-act="override">I was right</button>`}</div>`;
  }

  async function load(url: string, init?: RequestInit): Promise<VerbRound> {
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.message ?? body?.error ?? `server error ${res.status}`);
    return body;
  }

  async function check() {
    const text = input.value.trim();
    if (!round || !card || busy || !text || card.result) return;
    busy = true;
    checkBtn.disabled = true;
    try {
      const r = demo ? demoAnswer(round, card.idx, text) : await load(`/api/verbs/${round.id}/${card.idx}/answer`, post({ text }));
      round = r;
      card = r.cards.find((c) => c.idx === card!.idx) ?? null;
      header(r);
      if (card?.result) {
        showResult(card);
        input.readOnly = true;
        checkBtn.hidden = true;
        nextBtn.hidden = false;
        input.focus(); // so Enter goes on, after a click on Check too
      }
    } catch (err) {
      toast(`Couldn't check that: ${(err as Error).message}`);
    } finally {
      busy = false;
      checkBtn.disabled = false;
    }
  }

  function next() {
    if (!round) return;
    const c = nextCard(round);
    if (c) {
      ask(c);
      result.innerHTML = EMPTY;
      input.focus();
    } else finished(round);
  }

  async function override() {
    if (!round || !card?.result || card.result.ok || busy) return;
    busy = true;
    try {
      const r = demo ? demoOverride(round, card.idx) : await load(`/api/verbs/${round.id}/${card.idx}/override`, post({}));
      round = r;
      card = r.cards.find((c) => c.idx === card!.idx) ?? null;
      header(r);
      if (card) showResult(card);
      input.focus();
    } catch (err) {
      toast(`Couldn't change that: ${(err as Error).message}`);
    } finally {
      busy = false;
    }
  }

  async function listen() {
    if (!card?.result || demo) return;
    try {
      const res = await fetch("/api/tts", post({ text: card.result.kana }));
      if (!res.ok) throw new Error(`server error ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = new Audio(url);
      a.addEventListener("ended", () => URL.revokeObjectURL(url));
      await a.play();
    } catch (err) {
      toast(`Couldn't play it: ${(err as Error).message}`);
    }
  }

  hintBtn.addEventListener("click", () => {
    hint.hidden = !hint.hidden;
    hintBtn.setAttribute("aria-pressed", String(!hint.hidden));
  });
  checkBtn.addEventListener("click", check);
  nextBtn.addEventListener("click", next);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return; // Enter that confirms the IME's kanji isn't a submit
    e.preventDefault();
    if (card?.result) next();
    else check();
  });
  result.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest("button")?.dataset.act;
    if (act === "listen") listen();
    if (act === "override") override();
  });

  moreBtn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    moreBtn.disabled = true;
    try {
      show(demo ? demoRound("extra") : await load("/api/verbs/more", post({})));
      input.focus();
    } catch (err) {
      toast(`Couldn't deal more cards: ${(err as Error).message}`);
    } finally {
      busy = false;
      moreBtn.disabled = false;
    }
  });

  if (demo) show(demoRound("daily"));
  else
    load("/api/verbs").then(show, (err) => {
      meta.textContent = "Not ready";
      result.innerHTML = `<p class="empty">${esc((err as Error).message)}</p>`;
    });
}

/** 書きます over かきます → 書(か)きます: furigana over the part that differs. */
function ruby(kanji: string, kana: string): string {
  if (kanji === kana) return esc(kanji);
  let n = 0;
  while (n < kanji.length && n < kana.length && kanji[kanji.length - 1 - n] === kana[kana.length - 1 - n]) n++;
  const tail = kanji.slice(kanji.length - n);
  return `<ruby>${esc(kanji.slice(0, kanji.length - n))}<rt>${esc(kana.slice(0, kana.length - n))}</rt></ruby>${esc(tail)}`;
}

const post = (body: object): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// ── ?demo: sample cards for looking at the design without the server. Not real data. ──
const DEMO: [VerbCard["verb"], VerbCard["form"], string, string, string, string][] = [
  [{ masu: "書きます", kana: "かきます", meaning: "写", lesson: 5, group: 1 }, { id: "te", ja: "て形", en: "te-form" }, "書いて", "かいて", "く → いて", "Group 1"],
  [{ masu: "食べます", kana: "たべます", meaning: "吃", lesson: 5, group: 2 }, { id: "potential", ja: "可能形", en: "potential" }, "食べられる", "たべられる", "る → られる", "Group 2"],
  [{ masu: "来ます", kana: "きます", meaning: "来", lesson: 6, group: 3 }, { id: "nai", ja: "ない形", en: "negative" }, "来ない", "こない", "くる → こない", "Group 3 (来る)"],
];
function demoRound(kind: VerbRound["kind"]): VerbRound {
  return {
    id: kind === "daily" ? 1 : 2, kind, day: new Date().toLocaleDateString("en-CA"), lesson: 40,
    cards: DEMO.map(([verb, form], idx) => ({ idx, retry: false, verb, form })),
  };
}

function demoAnswer(r: VerbRound, idx: number, text: string): VerbRound {
  const c = r.cards.find((x) => x.idx === idx)!;
  const [, , kanji, kana, rule, note] = DEMO.find(([v, f]) => v.masu === c.verb.masu && f.id === c.form.id)!;
  const ok = text === kanji || text === kana;
  const ranuki = c.form.id === "potential" && text.endsWith("べれる");
  c.result = { answer: text, ok, verdict: ok ? "right" : ranuki ? "ranuki" : "wrong", overridden: false, kanji, kana, rule, note };
  if (!ok && !c.retry) r.cards.push({ ...c, idx: r.cards.length, retry: true, result: undefined });
  return { ...r, cards: [...r.cards] };
}

function demoOverride(r: VerbRound, idx: number): VerbRound {
  const c = r.cards.find((x) => x.idx === idx)!;
  c.result = { ...c.result!, ok: true, overridden: true };
  return { ...r, cards: r.cards.filter((x) => !(x.retry && !x.result && x.verb.masu === c.verb.masu && x.form.id === c.form.id)) };
}
