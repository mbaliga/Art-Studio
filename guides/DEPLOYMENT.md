# Put it online

## Just the gallery

Upload what is in `public/` to any web host. It works in a subfolder too. The forms will say that they aren't connected, and the studio will not open: it needs the server below. Leave out `public/studio/` if you like.

## The gallery and the studio, on Cloudflare

You need a Cloudflare account with your domain on it, and [Node](https://nodejs.org) 22.13 or later. Have a look at Cloudflare's current prices and free limits for Workers, D1, R2 and Access first. R2 may ask for a payment card even within its free limits.

Run these inside the project folder. The first one opens a browser to sign in.

```
npx wrangler login
npx wrangler d1 create art-studio
npx wrangler r2 bucket create art-studio-pictures
```

**1. Connect the storage.** `d1 create` prints a `database_id`. Put it in `wrangler.jsonc` in place of the zeros.

**2. Add your address** to `wrangler.jsonc`:

```
"routes": [{ "pattern": "gallery.example.com", "custom_domain": true }],
```

The site is only served there. The `workers.dev` address is switched off on purpose, so there is no second door that Access isn't standing at.

**3. Set up sign-in.** In the Cloudflare dashboard, open *Zero Trust*. If it is your first time, choose a team name.

1. Under *Access controls*, *Applications*, add a self-hosted application.
2. Give it two addresses: your domain with the path `studio`, and your domain with the path `api/studio`. Everything below each path is covered too.
3. Add a policy: *Allow*, *Emails*, and list the people who may enter.
4. Choose how they sign in. A one-time code by e-mail works for anyone.
5. In the application's additional settings, copy the *Application Audience (AUD) Tag*.

Put both in `wrangler.jsonc`:

```
"ACCESS_TEAM": "https://your-team.cloudflareaccess.com",
"ACCESS_AUD": "the long tag"
```

Neither is a secret. While either is empty the studio stays closed.

**4. Say who the owner is.** Use the address you will sign in with:

```
npx wrangler secret put OWNER_EMAIL
```

**5. Fill the database and publish.**

```
npx wrangler d1 migrations apply art-studio --remote
npx wrangler d1 execute art-studio --remote --file seed/seed.sql   # the 17 paintings; skip it for an empty site
npx wrangler deploy
```

## Check it

1. Open the gallery on a phone. Walk through each view, open a piece, and come back.
2. Open `/studio` in a private window. You should be asked to sign in.
3. Sign in with an address that is on the policy but not on the studio's list. You should see “The studio is closed”.
4. Sign in as the owner. Change a title and see it on the gallery after a reload.
5. Add a painting from the phone's camera, put it on the site, then delete it.
6. Send yourself an enquiry with a picture. It should be under *Enquiries*, picture included.
7. Under *Site*, open some times for calls. Book one from the gallery and check that the same time is no longer offered.
8. Delete the test messages.

## Later

- **Someone new** needs two things: a place on the Access policy, and a place under *Site*, *People* in the studio.
- **After changing the code**, run `npx wrangler deploy` again. When there is a new file in `migrations/`, run the `migrations apply` line first.
- **If something went wrong in the database**, D1 can go back to an earlier moment: `npx wrangler d1 time-travel --help`.
- **To stop taking messages**, untick *Taking commissions* in the studio. Questions about a piece can still be sent.
