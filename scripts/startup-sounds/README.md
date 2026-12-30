# Startup sounds

Development only. Each startup animation's sound is mixed from real recordings and a few synthesizer notes, by one recipe per animation (`genesis.py`, `reactor.py`, `singularity.py`, `mochi.py`, `resonance.py`, `overdrive.py`). The recipes read their moments from the animation's own `cues.ts`. The app ships only the result, `src/renderer/startup/scenes/<name>/sound.ogg`.

After changing a recipe, `desk.py` or a `cues.ts`, make the sound again, or `sounds.test.ts` fails:

```
python <repo>/scripts/startup-sounds/make.py reactor          # out/reactor.wav, to listen to
python <repo>/scripts/startup-sounds/make.py reactor --ship   # also writes sound.ogg
```

Run it from a folder outside the repo that holds `raw/`, with one subfolder for each recording pack below, unpacked. It needs:

- Python 3.12 with `numpy scipy soundfile pedalboard dawdreamer`, and `ffmpeg`
- [Surge XT](https://surge-synthesizer.github.io) in its usual Windows place, for the notes and the rooms (its Voxengo impulses, free for any use)
- Node and TeezOS's own interface sounds, for the recipes that import `kit.py`: `npm i uisfx@0.4.0 --prefix uisfx`

Surge XT starts its notes a little differently every time, so a sound made on another computer is very close, not identical.

## Recordings

All CC0 (public domain), from `https://opengameart.org/content/<name>`:

`100-cc0-sfx`, `30-cc0-sfx-loops`, `50-rpg-sound-effects`, `33-metal-clang-sounds-cast-iron-pans`, `4-metal-dingsrings`, `7-mechanical-clicks-and-buzzes`, `cave-in`, `chunky-explosion`, `electricity-game-sound-pack`, `glass-break`, `impact`, `metal-impact-sounds`, `old-elevator-door`, `underwater-or-space-engine-rumble`, `wind1`

For Mochi also: `18-random-video-game-sound-effects`, `3-pop-sounds`, `bell-dingschimes`, `bubble-sound-effects`, `bubbles-pop`, `pop-sounds`, `spring-sounds`. Her toy piano, bells, plucked strings and springs are calculated in the recipe.

For Overdrive also, from [BigSoundBank](https://bigsoundbank.com) (CC0), each in its own subfolder: `0534` (AC Cobra 427), `0600` (Aston Martin), `0675` (a broken exhaust), `2368`, `2369` and `2371` (screeching tyres) and `1629` (the pips of a time signal); and `rocket-engine` from OpenGameArt.

## Mochi's voice

Her lines are spoken by [AivisSpeech Engine](https://github.com/Aivis-Project/AivisSpeech-Engine) 1.3.1, on this computer only, with the voice [まお](https://hub.aivis-project.com/aivm-models/a59cb814-0083-4369-8542-f51a29e72af7) (©Oz Chat/Trippy, CV: ねゆたろ). Its licence, [ACML 1.0](https://github.com/Aivis-Project/ACML), allows any use of what it says, commercial too, except harmful or misleading ones. With the engine running, `python <repo>/scripts/startup-sounds/mochi.py voices` records them into `raw/mochi-voice/`. Every recording comes out a little different, so keep the files.
