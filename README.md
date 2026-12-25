# STUDIO LIVE

A party game suite for adults (18+). One big screen shows the game, and each player uses a phone as
the controller. The site is static. It runs on GitHub Pages and needs no server of its own.

**Site:** https://breakthrough.github.io/Trivia/

**Status:** in development. The site shows a placeholder, and you cannot play a game yet.

## How it will work

1. The host opens the host screen on a computer that is connected to a TV.
2. The host screen shows a room code and a QR code.
3. Each player opens the site on a phone and enters the room code.
4. The phones connect directly to the host screen with WebRTC. A public relay is the second path
   when a phone cannot connect directly.
5. The host selects the tone (Cheeky or R-rated) and the games. An announcer voice and a narrator
   voice speak on the host screen.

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
python scripts/build.py        # Build the site into _site/, as the GitHub workflow does.
python check_ascii.py _site    # Check the built site.
```

The workflow in `.github/workflows/pages.yml` runs these steps for each push and each pull request.
A push to `main` also publishes `_site/` to GitHub Pages.

Text with accents or symbols must use escapes, for example `\u00e9` in JSON and JavaScript, and
`&eacute;` in HTML.

## Layout

| Path | Contents |
|---|---|
| `site/` | The site as the browser gets it: pages, styles, scripts, images. |
| `site/index.html` | The start page and the phone controller. |
| `site/host/index.html` | The host screen. |
| `scripts/` | Python scripts to serve and build the site. |
| `check_ascii.py` | The ASCII check. |

## License

BSD 2-Clause. See [LICENSE](LICENSE).
