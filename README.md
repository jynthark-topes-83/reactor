# Reactor

[![Open Reactor app](https://img.shields.io/badge/Open%20App-Reactor-00f0ff?style=for-the-badge)](https://jynthark-topes-83.github.io/reactor)

Reactor is a local-first screen time tracker built with plain HTML, CSS, and JavaScript — no framework, no backend, no dependencies.

Set a daily limit, watch the reactor core climb as you spend time on screen, and keep your usage in check. It installs as a Progressive Web App and works offline.

## Features

- Radial reactor-core gauge showing today's usage against your limit
- Daily limit with sound and/or browser-notification alerts
- Live session timer, 7-day average, and an optional Points Velocity score
- Run history with neon bar-rows
- Installable PWA with offline support (service worker + manifest)
- Hidden overdrive easter egg
- All data stored locally in the browser — nothing leaves your device

## Install

Open the app in a browser and choose **Install** (desktop Chrome/Edge) or **Add to Home Screen** (mobile). It then runs in its own window and works offline.

## Run locally

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. A local server (or HTTPS host) is required for the service worker — opening `index.html` directly via `file://` disables PWA features.

## License

Copyright © jynthark-topes-83. All rights reserved.

See `LICENSE` for details.
