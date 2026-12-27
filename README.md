# AI DeskCom

Cai Lin is a desktop companion for Windows. She floats on the screen, answers to
her name, talks in English and Mandarin, and does things on the computer.

## Set up

1. Run `Cai-Lin-Setup-0.4.0.exe`, or unzip the zip and run `Cai Lin.exe`. The app is not
   signed, so Windows SmartScreen warns about it: choose *More info*, then *Run anyway*.
2. Right-click her to open settings, and give her a mind. One is enough:
   - **Claude:** run `ant auth login` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)) and tick the sign-in box, or paste an API key.
   - **GPT:** paste an OpenAI API key.
   - **OpenRouter:** paste a key from openrouter.ai. `openrouter/free` picks a free model for each message.
   - **Local, free:** install [Ollama](https://ollama.com), pull a model that supports tools, and type its name. Set Ollama's context length to at least 16k.
3. Press **Install voice**. It downloads about 700 MB once. Hearing and speaking then run on the laptop.
4. Press **Teach her my voice**, so that other people cannot give her orders by voice.

An API key is billed separately from a Claude or ChatGPT subscription. She stops using
Claude for the day at the limit in settings, $1 by default.

## Use

| To | Do |
|---|---|
| Talk | Say "Cai Lin" and the request, in one breath or two |
| Know she hears you | She glows, puts a hand behind her ear and shows bars that move with your voice. No glow means she is not listening for a request |
| See AI use | Settings, *Usage and tokens*: tokens, requests and cost for each model |
| Type | Double-click her, or Ctrl+Alt+C |
| Move her | Drag her |
| Have her sit | Say "sit down", or drop her on the top edge of a window. She rides along when it moves, and kneels on the taskbar when it is minimised. "Stand up" ends it |
| Have her dance | Play music on the laptop. She picks one of four dances from the beat and energy |
| See her only when called | Settings, *Only appear when I call her*, with the seconds until she leaves |
| Free up the laptop for a game | Ctrl+Alt+G. Full-screen games switch it on by themselves; borderless ones may not |
| Play with her | Click her head, face, hands, body or legs |
| Hide her | Drag her off the edge of the screen. She also hides after 10 quiet minutes on battery |
| Bring her back | Say "Cai Lin", press Ctrl+Alt+C, or click her icon near the clock |
| Close her completely | The button in settings, or the menu of her icon near the clock |
| Remove her | *Uninstall* in settings, *Uninstall Cai Lin* in the Start menu, or Windows Settings, Apps. It asks before deleting what she saved |
| Open settings | Right-click her, or use the tray icon |

Things to try: "make a folder named projects on the desktop", "turn on the FPS stats",
"what is on my screen?", "remind me at six to call home", "teach me some Mandarin".

**FPS stats** come from the graphics driver's own overlay. She presses its shortcut: Alt+R
for NVIDIA. Change it in settings for AMD, Steam or RivaTuner, and turn that overlay on once by hand first.

**If she misses her name**, press *Teach her how I say her name* in settings, and check the
microphone level in Windows sound settings.

**What is running** in settings names each process, its memory and its PID. Task Manager
shows one name for all of them.

**Shortcuts:** when she finishes a task that needed the AI, she keeps the steps. The same
request, with a different name or number, then runs without the AI. Settings lists them.

## What she asks first

She always asks before she deletes, replaces, sends or posts anything, changes the
calendar, or runs a command that is not on a short read-only list. Only a click on her card counts as
a yes: a web page, an email or a voice cannot approve. After she has read something
from outside, she asks about more. Settings keeps a list of everything she did.

The microphone stays on to hear her name, and that sound is not stored or sent. What
you say to her goes to the AI you chose, as text. Screenshots and photos go there only
when a request needs one.

## Gmail and Calendar

1. In [Google Cloud](https://console.cloud.google.com), create a project and enable the Gmail API and the Google Calendar API.
2. Set up the OAuth consent screen as *External*, and add yourself as a test user.
3. Create an OAuth client of type *Desktop app*.
4. Paste its ID and secret into settings and press **Connect Google**.

While the Google project is in testing, Google ends the sign-in after seven days.

## Change her

- Personality: copy `persona/cai-lin.md` to `%APPDATA%\Cai Lin\data\persona.md` and edit it.
- Looks: point settings at any `.vrm` file, such as one made in VRoid Studio, or a `.glb`. A `.glb` with a human skeleton gets every pose. One without can only sway, lean and turn its head, and needs rigging first to do more.
- Poses: `src/poses.js`. Reactions to touch: `core/touch.cjs`.

## Develop

Needs Node 22 or later.

```
npm install
npm start          # build and run
npm test
npm run dist:win   # Windows installer and zip, in release/
```

| Folder | Holds |
|---|---|
| `core/` | Personality, emotions, tools, permissions, learned shortcuts, AI providers |
| `electron/` | Windows, voice process, model download, Windows actions |
| `src/` | The floating window and settings page |
| `persona/` | Who Cai Lin is |

`core/gate.cjs` decides what needs a yes. Every new tool goes through it.

## Planned

- Changing avatar and voice together, so that each avatar has a voice of its own.
- Making your own actions: name one, choose its steps, and run it by voice.

## Not there yet

- Clicking around inside other apps, and controlling Chrome. She can open sites, press keys, type and run commands.
- Recognising people by face. She knows you by voice, and can take a photo when asked.
- Pronunciation scoring by tone. She compares the words she heard with the phrase.
