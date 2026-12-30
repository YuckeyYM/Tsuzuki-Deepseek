import test from 'node:test'; import assert from 'node:assert/strict';
import { cloud, engines, PAINTERS } from '../js/engines.js';
const chat = { kind: 'cloud', model: { id: 'maker/model-a' } }; let sent = [], answer;
globalThis.fetch = async (url, o) => { sent.push([url, JSON.parse(o.body)]); return answer; };
const res = (status, j) => ({ ok: status < 300, status, json: async () => j }); cloud.key = 'sk-or-test';

test('asks for one small picture from the one company that was named, and never for a phone chat', async () => {
  sent = []; answer = res(200, { data: [{ b64_json: 'AAAA', media_type: 'image/jpeg' }], usage: { cost: 0.008 } });
  assert.deepEqual(await cloud.image(chat, 'a scene', 'flux'), { b64: 'AAAA', type: 'image/jpeg', cost: 0.008 });
  const [url, b] = sent[0]; assert.equal(url, 'https://openrouter.ai/api/v1/images'); assert.equal(b.model, PAINTERS.flux.id); assert.equal(b.resolution, '768'); assert.equal(b.prompt, 'a scene');
  assert.deepEqual(b.provider, { only: ['black-forest-labs'], allow_fallbacks: false, data_collection: 'deny' });
  assert.deepEqual(Object.keys(b).sort(), ['aspect_ratio', 'model', 'output_format', 'prompt', 'provider', 'resolution', 'response_format']);
  sent = []; await assert.rejects(cloud.image(chat, 'x', 'constructor'), /don't know/); await assert.rejects(cloud.image({ kind: 'phone' }, 'x', 'flux'), /never goes to a model service/); assert.equal(sent.length, 0);
  await assert.rejects(engines.deepseek.image({ kind: 'cloud', provider: 'deepseek' }, 'x', 'flux'), /draws no pictures/); assert.equal(sent.length, 0);
});
test('says plainly why there is no picture', async () => {
  for (const [r, re] of [[res(400, { error: { message: 'Request Moderated' } }), /refused/], [res(200, { error: { message: 'Content flagged by safety system' } }), /refused/], [res(404, { error: { message: 'No endpoint found' } }), /to your account.*OpenRouter says: “No endpoint found”.*All other models/], [res(404, { error: { message: 'Blocked by your Safety Retention settings' } }), /to your account.*Safety Retention/], [res(404, null), /gave no reason \(error 404\)/], [res(400, { error: { message: 'aspect_ratio is not supported' } }), /didn't draw.*aspect_ratio is not supported/], [res(402, { error: { message: 'x' } }), /credit/],
    [res(401, null), /accept your key/], [res(429, {}), /busy/], [res(502, {}), /didn't draw.*error 502/], [res(200, { error: { code: 502, message: 'Upstream failed' } }), /Upstream failed/], [res(200, { data: [] }), /no picture/], [res(200, null), /no picture/]]) { answer = r; await assert.rejects(cloud.image(chat, 'x', 'flux'), re); }
});
test('the reason never holds the key or the scene, and it is short', async () => {
  const prompt = 'Rules. The scene: A woman and a man kiss in the rain';
  for (const status of [400, 402, 404, 500]) {
    answer = res(status, { error: { message: `Bad key sk-or-test and sk-or-v1-abcdef123456 for\n"${prompt}" or "A woman and a man kiss in the rain" ${'x'.repeat(900)}` }, user_id: 'user_abc' });
    await assert.rejects(cloud.image(chat, prompt, 'krea'), (e) => { assert.ok(!/sk-or|kiss|user_abc/.test(e.message), e.message); assert.ok(e.message.length < 480); return true; });
  }
});
test('each model goes to its own company, with nothing about safety in the request, and a refusal names it and is not sent again', async () => {
  for (const [by, id, maker] of [['krea', 'krea/krea-2-medium', 'krea'], ['qwen', 'qwen/qwen-image-3', 'alibaba']]) {
    sent = []; answer = res(200, { data: [{ b64_json: 'AAAA', media_type: 'image/png' }], usage: { cost: 0.03 } });
    assert.equal((await cloud.image(chat, 'a scene', by)).type, 'image/png');
    assert.deepEqual(sent[0][1], { model: id, prompt: 'a scene', aspect_ratio: '4:3', resolution: '1K', provider: { only: [maker], allow_fallbacks: false, data_collection: 'deny' } });
    sent = []; answer = res(400, { error: { message: 'Provider returned error', metadata: { raw: 'DataInspectionFailed: Output data may contain inappropriate content.' } } });
    await assert.rejects(cloud.image(chat, 'x', by), new RegExp(`^Error: ${PAINTERS[by].name} refused to draw this scene\\.$`)); assert.equal(sent.length, 1);
  }
});
