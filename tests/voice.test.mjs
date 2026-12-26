import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable, joinHeard, addTo, canSpeak, canListen } from '../js/voice.js';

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
