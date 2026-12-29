// Voice typing and reading aloud, with a pretend recognizer and a pretend speech engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const said = [], recs = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
class Utterance { constructor(text) { this.text = text; } }
const synth = {
  speaking: false, pending: false, list: () => [{ name: 'Fred', lang: 'en-US', localService: true, voiceURI: 'fred' },
    { name: 'Samantha', lang: 'en-US', localService: true, voiceURI: 'sam' }, { name: 'Google US English', lang: 'en-US', localService: false, voiceURI: 'g' },
    { name: 'Kyoko', lang: 'ja-JP', localService: true, voiceURI: 'kyoko' }],
  getVoices() { return this.list(); }, addEventListener() {},
  speak(u) { said.push(u); this.speaking = true; setTimeout(() => { if (said.at(-1) === u && !u.dead) { this.speaking = false; u.onstart?.(); u.onend?.(); } }, 20); },
  cancel() { said.forEach((u) => { u.dead = true; }); this.speaking = false; },
};
class Rec {
  constructor() { recs.push(this); this.stopped = false; }
  start() {} stop() { this.stopped = true; if (!this.deaf) setTimeout(() => this.onend?.(), 10); } abort() { this.aborted = true; }
  hear(...texts) { this.onresult?.({ results: texts.map((t) => [{ transcript: t }]) }); }
}
globalThis.speechSynthesis = synth; globalThis.SpeechSynthesisUtterance = Utterance; globalThis.webkitSpeechRecognition = Rec;

// A pretend OpenRouter and a pretend sound card.
const calls = [], played = [];
const sp = (voices, formats, more = {}) => [{ type: 'speech', supported_parameters: { voice: { type: 'enum', values: voices }, response_format: { values: formats }, ...more } }];
const MODELS = { data: [
  { id: 'google/gemini-3.8-flash-tts', name: 'Google: Gemini 3.8 Flash TTS', output_modalities: sp(['Kore', 'Puck'], ['pcm', 'wav'], { instructions: {} }) },
  { id: 'hexgrad/kokoro-82m', name: 'hexgrad: Kokoro 82M', output_modalities: sp(['af_heart', 'jf_alpha'], ['mp3', 'pcm'], { speed: {} }) },
  { id: 'heygen/only-pcm', name: 'PCM only', output_modalities: sp(['nadine'], ['pcm']) },
  { id: 'fish/no-voices', name: 'No voices', output_modalities: sp([], ['mp3']) },
] };
globalThis.fetch = async (url, o = {}) => {
  url = String(url);
  if (url.endsWith('/audio/speech/models')) return new Response(JSON.stringify(MODELS));
  if (url.endsWith('/audio/speech')) {
    const body = JSON.parse(o.body); calls.push({ body, auth: o.headers.Authorization, signal: o.signal });
    if (body.voice === 'broke') return new Response(JSON.stringify({ error: { message: 'no credit' } }), { status: 402 });
    await wait(body.input.includes('slow') ? 300 : 5);
    if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    return new Response(new TextEncoder().encode(body.input));
  }
  throw new Error('unexpected fetch ' + url);
};
// Its clock only moves while it runs, and a phone can stop it: 'interrupted', or 'running' with a clock that stands still.
const phone = { made: [], blocked: false }; // blocked: a new one doesn't start either
globalThis.AudioContext = class {
  constructor() { this.state = 'suspended'; this.t = 0; this.last = Date.now(); this.sources = new Set(); this.destination = {}; phone.made.push(this); this.tick = setInterval(() => this.step(), 5); this.tick.unref(); }
  get currentTime() { this.step(); return this.t; }
  step() {
    const at = Date.now(), d = (at - this.last) / 1000; this.last = at; if (this.state !== 'running' || this.frozen) return;
    this.t += d; for (const s of this.sources) if (this.t >= s.until) { this.sources.delete(s); played.push(s.buffer.text); s.onended?.(); }
  }
  /** What the phone does. How: 'interrupted' or 'frozen'. stuck: resume() doesn't help. */
  cut(how, stuck) { this.step(); this.stuck = stuck; if (how === 'frozen') this.frozen = true; else this.state = 'interrupted'; }
  resume() { this.step(); this.asked = (this.asked || 0) + 1; if (this.stuck || phone.blocked) return new Promise(() => {}); if (this.state !== 'running') { this.state = 'running'; this.frozen = false; } return Promise.resolve(); }
  suspend() { this.step(); if (this.stuck) return new Promise(() => {}); this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; clearInterval(this.tick); return Promise.resolve(); }
  createBuffer(_, n, hz) { return { duration: n / hz, copyToChannel(x) { this.text = x.text; } }; }
  createBufferSource() {
    const c = this;
    return { connect() {}, stop() { c.sources.delete(this); },
      start(_, at = 0) { if (!this.buffer.text) return; starts.push([this.buffer.text, at, c.state, !!c.frozen]); this.until = c.currentTime + this.buffer.duration - at; c.sources.add(this); } };
  }
};
const starts = [];
globalThis.OfflineAudioContext = class { async decodeAudioData(ab) { const text = new TextDecoder().decode(ab); return { duration: text.includes('long') ? 0.4 : 0.05, text }; } };
const V = await import('../js/voice.js');

test('picks natural, local voices, and the one the person chose', () => {
  assert.equal(V.voices('en')[0].name, 'Samantha');
  assert.equal(V.voices('en').at(-1).name, 'Google US English');
  assert.equal(V.voices('ja')[0].name, 'Kyoko');
});

test('reads one sentence at a time, each in its language', async () => {
  said.length = 0; const ids = []; V.onSpeaking((id) => ids.push(id));
  await V.speak('Hello there. 「went」が正しいです。', { id: 'm1', voiceEn: 'g', localOnly: true });
  assert.deepEqual(said.map((u) => [u.text, u.voice.name]), [['Hello there.', 'Samantha'], ['「went」が正しいです。', 'Kyoko']]);
  assert.deepEqual(ids, ['m1', null]);
  said.length = 0;
  await V.speak('Hello there.', { voiceEn: 'g' });
  assert.equal(said[0].voice.name, 'Google US English', 'an online voice only when the chat may leave the phone');
});

test('stops reading at once', async () => {
  said.length = 0;
  const p = V.speak('One. Two two two. Three three three.', { id: 'm2' });
  await wait(150); V.stopSpeaking(); await p;
  assert.ok(said.length < 3, `read ${said.length} sentences`);
  assert.equal(V.speakingId(), null);
});

test('voice typing shows what it hears and ends once', async () => {
  const got = []; let ends = 0;
  const l = V.listen({ lang: 'en-US', onText: (t) => got.push(t), onEnd: () => ends++ });
  const r = recs.at(-1);
  assert.equal(r.lang, 'en-US'); assert.equal(r.continuous, true);
  r.hear('Hello'); r.hear('Hello', 'Hello how are you');
  assert.deepEqual(got, ['Hello', 'Hello how are you']);
  l.stop(); await wait(50);
  assert.equal(ends, 1);
});

test('voice typing ends even if the browser never says so', async () => {
  let ends = 0, heard;
  const l = V.listen({ onText() {}, onEnd: (p, h) => { ends++; heard = h; } });
  const r = recs.at(-1); r.deaf = true; r.hear('almost done');
  l.stop(); await wait(400); assert.equal(ends, 0, 'waits for the last words first');
  await wait(1300); assert.equal(ends, 1); assert.ok(r.aborted); assert.equal(heard, 'almost done');
});

test('after cancel, late words are ignored', async () => {
  const got = []; let ends = 0;
  const l = V.listen({ onText: (t) => got.push(t), onEnd: () => ends++ });
  const r = recs.at(-1);
  l.cancel(); r.hear('too late'); r.onend?.();
  assert.deepEqual(got, []); assert.equal(ends, 1);
});

test('explains a refused microphone', async () => {
  let problem;
  V.listen({ onText() {}, onEnd: (p) => { problem = p; } });
  const r = recs.at(-1); r.onerror({ error: 'not-allowed' }); r.onend();
  assert.match(problem, /microphone/);
  V.listen({ onText() {}, onEnd: (p) => { problem = p; } });
  recs.at(-1).onerror({ error: 'no-speech' }); recs.at(-1).onend();
  assert.equal(problem, '');
});

test('lists the OpenRouter voices it can play', async () => {
  const list = await V.cloudVoices();
  assert.deepEqual(list.map((m) => [m.id, m.format, m.speed, m.instructions]),
    [['google/gemini-3.8-flash-tts', 'wav', false, true], ['hexgrad/kokoro-82m', 'mp3', true, false]]);
});

test('an OpenRouter voice reads each language with its own voice, one piece after another', async () => {
  calls.length = 0; played.length = 0;
  await V.speakCloud('Hello there, how are you today? 「went」が正しいです。', { id: 'c1', key: 'k-123', model: 'hexgrad/kokoro-82m', voiceEn: 'af_heart', voiceJa: 'jf_alpha', rate: 0.85, zdr: true });
  assert.deepEqual(calls.map((c) => [c.body.voice, c.body.input]), [['af_heart', 'Hello there, how are you today?'], ['jf_alpha', '「went」が正しいです。']]);
  assert.equal(calls[0].auth, 'Bearer k-123');
  assert.deepEqual(calls[0].body.provider, { zdr: true, data_collection: 'deny' });
  assert.equal(calls[0].body.response_format, 'mp3'); assert.equal(calls[0].body.speed, 0.85);
  assert.deepEqual(played, ['Hello there, how are you today?', '「went」が正しいです。']);
  assert.equal(V.speakingId(), null);
});

test('without a speed setting, the model is told how fast to speak', async () => {
  calls.length = 0;
  await V.speakCloud('Please speak slowly now.', { key: 'k', model: 'google/gemini-3.8-flash-tts', voiceEn: 'Kore', voiceJa: 'Kore', rate: 0.85, zdr: false });
  assert.equal(calls[0].body.response_format, 'wav');
  assert.equal(calls[0].body.speed, undefined);
  assert.match(calls[0].body.instructions, /slowly/);
  assert.equal(calls[0].body.provider, undefined);
});

test('listening again to the same answer buys nothing new', async () => {
  calls.length = 0; played.length = 0;
  const o = { key: 'k', model: 'hexgrad/kokoro-82m', voiceEn: 'af_heart', voiceJa: 'jf_alpha', rate: 1 };
  await V.speakCloud('Once more with feeling.', o); await V.speakCloud('Once more with feeling.', o);
  assert.equal(calls.length, 1); assert.equal(played.length, 2);
});

test('tells why it failed, and that nothing was played', async () => {
  await assert.rejects(V.speakCloud('Hello there.', { key: 'k', model: 'hexgrad/kokoro-82m', voiceEn: 'broke', voiceJa: 'broke' }),
    (e) => /credit/.test(e.message) && e.played === 0);
  assert.equal(V.speakingId(), null);
});

test('Stop ends the reading and the download', async () => {
  calls.length = 0; starts.length = 0;
  const p = V.speakCloud('This is a long first part of the answer, read for quite a while.\n次は slow な部分で、作るのに時間がかかります。', { id: 'c2', key: 'k', model: 'hexgrad/kokoro-82m', voiceEn: 'af_heart', voiceJa: 'jf_alpha' });
  await wait(100); assert.equal(V.speakingId(), 'c2');
  V.stopSpeaking(); await p;
  assert.equal(V.speakingId(), null);
  assert.ok(calls.every((c) => c.signal.aborted));
  assert.equal(starts.length, 1);
});

const sound = (t) => { const samples = new Float32Array(1000); samples.text = 'K:' + t; return { samples, rate: 24000 }; };
test('a downloaded voice reads the English, the phone voice the Japanese', async () => {
  said.length = 0; played.length = 0; const made = [];
  await V.speak('Good morning, my friend. 「went」が正しいです。 See you again tomorrow.', { id: 'k1', voiceEn: 'kokoro:af_heart', natural: async (t) => { made.push(t); return sound(t); } });
  assert.deepEqual(made, ['Good morning, my friend.', 'See you again tomorrow.']);
  assert.deepEqual(played, ['K:Good morning, my friend.', 'K:See you again tomorrow.']);
  assert.deepEqual(said.map((u) => u.text), ['「went」が正しいです。']);
  assert.equal(V.speakingId(), null);
});
test('if the downloaded voice fails, the phone voice goes on from there', async () => {
  said.length = 0; played.length = 0; const why = [];
  await V.speak('The first one works well. The second one does not work. The third one is fine.', { voiceEn: 'kokoro:x', onTrouble: (e) => why.push(e.message),
    natural: async (t) => { if (t.includes('second')) throw new Error('no memory'); return sound(t); } });
  assert.deepEqual(played, ['K:The first one works well.']);
  assert.deepEqual(said.map((u) => [u.text, u.voice.name]), [['The second one does not work.', 'Samantha'], ['The third one is fine.', 'Samantha']]);
  assert.deepEqual(why, ['no memory']);
});
test('stopping while the downloaded voice is still working says nothing more', async () => {
  said.length = 0; played.length = 0;
  const p = V.speak('This one takes a while to make.', { id: 'k3', natural: async (t) => { await wait(200); return sound(t); } });
  await wait(120); assert.equal(V.speakingId(), 'k3'); V.stopSpeaking(); await p;
  assert.deepEqual([played, said], [[], []]);
});

const TTS = { key: 'k', model: 'hexgrad/kokoro-82m', voiceEn: 'af_heart', voiceJa: 'jf_alpha' };
test('reading starts while the answer is still being written', async () => {
  for (const read of [(t) => V.speak(t, { id: 'g' }), (t) => V.speakCloud(t, { id: 'g', ...TTS })]) {
    said.length = calls.length = played.length = 0; const heard = () => [...said.map((u) => u.text), ...played];
    const src = V.growing(); src.push('Thinking about it, '); const p = read(src); await wait(120); assert.deepEqual(heard(), []); assert.equal(V.speakingId(), 'g');
    src.push('Thinking about it, I agree. And the'); await wait(150); assert.deepEqual(heard(), ['Thinking about it, I agree.']); assert.equal(V.speakingId(), 'g', 'waits for more');
    src.end('Thinking about it, I agree. And the rest is here.'); await p; assert.deepEqual(heard(), ['Thinking about it, I agree.', 'And the rest is here.']); assert.equal(V.speakingId(), null);
  }
});
test('stopping while it waits for more text ends the reading', async () => {
  for (const read of [(t) => V.speak(t, { id: 'w' }), (t) => V.speakCloud(t, { id: 'w', ...TTS })]) {
    const src = V.growing(); src.push('Only this one is ready. And'); const p = read(src); await wait(250); said.length = calls.length = 0;
    V.stopSpeaking(); await p; src.end('Only this one is ready. And this one is late.'); await wait(120); assert.equal(V.speakingId(), null); assert.deepEqual([said.length, calls.length], [0, 0]);
  }
});
test('OpenRouter makes two pieces ahead at most, and the first is short', async () => {
  calls.length = 0; const text = Array.from({ length: 60 }, (_, i) => `This long story goes on with number ${i}.`).join(' ');
  const p = V.speakCloud(text, { id: 'a', ...TTS }); await wait(120);
  assert.equal(calls.length, 3); assert.equal(calls[0].body.input, 'This long story goes on with number 0.'); V.stopSpeaking(); await p;
});
test('if OpenRouter fails in the middle, the phone goes on from there', async () => {
  said.length = calls.length = played.length = 0; const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => (o?.body?.includes('Broken') ? new Response('{}', { status: 429 }) : real(u, o));
  const src = V.growing(); src.push('A fine opening sentence. Broken is the second one. And'); let e;
  try { await V.speakCloud(src, { id: 'f', ...TTS }); } catch (x) { e = x; } finally { globalThis.fetch = real; }
  assert.match(e.message, /busy/); assert.equal(e.played, 1); assert.deepEqual(played, ['A fine opening sentence.']);
  const p = V.speak(e.rest, { id: 'f' }); src.end('A fine opening sentence. Broken is the second one. And this is the last.'); await p;
  assert.deepEqual(said.map((u) => u.text), ['Broken is the second one.', 'And this is the last.']);
});

// ------------------------------------------------ an iPhone that stops the sound
const LONG = 'This is a long opening sentence.';
const late = (n) => new Promise((r) => setTimeout(r, n));
test('every message starts like the first one: a fresh way out in the tap, and nothing left open after a reading', async () => {
  phone.made.length = played.length = 0;
  for (const text of ['The first answer is this.', 'The second answer is this.', 'And here comes the third.']) {
    V.unlock(true); const mine = phone.made.at(-1); assert.equal(mine.asked, 1, 'started inside the tap');
    await V.speakCloud(text, { id: 'n', ...TTS }); assert.equal(phone.made.at(-1), mine); await late(1100);
    assert.equal(mine.state, 'closed');
  }
  assert.equal(phone.made.length, 3); assert.equal(played.length, 3);
});
test('a second message right after the first gets a fresh way out when the old one is silent', async () => {
  played.length = 0; V.stopSpeaking(); await late(1100); V.unlock(true); const a = phone.made.at(-1); await V.speakCloud('A quick first answer here.', { id: 'q', ...TTS });
  a.cut('interrupted', true); await late(1100);
  V.unlock(true); const b = phone.made.at(-1); assert.notEqual(a, b); const from = Date.now(); await V.speakCloud('A quick second answer here.', { id: 'q', ...TTS });
  assert.ok(Date.now() - from < 400, 'late: ' + (Date.now() - from)); assert.deepEqual(played, ['A quick first answer here.', 'A quick second answer here.']);
});
for (const how of ['interrupted', 'frozen']) {
  test(`stopped while the model thinks (${how}): nothing is played into silence, and it comes back`, async () => {
    starts.length = played.length = 0; V.unlock(true); await late(60); phone.made.at(-1).cut(how); const n = phone.made.length;
    await V.speakCloud(`Nobody missed the ${how} start. This follows after it.`, { id: 's', ...TTS });
    assert.deepEqual(played, [`Nobody missed the ${how} start.`, 'This follows after it.']); assert.ok(starts.every(([, , state, frozen]) => state === 'running' && !frozen)); assert.equal(phone.made.length, n);
    assert.match(V.voiceTimes().at(-1), how === 'frozen' ? /restarted 1x/ : /sound started \d/);
  });
  test(`stopped in the middle of a sentence for good (${how}): a new way out goes on from there`, async () => {
    starts.length = played.length = 0; V.unlock(true); const c = phone.made.at(-1);
    const p = V.speakCloud(`${LONG} Then it goes on as before.`, { id: 'm', ...TTS }); while (!starts.length) await late(10); await late(230); c.cut(how, true); await p;
    assert.notEqual(phone.made.at(-1), c); assert.deepEqual(played, [LONG, 'Then it goes on as before.']); assert.equal(starts[1][0], starts[0][0], 'the same sentence again');
    assert.ok(starts[1][1] < 0.3, 'from about where it stopped: ' + starts[1][1]); assert.equal(V.speakingId(), null);
  });
}
test('no way out at all: it says so, loses no sentence, and the phone voice can go on', async () => {
  starts.length = played.length = said.length = 0; V.unlock(true); phone.made.at(-1).cut('interrupted', true); phone.blocked = true; let e;
  try { await V.speakCloud('Nothing of this is heard. Nor of this.', { id: 'x', ...TTS }); } catch (x) { e = x; } finally { phone.blocked = false; }
  assert.match(e.message, /didn't start/); assert.equal(e.played, 0); assert.deepEqual([starts, played], [[], []]);
  await V.speak(e.rest, { id: 'x' }); assert.equal(said.map((u) => u.text).join(' '), 'Nothing of this is heard. Nor of this.'); assert.match(V.voiceTimes().at(-1), /sound started never.*phone voice/);
});
test('Stop also works while it tries to get the sound back', async () => {
  starts.length = 0; V.unlock(true); phone.made.at(-1).cut('interrupted', true); phone.blocked = true;
  const p = V.speakCloud('This one is stopped early.', { id: 'y', ...TTS }); await late(300); V.stopSpeaking(); await p; phone.blocked = false; assert.equal(V.speakingId(), null); assert.deepEqual(starts, []);
});
test('the sound goes back to the phone after a reading, and at once for voice typing', async () => {
  const types = []; globalThis.navigator.audioSession = { set type(t) { types.push(t); } };
  V.unlock(true); await V.speakCloud('Then the music may go on.', { id: 'z', ...TTS }); assert.deepEqual(types, ['playback']); await late(1100); assert.deepEqual(types, ['playback', 'auto']);
  types.length = 0; V.unlock(true); const c = phone.made.at(-1); const p = V.speakCloud(LONG, { id: 'z', ...TTS }); await late(100); const l = V.listen({ onText() {}, onEnd() {} });
  assert.equal(types.at(-1), 'auto'); assert.equal(c.state, 'closed'); l.cancel(); await p; const n = types.length; await late(1100); assert.equal(types.length, n, 'nothing changes while it listens');
  delete globalThis.navigator.audioSession;
});
test('the times say which part was slow, and hold nothing of the text', async () => {
  const src = V.growing(); V.unlock(true); await late(250); src.push('A slow voice reads this one. '); const p = V.speakCloud(src, { id: 't', ...TTS }); await late(500); src.end('A slow voice reads this one. And the end came late.'); await p;
  const t = V.voiceTimes().at(-1); assert.match(t, /^\d\d:\d\d: first words 0\.[23] s, sentence ready 0\.[23] s, sound received 0\.[56] s, sound started 0\.[5-7] s/); assert.ok(!/slow|voice reads|end came/.test(t)); assert.ok(V.voiceTimes().length <= 6);
});
for (const how of ['interrupted', 'frozen']) {
  test(`a tap on Listen brings the sound back without closing the app (${how}, resume() never answers)`, async () => {
    starts.length = played.length = 0; V.unlock(true); const c = phone.made.at(-1), quietly = V.speakCloud(LONG, { id: 'l', ...TTS }); while (!starts.length) await late(10); await late(1000 - (Date.now() % 7)); c.cut(how, true); await quietly.catch(() => {});
    V.unlock(true); const d = phone.made.at(-1); await late(1100); d.cut(how, true); const n = phone.made.length; // broken again, while nothing is read
    V.stopSpeaking(); V.unlock(true); assert.equal(phone.made.length, n + 1, 'the broken one is thrown away in the tap'); assert.equal(d.state, 'closed'); played.length = 0; const from = Date.now();
    await V.speakCloud('Here is the answer once more.', { id: 'l', ...TTS }); assert.deepEqual(played, ['Here is the answer once more.']); assert.ok(Date.now() - from < 400);
  });
  test(`a tap on Listen also ends a reading that hangs in silence (${how})`, async () => {
    starts.length = played.length = 0; V.unlock(true); await late(1050); const c = phone.made.at(-1); c.cut(how, true); phone.blocked = true; const hangs = V.speakCloud('This one hangs in silence.', { id: 'h', ...TTS }); await late(200); assert.equal(V.speakingId(), 'h');
    phone.blocked = false; V.stopSpeaking(); V.unlock(true); await V.speakCloud('This one is heard at once.', { id: 'i', ...TTS }); await hangs; assert.deepEqual(played, ['This one is heard at once.']);
  });
}
test('a sound that never arrives does not keep the voice quiet', async () => {
  const real = globalThis.fetch, was = V.limits.sound; V.limits.sound = 300; globalThis.fetch = (u, o) => (o?.body?.includes('Lost') ? new Promise(() => {}) : real(u, o)); played.length = 0; let e; V.unlock(true);
  try { await V.speakCloud('The beginning is here all right. Lost is what follows after it.', { id: 'j', ...TTS }); } catch (x) { e = x; } finally { globalThis.fetch = real; V.limits.sound = was; }
  assert.match(e.message, /too long/); assert.deepEqual([e.played, played], [1, ['The beginning is here all right.']]); assert.equal(e.rest.peek().text, 'Lost is what follows after it.'); assert.equal(V.speakingId(), null);
});
