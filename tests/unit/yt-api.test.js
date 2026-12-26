// Synthetic YouTube metadata. No live requests, external scripts, playback or account.
import { assert, assertEqual, test } from "../harness.js";
import {
  createYouTubeClient, mapYouTubeVideos, parseImportSource, parseReleaseYear,
} from "../../site/js/host/yt-api.js";
import { parseSongs } from "../../site/js/host/playlist.js";

const list = "PLtest_playlist_123";
const id = (index) => "TEST" + String(index).padStart(7, "0");
const row = (i) => ({ videoId: id(i) });
const video = (i, extra = {}) => ({
  id: id(i),
  snippet: {
    title: "Track " + i, channelTitle: "Artist - Topic", categoryId: "10",
    publishedAt: "2024-12-25T00:00:00Z", description: "Uploaded in 2024",
  },
  status: { privacyStatus: "public", embeddable: true },
  contentDetails: { duration: "PT3M42S" },
  ...extra,
});
const ok = (items, nextPageToken) => ({ ok: true, status: 200, json: async () => ({ items, nextPageToken }) });

async function failure(promise, matches) {
  try { await promise; }
  catch (error) {
    assert(matches.test(error.message), "Expected a helpful error");
    assert(!error.message.includes("fixture"), "Error must not contain private request details");
    return;
  }
  throw new Error("Request unexpectedly succeeded");
}

function fakeGoogle(state) {
  return async () => ({
    initTokenClient(config) {
      state.config = config;
      return { requestAccessToken() {
        if (state.closed) config.error_callback({ type: "popup_closed" });
        else config.callback({ access_token: "fixture-token", expires_in: 300, scope: state.denied ? "" : config.scope });
      } };
    },
    hasGrantedAllScopes(response, scope) { return response.scope === scope; },
    revoke(token, done) {
      state.revoked = token === "fixture-token";
      done({ successful: !state.revokeError });
    },
  });
}

test("import sources include music browse URLs, videos, playlists and explicit likes", () => {
  assertEqual(parseImportSource("https://music.youtube.com/browse/VL" + list + "?x=1"), { listId: list });
  assertEqual(parseImportSource("https://www.youtube.com/watch?v=" + id(1) + "&list=" + list), { listId: list });
  assertEqual(parseImportSource("OLAK5uy_fixture"), { listId: "OLAK5uy_fixture" });
  assertEqual(parseImportSource("https://music.youtube.com/playlist?list=LM"), { likes: true });
  assertEqual(parseImportSource("https://youtu.be/" + id(1) + "?t=1m4s&list=LL"), { ...row(1), startSeconds: 64 });
  assertEqual(parseImportSource("https://music.youtube.com/playlist?list=RDCLAK5uy_fixture"), null);
  assertEqual(parseImportSource("https://youtube.com.invalid/playlist?list=" + list), null);
  assertEqual(parseImportSource("https://youtube.com/playlist?list=WL"), null);
});

test("release dates take priority over copyright, never upload dates or random years", () => {
  assertEqual(parseReleaseYear("Released on: 1994-09-26\r\n\u2117 2020 Label"), 1994);
  assertEqual(parseReleaseYear("(P) 1988 Test label"), 1988);
  assertEqual(parseReleaseYear("\u2117 2012 Test"), 2012);
  assertEqual(parseReleaseYear("Released: 2004"), 2004);
  assertEqual(parseReleaseYear("Released on: 2019-02-29"), null);
  assertEqual(parseReleaseYear("Released: 2004\nReleased: 2012"), null);
  assertEqual(parseReleaseYear("Originally uploaded: 1987\nRemastered: 2004"), null);
});

test("Topic artist, official and remaster labels match verified releases ahead of reissues", () => {
  const catalog = [{ title: "Blue", artist: "The North", year: 1981 }];
  const videos = [1, 2, 3, 4, 5, 6].map((n) => video(n));
  videos[0].snippet = { title: "Blue (Remastered 2011)", channelTitle: "North - Topic", description: "Released on: 2011-10-01" };
  videos[1].snippet.title = "Blue";
  videos[2].snippet = { title: "North ft. Special Guest - Blue [Official Audio]" };
  videos[3].snippet = { title: "Blue - 2021 Remaster", channelTitle: "North - Topic" };
  videos[4].snippet = { title: "Cover Band - Blue (Official Video)", description: "Released: 1999" };
  const { tracks } = mapYouTubeVideos([1, 2, 3, 4, 5, 6].map(row), videos.reverse(), { catalog });
  assertEqual(tracks.map((t) => t.year), [1981, null, 1981, 1981, 1999, null]);
  assertEqual(tracks.map((t) => t.artist), ["The North", "Artist", "The North", "The North", "Cover Band", "Artist"]);
  assert(!("description" in tracks[0]) && !("snippet" in tracks[0]));
  const markup = '<a href="/watch?v=' + id(1) + '">Blue</a><a href="/channel/UC1">North - Topic</a>';
  assertEqual(parseSongs("", markup, catalog).tracks[0].year, 1981);
});

test("metadata filters inaccessible, age limited, live and region restricted videos", () => {
  const videos = Array.from({ length: 10 }, (_, i) => video(i));
  videos[0].status.embeddable = false;
  videos[1].status.privacyStatus = "private";
  videos[2].status.uploadStatus = "failed";
  videos[3].contentDetails.regionRestriction = { blocked: ["CA"] };
  videos[4].contentDetails.regionRestriction = { allowed: [] };
  videos[5].contentDetails.regionRestriction = { allowed: ["GB"] };
  videos[6].contentDetails.contentRating = { ytRating: "ytAgeRestricted" };
  videos[7].status.privacyStatus = "unlisted";
  videos[8].snippet.liveBroadcastContent = "upcoming";
  videos[9].contentDetails.duration = "P0D";
  const rows = Array.from({ length: 11 }, (_, i) => row(i));
  const result = mapYouTubeVideos(rows, videos, { region: "ca" });
  assertEqual(result.tracks.map((item) => item.videoId), [id(7)]);
  assertEqual(result.blocked, 10);
  assertEqual(mapYouTubeVideos(rows, videos).tracks.map((item) => item.videoId), [id(3), id(5), id(7)]);
});

test("host timestamps override smart offsets when in range and first pasted copy wins", async () => {
  const durations = ["PT2M", "PT1M29S", "PT1M30S", "PT12S", "PT1H2M", "P1D", undefined];
  let request;
  const client = createYouTubeClient({ fetcher: async (url, init) => {
    request = { url, init };
    return ok(durations.map((duration, i) => video(i, { contentDetails: { duration } })));
  } });
  const source = ["https://youtu.be/" + id(0) + "?t=21", "https://youtu.be/" + id(0),
    { ...row(1), year: 1998 }, row(2), { ...row(3), startSeconds: 100 }, row(4), row(5), row(6), "invalid"];
  const result = await client.importSongs(source, { apiKey: "fixture-key" });
  assertEqual(result.tracks.map((t) => t.startSeconds), [21, 22, 30, 3, 30, 30, 0]);
  assertEqual(result.tracks[1].year, 1998);
  assertEqual([result.skipped, result.duplicates, result.blocked], [2, 1, 0]);
  assertEqual(request.init.headers["X-Goog-Api-Key"], "fixture-key");
  assert(!request.url.includes("fixture-key") && !request.init.headers.Authorization);
  assertEqual(request.init.credentials, "omit");
  assertEqual(request.init.cache, "no-store");
});

test("playlist imports stop at 500, deduplicate, batch 50 and retain playlist order", async () => {
  const calls = [];
  const client = createYouTubeClient({ fetcher: async (url) => {
    const { pathname, searchParams } = new URL(url);
    calls.push(pathname);
    if (pathname.endsWith("/playlistItems")) {
      const page = Number(searchParams.get("pageToken") || 0);
      const items = Array.from({ length: 50 }, (_, i) => ({ contentDetails: row(page * 50 + i) }));
      if (page === 1) items[0].contentDetails = row(0);
      return ok(items, String(page + 1));
    }
    const ids = searchParams.get("id").split(",");
    return ok(ids.slice(0, 50).reverse().map((key) => video(Number(key.slice(4)))).filter((v) => v.id !== id(42)));
  } });
  const result = await client.importSongs(list, { apiKey: "fixture-key" });
  assertEqual(calls.length, 20);
  assertEqual(calls.filter((path) => path.endsWith("/videos")).length, 10);
  assertEqual([result.tracks.length, result.skipped, result.blocked, result.duplicates, result.limited], [498, 2, 1, 1, true]);
  assertEqual([result.tracks[0].videoId, result.tracks.at(-1).videoId], [id(0), id(499)]);
});

test("likes and playlists require explicit read-only consent, then disconnect revokes", async () => {
  const state = {};
  const calls = [];
  const client = createYouTubeClient({ identity: fakeGoogle(state), fetcher: async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    calls.push({ pathname, searchParams, init });
    if (pathname.endsWith("/playlists")) return ok([{ id: list, snippet: { title: "My songs" } }]);
    if (pathname.endsWith("/channels")) return ok([{ contentDetails: { relatedPlaylists: { likes: "LL" } } }]);
    if (pathname.endsWith("/playlistItems")) return ok([1, 2, 3].map((i) => ({ contentDetails: row(i) })));
    return ok([video(1), video(2, { snippet: { title: "Two", categoryId: "1", channelTitle: "Second - Topic" } }),
      video(3, { snippet: { title: "Other", categoryId: "1" } })]);
  } });
  await failure(client.importSongs("likes", { apiKey: "fixture-key" }), /Connect/);
  assert(!state.config && !calls.length);
  await client.connect("fixture-client");
  assert(client.connected());
  assertEqual(state.config.scope, "https://www.googleapis.com/auth/youtube.readonly");
  assertEqual(state.config.include_granted_scopes, false);
  assertEqual(await client.playlists(), [{ id: list, title: "My songs" }]);
  const result = await client.importSongs("likes", { apiKey: "fixture-key" });
  assertEqual(result.tracks.map((item) => item.videoId), [id(1), id(2)]);
  assertEqual([result.skipped, result.blocked], [1, 0]);
  assertEqual(calls[2].searchParams.get("playlistId"), "LL");
  assert(calls.every(({ init }) => init.headers.Authorization === "Bearer fixture-token" && !init.headers["X-Goog-Api-Key"]));
  assert(!JSON.stringify(client).includes("fixture"));
  assert(await client.disconnect());
  assert(state.revoked && !client.connected());
  await failure(client.playlists(), /Connect/);
});

test("denied scope, closed popup, access expiry and quota errors remain local and useful", async () => {
  const state = { closed: true };
  const client = createYouTubeClient({ identity: fakeGoogle(state), fetcher: async () => ({
    status: state.status, ok: false, json: async () => ({ error: { message: "fixture" } }),
  }) });
  await failure(client.connect("fixture"), /pop-ups/);
  state.closed = false;
  state.denied = true;
  await failure(client.connect("fixture"), /not granted/);
  state.denied = false;
  await client.connect("fixture");
  state.status = 401;
  await failure(client.playlists(), /expired/);
  assert(!client.connected());
  assert(client.expired());
  assert(!await client.disconnect());
  assert(!client.expired());
  state.status = 429;
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /limit/);
  const cancelled = new AbortController();
  cancelled.abort();
  await failure(client.importSongs(list, { apiKey: "fixture-key", signal: cancelled.signal }), /cancelled/);
});

test("disconnect discards in-flight account results even if remote revocation fails", async () => {
  let finish;
  const client = createYouTubeClient({
    identity: fakeGoogle({ revokeError: true }),
    fetcher: () => new Promise((resolve) => { finish = resolve; }),
  });
  await client.connect("fixture");
  const pending = failure(client.playlists(), /cancelled/);
  const revoked = client.disconnect();
  assert(!client.connected());
  finish(ok([{ id: list, snippet: { title: "Private" } }]));
  assert(!(await revoked));
  await pending;
});
