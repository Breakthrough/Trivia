# STUDIO LIVE

A party game suite for 2 to 10 players. One big screen shows the game, and each player uses a phone as
the controller. The site is static. It runs on GitHub Pages and needs no server of its own.

**Site:** https://breakthrough.github.io/Trivia/

## Play with friends

1. Open the [host screen](https://breakthrough.github.io/Trivia/host/) on a computer or TV.
   Turn on the sound for narration. The default is All ages (12+). For adults only, turn
   on 18+ mode and choose Cheeky or R-rated.
2. Open a room. Each player scans the QR code or opens the
   [phone page](https://breakthrough.github.io/Trivia/) and enters the four letters.
   Use **Show QR** beside **Sound & music** or on the pause screen to display the link again.
   Players can reconnect during play. New players can join between games when the room is unlocked.
   Choose a nickname and an avatar. Each device remembers its profile until you use Forget.
   The optional host name and avatar are separate from the players.
3. The host or current lead picks **One game** or **Mix games** and sets the options
   on the same screen. The host controls sound, file selection, Google access and the DJ.
4. At the final scores, choose **Play again** or pick a different game and start it.
   Everyone stays in the room. The next visit starts at the all-ages rating.

| Game | Players | Short / Full | How to play |
|---|---|---|---|
| Rapid Fire | 2 to 10 | 6 / 10 questions | Answer fast. The bonus wheel spins automatically for the fastest correct player. |
| Hogwash | 3 to 10 | 2 / 4 prompts | Write a convincing lie, then find the truth among the other players' lies. |
| Music | 2 to 10 | 5 / 10 / 15 / 20 tracks | Choose Title, Date or Both. Date asks for a decade or an exact year. |
| Fine Line | 2 to 10 | 4 / 8 drawings | Sketch on your phone. The others watch the big screen and pick from six similar objects. |
| Open Book | 3 to 10 | 4 / 6 prompts | Answer in private, then guess how a friend answered. |

For a Mix, tap two to five games in the order you want. **Clear** lets you start
over and **All five** fills the lineup. Choose one to four questions per game.
For example, Hogwash followed by Music with two questions each plays lie, song,
lie, song. Everyone plays on one shared scoreboard.
Use **Game options** to pick each difficulty, genre or decade and other rules.
**Skip game** removes that game's remaining turns.

A submitted pick disappears on the phone after a second. Tap **Change answer** to
pick again before zero. In Hogwash and Open Book, confirm the new vote to replace
your previous one. When everyone has answered, the clock runs down to at most three
more seconds. The host allows one second after zero for messages already on the way.
Written submissions stay final.

In Open Book, join the questionnaire or choose to guess only. Pass on any question.
Lock in your answers before time runs out. Unsubmitted drafts expire. A locked answer may
appear as an anonymous choice for another player. Withdrawing prevents the named reveal.
Blend fills gaps with house answers. Room only (5+) uses replies from the group.
Written decoys (4+) invites the other players to write fakes and rewards convincing ones.
A featured player can withdraw before the reveal. Only share what you are comfortable
showing the group. A host reload returns Open Book, Fine Line, and Music games using
local files or imported songs to the lobby. A library you choose to remember stays available.
This also applies to a Mix with those rounds in progress or private songs queued.
In an otherwise recoverable Mix, Hogwash writing with saved answers restarts with a
fresh 40 seconds. An unfinished vote with player lies is skipped. Closed votes keep
their points. Standalone Hogwash can save drafts and ballots for recovery.
Phone reconnects work while the host stays open.

In Hogwash, choose **Medium** for familiar topics or **Hard** for surprising answers.
Hard is the default. Both show six choices including the truth, expanding only when
players write more than five distinct lies. Voting starts right after writing.
Each phone hides its owner's lie. A missed Double Down costs
500 points, even below zero. Hogwash has 139 active prompts across both difficulties
and all ratings. Rapid Fire has 269 voiced questions. Choose Mixed, Easy, Medium or
Hard in the lobby or at the final scores.

A routine score update takes two seconds. The opening and final scores, a new
leader, ties for first and host reactions get four seconds. The host calls out
streaks, comebacks, successful bluffs and other moments between questions.
Music and Mix get four-second score updates with a short host reaction or a cue for the next turn.

Only the host plays audio. The host can
mute the voice, pause, skip and save flagged questions. Keep the host tab open. The game
uses a public relay and needs an internet connection. Avoid personal details in answers.

For a headless test with three phones on one PC, run `uv run scripts/e2e/five_game.py`.
The earlier [Rapid Fire host](https://breakthrough.github.io/Trivia/quick/host/) still works
with its own [phone page](https://breakthrough.github.io/Trivia/quick/).

## Choose music

**Music** has 943 title and artist clues. Open **Genre or decade** to see the
available counts under Party picks, Genres and Decades. The catalog covers the
1950s through the 2020s. A single-decade selection asks for the exact year.
Party Mix draws from rock, oldies and newer songs. The host prioritizes
unplayed songs, then the oldest plays. Playback failures and unused reserves are skipped.
Choose **Songs & audio** to switch sources. To return from a playlist, choose
**Built-in mixes**, a category and **Text clues** or a matched source.

**Title** works without a release year. **Both** asks for a title followed by a date.
Each correct pick earns points. A track counts toward a streak when every pick is correct.
Each correct guess earns 1,000 points. With **Text clues**, the artist is the clue
for a title. The catalog contains no song recordings.

Choose **Match folder** to use your own audio with the built-in mixes. Pick a folder
on the host and check the number of matches on each mix. Choose a mix with matches and
leave **My audio** selected. Only those songs play. The host checks MP3 tags, filenames
and artist folders locally. Reloading the room clears the folder selection.

For **My audio files**, choose your audio files on the host. The host reads MP3 tags and
filenames like `1983 Artist - Song.mp3`. Review the credits and fill in missing years
before starting. The files stay on the host and need to be selected again after a reload.
The first four choices pair each song with its artist. Players guess the date on the next
screen. The visualizer is decorative. Both answers appear at the reveal.

For video rounds, open **Songs & audio** and select **YouTube links**. Copy song rows from
your YouTube Music likes or playlist and paste them into the box. Click **Add songs**.
The host reads individual video links from the pasted rows and tries to match the catalog.
Pick a built-in mix with matches to play just those videos, or stay on **YouTube links**
to play your own list. For a playlist address, use **Import from YouTube** below.
If your browser copied only plain text, paste one video link per line instead. A release
year can go before each link. Check the years, add missing ones, edit any titles that give
away an answer and click **Use tracks**. The host shuffles ready rows and can start with one.
**Remember songs on this device** saves pasted rows and public imports. Imported public
metadata expires after 30 days. Signed-in imports and their history stay in the current tab.
Use **Forget saved library and history** to clear saved tracks, music choices and play
history, including built-in mixes. The open draft stays available until you close the tab.

### Video playback

Use your own embeddable videos or ones you have permission to play. Individual links and
the visible player work without an API key. **Check playable** previews one clip. Stop any
background video first. Only the host plays sound.

- **TV player** shows the player on the host screen. It may give away a title or date.
  Title, Year and Both work here. Choose Year to avoid a title spoiler affecting the first pick.
  The lower-right player can be resized in **Sound & music**. Tiny sizes make controls hard to use.
- **Open DJ player window** in **Songs & audio** opens a separate player on the same
  computer. Move it to the laptop display, click **Connect** there and keep it visible.
  Show the game window on the TV. Choose **Both** for two picks. Add the title
  and artist to your videos so players can identify them. The DJ can pause, restart or
  skip a clip. Closing the DJ during a blind clip pauses play. Reopen it in **Sound & music**.
- In **Sound & music**, paste a background playlist or video link and choose **Play**.
  The host remembers the link and Shuffle setting. Clear the field to forget the link.
  The standard player is optional. Privacy-enhanced mode is the default. YouTube controls
  ads, sign-in and which videos can play in an embed. A Chrome sign-in does not connect
  the game's library importer.

### Optional YouTube imports

In **YouTube links**, expand **Import from YouTube**. For a public playlist, check the
permission box, paste the playlist URL and choose **Import link**. This works without
a key when YouTube shares the playlist with its embedded player. The host uses
[playlist IDs](https://developers.google.com/youtube/iframe_api_reference#Retrieving_playlist_information)
and public title metadata to match up to 25 entries at a time to the local catalog.
Choose **Import next** for another batch. Fill in missing release years and preview
the tracks. If the playlist is unavailable, copy individual song rows instead.

For a key or country filter, expand **API key, country & OAuth options**.
With a key or sign-in, the host can check up to 500 entries at once, screen for
embedding restrictions and check release information in descriptions. An upload date
can be decades later than a song's release. Dynamic radio links need individual videos.

1. Enable the [YouTube Data API](https://developers.google.com/youtube/v3/getting-started)
   in your Google Cloud project.
2. For public and unlisted playlists, supply a browser API key restricted to YouTube Data
   API v3 and the host website. For this deployment the referrer is
   `https://breakthrough.github.io/*`. The key stays in tab memory.
3. For your own playlists and liked music, configure a
   [web OAuth client](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)
   with JavaScript origin `https://breakthrough.github.io` or `http://localhost:8000` for
   development. Set up the consent screen and add testers while the app is in testing.
   Enter the public client ID in the host tab and optionally remember it on this device.
   A site owner can provide the ID in a `studio-youtube-client-id` meta tag on the host page.
   Keep secrets out of the game. Google sign-in in another tab can simplify the account
   chooser. The game still needs its own permission. Reconnect after the token expires.
4. Choose **Connect YouTube**, grant read-only access, then pick a playlist or choose
   **Music from YouTube Likes**. This checks YouTube likes for music videos. It can differ from
   YouTube Music's library. **Disconnect** clears the active sign-in and asks Google to
   revoke access. See the [privacy policy](https://breakthrough.github.io/Trivia/privacy/).

The [player diagnostics](https://breakthrough.github.io/Trivia/diag/youtube.html) accept
your own links. Run `uv run scripts/e2e/youtube_smoke.py` for a silent offline simulation.
`python scripts/check_youtube.py --help` explains the metadata checker.

## Connection test

The page https://breakthrough.github.io/Trivia/diag/ tests the two links between the host screen
and a phone.

1. Open the page on the computer and select "Host a test room". The page shows a room code.
2. Open the page on a phone and join with the room code.
3. Each page shows the state and the ping time of each link, and a log.
4. Select "Send 50 pings at once" to see if a link loses messages in a burst.

To test one link alone, clear "WebRTC" or "Relay" before you host the room. Do the test with the
phone on Wi-Fi and with the phone on mobile data. Load the host page again during a test: the room
code must stay, and the phone must connect again.

The links use these public servers. They are not part of this project.

| Server | Use |
|---|---|
| `0.peerjs.com` | The PeerJS broker. It sets up the WebRTC data channel. The messages of the game do not go through it. |
| `broker.emqx.io`, `mqtt-dashboard.com` | MQTT brokers. They relay the messages when no data channel is open. |

Share the four-letter code only with people you trust. Players in a room share access
to its relay traffic. The game keeps answers hidden on screen during voting, but that
does not make them confidential. Use a private room among friends and keep sensitive
details out of names, drawings, personal answers and drafts. Lock the room after everyone joins.

## Planned games

| Game | In one sentence |
|---|---|
| Time Stamp | Put a pin on the year when something happened. |
| The Grid | Select a tile from a category grid, and stake points on the hot tiles. |
| The Climb | Solve logic puzzles that get more difficult. |
| Hedge | Divide your chips between the possible answers. |
| Ballpark | Give a range for a number. A narrow range that is correct gets more points. |
| Punchline | Write the funniest answer, then all players give medals. |
| Saboteur | Answer as a group, while one secret player tries to make the group fail. |
| Odd One Out | One player does not get the prompt and must hide that. |

## Run the site on your computer

You need Python 3.8 or later. The scripts need no packages.

```
python scripts/serve.py
```

Then open http://127.0.0.1:8000/ in a browser. Add `--lan` to let phones on the same network open
the site.

### Local rooms

Run `python scripts/serve.py --hub` and add `?hub=1` to the host and phone addresses to keep
the session on this computer. For phones on a trusted Wi-Fi network, add `--lan` and use the
computer's LAN address on all devices. The hub passes messages in plain text. Anyone on the
network with the room code can connect. The hub keeps no game history.

On the public site, the game uses the relay. Add `rtc=1` to both addresses to try WebRTC as well.
Use `uv run scripts/e2e/session_e2e.py --built` to play a six-question game with three phones
through the local hub in headless Chromium. Add `--relay` to test the public relay instead.

For an offline playtest, run these from the project root after installing the
Playwright browsers and caching the script dependencies.

```sh
uv run --offline scripts/e2e/setup_picker.py --webkit-phones
uv run --offline scripts/e2e/phone_privacy.py
uv run --offline scripts/e2e/mixed_show.py --cycles 2 --reconnect
uv run --offline scripts/e2e/quick_play.py --local
```

## Checks and build

```
python check_ascii.py          # All tracked files must be ASCII text or a known binary format.
uv run scripts/run_tests.py    # Run the unit tests in a browser that has no window.
python scripts/build.py        # Build the site into _site/, as the GitHub workflow does.
python check_ascii.py _site    # Check the built site.
```

The workflow in `.github/workflows/pages.yml` runs these steps for each push and each pull request.
A push to `main` also publishes `_site/` to GitHub Pages.

### Unit tests

The unit tests are the files `tests/unit/*.test.js`. They run in Chromium, because the game code is
browser code. The page `tests/index.html` runs all of them, and `scripts/run_tests.py` opens that
page with [Playwright](https://playwright.dev/python/) in a browser that has no window.

- With [uv](https://docs.astral.sh/uv/): `uv run scripts/run_tests.py`. uv gets the package
  `playwright`. Install the browser one time with
  `uv run --with playwright python -m playwright install chromium`.
- Without uv: `python -m pip install playwright`, then `python -m playwright install chromium`,
  then `python scripts/run_tests.py`.
- To see the tests page in a browser of your own: `python scripts/run_tests.py --serve`.

Rapid Fire and Hogwash have score simulations with 3, 6 and 10 players. All five games
have scoring tests, including a Mix with shared standings.

### Link test

The test of the links is not a part of the workflow, because it uses the public servers. It needs
[uv](https://docs.astral.sh/uv/) and the internet. It starts the site on a free port and opens a
host page and a phone page in a browser without a window.

```
uv run --with playwright playwright install chromium                          # One time: get the browser.
uv run --python 3.13 --with playwright python scripts/e2e/links_smoke.py      # Test site/.
uv run --python 3.13 --with playwright python scripts/e2e/links_smoke.py --built   # Test _site/.
```

The test prints the times that it measured. The exit code is 1 when a scenario fails. Add
`--only both,reload` to run some scenarios, and `--verbose` to see the log of each page.

Run `uv run scripts/e2e/ui_smoke.py --built` after the build to play through the host and phone
screens with local bots. Add `--out FOLDER` to save the screenshots outside the repository.
Run `uv run scripts/e2e/bluff_ui.py --built` to test the bluff screens with ten players.

Text with accents or symbols must use escapes, for example `\u00e9` in JSON and JavaScript, and
`&eacute;` in HTML.

## Sound and music

On the host, choose **Sound & music** to adjust **Voice**, **Background music**, **Clips** and **Effects**.
The defaults are 65% for narration, 8% for background music and question clips, and 18%
for short sound effects. Set **Effects** to zero to mute the cues and the wheel.
The sliders remember your settings on this device. **Mute voice** stops just the narrator.
**Player size** scales the lower-right TV player from 100% of its space down to 1%.
At 0% the TV player turns off. Choose a larger size before playing video again.
The separate DJ window and local files keep their own controls.

- **Track** offers 20 original instrumentals made for the game with OpenAI Sound.
  **Shuffle every 5 questions** picks a beat when a game starts and switches after
  every five scored questions, including across games in a Mix. The beat fades down
  under narration and out for song clips. Pick a track such as Studio Night to keep
  it playing. **Stop music** keeps it off until you press Play. The host remembers
  your track and playback preference.
- **Use a YouTube video or playlist** accepts a share link to your own embeddable material.
  Select Play to connect to YouTube. The video stays visible by the scoreboard. Use the
  player to pause or continue. Stop music disconnects the player. A blocked or private
  video may be unavailable. The phones never load the video.

## Voices

The narrator reads each question, then the answer and a short fact at the reveal.
In Hogwash, the narrator says "blank" where a player can fill in a word or phrase.
Only the host plays audio. The spoken lines use the Schedar voice from Gemini TTS
(`gemini-3.8-flash-tts`) with conversational delivery at about 14.5 characters per second.

You can play and check the game without an API key. This command compares each narrator caption,
rating and file name with the current trivia pack and checks that the files exist.

```
python scripts/narrator_lines.py --check site/audio/manifest.json
python scripts/narrator_lines.py --mode bluff --check site/audio/bluff/manifest.json
```

To update the clips, install [uv](https://docs.astral.sh/uv/). Set `GEMINI_API_KEY` in the
environment only for generation. The dry run and the checks make no API calls.

```
python scripts/narrator_lines.py --out .tts-cache/narrator.json
uv run scripts/tts_generate.py .tts-cache/narrator.json --name-by-id --dry-run
uv run scripts/tts_generate.py .tts-cache/narrator.json --name-by-id
uv run scripts/tts_generate.py .tts-cache/narrator.json --name-by-id --check
```

Hogwash uses its own folder and manifest. After adding items, extract the entire pack again.
The generator reuses all unchanged clips.

```
python scripts/narrator_lines.py --mode bluff --out .tts-cache/bluff.json
uv run scripts/tts_generate.py .tts-cache/bluff.json --out site/audio/bluff --name-by-id --dry-run
uv run scripts/tts_generate.py .tts-cache/bluff.json --out site/audio/bluff --name-by-id
uv run scripts/tts_generate.py .tts-cache/bluff.json --out site/audio/bluff --name-by-id --check
```

- The cost ledger is `~/.studio-live/tts-ledger.json`. All checkouts share its 30 USD budget.
  The script charges the higher published price and stops before a call could exceed the budget.
  Add `--new-ledger` only on the first run on a new machine.
- The script stores the raw audio in `.tts-cache/` and renders mono MP3 files at 48 kbit/s.
  It checks the duration, loudness and end of each clip. Run the same command to resume.
  Keep the cache to avoid paying again when only the audio settings change.
- Each line has an `id`, `role` and caption (`text`). Use `say` for a spoken spelling,
  `style` for a direction and `voice` to override the default voice. For example, the file
  `trivia.tr-0001.q.family.1.mp3` holds the question for item `tr-0001`. The rating in its name
  is the lowest one that can play the item. The other parts are `a` and `fact`.
- The manifest gives each clip's file name, role, duration in milliseconds, caption and hash.
  If the API blocks a line or a clip fails a check, see the `.report.json` file beside the lines file.
  Use a separate output folder (`--out`) for each other lines file, including
  `assets/voices/audition.json`.
- Run `python tests/scripts/test_narrator_lines.py` and `uv run tests/scripts/test_tts_generate.py`
  to test the scripts without API calls.

## Layout

| Path | Contents |
|---|---|
| `site/` | The site as the browser gets it: pages, styles, scripts, images. |
| `site/index.html` | The start page and the phone controller. |
| `site/host/index.html` | The host screen. |
| `site/diag/index.html` | The connection test page. |
| `site/js/shared/` | Code for all pages: room codes, room keys and encryption, the build id. |
| `site/js/net/` | The links between a phone and the host: WebRTC, the MQTT relay, and their shared interface. |
| `site/js/vendor/` | Libraries from other projects, with their licenses and checksums. The build does not change them. |
| `site/js/game/` | The game engine. It is a pure function from a state and an event to a new state. |
| `site/js/game/types.js` | The contract of the engine: the state, the events, the effects and the modes. |
| `site/js/game/modes/` | One file for each game. |
| `docs/rules.md` | The rules of all games. The game code and its tests must agree with it. |
| `tests/` | The unit tests, the tests page and a small test tool. |
| `scripts/e2e/` | Tests that drive a browser. |
| `scripts/` | Python scripts to serve and build the site, and to generate the voice clips. |
| `assets/voices/` | The sample lines for the voice audition. |
| `check_ascii.py` | The ASCII check. |

## License

BSD 2-Clause. See [LICENSE](LICENSE).

The folder `site/js/vendor/` has code from other projects. Each file there has its license text
in the same folder.
