// Voice typing and reading aloud, with a pretend recognizer and a pretend speech engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const said = [], recs = [];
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
const V = await import('../js/voice.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
