# Art Studio

A gallery for one artist, and the private studio that runs it. Any artist can copy it: there is no build step, no framework and nothing to subscribe to besides a Cloudflare account for the part that stores things.

It is set up here as **Sadhna's art**, with 17 of Sadhna's paintings and drawings.

**The gallery** is a room you walk through. There are seven ways to walk it, and the artist offers up to three: a storage rack, an arc around you, a ring to spin, a row to flip through, pieces drifting past, a corridor that curves out of sight, and a dim wall where only the piece in front of you is lit. Open a piece to see it alone, save it, see it to scale on your own wall, or ask about it.

**The studio** is where the artist adds paintings, sets prices, answers enquiries, makes offer codes, opens times for calls and decides who else may help. It works on a phone.

## Try it

You need [Node](https://nodejs.org) 22.13 or later. Nothing gets installed.

```
node scripts/dev.mjs --demo                 # gallery and studio, with made-up buyers
node scripts/dev.mjs --demo --as assistant  # the studio as a helper sees it
node scripts/build-preview.mjs              # single-file pages to send to someone, in dist-preview/
node --test "test/*.test.mjs"               # the tests
```

`public/` also works on any plain web host. The gallery then shows the pictures that ship with it, and its forms say that they aren't connected.

## What is where

| | |
|---|---|
| `public/` | The gallery: `index.html`, `gallery.css`, `app/`. The paintings are in `works/`, each in two sizes |
| `public/studio/` | The studio's page. It holds no data, and is only served after sign-in |
| `worker/` | The server: one Cloudflare Worker in plain JavaScript |
| `migrations/` | The database |
| `seed/` | What the site starts with. Guesses about the paintings are marked as such and shown only in the studio |
| `scripts/`, `test/`, `smoke/` | Running it locally, the tests, and a check in Cloudflare's own runtime |

## Guides

- [Put it online](guides/DEPLOYMENT.md)
- [Make it yours](guides/CUSTOMIZING.md)
- [How the studio is kept safe](docs/SECURITY.md)
- [What Sadhna needs to fill in](docs/FOR_SADHNA.md)

## Not here yet

Each of these needs an account with someone else, so nothing in the site pretends to do it: sending e-mail, SMS or WhatsApp by itself, Instagram, taking payments, and true augmented reality. “See it on your wall” is a scale check over the camera picture.

The fonts are Bodoni Moda and Archivo, both under the SIL Open Font License; the licences are next to them in `public/fonts/`.

## Licence

The code is licensed under the [Apache License 2.0](LICENSE) (SPDX: `Apache-2.0`). Copyright 2026 Madhav Baliga.

**The paintings are not part of that licence.** Sadhna's paintings and drawings, and every picture of them here (`public/works/`, `seed/photos/`, `docs/thumbs/`), belong to Sadhna, all rights reserved. They may not be reused without Sadhna's permission. If you copy this project, put your own pictures in their place.
