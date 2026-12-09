# Promo video

The 88-second promo for Undertow: motion graphics built with [Remotion](https://www.remotion.dev) around screen captures of the live site (https://undertowscan.vercel.app). Rendered files, captures and music are not in git (see `.gitignore`); this folder holds the code to make them again.

```
video/
  lib.mjs            capture helpers: Chrome screencast frames -> constant-rate H.264 clip, eased cursor moves, time marks
  rec-hero.mjs       home page and its "Look underneath" transition  -> clips/hero.mp4
  rec-markets.mjs    Markets, the risk column, the Critical filter     -> clips/markets.mp4
  rec-report.mjs     a cached full report: chart build, pin click      -> clips/report.mp4  (arg: mint)
  stills.mjs         the five case-file cards at 3x                    -> promo/public/case*.png
  promo/             the Remotion project (composition "Promo", 1920x1080, 30 fps)
    src/Promo.tsx    scene order and lengths, wave wipes on the cuts, the music track
    src/scenes/      Intro, Reveal, Pillars, Product (Markets, Report, Ask, Verify), Close (Cases, Outro)
    src/ui.tsx       shared pieces: fonts, colours, kinetic text, browser frame, tilt, camera shots, highlights
    src/jesus.json   hourly closes of the "So Did Jesus" case file, drawn in the intro
```

## Making it

Requires Node 22+, ffmpeg, and network access (Google Fonts are fetched at render time).

```bash
cd video && npm install && npx playwright install chromium
node rec-hero.mjs && node rec-markets.mjs && node stills.mjs
# rec-report.mjs reads a report from the 15-minute cache: run a full analysis of the token on the site first
node rec-report.mjs <mint>
cp clips/hero.mp4 clips/markets.mp4 clips/report.mp4 promo/public/
# music: an ~88 s instrumental track as promo/public/music2.mp3

cd promo && npm install
npx remotion studio                                  # preview
npx remotion render Promo out.mp4 --crf=16           # 1080p
npx remotion render Promo out-4k.mp4 --scale=2 --crf=18   # 4K
```

Captures use `openCrisp({ dsf })`. With `dsf: 2` the screencast gives 3840x2160 frames (it needs `--force-device-scale-factor` and a device-metrics override; `deviceScaleFactor` alone stays at 1920). Chrome manages about 9 fps at that size, so 2x suits mostly static pages (Markets); the animated hero is captured at 1x.

## Timing

Scene lengths in `src/Promo.tsx` follow the music track used for the final cut ("Glass Horizon", made for this video with Google Gemini): the main theme enters at 16.10 s (logo reveal), a calm stretch from 48.3 s (Ask the report), the final section at 64.10 s (the verifier) and the fade from 80.15 s (outro). With another track, measure its section changes and adjust the `*_DUR` constants; each scene's own animation times are relative to its start.

## Content

Everything shown is real output of the deployed app: the intro line is the archived "So Did Jesus" case, the report, Q&A answer and the two rejected claims are from one full analysis of Santa Hat (`4it4auVMDWy5Bf4VhvYPhfV4LERvei5sTmyeKm5fj1Ru`, 2026-12-08), and Markets is the live list at capture time. No wallet address appears (captures are signed out).

Remotion is free for individuals and companies of up to three people; see its [license](https://www.remotion.dev/license) before using this setup elsewhere.
