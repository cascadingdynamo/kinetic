# Test sounds

3.5 seconds, mono, 44,100 Hz: two tones that swell and a click every half second. The sound is
calculated, not recorded, so nobody else has rights in it.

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
