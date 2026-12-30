# Third-party notices

TeezOS's own code is MIT licensed (see `LICENSE`). It ships with open-source
components under their own licences; the full list is in Settings → About →
Credits. One of them carries obligations worth stating plainly:

## eSpeak NG (GPL-3.0-or-later)

The experimental **Kokoro** voice (Settings → Chat → Voice) turns text into
pronunciation symbols with the `phonemizer` package, which is eSpeak NG
compiled to WebAssembly. eSpeak NG is licensed under the GNU General Public
License, version 3 or later.

- Source code: https://github.com/espeak-ng/espeak-ng
- Licence text: https://www.gnu.org/licenses/gpl-3.0.html
- The `phonemizer` package that wraps it: https://github.com/xenova/phonemizer.js
- For the Italian and French Kokoro voices, TeezOS adds eSpeak NG's compiled
  Italian and French dictionaries (`resources/espeak-ng/it_dict`, `fr_dict`,
  same licence), taken from `@echogarden/espeak-ng-emscripten` 0.3.5
  (https://github.com/echogarden-project/espeak-ng-emscripten); their
  sources are `dictsource/it_*` and `dictsource/fr_*` in eSpeak NG.

Because this component is included in the installer, the TeezOS installer as
a whole is distributed under terms compatible with GPL-3.0. TeezOS's own
source remains available under MIT at https://github.com/MarioBelTeez/TeezOS.

## Kokoro-82M voice model (Apache-2.0)

The voice model itself is not in the installer: it is downloaded from
Hugging Face the first time the Kokoro voice is chosen.
https://huggingface.co/hexgrad/Kokoro-82M

## ONNX Runtime (MIT)

Runs the Kokoro model inside TeezOS. https://onnxruntime.ai

## three.js (MIT)

Draws 3D models in Canvas. https://threejs.org

## Simple Icons (CC0-1.0)

Service logos in Settings → Connections come from https://simpleicons.org. The logos are trademarks of their owners.

## UI SFX (MIT / CC0-1.0)

Interface sound synthesis and semantic cues (`uisfx`). Code is MIT licensed; sound designs are CC0-1.0. https://github.com/romainsimon/uisfx

## Paper Shaders (Apache-2.0)

Halftone, dithering, and paper-grain WebGL2 shaders (`@paper-design/shaders`, `@paper-design/shaders-react`). https://github.com/paper-design/shaders

## simplex-noise (MIT)

Procedural 2D/3D noise for surface textures (`simplex-noise`). https://github.com/jwagner/simplex-noise.js

## Mochiy Pop One (SIL OFL-1.1)

Letterform outlines in the Mochi startup scene (`src/renderer/startup/scenes/mochi/letters.ts`) come from Mochiy Pop One.
Copyright 2021 The Mochiy Pop Project Authors (https://github.com/fontdasu/MochiyPop), FONTDASU.
Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org).

## AivisSpeech Voice Model "まお" (ACML-1.0)

The voice cue in the Mochi startup scene (`src/renderer/startup/scenes/mochi/sound.ogg`) was generated with AivisSpeech using voice model "まお" (Mao).
Distributed under the Aivis Voice Model License (ACML) 1.0: https://github.com/Aivis-Project/ACML
