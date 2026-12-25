# STUDIO LIVE

A party game suite for 2 to 10 players. One big screen shows the game, and each player uses a phone as
the controller. The site is static. It runs on GitHub Pages and needs no server of its own.

**Site:** https://breakthrough.github.io/Trivia/

## Play Rapid Fire

1. Open the [host screen](https://breakthrough.github.io/Trivia/quick/host/) on a computer or TV.
2. Choose 6 or 10 questions and start a room. The default is All ages (12+).
   For adults only, turn on 18+ mode and choose Cheeky or R-rated.
3. Each player scans the QR code or opens the [phone page](https://breakthrough.github.io/Trivia/quick/)
   and enters the four letters. Choose a name and a free avatar.
4. Start the game when everyone has joined. Tap one answer per question.
   The fastest player with a correct answer spins the wheel.
5. Use New game to return to the lobby with the same players. Save flagged questions
   downloads a JSON file that includes skipped questions.

Keep the host tab open. The game uses a public relay and needs an internet connection.
Use a nickname. The browser saves the room, your seat and the host's flags on the device.
Phones need HTTPS. For a headless test on one PC, run `uv run scripts/e2e/quick_play.py`.
It builds the site and plays six questions with three phones over the relay.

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

The messages on the relay are encrypted with a key that comes from the room code. A room code has
only 4 letters, so a person can find it by trial. The encryption stops casual reading only. The
game sends no secret data.

## Planned games

| Game | In one sentence |
|---|---|
| Rapid Fire | Answer fast for more points, and spin a bonus wheel. |
| Bulls**t | Write a lie for an odd fact, then find the truth among the lies. |
| Time Stamp | Put a pin on the year when something happened. |
| The Grid | Select a tile from a category grid, and stake points on the hot tiles. |
| The Climb | Solve logic puzzles that get more difficult. |
| Hedge | Divide your chips between the possible answers. |
| Ballpark | Give a range for a number. A narrow range that is correct gets more points. |
| Punchline | Write the funniest answer, then all players give medals. |
| Saboteur | Answer as a group, while one secret player tries to make the group fail. |
| Odd One Out | One player does not get the prompt and must hide that. |
| Music Round | Watch a music clip, then answer a question about it. |

## Run the site on your computer

You need Python 3.8 or later. The scripts need no packages.

```
python scripts/serve.py
```

Then open http://127.0.0.1:8000/ in a browser. Add `--lan` to let phones on the same network open
the site.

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

The tests include a score simulation for each finished game. It plays many full games with 3, 6
and 10 players and does the checks of `docs/rules.md`, section 4.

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

Text with accents or symbols must use escapes, for example `\u00e9` in JSON and JavaScript, and
`&eacute;` in HTML.

## Voices

The game has two voices. The announcer speaks the game events. The narrator speaks the questions
and the answers. The script `scripts/tts_generate.py` generates the voice clips with Gemini TTS
(`gemini-3.8-flash-tts`) and writes them as MP3 files. The voices are computer-generated.

You need [uv](https://docs.astral.sh/uv/) and a Gemini API key in the environment variable
`GEMINI_API_KEY`. uv gets the Python version and the packages that the script needs.

```
uv run scripts/tts_generate.py lines.json --dry-run    # Estimate the cost. Make no call.
uv run scripts/tts_generate.py lines.json              # Generate the clips that are missing.
uv run scripts/tts_generate.py lines.json --check      # Check that each line has a good clip.
```

- The lines file is a JSON list. Each line has the keys `id`, `role` and `text`. The role is
  `announcer` or `narrator`. The optional key `say` gives the words to speak when they must differ
  from the caption in `text`. The optional keys `style` and `voice` replace the style and the voice
  of the role.
- The script writes `<hash>.mp3`, `manifest.json` and `report.json` into `site/audio/`. The hash
  is made from the spoken text, the voice, the style, the model and the audio settings. Thus the
  script generates a clip again only when one of these changes.
- The manifest gives the file, the role, the duration in milliseconds and the caption for each
  line. The report lists the lines that the API blocked and the lines that failed a check. The
  game shows the caption when a line has no clip.
- The script makes each clip mono MP3 at 48 kbit/s. It sets the loudness to a target for each
  role, and it checks the duration, the loudness and the end of each clip.
- The script records the cost of each API call in the file `.tts-ledger.json`, at the higher
  published price. Git does not track this file. The script stops before the total cost becomes
  more than the budget. The default budget is 30 US dollars. Use `--budget` to change it.
- The command `uv run scripts/tts_generate.py assets/voices/audition.json --out _audition
  --name-by-id` generates the same sample lines in each candidate voice.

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
