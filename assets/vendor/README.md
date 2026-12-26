Vendored parser assets for recruiter-side JD extraction:

- `pdfjs/pdf.min.mjs`
- `pdfjs/pdf.worker.min.mjs`
- `jszip/jszip.min.js`

Vendored renderer for the 3D shelf (`assets/js/shelf-3d.js`):

- `three/three.module.min.js` — the ESM entry; it imports `./three.core.min.js`
  relatively, so the two files must stay side by side.
- `three/three.core.min.js`
- `three/addons/RoundedBoxGeometry.js` — the soft edges of the boxes and cartons.

Vendored animation library (`assets/js/shop.js`, `demos.js` and `motion.js`):

- `gsap/gsap.min.js` — the core; its UMD build sets `window.gsap`. No plugins are used.

  A plain classic `<script defer>` tag, loaded before the scripts that use it. Like three.js
  it is pinned by path, not by `?v=`: a version bump replaces the file and this README. Its
  consumers treat a missing `window.gsap` as "no motion": the page shows the flat shelf and
  stays complete.

Vendored on-device model runtime for AIMeer's Private mode (`assets/js/aimeer-local-worker.js`):

- `transformers/transformers.min.js` — Transformers.js, the self-contained browser ESM
  bundle (ONNX Runtime Web's JS is inside it). The Worker `import()`s it by an absolute
  URL built from `chatbot.js`'s own `src`, unversioned like three.js.
- `transformers/ort-wasm-simd-threaded.asyncify.mjs` and `.wasm` — the ONNX Runtime
  WebAssembly runtime with the WebGPU execution provider. The Worker points
  `env.backends.onnx.wasm.wasmPaths` at these two files, so nothing loads from a CDN.
  Only the asyncify pair is vendored: Transformers.js picks the plain build only for
  Safari < 26 without WebGPU, which Private mode refuses anyway.

  The model weights are not vendored (≈ 260–300 MB, and permanent in git history).
  They come from Hugging Face (`onnx-community/LFM2.5-350M-ONNX`) only after the visitor
  switches Private mode on, and Transformers.js keeps them in the Cache API
  (`transformers-cache`). The 4-bit builds use `GatherBlockQuantized`, which this WASM
  build has no CPU kernel for, so the model runs on WebGPU only.

Pinned versions:

- GSAP `3.15.0` — `dist/gsap.min.js` copied unmodified from the npm tarball `gsap-3.15.0.tgz`
  (sha512 `dMW4CWBTUK1AEEDeZc1g4xpPGIrSf9fJF960qbTZmN/QwZIWY5wgliS6JWl9/25fpTGJrMRtSjGtOmPnfjZB+A==`).

- Transformers.js `4.3.0` — `dist/transformers.min.js` copied unmodified from the npm tarball
  `@huggingface/transformers-4.3.0.tgz`
  (sha512 `fL1A/WUZwouPrOlYxU5dzIwD2T5J781JiB2jDR8bFe5DwCj0Gfudq+NEXCMno49kQgajHA7xQkrRLJlqG1veEA==`).
  Apache-2.0.
- ONNX Runtime Web `1.31.0-dev.20260914-8d85527a0` (the exact version Transformers.js 4.3.0
  pins) — `dist/ort-wasm-simd-threaded.asyncify.mjs` and `.wasm` copied unmodified from the
  npm tarball `onnxruntime-web-1.31.0-dev.20260914-8d85527a0.tgz`
  (sha512 `Iy7rtadoBgxS/LLvDr3QW38DB1PNXRnr0GJMcL0TAt7c9qjgVQl83UlGCVyeAnK2InpmW8Uc3PL8XIuqtDeF6g==`).
  MIT. File sha256: `.mjs` `0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611`,
  `.wasm` `49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082`,
  `transformers.min.js` `1475fd440e9932ab206682ee42cb18f6097403e9ee77ea62084c592d0f83597d`.
  A Transformers.js bump must bring the matching ONNX Runtime files: the bundle loads the
  `.mjs`/`.wasm` pair it was built against, and a mismatch fails at session creation.

- PDF.js `4.10.38`
- JSZip `3.10.1`
- three.js `0.185.1` (r185) — `build/three.module.min.js` and `build/three.core.min.js`
  copied unmodified from the npm tarball `three-0.185.1.tgz`
  (sha512 `5aojFCXKwnjBRZvUnt3WFfEcvUJgkN5LlijRFN95hMy8WVkG4I0QNcJE+OuWvuJ0bOdStrbfXn0pkd6/QyiAlg==`).
  `RoundedBoxGeometry.js` is vendored alongside, unmodified, from the same tarball's
  `examples/jsm/geometries/`.

  It and `shelf-3d.js` import the bare specifier `three`, which `index.html` resolves with an
  inline `<script type="importmap">` to `./assets/vendor/three/three.module.min.js`, so only
  one copy of three.js ever loads. Do not add `?v=` to either side of that mapping. The other
  addons are deliberately not vendored: turning a pack by dragging is a few lines in
  `shelf-3d.js`.

Upstream license notices recorded from the distributed files:

```text
PDF.js
/**
 * @licstart The following is the entire license notice for the
 * JavaScript code in this page
 *
 * Copyright 2024 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * @licend The above is the entire license notice for the
 * JavaScript code in this page
 ```

```text
JSZip
/*!
JSZip v3.10.1 - A JavaScript class for generating and reading zip files
<http://stuartk.com/jszip>

(c) 2009-2016 Stuart Knightley <stuart [at] stuartk.com>
Dual licenced under the MIT license or GPLv3. See https://raw.github.com/Stuk/jszip/main/LICENSE.markdown.

JSZip uses the library pako released under the MIT license :
https://github.com/nodeca/pako/blob/main/LICENSE
*/
```

```text
GSAP
/*!
 * GSAP 3.15.0
 * https://gsap.com
 *
 * @license Copyright 2026, GreenSock. All rights reserved.
 * Subject to the terms at https://gsap.com/standard-license.
 * @author: Jack Doyle, jack@greensock.com
 */
```

GSAP's standard license is the "no charge" license: https://gsap.com/standard-license.

```text
three.js
/**
 * @license
 * Copyright 2010-2026 Three.js Authors
 * SPDX-License-Identifier: MIT
 */
```
