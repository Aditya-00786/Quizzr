# Opening the app on another computer (ngrok)

To show Quizzr to someone who is not on your Wi-Fi, without hosting it: run the
dev or preview server as usual, and put an ngrok tunnel in front of it. The page
and the Supabase API travel through the same tunnel — the server forwards
`/auth/v1`, `/rest/v1`, `/functions/v1` and `/realtime/v1` to the local stack
(`vite.config.ts`), and the app talks to its own address whenever it is not
opened on the laptop itself (`src/data/client.ts`). Live quizzes work, websocket
included. Your local Supabase stack is never exposed on its own.

Everything runs on your laptop, so it is only up while the laptop is awake, the
Supabase stack is running, and the tunnel is open.

## One-time setup

1. **Install ngrok** (already done on this Mac): `brew install ngrok`.
2. **Create a free account** at <https://dashboard.ngrok.com/signup>.
3. **Link this Mac to it.** In the dashboard open **Your Authtoken**, copy it, and
   run in your own terminal:

   ```bash
   ngrok config add-authtoken <your-token>
   ```

   ngrok keeps it in its own config file; it never goes in the repo.
4. **Claim your free static domain.** Dashboard → **Domains** → claim the one free
   domain (something like `https://quiet-river-1234.ngrok-free.app`). A fixed
   address matters: Google sign-in only works on an address registered in
   advance, and without one ngrok picks a new random address every time.
5. **Tell Quizzr about it**, in `.env.local` (gitignored):

   ```
   NGROK_URL=https://quiet-river-1234.ngrok-free.app
   NGROK_BASIC_AUTH=demo:choose-a-long-password
   ```

   `NGROK_BASIC_AUTH` makes every visitor enter that username and password before
   anything loads. Strongly recommended: while a tunnel is open, anyone who has the
   address can reach it, and the dev server's **Dev sign-in** lets anyone act as
   the demo accounts. (If ngrok rejects it on your plan, remove the line; the
   tunnel then works without it.)
6. **Let Google sign-in work on the tunnel.** Google Cloud → Google Auth Platform
   → Clients → your client:
   - **Authorised JavaScript origins**: add `https://quiet-river-1234.ngrok-free.app`
   - **Authorised redirect URIs**: add
     `https://quiet-river-1234.ngrok-free.app/auth/google.html`

   Save; it can take a few minutes to apply. (Dev sign-in works without this;
   preview has no Dev sign-in, so it needs it.)

## Each time

Make sure the Supabase stack is fully up, Edge Functions included:

```bash
docker ps --format '{{.Names}}' | grep edge_runtime
```

No output means the functions are down (starting a quiz will fail); run
`supabase stop && supabase start`.

**Dev** — terminal 1, then terminal 2:

```bash
npm run dev
```

```bash
npm run tunnel:dev
```

**Preview** (the production build) — terminal 1, then terminal 2:

```bash
npm run build && npm run preview
```

```bash
npm run tunnel:preview
```

Open your `NGROK_URL` on the other computer. On the first visit ngrok's free plan
shows a "You are about to visit…" page — click **Visit Site** — then the
username and password prompt. **Ctrl+C** in the tunnel's terminal closes it; do
that when you are done.

`--host` is not needed for a tunnel: ngrok connects from your own laptop.

Your one static domain serves one tunnel at a time. To run dev and preview
together, give dev a random address (Dev sign-in works on any address; Google
sign-in will not):

```bash
NGROK_URL= npm run tunnel:dev
```

## Good to know

- **Who can sign in.** On the dev tunnel, Dev sign-in shows the demo accounts. On
  either, Google sign-in works for campus accounts (once step 6 is done) and
  creates a local user in your laptop's database, with no courses.
- **What is visible.** The dev server serves the app's source code to whoever
  opens it, as dev servers do. `.env` files are refused (403), and the demo
  account list is never served by preview.
- **Speed.** Everything crosses the internet twice (visitor → ngrok → your laptop),
  and the free plan has monthly bandwidth limits. Fine for a demo or a handful of
  people, not for a class of 300 — that needs real hosting.
- **Networks that block ngrok.** Some campus or office networks block tunnels. If
  `npm run tunnel:dev` cannot connect, try another network or a phone hotspot.

## If something goes wrong

| What you see | Fix |
|---|---|
| `ERR_NGROK_4018` / "authentication failed" | Step 3 not done, or the token was mistyped. |
| `ERR_NGROK_8012` / "failed to complete tunnel connection" | The server is not running on that port. Start `npm run dev` (5173) or `npm run preview` (4173) first. |
| "Blocked request. This host is not allowed." | The tunnel's hostname is not one of ngrok's; add its domain to `TUNNEL_HOSTS` in `vite.config.ts`. |
| Page loads, but sign-in or data fails | The Supabase stack is down: `supabase status`. |
| Starting a quiz fails | Edge Functions are down (see "Each time"). |
| Google popup: `redirect_uri_mismatch` | Step 6: the exact `https://<domain>/auth/google.html` must be registered. |
