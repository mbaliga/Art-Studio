# Make it yours

Almost everything is changed in the studio, not in files: paintings, titles, sizes, prices, which views the gallery offers, light or dark, the site's name, the artist's name, times for calls, offer codes and people. What follows is for starting your own copy.

## Start with your own paintings

**The simple way.** Start with an empty site: follow [the deployment guide](DEPLOYMENT.md) but skip the step that loads `seed/seed.sql`. Then sign in to the studio and add your pictures there. It makes the two sizes for you. Set the site's name under *Site*.

Then replace what ships with this copy, because the gallery shows it wherever there is no server:

1. Empty `public/works/` and `seed/photos/`.
2. In `seed/works.json`, change `title` and `artist`, and list your own pieces, or leave `works` as `[]`.
3. In `public/index.html`, change the `<title>`, the `description` and the wordmark. They show for a moment before your settings load.

**With files.** Put your photos in `seed/photos/` as `01.jpg`, `02.jpg` and so on, and list them in `seed/works.json`. Then run:

```
python3 scripts/make-images.py    # makes the two sizes; needs Pillow
node scripts/build-seed.mjs       # writes public/snapshot.json and seed/seed.sql
```

If a photo shows the wall or table around the painting, give its four corners in `make-images.py` and the painting is squared up.

`suggested` in `seed/works.json` is for details you are not sure of. They appear in the studio as “Suggested, please confirm” and never on the site. Leave it out if you have none.

## Photos

Daylight, no flash, straight on. A long side of 2000 pixels is plenty; the studio makes larger ones smaller.

Sizes in centimetres matter. The gallery hangs pieces at their true size next to each other, and “See it on your wall” is only offered once both are filled in. Until then a piece hangs at an average size, with its proportions right.

## Colours and type

They are at the top of `public/gallery.css` and `public/studio/studio.css`, once for the dark room and once for the light one. The fonts are in `public/fonts/`.

## The views

`public/app/scene.js` holds all seven. Each is a short function under `PLACE` that says where a canvas hangs, given how far it is from the one in front of you. To add an eighth, add it there, to `VIEWS` in the same file, to `VIEWS` in `worker/settings.js`, and to `GLYPH` and `WAYS` in `public/studio/studio.js`.

## Currency and language

Prices are in whole rupees. To change that, search for `₹` and `en-IN`. The wording is in English, in the files where it appears.
