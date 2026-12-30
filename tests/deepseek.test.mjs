// The second model service. What is checked here is that a DeepSeek chat goes to
// DeepSeek and nowhere else, in DeepSeek's own shape of request, and that the app
// doesn't quietly hand it the OpenRouter-only things (zero retention, temperature).
import test from 'node:test'; import assert from 'node:assert/strict';
import { phone, engines, engineFor, providerOf, serviceOf, SERVICES, DEEPSEEK_MODELS } from '../js/engines.js';
const ds = engines.deepseek, chat = (model) => ({ kind: 'cloud', provider: 'deepseek', model });

let sent = [], answer;
globalThis.fetch = async (url, o) => { sent.push([url, o.headers, o.body ? JSON.parse(o.body) : null]); return answer; };
const res = (status, j) => ({ ok: status < 300, status, json: async () => j });
/** A streaming answer, the way the service sends one. */
const stream = (lines) => ({ ok: true, status: 200, json: async () => ({}),
  body: new ReadableStream({ start(c) { const e = new TextEncoder(); for (const l of lines) c.enqueue(e.encode(l + '\n\n')); c.close(); } }) });
const say = (delta, extra = {}) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: null }], ...extra });
ds.key = 'sk-ds-test';

test('a chat runs on the service it says it does, and an older chat runs on OpenRouter', async () => {
  assert.equal(engineFor({ kind: 'phone' }), phone);
  assert.equal(engineFor({ kind: 'cloud' }), engines.openrouter, 'a chat from before there were two services');
  assert.equal(engineFor({ kind: 'cloud', provider: 'deepseek' }), ds);
  assert.equal(providerOf({ kind: 'cloud', provider: 'deepseek' }), 'deepseek');
  assert.equal(providerOf({ kind: 'cloud', provider: 'anything else' }), 'openrouter');
  assert.equal(serviceOf({ kind: 'cloud', provider: 'deepseek' }).name, 'DeepSeek');
  await assert.rejects(() => ds.chat({ kind: 'cloud', provider: 'openrouter', model: { id: 'm' } }, { messages: [] }), /runs on OpenRouter, not on DeepSeek/);
  await assert.rejects(() => engines.openrouter.chat(chat({ id: 'deepseek-chat' }), { messages: [] }), /runs on DeepSeek, not on OpenRouter/);
});

test('the list of models is written in, so it says how much memory each one has', async () => {
  const list = await ds.models();
  assert.deepEqual(list.map((m) => m.id), ['deepseek-chat', 'deepseek-reasoner']);
  for (const m of list) assert.ok(m.ctx > 0 && m.name && m.note);
  assert.ok(list.find((m) => m.id === 'deepseek-reasoner').think, 'the reasoner sets its own temperature');
  assert.deepEqual(sent, [], 'nothing is asked of the network for it');
});

test('an answer comes from api.deepseek.com, in DeepSeek\'s shape, and thinking is noticed', async () => {
  sent = []; let thinking = 0, text = '';
  answer = stream([say({ reasoning_content: 'Let me think' }), say({ content: 'Hello' }), say({ content: ' there' }), say({}, { usage: { prompt_tokens: 12, completion_tokens: 3 } }), 'data: [DONE]']);
  const r = await ds.chat(chat({ id: 'deepseek-chat', name: 'DeepSeek Chat' }), { messages: [{ role: 'user', content: 'hi' }], maxTokens: 100, temperature: 0.7, onText: (t) => { text = t; }, onThinking: () => thinking++ });
  assert.equal(r.text, 'Hello there'); assert.equal(text, 'Hello there'); assert.equal(thinking, 1); assert.deepEqual(r.usage, { prompt_tokens: 12, completion_tokens: 3 });
  const [url, headers, body] = sent[0];
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(headers.Authorization, 'Bearer sk-ds-test');
  assert.deepEqual(body.stream_options, { include_usage: true }, 'how DeepSeek is asked for the token counts');
  assert.equal(body.temperature, 0.7);
  assert.equal(body.provider, undefined, 'zero retention is OpenRouter\'s own thing and is not sent to DeepSeek');
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'stream_options', 'temperature']);
});

test('the reasoner is not told how to sample, and it still answers', async () => {
  sent = []; answer = stream([say({ content: 'ok' }), 'data: [DONE]']);
  const r = await ds.chat(chat({ id: 'deepseek-reasoner', think: true }), { messages: [], maxTokens: 4096, temperature: 0.9 });
  assert.equal(r.text, 'ok');
  assert.equal(sent[0][2].temperature, undefined);
  assert.equal(sent[0][2].max_tokens, 4096);
});

test('DeepSeek\'s own words when something is wrong, never OpenRouter\'s', async () => {
  const said = async (status, j) => { answer = res(status, j); try { await ds.chat(chat({ id: 'deepseek-chat' }), { messages: [] }); return ''; } catch (e) { return e.message; } };
  assert.match(await said(401, null), /DeepSeek doesn't accept your key/);
  assert.match(await said(402, { error: { message: 'Insufficient Balance' } }), /DeepSeek balance is used up.*platform\.deepseek\.com.*Insufficient Balance/);
  assert.match(await said(429, {}), /DeepSeek is busy/);
  assert.match(await said(503, { error: { message: 'Server is overloaded' } }), /DeepSeek error 503\. Server is overloaded/);
  const over = await ds.chat(chat({ id: 'deepseek-chat' }), { messages: [] }).catch((e) => e);
  answer = res(400, { error: { message: "This model's maximum context length is 65536 tokens" } });
  const tooLong = await ds.chat(chat({ id: 'deepseek-chat' }), { messages: [] }).catch((e) => e);
  assert.ok(tooLong.overflow, 'a chat that is too long is summed up and tried again');
  assert.equal(over.overflow, undefined);
});

test('a key is checked against DeepSeek\'s own balance, and the answer is DeepSeek\'s own words', async () => {
  sent = []; answer = res(200, { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '1.00' }, { currency: 'USD', total_balance: '12.34' }] });
  assert.deepEqual(await ds.checkKey('sk-ds-test'), { note: 'The key works. $12.34 left on your DeepSeek balance.' });
  assert.equal(sent[0][0], 'https://api.deepseek.com/user/balance');
  assert.equal(sent[0][1].Authorization, 'Bearer sk-ds-test');
  answer = res(200, { is_available: false, balance_infos: [] });
  assert.match((await ds.checkKey('k')).note, /did not say how much is left/);
  answer = res(401, {});
  await assert.rejects(ds.checkKey('k'), /DeepSeek doesn't accept this key/);
  answer = res(500, {});
  await assert.rejects(ds.checkKey('k'), /DeepSeek answered with error 500/);
});

test('a key is asked for in the service\'s own name', async () => {
  ds.key = '';
  await assert.rejects(ds.ready(chat({ id: 'deepseek-chat', ctx: 8192 }), { cloudCtx: 4096 }), /Add your DeepSeek key in Settings first/);
  ds.key = 'sk-ds-test';
  const c = chat({ id: 'deepseek-chat', ctx: 131072 });
  await ds.ready(c, { cloudCtx: 32768 });
  assert.equal(ds.ctx(), 32768);
  assert.deepEqual(DEEPSEEK_MODELS.map((m) => m.id), ['deepseek-chat', 'deepseek-reasoner']);
  assert.equal(SERVICES.deepseek.zdr, false, 'DeepSeek has no zero-retention switch, and the app does not pretend it has');
  assert.equal(SERVICES.openrouter.zdr, true);
});
