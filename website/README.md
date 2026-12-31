# Passie website

From the repository root with Node 22, build and serve the static files locally.

```sh
npm ci
npm run build:website
python3 -m http.server 4187 --bind 127.0.0.1 --directory dist
```

Open [the local site](http://127.0.0.1:4187/). The site uses relative links so you can also host the contents of `dist/` under a subdirectory. Use HTTPS outside localhost for Web Crypto. The CI artifact contains just the static files. Building does not deploy the site.

The browser demo shares its source with the offline skill in [src](../src/). It uses fictional data and runs both roles in one tab. Keep the native app and CLI instructions separate. The app works independently of this site.

## Browser tests

Run `npm run test:website` with Google Chrome installed, or set `CHROME_PATH` to a Chromium executable. Playwright serves the build from a simulated subdirectory, intercepts network requests and checks the landing page and demo at three widths. It is a development dependency only.

Set `PASSIE_SCREENSHOTS=1` when running the browser tests to refresh the desktop and phone previews in `docs/images/`.

## Before publishing

- Check keyboard navigation and narrow phone layouts. Try the preview, then test approval, refusal, cancellation and an invalid reply in the full browser demo.
- Check the version, Android APK and skill links against the [published release](https://github.com/KnowAll-AI/passie/releases). Keep any new site files in the explicit list in [build.mjs](build.mjs).
- Serve only the generated directory. No credentials, analytics, remote fonts or provider connections are required.
