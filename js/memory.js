// What the app remembers from one chat to the next.
//
//   layer 1  "me"     lasting notes about the person
//   layer 2  "topic"  things that are going on, one note for each topic
//   layer 3           the recent messages, word for word (continuity.js)
//
// The privacy rule lives here. A note that came from a phone chat has
// cloudOk = false, nothing in the app can change that, and allowed() leaves it
// out of everything a chat on a model service sends, the note-taking step
// included, whichever of the two services that chat runs on.
import { estimateTokens, languageOf, newId } from './continuity.js';

export const allowed = (notes, kind) => (kind === 'cloud' ? notes.filter((n) => n.cloudOk === true) : notes);

const norm = (s) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const grams = (s) => { const t = norm(s).replace(/ /g, ''); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
export function overlap(a, b) {
  const x = grams(a), y = grams(b); if (!x.size || !y.size) return 0;
  let n = 0; for (const g of x) if (y.has(g)) n++;
  return n / Math.min(x.size, y.size);
}
const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Picks the notes a new part of a chat starts with. Returns ids, so an edited or deleted note is right at once. */
export function chooseNotes(notes, kind, about, budget) {
  const pool = allowed(notes, kind);
  const me = pool.filter((n) => n.layer === 'me').sort((a, b) => b.updated - a.updated);
  const hit = (n) => (overlap(n.topic, about) > 0.7 ? 1 : 0) + overlap(n.text, about) * 0.3;
  const topics = pool.filter((n) => n.layer === 'topic').sort((a, b) => hit(b) - hit(a) || b.updated - a.updated);
  const ids = []; let used = 0;
  const take = (list, max) => { for (const n of list) { const t = estimateTokens(line(n)) + 2; if (used + t > max) continue; used += t; ids.push(n.id); } };
  take(me, budget * 0.6);
  take(topics, budget);
  return ids;
}
const line = (n) => (n.layer === 'topic' ? `- ${n.topic}: ${n.text} (as of ${day(n.updated)})` : `- ${n.text}`);

/** The notes as the model reads them, right under the system prompt. */
export function memoryBlock(notes, ids, kind) {
  const by = new Map(allowed(notes, kind).map((n) => [n.id, n]));
  const list = (ids || []).map((id) => by.get(id)).filter(Boolean);
  if (!list.length) return '';
  const me = list.filter((n) => n.layer === 'me'), topics = list.filter((n) => n.layer === 'topic');
  return [me.length && 'What you know about the user from earlier chats:\n' + me.map(line).join('\n'),
    topics.length && 'What is going on in their life:\n' + topics.map(line).join('\n'),
    'Use these only when they help. Do not list them.'].filter(Boolean).join('\n\n');
}

// -------------------------------------------------------------- taking notes

export function notePrompt(said, known) {
  const ja = languageOf(said) === 'ja';
  const have = known.map(line).join('\n');
  return [
    { role: 'system', content: ja ? '利用者の発言から、次の会話でも役立つ事実だけを抜き出してください。' : 'You pick out facts from what a user said that will still be useful in a later conversation.' },
    { role: 'user', content: ja
      ? (have ? `すでにあるメモ:\n${have}\n\n` : '') + `利用者の発言:\n${said}\n\n新しい事実だけを、最大4行で書いてください。1行に1つ、次の形で書きます。\nME: 本人について長く変わらない事実\nTOPIC 件名: いま進んでいることの状況\n発言にないことは書かないでください。新しい事実がなければ NONE とだけ書いてください。`
      : (have ? `Notes you already have:\n${have}\n\n` : '') + `The user said:\n${said}\n\nWrite only new facts, four lines at most, one fact to a line, like this:\nME: a lasting fact about the user\nTOPIC name of the topic: where something they are busy with stands\nNever write anything the user did not say. If there is nothing new, write only NONE.` },
  ];
}

/** True when a note says only what the person said. Small models like to make things up. */
export function grounded(text, said) {
  const src = norm(said);
  for (const n of norm(text).match(/\p{N}+/gu) || []) if (!src.includes(n)) return false;
  for (const w of text.match(/(?<=[^.!?。\n]\s)[A-Z][\w'-]{2,}/g) || []) if (!src.includes(norm(w))) return false;
  if (languageOf(text) === 'ja' || languageOf(said) === 'ja') return overlap(text, said) >= 0.6;
  const words = norm(text).split(' ').filter((w) => w.length > 3 && !/^(user|users|they|their|them|have|with|that|this|from|about|wants|likes|named|name|lives|works|plans|planning|currently|prefers)$/.test(w));
  if (!words.length) return false;
  return words.filter((w) => src.includes(w.slice(0, Math.max(4, w.length - 2)))).length / words.length >= 0.75;
}

export function parseNotes(raw, said) {
  const out = [];
  for (const l of String(raw || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').split('\n')) {
    const m = l.replace(/^[\s\-*•・]+/, '').replace(/\*\*/g, '').match(/^(ME|TOPIC)\s*([^:：]{0,60})[:：]\s*(.+)$/i);
    if (!m) continue;
    const layer = m[1].toUpperCase() === 'ME' ? 'me' : 'topic', topic = m[2].replace(/^[<\[(「]|[>\])」]$/g, '').trim(), text = m[3].trim().slice(0, 240);
    if (text.length < 5 || /^none\b/i.test(text) || (layer === 'topic' && !topic)) continue;
    if (!grounded(text, said) || (topic && !grounded(topic, said) && overlap(topic, said) < 0.6)) continue;
    out.push({ layer, topic: layer === 'topic' ? topic : '', text });
  }
  return out.slice(0, 4);
}

/** When a weak model gives nothing usable: the person's own plain statements about themselves. */
export function ownStatements(said) {
  const strong = /\b(my name is|call me|i live|i work|i('m| am) (a|an|from|living|working|allergic)|i (always|never|prefer|love|hate)|my (wife|husband|son|daughter|dog|cat|job|company|boss) (is|works|has))\b|(私|僕)の名前|と呼んで|に住んで|で働い|が(好き|嫌い|苦手)/i;
  return [...new Set((said.match(/[^.!?。！？\n]+[.!。！]?/g) || []).map((s) => s.trim()).filter((s) => s.length > 8 && s.length < 160 && strong.test(s) && !/[?？]$/.test(s)))]
    .slice(0, 2).map((text) => ({ layer: 'me', topic: '', text: languageOf(text) === 'ja' ? `本人の言葉:「${text}」` : `In their words: "${text}"` }));
}

/**
 * Adds what was found to the notes. Returns what changed, so it can be shown and undone.
 * Notes of one kind never touch notes of the other: what a phone chat taught stays apart.
 */
export function mergeNotes(notes, found, kind, now = Date.now()) {
  const cloudOk = kind === 'cloud', changes = [];
  for (const f of found) {
    const same = notes.filter((n) => n.cloudOk === cloudOk && n.layer === f.layer);
    if (f.layer === 'me') {
      // Already known from anywhere this chat may read: nothing to do.
      if (allowed(notes, kind).some((n) => n.layer === 'me' && overlap(n.text, f.text) > 0.85 && n.text.length >= f.text.length * 0.8)) continue;
    } else {
      const old = same.find((n) => norm(n.topic) === norm(f.topic) || overlap(n.topic, f.topic) > 0.85);
      if (old) {
        if (overlap(old.text, f.text) > 0.9 && old.text.length >= f.text.length) continue;
        const before = { ...old };
        old.text = overlap(old.text, f.text) > 0.6 ? f.text : (old.text + ' ' + f.text).slice(-320);
        old.updated = now;
        if (kind === 'phone') old.from = 'phone'; // from here on it holds phone-chat content, so it can't be opened up
        changes.push({ note: old, before });
        continue;
      }
    }
    const note = { id: newId(), layer: f.layer, topic: f.topic, text: f.text, cloudOk, from: kind, updated: now };
    notes.push(note); changes.push({ note, before: null });
  }
  return changes;
}
