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
globalThis.AudioContext = class {
  state = 'running'; destination = {};
  resume() { return Promise.resolve(); }
  createBuffer(_, n) { return { duration: 0, copyToChannel(x) { if (n > 1) this.text = x.text; } }; }
  createBufferSource() {
    return { connect() {}, stop() { this.stopped = true; },
      start() { if (this.buffer.text) played.push(this.buffer.text); setTimeout(() => !this.stopped && this.onended?.(), this.buffer.text?.includes('long') ? 400 : 10); } };
  }
  async decodeAudioData(ab) { return { duration: 0.05, text: new TextDecoder().decode(ab) }; }
};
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
  calls.length = 0; played.length = 0;
  const p = V.speakCloud('This is a long first part of the answer, read for quite a while.\n次は slow な部分で、作るのに時間がかかります。', { id: 'c2', key: 'k', model: 'hexgrad/kokoro-82m', voiceEn: 'af_heart', voiceJa: 'jf_alpha' });
  await wait(100); assert.equal(V.speakingId(), 'c2');
  V.stopSpeaking(); await p;
  assert.equal(V.speakingId(), null);
  assert.ok(calls.every((c) => c.signal.aborted));
  assert.equal(played.length, 1);
});

const sound = (t) => { const samples = new Float32Array(10); samples.text = 'K:' + t; return { samples, rate: 24000 }; };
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
