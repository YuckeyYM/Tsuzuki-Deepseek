// Drives the real app in a real browser.
//   GGUF=/path/to/small.gguf CHROME=/path/to/chrome node tests/e2e.mjs [phone|offline|cloud|deepseek|picture|flux|voice|download|guard]
// Needs `npm i playwright`. OpenRouter, DeepSeek and Hugging Face are played by this script; the phone model is real.
import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import https from 'node:https'; import { execFileSync } from 'node:child_process'; import { serve } from './serve.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const GGUF = process.env.GGUF, PORT = 8200 + (process.pid % 700), BASE = `http://localhost:${PORT}/tsuzuki/`;
const only = process.argv[2], srv = await serve(PORT);
// A stand-in for huggingface.co with a throwaway certificate, only for this browser.
const hf = { handler: null }, tmp = fs.mkdtempSync(os.tmpdir() + '/hf-');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp + '/k', '-out', tmp + '/c', '-days', '1', '-subj', '/CN=huggingface.co'], { stdio: 'ignore' });
const hfs = https.createServer({ key: fs.readFileSync(tmp + '/k'), cert: fs.readFileSync(tmp + '/c') }, (q, r) => hf.handler(q, r)); await new Promise((k) => hfs.listen(PORT + 1000, k));
for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) delete process.env[k]; // the stand-in is on this computer
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--ignore-certificate-errors', '--no-proxy-server', `--host-resolver-rules=MAP huggingface.co 127.0.0.1:${PORT + 1000}`] });
async function page() {
  const ctx = await b.newContext({ viewport: { width: 402, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage(); p.out = []; p.bad = [];
  p.on('pageerror', (e) => p.bad.push(e.message)); p.on('dialog', (d) => d.accept());
  p.on('console', (m) => /Content Security|Refused/.test(m.text()) && p.bad.push(m.text()));
  ctx.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('blob:') && !u.startsWith('data:')) p.out.push({ url: u, body: r.postData() || '' }); });
  await p.goto(BASE); await p.waitForFunction(() => window.crossOriginIsolated && document.querySelector('.big')); 
  return p;
}
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const say = async (p, t, ms = 60000) => {
  await p.fill('.composer textarea', t); await p.click('[aria-label=Send]');
  await p.waitForFunction(() => document.querySelector('.composer .send')?.getAttribute('aria-label') === 'Send', null, { timeout: ms });
};
const state = (p) => p.evaluate(() => new Promise((ok) => { const r = indexedDB.open('tsuzuki-deepseek', 1); r.onsuccess = () => { const out = {}, tx = r.result.transaction(['chats', 'notes', 'settings']); for (const s of ['chats', 'notes', 'settings']) { const q = tx.objectStore(s).getAll(); q.onsuccess = () => (out[s] = q.result); } tx.oncomplete = () => ok(out); }; }));
const importModel = async (p) => {
  await p.click('.where'); await p.click('summary:has-text("Another model")');
  const [f] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=Choose a .gguf file')]); await f.setFiles(GGUF);
  await p.locator('.sheet button.row').first().click();
};
const FACTS = ['My name is Ken Morita and I live in Nagoya.', 'I am planning a bicycle trip to Lake Biwa on May 9.', 'My budget for the trip is 45000 yen.', 'I have a dog called Momo.'];

const T = {
  async phone() { // a long chat on the phone model, then with no internet
    const p = await page(); await p.click('[aria-label=Settings]'); await p.selectOption('select[aria-label=phoneCtx]', '2048'); await p.click('[aria-label="Back to chats"]');
    await p.click('.primary'); await importModel(p);
    const t0 = Date.now(); let n = 0;
    const lines = [...FACTS, 'What should I pack for a long ride?', 'Tell me about repairing a flat tire.', 'What food is good on a ride?', 'Tell me a short story about a river.', 'What should I do when it rains?', 'Tell me about lakes.'];
    for (const l of lines) { await say(p, l, 90000); n++; }
    let c = (await state(p)).chats[0];
    console.log(`phone: ${n} messages in ${Math.round((Date.now() - t0) / 1000)} s, ${c.parts.length} parts, rough: ${c.parts.map((x) => x.rough)}`);
    assert.ok(c.parts.length >= 2); assert.ok(!c.error, c.error);
    assert.equal(c.parts.flatMap((x) => x.messages).filter((m) => m.role === 'user').length, n);
    await p.locator('details.join summary').last().click(); await shot(p, 'joined');
    const last = c.parts.at(-1);
    console.log('SUMMARY BY THE MODEL:\n' + last.summary + '\nQUOTES BY CODE:\n' + last.quotes.join('\n'));
    const inSum = (re) => re.test(last.summary), inQ = (re) => re.test(last.quotes.join(' ') + c.parts.at(-1).carry);
    for (const [k, re] of [['name', /Ken/], ['city', /Nagoya/], ['lake', /Biwa/], ['date', /May 9/], ['budget', /45,?000/], ['dog', /Momo/]]) console.log(`  ${k}: model ${inSum(re) ? 'kept' : 'LOST'}, code ${inQ(re) ? 'kept' : 'LOST'}`);
    console.log('NOTES:', (await state(p)).notes.map((x) => [x.layer, x.topic, x.text, x.cloudOk]));
    await p.click('[aria-label="Chat menu"]'); await p.click('text=See what the model gets'); await shot(p, 'sent');
    await p.click('.sheet .tap.strong');
    // Settings asks OpenRouter for its public list of voices, with nothing of the person's in it. Nothing else may go out.
    assert.deepEqual(p.out.filter((r) => r.body || !r.url.endsWith('/audio/speech/models')), [], 'a phone chat made a request'); assert.deepEqual(p.bad, []);
    console.log('phone: sent nothing anywhere');
  },
  async offline() { // close the app, cut the network, open it again
    const p = await page(); await p.click('.primary'); await importModel(p); await say(p, 'Hello! Who are you?');
    await p.context().setOffline(true); await p.reload(); await p.waitForSelector('.big'); await p.click('button.row');
    await say(p, 'Are you still there?'); const c = (await state(p)).chats[0]; assert.equal(c.parts.at(-1).messages.length, 4); assert.ok(!c.error, c.error);
    assert.deepEqual(p.out, []); assert.deepEqual(p.bad, []);
    console.log('offline: opens and answers with no network after a restart');
  },
  async cloud() { // OpenRouter, played by this script
    const p = await page(); const asked = []; let mode = 'ok';
    await p.route('https://openrouter.ai/**', async (r) => {
      const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (u.endsWith('/key')) return r.request().headers().authorization === 'Bearer sk-or-test' ? r.fulfill({ headers: cors, json: { data: { limit: 5, limit_remaining: 4.5 } } }) : r.fulfill({ status: 401, headers: cors, json: {} });
      if (u.endsWith('/models')) return r.fulfill({ headers: cors, json: { data: [{ id: 'maker/model-a', name: 'Maker: Model A', context_length: 8192, pricing: { prompt: '0.0000002', completion: '0.0000006' } }, { id: 'x/y', name: 'Other', context_length: 4096 }] } });
      const q = JSON.parse(r.request().postData()); asked.push(q);
      if (mode === '402') return r.fulfill({ status: 402, headers: cors, json: { error: { code: 402, message: 'Insufficient credits' } } });
      const sys = q.messages[0].content;
      const text = /take notes on/.test(sys) ? '- Ken lives in Nagoya\n- Trip to Lake Biwa on May 9, budget 45000 yen' : /pick out facts/.test(sys) ? 'ME: Ken Morita lives in Nagoya\nTOPIC Lake Biwa: bicycle trip to Lake Biwa on May 9\nME: Works for a bank' : '続き **answer** ' + 'with a fair amount of detail in it. '.repeat(40);
      const parts = text.match(/[\s\S]{1,40}/g).map((t) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n');
      return r.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: ': OPENROUTER PROCESSING\n\n' + parts.join('') + 'data: ' + JSON.stringify({ choices: [{ delta: { content: '' }, finish_reason: 'stop' }], usage: { prompt_tokens: Math.round(JSON.stringify(q.messages).length / 4) } }) + '\n\ndata: [DONE]\n\n' });
    });
    await p.click('[aria-label=Settings]'); await p.fill('input[aria-label="OpenRouter key"]', 'wrong'); await p.click('text=Save and check'); await p.waitForSelector("text=doesn't accept this key");
    await p.fill('input[aria-label="OpenRouter key"]', 'sk-or-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$4.50 left'); await p.selectOption('select[aria-label=cloudCtx]', '8192'); await shot(p, 'settings');
    // a hand-written phone-only note, and a shared one
    await p.click('[aria-label="Back to chats"]'); await p.click('text=Memory');
    for (const [t, s] of [['PRIVATE rose garden', false], ['I like short answers', true]]) { await p.click('text=Add a note'); await p.fill('textarea.field', t); if (s) await p.click('.sheet .sw'); await p.click('.sheet .primary'); }
    await p.click('[aria-label="Back to chats"]'); await p.click('.primary'); await p.click('.where'); await p.click('.tabs [data-tab=openrouter]'); await p.fill('input[type=search]', 'model a'); await shot(p, 'cloudmodels'); await p.click('.sheet button.row');
    for (const l of FACTS) await say(p, l);
    await shot(p, 'cloudchat');
    for (let i = 0; i < 24; i++) await say(p, `Question ${i} about the trip, please answer in detail.`);
    const s = await state(p), c = s.chats[0];
    assert.ok(c.parts.length >= 2, 'the chat carried on'); assert.match(c.parts.at(-1).summary, /Nagoya/);
    assert.ok(asked.every((q) => q.provider?.zdr === true && q.provider.data_collection === 'deny' && q.model === 'maker/model-a'));
    assert.ok(asked.some((q) => q.messages[0].content.includes('short answers'))); assert.ok(!JSON.stringify(asked).includes('PRIVATE'), 'phone-only note leaked');
    assert.ok(Math.max(...asked.map((q) => JSON.stringify(q.messages).length / 3.6)) < 8192);
    assert.deepEqual(s.notes.map((n) => n.text).filter((t) => /bank/.test(t)), [], 'made-up note was kept');
    assert.ok(s.notes.some((n) => /Lake Biwa/.test(n.topic) && n.cloudOk));
    mode = '402'; await say(p, 'One more'); await p.waitForSelector('text=credit or key limit is used up'); mode = 'ok'; await p.click('.err .quiet'); await p.waitForFunction(() => document.querySelector('.composer .send').getAttribute('aria-label') === 'Send' && !document.querySelector('.err'));
    await p.click('[aria-label="Back to chats"]'); await p.click('text=Memory'); await shot(p, 'memory');
    const backup = await p.evaluate(async () => JSON.stringify(await (await import('./js/store.js')).exportAll())); assert.ok(!backup.includes('sk-or-test'), 'key in backup');
    assert.ok(p.out.every((r) => r.url.startsWith('https://openrouter.ai/'))); assert.deepEqual(p.bad, []);
    console.log(`cloud: ${asked.length} calls, ${c.parts.length} parts, zero retention asked every time, no phone-only note sent, errors recover`);
  },
  async deepseek() { // DeepSeek, played by this script, in a chat that also has an OpenRouter key saved
    const p = await page(); const asked = []; let mode = 'ok';
    await p.route('https://openrouter.ai/**', async (r) => { // saved, and then never used by this chat
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (r.request().url().endsWith('/key')) return r.fulfill({ headers: cors, json: { data: { limit: 5, limit_remaining: 4.5 } } });
      return r.fulfill({ headers: cors, json: { data: [] } });
    });
    await p.route('https://api.deepseek.com/**', async (r) => {
      const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (u.endsWith('/user/balance')) return r.request().headers().authorization === 'Bearer sk-ds-test'
        ? r.fulfill({ headers: cors, json: { is_available: true, balance_infos: [{ currency: 'USD', total_balance: '12.34' }] } })
        : r.fulfill({ status: 401, headers: cors, json: {} });
      const q = JSON.parse(r.request().postData()); asked.push(q);
      if (mode === '402') return r.fulfill({ status: 402, headers: cors, json: { error: { code: 402, message: 'Insufficient Balance' } } });
      const sys = q.messages[0].content;
      const text = /take notes on/.test(sys) ? '- Ken lives in Nagoya' : /pick out facts/.test(sys) ? 'ME: Ken Morita lives in Nagoya'
        : /silhouette picture/.test(sys) ? 'WHO: man\nPOSE: stand\nHOLD: none\nNEAR: none\nPLACE: room\nCAPTION: Ken plans his ride\nADULTS: yes'
        : '続き **answer** ' + 'with a fair amount of detail in it. '.repeat(40);
      const head = 'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'Weighing the question. ' } }] }) + '\n\n'; // the reasoner thinks first
      const parts = text.match(/[\s\S]{1,40}/g).map((t) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: t } }] }) + '\n\n');
      return r.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: head + parts.join('') + 'data: ' + JSON.stringify({ choices: [{ delta: { content: '' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 30 } }) + '\n\ndata: [DONE]\n\n' });
    });
    await p.click('[aria-label=Settings]');
    await p.fill('input[aria-label="OpenRouter key"]', 'sk-or-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$4.50 left');
    await p.fill('input[aria-label="DeepSeek key"]', 'wrong'); await p.click('text=Save and check'); await p.waitForSelector("text=DeepSeek doesn't accept this key");
    await p.fill('input[aria-label="DeepSeek key"]', 'sk-ds-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$12.34 left on your DeepSeek balance');
    assert.equal(await p.locator('text=Only companies that keep nothing').count(), 1, 'the zero-retention switch belongs to OpenRouter alone');
    await shot(p, 'deepseek-settings');
    // from here on, nothing may leave the phone except to api.deepseek.com
    await p.click('[aria-label="Back to chats"]'); p.out.length = 0;
    await p.click('.primary'); await p.click('.where'); await p.click('.tabs [data-tab=deepseek]');
    await p.waitForSelector('text=DeepSeek Chat'); await shot(p, 'deepseek-models');
    await p.click('text=DeepSeek Reasoner'); // the one that thinks first, and sets its own temperature
    for (const l of FACTS) await say(p, l);
    const s = await state(p), c = s.chats[0];
    assert.equal(c.kind, 'cloud'); assert.equal(c.provider, 'deepseek'); assert.equal(c.model.id, 'deepseek-reasoner');
    assert.ok(asked.length >= FACTS.length, 'every message was answered by DeepSeek');
    assert.ok(asked.every((q) => q.model === 'deepseek-reasoner' && q.temperature === undefined), 'the reasoner is not told how to sample');
    assert.ok(asked.every((q) => q.provider === undefined), 'zero retention is OpenRouter\'s own thing and was not sent to DeepSeek');
    assert.ok(asked.every((q) => q.stream_options?.include_usage === true));
    // no picture by an image model: DeepSeek draws none, so the button is not offered and the app's own picture stays
    await p.locator('.acts button:text-is("Picture")').last().click();
    await p.waitForSelector('.pic svg', { timeout: 60000 });
    assert.equal(await p.locator('.acts button:text-is("Image model")').count(), 0, 'only an OpenRouter chat is offered an image model');
    const drawn = (await state(p)).chats[0].parts.flatMap((x) => x.messages).find((m) => m.picture)?.picture;
    assert.equal(drawn.kind, 'scene', 'the app drew its own picture, and no image model was paid');
    mode = '402'; await say(p, 'One more'); await p.waitForSelector('text=DeepSeek balance is used up'); mode = 'ok'; await p.click('.err .quiet');
    await p.waitForFunction(() => !document.querySelector('.err'));
    assert.ok(p.out.every((r) => r.url.startsWith('https://api.deepseek.com/')), 'a DeepSeek chat reached nowhere else: ' + JSON.stringify(p.out.map((r) => r.url)));
    assert.deepEqual(p.bad, []);
    console.log(`deepseek: ${asked.length} calls, all to api.deepseek.com, no temperature on the reasoner, no image model, errors recover`);
  },
  async picture() { // a silhouette picture for an answer, first through OpenRouter (played by this script), then with the phone model
    const p = await page(); const asked = []; let plan = '';
    const answer = 'The water on Earth goes around and around.\n\n1. **Evaporation:** the sun warms the sea, and water rises as vapor.\n2. **Condensation:** high up it cools and forms clouds.\n3. **Rain:** the drops get heavy and fall, often on mountains.\n4. **Rivers:** they carry the water back to the sea.';
    await p.route('https://openrouter.ai/**', async (r) => {
      const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (u.endsWith('/key')) return r.fulfill({ headers: cors, json: { data: { limit: 5, limit_remaining: 4.5 } } });
      if (u.endsWith('/models')) return r.fulfill({ headers: cors, json: { data: [{ id: 'maker/model-a', name: 'Maker: Model A', context_length: 32768, pricing: { prompt: '0.0000002', completion: '0.0000006' } }] } });
      const q = JSON.parse(r.request().postData()); asked.push(q);
      const text = /silhouette|[Pp]icture/.test(q.messages[0].content) ? plan : answer;
      return r.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
    await p.click('[aria-label=Settings]'); await p.fill('input[aria-label="OpenRouter key"]', 'sk-or-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$4.50 left'); await p.click('[aria-label="Back to chats"]');
    await p.click('.primary'); await p.click('.where'); await p.click('.tabs [data-tab=openrouter]'); await p.click('.sheet button.row');
    await say(p, 'How does the water cycle work?');
    const press = async (t) => { await p.click(`.acts button:text-is("${t}")`); await p.waitForFunction(() => document.querySelector('.composer .send').getAttribute('aria-label') === 'Send'); };
    // one scene with a person
    plan = 'Sorry, I can only write text.'; await press('Picture'); await p.waitForSelector('.pic svg'); assert.equal(asked.length, 3, 'one more try, then the app looks for words itself');
    plan = 'WHO: woman\nPOSE: kneel\nHOLD: none\nNEAR: \ud83e\uded6 \ud83c\udf75\nPLACE: room\nCAPTION: Keiko <b>arranges</b> the tea set\nADULTS: yes'; await press('Draw again'); await p.waitForTimeout(300); await shot(p, 'scene1');
    assert.equal(await p.locator('.pic svg').getAttribute('aria-label'), 'Keiko arranges the tea set'); assert.match(JSON.stringify(asked.at(-1).messages), /iconic/);
    plan = 'WHO: man + woman\nPOSE: kiss\nHOLD: none\nNEAR: none\nPLACE: night\nCAPTION: Their first kiss\nADULTS: yes'; await press('Draw again'); await p.waitForTimeout(300); await shot(p, 'scene2'); assert.equal((await state(p)).chats[0].parts[0].messages.at(-1).picture.pose, 'kiss');
    // or the answer as steps
    plan = 'KIND: cycle\nTITLE: The water cycle\n\u2600\ufe0f\ud83c\udf0a | The sun warms the sea\n\u2601\ufe0f | Vapor becomes clouds\n\ud83c\udf27\ufe0f\u26f0\ufe0f | Rain falls on the <b>mountains</b>\n\ud83c\udfde\ufe0f | Rivers carry it back';
    await press('As steps'); await p.waitForTimeout(300); await shot(p, 'picture');
    assert.equal(await p.locator('.pic svg b, .pic svg script, .pic svg image, .pic svg foreignObject').count(), 0); assert.match(await p.locator('.pic svg').getAttribute('aria-label'), /water cycle.*clouds/);
    assert.ok(asked.every((q) => q.provider?.zdr === true && q.model === 'maker/model-a'));
    const [f] = await Promise.all([p.waitForEvent('download'), p.click('text=Save picture')]); assert.equal(f.suggestedFilename(), 'The water cycle.png');
    const png = fs.readFileSync(await f.path()); assert.equal(png.readUInt32BE(16), 1080); assert.ok(png.length > 20000, 'the picture file is empty'); if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/saved.png', png);
    await say(p, 'Thank you'); assert.ok(!JSON.stringify(asked.at(-1)).includes('"art"'), 'the picture is not sent with the chat');
    await p.reload(); await p.waitForSelector('.row'); await p.locator('.withbin button.row').click(); await p.waitForSelector('.pic svg');
    await p.emulateMedia({ colorScheme: 'dark' }); await p.locator('.pic').scrollIntoViewIfNeeded(); await shot(p, 'picture-dark');
    await press('Remove'); assert.equal(await p.locator('.pic').count(), 0); assert.deepEqual(p.bad, []);
    // The phone model is real and tiny. Nothing leaves, and it works with no internet.
    const q = await page(); await q.click('.primary'); await importModel(q); await say(q, 'What should I pack for a long bicycle ride in the rain?', 90000);
    await q.context().setOffline(true); await q.click('.acts button:text-is("Picture")');
    await q.waitForFunction(() => document.querySelector('.composer .send').getAttribute('aria-label') === 'Send', null, { timeout: 90000 });
    const n = await q.locator('.pic svg').count(); await shot(q, 'picture-phone'); assert.equal(n, 1);
    assert.deepEqual(q.out, []); assert.deepEqual(q.bad, []);
    console.log(`picture: drawn, saved as a PNG, kept after a restart, cleaned; phone model with no internet: ${n ? 'drew one' : 'found none'}, nothing sent`);
  },
  async download() { // the Hugging Face route: a local server stands in for it, and one download is stopped halfway
    const file = fs.readFileSync(GGUF); let hits = 0;
    const p = await page();
    hf.handler = async (q, r) => {
      const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*', etag: '"abc"', 'accept-ranges': 'bytes' };
      if (q.method === 'OPTIONS') { r.writeHead(204, h); return r.end(); }
      if (q.url.includes('/api/models/')) { r.writeHead(200, { ...h, 'content-type': 'application/json' }); return r.end(JSON.stringify([{ path: 'README.md', size: 1 }, { path: 'x-Q8_0.gguf', size: 4e8 }, { path: 'LFM2.5-350M-Q4_K_M.gguf', size: file.length }])); }
      if (q.method === 'HEAD') { r.writeHead(200, { ...h, 'content-length': file.length }); return r.end(); }
      hits++; const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, z = m && m[2] ? +m[2] : file.length - 1;
      r.writeHead(m ? 206 : 200, { ...h, 'content-length': z - a + 1, ...(m ? { 'content-range': `bytes ${a}-${z}/${file.length}` } : {}) });
      for (let i = a; i <= z && !r.destroyed; i += 1 << 20) { r.write(file.subarray(i, Math.min(z + 1, i + (1 << 20)))); await new Promise((k) => setTimeout(k, 25)); }
      r.end();
    };
    await p.click('.primary'); await p.click('.where'); await p.locator('text=Download').nth(1).click(); await p.waitForSelector('.sheet progress'); await p.waitForTimeout(400); await shot(p, 'download');
    await p.locator('.sheet button:has-text("Stop")').click(); await p.waitForFunction(() => !document.querySelector('.sheet progress')); 
    await p.locator('.sheet button.quiet:has-text("Download")').first().click(); await p.waitForSelector('.sheet button.row', { timeout: 60000 }); await p.click('.sheet button.row');
    await say(p, 'What is two plus two?'); const c = (await state(p)).chats[0]; assert.ok(!c.error, c.error); assert.match(c.model.id, /Q4_K_M/); assert.deepEqual(p.bad, []);
    console.log(`download: stopped, resumed, loaded and answered (${hits} pieces)`);
  },
  async flux() { // a scene drawn by an image model, which this script plays with a colored picture
    const art = await b.newPage({ viewport: { width: 1024, height: 768 } }); await art.setContent('<body style="margin:0;background:#fdf6e8"><svg width="1024" height="768"><circle cx="700" cy="250" r="170" fill="#f3d9c0"/><path d="M430 768V420q-50-70 20-150 60-50 90 20l10 60 30 40v378zM590 768V430l20-70q0-90 70-90 90 20 60 130l20 368z" fill="#2a1020"/></svg>');
    const jpeg = (await art.screenshot({ type: 'jpeg' })).toString('base64'); await art.close();
    const p = await page(); const asked = [], drawn = []; let mode = 'ok', plan = 'WHO: man + woman\nPOSE: kiss\nHOLD: none\nNEAR: none\nPLACE: rain\nCAPTION: Their first kiss\nADULTS: yes\nDRAW: A man and a woman kiss under a street lamp in the rain';
    await p.route('https://openrouter.ai/**', async (r) => {
      const u = r.request().url(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      if (u.endsWith('/key')) return r.fulfill({ headers: cors, json: { data: { limit: 5, limit_remaining: 4.5 } } });
      if (u.endsWith('/models')) return r.fulfill({ headers: cors, json: { data: [{ id: 'maker/model-a', name: 'Maker: Model A', context_length: 32768, pricing: { prompt: '0.0000002', completion: '0.0000006' } }] } });
      const q = JSON.parse(r.request().postData());
      if (u.endsWith('/images')) { drawn.push(q); return mode === 'ok' ? r.fulfill({ headers: cors, json: { created: 1, data: [{ b64_json: jpeg, media_type: 'image/jpeg' }], usage: { cost: 0.008 } } }) : mode === 'none' ? r.fulfill({ status: 404, headers: cors, json: { error: { code: 404, message: 'No endpoints found matching your data policy' } } }) : r.fulfill({ status: 400, headers: cors, json: { error: { code: 400, message: 'Request Moderated' } } }); }
      asked.push(q); const text = /silhouette/.test(q.messages[0].content) ? plan : 'SECRETNAME took her hand under the lamp, and they kissed in the rain.';
      return r.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
    await p.click('[aria-label=Settings]'); await p.fill('input[aria-label="OpenRouter key"]', 'sk-or-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$4.50 left'); await p.click('[aria-label="Back to chats"]');
    await p.click('.primary'); await p.click('.where'); await p.click('.tabs [data-tab=openrouter]'); await p.click('.sheet button.row');
    await say(p, 'We are both 35. Go on with the story.');
    const press = async (t) => { await p.click(`.acts button:text-is("${t}")`); await p.waitForFunction(() => document.querySelector('.composer .send').getAttribute('aria-label') === 'Send'); await p.waitForTimeout(200); };
    const last = async () => (await state(p)).chats[0].parts[0].messages.at(-1).picture;
    await press('Picture'); await p.waitForSelector('.pic svg');
    const pick = async (t) => { await p.click('.acts button:text-is("Image model")'); await p.waitForSelector('.sheet >> text=Black Forest Labs'); await p.click(`.sheet button.row:has-text("${t}")`); await p.waitForFunction(() => document.querySelector('.composer .send').getAttribute('aria-label') === 'Send'); await p.waitForTimeout(250); };
    await p.click('.acts button:text-is("Image model")'); await p.waitForSelector('.sheet >> text=Alibaba Cloud in Singapore'); await shot(p, 'models-ask'); assert.match(await p.locator('.sheet').innerText(), /\$0\.03[\s\S]*Krea in the United States[\s\S]*30 days[\s\S]*\$0\.008/);
    await p.click('.sheet button:text-is("Done")'); assert.equal(drawn.length, 0, 'nothing goes out before a model is tapped');
    await pick('Krea 2 Medium'); await p.waitForSelector('.pic image', { timeout: 15000 }); await shot(p, 'krea');
    assert.equal(drawn.length, 1); assert.equal(drawn[0].model, 'krea/krea-2-medium'); assert.deepEqual(drawn[0].provider.only, ['krea']); assert.match(drawn[0].prompt, /kiss under a street lamp/); assert.ok(!JSON.stringify(drawn).includes('SECRETNAME') && !JSON.stringify(drawn).includes('both 35'), 'the chat went to the image model');
    assert.equal((await last()).by, 'krea'); assert.match(await p.locator('.told summary').innerText(), /Drawn by Krea for \$0\.008/); assert.ok(!/false|undefined/.test(await p.locator('.pic').innerText()));
    const [f] = await Promise.all([p.waitForEvent('download'), p.click('text=Save picture')]); const png = fs.readFileSync(await f.path()); assert.equal(png.readUInt32BE(16), 1080); if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/flux-saved.png', png);
    await press('Draw again'); assert.equal(drawn[1].model, 'krea/krea-2-medium'); await pick('Qwen Image 3'); assert.equal(drawn[2].model, 'qwen/qwen-image-3'); assert.equal((await last()).by, 'qwen');
    // a paid picture stays when another model refuses
    mode = 'no'; await pick('FLUX 3 Image Klein'); await p.waitForSelector('text=FLUX refused to draw this scene. This is the earlier one.'); assert.equal((await last()).by, 'qwen');
    // no grown-up check, no kiss, whichever model draws and also when it refuses
    mode = 'ok'; plan = plan.replace('ADULTS: yes', 'ADULTS: no'); for (const t of ['Krea 2 Medium', 'Qwen Image 3', 'FLUX 3 Image Klein']) { await pick(t); assert.ok(!/kiss/i.test(drawn.at(-1).prompt)); }
    await press('Built-in picture'); assert.equal((await last()).pose, 'talk'); mode = 'no'; await pick('Krea 2 Medium'); await p.waitForSelector('text=Krea refused'); assert.equal((await last()).pose, 'talk');
    // the check passes and the model refuses: the app draws the kiss itself, and sends the scene once
    plan = plan.replace('ADULTS: no', 'ADULTS: yes'); let was = drawn.length; await pick('FLUX 3 Image Klein'); await p.waitForSelector("text=FLUX refused to draw this scene. This is the app's own picture."); assert.equal(drawn.length, was + 1); assert.equal((await last()).kind, 'scene'); assert.equal((await last()).pose, 'kiss'); await p.locator('.pic').scrollIntoViewIfNeeded(); await shot(p, 'flux-refused');
    was = JSON.stringify(await last()); plan = plan.replace('PLACE: rain', 'PLACE: night'); await pick('Qwen Image 3'); await p.waitForSelector('text=Qwen refused'); assert.equal(JSON.stringify(await last()), was, 'a kiss that is there stays');
    mode = 'none'; await pick('FLUX 3 Image Klein'); await p.waitForSelector('text=OpenRouter says: “No endpoints found matching your data policy”'); await p.locator('.pic .why').scrollIntoViewIfNeeded(); await shot(p, 'flux-404');
    const n = drawn.length; plan = 'Sorry.'; await pick('Krea 2 Medium'); await p.waitForSelector('text=nothing went to Krea'); assert.equal(drawn.length, n);
    mode = 'ok'; plan = 'WHO: woman\nPOSE: kneel\nHOLD: none\nNEAR: \ud83e\uded6 \ud83c\udf75\nPLACE: room\nCAPTION: Tea\nADULTS: yes'; await press('Draw again'); assert.equal(await p.locator('.why').count(), 0); await p.waitForTimeout(200); await shot(p, 'scene1');
    // a picture from 0.10 or 0.11 has no model's name with it and is FLUX's
    await pick('FLUX 3 Image Klein'); await p.evaluate(() => new Promise((ok) => { const o = indexedDB.open('tsuzuki-deepseek'); o.onsuccess = () => { const t = o.result.transaction('chats', 'readwrite'), s = t.objectStore('chats'), g = s.getAll(); g.onsuccess = () => { const c = g.result[0]; delete c.parts[0].messages.at(-1).picture.by; s.put(c, c.id); }; t.oncomplete = () => { o.result.close(); ok(); }; }; })); await p.reload(); await p.waitForSelector('.row'); await p.locator('.withbin button.row').click(); await p.waitForSelector('text=Drawn by FLUX');
    await say(p, 'Thank you'); assert.ok(asked.every((q) => q.provider.zdr === true) && !JSON.stringify(asked.at(-1)).includes('base64')); assert.deepEqual(p.bad, []);
    // a phone chat has no such button
    const q = await page(); await q.click('.primary'); await importModel(q); await say(q, 'They kiss.', 90000); await q.click('.acts button:text-is("Picture")'); await q.waitForSelector('.pic svg', { timeout: 60000 });
    assert.equal(await q.locator('button:text-is("Image model")').count(), 0); assert.deepEqual(q.out, []);
    console.log('flux: lists cost and company first, draws, saves, falls back with the reason, and is not there in a phone chat');
  },
  async voice() { // three answers read aloud by an OpenRouter voice, which this script plays with a beep; the sound is stopped between them
    const wav = (sec) => { const n = Math.round(24000 * sec), w = Buffer.alloc(44 + n * 2); w.write('RIFF', 0); w.writeUInt32LE(36 + n * 2, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22); w.writeUInt32LE(24000, 24); w.writeUInt32LE(48000, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) w.writeInt16LE(Math.round(3000 * Math.sin(i / 9)), 44 + i * 2); return w; };
    const p = await page(); let spoken = [], n = 0;
    await p.addInitScript(() => { const Real = AudioContext; window.made = []; window.AudioContext = class extends Real { constructor(...a) { super(...a); window.made.push(this); } }; });
    await p.route('https://openrouter.ai/**', async (r) => {
      const u = r.request().url(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      if (u.endsWith('/key')) return r.fulfill({ headers, json: { data: { limit: 5, limit_remaining: 4.5 } } });
      if (u.endsWith('/audio/speech/models')) return r.fulfill({ headers, json: { data: [{ id: 'google/gemini-3.8-flash-tts', name: 'Gemini TTS', output_modalities: [{ type: 'speech', supported_parameters: { voice: { values: ['Kore'] }, response_format: { values: ['wav'] } } }] }] } });
      if (u.endsWith('/models')) return r.fulfill({ headers, json: { data: [{ id: 'maker/model-a', name: 'Maker: Model A', context_length: 32768, pricing: { prompt: '0.0000002', completion: '0.0000006' } }] } });
      if (u.endsWith('/audio/speech')) { spoken.push(JSON.parse(r.request().postData()).input); return r.fulfill({ headers: { ...headers, 'content-type': 'audio/wav' }, body: wav(0.4) }); }
      return r.fulfill({ headers: { ...headers, 'content-type': 'text/event-stream' }, body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: `SECRETWORD answer number ${++n} starts here. And it goes on a little.` }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
    await p.reload(); await p.click('[aria-label=Settings]'); await p.fill('input[aria-label="OpenRouter key"]', 'sk-or-test'); await p.click('text=Save and check'); await p.waitForSelector('text=$4.50 left');
    await p.selectOption('select[aria-label="Voices in OpenRouter chats"]', 'google/gemini-3.8-flash-tts'); await p.click('[aria-label="Back to chats"]');
    await p.click('.primary'); await p.click('.where'); await p.click('.tabs [data-tab=openrouter]'); await p.click('.sheet button.row'); await p.click('[aria-label="Read answers aloud"]');
    const times = () => p.evaluate(async () => (await import('./js/voice.js')).voiceTimes()), quiet = async () => { for (let k = 0; k < 100; k++) { await p.waitForTimeout(100); if (await p.evaluate(async () => (await import('./js/voice.js')).speakingId() === null)) return; } throw new Error('it never stops reading'); };
    for (let i = 1; i <= 3; i++) {
      await say(p, `Message ${i}`); await quiet(); const t = await times(); assert.equal(t.length, i); assert.match(t.at(-1), /sound started [0-2]\.\d s/); assert.ok(!/restarted|phone voice/.test(t.at(-1)), t.at(-1));
      if (i === 1) await p.evaluate(() => window.made.at(-1).suspend()); else await p.waitForTimeout(1300);
    }
    assert.ok((await p.evaluate(() => window.made.slice(0, -1).map((c) => c.state))).every((x) => x === 'closed')); assert.equal(spoken.length, 4); // the second sentence is the same one each time
    await p.evaluate(() => { const s = window.made; const old = s.length; window.addEventListener('click', () => setTimeout(() => s.length > old && s.at(-1).suspend(), 30), { once: true }); }); // the phone stops it right after the tap
    await p.locator('.acts button:text-is("Listen")').last().click(); await p.waitForTimeout(200); await quiet(); assert.equal(spoken.length, 4, 'listening again is free'); assert.match((await times()).at(-1), /sound started [0-2]\.\d s/);
    // the sound breaks for as long as the page lives, unless the app makes a new way out: Listen is heard without closing the app
    await p.click('[aria-label="Read answers aloud"]'); await p.click('[aria-label="Read answers aloud"]'); await p.waitForTimeout(1200);
    const broken = await p.evaluate(async () => { for (const c of window.made) { if (c.state !== 'closed') await c.suspend(); c.resume = () => new Promise(() => {}); } return window.made.length; });
    await p.locator('.acts button:text-is("Listen")').last().click(); await p.waitForTimeout(200); await quiet(); assert.match((await times()).at(-1), /sound started 0\.\d s/); assert.ok(await p.evaluate((n) => window.made.length > n, broken));
    await p.click('[aria-label="Chat menu"]'); await p.waitForSelector('text=How fast the voice started'); assert.ok(!/SECRETWORD|Message 1/.test((await times()).join())); await shot(p, 'voice-times'); assert.deepEqual(p.bad, []);
    console.log('voice: every answer is heard soon, also after the sound was stopped:\n  ' + (await times()).join('\n  '));
  },
  async guard() { // Safari closes the page while a model loads
    const p = await page(); await p.evaluate(() => localStorage.setItem('tsuzuki-deepseek-loading', 'Big Model')); await p.reload();
    await p.waitForSelector('text=The app closed while Big Model was loading'); await p.click('text=See smaller models'); await p.waitForSelector('text=LFM2.5 350M'); await shot(p, 'guard');
    // a draft of a system prompt survives a restart
    await p.click('.sheet .tap.strong'); await p.click('text=Prompts'); await p.click('text=New prompt'); await p.fill('textarea', 'Half a thought'); await p.waitForTimeout(500); await p.reload(); await p.waitForSelector('.big'); await p.click('text=Prompts'); await p.click('text=New prompt');
    assert.equal(await p.inputValue('textarea'), 'Half a thought');
    const [f] = await Promise.all([p.waitForEvent('filechooser'), p.click('text=From a file')]); await f.setFiles({ name: 'Coach.md', mimeType: 'text/markdown', buffer: Buffer.from('---\ntags: [a]\n---\nあなたは英語のコーチです。\n') });
    await p.waitForFunction(() => document.querySelector('textarea').value.includes('コーチ')); assert.equal(await p.inputValue('textarea'), 'Half a thought\nあなたは英語のコーチです。');
    // a model can't run code in the page
    const html = await p.evaluate(async () => (await import('./js/text.js')).render('<img src=x onerror=alert(1)> **b** `<script>`')); assert.ok(!/<img|<script/.test(html)); assert.deepEqual(p.bad, []);
    console.log('guard: crash message, kept draft, file import and safe text all work');
  },
};
let code = 0;
for (const [k, f] of Object.entries(T)) if (!only || only === k) try { await f(); } catch (e) { code = 1; console.log(`FAILED ${k}:`, e.message.slice(0, 900)); }
await b.close(); srv.close(); process.exit(code);
