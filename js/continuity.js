// Keeps a long chat going when the model's memory (its "context") fills up.
//
// A chat is a chain of parts. Each part starts with notes made from the parts
// before it, plus the last few turns word for word. Nothing is ever deleted:
// the full text of every part stays in the chat, and only what is SENT to the
// model gets shorter.
//
// This file knows nothing about the screen, the network or the model. The model
// is passed in as `generate`, so a phone chat can only be summarized by the
// phone's own model: see engineFor() in engines.js.

const KANA = /[\u3040-\u30ff]/g;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/g;

export function estimateTokens(text) {
  const s = String(text || '');
  const cjk = (s.match(CJK) || []).length;
  return Math.ceil(cjk * 1.1 + (s.length - cjk) / 3.6);
}

export function languageOf(text) {
  const s = String(text || '');
  const kana = (s.match(KANA) || []).length;
  return kana > 0 && kana / Math.max(1, s.length) > 0.08 ? 'ja' : 'en';
}

export const newId = () =>
  globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);

export const newPart = (extra = {}) => ({
  id: newId(), summary: '', quotes: [], carry: [], rough: false, messages: [], noteIds: null, started: Date.now(), ...extra,
});

const lastPart = (chat) => chat.parts[chat.parts.length - 1];
const allMessages = (chat) => chat.parts.flatMap((p) => p.messages);

/** Messages of the current part that the model sees word for word, oldest first. */
export function liveMessages(chat) {
  const part = lastPart(chat);
  const byId = new Map(allMessages(chat).map((m) => [m.id, m]));
  return [...part.carry.map((id) => byId.get(id)).filter(Boolean), ...part.messages]
    .filter((m) => m.content && !m.failed);
}

/** Pinned messages that are no longer in the live messages. */
export function pinnedOlder(chat) {
  const live = new Set(liveMessages(chat).map((m) => m.id));
  return allMessages(chat).filter((m) => m.pinned && m.content && !m.failed && !live.has(m.id));
}

/** The notes block that sits under the system prompt from part 2 on. */
export function notesBlock(chat) {
  const part = lastPart(chat);
  const pins = pinnedOlder(chat);
  if (!part.summary && !part.quotes.length && !pins.length) return '';
  const out = ['This conversation has been going on for a while. Notes from the earlier part:'];
  if (part.summary) out.push(part.summary);
  if (part.quotes.length) out.push("The user's own words from earlier:\n" + part.quotes.map((q) => '- ' + q).join('\n'));
  if (pins.length) {
    out.push('Pinned by the user, word for word:\n' +
      pins.map((m) => `- ${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n'));
  }
  out.push('Use these notes silently and go on with the conversation. Do not greet the user again.');
  return out.join('\n\n');
}

/**
 * Exactly what is sent to the model. `memory` turns the chat into the notes from
 * earlier chats (memory.js); it is a function so that it always reads the newest notes.
 */
let memory = () => '';
export const useMemory = (fn) => { memory = fn; };
export function buildMessages(chat) {
  const system = [String(chat.system || '').trim(), memory(chat), notesBlock(chat)].filter(Boolean).join('\n\n');
  // Many chat templates insist that user and assistant take turns, so join neighbors.
  const turns = [];
  for (const m of liveMessages(chat)) {
    const prev = turns[turns.length - 1];
    if (prev && prev.role === m.role) prev.content += '\n\n' + m.content;
    else turns.push({ role: m.role, content: m.content });
  }
  while (turns.length && turns[0].role === 'assistant') turns.shift();
  return system ? [{ role: 'system', content: system }, ...turns] : turns;
}

export async function countMessages(messages, count) {
  let n = 4;
  for (const m of messages) n += (await count(m.content)) + 6;
  return n;
}

export const replyRoom = (ctx) => Math.max(128, Math.min(1024, Math.floor(ctx / 4)));

/**
 * 'ok'    there is room
 * 'soon'  tidy up now, while the user reads the reply
 * 'must'  the next reply would not fit
 */
export function pressure(tokens, ctx) {
  if (tokens + replyRoom(ctx) > ctx * 0.97) return 'must';
  if (tokens > ctx * 0.62) return 'soon';
  return 'ok';
}

export class TooLongError extends Error {
  constructor(what) { super(what); this.name = 'TooLongError'; this.what = what; }
}

// ---------------------------------------------------------------- summaries

export function summaryPrompt(previous, transcript, words, lang) {
  if (lang === 'ja') {
    return [
      { role: 'system', content: 'あなたは会話のメモを取る係です。メモだけを書いてください。' },
      { role: 'user', content:
        (previous ? `これまでのメモ:\n${previous}\n\n` : '') +
        `追加する会話:\n${transcript}\n\n` +
        '元の会話がなくても話を続けられるように、メモを更新してください。' +
        '名前、数字、日付、決まったこと、希望、まだ答えていない質問はそのまま残します。雑談は省きます。' +
        `短い箇条書きで、日本語で、${Math.round(words * 2)}文字以内で書いてください。` },
    ];
  }
  return [
    { role: 'system', content: 'You take notes on conversations. Write only the notes.' },
    { role: 'user', content:
      (previous ? `Notes so far:\n${previous}\n\n` : '') +
      `Conversation to add:\n${transcript}\n\n` +
      'Update the notes so that the conversation can go on without the original text. ' +
      'Keep names, numbers, dates, decisions, wishes and unanswered questions exactly. Leave out small talk. ' +
      `Use short bullet points, in the language of the conversation, ${words} words at most.` },
  ];
}

/** Removes what small models add around a summary, and stops repeated lines. */
export function cleanSummary(raw) {
  let s = String(raw || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').trim();
  s = s.replace(/^```\w*\n?|\n?```$/g, '').trim();
  s = s.replace(/^(sure|okay|certainly|of course)[^\n]*\n+/i, '');
  s = s.replace(/^(here (is|are)|below (is|are)|updated notes|notes|summary|以下|更新(した|された)?メモ|メモ)[^\n]{0,80}[:：]\s*\n?/i, '');
  const seen = new Set();
  const lines = [];
  for (const line of s.split('\n')) {
    const key = line.toLowerCase().replace(/[\s\-*•・\d.]+/g, '');
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    lines.push(line.trimEnd());
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A summary that is empty, longer than its source, or stuck in a loop is no use. */
export function summaryLooksBad(summary, source) {
  if (summary.length < 12) return true;
  if (source.length > 200 && summary.length > source.length) return true;
  // Some small models chat back instead of taking notes.
  if (/\b(would you like|i'd (also )?(love|be)|i'm (glad|happy|sorry)|let me know|how can i|feel free|conversation to add|notes so far|revised version)\b|追加する会話|お手伝い|いかがですか/i.test(summary)) return true;
  const words = summary.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (languageOf(summary) === 'en' && words.length > 40) {
    const trigrams = words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`);
    if (new Set(trigrams).size / trigrams.length < 0.5) return true;
  }
  return false;
}

/** Notes are about the user. Lines in the model's own chatty voice, and repeated sentences, are not notes. */
export function onlyNotes(summary) {
  const seen = new Set();
  return summary.split('\n').map((l) => (l.match(/[^.!?。！？]+[.!?。！？]*\s*/g) || []).filter((s) => {
    const key = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return !/\b(i'm|i think|i hope|i'd|i can|i'll|let's|we can|it's (always|just|great|wonderful)|this is (what|amazing|great)|you (can|could|should|might))\b/i.test(s);
  }).join('').trimEnd()).filter((l) => l.replace(/[\s\-*•・]/g, '') &&
    // The prompt asks for bullet points. Anything else from a tiny model is a story, not a note.
    /^\s*([-*•・]|\d+[.)])/.test(l)).join('\n').trim();
}

/** Drops lines with a number or a name that the source doesn't have. Small models make those up. */
export function dropInvented(summary, source) {
  const src = source.toLowerCase().normalize('NFKC');
  const has = (w) => src.includes(w.toLowerCase().normalize('NFKC'));
  return summary.split('\n').filter((l) => {
    const body = l.replace(/^\s*(?:[-*•・]|\d+[.)])\s*/, '');
    return (body.match(/\p{N}+/gu) || []).every(has) &&
      (body.match(/(?<=[\p{L},]\s)[A-Z][\p{L}'-]{2,}/gu) || []).every((w) => /^(User|Assistant|The|They)$/.test(w) || has(w));
  }).join('\n').trim();
}

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

/**
 * The user's own sentences that are most likely to matter later. It is plain
 * code, not a model, so it can't invent anything. It covers for the weak
 * summaries of small phone models.
 */
export async function pickQuotes(previous, messages, budget, count) {
  const fresh = [];
  for (const m of messages) {
    if (m.role !== 'user') continue;
    for (const part of oneLine(m.content).match(/[^.!?。！？]+(?:[.!?。！？]+|$)/g) || []) {
      const s = part.trim();
      if (s.length < 8) continue;
      fresh.push(clip(s, 180));
    }
  }
  const score = (s) =>
    (/[0-9０-９]/.test(s) ? 2 : 0) +
    (/\b(i|i'm|my|we|our|name|call|must|never|always|prefer|want|need|like|decided|remember)\b/i.test(s) ? 2 : 0) +
    (/(私|僕|俺|わたし|名前|必ず|絶対|好き|嫌い|ほしい|欲しい|したい|決め|覚え|予定)/.test(s) ? 2 : 0) +
    (/\s[A-Z][a-z]+/.test(s) ? 1 : 0) -
    (/[?？]$|か。?$/.test(s) ? 2 : 0);
  const list = [...new Set([...previous, ...fresh])].map((s, i) => ({ s, i, v: score(s) }));
  const chosen = [];
  let used = 0;
  for (const q of [...list].sort((a, b) => b.v - a.v || b.i - a.i)) {
    if (q.v < 1) break;
    const n = (await count(q.s)) + 3;
    if (used + n > budget) continue;
    used += n;
    chosen.push(q);
  }
  return chosen.sort((a, b) => a.i - b.i).map((q) => q.s);
}

const label = (m) => (m.role === 'user' ? 'User' : 'Assistant');

/** Cuts the old messages into pieces that each fit the model. */
async function chunks(messages, budget, count) {
  const out = [];
  let cur = '', used = 0;
  const push = () => { if (cur) out.push(cur); cur = ''; used = 0; };
  for (const m of messages) {
    let rest = m.content.trim();
    while (rest) {
      let piece = rest;
      let n = (await count(piece)) + 4;
      if (n > budget) {
        // One message is bigger than a whole piece, so split it.
        let len = Math.max(40, Math.floor(piece.length * (budget / n) * 0.9));
        piece = rest.slice(0, len);
        n = (await count(piece)) + 4;
        while (n > budget && len > 40) { len = Math.floor(len * 0.7); piece = rest.slice(0, len); n = (await count(piece)) + 4; }
      }
      if (used + n > budget) push();
      cur += `${label(m)}: ${piece}\n`;
      used += n;
      rest = rest.slice(piece.length).trim();
    }
  }
  push();
  return out;
}

/** Shortens text to a number of tokens, on a line break when it can. */
async function fit(text, budget, count) {
  let s = text;
  let n = await count(s);
  while (n > budget && s.length > 20) {
    s = s.slice(0, Math.floor(s.length * Math.min(0.9, budget / n)));
    const cut = Math.max(s.lastIndexOf('\n'), s.lastIndexOf('. '), s.lastIndexOf('。'));
    if (cut > s.length * 0.6) s = s.slice(0, cut + 1);
    n = await count(s);
  }
  return s.trim();
}

/**
 * Makes the next part of a chat. Returns the new part and changes nothing, so a
 * stop or a crash halfway leaves the chat as it was.
 *
 * ctx       the model's memory, in tokens
 * count     async (text) => tokens
 * generate  async (messages, maxTokens) => text, by the chat's own model
 * quotes    also keep the user's own sentences (for small phone models)
 */
export async function makeNextPart(chat, { ctx, count, generate, quotes = false, onProgress = () => {} }) {
  const part = lastPart(chat);
  const live = liveMessages(chat);

  // What stays word for word: the newest turns, up to a quarter of the memory.
  const tailBudget = Math.floor(ctx * 0.25);
  let tail = [], used = 0;
  for (let i = live.length - 1; i >= 0; i--) {
    const n = (await count(live[i].content)) + 6;
    const mustKeep = i === live.length - 1 && live[i].role === 'user'; // still waiting for its answer
    if (!mustKeep && (used + n > tailBudget || tail.length >= 6)) break;
    tail.unshift(live[i]);
    used += n;
  }
  while (tail.length > 1 && tail[0].role === 'assistant') tail.shift();
  if (tail.length === 1 && tail[0].role === 'assistant') tail = [];

  const sys = await count(chat.system || '');
  if (sys > ctx * 0.6) throw new TooLongError('system');
  // Everything is recent and it still doesn't fit: keep only the open question.
  if (tail.length === live.length) tail = tail.at(-1)?.role === 'user' ? tail.slice(-1) : [];
  const head = live.slice(0, live.length - tail.length);
  if (!head.length) throw new TooLongError(tail.length ? 'message' : 'nothing');

  const maxOut = Math.max(96, Math.min(700, Math.floor(ctx * 0.14)));
  const words = Math.floor(maxOut * 0.6);
  const headText = head.map((m) => m.content).join('\n');
  const lang = languageOf(headText);
  const overhead = 170;
  const budget = Math.floor(ctx * 0.92) - maxOut * 2 - overhead;
  if (budget < 60) throw new TooLongError('context');

  let summary = await fit(part.summary, maxOut, count);
  let rough = part.rough;
  const pieces = await chunks(head, budget, count);
  for (let i = 0; i < pieces.length; i++) {
    onProgress(i, pieces.length);
    let text = cleanSummary(await generate(summaryPrompt(summary, pieces[i], words, lang), maxOut));
    if (quotes) text = onlyNotes(dropInvented(text, summary + '\n' + pieces[i]));
    if (summaryLooksBad(text, summary + pieces[i])) {
      // Keep the old notes and add the plain beginnings of what the user said.
      const plain = pieces[i].split('\n').filter((l) => l.startsWith('User: '))
        .map((l) => '- ' + clip(oneLine(l.slice(6)), 120)).join('\n');
      summary = await fit([summary, plain].filter(Boolean).join('\n'), maxOut, count);
      rough = true;
    } else {
      summary = await fit(text, maxOut, count);
    }
  }
  onProgress(pieces.length, pieces.length);

  const kept = quotes ? await pickQuotes(part.quotes, head, Math.floor(ctx * 0.1), count) : [];
  const next = newPart({ summary, quotes: kept, carry: tail.map((m) => m.id), rough });

  // Last check: the new part has to leave room to go on.
  const trial = { ...chat, parts: [...chat.parts, next] };
  const size = await countMessages(buildMessages(trial), count);
  if (size + replyRoom(ctx) > ctx * 0.97) {
    if (next.quotes.length) next.quotes = [];
    const again = await countMessages(buildMessages(trial), count);
    if (again + replyRoom(ctx) > ctx * 0.97) {
      throw new TooLongError(sys > ctx * 0.4 ? 'system' : pinnedOlder(trial).length ? 'pins' : 'message');
    }
  }
  return next;
}
