# Companella integration

The Companella score-import beta: a native osu! companion app sends completed
osu!stable and osu!lazer mania plays to Mania Tracker over an authenticated HTTPS API. The owner
of the account sees them on `/companella`; plays that pass every check also
show on the tracker and on the player's profile Recent tab (see "Privacy").

**Status: off by default.** `COMPANELLA_MODE` is `disabled` unless a deployment
sets it, and nothing in this integration affects snipes, packs, goals or any
official projection, with one exception: an import's key-press timing can stand
in for the accuracy estimate of the official play osu! delivered for the same
run (see "Timing for official plays"). Checked imports also count toward
every player's skill ratings (MSD, patterns and Dan) through a saved merge
(see "Skill credit for regular players"), rank on a
map's Scores board beside osu! plays (see "Map Scores boards"), and count on
the profile's Activity tab (see "Activity"). Simulated pp remains limited to accounts
osu! turned away (see "Simulated pp for restricted players"); a public row
may show the play's own pp beside it. See
`companella-operations.md` for the rollout switch and
`companella-client-guide.md` for the client contract.

This file is the maintained reference for how it works. It does not describe the
Companella app itself, which is a separate project.

## What it is not

- Not anti-cheat. A complete replay is an editable file, and input simulation is
  indistinguishable from play. Nothing here proves a human set a score.
- Not identity verification. An installation credential proves possession of a
  signing key, and nothing about the machine or the person holding it.
- Not an osu! result. Imported plays are marked `client_submitted` for life.
- Not a generic OAuth provider. Two fixed client ids, no dynamic registration,
  no secret issued to anyone.

## Shape

```
Companella / reference client
    |  HTTPS, DPoP token + a fresh proof per request
    v
frontend  /api/integrations/companella/v1/*        (src/routes/api/integrations/…)
    |  narrow proxy: bridge token + the client's credentials in their own headers
    v
backend   /api/integrations/companella/native/*    (http/routes/companella.ts)
          /api/integrations/companella/v1/*        (same handlers, called directly on the API host)
    +-- SQLite: installations, grants, credentials, submissions, scores, previews
    +-- private R2 prefix: replays (and charts stored before the move below)
    +-- .osu artifacts database: chart bytes (chart-bytes.ts)
    +-- the ordinary job queue: one submission per job, one lane
    |
    v
frontend  /companella  (owner-scoped server functions -> …/manage/*)
```

The native API is also served on the API host itself, at the public `v1`
paths, so a client calling it there does not depend on the frontend being up.
`COMPANELLA_API_ORIGIN` (falling back to `LIVE_PUBLIC_ORIGIN`) names that
host; `/capabilities` reports it as `api_base_url`, null while it is unset. The
handlers are the same ones `native/*` runs: the credentials come from the
standard `Authorization` and `DPoP` headers instead of the proxy's, the proof's
`htu` must name the API host instead of the site (a proof signed for one host
is refused on the other), and the country is the edge's own `CF-IPCountry`
under `TRUST_PROXY_HEADERS`. Nothing the proxy builds is read from outside:
`x-companella-*` headers on a direct request are ignored, and `manage/*` stays
behind the bridge. It is routed ahead of the per-IP page budget on its own
per-IP bucket (`COMPANELLA_NATIVE_RATE_PER_MINUTE`, default 600), with the
per-account windows as the real throttle, and keeps the proxy's error
discipline: an unexpected failure answers the envelope's `internal_error` (or
OAuth's `server_error`), never the exception's text.

The two backend surfaces are disjoint. `native/*` needs the bridge token AND a
valid DPoP access token with a fresh proof; `manage/*` needs the bridge token
AND an actor the site derived from its own session cookie. A generic route that
accepted either is how a write-as-any-user path gets built, so there isn't one.
The one admin action, the review decision on a held play, is a third route
again: `POST /api/admin/companella/review` answers to the admin token alone and
reads no actor (see `companella-operations.md`). Nothing on `manage/*` treats
the admin token as a way past the allowlist.

The actor's name travels percent-encoded in `x-companella-actor-name`, cut to
60 code points before encoding. The backend decodes it once; a value that does
not decode, or carries control characters, is `400 invalid_actor`. Usernames
are stored decoded. Rows written before 2026-09-22 may still hold the encoded
form (`Some%20Player`); approving the same key again rewrites the
installation's name.

## Modules

Backend, all under `backend/src/integrations/companella/`:

| Module | Responsibility |
|---|---|
| `config.ts` | The whole configuration block, read once at boot. Fails closed. |
| `schema.ts` | Additive DDL, called from `db.ts`'s migration pass. |
| `protocol.ts` | Wire types, manifest validation, error envelope. |
| `proof.ts` | RFC 9449 proof checking and RFC 7638 thumbprints, on Node WebCrypto. |
| `credentials.ts` | Opaque hashed credentials; the durable proof-replay store. |
| `authorization.ts` | Redirect rules, consent, one-time codes, PKCE, token issue. |
| `installations.ts` | The rows behind the page, plus rename / revoke. |
| `storage.ts` | R2 (production) and a local-disk adapter (never in production). |
| `chart-bytes.ts` | Chart bytes in the .osu artifacts database (`companella_chart_files`), the object store as fallback, and the job that moves older charts over. |
| `artifacts.ts` | Staged/committed object registry. An object stays while something points at it; the rest is collected. |
| `charts.ts` | Exact chart bytes, parsed facts, shared-pool consent. |
| `chart-matching.ts` | Read-only relationship lookup and the directional rate. |
| `lzma.ts`, `replay-file.ts` | Bounded LZMA1 and `.osr` parsing. |
| `validation.ts` | Identity, completion and the mod capability matrix. |
| `replay-timing.ts` | Judges the replay's key presses: the Wife3 goals the rating runs at, and the header check. |
| `admin-accounts.ts` | The admin list behind the Players tab on `/admin/bridgers`: every account that has used Companella, and one account's plays. |
| `usage.ts` | Aggregate usage of the Companella app alone (its own client id, never Hashi or the test client) behind `GET /api/admin/companella/usage`, for `/companella/usage`. Names no player. |
| `account-blocks.ts` | The admin block: an account caught cheating stops connecting and sending plays, and its connections are revoked. |
| `skill-overlay.ts` | Public skill ratings (MSD, patterns, Dan) for active osu! accounts: checked imports combined with retained official evidence at read time. |
| `skill-merge-store.ts` | How the saved merge is stored: the imports' overlay over the official pool, rebuilt on read. |
| `slim-storage.ts` | The maintenance pass's rewrites of older rows into their smaller form (merges, accepted submissions, analyses, previews). |
| `local-charts.ts`, `local-chart-id.ts` | Imports on charts osu! does not have: the eligibility rule, the 1.0x chart analysis job, per-player families, and the map card behind `GET /api/companella/local-charts/<id>`. |
| `map-board.ts` | The imports on one map's own file for its Scores board, and the map a chart md5 is the current file of. |
| `poll-hold.ts` | Holds a player's recent-score polls while Hashi's presence is live, and polls once when it ends. |
| `official-timing.ts` | Stores an import's timing for the official play osu! delivers for the same run, and pairs and clamps it for the skill compute. |
| `replay-import.ts` | Admin replay imports: a player's `.osr` files dropped on `/admin/bridgers?tab=import`, staged as ordinary submissions and fed to the lane a few at a time (see "Admin replay imports"). |
| `manual-scores.ts` | Plays an admin enters by hand on `/admin/players?tab=add`, with no replay: staged as submissions the ordinary job rates (see "Admin manual entries"). |
| `bancho-py.ts` | Plays from a private server that runs bancho.py, in "Add a missing score": the account link, the rate-limited API client, the cached play lists, and staging a play as a manual entry. One `BanchoPyServer` per server, told apart by a spec. |
| `mamestagram.ts` | Mamestagram as a `BanchoPyServer`, under its own names (see "Mamestagram plays"). |
| `ppysb.ts` | ppy.sb as a `BanchoPyServer` (see "ppy.sb plays"). |
| `torii.ts` | Torii plays in "Add a missing score", the same way (see "Torii plays"). |
| `private-server-client.ts` | The rate limiter both servers' clients share. |
| `analysis.ts` | Per-play MSD / SSR / LN / chart-dan through the existing engines. |
| `preview.ts` | The experimental aggregate, and its deduplication. |
| `process.ts` | The job body: validate, store, match, analyze, recompute. |
| `security-events.ts` | What the server observed. Not a cheating score. |
| `lifecycle.ts` | One self-chaining maintenance job: retention, recovery, object collection. |
| `public-profile.ts` | The imports of an account osu! turned away, for its public profile. |
| `public-feed.ts` | Every account's checked imports as tracker and profile Recent rows, merged at read time. |
| `presence.ts` | Live presence: what a connected player is doing in osu! right now, in memory only. |

The replay judge itself is shared with the replay viewer: one copy under
`backend/src/replay-judge/`, reached from the frontend as `#replay-judge/*`
(see the root `AGENTS.md`).

Frontend: `src/lib/companella-integration/` (proxy, server functions, browser
test client), `src/components/companella/`, `src/routes/companella*.tsx`,
`src/routes/api/integrations/companella/v1/*`, `src/routes/api/companella/*`.
`/companella/docs` (`src/routes/companella_.docs.tsx`) is the public page sent
to client authors, with the spec and the reference client served beside it.
`/companella/usage` (`src/routes/companella_.usage.tsx`) shows that usage to the
site admins and Companella's developer, whose osu! id is listed in
`src/lib/companella-usage.ts`; the server function re-checks the signed-in id on
any host and everyone else gets a 404.

## Connecting an installation

Authorization code + PKCE S256 + DPoP key binding, with an external browser and
a loopback redirect (RFC 8252).

1. The client creates a P-256 key, binds a loopback listener on an ephemeral
   port, and opens `/companella/authorize` with `client_id`, `redirect_uri`,
   `state`, `code_challenge`, `code_challenge_method=S256`, `scope` and
   `dpop_jkt`, plus an optional `app_name`. The consent screen names the app
   from `app_name` as sent (stored on the request, printable, 40 characters at
   most) and says "An external application" without one; nothing is looked up
   from the client id.
2. An unauthenticated browser goes through the ordinary osu! login first, with
   a `next` that points back at the same URL and keeps the OAuth query
   (normalized to a path on this site). Only then does the page validate the
   parameters and open a short-lived request row: `manage/authorize/request`
   needs a signed-in actor (`401 no_actor`), current beta membership (`403
   account_not_allowed`) and at most 10 requests per account per minute (`429
   rate_limited`, `Retry-After: 60`). A failure to open the request is shown
   as what it is (signed out, not in the beta, bad parameters) rather than as
   an expired request.
3. The consent screen names the osu! account and the client, takes an
   installation name, and takes the two consents separately: importing scores,
   and contributing chart files to the shared pool.
4. Approval is a same-origin POST carrying the consent token minted with the
   request. A GET, a page load, or an existing session can never approve.
5. The backend records consent and issues a one-time code bound to the account,
   request, client, redirect, scopes, PKCE challenge, environment and key
   thumbprint.
6. The browser redirects to the loopback callback with `code` and `state`. No
   token is ever in a URL.
7. The client exchanges the code with its verifier and a fresh proof. The code
   is consumed by a conditional UPDATE, so a duplicate exchange is a losing race
   rather than a second installation. An account taken off the allowlist
   between approval and exchange gets `invalid_grant` with an
   `error_description`.

Reconnecting an already-approved key reuses its row (partial unique index on
`environment, user_id, key_thumbprint` where active), so a reinstall does not
leave a graveyard, and refreshes the stored username. Two different keys on one
account are two installations, like a second PC.

Lifetimes: consent request 10 minutes, code 2 minutes, access token 5 minutes,
refresh 30 days idle with no absolute cap, so a client that refreshes at least
once a month stays connected. Refresh credentials are
sender-constrained and **not** rotated: RFC 9700 allows either, and doing both
means a lost response burns a credential the client never received. The refresh
grant mints a new access token only and echoes the refresh credential the
client sent. An account that has left the beta gets `400 invalid_grant` ("This
account is not in the beta.") from refresh; its refresh credential stays valid,
so re-admitting it needs no new approval.

The token endpoint writes nothing for a proof over a made-up grant: the proof's
`jti` is recorded only once the code or refresh credential in the body is found
and bound to the proof's key, and (for a code) after the key and PKCE checks
but before the code is spent. A replayed proof over a real grant is
`invalid_dpop_proof` and does not spend the code.

Nonces at the OAuth endpoints: `/oauth/token` and `/oauth/revoke` answer a
missing (when required), expired or foreign nonce, or an out-of-window `iat`
(a client clock that is off), with `400 use_dpop_nonce`,
`WWW-Authenticate: DPoP error="use_dpop_nonce"` and a fresh `DPoP-Nonce`
(RFC 9449 section 8), even while `COMPANELLA_REQUIRE_PROOF_NONCE` is off. A
server with no nonce secret answers `invalid_dpop_proof` instead, since asking
for a nonce it cannot issue would loop the client. Revocation needs a proof
signed by the key the token is bound to, on the same nonce terms. A valid
nonce replaces the `iat` window as the freshness bound, so used proof ids are
kept for the longer of that window and the nonce lifetime.

## Submitting a play

Metadata first, files second, completion third.

`POST /submissions` reserves an idempotent submission from a manifest carrying
only digests and lengths. Identity-setting fields (`user_id`, `username`,
`accuracy`, `msd`, `beatmap_id`, `mods`, …) are **rejected**, not ignored: a
field we would have to distrust is better refused than silently accepted.

`game_client` is `stable` or `lazer`. It only names what the client is about
to send: processing reads the game from the replay's version field, and a
manifest that names the other one is rejected (`game_client_mismatch`). `etterna`
is the third (see "Etterna plays"): its replay is a stable-format file, so
only the manifest can say Etterna.

The response says which assets the server still needs. `needs_beatmap: false`
is answered only when the exact bytes are verified to exist and are reusable by
this account, with the stored chart's sha256, md5 and length all equal to the
manifest's. A metadata row, a matching family, or a beatmap id is not a file.
The receipt read, an asset `PUT` and completion re-check the same way, so a
chart that arrived since the reservation is no longer asked for. None of this
calls osu!.

Concurrent reservations under one idempotency key return the one stored row
(`created: false` for the others). A quota or incomplete-cap refusal first
re-reads the key, so a retry that lost the race gets the receipt instead of a
`429`. Reservations in `awaiting_assets` whose `expires_at` has passed no longer
count toward the incomplete cap.

`PUT …/replay` and `PUT …/beatmap` take raw bytes. No base64, no gzip, no line
ending or BOM rewriting: the digests were taken over exactly these bytes, and
the `.osr` header's MD5 is over the chart's original bytes.

`PUT …/{replay|beatmap|replay-v2}/parts/{offset}` takes the same bytes in pieces of up
to 16 KiB, for clients on networks that stall a connection after its first
~16 KB. Pieces wait in `companella_upload_parts` keyed by offset (resend
replaces, overlap is fine, at most twice the declared length is held). Once
they cover the file from 0 it goes through `putSubmissionReplay` /
`putSubmissionBeatmap` like a whole upload, and the pieces are dropped unless
that answer was a quota refusal. The expiry sweep drops pieces of submissions
no longer awaiting assets.

`POST …/complete` first checks that the replay and the chart are still there:
the registry rows must be committed, the chart's md5 and length must match the
manifest, and a HEAD on each object must find it (a storage error other than
"not found" answers 5xx and changes nothing). A missing one sets
`needs_replay` / `needs_beatmap` back to true and answers
`409 assets_missing`, so the client sends it again. Then it transitions the row
durably and enqueues. If the enqueue is lost to a crash the row stays `queued`
with `enqueued = 0`, and the maintenance sweep picks it up. A completion never
means "analyzed". A repeat completion returns the receipt as it stands and only
enqueues where that helps: a `deferred` submission runs its retry now, and a
`queued` one whose enqueue was lost is enqueued again. It leaves a submission
that is `validating` or `analyzing` alone, `updated_at` included, so a client
repeating it cannot keep pushing back the stalled-run sweep.

Three separate deduplications:

1. **Delivery**: same owner + idempotency key + manifest returns the same
   submission. A conflicting manifest under one key is `409`.
2. **Same play**: a versioned fingerprint over parsed score facts and the
   canonicalised input timeline, enforced by a partial unique index. Its
   limitation is the mirror image (two genuinely different plays sharing every
   fact would collide), which is why it gates credit and never deletes data.
   The replay's own stored hash is untrusted metadata and is not used.
3. **Rating evidence**: see the preview section.

### Processing retries

A run that fails on something a later run might not repeat (storage, the calc
workers, the database) sets the receipt to `deferred` with
`processing_deferred` ("Processing hit a temporary problem and will be
retried.") and rethrows, so the job queue retries it after 1, 2, 4, 8 and 16
minutes. The error itself goes only to the `companella_submission_failed` log
line, never to the receipt. The sixth attempt
(`COMPANELLA_PROCESS_MAX_ATTEMPTS`) settles it: `rejected` with
`processing_failed` ("Processing kept failing, so this play was not imported.")
and any score it inserted is withdrawn. A calculator outage
(`failed_retryable`) is retried the same way; on the last attempt the play is
kept, unrated as `analysis_failed`. `/companella` re-reads deferred rows every
30 seconds rather than at the 4-second pace of rows still moving.

Every re-run (restart, lost lease, retry, lookup continuation) resumes from the
submission's own score: `insertLocalScore` hands it back instead of calling it a
duplicate, timing and analysis rows are upserts on the score id, and per-score
security events are recorded once (their detail carries `localScoreId`). Each
stage re-checks the installation and the score before it commits, and every
state change is conditional on the row still being in flight, so a revoked
installation's submission ends `rejected` with `installation_revoked` (its score
withdrawn) and a score the owner deleted mid-run is never written back.

A withdrawal (`processing_failed` or `installation_revoked`) settles the receipt
first and removes the score only if the receipt now says so: a second run that
accepted the play first (after a lost lease, the reclaimed run and the original
can overlap) keeps its score. The owner's preview is then recomputed, because
another import's recompute may already have counted the score. If the delete
fails, the job fails too, and the next run finds the rejected receipt and
finishes the withdrawal.

The maintenance sweep re-queues a `queued`, `deferred`, `validating` or
`analyzing` submission nobody has touched for an hour, which covers a job
cleared from the admin page, including one that failed before its first
transition and so left the row `queued`.

## Validation

`process.ts` runs as a queued job, never on the request path.

- Raw replay bytes match the manifest's length and SHA-256.
- The stored chart's MD5 equals the manifest's (`beatmap_checksum_mismatch`
  otherwise), and the `.osr` header's beatmap MD5 matches the manifest and the
  **raw bytes** of the stored chart.
- Header strings are capped before they are decoded: player name 64 bytes,
  beatmap and replay checksums 32 characters of hex, life bar graph 1 MiB. Over
  a limit is `replay_header_too_long` ("This replay's player name is too
  long."); a checksum that is not hex is `replay_malformed`.
- Ruleset is mania; the chart is native mania and parses.
- A client's play was made at most 72 hours before its submission was reserved
  (`MAX_REPLAY_AGE_MS`), by the replay's own timestamp; older, or with no date,
  is `replay_too_old`. Site-made installations (`ADMIN_CLIENT_IDS`) are exempt.
- LZMA output is bounded three times: declared dictionary size, declared output
  size, and the actual emitted byte count. The frame budget is spent on the
  declared size *before* decoding, because the decode allocates per frame.
- Large integers (online score id, timestamp ticks) stay `bigint` / decimal
  strings. A JS number would round a stable score id.
- The replay's version field says which game wrote it: 30000000 and up is
  osu!lazer. A lazer replay carries its score details after the frames, as
  LZMA-compressed JSON, and the mods are read from there, since the header's
  bitmask has no bit for most lazer mods and no room for a custom speed. The
  block is capped at 64 KiB compressed and 256 KiB decoded, 32 mods, 16
  settings per mod; a lazer replay without a readable one is
  `replay_malformed`. The file's game has to be the one the manifest named.

Then three separate verdicts, none of which is "verified":

| Verdict | Values |
|---|---|
| Identity | `name_matches_account`, `name_mismatch`, `identity_unresolved` |
| Completion | `consistent_with_completed_play`, `incomplete`, `unknown` |
| Analysis | `supported`, `unsupported`, `pending`, `failed_retryable` |

Completion is the judgement total against the chart's object count: stable
awards one judgement per mania object, holds included. Under ScoreV2 a hold is
judged at its head and again at its tail, so the expected total is notes plus
holds there, and osu!lazer always judges that way. A count *above* the expected
total is `unknown`, not a pass.

Identity compares the replay's player name to the account's, through a
conservative normalization (case folding plus osu!'s space/underscore
equivalence), and is recorded only. It holds nothing and leaves nothing out of
the preview or a restricted player's public plays: a play from an offline or
private-server client carries that client's name, and the name is one editable
header string, so it proved nothing about who played. The original header is
kept rather than rewritten to the token owner. The comparison reads the cached
`users` row, never an osu! API call per upload.

Mods:

| Class | Mods | Outcome |
|---|---|---|
| Rejected | AT, CN, RX, AP, TP | submission refused (`automated_play_mods`) |
| Contradictory | DT or NC with HT, EZ with HR, NF with SD or PF, HD with FI, two key mods | submission refused (`contradictory_mods`): stable cannot produce them, so the header was edited |
| Stored unrated | RD, key conversion, CO, unknown bits | accepted, explicit reason |
| Supported | NF, EZ, HD, HR, SD, PF, DT, NC, HT, FL, FI, MR, V2, TD, SO | analyzed; the judge flips a Mirror play's columns back, and its ratings read the original chart as the official pipeline's do |

An unrecognised bit is never read as NoMod. Playback rate and hit windows come
from the header mods, and `replay-rate.ts` checks that rate against the frames
(see "The key presses").

osu!lazer mods, in lazer's own acronyms (`classifyLazerMods`):

| Class | Mods | Outcome |
|---|---|---|
| Rejected | AT, CN | submission refused (`automated_play_mods`) |
| Contradictory | two of DT, NC, HT, DC; EZ with HR; NF with SD or PF; SD with PF; HD with FI; one mod twice; two key mods | submission refused (`contradictory_mods`) |
| Stored unrated | RD, DS, a key mod other than the chart's own, HO, NR, IN, DA, WU, WD, AS, any other acronym, a speed outside the rate mod's slider | accepted, explicit reason |
| Supported | NF, EZ, HD, HR, SD, PF, DT, NC, HT, DC, FL, FI, CO (Cover), MR, CL, CS, AC, MU | analyzed |

A lazer rate mod is rated at the speed it was set to (`speed_change`, 1.01 to
2.0 for DT and NC, 0.5 to 0.99 for HT and DC, rounded to 0.01), else its
default. A lazer play is stored with `game_client = 'lazer'` and is shown on
lazer's accuracy and grade; the public feed gives its row no legacy total,
which is how the site tells a lazer row from a stable one.

`mods_json` keeps the acronyms; `lazer_mods_json` keeps lazer's mods with
their settings as the replay carries them. The feed puts Difficulty Adjust's
settings back on its mod, which is how a practice-chart credential reads the
OD a DA play was set to. Lazer rows stored before the column get it back from
their replay in the maintenance pass (`fillLazerModSettings`, DA rows only).

Only 4K to 10K is judged and rated (`isImportRatedKeyCount`). 11K and wider are
stored unrated as `keymode_unsupported`, without judging, a timing row or a
header review.

### The key presses

The header's six judgement counts are editable numbers, and they depend on the
OD written in the chart file, which is editable too. So nothing is rated from
them. `replay-timing.ts` decodes the frames the way the replay viewer does and
runs the shared judge over them, which pairs every press with its note. Each
note is then scored on Etterna's Wife3 curve from how many real milliseconds it
was off (a press osu! judged a miss still scores its offset when it is under
Wife3's 180 ms, as in Etterna; only a note nobody pressed scores the full
-2.75), giving the two targets the count calibration was fitted to
(`docs/wife-calibration.md`): press/hold Wife3 (taps and heads, minus 2.25 per
failed hold) and LN action Wife3. `goalsFromMeasuredWife` applies the same caps
and 0.8 floor as `calibrateScoreForMsd`. A play whose presses cannot be judged
is not rated; it never falls back to the header.

A lazer replay is judged by lazer's rules: its own windows (stable's under
Classic), scaled by the rate so they stay the same in real time, and a hold's
head and tail judged apart. Wife3 reads the same real milliseconds either way.

The judge reproduces stable's judgements very closely but not exactly, so a
disagreement never rejects a play. It goes to review (`quarantined`, plus a
`judgements_disagree_with_inputs` security event) when the header's accuracy
and the judge's differ by at least 1 percentage point *and* 3 judgements' worth,
in either direction: a header worse than its own inputs means the inputs were
edited. The header's counts stay what is displayed, since they are what the
player saw.

The threshold came from the audit cache: 7,156 stable replays up to 10K never
differed from their headers by more than 0.62 points (p99.9 0.40), and the
backend path flagged none of 6,137 of them (2026-09-22, script in
`local-notes/companella-timing-check/`). 18K replays all read as misses in the
judge, which is one reason only 4K to 10K is judged at all. On 39 osu!lazer
replays (4K and 7K, clients 2025.710 to 2026.804, speeds 1.0x to 1.5x) the
largest gap was 0.034 points, and the measured press goal sat a median 0.002
above the count estimate for the same play (2026-10-01, scripts in
`local-notes/companella-lazer/`).

Presses that hit nothing are not checked. An early press inside a note's miss
window misses it, in the game and in the judge alike, so a replay that mashes
every key reads as misses (and a header claiming otherwise goes to review as
above), while tapping along in a break costs nothing in either.

The playback rate comes from the header's mods, so a NoMod replay with the DT
bit set would be judged with its offsets divided by 1.5 and rated at 1.5x.
`replay-rate.ts` reads the real rate from the frames instead. Stable writes a
frame on every key change plus idle frames on a 60 Hz real-time clock that
catches up rather than resetting, and frame times are song time, so the idle
gaps average 16.67 ms x the real rate: 25 under DT, 12.5 under HT. The check
pools gaps with no key held between the first and last key change into 2 s
windows (3 to 100 ms, gaps under 0.3 of a window's median dropped as split
ticks, at least 12 per window, at least 5 windows) and takes the median of the
window means. Measured over claimed rate:

| Verdict | When | NoMod claim | DT/NC claim | HT claim |
|---|---|---|---|---|
| `claimed_rate_too_high` | below 0.80, or 2+ windows and a third of them below it | flagged | flagged | flagged |
| `inconclusive_low` | 0.80 to 0.90 | flagged | flagged | - |
| `too_few_windows` | fewer than 5 windows, and the held-key fallback does not confirm | flagged | flagged | - |
| `frame_locked` | the 5th percentile gap is 0.85 of the clock or more: a game at or below 60 fps, whose clock reads its frame rate | - | flagged | - |
| `consistent` | 0.90 to 1.10 | - | - | - |
| `claimed_rate_too_low`, `inconclusive_high` | above 1.10 | - | flagged | - |

A claim slower than the real rate gains nothing, so HT is never flagged. When too few released gaps exist (dense or
hold-heavy charts), gaps with one unchanged key state are tried instead; key
repeat makes those read fast, so they may confirm a claim and never count
against one.

A flag holds nothing back: the play keeps its review state and counts like any
other. The verdict is stored on the timing row as `rate_check_json` (with
`suspicious`), the owner's copy of the timing leaves it out, and no security
event is written, so the player never sees it. Each flag logs
`companella_rate_suspicious`, and `/admin/bridgers?tab=flags` lists flagged plays
(backend `GET /api/admin/companella/rate-flags`, admin token) with Exclude and
Restore actions that go through the review route. Player names open their
moderation details in the Players tab.

Measured 2026-09-22 on 7,514 cached stable replays (6,183 NoMod, 758 DT/NC,
573 HT, clients from 2015 to 2026) and re-checked by a second, independent
implementation over 1.8M cut segments of 10 s to 2 min. No honest replay read
slower than its claim. Every NoMod replay relabelled DT, and every HT replay
relabelled NoMod or DT, was flagged. Honest plays flagged: 21 of 6,176 NoMod (17
unreadable, 4 steadily at 0.85, which looks like a slowed game clock), 44 of
757 DT/NC (41 unreadable, 3 frame-locked), none of 573 HT (scripts in
`local-notes/companella-anticheat-check/rate/`). It is a tripwire, not proof:
respacing the idle frames defeats it.

osu!lazer records on the same clock, each gap rounded to a whole millisecond,
so the same check reads a lazer replay against the speed its rate mod was set
to. The 39 lazer replays above (30 at 1.0x, 9 between 1.05x and 1.5x) all read
`consistent`, at 1.02 to 1.04 of the claim. A lazer speed moves in steps of
0.01, and a claim within 10% of the real rate reads as consistent. Rows
checked before 2026-10-01 carry `not_stable` for a lazer header, which the
check did not read then.

### Etterna plays

Hashi sends Etterna plays as Etterna plays (`game_client: "etterna"`), not as
osu! ones. The chart is an `.osu` Hashi converts from the Etterna chart (notes
at Etterna's times, rolls as holds, OD 8 as a placeholder, and the mines in
an `[EtternaMines]` section of `time,column` lines that osu! and the site's
other parsers skip), stored as a local chart. The replay is a stable-format `.osr` built from
Etterna's input log, frames in chart time, mirror undone, header counts
Etterna's judgements at the played judge (W1 to W5 in geki, 300, katu, 100,
50). Shuffle and other note-changing mods are never sent.

- **Manifest.** The `etterna` block is required on an Etterna manifest and
  refused on any other (`invalid_etterna_block`): `rate` (0.05 steps, 0.7 to
  3.0; an `.osr` can only say DT or HT), `chart_key`, `score_key`, `wife`,
  `judge` (1 to 9), `holds`, `mines_hit`, `etterna_version`. Its rate,
  score key and mines hit join the idempotency hash; other manifests keep
  their old form. The header's mod bits must be empty or the chart's own key
  mod (`etterna_header_mods`), and a lazer-format file is
  `game_client_mismatch`. Presence and live spectating stay osu!-only.
- **Etterna's replay file.** `etterna.replay_v2` (gzip, base64, up to
  2,000,000 characters) is Etterna's per-note record of the play. A long
  play's string outgrows the 16 KB manifest, so the reserve route reads an
  Etterna body up to that string plus `COMPANELLA_MAX_JSON_BYTES` for the rest
  (the site proxy carries 2 MiB + 64 KiB on reserve), for the clients that
  send it inline. Newer clients name it as `etterna.replay_v2_file: { sha256,
  byte_length }` (capability `etterna.replay_v2_upload`, at most 1.5 MB, never
  with the inline string) and upload the gzip bytes to `…/replay-v2`, whole or
  in parts. `needs_replay_v2` is read off the manifest, not a column: the
  verified bytes are written back into `manifest_json` as `replay_v2`, so
  processing reads both forms the same way and the idempotency hash does not
  change.
- **Judge** (`etterna-judge.ts`, following Etterna's `Player::Step`). A
  press takes the nearer of the closest unjudged note or mine before it and
  after it in its column: the later on a tie, never a mine already passed,
  and "before" measured from the press rounded to its row (1/48 beat). It
  does nothing when that target is out of reach (180 ms for a note, 75 ms for
  a mine), so a press on a mine is not used on the notes around it. W1 to W4
  are J4's 22.5/45/90/135 ms times the judge's scale (J1 1.5 to J9 0.2),
  capped at 180; anything else inside 180 ms is a W5 at every judge; all in
  real time. A mine is hit by a press within 75 ms or by a key held as it
  passes. While a hold in the column runs (head passed, tail not yet), a
  press judges a tap only within 135 ms of it. A hold's head is a tap and its tail is not judged: it is let go
  after 250 ms up (real time, not scaled), and missed with its head. Wife3
  per head, -4.5 per hold let go or missed, -7 per mine hit, over 2 a note.
  A chart without the mines section is judged without mines and takes
  `mines_hit` as sent. Etterna picks the note at the moment it processed the
  press, a millisecond or so after it, so a press within about a millisecond
  of halfway between two targets can go the other way (on the first real
  plays: 85.30 vs Etterna's 85.262, 98.185 vs 98.1855, 94.644 vs 94.645). Presses pair at
  the played judge; the rating reads the J4 re-score, as Etterna's
  SSRNormPercent does, and the site shows Wife3 at the played judge. The
  header-vs-frames review check compares the header with the played-judge
  counts. The sent `wife`, `holds` and `mines_hit` are stored, and only `mines_hit` is ever used (as above); a Wife3 gap
  over 0.5 points is logged (`companella_etterna_wife_disagrees`).
- **Stored.** `game_client = 'etterna'`, `runtime_rate` from the manifest.
  The osu! count and accuracy columns hold the same presses judged by osu!
  stable at OD 8 (`ETTERNA_OSU_OD`, whatever the file says), so the dan bars
  and Prism read an Etterna play in osu!'s currency: J4's windows are wider
  than OD 8's and its own counts would read high. `etterna_json` keeps Wife3
  (J4 and played judge), the judge, Etterna's counts, holds, mines, keys and
  what Etterna sent. The timing row's press target is the J4 Wife3, so the
  re-rate reads it as for any import.
- **Not read.** No idle-frame rate check (Etterna's log has no 60 Hz clock), no
  pp, no official timing pairing, no Map Scores board. Etterna plays count
  toward dan and skill ratings like other imports.

## Timing for official plays

The one place an import reaches an official rating. A Bancho play's skill
ratings normally run at an accuracy estimated from its six counts
(`calibrateScoreForMsd`). When the player also sent that run through
Companella, the replay's measured timing stands in for the estimate; osu!
still decides that the play exists and counts.

- **What is stored.** After an import is accepted, `process.ts` writes a
  `companella_official_timing` row when the chart is the exact file of an
  official map (`resolveExactBeatmap`), the review state is clear, the mods are
  supported, completion is `consistent_with_completed_play`, the client is
  native and the replay is a stable one. It holds the header's six counts, mods, total, play time, online
  score id and the two measured targets, then queues the owner's debounced
  skill recompute (`enqueuePlayerSkillsAfterSession`).
- **Which targets.** `countPressTarget` / `countLnTarget` from
  `measureReplayTiming`: the calibration's own replay targets, with every head
  osu! judged a miss scored as missed. The Etterna reading imports are rated at
  (`pressTarget`) credits those presses and sat about 0.2 pp above the estimate
  on the same replays; the count reading's bias is under 0.05 pp.
- **Pairing.** `compute_player_skills` reads the owner's rows
  (`readOfficialTimingClaims`, empty while the mode is off or the beta does not
  admit the account) and pairs a stable score with a row on the same beatmap,
  speed and window mods (DT/NC, HT, EZ, HR, V2) and all six counts, plus either
  the replay's online score id or the same total dated within 5 minutes. Either
  may arrive first. Invert, DA and lazer scores never pair.
- **The band.** The measured goals are clamped to the estimate plus or minus
  0.01 (press/hold) and 0.02 (LN axis), and a play the estimate leaves at the
  calc floor stays there. Measured 2026-09-25 on 5,796 cached stable replays:
  press p99 0.89 pp and LN p99 1.87 pp where the judge reproduced the header
  exactly (1.75 / 4.31 pp over every replay). An edited replay gains the band
  at most. The play is stored with `replayTimed: true`.
- **Where it shows.** The profile Recent tab's osu! rows that a claim pairs
  with carry `companellaTimed: { app }` (`tagCompanellaTimedScores`, the same
  match), and draw the measuring app's mark like an import's row. Rows that
  arrive live carry it from the next load.
- **What removes it.** An owner delete leaves the row, so deleting the imports
  that measured low changes nothing. A withdrawal (`discardLocalScore`) drops
  it; a review hold (`setReviewState`, the restricted-pp removal) sets `held`
  and the review route queues a recompute; the account wipe deletes it.
  Timing writes read the import's current review state in the same SQL
  statement, so excluding a play during processing also excludes its timing
  when processing finishes. Restore can enable that stored timing later.

## Chart identity and rates

Exact bytes are the identity: SHA-256 over the original byte sequence, computed
before anything decodes text. MD5 is the compatibility reference from the
`.osr`. A copied `.osu` can carry a stale `BeatmapID`; it is shown as the
uploader's own metadata and never promotes anything into the official catalogue.

`chart-matching.ts` is read-only. It finds candidates from
`beatmap_chart_families` (topology first, then edge keys), reads their cached
bytes, and compares. It **never writes to that table**: an upload that appears
to bridge two official families reports `ambiguous` for a human, because merging
them would change the ratings of players who never touched this integration.

Directional convention, tested in both argument orders:

```
uploaded_time = reference_time × timeScale + timeOffsetMs
relativeRate  = 1 / timeScale
```

So a 1.2× edit of the reference has `timeScale ≈ 0.8333` and `relativeRate ≈
1.2`. A nonzero offset moves the chart in time and does not change the rate.

Three relationships are kept apart, because conflating them is how a rate edit
inherits someone else's calibration:

- `exact_file`: identical bytes.
- `strict_note_rate_copy`: every note and hold endpoint corresponds under one
  uniform transform.
- `padded_family`: the same chart with a few notes slipped in. Duplicate
  *evidence*, nothing more.

Gameplay settings (OD, BPM, SV, breaks) are reported as differences, never
folded into the relationship: identical notes can judge completely differently.
Scroll speed is compared as a whole timeline under the time transform (the
parser's multipliers are already relative to each file's main BPM, so a rate
copy keeps them and only moves their times); removing or flattening SVs does
not survive that. A fresh match also returns the original's OD. The rating
judges the replay at the higher of that and the file's own OD, so a copy with
easier windows keeps no more holds than the original would have and a copy with
harder windows is judged as it was played. That OD is not stored. A placed copy
with a higher OD is also held to its own OD on the dan OD floor, and one with a
lower OD credits no dan.

The lookup first compares every chart with the upload's exact note sequence
(`topology_key`); a strict match there settles it at once, since the upload is
that chart. Otherwise it walks the charts sharing either end (head/tail keys) in
one beatmap-id order, 60 per step. An exhausted step returns `deferred` with a
cursor and the best match so far, not `unmatched`, and the next step resumes
there. A run takes up to 4 steps, then queues a follow-up job
(`companella:<id>:match:<cursor>`) and leaves the submission `analyzing`. A
deferred step never overwrites a stored match; if a fresh lookup cannot finish,
the stored match is used, with its reference OD re-read from the reference
file. A stored negative answer (unmatched or ambiguous) is not reused that way:
the index may have gained the chart since, so the fresh lookup's progress
replaces it and the lookup runs to its own finish. A missing reference file is
skipped, which is why a negative result is never described as exhaustive.

Rows are keyed by `(chart_sha256, matcher_version)`, and the matcher is version
3 (exact note sequence first, then head/tail candidates in beatmap-id order,
with the cursor and best match carried on a deferred row). A version 2 row is
read only when it is a match: the relationship it found still holds, while a
version 2 deferred row's cursor means something else and its negative answers
are looked up again. A version 3 answer, once stored, is read before it.

The matcher also records the upload's rate against each family member it
compared and matched (`member_rates_json`, `memberRates` on the score detail's
`match`, by beatmap id). The family index keeps no per-member time scale, so
this is how the preview tells which official play is the same effective play.
A member the lookup never reached (a padded member past a strict match) is not
in it.

Baked rate and runtime speed stay separate:

| File | Replay mod | Analysis rate | Speed vs reference |
|---|---|---:|---:|
| Original | NM | 1.0 | 1.0 |
| Generated 1.2× | NM | 1.0 | 1.2 |
| Generated 1.2× | DT | 1.5 | 1.8 |
| Generated 1.2× | HT | 0.75 | 0.9 |

The analyzers always see the exact uploaded file at the play's runtime rate. The
baked rate is display and deduplication only; multiplying it into an
already-retimed file would rate a chart nobody played.

## Analysis and the experimental preview

The preview is computed and served (`GET .../manage/preview`) but no page shows
it: `/companella` dropped the panel on 2026-09-23.

`analysis.ts` drives the existing engines: `computeMsd` through `dan/msd.ts`
(which keeps MinaCalc serialized against the job lanes),
`classifyChartWithCompanella` + `leanClassification` for the chart verdict, and
`computePlaySsrValues` from `player-skills.ts` for the SSRs at the goal measured
from the key presses (see "The key presses"). Nothing is reimplemented and no
client-supplied rating is read.

Two deliberate departures from the official chart pipeline: no star rating is
supplied (there is no official SR for an unsubmitted file), and no title /
version / creator is supplied. On an official chart those come from osu!; here
the uploader writes them, and a chart rating must not be movable by editing a
metadata line.

The cache key carries the chart SHA-256, runtime rate, mods, ScoreV2 flag, the
calibrated goal and the analysis version (`LOCAL_ANALYSIS_VERSION`). A family
id alone would be wrong. It closes with the stamp the play was rated under
(`importCalcStamp`): the keymode's engine (MinaCalc pin or Prism), the vibro
rules' revision, the keymode's rate-vibro check version and every version in
`IMPORT_CALC_VERSIONS` (classifier, LN skill, LN tail pass, vibro sections,
jack demand). `tests/companella-calc-versions.test.ts` fails when a calc
version constant is in neither that list nor its exemptions.

Vibro is decided the way the official pass decides it for a chart with no pp
behind it (`rateVibroVerdictWithoutPpTrust`). A
non-4K chart flagged vibro at 1.0x is unrated `chart_vibro`. Where the official
pass checks the rate (4K, and other keymodes away from 1.0x), an excluded
result is unrated `rate_vibro`, an adjusted one lowers the goal and LN goal with
`conservativeVibroAccuracy`, and an unreadable chart is `vibro_check_failed`.
A goal left at or under the calc floor is `accuracy_below_calc_floor`.

When the stamp moves, `engine-rerate.ts` rates every import on an old stamp
again, in every keymode, as the official sweeps re-rate osu! plays: local
charts on an old engine first, then the plays, with the goals they got on
arrival (a replay import's stored key-press targets, an entered play's entry,
a 6K-8K replay import's judgement counts), then each player's merge. Plays a
mod or keymode keeps unrated stay as they are, and so does a replay import with
no stored timing. A change to the replay timing itself
(`REPLAY_TIMING_VERSION`) is not reached: that needs the replays judged again.
A 4K analysis takes about 0.2s, 6K-8K under 0.1s, so a full pass over the
imports runs for a few hours on the Companella lane behind new submissions.

`preview.ts` reads the player's stored official ratings and retained evidence
from `player_skill_ratings` and computes a second aggregate over the same
evidence plus every live local import (read in keyset pages, no cap), using the
exported `selectMsdRatingPlays` + `aggregateSsrs` + `SKILL_RATING_SKILLSETS`.
It writes only `companella_rating_previews`. Each computation reserves its
generation atomically before it starts (a first reservation writes a
placeholder that reads as "no preview yet"), and a store under an older
generation writes nothing, so a slow older computation cannot overwrite a newer
one. The preview is version 3.

Each import takes its own rating slot, `companella:<family>:<effective rate>`
(`StoredPlaySsr.ratingSlot`, never set on an official play), which ignores the
ScoreV2 flag, so one chart at one rate counts once. Imports carry the raw
family key official plays carry, so the two-per-family cap counts both
together.

Evidence deduplication uses a versioned effective-play key:

```
keyCount | familyIdentity | (relativeRate × runtimeRate, 3dp) | sv1|sv2 | std|inv
```

where `relativeRate` is the upload's rate against the lowest-id family member
it matched, so a baked 1.2× file played at NoMod collapses onto the original
played at 1.2×, while two genuinely adjacent rates stay distinct. An import is
`already_counted_officially` when an official play that counts (not
rating-excluded, Overall above 0) sits on one of the members it matched, at the
rate the import amounts to on that member, with a goal at least the import's.
A better import counts instead and the official play leaves the preview's
pool, as in the merged rating (`skill-overlay.ts` keeps one play per slot, the
highest goal). Dan-only evidence does not stand in for an import.

Only charts the index recognises count, rate copies and padded copies included,
the way official ratings only take ranked and loved maps: a chart built to be
overrated would otherwise be the easiest way to move the number. A recognised
copy whose scroll speed differs from its original is left out too, because MSD
cannot see scroll speed and an easier-to-read copy would rate the same.
Everything else is still analyzed and shown per play.

Every ineligible play is explained: `analysis_pending`, `analysis_failed`,
`analysis_unsupported`, `vibro_excluded`, `vibro_check_failed` (the vibro check
could not read the chart), `under_review`, `completion_unconfirmed`, `relationship_ambiguous`, `chart_match_pending`,
`chart_not_recognized`, `scroll_speed_changed`, `already_counted_officially`,
`duplicate_effective_play`. "Your import did not
move the number" and "your upload failed" are different things and the page says
which.

`ratingPolicy` is fixed at `experimental_only`. Widening it is an owner
decision, not a config flag someone can flip by accident.

## Privacy

Imports are owner-scoped, with two public read-time views.

Every account's imports that pass the checks show on the tracker and on the
profile Recent tab (`public-feed.ts`), marked with the Companella icon. The
Discord Recent plays feed posts the same listed imports of the players a
channel lists, read through the same query (`discord/recent-plays.ts`); when
osu!'s copy of a posted import arrives later (same player, map and total within
the twin window), that copy does not post again. A play
shows only when it is in this environment, not deleted, from the native client,
with a `clear` review, `consistent_with_completed_play`, and its submission
`accepted`, while the mode is on and the beta admits the account, and while the
owner is active (or has no `users` row) or gone on osu! per `accountGoneOnOsu`.
An admin deactivation or wipe hides them. An import whose `online_score_id`
equals one of the same user's `score_events` score ids is skipped, so a play
osu! also sent is listed once. The row is a lean tracker score with a stable
negative id derived from the import id and a `companella: { importId, replay, app }`
mark, where `app` is the sending installation's client id so the row shows that
app's icon (Companella or Hashi). It uses the official beatmap and set when the import's chart is the exact
official file (the priced beatmap id, else the same md5 match
`resolveExactBeatmap` makes), and otherwise a beatmap built from
`companella_local_charts` with id 0 and no link. Its stars and BPM are the
file's own, measured when the chart is stored (nomod star rating and main
BPM, so a 1.2x rate edit reads at 1.2x; charts stored earlier are filled by
the maintenance sweep). Its art is the covers of the official set the chart
matcher tied it to (a rate edit or other copy), else of the set the file
names in its own `BeatmapSetID` (osu!'s asset URLs either way, set still
unlinked); with neither, the profile shows the blurred generic header art,
its hue and framing picked per chart. The player comes from `users`,
else the installation's latest username; never the replay's player name. The
time is the play time clamped to the receipt time. The pp is the play's own
`companella_local_score_pp` value at the current pp version, shown for every
account; it enters no total except the restricted simulated pp. Tracker
snapshots merge these rows on read, new ones go out live as their own
`companella_score` SSE event, and profile recent sections carry them in
`imports`. A reconnecting browser's replay of those events runs the same
listing rules again, so a play or owner hidden since is not sent. A play osu!
also delivered is listed once, as the osu! row: matched by online score id
when the replay has one, else by player, official map and total score within
5 minutes (a stable replay saved locally carries no id; a lazer one carries
lazer's own id in its score details). The tracker applies
the same match to rows arriving live in either order. Nothing is written to `score_events`, a `live_event_log` score ref,
`users`, rosters or any official projection. A listed play whose chart is
exactly an official file has `replay: true` and a Watch button, since the
replay page charts it with osu!'s copy of the map; a rate edit or a chart
osu! does not have shows without one. When the play is listed as its osu!
row instead, that row's `companellaTimed` mark carries the `importId`, and
Watch opens the import where osu! kept no replay of its own.

An account osu! itself turned away also shows its imports on its public
profile, because nothing else can add a play to that page. That means
`isAccountGoneOnOsu`: inactive, and either restricted at sign-in
(`restricted_at`) or recorded missing from an osu! 404 lookup. An admin
deactivation on this site (`admin:` reasons) and the permanent wipe are this
site's own decisions, so those imports stay private.
`GET /api/integrations/companella/public/players/<id>` (`public-profile.ts`,
no bridge token) answers only for such an account that is also still admitted
by the beta allowlist, and only with plays that passed every check the preview
requires, read from the stored preview: completed, clear review, supported
analysis, a recognised chart. A weaker repeat of a counted play still shows;
it only lost the deduplication. It pages newest first until
it has up to 100 counted plays, and sends the play, its MSD/SSR and the
preview's per-keymode overall, never the replay, the chart bytes, the
installation, or any private explanation.

Beta membership gates starting a connection only: `authorize/request`,
`authorize/detail` and `authorize/approve`. An account taken off the allowlist
keeps everything else on `manage/*` over its own data (installations list,
rename, revoke, revoke-all, submissions, score detail, replay, chart, delete,
preview, security events), and `/companella` shows it that data under "This
account is not in the Companella beta." so it can revoke and delete. `GET
manage/installations` returns `{installations, allowed}` for that page. Its
native requests are refused with `403 account_not_allowed` and its refreshes
with `invalid_grant`. `manage/installations/clear-revoked` takes the owner's
revoked connections off that list (`cleared_at`); the rows stay, since imports
and security events still name them. `GET manage/submissions` carries each
stored play as `play`, the same row the profile's Recent tab draws
(`readOwnCompanellaScoreRows`), test and held imports included, so the page
lists them ten at a time with the profile's row and popup. Native `GET /me`
also returns `avatar_accent`, the site's colour for the player's avatar, or
null until it has been measured.

Replays live under `integrations/companella/<environment>/replays/<owner>/…` in
the private replay-cache bucket, behind unguessable content-addressed keys, and
are read through the owner-scoped `/api/companella/replay` route, which
authorizes before a byte moves and answers `404` for a foreign id (a `403`
would confirm the score exists). They never enter the public upload flow, the
community listing, or any shared cache, and the `companella_score` SSE event
carries the play, never the replay: every private response is `no-store`. A
play with `replay: true` above is also served publicly by
`GET /api/integrations/companella/public/replays/<id>`
(`readPublicCompanellaReplayKey`), checked fresh on each request, so a play
that is withdrawn, held or deleted closes at once.

## Map Scores boards

The map card's Scores tab (`features/map-scores.ts`, `/api/snapshots/map-scores`)
lists every tracked player's best play on one map. With the integration on,
`map-board.ts` adds the imports on that map's own file: a chart whose md5 is
the checksum osu! gave for the map, the cached file's md5, or an earlier
revision of that file with the same notes (`same_chart_md5s`). A cached file
osu! has since replaced is not read, since its notes may differ. A copy of
the map in another file (an unsubmitted pack's, a renamed difficulty) counts
too (`boardCopies`): the chart matcher's `strict_note_rate_copy` at the same
rate, matched against the file the map has now (`beatmap_chart_families.file_hash`),
differing at most in the BPM its header names and in OD when the copy's is
the higher one. Rate edits, copies with other scroll speeds or breaks, and
copies with a lower OD are different charts and stay off. An import shows under
the feed's listing rules (see "Privacy"), and its owner must not be an
inactive account, like the board's osu! plays: the feed's exception for
accounts osu! turned away is about their own profile.

The board's own rules then apply to an import as to an osu! play: ranked on
305-weighted accuracy from its judgement counts (an admin's manual entry
without counts on its accuracy), HT/DC and NF under the rest, EZ, a
custom rate and the snipe boards' refused mods off, one row per player. An
import takes a player's row only by standing higher than their osu! best, so
a run sent both ways (equal counts) is listed once, as osu!'s row. An import
row carries the feed's negative score id and a `companella` mark
(`importId`, `replay`, `app`); the board draws the sending app's icon, and the
play card opens the import, its replay when the replay is public. Nothing is
written to `player_activity_maps` or any other table: excluding, holding or
deleting an import takes it off on the next read (the endpoint is cached for
a minute).

The native API reads the same board. `GET charts/{md5}/leaderboard`
(`companella:installation:read`, 60 reads per account per minute) resolves
the md5 with `resolveMapByMd5`: the cached current file first, else, for a
chart sent through an app, the map the upload names or the chart matcher tied
it to, kept only when the md5 is one of that map's file md5s (the set the
board reads). A map whose file the site never cached and nobody sent stays
unknown. It answers the top
50 plus the token's own row as `self` when it falls outside them;
`unknown_chart` when neither finds the map. A copy's md5 answers the board
of the map it is a copy of (`resolveBoardMapByMd5`; live spectating keeps
`resolveMapByMd5`, since a copy can sit at another offset). An accepted receipt's
`leaderboard` is the play's standing (`getImportBoardStanding`): the
player's position, the board's size, and whether this play is their best,
on the map it was priced on, else the one its md5 resolves to. It is there
from the moment the receipt is accepted, since the board reads the import
itself rather than waiting for osu!'s copy (which the poll hold delays until
the session ends).

### Mod boards

The native board also serves mod boards (`?speed=dt|ht&mods=IN,HO,NR`); the
site's Scores tab is the usual one. `features/map-board-bests.ts` decides
which boards a play counts on (`boardPlacementFor`): DT/NC or HT/DC at any
rate files on the `dt` / `ht` board, a play at a default rate (1, 1.5, 0.75)
also on the usual mix, each under its exact set of Invert, Hold Off and No
Release. EZ, Random, Dual Stages, Difficulty Adjust, Constant Speed, the
rate-changing mods and a foreign key mod keep a play off them all; Mirror and
the visual mods are ignored. osu! plays come from `map_board_bests`, each
player's best per map per board (half time and No Fail under the rest, each
one more step down, then accuracy),
filed at ingest, one row per map, board and player, which the site's Scores
tab reads too. A one-time boot pass seeded it from the archived day-bests and the
retained `score_events`; since `player_activity_maps` kept one play per map
per day (the best by pp), older Invert or half-time plays only appear where
they were a day's best. Removing a play, an account wipe and deleting a
country clear its rows. Imports are placed by the same rule at read time and
merged in per player. A receipt's board is the one the play's own mods
select: its speed board when it has a speed mod, else the usual mix, under its
note mods.

## Activity

A regular player's Activity tab (`features/activity.ts`: the year calendar,
a day's detail and the available years) counts their listed imports beside
osu!'s plays, read at request time under the feed's listing rules; nothing is
written to `player_activity_score_refs`, `player_activity_days` or
`player_activity_maps`. An import counts on the map it is the exact file of,
else the official map it is a copy of, else its own chart (counted, never
listed, like on restricted profiles), and always as a passed play.

A run sent both ways counts once, as osu!'s play. An import whose replay
names an osu! score is paired with that score; each other import on an
official map is paired with the nearest unpaired passed osu! play of that map
dated within 5 minutes, one to one, so two quick runs of a short map stay two plays
and the app's copy drops out once osu!'s arrives (after the poll hold, for a
Hashi session). A day's detail reads the neighbouring days for this, so a run
across midnight is still paired. A map played only through the app is listed
in the day's maps from its best import (pp, then accuracy) and the map's own
metadata. A player tracked in no country takes their profile's country, so
someone who only plays through the app still has a calendar, and a year with
no plays still opens when they have plays in another. Imports are read for
the asked range only, and the years from a lean per-minute read. Team activity
(`readActivityForMembers`) reads osu!'s plays only.

## Live presence

For Hashi, the owner's own companion app, which connects with its own
`mania-bridge` client id (same flow and scopes as Companella) so Settings lists
it as its own integration. Companella itself only submits plays
and never sends presence, so none of this is in the client guide, the OpenAPI
spec or `/companella/docs`; the app's own copy of the contract is `PRESENCE.md`
in its repo.

With the opt-in `companella:presence:write` scope the app sends what the
player is doing in osu!, and the profile shows it under the name ("Playing
<map>", "In song select") and the pp rankings beside it. The scope is not in
the default grant: the app requests it at connect time only while the player
has sharing turned on, and a credential without it gets `403
insufficient_scope`. `/capabilities` lists the scope in `scopes_supported` and
the limits below in its `presence` block; the app sends nothing until the
scope is listed.

`PUT /api/integrations/companella/v1/presence`, same DPoP auth as the other
calls:

```json
{
  "game_client": "lazer",
  "state": "playing",
  "ruleset": "mania",
  "beatmap": {
    "md5": "0123456789abcdef0123456789abcdef",
    "beatmap_id": 123,
    "artist": "…", "title": "…", "version": "…", "creator": "…",
    "key_count": 4
  },
  "mods": ["DT"],
  "rate": 1.5,
  "started_at": "2026-10-02T18:00:00Z"
}
```

- `state` is one of `menu`, `song_select`, `playing`, `results`, `editing`,
  `spectating`, `watching_replay`, `multiplayer`, `idle`; anything else is
  `400 unsupported_state`. `watching_replay` is a play on screen that is not
  live. Older sites refuse it, so the app sends it only when the manifest's
  `presence.states` lists it, and `spectating` otherwise. Unknown keys are
  ignored. There is no pause state: a paused play stays `playing`
  with the same `started_at`.
- `ruleset` is the mode osu! is in: `osu`, `taiko`, `fruits` or `mania`. The
  site shows the map only for `mania`.
- `beatmap` is read only in `song_select`, `playing`, `results`, `editing`,
  `spectating` and `watching_replay`, and `md5` is required when it is present. `beatmap_id` is null
  for a map osu! does not know. When the md5 is a map the site has, the site
  shows its own names for it; otherwise the four text fields as sent, cut to
  256 characters.
- `mods` is at most 32 acronyms of up to 8 characters; `rate` is 0.5 to 2.0
  or null; `started_at` is read only while `playing`.
- `player` (`{"username": "…"}`, optional) is whose play is on screen, read
  only in `spectating` and `watching_replay` and cut to 256 characters. A
  malformed or empty one is dropped, not refused. The profile names that
  player, except on a replay of the profile's own player.

Send on every change of state or map, plus the same body every 30 s. The site
drops a player 90 s after the last send. Keep at least 2 s between sends; a
faster one is `429 rate_limited` with `retry_after` (seconds) in the body and
a `Retry-After` header. `DELETE` on the same path ends it at once (osu!
closed, sharing turned off, the app quitting) and is never rate limited. Both
answer `204` with no body. Revoking the installation also ends it.

It is held in the serving process's memory (`presence.ts`), never in the database: one
entry per player, the latest installation's, gone 90 s after the last send, on
`DELETE`, or the moment the installation is revoked or blocked. A restart
forgets everyone until their next heartbeat.

A change goes out as a `companella_presence` SSE event, `{user_id, presence}`
with `presence: null` when it ends. The event is country-less (every stream
gets it) and is broadcast without being written to `live_event_log`
(`LiveEventLog.broadcast`, sequence 0, sent with no `id:` line so it never
moves a browser's resume cursor). A heartbeat that changes nothing sends no
event. Pages read `GET public/presence` once, and again on every reconnect,
then follow the events (`src/lib/companella-presence.ts`).

Shown publicly under the same account rule as the feed: admitted by the beta,
and active or gone on osu! itself, never switched off by this site. The md5 is
resolved to the official map the way `resolveExactBeatmap` does it, and the
site's own names replace the client's; an unknown map shows the client's text,
cut to 256 characters with control characters removed. The map is dropped for
a ruleset other than mania and in states with no map. The md5 is never sent
out. Nothing here touches scores, rankings or any projection.

### Holding recent-score polls

While a player's presence is live, `poll-hold.ts` holds their
`reconcile_user_recent_scores` poll: the app already sends each play as it
ends, and osu! keeps 24 hours of passed plays, so one poll after the session
covers it. The poll is held, never dropped, because it is what makes those
plays official. The hold is a `live_meta` row (`recent-reconcile:bridge-hold:<id>`)
since presence is in the serving process and the poll runs in the worker; it
is written when a presence appears and removed when it ends (the app closed,
or 90 s without a heartbeat), so heartbeats write nothing; a player's start and
end writes run in order. The poll job defers while it is held, re-checking
every 15 minutes, so an ending that lands mid-check is still picked up. Ending
the hold pulls the pending poll forward, or queues one if the feed never saw
the session but the app sent a play during it. No poll is held past 18 hours
after the player's last poll (or the hold's start, when later), like the
closing poll, so a play from before the session cannot fall out of osu!'s
window; and a hold 18 hours old is removed, so one an ending failed to remove
cannot hold that player's polls for good. The serving process ends every hold when it starts, since
its presence memory is empty; an app still open starts a new one on its next
heartbeat. Only players with "Share what I'm playing" on send presence, so only
they are held.

## Bug reports from the app

`POST /api/integrations/companella/v1/bug-reports` (also on `api_base_url`)
files a report on the admin bug board with the app's log attached, so a player
never has to find the log file by hand. `/capabilities` advertises it as
`bug_reports` (`max_log_bytes`, `body_chars`, `kinds`), null while the
integration is off.

Auth is optional. With the usual DPoP token and proof (any scope) the report
belongs to that account and its replies are read on `/report`; a token that is
sent must verify, so a stale one gets the usual 401 rather than an anonymous
report. Without credentials it is anonymous, on the open form's per-address
window (the proxy forwards the caller's address for this route only).

```json
{ "body": "10 to 4000 chars", "kind": "bug", "context": { "hashi": "0.1.9" }, "log": "optional, at most 1 MiB" }
```

`context` is the same flat object the site's form sends. The log is stored as
`bug-reports/<id>/0/bridge.log` in the private bucket and recorded like any
other attachment; a log that fails to store leaves the report standing with
`log_attached: false`. The answer is `{ ok, id, duplicate, log_attached,
replies_url }` (`replies_url` null for an anonymous report). Errors use the
envelope: `400 invalid_report`, `413 payload_too_large`, `429 rate_limited` or
`too_many_reports`. `pagePath` is always `/hashi`.

## Skill credit for regular players

An active Bancho account's eligible imports count toward its public skill
ratings, MSD, patterns and Dan, even when osu! has no official score for that
run. pp and the pp rankings stay official (simulated pp is only for restricted
accounts, below). In
particular, stable +V2 imports carry their actual `scoreV2Accuracy` into the
4K LN ladder's 97% bar; the stable-only accuracy fallback does not apply.

The rating is saved, as any player's is. The skills job keeps
`player_skill_ratings` osu!-only (it is also the job's working state between
runs and what the rating sweeps rebuild); for a player with imports, a merge
step (`skill-merge.ts`) folds them into that row and saves the result in
`companella_skill_merges`. Every skill surface reads the merged row: the
profile's Skills, plays list and Dan evidence, the skill and Dan boards, the
farm helper, teams and My data. The merge also records `player_skill_history`
(the skills job leaves history to it for such a player, so the two never
interleave) and rewrites the player's `unrated_plays` rows from the merged
plays. It runs as the skills job's last step (after the Node compute, and in
the follow-up after the native one), 30 minutes after an accepted import
(`companella_skill_merge`, player-skills lane), at once after an owner delete
or a review decision, and when a view finds the row out of date: its inputs
fingerprint (the official row's version and update time, and the imports'
review, deletion, analysis, price and chart-match state) moved, or 12 hours
passed. A view serves the saved row while the job runs; a read that sees an
import removed folds at once instead. `companella_skill_merge_seed:<store version>:<skills version>`
queues a merge for every player with imports once at boot, again after either
version moves.

The saved row is the imports' overlay, not the whole merged view
(`skill-merge-store.ts`): a play the fold took from the official pool is kept
as its index in that pool plus the fields the fold changed, imports are kept
whole, and chart facts and rate verdicts only where the database has none
(readers load both first). A read rebuilds the view from the pool the row
names by hash; when that pool has moved since, it folds again instead of
serving the row stale. Every write is checked to rebuild exactly. Such rows
carry `:overlay` after the store version; rows from before read as they are
and the maintenance pass rewrites them a few at a time.

`skill-overlay.ts` reads accepted, completed native imports with clear review
state, while the integration admits that account. It shares import placement
and analysis validation with `restricted-profile.ts`: an exact official file,
a verified clean rate copy, or a chart osu! does not have at all (below) can
contribute; pending, unsupported and vibro-excluded plays cannot. Existing
OD, EZ, chart eligibility, accuracy, family limits and quorum rules still
apply.

### Charts osu! does not have

An import counts on a "local chart" (a 7K BMS convert, say) when its chart is
neither the exact file of an official map (priced on one, its md5 in
`beatmap_osu_files`, or the checksum of the beatmap the file names) nor a copy
of one: the stored match is exactly `unmatched_in_index` at the current
matcher version. A match the index found but the play cannot be placed on (a
padded copy, an ambiguous or deferred lookup, a copy with a gameplay setting
changed) stays unsupported, since those are edits of official maps. The chart
must parse as native mania with a key count the imports rate (1K-10K).

A cut of an official chart stays unsupported too: a stretch of its notes at
one speed, with at most the padding allowance of notes changed inside it
(`excerptOf` in `features/chart-excerpt.ts`). The matcher compares whole
charts, so it finds nothing for a section a player cut out to practise.
`local-chart-cuts.ts` compares the chart against the cached mania
difficulties of its key count in the set the file names, else in the sets
with its title and artist (those only pick the files; the notes decide), and
stores the answer on `companella_local_charts` (`cut_of_beatmap_id`, 0 for
none, at `cut_check_version`). It runs before a chart's analysis, and the
backfill's `cut` phase checks charts imported before it and queues their
owners' merges. Official files the site has not cached are not fetched, so a
cut of one of those still counts.

`local-charts.ts` analyses such a chart at 1.0x through the function the
official chart analysis uses (`analyzeChartText` in `chart-analysis.ts`):
MinaCalc through `dan/msd.ts`, the classifier and lean classification, the
tail pass, the hybrid LN sections and note BPM. As with the per-play analysis
it is given no star rating and no difficulty name. The result goes to
`companella_local_chart_analysis` (keyed by chart sha256 and
`LOCAL_CHART_ANALYSIS_VERSION`, with the chart's topology, head and tail keys);
nothing is written to `beatmap_chart_analysis`, `beatmap_chart_families`,
`map_search_index` or `beatmaps`. The job (`companella_analyze_local_chart`,
on the `analyze-chart` lane) is queued when an import on an unmatched chart is
accepted, and `companella_local_chart_backfill`, seeded at boot, queues it for
charts imported before. Until the analysis is stored the play is pending, not
unsupported; a chart that cannot be read as a ratable mania file settles as
unavailable and its plays stay unsupported.

An import on a chart osu! does have queues that chart's own official analysis
when it has none (`enqueueImportChartAnalysis`, both pipelines in `process.ts`):
an import is often the first the site sees of a map, and a chart with no
analysis has no pattern tags to file a play by and is not in map search. It is
the official chart's file that is read, from `beatmap_osu_files` or osu!, never
the uploaded one, and nothing of the play is written with it. Charts imported
before that are queued once by the backfill's `official` phase, which merges
their players when the analyses have landed (an analysis landing does not make
a saved merge out of date).

The chart stands on a synthetic negative beatmap id, `-(first 6 bytes of the
sha256 + 1)` (`localChartBeatmapId`); any beatmap id below 0 means a local
chart. The play counts at its runtime rate, with the chart's facts (pattern
tags, dan columns, OD, length, vibro) built from the local analysis by the
same conversion an official analysis row goes through
(`chartSkillInfoFromAnalysisRow`). Other rates credit the import's own
verdict at that rate. Families are drawn per player at read time: that
player's local charts sharing a topology, head or tail key are one family,
`local:<smallest sha>`, so a reupload with a few extra notes falls under the
ordinary two-per-family MSD rule and the Dan family rule instead of filling
new slots. A group whose charts are near copies of one official chart (any
speed, at most the padding allowance of notes changed, moved, added or
removed: `nearCopyFamily` in `rate-copy-speed.ts`) takes that chart's family
key instead, so a play on an edit and a play on the official chart count once.
The key is looked up when the chart is analysed and stored on its analysis row
(`near_family_key` at `NEAR_FAMILY_VERSION`); the backfill's `near` phase
fills it for charts analysed before, and queues the owners' merges when it
moves. It only groups plays: the chart is still rated from its own analysis,
and an upload never joins the official family index.

The Skills plays list, Dan evidence and restricted profiles read the chart's
own title, artist, creator and difficulty name, the art of the set the file
names (never linked), and no leaderboard status; a list row carries the
`importId`. The feed's `companella` mark carries `localBeatmapId` for an
import with no official beatmap and no `reference`.
`GET /api/companella/local-charts/<id>` (public rate bucket) answers
`{ entry }` in the map search entry shape, built with the index's own
derivations: status `local`, set id 0, no play count, ranked date, other
difficulties or rate sweeps; 404 without a stored analysis.
`GET /api/companella/local-charts/<id>/file` (public costly bucket) answers
`{ content }`, the chart's `.osu` text, for the map card's chart preview,
which plays it without audio; same 404. `/api/chart-analysis` and `/api/chart-analysis/rate` take the
negative id too and read the chart from the integration's storage; a rate
answer is kept in a small in-memory cache, since no official table may hold
it.

Retained osu! plays and imports are folded together through the ordinary skill
fold, MSD and Dan alike. For MSD one chart/effective rate is one slot. When
an import and an osu! play are the same run (same slot, and the same six
counts, read from osu!'s lazer names or the import's stable ones, or failing
counts on either side, dated within 5 minutes), the import
is the one rated, since its accuracy is read from the key presses where osu!'s
copy only has the counts to estimate from; osu!'s copy moves to the Dan side.
So a play that arrives from the app first and from osu! hours later is never
counted twice and keeps its number. The band in "Timing for official plays"
still clamps the stored official row; it does not apply here. Otherwise one
play per slot rates, the highest goal across both sources, as the official
compute keeps them, since the app sends every attempt; the rest, and sub-floor
imports on a slot that rates, reach Dan only. A merged keymode keeps the
stored row's engine stamps, so a row a version bump has not recomputed stays
held back by the same gates. A keymode no import rates into keeps its stored MSD as
computed; only its Dan comes from the fold. For Dan the ordinary rules apply. All attempts reach Dan selection, so the best Dan accuracy wins even
when another attempt has a higher MSD value. One chart/effective rate counts
once across official plays, imports, ScoreV1/ScoreV2 and verified rate-copy
family members. Existing official course credentials remain in the fold.

The overlay supplies the profile's skill summary, the Skills plays list, Dan
evidence, and the skill and Dan leaderboard columns, including tracked players
with no official skill row yet.
Profile reads use the existing read workers and inspect current eligibility;
Dan boards pick up changes on their normal five-minute rebuild. Excluding or
deleting an import removes its contribution on the next fresh read, and
Restore makes it eligible again. Existing imports need no reprocessing.

Dan course and practice-chart credentials count imports the same way. A listed
import on a registered course's exact file (its pinned checksum, else the
site's copy of the map) is read as a course pass beside the osu! ones
(`DanClearSources` in `features/dan-courses.ts`), by the overlay, by a
restricted profile (imports alone) and by the `/rankings` Clears board.
A DA import on a practice chart's OD variant counts by the official rule
(DA set to the reference's OD, HP at or above the upload's), though the play
itself stays unrated. A practice chart also counts on any imported file with its notes, as osu!'s
plays do, including an upload the site never cached: each stored chart gets
its practice-chart fingerprint (`companella_local_charts.dan_skillset_fingerprint`,
checked against the registry `dan_skillset_stamp` names) when stored, and the
maintenance sweep checks older charts. A full course counts the same way on an
exact copy (same notes, OD and HP; see "Course clears" in `docs/features/dan-estimates.md`),
credited under the listed upload; a cut or edited re-upload does not.
`player_skill_ratings` reads osu! plays only; the merged rating takes the
app-passed courses in. A clear opens as its import on the score card.

Nothing official is written. `player_skill_ratings`, pp, score ingest, snipes,
goals and packs (card snapshots included) keep reading osu! plays only; skill
history records the merged rating (see "Skill credit for regular players"). Their imported replays follow the rules under "Privacy".
Restricted accounts retain their existing separate profile/pp window below.

## Simulated pp for restricted players

osu! prices none of the plays of an account it turned away, so
`restricted-pp.ts` does, and the number stands in for the osu! one while the
account is gone: it ranks on the leaderboards like anyone's, with no marker.

- **Pricing.** During processing, an import whose chart is the exact file of a
  mania map (the md5 equals the checksum osu! gave us for the declared or
  matched beatmap id, or a cached official file with that md5), played under
  ranked mods only (NF, EZ, HD, HR, SD, PF, DT, NC, HT, FL, FI, MR; not
  ScoreV2, key mods, RD or CO), gets its star
  rating at the played rate (`dan/mania-star-rating.ts`, lazer's
  calculator) and its pp (`dan/mania-pp.ts`) stored in
  `companella_local_score_pp`, whatever the map's status. The pp is the lower
  of the header's judgements and the key presses' own, so a header nudged up
  inside the review threshold earns nothing for it.
- **What counts.** Only while the account is gone on osu!
  (`accountGoneOnOsu`), only plays received after the account last came back
  (`inactive_user_reviews.reactivated_at`, now written on every reactivation),
  on a map whose status is `ranked` or `approved` at read time, completed,
  with a clear review state, and only while the beta admits the account. The
  best play per beatmap, weighted 0.95 per place, plus
  (417 - 1/3) x (1 - 0.995^n) over the n distinct maps: osu!'s own aggregate
  (`UserTotalPerformanceAggregateHelper` in osu-queue-score-statistics). The
  list shows 200; accuracy is osu!'s weighted, normalised accuracy. The 4K
  and 7K totals (`variants`, shown under the profile pp as osu!'s are) run
  the same aggregate over those key counts' plays alone, without ranks. Each
  listed play carries its map's own 1.0x figures (`map`: stars, OD, HP,
  length, note counts) from the cached osu! beatmap, which the profile's
  Maniacard tab reads to draw the card; nothing is minted or snapshotted.
- **Archive.** When the account comes back (a clean sign-in or the admin
  toggle), every play before that moment stops counting at once and stays
  stored as an ordinary import; a later restriction starts from nothing.
  Detection lags until the player signs in, since nothing re-checks an
  inactive account.
- **Ranks.** The global rank is one below the lowest-pp active player osu!
  ranks at or above the total (plus any simulated player above); the country
  rank counts the country's ranked roster and simulated players above, and
  below the roster's top 100 it is read the same way as the global rank, from
  the country rank osu! gave the lowest-pp active player of that country at
  or above the total.
- **Where it shows.** Each play's own pp shows on its tracker and Recent row
  for every account (see "Privacy"); only the restricted total adds it up.
  Totals are computed on read (cached a minute) and merged
  into the global and region boards in the snapshot routes
  (`withExtraEntries`, only when the player would sit inside their country's
  roster), never into the cached board, the pack pool or `users`. Public,
  no-token routes: `GET /api/integrations/companella/public/players/<id>/pp`
  (totals, ranks and the list; the rate flag and review state stay out),
  `GET /api/integrations/companella/public/rankings?country=XX` (the site's
  country board merges these into osu!'s list), and
  `GET /api/integrations/companella/public/replays/<id>` (the .osr of any
  listed play on an official file, see "Privacy"), opened at `/replay?importId=`.
- **Control.** The Banned users tab of `/admin/players` shows each account's simulated pp and its
  plays, and removes flagged, chosen or all plays (the ordinary `quarantined`
  review hold, reversible) through
  `GET`/`POST /api/admin/companella/restricted-pp/<id>`. The same row blocks
  the account from Companella (`POST /api/admin/companella/block/<id>`,
  `account-blocks.ts`): its connections are revoked, and connecting,
  exchanging a code, refreshing and every credentialed request answer as for
  an account outside the beta until it is unblocked. A block removes no play;
  the cheated ones are removed as above. The Players tab on `/admin/bridgers` does the
  same for any account, restricted on osu! or not: it lists everyone with an
  import, a connection or a block (`GET /api/admin/companella/accounts`,
  `?filter=blocked`, `?q=` name or id), each account's plays
  (`GET /api/admin/companella/accounts/<id>/plays`), removes and restores
  single plays through the review route (Exclude / Restore), and blocks.
  Remove (`POST /api/admin/companella/remove`, `purgeLocalScore` in
  `scores.ts`) finishes an excluded play: its replay, analysis, timing, price
  and official-timing claim are deleted and `purged_at` is set, but the row
  stays excluded, so its fingerprint keeps refusing the same replay as
  `duplicate_play` and Restore can no longer clear it. It is refused while the
  play's submission is still processing. An owner delete still
  frees the fingerprint, as it always has.
- **Play count and time.** The standing's play count and play time (shown on
  the profile rail beside the simulated pp) count every checked import in the
  window, priced or not: each chart's length at the played rate. An account
  with no priced play still gets them, with pp 0 and no rank.
- **Skills and Activity.** For a gone account the profile's Skills and Activity
  endpoints answer from the checked imports in the same window. Its merged
  row (`skill-merge.ts`, see "Skill credit for regular players") has no osu!
  part: it folds the window's imports alone, and also holds the Activity tab's
  plays; the Skills, plays, Dan evidence, Unrated and Activity reads serve it,
  and its history pages like anyone's. A row from an earlier window is never
  served
  (`restricted-profile.ts`). Nothing reads osu! or queues osu! work: an
  import placed on the official beatmap it is (its exact file, or a clean rate
  copy on the family's lowest id, or a chart osu! does not have on its own
  negative id, see "Charts osu! does not have") goes through the official
  skill fold, plays lists and dan evidence (local charts are not listed among
  the unrated plays) with its own SSR and chart dan, and the
  calendar buckets imports by their feed display time.
  A beatmap with no official chart analysis takes its dan facts from the
  imports' own analysis (eligibility, OD, the verdict at each played rate), so
  its clears still count; it has no pattern tags. The cached read is dropped by
  every delete, quarantine and restore, as the standings are.
- **Leaderboards.** Such an account is on the boards like anyone else, from
  the same read (`readRestrictedBoardPlayers` and friends in
  `restricted-profile.ts`): the MSD and dan boards (`buildSkillBoard`) and the
  clears board take it when it is on a country roster, as they take every
  player, the clears board counting its imports only; the unrated board lists
  its imports' unrated plays in place of any rows stored before the
  restriction. The country board's 4K+7K order merges the simulated rows
  (with their `pp_4k`/`pp_7k`) as Global and regions do. Each board picks the
  change up on its next rebuild (at most five minutes).

Chart bytes live in the .osu artifacts database (`mania-hub-artifacts.db`)
beside the site's own `.osu` files, in `companella_chart_files` keyed by the
storage key and compressed with the same verified codec, while
`SLIM_OSU_ARTIFACTS` is on. The registry row in `companella_artifacts` is
unchanged and names where the bytes are (`location = 'db'`, null for the
object store), so references, quotas, collection and takedown work as before.
Charts stored earlier are copied over by `companella_chart_files_move`, which
flips each row and then deletes the object. The bytes are written before the
row flips, so a crash leaves an extra copy and never a row pointing at
nothing. Replays stay in the object store.

Chart files are different: they are the site's own map data, not a score. A
reservation first looks for the exact bytes in the pool, then in the site's own
`beatmap_osu_files` copy by declared md5 (re-hashed against the manifest before
it counts, `seedChartFromSiteCopy`), and only then asks the client for the
file. Contributed charts go into one shared pool: reuse is keyed by sha256, so
another account benefits only if it already holds the identical file. The
bytes are served through the owner-scoped score routes, and a local chart's
(one osu! does not have, with a stored analysis) through its public `/file`
route for the chart preview. The consent
screen says the file may be sent; there is no separate opt-in.

Deletion is owner-scoped and idempotent: access and eligibility go first, then
the preview is recomputed, then the objects are released. A retried job cannot
resurrect a deleted submission.

Whether an object is kept is read from what points at it, never from a counter
(`companella_artifacts.refcount` is legacy and no longer read). A replay stays
while its owner has a live score with that key, or a submission with the same
replay sha256 in `awaiting_assets`, `queued`, `validating`, `analyzing` or
`deferred`. A chart stays while any live score or such submission in the
environment uses its sha256, whoever uploaded it, so a shared chart survives
one owner's deletion. Deleting a score frees its replay at once if nothing else
needs it. `releaseArtifact` claims the row as `orphaned` in the same statement
that checks for references, deletes the object, then the row; a failed object
delete leaves the orphaned row for the next pass. The files of rejected,
expired and duplicate submissions, and charts nobody plays any more, are
collected by maintenance 24 hours after the later of their last write and the
end of their last reference. The end of a reference is read from the rows
themselves: a chart is held while any score on it was deleted, or any
submission on it changed (rejected, expired, deleted), within the grace; a
replay while any of its owner's submissions with that digest changed, except
an owner-deleted one. A collected chart keeps its `companella_local_charts`
row with `storage_state = 'collected'`; the
next reservation gets `needs_beatmap: true`, and re-uploading restores
`committed`. One window stays open: a removal that claimed a row just before an
identical re-upload of the same bytes took it back can delete the new object,
leaving a committed row with nothing behind it (object storage is not
transactional with SQLite). The completion check's HEAD catches this when the
delete lands before `POST …/complete`, and the client re-sends the file. If it
lands after, processing cannot read the file, retries, and ends
`processing_failed`.

`companella_local_charts` is keyed by sha256 alone. A row another environment
wrote (a production database copied to a dev box) holds the key, so uploading
that chart answers `409 chart_environment_conflict` and logs
`companella_chart_environment_conflict` instead of storing anything. Making
those charts uploadable would need the table rebuilt with `(environment,
sha256)` as the key.

## Admin replay imports

When a player sends their replay files directly, an admin drops the folder on
the Import replays tab of `/admin/bridgers`. The browser posts the `.osr` files
in batches to `POST /api/admin/companella/replay-imports/<userId>` (admin
token), and `GET /api/admin/companella/replay-imports?user=` looks the account
up by id or username with where its imports stand.

- **Installation.** Each account gets one installation under the client id
  `replay-import`, created on first use. It is not a registered client: it
  holds no key or credential, nothing can authorize under it, and
  `listInstallations` leaves it off the player's own connection list.
  `usage.ts` counts only Companella's client id, so these plays never reach
  `/companella/usage`. Rows carry no app mark.
- **Staging.** Each file's header names its chart by md5, looked for in the
  import pool and the site's own `.osu` cache (no osu! call while staging).
  When found, it becomes a
  normal submission (`manual_import`, a kind the manifest parser takes from no
  client; idempotency key from the replay's
  sha256, so the same file dropped again answers "already imported") with its
  replay stored, left in `awaiting_assets` for 30 days. The incomplete cap and
  the byte budgets do not apply to this path. An unfinished submission keeps
  its replay referenced, so the artifact sweeps leave it alone.
- **Map lookup.** A play whose chart the site has no file for waits in
  `companella_replay_import_lookups` (the replay base64 in the row, cleared
  once the row settles) and answers "looking up map".
  `companella_replay_import_map_lookup` rides the `osu-file-cache` lane below
  the file prefetches, pauses with the other osu! API jobs, and settles 5
  replays per link: it asks osu! for the map by md5 (`/beatmaps/lookup`), stores
  a native mania map's row and `.osu` file as manual entries do, and stages the
  play for the feeder. A convert settles as `converted_map` without a download,
  an md5 osu! does not know (a rate edit, a BMS convert, an older revision of an
  updated map) as `map_not_on_osu`, and 5 failed attempts as `lookup_failed`;
  a 429 ends the link and the next waits a minute. The account's progress lists
  the settled ones by file name. The same file dropped again answers from its
  row and asks osu! again only after 7 days. Looking an account up restarts a
  chain that stopped, e.g. while osu! API jobs were off.
- **Feeding.** `companella_replay_import_feed` rides the `companella` lane and
  completes up to 16 plays per account at a time, enqueued at priority 1 so a
  player's live imports (priority 2) go first. It runs every 10 seconds while
  anything is waiting or in flight. Processing is the ordinary pipeline, except
  that the owner's preview is not rebuilt after each play. The feeder rebuilds
  it and queues a skills recompute once an account's batch drains.

## Admin manual entries

Plays that cannot be imported at all (old or offline plays that only survive
as a video) are entered by hand on the Add plays tab of `/admin/players`:
beatmap, date and accuracy, and optionally mods (none is NoMod), the six
judgement counts, combo, score and a video link. `POST
/api/admin/companella/manual-scores/<userId>` (admin token) stages one, `GET
/api/admin/companella/manual-scores?user=` lists an account's entries, and
`POST .../<userId>/delete` deletes one.

- **Staging.** The map's row and `.osu` file are stored from osu! when the site
  lacks them, the file goes into the import pool, and the entry becomes a
  `queued` submission (capture kind `manual_entry`, which the manifest parser
  refuses from clients) under the account's `manual-entry` installation, made
  like the replay import one and left off the player's connection list.
- **Processing.** `processSubmission` hands it to `runManualPipeline`: the
  score is the entry itself, completed and clear, with provenance
  `admin_entered`, no replay and the fingerprint `manual:<submission id>`. It
  is rated as an official play without a replay is (`calibrateScoreForMsd` on
  its judgement counts, else its accuracy; Prism's ScoreV2 goal on 6K-8K),
  priced only when it has counts, and the preview and skills recompute after.
- **Listing.** It then shows wherever a listed import does. `companella.replay`
  stays false, so nothing offers Watch, and the row's mark is a link to the
  video (`companella.video`), or no mark without one. The map Scores board
  ranks an entry without counts on its accuracy.

## Mamestagram plays

"Add a missing score" also takes plays from Mamestagram, a private osu! server
that runs bancho.py, with its public, keyless API (`https://api.mamesosu.net`,
`MAMESTAGRAM_API_ORIGIN`, empty turns it off). The code is `bancho-py.ts`,
shared with ppy.sb. A play becomes a manual entry
under the account's `mamestagram` installation, so everything in "Admin manual
entries" applies, with provenance `mamestagram`; rows carry the server's logo
(`companella.app` is `mamestagram`) and the details line reads "via
Mamestagram".

- **Account link.** A Mamestagram account carries no osu! id. The account is
  the one the owner's Mamestagram profile link names (`user_server_links`,
  `/profile/<id>/mania`), and the dialog shows anything Mamestagram only while
  that profile link exists. The backend hands out a code
  (`companella_mames_links`), the owner puts it on their Mamestagram userpage,
  and `get_player_info` must return it in `userpage_content`. One Mamestagram
  account links to one osu! account. Unlinking keeps the plays already added.
  The link routes (`/api/mamestagram/link/<userId>`) answer the bridge token
  only, with the viewer the site verified.
- **Picking a play.** Plays on Mamestagram's site have no page or link of
  their own, so the dialog lists a linked account's plays
  (`GET /api/mamestagram/plays?userId=&list=best|recent|map&beatmapId=`):
  its best 100, loved maps included (`get_player_scores`), its latest (the last pages of
  `/v2/scores`, which sorts oldest first, named through the site's files and
  `get_player_most_played`), or its plays on the chart of a pasted osu! or
  Mamestagram beatmap link (`/v2/scores?map_md5=`). Fails are left out.
  Anyone can list and add a linked account's plays, as with osu! links. A
  `render.mamesosu.net/embed/<id>` link (the replay popup, the one URL that
  names a play) is taken as a link too.
- **Adding.** `POST /api/mamestagram/scores` with `scoreId` or `link`, on the
  score-submission rate buckets. Other modes, automated or contradictory mods,
  a chart osu! does not have and a chart whose current osu! file differs from
  the one played are refused. The idempotency key `mamestagram:<score id>`
  makes a repeat answer "already tracked".
- **Requests.** Lists and the plays in them are cached in memory for 10
  minutes, so adding a listed play costs nothing, except a play only read
  from `/v2/scores`, which lacks the geki count and is read again with
  `get_score_info`. One client per process, one request at a time, at least a
  second apart and at most `MAMESTAGRAM_REQUESTS_PER_MINUTE` (default 20), with
  a User-Agent naming the site. A 429 pauses every request for its
  `Retry-After` (10 minutes without one), a Cloudflare challenge for 30
  minutes. Nothing is crawled or synced.

## ppy.sb plays

ppy.sb runs bancho.py too (`https://api.ppy.sb`, `PPYSB_API_ORIGIN`, empty
turns it off), so its plays go through the same code as Mamestagram's
(`bancho-py.ts`) and everything above holds, with provenance `ppysb`, the
idempotency key `ppysb:<score id>`, the link table `companella_ppysb_links`,
routes under `/api/ppysb/` and failure codes that start with `ppysb_`. What
differs:

- **Account link.** The profile link is `osu.ppy.sb/user/@<handle>`,
  `/user/<id>` or `/users/<id>`; the handle goes to `get_player_info` without
  its `@`, which the API turns down. The site saves the userpage as HTML into
  `userpage_content`, where the code is looked for.
- **Score links.** Plays have pages, so a pasted `osu.ppy.sb/score/<id>` link
  is one `get_score_info` request, and an added play links back to its page.
- **Stable only.** There is no lazer API, so no play is read as a lazer one
  and nothing is asked beyond the v1 and v2 endpoints.
- **Lists.** The latest plays are one request (`get_player_scores` with
  `scope=recent&include_failed=false`, newest first). `/v2/scores` carries the
  geki count, so a play listed on a chart is added without a second read.
- **Requests.** Its own limiter instance, at most
  `PPYSB_REQUESTS_PER_MINUTE` (default 20).

## Torii plays

"Add a missing score" also takes plays from Torii, a private osu! server that
runs its own copy of the osu! website (`https://torii-web.shikkesora.com`,
`TORII_WEB_ORIGIN`, empty turns it off). A play becomes a manual entry under
the account's `torii` installation with provenance `torii`, the same way as a
Mamestagram play; rows carry Torii's logo and the details line reads "via
Torii".

- **Account link.** The account is the one the owner's Torii profile link
  names (`user_server_links`, `/users/<id or name>`). The backend hands out a
  code (`companella_torii_links`), the owner puts it on their Torii userpage,
  and the profile page (`/users/<account>/mania`, the `profile-page`
  element's `data-initial-data`) must show it in `user.page`. One Torii
  account links to one osu! account. Unlinking keeps the plays already
  added. Link routes: `/api/torii/link/<userId>`, bridge token only.
- **Adding.** Torii plays have pages, so a pasted `/scores/<id>` link is
  read as JSON from that page (one request): osu!'s beatmap id and md5,
  lazer's judgement counts (`perfect`, `great`, `good`, `ok`, `meh`, `miss`)
  and mods with their settings. `POST /api/torii/scores` with `scoreId` or
  `link`, on the score-submission rate buckets. Fails, other modes, converts,
  automated or contradictory mods and a chart whose current osu! file differs
  from the one played are refused. A play with a `legacy_score_id` was set
  on stable and is stored as a stable play without lazer's Classic mod. The
  idempotency key is `torii:<score id>`. Torii's pp is not shown.
- **Picking a play.** `GET /api/torii/plays?userId=&list=best|recent` lists
  a linked account's best 100 or latest 100 passes (the website's
  `/users/<id>/scores/best|recent`), cached for 10 minutes with the plays in
  them.
- **Requests.** The same limiter as Mamestagram's, its own instance: one at
  a time, at least a second apart, at most `TORII_REQUESTS_PER_MINUTE`
  (default 20), pausing on a 429 or a Cloudflare challenge. Nothing is
  crawled or synced.

## Retention and quotas

| Thing | Default |
|---|---|
| Incomplete reservations | 72 hours |
| Test-client scores | 7 days |
| Accepted beta imports | kept until the owner deletes them |
| Official-play timing rows | kept after the import is deleted; removed with a withdrawal or the account wipe |
| Deleted score rows | hard-deleted 30 days after `deleted_at` |
| Accepted submissions | collapsed after 3 days: replay and chart sha256 read from the score row, the manifest keeps only what no column holds |
| Unreferenced replays and charts | collected 24 hours after their last write or the end of their last reference, whichever is later |
| Security events | 30 days |
| Proof ids / grants | pruned on the maintenance sweep |
| Revoked credentials | 30 days after revocation |
| Refresh credentials | 30 days after idle expiry |
| Access tokens | 1 day after expiry once a newer one exists; the newest is kept until 30 days after expiry and until the installation has no usable refresh credential |

A pruned credential answers `invalid_token` rather than `token_expired` or
`token_revoked`. Keeping the newest access token while refresh still works is
what lets a client that slept past expiry hear `token_expired` and refresh.

| Budget | Default |
|---|---:|
| Replay file | 25 MiB |
| Single `.osu` | 8 MiB |
| Manifest / token body | 16 KiB |
| Reservations | 12 per minute per account |
| Authorization requests | 10 per minute per account |
| Incomplete submissions | 32 per account (unexpired only) |
| New stored bytes | 256 MiB per account per day |
| Retained file quota | 1 GiB per account (replays and uploaded charts) |

A chart uploaded with `PUT beatmap` is charged to its uploader in both byte
budgets even though it joins the shared pool, and the charge stays with the
first uploader while other users' scores keep it alive; charts seeded from the
site's own copy are free. The reservation counts the replay, the chart when
`needs_beatmap` is true, and the bytes the account's other unexpired
reservations still expect (each digest once). The same check runs again when
the bytes arrive (`429 daily_upload_quota_exceeded` /
`retention_quota_exceeded`, retryable), except for bytes already committed, so
an identical retry is never refused. The daily budget reads its own ledger
(`companella_upload_ledger`, two days kept), not the stored objects, so
deleting a play does not give the day's bytes back.

The site's proxy caps what it carries before any of this: 64 KiB for token,
revoke and the reservation, 32 MiB for each file upload, no body on the other
routes. With the defaults above those caps never bind; a backend limit set
above them is cut at the proxy. An upload must also finish within 4 minutes:
the proxy's upload hop stays under Node's 5-minute request timeout, which both
the frontend server (not configurable under Nitro's node-server entry) and the
backend apply, so a slow upload gets the proxy's own `504` instead of a cut
socket.

These are starting values to tune from measurement, not claims about what a
player needs or what the server can take.

## Testing

`backend/tests/companella-*.test.ts`, with generated fixtures in
`companella-fixtures.ts`. The LZMA fixture is one real encoder's stream so the
decoder is exercised against a genuine encoder; everything else is synthetic, so
no real player's replay is committed.

**Synthetic fixtures prove protocol, parser and matcher behaviour. They do not
prove compatibility with what the Companella client actually writes.** That
needs a capture sample from the app; see `companella-operations.md`.
