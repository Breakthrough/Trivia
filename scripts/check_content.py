#!/usr/bin/env python3
"""Check the content packs of the game in site/content/packs. The script needs no packages.

Examples:
  python scripts/check_content.py              Check all packs and show the counts.
  python scripts/check_content.py FOLDER       Check the packs in the folder FOLDER.
  python scripts/check_content.py --print      Print all items as text lines.

The packs are trivia.json, bluff.json, years.json, music-year.json, draw.json and personal.json. Each pack is a JSON list with one item
on each line. The script always reads all packs, because it also finds an item that is in two
packs.

Each item has a tone. The tone is the lowest rating that can show the item:
  family   An All ages game (age 12 and up) shows only these items.
  mild     A Cheeky game (18+) shows the family items and the mild items.
  spicy    An R-rated game (18+) shows all items.

A finding is an error. The exit code is 0 when there are no findings and 1 when there is a
finding. A flag is not an error: it asks a person to read the item. A flag does not change the
exit code.
"""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

FOLDER = Path(__file__).resolve().parent.parent / "site" / "content" / "packs"

TOPICS = (
    "movies-tv", "music", "history", "places", "science", "animals", "food", "video-games",
    "adults-only", "weird-true", "nostalgia", "canada", "arts", "language", "sports",
    "technology", "mythology",
)
LEVELS = ("easy", "medium", "hard")
TONES = ("family", "mild", "spicy")
# An item with this topic is never a family item.
ADULT_TOPIC = "adults-only"

# For each pack: the prefix of the ids, the keys, the key of the question and the key of the answer.
PACKS = {
    "draw.json": ("dr", ("id", "tone", "words"), "words", None),
    "personal.json": ("pe", ("id", "tone", "prompt", "decoys"), "prompt", None),
    "trivia.json": ("tr", ("id", "topic", "level", "tone", "q", "a", "w", "fact", "src"), "q", "a"),
    "bluff.json": ("bl", ("id", "topic", "tone", "prompt", "truth", "aliases", "lies", "fact", "src"), "prompt", "truth"),
    "years.json": ("yr", ("id", "topic", "tone", "q", "year", "fact", "src"), "q", "year"),
    "music-year.json": ("my", ("id", "tone", "title", "artist", "year", "mix", "src"), "title", "year"),
}
# For each key that holds a list of texts: the permitted numbers of texts.
LISTS = {"words": (6, 6), "decoys": (6, 6), "w": (3, 3), "aliases": (0, 8), "lies": (7, 7)}
# For each pack: the minimum number of family items. An All ages game needs this many items.
LEAST_FAMILY = {"draw.json": 40, "personal.json": 40, "trivia.json": 30, "bluff.json": 12, "years.json": 20, "music-year.json": 12}

MOST_QUESTION = 140
MOST_ANSWER = 40
MOST_FACT = 200
MOST_TRUTH_WORDS = 4
FIRST_YEAR = 1950
LAST_YEAR = datetime.now(timezone.utc).year
BLANK = "____"

# If the right answer is the longest one too often, players can guess it. Pure chance is 0.25
# with four answers and 0.17 with six answers.
MOST_LONGEST = 0.4

# Two questions are probably the same when they share this part of their important words.
SHARED_WITH_SAME_ANSWER = 0.5
SHARED = 0.85
SMALL_WORDS = frozenset(
    "a an and are as at by did do does first for from had has have how in is it its many most name named of on "
    "one or people that the their to was were what when where which who whose with year you your".split())

ARTICLES = frozenset(("a", "an", "the"))

# An answer that is not a real choice.
NOT_A_CHOICE = re.compile(r"\b(?:all|none|both|any|each) of (?:the|these|those)\b|\bnone of them\b", re.IGNORECASE)

# A family item must not contain one of these words. The script compares whole words only.
# The list is short on purpose, so that plain facts pass. Thus it does not contain words that
# are also names or neutral words, for example dick, cock, hell, sex, naked, opium, weed and crack.
FAMILY_WORDS = frozenset((
    # Swear words.
    "arse arsehole ass asses asshole assholes bastard bastards bitch bitches bollocks bugger bullshit crap damn "
    "dickhead fuck fucked fucker fucking goddamn motherfucker piss pissed pissing shit shits shitty slut wank "
    "wanker wanking whore "
    # Sex words.
    "blowjob boob boobs brothel brothels condom condoms dildo dildos erection erections handjob hooker hookers "
    "horny masturbate masturbation nipple nipples nudes orgasm orgasms orgies orgy penis penises porn porno "
    "pornographic pornography prostitute prostitutes prostitution semen sexy stripper strippers striptease "
    "testicle testicles threesome tits vagina vaginas viagra vibrator vibrators "
    # Drug words.
    "bong bongs cannabis cocaine hashish heroin junkie lsd marijuana meth methamphetamine"
).split())

# The game has a limit: no explicit sexual description. These words do not break the limit, but
# a person must read each item that contains one of them.
FLAG_WORDS = re.compile(
    r"\b(?:sex\w*|penis\w*|vagina\w*|genital\w*|testicle\w*|scrot\w*|breast\w*|boob\w*|tit|tits|nipple\w*|"
    r"butthole\w*|anus\w*|anal|oral|orgasm\w*|erect\w*|arous\w*|ejaculat\w*|masturbat\w*|intercourse|"
    r"semen|sperm\w*|condom\w*|dildo\w*|vibrator\w*|porn\w*|erotic\w*|nude\w*|naked|strip(?:per|ped|tease)\w*|"
    r"prostitut\w*|brothel\w*|hooker\w*|orgy|orgies|fetish\w*|kink\w*|horny|lewd|fuck\w*|cock|cocks|dick|dicks|"
    r"pussy|cum|blowjob\w*|handjob\w*|viagra)\b",
    re.IGNORECASE)


def simplify(text):
    """Returns the text in small letters, without accents and punctuation."""
    text = unicodedata.normalize("NFKD", str(text).lower())
    return " ".join(re.findall(r"[a-z0-9]+", "".join(char for char in text if not unicodedata.combining(char))))


def answer_key(text):
    """Returns a short form of an answer. Two answers with the same short form are the same answer.

    The short form has no articles, and each long word has no "s" at its end.
    """
    words = [word for word in simplify(text).split() if word not in ARTICLES]
    return " ".join(word[:-1] if len(word) > 3 and word.endswith("s") else word for word in words)


def is_text(value):
    """Tells if the value is a text that is not empty, with no spaces at an end and no double space."""
    return isinstance(value, str) and value != "" and value.strip() == value and "  " not in value and value.isprintable()


def texts_of(name, item):
    """Returns all texts of an item that a player can see or type."""
    keys = PACKS[name][1]
    return [text for key in keys if key not in ("id", "topic", "level", "tone", "src", "year", "mix")
            for text in (item[key] if isinstance(item[key], list) else [item[key]])]


def read_pack(path):
    """Returns the items of a pack and the findings about the layout of the file."""
    data = path.read_bytes()
    findings = []
    if not data.isascii():
        findings.append("the file must be ASCII; write each other character as a \\u escape")
    text = data.decode("utf-8")
    items = json.loads(text)
    if not isinstance(items, list):
        raise ValueError("the file is not a JSON list")
    lines = text.split("\n")
    if lines[-1] == "":
        lines.pop()
    try:
        rows = [json.loads(line[:-1] if line.endswith(",") else line) for line in lines[1:-1]]
    except ValueError:
        rows = None
    if "\r" in text or lines[0] != "[" or lines[-1] != "]" or rows != items:
        findings.append("the file must have [ on the first line, ] on the last line and one item on each other line")
    return items, findings


def check_item(name, item):
    """Returns the findings about one item. The findings do not need other items."""
    prefix, keys, question_key, _ = PACKS[name]
    if not isinstance(item, dict) or set(item) != set(keys):
        return [f"the keys must be exactly {', '.join(keys)}"]
    for key in keys:
        value = item[key]
        if key in LISTS:
            least, most = LISTS[key]
            if not isinstance(value, list) or not least <= len(value) <= most or not all(map(is_text, value)):
                size = str(least) if least == most else f"{least} to {most}"
                return [f"{key} must be a list of {size} texts; a text is not empty and has no spaces at an end"]
        elif key == "year":
            if type(value) is not int:
                return ["year must be a whole number"]
        elif not is_text(value):
            return [f"{key} must be a text that is not empty, with no spaces at an end and no double space"]

    findings = []
    if not re.fullmatch(prefix + r"-\d{4}", item["id"]):
        findings.append(f"the id must look like {prefix}-0001")
    if "topic" in keys and item["topic"] not in TOPICS:
        findings.append(f"the topic {item['topic']} does not exist")
    if item["tone"] not in TONES:
        findings.append(f"the tone {item['tone']} does not exist")
    if "level" in keys and item["level"] not in LEVELS:
        findings.append(f"the level {item['level']} does not exist")
    if "mix" in keys:
        if item["mix"] not in ("rock", "oldies", "modern", "hits"):
            findings.append("unknown music mix")
        if (item["year"] >= 2000) != (item["mix"] == "modern"):
            findings.append("songs released from 2000 onward belong in the modern mix")
        if item["mix"] == "oldies" and item["year"] >= 1980:
            findings.append("Rare Oldies must predate 1980")

    if "src" in item:
        parts = urlsplit(item["src"])
        if parts.scheme != "https" or "." not in parts.netloc or re.search(r"[\s<>\"]", item["src"]):
            findings.append("src must be one https URL")

    question = item[question_key]
    if len(question) > MOST_QUESTION:
        findings.append(f"{question_key} has {len(question)} characters; the limit is {MOST_QUESTION}")
    if "artist" in keys and len(item["artist"]) > MOST_QUESTION:
        findings.append(f"artist has {len(item['artist'])} characters; the limit is {MOST_QUESTION}")
    if "fact" in keys and len(item["fact"]) > MOST_FACT:
        findings.append(f"fact has {len(item['fact'])} characters; the limit is {MOST_FACT}")
    answers = [text for key in ("a", "w", "truth", "aliases", "lies", "words", "decoys") if key in item
               for text in (item[key] if isinstance(item[key], list) else [item[key]])]
    for text in answers:
        if len(text) > MOST_ANSWER:
            findings.append(f"the answer {text!r} has {len(text)} characters; the limit is {MOST_ANSWER}")
        if NOT_A_CHOICE.search(text):
            findings.append(f"the answer {text!r} is not a real choice")
    texts = texts_of(name, item)
    if any("<" in text or ">" in text for text in texts):
        findings.append("the characters < and > are not permitted")

    if item["tone"] == "family":
        if item.get("topic") == ADULT_TOPIC:
            findings.append(f"an item with the topic {ADULT_TOPIC} cannot have the tone family")
        words = sorted({word for text in texts for word in re.findall(r"[a-z]+", text.lower())} & FAMILY_WORDS)
        if words:
            findings.append(f"an item with the tone family cannot contain these words: {', '.join(words)}")

    if name in ("draw.json", "personal.json"):
        if item["tone"] != "family":
            findings.append("drawing sets and personal prompts must be family safe")
        if len({answer_key(text) for text in answers}) != 6:
            findings.append("the six alternatives must all be different")
        if name == "draw.json" and any(len(text) > 24 for text in answers):
            findings.append("drawing choices must fit in 24 characters")
    elif name == "trivia.json":
        if len({answer_key(choice) for choice in (item["a"], *item["w"])}) != 4:
            findings.append("the four choices are not different")
        if len(simplify(item["a"])) > 3 and f" {simplify(item['a'])} " in f" {simplify(question)} ":
            findings.append("the question contains the right answer")
    elif name == "bluff.json":
        if question.count(BLANK) != 1 or question.count("_") != len(BLANK):
            findings.append(f"the prompt must have exactly one blank, written as {BLANK}")
        if not 1 <= len(item["truth"].split()) <= MOST_TRUTH_WORDS:
            findings.append(f"the truth must have 1 to {MOST_TRUTH_WORDS} words")
        truths = {answer_key(text) for text in (item["truth"], *item["aliases"])}
        if len(truths) != 1 + len(item["aliases"]):
            findings.append("an alias is the same as the truth or as a different alias")
        lies = [answer_key(lie) for lie in item["lies"]]
        for lie, key in zip(item["lies"], lies):
            if key in truths:
                findings.append(f"the lie {lie!r} is the same as the truth or an alias")
        if len(set(lies)) != len(lies):
            findings.append("two lies are the same")
        if len(simplify(item["truth"])) > 3 and f" {simplify(item['truth'])} " in f" {simplify(question)} ":
            findings.append("the prompt contains the truth")
    else:
        if not FIRST_YEAR <= item["year"] <= LAST_YEAR:
            findings.append(f"the year must be from {FIRST_YEAR} to {LAST_YEAR}")
        if str(item["year"]) in question or str(item["year"]) in item.get("artist", ""):
            findings.append("the question contains the year")
    return findings


def is_longest(name, item):
    """Tells if the right answer is longer than each other answer of the item."""
    if name == "trivia.json":
        return len(item["a"]) > max(map(len, item["w"]))
    if name == "bluff.json":
        return len(item["truth"]) > max(map(len, item["lies"]))
    return False


def find_doubles(entries):
    """Returns the findings about items that are almost the same. The items can be in different packs."""
    findings = []
    texts = []
    singles = {}
    prompts = {}
    for name, item in entries:
        if name in ("draw.json", "personal.json"):
            key = tuple(sorted(map(answer_key, item["words"]))) if "words" in item else simplify(item["prompt"])
            if key in prompts:
                findings.append(f"{name}: {item['id']}: duplicates {prompts[key]}")
            prompts[key] = item["id"]
            continue
        # Two artists can release different singles with the same title.
        if name == "music-year.json":
            single = (simplify(item["title"]), simplify(item["artist"]))
            if single in singles:
                findings.append(f"{name}: {item['id']}: the artist and title match {singles[single]}")
            singles[single] = item["id"]
            continue
        _, _, question_key, answer = PACKS[name]
        words = set(simplify(item[question_key]).split()) - SMALL_WORDS
        texts.append((name, item["id"], words, answer_key(item[answer])))
    for index, (name, id_, words, answer) in enumerate(texts):
        for other_name, other_id, other_words, other_answer in texts[:index]:
            limit = SHARED_WITH_SAME_ANSWER if answer == other_answer else SHARED
            if words and len(words & other_words) >= limit * len(words | other_words):
                findings.append(f"{name}: {id_}: the question is almost the same as {other_id} in {other_name}")
    return findings


def find_flags(entries):
    """Returns the flags. A flag asks a person to read an item."""
    flags = []
    sources = {}
    for name, item in entries:
        words = sorted({word.lower() for text in texts_of(name, item) for word in FLAG_WORDS.findall(text)})
        if words:
            flags.append(f"{name}: {item['id']}: read this item for the explicit-sex limit (words: {', '.join(words)})")
        if "src" not in item:
            continue
        source = item["src"].split("#")[0].rstrip("/").lower()
        if source in sources:
            flags.append(f"{name}: {item['id']}: the source is the same as for {sources[source]}; "
                         "make sure that the two items are not the same fact")
        else:
            sources[source] = item["id"]
    return flags


def check_packs(folder):
    """Returns the correct items as (pack name, item) pairs, the findings and the flags."""
    entries, findings, ids = [], [], set()
    for name in PACKS:
        path = folder / name
        try:
            items, problems = read_pack(path)
        except (OSError, ValueError) as error:
            findings.append(f"{name}: {error}")
            continue
        findings += [f"{name}: {problem}" for problem in problems]
        good = []
        for number, item in enumerate(items, 1):
            label = item.get("id") if isinstance(item, dict) and isinstance(item.get("id"), str) else None
            problems = check_item(name, item)
            if label is not None and label in ids:
                problems.append("the id is not unique")
            ids.add(label)
            findings += [f"{name}: {label or f'item {number}'}: {problem}" for problem in problems]
            if not problems:
                good.append(item)
        if not good:
            findings.append(f"{name}: the pack has no correct items")
        elif sum(is_longest(name, item) for item in good) / len(good) > MOST_LONGEST:
            findings.append(f"{name}: the right answer is the longest one too often")
        family = sum(item["tone"] == "family" for item in good)
        if family < LEAST_FAMILY[name]:
            findings.append(f"{name}: the pack has {family} correct items with the tone family; "
                            f"the minimum is {LEAST_FAMILY[name]}")
        entries += [(name, item) for item in good]
    unknown = sorted(path.name for path in folder.glob("*.json") if path.name not in PACKS)
    findings += [f"{name}: the script does not know this pack" for name in unknown]
    return entries, findings + find_doubles(entries), find_flags(entries)


def format_counts(entries):
    """Returns the counts for each pack, topic, level and tone as text."""
    lines = []
    for name, (_, keys, _, _) in PACKS.items():
        items = [item for pack, item in entries if pack == name]
        columns = [("level", level) for level in LEVELS if "level" in keys] + [("tone", tone) for tone in TONES]
        lines.append(f"{name}: {len(items)} items")
        lines.append(f"  {'topic':14}" + "".join(f"{value:>8}" for _, value in columns) + f"{'all':>8}")
        for topic in ((*TOPICS, "all") if "topic" in keys else ("all",)):
            rows = [item for item in items if topic in ("all", item.get("topic", "music"))]
            counts = [sum(item[key] == value for item in rows) for key, value in columns]
            lines.append(f"  {topic:14}" + "".join(f"{count:8}" for count in (*counts, len(rows))))
        tones = Counter(item["tone"] for item in items)
        lines.append("  Items for each tone: " + ", ".join(f"{tone} {tones[tone]}" for tone in TONES)
                     + f". The minimum for family is {LEAST_FAMILY[name]}.")
        if items and name in ("trivia.json", "bluff.json"):
            share = sum(is_longest(name, item) for item in items) / len(items)
            lines.append(f"  The right answer is the longest one in {share:.0%} of the items.")
        if items and "year" in keys:
            decades = Counter(item["year"] // 10 * 10 for item in items)
            lines.append("  Items for each decade: " + ", ".join(f"{decade}s {decades[decade]}" for decade in sorted(decades)))
    return "\n".join(lines)


def format_line(name, item):
    """Returns one item as a text line."""
    _, keys, _, _ = PACKS[name]
    fields = (" / ".join(item[key]) if isinstance(item[key], list) else str(item[key]) for key in keys)
    return " | ".join(fields)


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--print", action="store_true", dest="show", help="print the correct items as text lines")
    parser.add_argument("folder", nargs="?", type=Path, default=FOLDER, help="the folder with the packs")
    options = parser.parse_args(arguments)
    # The Windows console cannot show all characters.
    sys.stdout.reconfigure(errors="backslashreplace")
    entries, findings, flags = check_packs(options.folder)
    if options.show:
        for name, item in entries:
            print(format_line(name, item))
    else:
        print(format_counts(entries))
        for flag in flags:
            print(f"FLAG {flag}")
    for finding in findings:
        print(finding)
    print(f"{len(entries)} correct items, {len(findings)} findings, {len(flags)} flags")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
