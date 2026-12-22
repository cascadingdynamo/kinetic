# Test sounds

The sound of all is calculated, not recorded, so nobody else has rights in it. The first three are
3.5 seconds, mono, 44,100 Hz: two tones that swell and a click every half second.

- `tone.mp3`: 48 kbit/s, made in a throwaway folder with `mediabunny` and
  `@mediabunny/mp3-encoder` 1.66.5 (LAME inside). Neither the add-on nor LAME is in this repository.
- `tone.m4a`: 64 kbit/s AAC, from the same samples as a WAV, with macOS's
  `afconvert -f m4af -d aac -b 64000 tone.wav tone.m4a`.
- `tone-he.m4a`: 21 kbit/s HE-AAC, made the same way with `-d aach -b 40000`. It is coded at half
  its rate, and a decoder makes the upper half.

Sample `i`, with `t = i / 44100`:

```js
0.2 * Math.sin(2 * Math.PI * 330 * t) * (1 + Math.sin(2 * Math.PI * 1.3 * t)) +
  0.1 * Math.sin(2 * Math.PI * 1870 * t) * (1 + Math.sin(2 * Math.PI * 3.1 * t)) +
  0.4 * Math.exp(-((t % 0.5) * 400)) * Math.sin(2 * Math.PI * 3000 * (t % 0.5));
```

`bright-he2.m4a` is 7.5 seconds, stereo, 44,100 Hz, 24 kbit/s HE-AAC v2, which makes the upper half and
the stereo in the decoder. It has a lot of treble, a different sound on each side, and its lead-in in
an edit list instead of in Apple's note. Made with
`afconvert -f mp4f -d aacp -b 24000 bright.wav bright-he2.m4a` from a 16-bit WAV of:

```js
let seed = 7, last = 0;
const click = (t) => 0.4 * Math.exp(-((t % 0.5) * 400)) * Math.sin(2 * Math.PI * 3000 * (t % 0.5));
const tone = (hz, t) => Math.sin(2 * Math.PI * hz * t);
// for each sample i, in turn
seed = (seed * 48271) % 2147483647;
const noise = (seed / 2147483647) * 2 - 1;
const [t, hiss] = [i / 44100, noise - last];
last = noise;
const left = 0.12 * tone(330, t) + 0.12 * tone(15876, t) * (1 + tone(1.7, t)) + 0.05 * hiss + click(t);
const right =
  0.12 * tone(523, t) + 0.1 * tone(12700.8, t) * (1 + tone(0.6, t)) + 0.02 * hiss + click(t + 0.21);
// written as Math.round(sample * 32000)
```
