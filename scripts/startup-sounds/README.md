# Startup sounds

Development only. Each startup animation's sound is mixed from real recordings and a few synthesizer notes, by one recipe per animation (`genesis.py`, `reactor.py`, `singularity.py`). The recipes read their moments from the animation's own `cues.ts`. The app ships only the result, `src/renderer/startup/scenes/<name>/sound.ogg`.

After changing a recipe, `desk.py` or a `cues.ts`, make the sound again, or `sounds.test.ts` fails:

```
python <repo>/scripts/startup-sounds/make.py reactor          # out/reactor.wav, to listen to
python <repo>/scripts/startup-sounds/make.py reactor --ship   # also writes sound.ogg
```

Run it from a folder outside the repo that holds `raw/`, with one subfolder for each recording pack below, unpacked. It needs:

- Python 3.12 with `numpy scipy soundfile pedalboard dawdreamer`, and `ffmpeg`
- [Surge XT](https://surge-synthesizer.github.io) in its usual Windows place, for the notes and the rooms (its Voxengo impulses, free for any use)

Surge XT starts its notes a little differently every time, so a sound made on another computer is very close, not identical.

## Recordings

All CC0 (public domain), from `https://opengameart.org/content/<name>`:

`100-cc0-sfx`, `30-cc0-sfx-loops`, `50-rpg-sound-effects`, `air-whoosh`, `33-metal-clang-sounds-cast-iron-pans`, `4-metal-dingsrings`, `7-mechanical-clicks-and-buzzes`, `cave-in`, `chunky-explosion`, `electricity-game-sound-pack`, `glass-break`, `impact`, `metal-impact-sounds`, `metal-interactions`, `old-elevator-door`, `swish-bamboo-stick-weapon-swhoshes`, `underwater-or-space-engine-rumble`
