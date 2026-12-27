import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable, chunks, Reader, growing, shorten, joinHeard, addTo, canSpeak, canListen } from '../js/voice.js';

test('works without a browser', () => {
  assert.equal(canSpeak, false); assert.equal(canListen, false);
});

test('reads the words, not the Markdown', () => {
  const md = '# Title\n\nThis is **very** good. Look at `code` and [the docs](https://x.y/z).\n\n```js\nlet a = 1;\n```\n- First point 😀\n- Second point\n\nSee https://example.com now.';
  const text = speakable(md).map((p) => p.text).join(' | ');
  assert.equal(text, 'Title. This is very good. | Look at code and the docs. | First point. | Second point. See now.');
  assert.ok(!/[*#`]|https?:|let a/.test(text));
});

test('gives each piece its language', () => {
  const p = speakable('Good try! The right sentence is "I went there yesterday."\n日本語では「昨日そこへ行きました」です。わかりましたか？');
  assert.deepEqual(p.map((x) => x.lang), ['en', 'ja', 'ja']);
  assert.equal(p[0].text, 'Good try! The right sentence is "I went there yesterday."');
});

test('splits Japanese at 。 and keeps short pieces together', () => {
  const p = speakable('はい。今日はとても良い天気ですね。散歩に行きましょうか？');
  assert.deepEqual(p.map((x) => x.text), ['はい。今日はとても良い天気ですね。', '散歩に行きましょうか？']);
});

test('drops thinking and pieces with no words', () => {
  assert.deepEqual(speakable('<think>secret plan</think>Hi there, friend.\n\n---\n\n***'), [{ text: 'Hi there, friend.', lang: 'en' }]);
  assert.deepEqual(speakable(''), []);
});

test('joins what was heard, without Safari repeats', () => {
  assert.equal(joinHeard(['Hello', 'how are you']), 'Hello how are you');
  assert.equal(joinHeard(['Hello', 'Hello how are', 'Hello how are you']), 'Hello how are you');
  assert.equal(joinHeard(['I like tea', 'tea']), 'I like tea');
  assert.equal(joinHeard(['こんにちは', '元気ですか']), 'こんにちは元気ですか');
  assert.equal(joinHeard(['', '  ', 'ok']), 'ok');
});

test('adds dictation after what is already typed', () => {
  assert.equal(addTo('', 'hello'), 'hello');
  assert.equal(addTo('I think ', 'it is fine'), 'I think it is fine');
  assert.equal(addTo('今日は', 'いい天気'), '今日はいい天気');
  assert.equal(addTo('Hi', ''), 'Hi');
});

const all = async (next) => { const out = []; for (let p; (p = await next());) out.push(p); return out; };
test('OpenRouter voices get one sentence first, then bigger pieces, split by language', async () => {
  const c = await all(chunks(new Reader('First sentence here. Second one is here too. Third!\n日本語の文です。もう一つの文です。\nBack to English now.')));
  assert.deepEqual(c.map((x) => [x.lang, x.text]), [['en', 'First sentence here.'], ['en', 'Second one is here too. Third!'], ['ja', '日本語の文です。もう一つの文です。'], ['en', 'Back to English now.']]);
  const text = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i}.`).join(' '), long = await all(chunks(new Reader(text)));
  assert.ok(long[0].text.length < 40 && long[1].text.length <= 160 && long.length < 8 && long.every((x) => x.text.length < 450));
  assert.equal(long.map((x) => x.text).join(' '), text);
});
test('a long first sentence starts at its comma, and no word is lost', async () => {
  const en = 'When you are planning a long bicycle trip around the lake with your friends in the spring, remember to pack a pump, a spare tube and enough water.';
  const ja = '春に友だちと湖のまわりを自転車で走る長い旅を計画しているときは、空気入れと予備のチューブと、十分な水を忘れずに持っていきましょう。';
  for (const [t, glue] of [[en, ' '], [ja, '']]) { const c = await all(chunks(new Reader(t))); assert.equal(c.length, 2); assert.ok(c[0].text.length < t.length * 0.7); assert.equal(c.map((x) => x.text).join(glue), t); }
});
test('a growing answer is read sentence by sentence, the same words as the finished one', async () => {
  const md = '# The plan\n\nThis is **very important. Really** it is. Look at [the docs. All of them](https://x.y/z.html) first.\n\n1. Go home early today.\n2. Sleep well tonight.\n\n```js\nlet a = 1. ;\n\nlet b = 2;\n```\nUse `a. b` with care. 日本語では「行きます。」と言います。はい。それで大丈夫ですよ。\n\nThe end has no full stop';
  const words = (l) => l.map((p) => p.text).join('').replace(/\s/g, '');
  const src = growing(), r = new Reader(src), got = [], early = [];
  const reading = (async () => { for (let p; (p = await r.next());) { got.push(p); if (!src.done) early.push(p); } })();
  for (let i = 1; i <= md.length; i++) { src.push('\n' + md.slice(0, i)); await 0; await 0; await 0; }
  src.end(md); await reading;
  assert.equal(words(got), words(speakable(md))); assert.ok(early.length >= 6, 'read before the end: ' + early.length);
  assert.ok(!got.some((p) => /let |https|^\d\.$/.test(p.text)), JSON.stringify(got));
});
test('waits for a sentence to end, copes with a text that starts over, and can hand over', async () => {
  const src = growing(), r = new Reader(src);
  src.push('The first sentence is not'); assert.equal(r.peek(), undefined);
  src.push('The first sentence is not over yet. And'); assert.equal((await r.next()).text, 'The first sentence is not over yet.'); assert.equal(r.peek(), undefined);
  src.push('A new try begins here. '); assert.equal((await r.next()).text, 'A new try begins here.');
  const later = r.handOver([{ text: 'Say this again.', lang: 'en' }]); assert.equal(await r.next(), null);
  src.end('A new try begins here. The end.'); assert.equal((await later.next()).text, 'Say this again.'); assert.equal((await later.next()).text, 'The end.'); assert.equal(await later.next(), null);
  const cut = growing(), q = new Reader(cut); cut.push('One full sentence here.\nTwo full sentences here.\n'); await q.next(); cut.end('One full sentence here.'); await q.next(); assert.equal(await q.next(), null, 'a shorter end just ends');
});

test('very long English sentences are split, and no word is lost', () => {
  const t = Array.from({ length: 90 }, (_, i) => 'word' + i + (i % 9 === 8 ? ',' : '')).join(' ') + '.';
  const out = shorten([{ text: t, lang: 'en' }, { text: 'あ'.repeat(400), lang: 'ja' }]);
  assert.ok(out.length > 3 && out.filter((p) => p.lang === 'en').every((p) => p.text.length <= 250));
  assert.equal(out.filter((p) => p.lang === 'en').map((p) => p.text).join(' '), t);
  assert.equal(out.at(-1).text.length, 400);
  assert.ok(shorten([{ text: 'x'.repeat(600), lang: 'en' }]).length === 3);
});
