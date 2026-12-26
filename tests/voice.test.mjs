import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable, chunks, shorten, joinHeard, addTo, canSpeak, canListen } from '../js/voice.js';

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

test('OpenRouter voices get bigger pieces, split by language', () => {
  const c = chunks('First sentence here. Second one is here too. Third!\n日本語の文です。もう一つの文です。\nBack to English now.');
  assert.deepEqual(c.map((x) => [x.lang, x.text]), [['en', 'First sentence here. Second one is here too. Third!'], ['ja', '日本語の文です。もう一つの文です。'], ['en', 'Back to English now.']]);
  const long = chunks(Array.from({ length: 40 }, (_, i) => `This is sentence number ${i}.`).join(' '));
  assert.ok(long.length > 1 && long.every((x) => x.text.length < 450));
});

test('very long English sentences are split, and no word is lost', () => {
  const t = Array.from({ length: 90 }, (_, i) => 'word' + i + (i % 9 === 8 ? ',' : '')).join(' ') + '.';
  const out = shorten([{ text: t, lang: 'en' }, { text: 'あ'.repeat(400), lang: 'ja' }]);
  assert.ok(out.length > 3 && out.filter((p) => p.lang === 'en').every((p) => p.text.length <= 250));
  assert.equal(out.filter((p) => p.lang === 'en').map((p) => p.text).join(' '), t);
  assert.equal(out.at(-1).text.length, 400);
  assert.ok(shorten([{ text: 'x'.repeat(600), lang: 'en' }]).length === 3);
});
