# Back-porting the picture fixes to Tsuzuki

This is the list of the changes made in **Tsuzuki-Deepseek** that belong in the original
**Tsuzuki** too, with the exact code, so a later session can apply them without re-deriving
anything.

## 0. The shape of it

- The original `YuckeyYM/tsuzuki` sits at **`e531215`** — the same commit this copy started
  from. Nothing has moved there, so the code below is unchanged in the original.
- **Eight** commits here are the fixes: `7aeb60f` (0.17) … `1cc0768` (0.24). The two commits
  before them — `8f83884` *Add DeepSeek beside OpenRouter* and `cfca030` *Write the README in
  Japanese* — belong to this copy alone and must **not** be carried over. See §7.
- Three files apply as they are (§2). `js/session.js` and `js/app.js` carry this copy's
  DeepSeek changes, so only the hunks in §3 and §4 go in. `README.md` is one sentence (§5).
- Verified: with the three files from §2 applied to `e531215`, the original's own test suite
  passes — **110 tests, 0 fail** (`node --test tests/*.test.mjs`).

## 1. What the eight changes do

| Version | What it fixes |
|---|---|
| 0.17 | `stars` comes out of `CLOSE`, so two people may watch the stars whatever their age, caption and all |
| 0.18 | `adults`, `young` and `held` travel with the picture, so the app can say *why* a kiss became two people talking |
| 0.19 | The age question asks for what shows a grown-up and takes "no" for an answer when unsure, instead of being vague |
| 0.20 | A number counts as an age only where a measure does not: `The cost is 12 dollars.` no longer reads as a child |
| 0.21 | The model that answers `ADULTS` is shown the chat before the answer, not the answer alone |
| 0.22 | The setup (`Who is who`, the chat's own system prompt) is named in the age question, and the system-prompt screen says ages belong there |
| 0.23 | The model's own sentence and caption are used only when they say the moment that was chosen — a drifting sentence is not sent to the image model, and `drift` carries it back for the app to show |
| 0.24 | The planner reads the whole answer where the model's memory allows it, and the setup and the chat before it whole as well |

## 2. The three files that apply as they are

`js/scene.js`, `js/picture.js` and `tests/scene.test.mjs` have no DeepSeek changes in them, so
the whole difference applies with `git apply`:

```sh
git remote add ds https://github.com/YuckeyYM/Tsuzuki-Deepseek.git
git fetch ds
git diff e531215..ds/main -- js/scene.js js/picture.js tests/scene.test.mjs > /tmp/picture.patch
git apply --check /tmp/picture.patch && git apply /tmp/picture.patch
```

This brings in, in `js/scene.js`: `CLOSE` without `stars`, `CLOSE_WORDS`/`otherPose`, the
rewritten `YOUNG`, the rewritten `ADULTS` line and rule, the rewritten `DRAW` line and rule,
`story` in the prompt, `agrees()`, and the caption check in `readScene`. In `js/picture.js`:
`roomFor()` and the `drift` that `readFlux` carries. In `tests/scene.test.mjs`: five new tests
(8 become 13) and the updated call sites for `askScene`'s new signature.

**No CSS change is needed.** `.pic .why` and `.told` already exist in `app.css`; `p.sub.why`
is styled by `.sub`.

## 3. `js/session.js` — two hunks

Everything else in this file's difference from the original is the DeepSeek provider, and stays
out. Find the block that starts with `const question =` inside `planPicture` and replace it:

```js
  const question = all.slice(0, all.indexOf(m)).reverse().find((x) => x.role === 'user')?.content || '';
  let text = m.content;
  const room = cloudy ? 3000 : Math.floor(e.ctx() * 0.45);
  while ((await e.count(text)) > room) text = text.slice(0, Math.floor(text.length * 0.8)); // the start says what it is about
  const messages = steps ? P.askFor(question, text, !cloudy) : P.askScene(question, text, chat.system, !!by);
```

with:

```js
  const question = all.slice(0, all.indexOf(m)).reverse().find((x) => x.role === 'user')?.content || '';
  // A model with a wide memory reads the whole answer, the whole setup and a long stretch of the chat before
  // it; a narrow one gets about what it got before. The twelve messages the app checks for a minor are the
  // ceiling for the story: the window below is those same twelve, less the answer itself.
  const wide = e.ctx() >= 32768;
  let text = m.content;
  const room = P.roomFor(e.ctx(), cloudy);
  while ((await e.count(text)) > room) text = text.slice(0, Math.floor(text.length * 0.8)); // the start says what it is about
  // How old the people are is often said once, early, and never again, so the model that answers ADULTS is
  // shown the messages before this answer as well, not this answer alone. Every one of them is already
  // inside the twelve messages the app checks for a minor just above, so a story that hints at one still
  // sets `young` whatever the model answers; the window can only add grown-up evidence, never remove it.
  const story = before(all).slice(wide ? -12 : -7, -1).map((x) => `${x.role === 'user' ? 'You' : 'The model'}: ${String(x.content).slice(0, wide ? 800 : 300)}`).join('\n');
  const messages = steps ? P.askFor(question, text, !cloudy) : P.askScene(text, String(chat.system || '').slice(0, wide ? 8000 : 1200), !!by, story);
```

Note the signature change: `askScene` takes `(answer, role, flux, story)` now. The old first
argument, `question`, is gone — the story window ends with the question instead.

Then, in the same function, the image-model return:

```js
    return { kind: 'flux', by, img: await P.toSilhouette(got.b64, got.type), title: plan.scene.title, told: plan.told, cost: got.cost };
```

becomes:

```js
    // `adults`, `young` and `held` come along, so the app can say why the two only talk; `drift` is the
    // sentence the model wrote that was not sent, so it can say why the artist was told something else.
    const seen = plan.scene;
    return { kind: 'flux', by, img: await P.toSilhouette(got.b64, got.type), title: seen.title, told: plan.told, cost: got.cost, adults: seen.adults, young: seen.young, ...(seen.held ? { held: seen.held } : {}), ...(plan.drift ? { drift: plan.drift } : {}) };
```

**Keep the original's own line above it.** This copy changed
`if (by && chat.kind !== 'cloud') throw new Error('A phone chat never goes to OpenRouter.')`
and added a `providerOf(chat) !== 'openrouter'` guard; in the original there is only one
service, so that line stays exactly as it is.

## 4. `js/app.js` — two hunks

Everything else in this file's difference is the DeepSeek service tabs and wording. Leave the
`!jobs.has(c.id) && c.kind === 'cloud' && how !== 'steps'` line as it is (this copy turned
`c.kind === 'cloud'` into `providerOf(c) === 'openrouter'`, which the original does not need).

**a.** In `pictureBox`, the block that ends the row:

```js
        by && h('details.told', {}, h('summary', {}, `Drawn by ${by.name}${m.picture.cost > 0 ? ` for $${(+m.picture.cost).toFixed(3)}` : ''}`), h('p.sub', {}, `What ${by.who} got: ${String(m.picture.told || '').slice(0, 600)}`))].filter(Boolean));
```

becomes:

```js
        // Say why a kiss or a hug came out as two people talking, instead of leaving it a mystery.
        m.picture.held && h('p.sub.why', { role: 'status' }, `The two were going to ${m.picture.held === 'hands' ? 'hold hands' : m.picture.held}, but ${m.picture.young ? "this chat's own words hint that someone may be under 18" : 'nothing in this chat says everyone is 18 or older'}, so they stand a step apart and talk.`),
        by && h('details.told', {}, h('summary', {}, `Drawn by ${by.name}${m.picture.cost > 0 ? ` for $${(+m.picture.cost).toFixed(3)}` : ''}`),
          h('p.sub', {}, `What ${by.who} got: ${String(m.picture.told || '').slice(0, 600)}`),
          // The model's own sentence is only used when it says the same moment as the lines it came with.
          m.picture.drift && h('p.sub', {}, `Its own sentence was not sent, because it named a different moment: ${String(m.picture.drift).slice(0, 300)}`),
          m.picture.adults !== undefined && h('p.sub', {}, `The chat's model answered ADULTS: ${m.picture.adults || '(nothing)'}`))].filter(Boolean));
```

**b.** In `pickPrompt`, the sentence on the system-prompt screen:

```js
    h('p.sub', {}, 'A system prompt tells the model how to behave. Write one here, or bring in notes from Files, such as your Obsidian folder.'), h('br'),
```

becomes:

```js
    h('p.sub', {}, 'A system prompt tells the model how to behave. Write one here, or bring in notes from Files, such as your Obsidian folder. Ages belong here too: the picture planner reads them when it decides whether a kiss may be drawn.'), h('br'),
```

## 5. `README.md` — one sentence

The original is in English, so this is not the Japanese translation; only the age-gate bullet
changes. Line 23:

```markdown
- Pictures stop at a kiss or a hug between grown-ups, and everyone is dressed. When a text says or hints that someone is under 18, or the model doesn't say that everyone is grown up, two people only stand and talk. The same goes when the app looks for words itself: in a phone chat, and when a model's plan can't be read.
```

becomes:

```markdown
- Pictures stop at a kiss or a hug between grown-ups, and everyone is dressed. When a text says or hints that someone is under 18, or the model doesn't say that everyone is grown up, two people never kiss or hug; watching the stars together is not one of these. The same goes when the app looks for words itself: in a phone chat, and when a model's plan can't be read.
```

## 6. `sw.js` and the version — one bump, not eight

The only thing these eight commits changed in `sw.js` is the cache name, so nothing there needs
carrying over. Raise the original's own two constants **together**, as its comment says:

- `js/app.js`: `const VERSION = '0.15'` → the next number
- `sw.js`: `const V = 'tsuzuki-15'` → `tsuzuki-16` (or whatever the app version becomes)

**Do not copy `deepseek-tsuzuki-`.** That prefix exists only so a phone holding both apps does
not have one delete the other's caches; in the original the prefix is `tsuzuki-`.

## 7. Do not carry these over

They are this copy's own, and would either break the original or change what it is:

- `js/engines.js` — the DeepSeek service, `SERVICES`, `SERVICE_IDS`, `providerOf`, `serviceOf`
- `js/session.js` — `providerOf` import, the image-model provider guard, `chat.model.max || 4096`
- `js/app.js` — the service tabs, `keyOf`/`whereOf`/`tabOf`/`setKey`, `set.dsKey`, the `GUARD`
  and `AGAIN` names, the title, and the "OpenRouter" wording changes
- `js/store.js`, `index.html`, `manifest.webmanifest` — provider and title
- `sw.js` — `deepseek-tsuzuki-` and the `OURS` prefix
- `README.md` — the Japanese translation
- `tests/deepseek.test.mjs`, `tests/e2e.mjs`, `tests/flux.test.mjs`, `tests/sw.test.mjs`,
  `tests/version.test.mjs`, `tests/memory.test.mjs` — DeepSeek-specific expectations

## 8. How to check it

```sh
node --test tests/*.test.mjs        # must be 0 fail; 110 with only §2 applied
```

Two things worth trying by hand, because they are what the fixes are about:

- **A number that is not an age.** `P.mayBeYoung('The cost is 12 dollars.')` must be `false`;
  `P.mayBeYoung('She is 16.')` and `P.mayBeYoung('彼女は16歳')` must be `true`.
- **A sentence that drifts.** With `WHO: woman + man`, `POSE: kiss`, `PLACE: night`,
  `ADULTS: yes` and `DRAW: A woman and a man kiss in the rain`, `readFlux(...).told` must be
  the app's own `a woman and a man: they kiss, night, moon`, and `.drift` must hold the
  model's sentence. With `DRAW: A woman and a man kiss under a lamp` the model's own sentence
  is used and `.drift` is absent.
