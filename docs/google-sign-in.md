# Google sign-in: setup

Quizzr signs people in with Google in a **popup over its own page**, from its own
"Sign in with Google" button. Nothing redirects through the Supabase domain, so
Google's screens name Quizzr rather than `<project-ref>.supabase.co`, and no
client secret is involved anywhere.

```
Quizzr button ──popup──▶ Google (account picker, @goa.bits-pilani.ac.in only)
                            │  ID token, bound to this attempt by a nonce
                            ▼
                 /auth/google.html  (static page on Quizzr's domain:
                            │        hands the token to the tab, closes)
                            ▼
Quizzr tab ──ID token + nonce──▶ Supabase Auth
                                  checks Google's signature, that the token
                                  was issued to OUR client, and the nonce
      ◀── a normal Supabase session (renews itself) ──┘
```

After that it is an ordinary Supabase session, so RLS, the domain check in the
database and every Edge Function work exactly as before.

On top of it, a sign-in has a maximum age — **12 hours on staff pages, 7 days
elsewhere, never during a quiz** (`src/core/sessionPolicy.ts`) — and a session that
lapses says so ("Your session expired") and signs back in as the same account.

There is one way in. A build made without `VITE_GOOGLE_CLIENT_ID` cannot sign
anyone in: the button says "Google sign-in is not set up on this site yet", and
the console names the missing variable. Do the steps below before deploying.

---

## What you need to do

### 1. Google Cloud: create the project and client

1. Go to <https://console.cloud.google.com> signed in with your **BITS Goa
   account**. In the project picker choose the **goa.bits-pilani.ac.in
   organisation**, then **New project** → name it `Quizzr`.
   (Keep it separate from the timetable app's project: the consent screen belongs
   to the project, and this one should say Quizzr.)
2. Open **Google Auth Platform** (search for it, or *APIs & Services → OAuth
   consent screen*) → **Get started**:
   - App name `Quizzr`; user support email: yours.
   - **Audience: Internal.** Only accounts in the BITS organisation can sign in —
     Google itself refuses everyone else — and there is no verification, no
     test-user cap and no "unverified app" warning.
   - Contact email: yours. Agree, **Create**.
3. **Branding** (optional for Internal): a logo if you like
   (`public/apple-touch-icon.png` works), and under **Authorised domains** the
   domain the site is served from, e.g. `quizzr.example.com`.
4. **Data access → Add or remove scopes**: only `openid`,
   `.../auth/userinfo.email` and `.../auth/userinfo.profile`. Save.
5. **Clients → Create client**:
   - Application type **Web application**, name `Quizzr web`.
   - **Authorised JavaScript origins**:
     - `https://<your production domain>`
   - **Authorised redirect URIs** — the relay page, exactly:
     - `https://<your production domain>/auth/google.html`
   - **Create**, and copy the **Client ID**. Quizzr never uses the client
     secret; leave it in Google Cloud and nowhere else.

### 2. Supabase dashboard: enable the Google provider

Hosted project → **Authentication → Sign In / Providers → Google**:

- **Enable Sign in with Google**: on.
- **Client IDs**: paste the Client ID. Supabase refuses any ID token whose
  audience is not in this list, so a token issued to another app cannot be
  replayed here.
- **Client Secret**: leave empty — nothing uses it. (If the form insists on
  one, it is never sent anywhere by Quizzr.)
- **Skip nonce checks**: leave **off** — Quizzr sends a nonce with every sign-in.
- Save.

**Authentication → URL Configuration**: set the Site URL to `https://<your
production domain>`.

### 3. Deploy

Database first (pending migrations: the student dashboard and quiz breakdown):

```bash
supabase db push
```

Then set the frontend build variable wherever the site is built (the hosting
provider's environment variables, or `.env` for a local production build):

```
VITE_GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com
```

The client ID is public by design (it is in every Google sign-in URL), so it
belongs in the bundle. Rebuild and deploy (`npm run build`). Make sure the host
serves `dist/auth/google.html` as a static file — every common host does; it
must not be rewritten to `index.html`.

There is no Edge Function to deploy and no secret to set for this.

### 4. Check it on the live site

With a campus account, in a normal browser window:

- [ ] `/` → **Sign in with Google** opens a popup listing only campus accounts;
      choosing one closes it and the page becomes the join page. The address bar
      never leaves your domain.
- [ ] `/admin` → the same, landing on the course list.
- [ ] Close the popup without choosing → the button works again, no error shown.
- [ ] A personal Gmail account → Google says the app is only for the organisation
      (the Internal audience doing its job).
- [ ] On a phone: the "popup" opens as a tab, and returns you to Quizzr signed in.
- [ ] Session expiry: devtools → *Application → Local storage* → delete the
      `sb-<project-ref>-auth-token` key → reload. The sheet says **Your session
      expired**, names your account, and signs straight back in as it. **Use
      another account** brings back Google's picker.
- [ ] **Sign out** → no expiry notice (a sign-out is not a lapse).

### Optional: a server-side backstop

The 12-hour and 7-day limits are enforced in the browser, which is what protects
a shared lab or lecture-hall machine. On a paid Supabase plan you can also cap
sessions on the server (**Authentication → Sessions → Time-box user sessions**).
That cap knows nothing about live quizzes, so if you use it set it longer than
both limits — e.g. 8 days — so it only catches what the browser missed.

---

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| Popup shows **Error 400: redirect_uri_mismatch** | `https://<domain>/auth/google.html` is not in **Authorised redirect URIs** exactly (scheme, host, path). Changes can take a few minutes to apply. |
| "Your browser blocked the Google sign-in window" | A pop-up blocker. Allow pop-ups for the site and press the button again. |
| Popup closes but "Google sign-in did not go through" | Check the browser console. *Unacceptable audience* or *provider is not enabled*: step 2 (provider off, or the Client ID missing from **Client IDs**). *Nonce mismatch*: **Skip nonce checks** must be off, and the build must be current. |
| "… is not a @goa.bits-pilani.ac.in account" | A non-campus account got through the picker (only possible if the audience is External). Expected refusal. |
| "Google sign-in is not set up on this site yet" | `VITE_GOOGLE_CLIENT_ID` was not set when the frontend was **built** — Vite bakes it in. Set it and rebuild. |
| Popup stays on a "Signing you in…" page | `/auth/google.html` was served as the app or blocked. Check the host serves it as a static file. |

---

## Testing against the local stack

Dev mode reads `.env` and then `.env.local`, so with both present the popup is on
(`VITE_GOOGLE_CLIENT_ID` from `.env`) but the session is opened by the **local**
stack (`VITE_SUPABASE_URL` from `.env.local`). The local stack therefore needs the
Google provider too, or every sign-in ends in "Google sign-in did not go through"
(its auth log says *Provider (issuer "https://accounts.google.com") is not
enabled*). It is set up like this:

1. `supabase/config.toml` enables it, reading the id from an env var:

   ```toml
   [auth.external.google]
   enabled = true
   client_id = "env(GOOGLE_CLIENT_ID)"
   ```

2. `supabase/.env` (gitignored; the CLI reads it automatically) holds
   `GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com`. Restart the stack
   (`supabase stop` then `supabase start`; data is kept) after changing either.
3. The Google client lists the dev origin you open — `http://localhost:5173` or
   `http://127.0.0.1:5173` — under **Authorised JavaScript origins**, and the same
   origin plus `/auth/google.html` under **Authorised redirect URIs**. A LAN
   address (a phone on Wi-Fi) will not work: Google allows plain `http` only for
   loopback, and the nonce needs a secure context.

Signing in locally with your real campus account creates a new local user with
no courses: the seeded demo data belongs to the `*.demo@` accounts. Use Dev
sign-in to act as those.
