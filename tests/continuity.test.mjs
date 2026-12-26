import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/continuity.js';

const count = async (t) => C.estimateTokens(t);
const mk = (system = 'You are a coach.') => ({ kind: 'phone', system, parts: [C.newPart()] });
let n = 0;
const say = (chat, role, content, extra = {}) => { const m = { id: 'm' + n++, role, content, ...extra }; chat.parts.at(-1).messages.push(m); return m; };
const good = async (m) => '- The user is planning a trip and likes trains.';

async function live(ctx, turns, generate, line, sys) {
  const chat = mk(sys); let carried = 0, max = 0;
  for (let i = 0; i < turns; i++) {
    say(chat, 'user', line(i));
    const t = await C.countMessages(C.buildMessages(chat), count);
    if (C.pressure(t, ctx) === 'must') { chat.parts.push(await C.makeNextPart(chat, { ctx, count, generate, quotes: true })); carried++; }
    const now = await C.countMessages(C.buildMessages(chat), count);
    max = Math.max(max, now + C.replyRoom(ctx));
    assert.ok(now + C.replyRoom(ctx) <= ctx, `turn ${i}: ${now} + reply does not fit ${ctx}`);
    assert.equal(C.buildMessages(chat).at(-1).role, 'user');
    assert.ok(C.buildMessages(chat).at(-1).content.includes(line(i)), 'the new question must survive word for word');
    say(chat, 'assistant', 'Reply ' + i + '. ' + 'That sounds good and here is some more detail for you. '.repeat(3));
  }
  return { chat, carried, max };
}

for (const ctx of [1024, 2048, 4096, 8192])
  test(`300 English turns never overflow at ${ctx}`, async () => {
    const { chat, carried } = await live(ctx, 300, good, (i) => `Question ${i}: what should I do about item ${i * 7}? I need it by day ${i}.`);
    assert.ok(carried > 1);
    assert.equal(chat.parts.flatMap((p) => p.messages).length, 600, 'no message is ever lost');
  });
test('300 Japanese turns never overflow at 2048', async () => {
  const { carried } = await live(2048, 300, async () => '- 旅行の計画をしている。', (i) => `質問${i}：来週の${i}番の予定について相談したいです。私は電車が好きです。`, 'あなたは親切な相談相手です。');
  assert.ok(carried > 1);
});
test('summaries that ramble, loop or come back empty still leave a chat that fits', async () => {
  for (const bad of ['', 'word '.repeat(4000), 'the plan is the plan is the plan is '.repeat(60), '<think>hmm']) {
    const { chat } = await live(1024, 80, async () => bad, (i) => `My number ${i} is important, please remember it.`);
    assert.ok(chat.parts.at(-1).rough);
  }
});
test('one very long message is split, not dropped, when it is summed up', async () => {
  const chat = mk(); let seen = '';
  say(chat, 'user', 'START ' + 'long story about the garden and the fence. '.repeat(400) + ' FINISH');
  say(chat, 'assistant', 'ok'); say(chat, 'user', 'And now?');
  await C.makeNextPart(chat, { ctx: 1024, count, generate: async (m) => { seen += m.at(-1).content; assert.ok(await C.countMessages(m, count) < 1024); return good(); } });
  assert.match(seen, /START/); assert.match(seen, /FINISH/);
});
test('a question longer than the memory gives a clear error', async () => {
  const chat = mk(); say(chat, 'user', 'x '.repeat(5000));
  await assert.rejects(C.makeNextPart(chat, { ctx: 1024, count, generate: good }), { name: 'TooLongError', what: 'message' });
});
test('a system prompt that fills the memory gives a clear error', async () => {
  const chat = mk('rule '.repeat(1500)); say(chat, 'user', 'Hello there'); say(chat, 'assistant', 'Hi'); say(chat, 'user', 'Go');
  await assert.rejects(C.makeNextPart(chat, { ctx: 2048, count, generate: good }), { what: 'system' });
});
test('pinned messages and the system prompt survive word for word through many parts', async () => {
  const chat = mk('Always answer as a pirate.');
  say(chat, 'user', 'The door code word is BLUE HERON.', { pinned: true }); say(chat, 'assistant', 'Noted.');
  for (let k = 0; k < 6; k++) {
    for (let i = 0; i < 8; i++) { say(chat, 'user', 'filler talk ' + k + i); say(chat, 'assistant', 'fine '.repeat(20)); }
    chat.parts.push(await C.makeNextPart(chat, { ctx: 1024, count, generate: good }));
  }
  const sys = C.buildMessages(chat)[0].content;
  assert.ok(sys.startsWith('Always answer as a pirate.')); assert.match(sys, /BLUE HERON/);
  assert.equal(sys.match(/BLUE HERON/g).length, 1);
});
test('nothing changes when the summary is stopped halfway', async () => {
  const chat = mk(); for (let i = 0; i < 20; i++) { say(chat, 'user', 'talk '.repeat(20)); say(chat, 'assistant', 'yes '.repeat(20)); }
  const before = JSON.stringify(chat);
  await assert.rejects(C.makeNextPart(chat, { ctx: 1024, count, generate: async () => { throw new DOMException('x', 'AbortError'); } }));
  assert.equal(JSON.stringify(chat), before);
});
test('failed messages are not sent, roles take turns', () => {
  const chat = mk('');
  say(chat, 'user', 'one'); say(chat, 'user', 'two'); say(chat, 'assistant', 'bad', { failed: true }); say(chat, 'assistant', 'three'); say(chat, 'user', 'four');
  assert.deepEqual(C.buildMessages(chat).map((m) => [m.role, m.content]), [['user', 'one\n\ntwo'], ['assistant', 'three'], ['user', 'four']]);
});
test('Japanese chats get a Japanese instruction', () => {
  assert.match(C.summaryPrompt('', 'User: こんにちは', 50, C.languageOf('こんにちは、元気ですか')).at(-1).content, /メモを更新/);
});
test('a model that repeats itself is caught, normal text is not', async () => {
  const { loopStart } = await import('../js/engines.js');
  const s = "The trip to Japan is a wonderful destination, and I'm happy to assist you with that. ";
  const at = loopStart(s.repeat(6)); assert.ok(at > 0 && at < s.length * 2.2);
  assert.equal(loopStart(Array.from({ length: 60 }, (_, i) => `Point ${i}: something about day ${i * 3} of the plan. `).join('')), 0);
  assert.ok(loopStart('はい、よろしくお願いします。旅行の計画を立てましょう。まずは日程を決めます。電車も調べます。'.repeat(6)) > 0);
});
test('summary lines with made-up numbers or names are dropped', () => {
  assert.equal(C.dropInvented('- Ken lives in Nagoya\n- Trip to Japan in 2019\n- Budget is 45000 yen\n- Budget is 900 yen', 'User: My name is Ken, I live in Nagoya. Budget 45000 yen.'), '- Ken lives in Nagoya\n- Budget is 45000 yen');
});
test('chatter that a tiny model wrote in place of notes is thrown out, real notes stay', () => {
  const real = "Sakura! It's always exciting when new ideas are developed.\nI'm so glad that there are people who care.\nThis is what makes the world a little bit brighter.\nI hope this technology can make everything possible. I'm so glad that there are people who care.";
  assert.ok(C.summaryLooksBad(C.onlyNotes(C.dropInvented(real, 'User: Tell me about repairing a flat tire.')), 'x'.repeat(500)));
  const good = '- User lives in Nagoya\n- Trip on May 9, budget 45000 yen\n- Open question: what to pack?';
  assert.equal(C.onlyNotes(good), good);
  const ja = '- 名古屋に住んでいる\n- 予算は45000円。電車が好き。'; assert.equal(C.onlyNotes(ja), ja);
});
test('a paragraph of story is not taken for notes', () => {
  assert.equal(C.onlyNotes("Whether it is sharing stories of adventures or exploring new cultures, inspiration is found in unexpected places, and hotels or villas with modern design are popular choices for many.\n- Trip on May 9"), '- Trip on May 9');
});
