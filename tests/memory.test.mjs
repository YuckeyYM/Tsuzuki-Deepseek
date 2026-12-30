import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/memory.js';
import * as C from '../js/continuity.js';
import { notes, takeNotes, carryOn } from '../js/session.js';
import { phone, cloud } from '../js/engines.js';

const note = (o) => ({ id: C.newId(), layer: 'me', topic: '', text: 'x', cloudOk: false, from: 'phone', updated: 1, ...o });
test('a phone note is never in the memory block of an OpenRouter chat, even when its id is asked for', () => {
  const a = note({ text: 'SECRET allergy' }), b = note({ text: 'Likes trains', cloudOk: true, from: 'cloud' });
  assert.doesNotMatch(M.memoryBlock([a, b], [a.id, b.id], 'cloud'), /SECRET/);
  assert.match(M.memoryBlock([a, b], [a.id, b.id], 'phone'), /SECRET/);
  assert.deepEqual(M.chooseNotes([a, b], 'cloud', 'allergy', 500), [b.id]);
});
test('a note with a missing or odd mark counts as phone only', () => {
  for (const cloudOk of [undefined, null, 'true', 1]) assert.equal(M.allowed([note({ cloudOk })], 'cloud').length, 0);
});
test('nothing from a phone chat or phone note reaches the cloud engine in a whole run', async () => {
  const sent = [];
  cloud.key = 'k'; cloud.chat = async (c, o) => { sent.push(JSON.stringify(o.messages)); return { text: /pick out facts/.test(o.messages[0].content) ? 'TOPIC Kyoto trip: planning a Kyoto trip in May' : '- They plan a Kyoto trip.' }; };
  phone.chat = async (c, o) => ({ text: 'ME: The user keeps a SECRET rose garden' });
  notes.length = 0;
  const mk = (kind, said) => ({ kind, system: '', model: { id: 'm', ctx: 8192 }, parts: [C.newPart({ messages: said.flatMap((t) => [{ id: C.newId(), role: 'user', content: t }, { id: C.newId(), role: 'assistant', content: 'ok '.repeat(200) }]) })] });
  const p = mk('phone', ['I keep a SECRET rose garden behind the house.', 'more', 'talk', 'here']);
  assert.equal((await takeNotes(p)).length, 1); await carryOn(p);
  assert.equal(notes[0].cloudOk, false);
  const c = mk('cloud', ['I am planning a Kyoto trip in May.', 'Tell me about my garden and roses', 'go on', 'and', 'more', 'text', 'to', 'fill']);
  await cloud.ready(c, { cloudCtx: 2048 });
  await takeNotes(c); await carryOn(c);
  assert.ok(sent.length >= 2); assert.ok(!sent.join().includes('SECRET'), 'leak');
  assert.ok(!JSON.stringify(C.buildMessages(c)).includes('SECRET'));
  assert.deepEqual(notes.map((n) => n.cloudOk), [false, true]);
  await assert.rejects(new cloud.constructor().chat(p, { messages: [] }), /never goes to a model service/);
});
test('made-up notes are thrown away, true ones are kept', () => {
  const said = 'I live in Nagoya and I have two cats. I am looking for a new bicycle under 900 dollars.';
  const got = M.parseNotes('ME: Lives in Nagoya and has two cats\nME: Works as a dentist in Osaka\nTOPIC Bicycle: looking for a new bicycle under 900 dollars\nTOPIC Bicycle: budget is 1200 dollars\nHere is more\nME: NONE', said);
  assert.deepEqual(got.map((n) => n.text), ['Lives in Nagoya and has two cats', 'looking for a new bicycle under 900 dollars']);
});
test('Japanese notes are read and checked too', () => {
  const said = '私は名古屋に住んでいて、猫を二匹飼っています。来月、金沢へ旅行する予定です。';
  const got = M.parseNotes('ME: 名古屋に住んでいて、猫を二匹飼っている\nTOPIC 金沢旅行: 来月、金沢へ旅行する予定\nME: 大阪で歯科医師として勤務', said);
  assert.equal(got.length, 2);
});
test('a topic is updated in place, repeats are ignored, undo data is right', () => {
  const list = [];
  M.mergeNotes(list, [{ layer: 'topic', topic: 'Bicycle', text: 'Looking for a bicycle' }], 'cloud', 1);
  const ch = M.mergeNotes(list, [{ layer: 'topic', topic: 'bicycle', text: 'Bought the green one on Friday' }], 'cloud', 2);
  assert.equal(list.length, 1); assert.match(list[0].text, /green/); assert.equal(ch[0].before.text, 'Looking for a bicycle');
  M.mergeNotes(list, [{ layer: 'me', topic: '', text: 'Likes green tea' }, { layer: 'me', topic: '', text: 'likes green tea.' }], 'cloud', 3);
  assert.equal(list.length, 2);
  M.mergeNotes(list, [{ layer: 'topic', topic: 'Bicycle', text: 'Private detail' }], 'phone', 4);
  assert.equal(list.length, 3, 'a phone chat never writes into a note that OpenRouter can read');
});
test('notes stay inside their budget', () => {
  const list = Array.from({ length: 200 }, (_, i) => note({ text: 'Fact number ' + i + ' about something long enough to count', updated: i }));
  assert.ok(C.estimateTokens(M.memoryBlock(list, M.chooseNotes(list, 'phone', '', 400), 'phone')) < 480);
});
