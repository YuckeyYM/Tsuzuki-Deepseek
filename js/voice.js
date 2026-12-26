// Voice typing (speech to text) and reading answers aloud (text to speech).
// Reading aloud uses the voices built into the phone, so the text stays on it.
// Voice typing uses the browser's speech recognition: Safari may send the sound to Apple for it.

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
const synth = globalThis.speechSynthesis;
const Rec = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const canSpeak = !!synth && typeof globalThis.SpeechSynthesisUtterance === 'function';
export const canListen = typeof Rec === 'function';

// ------------------------------------------------------------ plain text
/** Turns a model's Markdown into short pieces to read, each with its language ('en' or 'ja'). */
export function speakable(md) {
  const s = String(md || '')
    .replace(/<think>[\s\S]*?(<\/think>|$)/gi, ' ')
    .replace(/```[\s\S]*?(```|$)/g, ' ')            // code is not read out
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')    // a link: read its words
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(?:[-*•・]|\d+[.)])[ \t]+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*/g, '$1$2')
    .replace(/[*#>|~]+/g, ' ')
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ');
  const out = [];
  for (let line of s.split(/\n+/)) {
    // A heading or list item has no full stop. Give it one, so the voice pauses there.
    line = line.trim();
    if (line && !/[.!?。！？:;,、…"”」』)]$/.test(line)) line += CJK.test(line) ? '。' : '.';
    for (let t of line.split(/(?<=[.!?。！？])\s+|(?<=[。！？])/)) {
      t = t.replace(/\s+/g, ' ').trim();
      if (!/[\p{L}\p{N}]/u.test(t)) continue;
      const lang = CJK.test(t) ? 'ja' : 'en';
      const last = out[out.length - 1];
      // Very short pieces sound choppy on their own, so they join the one before.
      const short = lang === 'ja' ? 6 : 12; // Japanese says more in fewer characters
      if (last && last.lang === lang && (t.length < short || last.text.length < short) && last.text.length + t.length < 160) last.text += (lang === 'ja' ? '' : ' ') + t;
      else out.push({ text: t, lang });
    }
  }
  return out;
}

/** Joins what the recognizer heard. Safari sometimes repeats everything so far as a new piece. */
export function joinHeard(pieces) {
  let out = '';
  for (const p of pieces) {
    const t = String(p || '').trim(); if (!t) continue;
    const lo = out.toLowerCase(), lt = t.toLowerCase();
    if (out && lt.startsWith(lo)) out = t;
    else if (out && lo.endsWith(lt)) continue;
    else out = out ? out + glue(out, t) + t : t;
  }
  return out;
}
const glue = (a, b) => (CJK.test(a.slice(-1)) || CJK.test(b[0]) ? '' : ' ');
/** Adds dictated text after what is already in the box. */
export const addTo = (before, heard) => (!heard ? before : !before.trim() ? heard : before.replace(/\s+$/, '') + glue(before.trim(), heard) + heard);

// ---------------------------------------------------------------- voices
// Joke voices that come with Apple systems. They are never picked on their own.
const ODD = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;
const listeners = new Set();
export const onVoices = (fn) => listeners.add(fn);
synth?.addEventListener?.('voiceschanged', () => listeners.forEach((f) => f()));

// Old voices that sound robotic next to the newer ones.
const OLD = /^(Fred|Junior|Ralph|Kathy|Princess|Vicki|Victoria|Agnes|Bruce)\b/i;
// Voices that sound natural, as long as nothing better (Premium, Enhanced, Siri) is on the phone.
const GOOD = /^(Ava|Zoe|Allison|Evan|Nathan|Noelle|Tom|Susan|Samantha|Alex|Daniel|Karen|Serena|Kate|Oliver|Kyoko|Otoya|Hattori|O-ren)\b/i;
const rank = (v) => (v.localService ? 8 : 0) + (/premium/i.test(v.name) ? 4 : /enhanced|siri|natural|neural/i.test(v.name) ? 3 : 0)
  + (GOOD.test(v.name) ? 2 : 0) + (/^(en-US|ja-JP)$/i.test(v.lang.replace('_', '-')) ? 1 : 0) + (v.default ? 0.5 : 0)
  - (OLD.test(v.name) ? 3 : 0) - (ODD.test(v.name) ? 20 : 0);
/** The phone's voices for 'en' or 'ja', best first. Online voices send the text to the browser's maker. */
export function voices(lang) {
  if (!canSpeak) return [];
  return synth.getVoices().filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang)).sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
}
function voiceFor(lang, uri, localOnly) {
  const list = voices(lang).filter((v) => !localOnly || v.localService);
  return list.find((v) => v.voiceURI === uri) || list[0] || null;
}

// ----------------------------------------------------------- reading out
let run = 0, now = null; // now: { id } while something is being read
const changed = new Set();
export const onSpeaking = (fn) => changed.add(fn);
const tell = () => changed.forEach((f) => f(now?.id ?? null));
export const speakingId = () => now?.id ?? null;
const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older Safari */ } };

/** Safari only lets a page speak after a tap. Call this inside a tap, before reading out later on. */
let unlocked = false;
export function unlock() {
  if (!canSpeak || unlocked) return;
  unlocked = true;
  const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u);
}

export function stopSpeaking() {
  run++;
  if (canSpeak && (synth.speaking || synth.pending)) synth.cancel();
  if (now) { now = null; session('auto'); tell(); }
}

/** Reads text aloud, one sentence at a time (Safari sometimes stops after the first one of a long text). */
export async function speak(text, { id = null, rate = 1, voiceEn = '', voiceJa = '', localOnly = false } = {}) {
  if (!canSpeak) throw new Error('This browser cannot read aloud.');
  stopSpeaking();
  const mine = ++run;
  const pieces = speakable(text);
  if (!pieces.length) return;
  now = { id }; tell();
  session('playback');
  await new Promise((r) => setTimeout(r, 80)); // speaking right after cancel() is sometimes dropped
  // Safari fills in its list of voices a moment after the page opens.
  if (!synth.getVoices().length) await new Promise((r) => { const t = setTimeout(r, 1500); synth.addEventListener?.('voiceschanged', () => { clearTimeout(t); r(); }, { once: true }); });
  try {
    for (const p of pieces) {
      if (mine !== run) return;
      await sayOne(p, { rate, uri: p.lang === 'ja' ? voiceJa : voiceEn, localOnly }, () => mine !== run);
    }
  } finally {
    if (mine === run) { now = null; session('auto'); tell(); }
  }
}
function sayOne(p, { rate, uri, localOnly }, gone) {
  return new Promise((ok) => {
    const u = new SpeechSynthesisUtterance(p.text);
    const v = voiceFor(p.lang, uri, localOnly);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = p.lang === 'ja' ? 'ja-JP' : 'en-US';
    u.rate = rate;
    let done = false, started = false;
    const end = () => { if (done) return; done = true; clearInterval(watch); ok(); };
    u.onstart = () => { started = true; };
    u.onend = end; u.onerror = end;
    // Safari now and then never says a sentence has ended. Move on when it has clearly stopped,
    // or after a generous time for the sentence's length.
    const limit = Date.now() + 5000 + (p.text.length * (p.lang === 'ja' ? 260 : 110)) / rate;
    let quiet = 0;
    const watch = setInterval(() => {
      if (gone()) return end();
      quiet = synth.speaking || synth.pending ? 0 : quiet + 1;
      if ((started && quiet >= 3) || Date.now() > limit) end();
    }, 250);
    synth.speak(u);
  });
}

// ----------------------------------------------------------- voice typing
/**
 * Starts listening. onText(text) gets everything heard so far, again and again.
 * onEnd(problem) comes once at the end: problem is '' or a sentence for the person.
 * Returns { stop() } to finish and keep the text, and { cancel() } to finish and ignore what comes after.
 */
export function listen({ lang = 'en-US', onText, onEnd }) {
  if (!canListen) { onEnd?.("Voice typing doesn't work in this browser. Tap the message box and use the microphone on the keyboard."); return { stop() {}, cancel() {} }; }
  stopSpeaking(); // so it doesn't hear its own voice
  const r = new Rec();
  r.lang = lang; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1;
  let off = false, problem = '', heard = '', timer = 0, hard = 0;
  const finish = () => { if (off) return; off = true; clearTimeout(timer); clearTimeout(hard); session('auto'); onEnd?.(problem, heard); };
  // stop() lets the last words come in. Some browsers then never say they have ended, so it gives up after a moment.
  const end = () => {
    try { r.stop(); } catch { /* already stopped */ }
    clearTimeout(hard); hard = setTimeout(() => { try { r.abort(); } catch { /* already stopped */ } finish(); }, 1500);
  };
  // Stops by itself after a pause, the way the keyboard's microphone does.
  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(end, ms); };
  r.onresult = (e) => {
    if (off) return;
    heard = joinHeard([...e.results].map((x) => x[0]?.transcript || ''));
    onText?.(heard); wait(4000);
  };
  r.onerror = (e) => {
    problem = {
      'not-allowed': "The app isn't allowed to use the microphone. Allow the microphone for this site in Safari's settings, then try again.",
      'service-not-allowed': "Voice typing isn't available here. Tap the message box and use the microphone on the keyboard.",
      'audio-capture': 'No microphone was found.',
      network: 'Voice typing needs the internet in this browser. Use the microphone on the keyboard instead.',
      'language-not-supported': 'Voice typing does not know this language here.',
    }[e.error] || (e.error === 'no-speech' || e.error === 'aborted' ? '' : `Voice typing stopped (${e.error}).`);
  };
  r.onend = finish;
  try { r.start(); wait(8000); } catch (e) { off = true; onEnd?.(e.message || String(e), ''); }
  return {
    stop() { if (!off) end(); },
    cancel() { if (off) return; problem = ''; off = true; clearTimeout(timer); clearTimeout(hard); try { r.abort(); } catch { /* already stopped */ } session('auto'); onEnd?.('', heard); },
  };
}
