# How the studio is kept safe

What is worth protecting: buyers' names, phone numbers, e-mail addresses and pictures; prices and what is on the site; and who has access. This page says what is done, what each part relies on, and what is not covered. The tests named here are in `test/worker.test.mjs`.

## Who gets into the studio

| Risk | What is done | Tested |
|---|---|---|
| Guessing or stealing a password | There are no passwords here. Cloudflare Access signs people in, and the site never sees how. | – |
| Reaching the studio around Access | The Worker checks Access's signed token itself on every request to `/studio` and `/api/studio`: RS256 signature, issuer, audience, expiry and start time. Unsigned, altered, expired, wrong-audience and wrong-key tokens are refused. | *sign-in* |
| Access not set up, or set up wrongly | With no team or audience configured the studio stays closed. There is no switch that opens it without a token. | *closed when Access is not set up* |
| Signing keys change | Keys are fetched again hourly, and when an unknown one appears, at most once a minute. | *keys can rotate* |
| A signed-in stranger | The address must also be on the studio's own list. Taking someone off works from their next request. | *signed in but not on the list*, *access ends at once* |
| A helper doing more than they should | Every route names a permission and the server checks it. The test goes through every route for every role. | *roles* |
| Nobody left with access | The last owner cannot be removed or changed, even by two requests at once. | *there is always an owner* |

The first owner is named by the `OWNER_EMAIL` secret, and only while there is no owner. Someone who can change the Worker's settings in Cloudflare controls everything, so that account needs two-step sign-in.

## What visitors can send

| Risk | What is done | Tested |
|---|---|---|
| Harmful files | Only JPG, PNG and WebP, recognised by their bytes. Size and pixel limits. SVG, GIF and cut-off files are refused. The studio shows them with scripts forbidden. | *files are judged by their bytes* |
| Photos that reveal where they were taken | Location, comments and other hidden details are removed in the browser and again on the server. | *picture reader* |
| Someone finding another visitor's pictures | They are in private storage and only come out through the studio, after sign-in. | *a call-back enquiry … privately* |
| Script hidden in a name or message | Pages build text as text, never as HTML. The content policy allows only the site's own scripts, and in the studio the browser itself blocks HTML built from strings. | checked by hand with a hostile title |
| Floods | Six messages an hour for one connection and 200 an hour for everyone, with similar limits elsewhere; a hidden field that catches simple robots; bodies cut off at 20 MB. | *one connection can send six an hour* |
| Other sites making a visitor's browser write here | Writes must come from the site's own address. The studio also needs a header that a plain form cannot send. | *requests from other sites* |
| Two people booking one time | The time is a unique key, saved together with the message or not at all. | *two people sending the same time at once* |
| Trying out offer codes | Every refusal gives the same answer, 20 tries an hour. | *trying a code* |

## What is kept

A message keeps what was typed, the pictures and the booked time. It does not keep the visitor's network address: the flood limit uses a salted hash of it, dropped once a new hour's first visitor arrives. The studio's record of changes holds who changed what, never a buyer's details. Deleting a message deletes its pictures.

## What this does not do

- **No proof that an e-mail address is the visitor's own.** The site sends no mail, so anyone can type any address. The studio writes to people by hand and will notice.
- **No protection against a determined flood** from many connections. The hourly total stops it from filling the storage, but it would also shut out real visitors for that hour. Cloudflare Turnstile would be the next step.
- **No automatic deletion.** Messages stay until someone deletes them.
- **No backups beyond Cloudflare's.** D1 keeps a history to go back to; pictures deleted from R2 are gone.
- **No outside review.** The person who wrote this code also wrote the tests.
