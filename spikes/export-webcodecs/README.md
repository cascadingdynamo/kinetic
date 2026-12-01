# export-webcodecs spike (throwaway)

Checks WebCodecs MP4 export inside Electron 45 with Mediabunny 1.66. Not part of the workspaces.

    cd spikes/export-webcodecs && npm install
    DISPLAY=:0 npx electron main.mjs            # sandbox on (default)
    DISPLAY=:0 npx electron main.mjs --no-sandbox

The window is hidden (`backgroundThrottling: false`). Output goes to `out.mp4` (gitignored). Findings:
`docs/superpowers/spikes/2026-11-30-export-webcodecs.md`. Font: Inter Bold (OFL, see `Inter-LICENSE.txt`).
