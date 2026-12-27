// The downloaded voice's worker, played by a pretend one that answers in order.
import { test } from 'node:test'; import assert from 'node:assert/strict';
const made = []; globalThis.localStorage = { setItem() {}, removeItem() {}, getItem: () => null };
globalThis.Worker = class { constructor() { made.push(this); this.got = []; } postMessage(m) { this.got.push(m); } terminate() { this.gone = true; } answer(more = {}) { this.onmessage({ data: { id: this.got[this.done = (this.done || 0)].id, ...more } }); this.done++; } };
const K = await import('../js/kokoro.js');
test('waking the voice early starts one worker, and sentences then use it', async () => {
  K.warm(); K.warm(); assert.equal(made.length, 1); assert.equal(made[0].got.length, 1); assert.equal(made[0].got[0].text, '');
  const p = K.say('Hello there.', 'af_heart', 1); assert.equal(made.length, 1); made[0].answer(); made[0].answer({ samples: [1], rate: 24000 });
  assert.deepEqual((await p).samples, [1]); K.rest();
});
test('the time limit counts only the sentence whose turn it is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = K.say('One.', 'v'), b = K.say('Two.', 'v'), w = made.at(-1); let lost = ''; b.catch((e) => { lost = e.message; });
  t.mock.timers.tick(40000); w.answer({ samples: [1], rate: 1 }); await a; t.mock.timers.tick(40000); await null; assert.equal(lost, '');
  t.mock.timers.tick(6000); await null; await null; assert.match(lost, /too long/); assert.ok(w.gone);
});
