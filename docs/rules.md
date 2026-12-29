# Rules of the games

This sheet is the source of truth for the game code. The code in `site/js/game/` and its tests must
agree with it. Change this sheet first, then the code.

The current playtest offers Rapid Fire, Hogwash, Music, Fine Line and Open Book.
The remaining game designs below are proposals for future playtests.

## 1. Rules for all modes

### Players and seats

- A game has 2 to 10 players. Each mode has a minimum number of players (see the table in section 3).
  The setup screen shows the minimum and blocks Start until enough players have joined.
- Each player has a seat. A seat has a name, one of 12 avatars and a score. Each avatar can be used by
  one player only, because the announcer calls a player by the nickname of the avatar.
- A seat is **connected** or **away**. A seat becomes away when the host hears nothing from the phone
  for 10 seconds. An away seat comes back when its phone connects again. The seat keeps its score.
- The game never waits for an away seat. An away seat gets 0 points for each input that it misses.
- A new player can join in the lobby, between two modes and after the last mode. A new player starts
  with 0 points.
- The host screen assigns one player as the **lead**. The lead can start, pause and skip from the
  phone. The first player who joins is the lead until the host screen assigns a different player.
  If the lead seat is away for 30 seconds, the host screen can assign a different lead.

### Tone

- A game has one of three ratings: **All ages** (age 12 and up), **Cheeky** (18+) or **R-rated**
  (18+). All ages is the default. The host selects the rating before the game.
- The host launch screen has an "18+ mode" checkbox. The checkbox is off each time a room starts.
  The host can select Cheeky or R-rated only when the checkbox is on.
- Each item has a tone tag: `family`, `mild` or `spicy`. The tag is the lowest rating that can show
  the item. An All ages game uses only the items with the tag `family`. A Cheeky game uses the items
  with the tags `family` and `mild`. An R-rated game uses all items.
- Announcer lines have one wording for each rating when the wording is different.
- A mode can have a second title for an All ages game.
- The phones show the rating in the lobby.
- The game cannot check the text that players write. The host can remove an answer.

### Phases

Each question goes through these phases. A mode can add phases of its own.

| Phase | What happens | How it ends |
|---|---|---|
| `intro` | The announcer starts the mode or the round. | The clip ends. Without a clip, 4 seconds pass. |
| `reading` | The screen shows the question and the narrator reads it. Phones show "Listen". | The clip ends. Without a clip, the read time passes. |
| `input` | Phones accept an answer. The timer runs. | The timer ends, or all connected seats have answered. |
| `reveal` | The screen shows the result. The narrator gives the answer. | The clip ends and the minimum time passes. Without a clip, the read time also passes. |
| `scores` | The screen shows the score changes. | 2 seconds, or 4 for Music, the first and last rounds, a new lead, a tie for first or a host reaction. |

- The read time of a text is the length of its clip. Without a clip, it is 2 seconds plus
  0.06 seconds for each character of the text.
- A phase waits at most 30 seconds for a clip. A `reveal` phase (answer and fact) lasts at most
  9 seconds, for both voice playback and silent read time.
- Once all eligible connected players confirm a pick, a longer countdown drops to three
  seconds. A shorter countdown keeps its remaining time. Editing never restarts the timer.
- One tap saves a vote in every game. The phone hides each submitted pick after one second. **Change answer** opens the options
  without highlighting the previous choice. The last distinct confirmed pick counts. A change
  also updates the time used for speed points and tie breaks.
- At zero the phone closes voting and text entry. The host waits one second for deliveries
  in flight before scoring. A pause freezes the clock, including any remaining delivery time.
- Submitted text stays locked. Hogwash counts a nonempty draft at the deadline. Open Book
  requires an explicit submission for personal replies.
- Each phase has an id. The host ignores a message from a phone that has the id of an earlier phase.

### Pause and skip

- Pause stops the timer and the voice. Phones show "Paused". Continue starts the timer again with the
  time that was left. A clip that the pause stopped starts again from its start.
- "Skip question" ends the question with no points for all players. "Skip mode" ends the mode and
  keeps the points of the questions that are complete.
- The players get the points of a question when its `scores` phase starts. A skip before that gives
  no points. A skip in the `scores` phase or in the `intro` phase only ends that phase.
- When the host or the lead skips a question, the host page records the item in a list of flagged
  items. A skip in the `scores` phase records no item, because the question is complete. The host or
  the lead can also flag the current item without a skip, also in the `scores` phase. The host
  screen can save the list as a JSON file for a later review of the packs.
- After the host recovers a game, players reconnect and the host selects Continue.
  A round with sketches, personal responses or private music returns to the lobby on a reload.
  This includes those active or parked rounds in a Mix and queued private music.
- For a recoverable Mix with player-written lies, the host discards the text on reload.
  Writing starts over on the same question with 40 seconds. An unfinished vote scores
  nothing and the game moves on. A completed vote counts once, even during the reveal.
  A standalone Hogwash game restores its drafts and votes.

### Points

- The number of questions and votes determines the scoring opportunity. For example,
  Music with Both awards up to 2,000 per track and up to 60,000 over 30 tracks.
  Bonus points for fooling other players depend on the share of eligible people fooled.
- **Speed points:** in modes with a speed bonus, a correct answer gets
  `base x (0.5 + 0.5 x time left / total time)`, rounded to the nearest 10.
- Points are whole numbers. A missed Double Down in Hogwash can take a score below zero.
- **Ties:** players with equal points share the rank. If two players tie for a bonus that only one
  player can get, the game selects one of them at random.
- A rotating Mix has no last-game multiplier. Each game uses its usual scoring rules.

### Shows

- The host or lead sets up **One game** or **Mix games**. One game offers its normal lengths.
- A Mix rotates through two to five distinct games in tap order, one question per turn.
  Repeat the lineup one to four times or play 25 or 30 turns total. A fixed total stops
  partway through the last rotation if needed. Music with Both counts as one turn with
  two votes. Each game keeps its progress while the others play.
- Mix scoreboards last four seconds and announce the next playable game. All players carry
  their scores through the show, including negative balances after Double Down.
- **Skip game** removes all remaining turns of that game. If a game lacks players when
  its turn arrives, the Mix advances to the next playable turn. If none is playable,
  the host may wait for a reconnect, skip or end the show.
- The host favors unused items and then older plays within the eligible pool.

### Player text

- Player text is at most 40 characters for a lie and 60 characters for a joke answer. The phone
  removes line breaks and extra spaces.
- The host screen shows player text as plain text.

## 2. The modes

### Rapid Fire

Multiple choice, speed, and a bonus wheel. Pack: `trivia`.

- Difficulty is Mixed, Easy, Medium or Hard. Each level respects the room rating.
  Mixed usually cycles through Easy, Medium and Hard. A single Rapid Fire turn
  in a Mix can draw any level. Unheard questions take priority at every level.
- Choose 6, 10, 25 or 30 questions. Timer: 12 seconds. Four options. The screen shows the options
  when the `input` phase starts. The `reveal` phase lasts 3 to 9 seconds.
- A correct answer gets speed points with a base of 1,000 (so 500 to 1,000). A wrong answer or no
  answer gets 0.
- The final pick and its time count toward speed points and the automatic wheel.
- **Streak:** from the third correct answer in a row, each correct answer gets 100 more. A wrong
  answer or no answer ends the streak. A question that the host skips does not change the streak.
- **Wheel:** after the reveal, the wheel spins automatically for the fastest correct player. If no player is correct,
  there is no spin. With equal times, the answer that the host got first is the fastest.
- The bonus lasts six seconds including the result. The wheel has 12 wedges:

| Wedge | Count | Effect |
|---|---|---|
| +100, +200, +300, +400, +500 | 1 each | The spinner gets these points. |
| +200 | 1 more | The spinner gets these points. |
| Double | 1 | The spinner gets the points of this question a second time, with the streak points. |
| Steal 200 | 1 | The spinner takes 200 from the leader. A spinner who is the leader takes from second place. |
| Share | 2 | Each other connected player gets 100. |
| Whiff | 2 | Nothing. |

- For the Steal wedge, the leader is the player with the most points after this question. The
  spinner takes at most the points that the leader has.

### Bulls**t

Write a lie, then find the truth. In All ages, the title is **Hogwash**.
Pack: `bluff`. Minimum 3 players.

- Choose 2, 4, 25 or 30 prompts.
- **Write** (40 seconds): each player writes a lie that fills the blank. Sending a final
  answer locks it. At the deadline the last nonempty draft on each phone also counts.
- **Pick** (25 seconds) starts as soon as writing ends. The screen and the phones show the truth, the lies of the players and house
  lies, in random order. Tap an answer to vote. Select **Double down** before tapping to wager
  on that pick. **Change answer** opens a fresh ballot with Double down off. The previous
  vote and wager stand until the player taps again.
- Hard draws from the prompts with the most surprising answers. Medium uses more approachable
  prompts. Both include the truth and every distinct player lie. The game adds house lies
  only to reach six choices. Players never see their own lie on their phone.
- **Match rules:** the game compares answers without case, accents, punctuation, a leading "a",
  "an" or "the", and plural "s". It also accepts number words for numbers.
  - In ordinary phrases, "against a wall" and "against the wall" can match. A change
    to an internal article requires the other words to match without typos or word joins.
  - Typing errors: the game accepts one wrong, missing or extra letter in a word, when the typed
    word and the correct word each have 5 letters or more. The game counts the letters with the
    plural "s", so "Paris" has 5 letters. An answer can have one such letter in total.
  - Numbers must be exact. A minus sign and a decimal point are parts of a number: "-5" is not "5",
    and ".5" is "0.5". Two numbers are never one number: "1 2" is not "12".
  - Number words in two parts can be a year or two numbers: "nineteen eighty four" matches "1984",
    and "fifty fifty" matches "50/50".
  - Words that are divided in different places match: "ice cream" and "icecream".
  - When a lie matches the truth or an alias, the phone immediately confirms the 500-point
    award and sits out the pick. As with all points, the award goes on the board at scores.
    A skip before scores cancels it.
  - Lies that match each other become one answer. The players who wrote it share its points equally.
  - A lie that matches a house lie belongs to the player, and the house lie is not added.
- **Points for each prompt (budget 2,500):**
  - You pick the truth: 1,000. With Double down: 1,500.
  - A wrong Double Down costs 500 points even if the total goes below zero.
  - For each other player who picks your lie: `1,000 / (players who can pick, not counting you)`.
  - A pick of a house lie gives points to no one.
- Co-authors split the bluff bonus. Writing the truth earns 500 points.
- Show each picked lie (player or house) one at a time in ascending order of players
  fooled, with a sound cue and 4.5 seconds for a single fooled player or 5.5 seconds
  when two or more players are fooled or someone busted a Double Down on it. Then show
  unpicked player lies together in a 2.5-second summary (split across two 2.5-second
  pages if more than five player lies went unpicked). Skip unpicked house lies, and
  skip the lies phase if there are no picked lies and no unpicked player lies. The
  truth and fact stay visible for 5.5 to 9 seconds. Scores follow.

### Fine Line

- Two or more players take turns drawing from the `draw` pack. A game has 4, 8,
  25 or 30 drawings. Only the artist sees the target on their phone.
- Draw for up to 45 seconds without letters or numbers. The drawing appears on the
  big screen. Other players pick one of six similar words on their phones.
- A correct pick earns up to 1,250 points with the speed rule. The artist earns the
  average score across the guessers, including missed guesses. Reveal for six seconds.

### Open Book

- Collect private replies to 4, 6, 25 or 30 prompts from the `personal` pack. Each player
  can participate, pass on a question or just guess. Only submitted answers may appear.
- Ask for consent once. Standalone games with 4 or 6 prompts and Mix games with up
  to 4 Open Book turns collect one sheet. Otherwise divide the prompts as evenly as
  possible across at least two sheets with at most six prompts each. Collect the next
  sheet when the next Open Book turn needs it. A five-game Mix with 30 turns collects
  three replies at first and three later. Each sheet allows 30 seconds plus 20 times
  the square root of its prompt count in seconds, rounded to the nearest second.
- Spotlight one participant and a prompt. Blend (3+) uses other replies and house
  answers. Room only (5+) draws from participants. Written (4+) gives the other
  participating players 40 seconds to invent fakes. If nobody else has opted in
  and is connected, go straight to guessing. Each vote lasts up to 25 seconds.
- The subject can withdraw before reveal. A disconnected subject cancels the reveal.
  A correct guess earns 1,500 points. The subject earns 1,500 times the fraction right.
  A decoy earns up to 300 points in proportion to eligible players fooled, shared by
  its authors. A withdrawn spotlight awards no points.

### Time Stamp

Put a pin on the year. Pack: `years`.

- Length: 8 events (short: 5). Timer: 15 seconds.
- The phone has a slider for the years of the pack range, with buttons for one year less and more.
- Points: the exact year gets 1,250. Other answers get `1,000 x (1 - years off / 15)`, and 0 when the
  answer is 15 or more years off. No answer gets 0.
- Reveal: the screen shows the pins of all players on the timeline, then moves a marker to the year.

### The Grid

A grid of categories. Pack: `trivia`.

- Length: 4 categories with 3 tiles each (short: 3 categories). Tile values: 300, 600, 900. A tile of
  a higher value has a more difficult question.
- The player with the lowest score picks the next tile (10 seconds, then the game picks). The game
  picks the first tile at random.
- All players answer each tile. Four options. Timer: 15 seconds. A correct answer gets the tile value.
  A wrong answer gets 0.
- **Hot tiles:** 2 tiles are hot (short: 1). The players learn this after the pick. Before the
  question, each player selects a stake: 1, 2 or 3 times the tile value (10 seconds, default 1).
  A correct answer gets the stake. A wrong answer loses half of the stake.
- **Last Stand:** after the grid, the screen shows the category of one last question. Each player
  selects a stake from 0 to 1,000 in steps of 100 (15 seconds, default 0). A correct answer gets the
  stake. A wrong answer loses the stake.

### The Climb

Logic puzzles that get more difficult. Pack: `puzzles`.

- Length: 7 rungs (short: 5, without rungs 2 and 4). Rung values: 400, 600, 900, 1,300, 1,800, 2,300,
  2,700. Timer: 40 seconds. Four options, or a number.
- A correct answer gets the rung value.
- Each player has one **rope**. The first wrong answer or missing answer uses the rope: the player
  gets 0 for this rung and continues.
- The second wrong answer ends the climb of the player. The player keeps all points. On the next
  rungs, this player gets 100 for each correct answer.

### Hedge

Divide your chips between the answers. Pack: `trivia`.

- Length: 6 questions (short: 4). Question values: 1,000, 1,000, 1,500, 1,500, 2,000, 2,000 (short:
  the first four). Timer: 20 seconds. Four options.
- Each player has 4 chips for each question and puts each chip on an option. All 4 chips must be
  placed. If the timer ends first, the chips that are not placed are lost.
- Points: `question value x chips on the correct option / 4`. With all 4 chips on the correct option,
  the player gets 1.25 times the question value.

### Ballpark

Give a range for a number. Pack: `numbers`.

- Length: 6 questions (short: 4). Timer: 25 seconds.
- Each player enters a low number and a high number. The answer is a **hit** when the true number is
  in the range, the ends included.
- Each question has a `span` in its pack entry. The span is the width of a range that is only just
  useful.
- Points for a hit: `1,300 x max(0.1, 1 - width of the range / span)`. A hit with a width of 0 gets
  1,500. A miss gets 0.
- **Back a range** (3 or more players, 15 seconds): the screen shows all ranges without the result.
  Each player backs the range of one other player. If that range is a hit, the backer gets half of the
  points that the range gets.

### Punchline

Write the funniest answer. Pack: `prompts`. Minimum 3 players.

- Length: 3 prompts (short: 2).
- **Write** (45 seconds): all players answer the same prompt.
- **Vote** (30 seconds): the screen shows all answers without names, in random order. Equal answers
  become one answer, and their writers share the points. Each player gives a gold medal (3 medal
  points) and a silver medal (1 medal point) to two answers of other players. With 3 players, each
  player gives only a gold medal.
- Points for each prompt: `3,333 x medal points of the answer / (3 x number of voters who can vote
  for it)`.
- A player without an answer can vote but gets no points.

### Saboteur

The group answers together. One secret player wants the group to fail. Pack: `trivia`.
Minimum 4 players.

- Length: 6 questions (short: 4). Timer: 20 seconds. Four options.
- At the start, the game selects one player as the saboteur. Only the phone of the saboteur shows the
  role, and it shows the correct option of each question.
- Each player votes for an option. During the timer, the screen shows the number of votes for each
  option, without names. The option with the most votes is the group answer. In a tie, the option
  that reached that number first is the group answer.
- A correct group answer adds 1,000 to the pot.
- **Accuse** (after the last question, 30 seconds of talk, then a 20 second vote): each player votes
  for one other player. The saboteur is caught when the saboteur has more votes than each other
  player.
- Points, full length:
  - Each loyal player: the pot, plus 2,000 if the saboteur is caught, plus 2,000 for a vote for the
    saboteur.
  - The saboteur: 1,000 for each wrong group answer, plus 4,000 if not caught.
- Short length: the bonus values are 1,300 and 1,300 for loyal players, and 2,700 for the saboteur.

### Odd One Out

One player does not get the prompt. Pack: `oddone`. Minimum 3 players.

- Length: 3 rounds (short: 2). In each round, the game selects one player as the odd one. A player is
  not the odd one twice in a mode, unless there are fewer players than rounds.
- Each round uses one of these prompt types:
  - **Word:** all players answer a question with one word. The odd one sees only a hint, such as
    "an object".
  - **Scale:** all players select a number from 1 to 10 for a statement. The odd one sees only
    "Select a number from 1 to 10".
  - **Pick:** all players pick a player for a question. The odd one sees only "Pick a player".
- **Answer** (20 seconds). Then the screen shows the prompt and all answers with names.
- **Talk** (45 seconds, the lead can end it). Then **vote** (20 seconds): each player votes for one
  other player. The odd one is caught when the odd one has more votes than each other player.
- Points for each round (budget 3,333):
  - Each other player: 2,333 for a vote for the odd one, plus 1,000 if the odd one is caught.
  - The odd one: `3,333 x other players who did not vote for the odd one / other players`.

### Music

Choose 5, 10, 15, 20, 25 or 30 tracks, up to the number available. Each pick has four choices.
Title asks for the song. Year asks for the decade or the exact year. Both asks for
the title and then the date. The built-in mixes use artist clues. Blind listening uses host audio and conceals the credits until reveal.

- Allow four seconds to read the clue. Title and Year give players 20 seconds for one
  pick. Both gives them 14 seconds to identify the song, then 20 seconds for the date.
  The last confirmed tap in each phase counts.
  Videos with titles can use either or both picks. The visible TV player may show the title
  or date. Place the DJ window on another screen to keep those details off the TV.
- For video, wait up to 45 seconds for the selected clip to start. Allow 2.5 seconds to
  listen before offering choices. Keep the song playing through both picks, the
  reveal and the scoreboard. Fade out over the final 1.5 seconds of scores. A skip
  stops playback immediately.
  If the player cannot open, pause and let the host retry the same track. If one video
  fails before voting, try a spare without using up a question. Without a spare,
  a Year game can show a title clue on the TV. Skip a track that requires audio.
  A skip gives no points.
- Reveal the credits for six seconds. Every correct answer earns 1,000 points.
  Each track extends the streak only when all its picks are correct. A partial
  result in Both earns points for the correct pick and resets the streak.

### Music Round

Watch a clip, then answer. Pack: `music`. The host must turn YouTube on.

- Length: 5 clips (short: 3). The clip plays for at most 20 seconds in a player that all can see.
- Then a question with four options. Timer: 15 seconds. First answer counts.
- A correct answer gets speed points with a base of 2,000 (so 1,000 to 2,000).
- If a video cannot play, the game takes the next clip. If no clip can play, the mode ends.

## 3. Summary

| Mode | Minimum players | Full length | Short length | Pack |
|---|---|---|---|---|
| Rapid Fire | 2 | 10, 25 or 30 questions | 6 | `trivia` |
| Bulls**t | 3 | 4, 25 or 30 prompts | 2 | `bluff` |
| Music | 2 | 10, 15, 20, 25 or 30 tracks | 5 | `music-year` |
| Fine Line | 2 | 8, 25 or 30 drawings | 4 | `draw` |
| Open Book | 3 | 6, 25 or 30 prompts | 4 | `personal` |
| Time Stamp | 2 | 8 events | 5 | `years` |
| The Grid | 2 | 12 tiles and Last Stand | 9 tiles and Last Stand | `trivia` |
| The Climb | 2 | 7 rungs | 5 | `puzzles` |
| Hedge | 2 | 6 questions | 4 | `trivia` |
| Ballpark | 2 | 6 questions | 4 | `numbers` |
| Punchline | 3 | 3 prompts | 2 | `prompts` |
| Saboteur | 4 | 6 questions | 4 | `trivia` |
| Odd One Out | 3 | 3 rounds | 2 | `oddone` |
| Music Round | 2 | 5 clips | 3 | `music` |

## 4. Checks on these rules

Score simulations for Rapid Fire and Hogwash use 3, 6 and 10 players of different skill. A perfect
player always answers correctly after one quarter of the timer. The simulations check that

- a perfect player gets between 8,000 and 12,000 points on average in each mode of full length;
- the points of a player with the same skill change by less than 15 percent between 3 and 10 players;
- a player who answers at random gets less than 35 percent of the points of a perfect player.
