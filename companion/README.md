# Whatsit companion

Whatsit is word-finding practice for people with aphasia after a stroke. They practise on the real objects in their own kitchen with SPECS: look at the kettle, describe it in six petals, and find its name again, with a hint ladder that starts from their own words.

The Lens lives in `Assets/`. This folder holds everything around it:

- **The therapist's page.** Follow a session as it happens and choose the next words. The glasses switch to them while they are being worn.
- **The voice bridge.** Lens Studio's preview has no microphone speech recognition, so during development this page lets the Lens hear you.
- **The assistant connection.** An MCP server gives a therapist's AI assistant read access to progress, and lets it set the words.

**Live:** [whatsit-therapist.vercel.app](https://whatsit-therapist.vercel.app) (therapist page) · [whatsit-therapist.vercel.app/bridge](https://whatsit-therapist.vercel.app/bridge) (voice bridge)

## What's here

| Path | What it is |
| --- | --- |
| `web/` | Next.js app (App Router, TypeScript). `/` is the therapist page, `/bridge` is the preview voice bridge, and `/api/targets` holds the therapist token on the server. |
| `mcp/` | MCP server over stdio with three tools: `get_progress`, `recent_attempts` and `set_words`. See [`mcp/README.md`](mcp/README.md). |
| `supabase/functions/set-targets/` | Edge function that checks the therapist token, saves a home's words for a day, and tells the room. |
| `supabase/migrations/` | The `therapist_access` table: one SHA-256 token digest per home. |
| `scripts/new-token.mjs` | Creates a therapist token, writes it to `.env`, and prints the SQL that registers its digest. |

## How the pieces talk

Everything meets on one Supabase Realtime Broadcast channel per home, `home:<home_id>`, for example `home:demo-home`.

```
therapist page ──► /api/targets ──► set-targets ──► targets table
assistant (MCP) ──► set_words ────┘      │
                                         └── broadcast "targets" ───────► Lens on SPECS
voice bridge ── broadcast "transcript" ─────────────────────────────────► Lens on SPECS
therapist page ◄── broadcast "attempt" ◄────────────────────────────────── Lens on SPECS
```

| Event | Payload | Sent by |
| --- | --- | --- |
| `targets` | `{ day: "YYYY-MM-DD", words: string[], by: "therapist" \| "assistant" \| "sample" }` | `set-targets` after every save |
| `transcript` | `{ text: string, final: boolean, source: "preview-bridge" }` | the voice bridge, final phrases only |
| `attempt` | `{ word, said, kind, hint_level, hint_source, petals_filled, created_at }` | the Lens, after each try at a name |

On the therapist page, `hint_level` is the help the person needed: 0 means named unaided, 1 means after a hint built from their own words, 2 means after the first sound, and 3 means they heard the word. `kind` is how the try went. Named tries are `correct` or `confirmed` (the "I said it" button). Misses are `semantic` (a related word), `phonological` (a similar sound), `neologism` (a non-word) or `none`. `skipped` means the person moved on.

## Run it locally

You need Node 22 or newer.

```bash
cd companion
cp .env.example .env
node scripts/new-token.mjs demo-home   # writes THERAPIST_TOKEN to .env, prints the SQL to register it
```

Run the printed SQL once in the Supabase SQL editor. If someone already gave you a token for the home, put it in `.env` and skip this step.

**Therapist page and voice bridge**

```bash
cd web
npm install
npm run dev            # http://localhost:3000 and http://localhost:3000/bridge
```

The app reads `companion/.env` for local development. To see the attempt list move without glasses, `node scripts/rehearse-session.mjs` plays a short session into the room. It sends broadcasts only: nothing is stored, and a reload clears it.

**Assistant connection**

```bash
cd mcp
npm install
npm run build          # compiles to mcp/dist (not committed)
npm run smoke          # starts the server and calls it over stdio
```

**Backend**

The schema for `targets` and `attempts` belongs to the Lens. Here, `supabase/migrations/` adds `therapist_access`. To deploy the edge function with the Supabase CLI:

```bash
supabase functions deploy set-targets --no-verify-jwt
```

The function does its own authentication with the therapist token, so Supabase's JWT check stays off.

## Environment variables

| Name | Used by | Needed | Notes |
| --- | --- | --- | --- |
| `THERAPIST_TOKEN` | web (server only), mcp | To change words | Random 32-byte hex. Never sent to a browser. |
| `SITE_ORIGIN` | web | In production | The site's own origin, for example `https://whatsit-therapist.vercel.app`. It is the only origin `/api/targets` accepts, and you can list several separated by commas. If it is unset, the route accepts the Vercel production domain, or `http://localhost:3000` in development. |
| `THERAPIST_PASSCODE` | web | Optional | When set, the page asks for it once per browser tab before sending words. When unset, the demo stays open. |
| `NEXT_PUBLIC_SUPABASE_URL` | web | Optional | Defaults to the public demo backend. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web | Optional | A publishable key, safe in browsers. |
| `NEXT_PUBLIC_HOME_ID` | web | Optional | Defaults to `demo-home`. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | mcp | Optional | The same backend settings for the MCP server. |
| `WHATSIT_HOME_ID` | mcp | Optional | The default home for the tools. Defaults to `demo-home`. |
| `WHATSIT_TIMEZONE` | mcp | Optional | The time zone used to count days. Defaults to the machine's own. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | edge function | Built in | Supabase provides both. |
| `THERAPIST_TOKEN` (secret) | edge function | Optional | If set, it replaces the per-home digest check. |

## Privacy and security

- **The token stays on the server.** The browser talks only to `/api/targets`, and that route adds the token server-side. The database keeps a SHA-256 digest of each home's token in `therapist_access`, with RLS on and no policies, so only the service role inside the edge function can read it.
- **The publishable key is public by design.** Row level security lets it read words and attempts and log new attempts. It cannot change words.
- **`/api/targets` fails closed.** It rejects requests with no Origin or a foreign one, accepts only `demo-home`, allows 10 requests a minute per address, and asks for the clinic passcode when one is configured.
- **Audio never reaches Whatsit.** On SPECS the Lens uses the glasses' on-device speech recognition. On the voice bridge, the browser's own speech service turns speech into text, and only the finished words go to the room. Neither stores anything. Practice logs hold words, never audio.

## Honest limits

- The demo has no therapist accounts. Anyone with the page can change the words for `demo-home`, unless `THERAPIST_PASSCODE` is set. A real deployment needs a therapist sign-in plus per-home membership, so each therapist sees and changes only the homes they work with.
- The rate limit lives in memory, per server instance. That is enough to stop a runaway script on a demo, but it is no defence against a determined attacker.
- Days follow the viewer's own calendar on the page and in the MCP server. `set-targets` falls back to the UTC date when no day is sent.
- The voice bridge needs the Web Speech API, which means Chrome or Edge. The browser vendor's speech service processes that audio, not Whatsit.
- The attempt list shows the 60 most recent stored attempts plus everything that arrives live while the page is open.
- The live channel `home:demo-home` is a public Realtime broadcast channel, so anyone with the publishable key can send messages on it. Whatsit treats a `targets` broadcast only as a nudge: the page and the Lens re-read the words from the `targets` table, which only the server can write, so a forged broadcast can't change the words. Live `attempt` and `transcript` messages can still be spoofed on the demo channel. A real deployment would use private channels with Realtime authorization tied to the therapist's and the household's sign-in.
