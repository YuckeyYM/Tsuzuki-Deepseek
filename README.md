# Tsuzuki DeepSeek

A chat app for the iPhone's Home Screen. The name is Japanese for "to be continued".
This is [Tsuzuki](https://github.com/YuckeyYM/tsuzuki) with **DeepSeek** added beside OpenRouter: the same app, and each chat can run on either service.

- Each chat runs on **OpenRouter**, on **DeepSeek** (both with your own key), or on a **small model on the phone** (works offline).
- **System prompts** have a full-screen editor. Dictate, paste, or bring in notes from the Files app, and pick a saved prompt for a chat.
- **Long chats carry on.** Before the model's memory is full, the chat's own model sums up the older part, and the chat goes on with the summary and the latest messages. Nothing is deleted, and you can fix a summary by hand.
- **Memory** keeps notes about you and about what is going on, and new chats start with them.
- **Pictures.** Tap Picture under an answer to get its most iconic moment as a black silhouette: a person, or two, with a few things and a place. As steps shows the answer as a flow instead, and in an OpenRouter chat an image model that you pick (Krea 2 Medium, Qwen Image 3 or FLUX 3 Image Klein) can draw the scene. A picture can be saved to Photos or shared. DeepSeek has no image model, so a DeepSeek chat always keeps the app's own silhouettes.
- **Voice.** Tap the microphone to say your message instead of typing it. Answers can be read aloud, one by one with Listen, or each new one by itself, starting with its first sentence while the rest is still being written. English and Japanese each get their own voice. OpenRouter chats can use OpenRouter's much more natural voices (Gemini, ElevenLabs, Kokoro and others). Kokoro's English voices can also be downloaded (about 110 MB) and then run on the phone, with no internet. DeepSeek offers no voices, so a DeepSeek chat reads with the phone's own, like a phone chat.

## Privacy

- A phone chat, its summaries and its notes never go to a model service. The kind of a chat, and which service it runs on, can't change once it has a message.
- Chats, notes and the keys live only in the browser storage of your phone. None of them are in this repository.
- The page can only talk to its own address, openrouter.ai, api.deepseek.com and Hugging Face (for model downloads). The browser blocks the rest.
- A DeepSeek chat goes to DeepSeek and nowhere else, and an OpenRouter chat to OpenRouter and nowhere else. Each has its own key, kept in Settings.
- OpenRouter chats ask for zero data retention unless you turn that off. **DeepSeek has no such switch**, so the app offers none there and says so, rather than pretend: what DeepSeek does with a request is DeepSeek's own policy, not this app's setting.
- Reading aloud uses the voices on the phone, so the text stays there. Phone chats never use a browser's online voices.
- With an OpenRouter voice, the answer's text goes to OpenRouter and the voice company, and each reading is paid from your OpenRouter credit. Up to two pieces are made ahead of the one you hear, so stopping early can cost a little more than you heard. How fast the voice started, in the chat's menu, shows the times of the last six readings. It holds no text, and it is gone when the app closes. Only OpenRouter chats can use them; phone chats, and DeepSeek chats, always use the phone's voices.
- The downloaded Kokoro voice runs on the phone, in a worker that can only reach the app's own address. The text stays there.
- Voice typing uses the browser's speech recognition, which may send the sound to Apple (in Safari), also in phone chats. The app asks before the first use. The keyboard's microphone is the other way to dictate.
- A picture is planned by the chat's own model: it picks a pose, things and a place from the app's lists (or emoji and short labels for steps), and the app draws them with its own silhouettes. For a phone chat the app looks for words in the answer itself, and nothing leaves the phone. In a chat on a service it is one more question to the same model, and costs about as much as a short message.
- Pictures stop at a kiss or a hug between grown-ups, and everyone is dressed. When a text says or hints that someone is under 18, or the model doesn't say that everyone is grown up, two people only stand and talk. The same goes when the app looks for words itself: in a phone chat, and when a model's plan can't be read.
- Image model lists three models with what each costs and who gets the scene, and nothing goes out before you tap one. The chat's model describes the moment in one sentence, and only that sentence, with the app's own drawing rules, goes through OpenRouter to that model's company. As OpenRouter showed on December 27, 2026: Krea 2 Medium costs about $0.03 a picture, and Krea (United States) keeps nothing. Qwen Image 3 costs about $0.03, and Alibaba Cloud (Singapore) keeps requests for 30 days. FLUX 3 Image Klein costs about $0.008, and Black Forest Labs (Germany) keeps requests. None of them trains on them. "Only companies that keep nothing" is about chats and doesn't change these, and an OpenRouter account that asks for zero data retention for "All other models" may not get all of them.
- The rules are the same for every image model. When the grown-up check doesn't pass, the app writes the sentence itself, with no kiss or hug in it. A model's own safety settings stay as they are. A scene that it refuses is not sent again in other words: the app shows its own picture of the same moment, and OpenRouter's reason without the key or the scene. A phone chat, and a DeepSeek chat, can't use an image model. The app takes out any color and shows under the picture what was sent and what it cost.
- **Lock with Face ID** (in Settings) hides the app when it opens and after a minute away. The phone does the check with a passkey and only answers yes or no. It keeps other people from looking; it does not encrypt what is saved.

## Good to know

- Deleting the Home Screen icon deletes everything in the app. Settings has a backup file, and a backup moves between this app and Tsuzuki: it never holds a key of either service.
- This app and Tsuzuki can both be on the Home Screen. They keep their chats, notes and settings apart, but a downloaded phone model or voice is shared between them, so it is downloaded once.
- The two DeepSeek models are `deepseek-chat` and `deepseek-reasoner`. The reasoner thinks before it answers, which is slower and costs more; it also decides for itself how to sample, so the app does not send it a temperature. DeepSeek's list of models doesn't say how much memory each has, so the app writes that in (`DEEPSEEK_MODELS` in `js/engines.js`) and asks the network nothing.
- Safari gives a web app little memory, so only small models fit (about 0.35 to 0.8 billion parameters). They make mistakes, and their summaries are rough. For phone chats the app therefore also keeps your own key sentences word for word, and drops summary lines and notes with names or numbers that you never wrote.
- iOS 27.3 or later is much faster for phone models. Older versions use a slower engine.

## For developers

Plain JavaScript with no build step. `js/continuity.js` makes the summaries, `js/memory.js` keeps the notes and the privacy rule, `js/engines.js` runs the models and holds the two services (`SERVICES`, `DEEPSEEK_MODELS`, `providerOf`), `js/voice.js` does voice typing and reading aloud, `js/lock.js` asks for Face ID, `js/picture.js` plans and draws the pictures, `js/scene.js` the scenes with people, `js/app.js` is the screen.

A cloud chat carries `chat.provider`, `'openrouter'` or `'deepseek'`; a chat from Tsuzuki has none and is an OpenRouter chat. Everything a chat asks of a model goes through `engineFor(chat)`, and an engine refuses a chat that belongs to the other service, so neither can reach the other. What only OpenRouter has — the zero data retention switch, the image models, the natural voices — is offered only in an OpenRouter chat.

After a change, raise the number in `sw.js` and `VERSION` in `js/app.js` together (`deepseek-tsuzuki-16` is 0.16), or phones keep the old version. The cache name starts with `deepseek-` on purpose: both apps live on the same address, and each deletes the caches it made when it updates, so a shared prefix would make them delete each other's. The voice and the phone models keep their own cache names, so a download serves whichever app asks for it. The database and the `localStorage` marks are named apart for the same reason. When a file in `vendor/wllama` or `vendor/wllama-2` changes, change the name of `WLLAMA` in `sw.js` too. The version is shown at the bottom of every screen. An open app changes to the new version by itself on the list of chats.

    node --test tests/*.test.mjs
    GGUF=small.gguf CHROME=/path/to/chrome node tests/e2e.mjs [phone|offline|cloud|deepseek|picture|flux|voice|download|guard]     # needs playwright

The `deepseek` mode drives a real DeepSeek chat with the service played by the script, and checks that it reaches api.deepseek.com and nothing else, that the reasoner is sent no temperature, and that no image model is offered.

Phone models run on [wllama](https://github.com/ngxson/wllama) 4.1.0 and 2.3.7, which contain [llama.cpp](https://github.com/ggml-org/llama.cpp). Both are under the MIT license; the texts are in `vendor/`. No code from PocketPal is used.

The downloaded voice is [Kokoro 82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (Apache 2.0). `js/kokoro.js` downloads it and `js/kokoro-worker.js` runs it with kokoro-js (Apache 2.0) and ONNX Runtime (MIT). kokoro-js contains [eSpeak NG](https://github.com/espeak-ng/espeak-ng), which is under the GPL 3. The texts and sources are in `vendor/kokoro-1.2.1/`.

The silhouettes in `vendor/silhouettes/` are made from [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) by Microsoft (MIT), with words from [Emojibase](https://github.com/milesj/emojibase) (MIT). `tools/silhouettes.mjs` makes the file; the app itself doesn't need it. The people in `vendor/people/` are posed and traced by `tools/people.mjs` from the base mesh of [MakeHuman](https://github.com/makehumancommunity/makehuman), whose assets are CC0. Text of a model is never drawn as markup: only shapes from that file and plain text get into a picture.
