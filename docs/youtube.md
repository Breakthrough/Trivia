# YouTube playback in Party Line

This guide explains how Music rounds and YouTube background playback work in Party Line
(`https://breakthrough.github.io/Trivia/`), how standard and privacy-enhanced embeds affect
ads and sign-in, how to troubleshoot playback errors, and what playlist options work on
GitHub Pages today.

Party Line is a static browser site. No backend server, API key, or Google account login is
needed to host Music, Mix, or YouTube background playback.

## How Music playback works today

- **Built-in linked catalog:** Music and Mix work out of the box on any device, even with
  empty browser storage. The built-in linked catalog stores public song credits (artist,
  title, release year, genre, and mix tags) and YouTube video IDs merged across the curated
  mixes (**Party Mix**, **Classic Rock**, **Rare Oldies**, **2000s & Newer**, **All decades**),
  genres, and decades (1950s through 2020s). Exact playable counts for the current guess
  mode appear live in the **Genre or decade** picker and in **Songs & audio**.
- **Video links only, no bundled audio:** Party Line stores credits and YouTube video IDs,
  not recordings. No audio files are bundled in the repository or downloaded by the site.
  YouTube serves playback inside its official IFrame Player API
  (`https://www.youtube.com/iframe_api`).
- **Host-only connection, on demand:** Only the host screen (or the companion DJ window)
  loads YouTube and plays audio. Player phones never connect to YouTube and never receive
  video links, libraries, or local file paths. The host makes no requests to YouTube until
  you start a video round, click **Check playable**, or press **Play** on a YouTube
  background link.
- **Visible player rules:** Following the YouTube API Services policies, Party Line allows
  one visible, unobstructed player per page with a layout viewport of at least 200 x 200 px
  (default 480 x 270 px). Playback pauses automatically if the tab is hidden, less than half
  the player is in view, or another element covers it.
- **TV player vs DJ player window:**
  - **TV player (single screen):** Displays the mini-player in the lower-right corner of the
    host screen. Because YouTube always shows the video title and channel in its embed, the
    TV player can reveal a song's title or date. **Title**, **Year**, and **Both** are all
    available here; choose **Year** to avoid a title spoiler on the first pick. Use **Player
    size** in **Sound & music** to scale the lower-right player from 100% down to 1% (0%
    turns the TV player off and blocks TV video rounds until raised above 0%).
  - **DJ player tab (optional second screen for blind rounds):** Check **DJ tab** right in
    the host Music setup (or choose **Open DJ player tab** in **Songs & audio** or
    **Sound & music**) to open `/host/dj/` in a new browser tab on the same computer. Drag
    that tab onto a separate window or laptop display facing away from players, click
    **Connect to host**, and keep the player visible there while showing `/host/` on the
    TV. (Keep it in its own visible window rather than a hidden background tab behind the
    TV tab, because browsers and YouTube's visibility check pause hidden tabs.) The host
    and DJ tabs sync locally over a per-session same-origin `BroadcastChannel`. The TV
    hides song credits until the reveal, enabling blind **Both** and **Title** rounds
    without hiding or obscuring the YouTube player. Uncheck **DJ tab** to switch back to
    the TV player. Closing or disconnecting the DJ tab during a blind round pauses the game
    so you can reconnect it from **Sound & music**.

## Standard YouTube vs privacy-enhanced mode

Party Line supports both YouTube embed hosts:

| Mode | Embed host | How to select |
|---|---|---|
| Standard YouTube (default) | `https://www.youtube.com/embed/` | **Use standard YouTube** checked in **Sound & music** |
| Privacy-enhanced mode | `https://www.youtube-nocookie.com/embed/` | Uncheck **Use standard YouTube** in **Sound & music** |

- **Default and saved choice:** Standard YouTube is enabled by default (`privacy: false` in
  `site/js/host/youtube.js`). Changing **Use standard YouTube** saves your preference in
  browser `localStorage` under `studio.yt-privacy` (`"off"` for standard YouTube, `"on"`
  for privacy-enhanced mode), so an explicit opt-out persists across reloads on that device.
- **When changes apply:** Switching modes takes effect on the next question video
  automatically, or on background music the next time you press **Play**.
- **API loader and privacy:** Both modes load the IFrame Player API script from
  `https://www.youtube.com/iframe_api` (privacy-enhanced mode has no separate API URL) and
  connect the host or DJ browser directly to YouTube once playback starts. Playback is
  subject to the YouTube Terms of Service and Google Privacy Policy; see
  `site/privacy/index.html` for full privacy and local-storage details.

## YouTube Premium sign-in and ads

- **How Premium helps in standard YouTube mode:** With **Use standard YouTube** checked
  (`www.youtube.com`), the embedded player runs on YouTube's standard domain. If the host is
  signed in to **YouTube Premium** (or YouTube Music Premium) in that same browser profile
  and the browser allows YouTube cookies in embeds, YouTube can recognize the subscription
  and reduce or eliminate ads during playback.
- **Why ads can still appear:** YouTube controls ad serving, sign-in recognition, and
  playback inside its player. Ads may still appear when:
  - the host is signed out or hosting in a private/incognito window;
  - browser privacy settings block third-party cookies or isolate storage for `youtube.com`;
  - **Use standard YouTube** is turned off (`youtube-nocookie.com` does not use signed-in
    YouTube sessions the same way); or
  - YouTube serves an ad regardless of account status.
- **No credential handling or ad-blocking:** Party Line never reads, copies, stores, or
  transmits cookies, session tokens, or Google account credentials, and includes no
  ad-blocking code. Never share browser cookies, session tokens, or account credentials with
  anyone or paste them into issue reports or config files.
- **Built-in ad handling during rounds:**
  - **`startSeconds = 20` pre-roll guard:** Built-in linked tracks start at `startSeconds: 20`
    (playing up to 60 seconds, fading out at the end of scores and stopping on skip). `YouTubeDock`
    waits to signal `clipReady` until the player is in the `playing` state, reports the
    requested `videoId`, is visible, and reaches at least `startSeconds - 2` seconds (18
    seconds for built-in tracks). Because a pre-roll ad starts at `0` seconds (or reports a
    different video ID), the quiz clock does not start prematurely during an ad or silent
    intro. The round waits up to 45 seconds for `clipReady`, then allows 2.5 seconds to
    listen before showing answer choices.
  - **Hold for ad in the DJ window:** During a blind round, click **Hold for ad** in the DJ
    window (`site/host/dj/`) to pause the host quiz timer while letting the YouTube player
    keep running so an ad can finish or be skipped inside the player. Click **Resume game**
    once the song plays. (Pausing directly on the TV host screen pauses both the timer and
    the video.)

## Error 153 and referrer handling

YouTube error `153` (`kind: "identity"` in `site/js/host/youtube.js`) means YouTube did not
receive the embedding page's origin or referrer. Unlike per-video errors, Error 153 blocks
all embedded playback on the page until the referrer problem is resolved.

Party Line supplies page identity in three places:

1. **Referrer meta tag:** `<meta name="referrer" content="strict-origin-when-cross-origin">`
   is set in `site/host/index.html`, `site/host/dj/index.html`,
   `site/quick/host/index.html`, and `site/diag/youtube.html`.
2. **Iframe attribute:** `YouTubeDock` sets
   `frame.referrerPolicy = "strict-origin-when-cross-origin"` on every player iframe.
3. **Origin query parameter:** Each embed URL passes `enablejsapi=1`,
   `origin=<window.location.origin>`, and `playsinline=1`.

If Error 153 still appears:

- **Use `http://localhost` instead of `127.0.0.1` in local dev:** Run
  `python scripts/serve.py` and open `http://localhost:8000/host/` rather than raw IP
  `http://127.0.0.1:8000/host/` or a `file://` URL. YouTube rejects many music embeds or
  triggers Error 153 on raw IP origins that play normally on `http://localhost` or HTTPS
  (`https://breakthrough.github.io/Trivia/`).
- **Check browser privacy settings, extensions, and proxies:** Tracker blockers, strict
  browser referrer settings, referrer-stripping extensions, or network proxies that strip
  the `Referer` header (or inject `Referrer-Policy: no-referrer`) on cross-origin requests
  to `youtube.com` or `youtube-nocookie.com` will cause Error 153 even when the page sets
  `strict-origin-when-cross-origin`. Allow standard origin referrers for the Party Line
  origin.

## Errors 101 and 150 and unavailable tracks

YouTube errors `101` and `150` (`kind: "blocked"`) mean the video cannot play in an embed on
the current page. Other per-video skip errors are `2` (invalid ID), `5` (HTML5 playback
error), and `100` (not found or private). In practice, YouTube often returns code `150` for
several unrelated causes (embedding disabled, removed or private video, age restriction,
regional block, or invalid ID), so the player handles all skippable video errors the same
way.

- **Label/region restrictions and Art Tracks vs official uploads:** Labels and rightsholders
  control third-party embedding and country availability per video. Auto-generated YouTube
  Music **Art Tracks** (on `[Artist] - Topic` channels) are frequently blocked from
  third-party embeds (Error 150) or restricted by region. Official music videos and
  label/artist uploads on standard YouTube channels embed more reliably, though individual
  tracks can still be restricted in some countries.
- **Automatic in-song alternate ID fallback:** When a built-in song has an alternate YouTube
  video ID, a playback failure on the primary video automatically falls back to the
  alternate ID for that same song before discarding the track.
- **3x reserve track auto-skip during rounds:** For video rounds in Music and Mix, the host
  deals up to `3x` the selected track count (the active playlist plus up to `2x` unused
  reserve tracks). If a clip fails (`clipFailed`) or times out waiting to start (45 seconds)
  before voting finishes, the engine swaps in the next reserve track for the same track slot
  without losing a question or recording the failed track as played. If no reserves remain,
  a single-screen **Year** round with known credits falls back to a text clue; blind or
  **Title** rounds skip the track with no points.
- **Background music auto-skip:** In **Sound & music** background playback, any skippable
  error removes that video ID from the active queue and advances to the next track until a
  video plays or none remain.
- **Tools to verify tracks before hosting:**
  - **Check playable:** In **Songs & audio** -> **YouTube links**, click **Check playable**
    on a row to preview a 10-second clip inside the visible player. Stop any active
    background YouTube video first.
  - **Diagnostics page (`/diag/youtube.html`):** Open
    `https://breakthrough.github.io/Trivia/diag/youtube.html` (or
    `http://localhost:8000/diag/youtube.html` locally) to test single links, multi-line
    video ID lists, or playlist URLs. **Check links** runs locally without contacting
    YouTube; **Play queue** and **Play clip** connect to YouTube and show the active embed
    host, player states, error codes, skipped count, and resume timing, with a checkbox to
    compare `www.youtube.com` and `youtube-nocookie.com`.
  - **Metadata checker (`scripts/check_youtube.py`):** Run
    `python scripts/check_youtube.py --help` to check video IDs, links, game JSON, or
    YouTube Data API JSON exports offline (pass `--region CC` with a two-letter country code
    to evaluate `regionRestriction` rules). Add `--online` to query YouTube oEmbed
    (`https://www.youtube.com/oembed`) for unresolved IDs. Metadata and oEmbed checks catch
    unavailable entries early, but they do not guarantee regional embed playback; verify in
    a browser or `/diag/youtube.html` when in doubt.

## Public vs private playlists and local audio today

On static GitHub Pages today, hosts have four music sources with no API key and no Google
account connection:

| Source | Where in Party Line | Accepted input | Behavior |
|---|---|---|---|
| Built-in linked catalog | **Genre or decade** / **Songs & audio** -> **Built-in mixes** | Curated mixes, genres, and decades | Ready out of the box on every device with empty storage. |
| Individual watch links | **Songs & audio** -> **YouTube links** | `youtube.com/watch?v=...`, `youtu.be/...`, `music.youtube.com/watch?v=...` | Paste one per line (optional year + URL + `Artist - Song`) or copy rows from a web page; matches known credits automatically (up to 500 tracks). Turn on **Remember songs on this device** to save in `localStorage` (`studio.song-library.v1`), and use **Forget saved library and history** to clear it. |
| Public or unlisted playlists (background music) | **Sound & music** -> **Use a YouTube video or playlist** | Static `PL...` playlists, `OLAK5uy_...` album playlists, `music.youtube.com/browse/VLPL...` / `VLOLAK5uy_...`, or single video links | Reads video IDs once through the IFrame Player API (`getPlaylist()`), handles Prev/Next/Shuffle locally, and remembers the link (`studio.yt-bgm-link`) and shuffle toggle (`studio.yt-bgm-shuffle`) until cleared. |
| Local audio files | **Songs & audio** -> **Match folder** or **My audio files** | Local `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.oga`, `.opus`, `.flac`, `.webm` | **Match folder** maps local tracks into built-in mixes using ID3 tags, filenames, and artist folders; **My audio files** loads up to 250 files directly. Audio never leaves the host computer, plays offline with no ads, hides credits until reveal, and must be re-selected after a reload. |

### Why Radio mixes and personal lists cannot be embedded directly

The unauthenticated IFrame Player API can only load public or unlisted static playlists.
`inspectYouTubeLink()` in `site/js/host/youtube.js` rejects unsupported list IDs explicitly:

- **`RD...` (including `RDCLAK5uy_...`):** Dynamic YouTube Radio and auto-generated mixes
  change continuously and cannot be embedded as static playlists.
- **`LM` (Liked Music), `LL` (Liked Videos), and `WL` (Watch Later):** Private personal
  lists that YouTube does not expose to unauthenticated embeds.
- **`MPREb_...` (`/browse/MPREb_...`):** YouTube Music album browse URLs rather than
  shareable playlist links.

**What to do instead today:**

- For **background music**, save the tracks from a Radio mix or personal list into a
  **public or unlisted playlist** (`PL...`) in YouTube or YouTube Music and paste that link
  in **Sound & music** (for albums, use the album's shareable playlist link).
- For **Music rounds**, paste individual watch links in **Songs & audio** -> **YouTube
  links**. When a pasted watch URL includes an unsupported `list=` parameter (such as
  `list=RD...` or `list=LM`), Party Line keeps the individual `videoId` and drops the
  unsupported list automatically.

## Future API and OAuth options (not required today)

Nothing in this section is required to host or play Party Line today. Built-in mixes,
pasted watch links, public/unlisted background playlists, the DJ window, and local audio
files all run on GitHub Pages with zero API keys and zero Google sign-in. The host pages'
current Content Security Policy does not load or contact Google API or Google Identity
endpoints.

If optional in-app playlist browsing or private playlist import were ever added in a future
release on static GitHub Pages, two client-side approaches would apply:

- **YouTube Data API v3 (public/unlisted playlists, no OAuth):** A browser-callable,
  HTTP-referrer-restricted API key could query `playlistItems.list` and batch `videos.list`
  directly from the host browser (the Data API supports CORS, whereas `youtube.com/oembed`
  does not) to enumerate large playlists and pre-filter `status.embeddable` and
  `contentDetails.regionRestriction` before starting a round.
- **Client-side Google Identity Services (GIS) OAuth (`youtube.readonly`):** A static host
  page could use GIS with the read-only scope
  `https://www.googleapis.com/auth/youtube.readonly` (keeping the access token in JavaScript
  memory only, never in `localStorage` or over the game relay) to let an opted-in host
  browse private/unlisted playlists (`playlists.list?mine=true`) or Liked Music (`LL...`).
  Even with OAuth, YouTube Data API v3 still does not serve dynamic `RD...` Radio mixes, and
  supporting users beyond Google Cloud Testing mode (100 allowlisted test users) requires
  Google OAuth app verification and explicit CSP updates.

Under both today's setup and any future optional integration, **never share cookies, session
tokens, or account credentials**.
