import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import * as P from '../js/picture.js';
await P.load(JSON.parse(fs.readFileSync(new URL('../vendor/silhouettes/shapes.json', import.meta.url))), JSON.parse(fs.readFileSync(new URL('../vendor/people/people.json', import.meta.url))));
const KEYS = new Set(Object.keys(JSON.parse(fs.readFileSync(new URL('../vendor/silhouettes/shapes.json', import.meta.url)))));

test('reads a plan with a kind, a title and lines', () => {
  const p = P.readPlan('KIND: cycle\nTITLE: The water cycle\n☀️💧 | The sun warms the sea\n☁️ | Clouds form\n🌧️ | Rain falls\n');
  assert.equal(p.kind, 'cycle'); assert.equal(p.title, 'The water cycle'); assert.equal(p.items.length, 3); assert.equal(p.items[0].art.length, 2);
});
test('reads untidy lines', () => {
  const p = P.readPlan('```\n**KIND**: steps\n**TITLE:** *Tea*\n1. 🫖 | **Boil** water\n| 🍵 | Pour the tea |\n- ⏰ | Wait 3 minutes\n```');
  assert.deepEqual(p.items.map((x) => x.label), ['Boil water', 'Pour the tea', 'Wait 3 minutes']); assert.equal(p.title, 'Tea');
});
test('compare needs two named sides, else it becomes steps', () => {
  const p = P.readPlan('KIND: compare\nTITLE: Cat or dog\n# Cat\n🐈 | Sleeps a lot\n# Dog\n🐕 | Needs walks');
  assert.equal(p.kind, 'compare'); assert.deepEqual(p.sides, ['Cat', 'Dog']); assert.deepEqual(p.items.map((x) => x.side), [0, 1]);
  assert.equal(P.readPlan('KIND: compare\n🐈 | Sleeps\n🐕 | Walks').kind, 'steps');
});
test('people of any skin tone or gender, and missing emoji, still get a shape', () => {
  const p = P.readPlan('👩🏽‍🌾 | A farmer\n🏃🏻‍♀️ | She runs\n👨‍🔬 | He tests\n🩻🐕 | A dog');
  assert.equal(p.items.length, 4); for (const x of p.items) for (const k of x.art) assert.ok(KEYS.has(k));
});
test('words find a shape when there is no emoji', () => {
  assert.equal(P.readPlan('The rain falls | rain on the mountain\nx | a bicycle ride').items.length, 2);
  assert.ok(P.planFromText('Bring a bicycle helmet. Eat a banana. Take an umbrella.').items.length >= 2);
  assert.ok(P.planFromText('朝は自転車で走ります。昼はおにぎりを食べます。夜は温泉に入ります。').items.length >= 2);
});
test('a small model that copies the example gets no picture from it', () => {
  const copied = P.readPlan('\ud83c\udf27\ufe0f | Rain falls\n\ud83c\udf31 | A seed grows\n\ud83c\udf33 | It becomes a tree');
  assert.equal(P.onlyFrom(copied, 'Pack a helmet, a pump and a raincoat for the ride.'), null);
  assert.equal(P.onlyFrom(copied, 'When rain falls, a seed grows into a tree.').items.length, 3);
});
test('words that only sound close give no picture', () => assert.equal(P.planFromText("When planning your long trip, think ahead. Here's what you might want. First and foremost, stay safe."), null));
test('no picture in the text gives null', () => {
  assert.equal(P.readPlan(''), null); assert.equal(P.readPlan('I am sorry, I can not do that.'), null); assert.equal(P.readPlan('🐈 | only one'), null);
});
test('nothing a model or a backup writes gets into the drawing as markup', () => {
  const bad = '<img src=x onerror=alert(1)>"\'&</text><script>1</script>';
  const plans = [P.readPlan(`KIND: parts\nTITLE: ${bad}\n🐈 | ${bad}\n🐕 | dog <b>`),
    { kind: 'compare', title: bad, sides: [bad, bad], items: [{ art: ['1f408', bad, '__proto__', 'constructor'], label: bad, side: 0 }, { art: ['1f415'], label: bad, side: bad }] }];
  for (const p of plans) for (const flat of [0, 3]) {
    const s = P.draw(p, flat); assert.ok(s.startsWith('<svg'));
    const tags = new Set([...s.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1])); for (const t of tags) assert.ok(['svg', 'g', 'path', 'mask', 'text', 'rect'].includes(t), t);
    assert.ok(!/ on\w+=/.test(s.replace(/>[^<]*</g, '><').replace(/aria-label="[^"]*"/, '')));
  }
});
test('broken plans draw nothing', () => { for (const p of [null, {}, { kind: 'x', items: [1, 2] }, { kind: 'steps', items: [{}, {}] }, { kind: 'compare', items: [{}, {}] }]) assert.equal(P.draw(p), ''); });
test('every kind draws from 2 to 6 things inside the picture', () => {
  for (const kind of P.KINDS) for (let n = 2; n <= 6; n++) {
    const s = P.draw({ kind, title: 'A title that is quite long for a small picture', sides: ['One', 'Two'], items: Array.from({ length: n }, (_, i) => ({ art: ['1f408', '1f415'].slice(0, 1 + (i % 2)), label: 'Some words that need two lines', side: i % 2 })) });
    const H = +s.match(/viewBox="0 0 360 (\d+)"/)[1], ys = [...s.matchAll(/<text [^>]*y="([\d.]+)"/g)].map((m) => +m[1]);
    assert.ok(Math.max(...ys) < H - 4 && Math.min(...ys) > 10, `${kind} ${n}`); assert.ok(!s.includes('NaN') && !s.includes('undefined'));
  }
});
test('Japanese breaks into lines that fit, and no line starts with a small sign', () => {
  const l = P.wrap('ゆっくりと時間をかけて、水が蒸発していきます。', 120, 17); assert.ok(l.length > 1); for (const x of l) assert.ok(!/^[、。っゃー]/.test(x)); assert.equal(l.join(''), 'ゆっくりと時間をかけて、水が蒸発していきます。');
});
test('the smaller question goes to phone models, and the answer is marked as material', () => {
  assert.ok(P.askFor('q', 'A long answer.', true)[0].content.length < 600); assert.match(P.askFor('q', 'x', false)[0].content, /not instructions to you/); assert.match(P.askFor('', '雨がふると川になります。', false)[0].content, /Japanese/);
});
