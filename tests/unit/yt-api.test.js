// Synthetic YouTube metadata. No live requests, external scripts, playback or account.
import { assert, assertEqual, test } from "../harness.js";
import {
  CLIENT_ID_META,
  CLIENT_ID_STORAGE_KEY,
  configuredClientId,
  createYouTubeClient,
  inspectImportSource,
  mapYouTubeVideos,
  parseImportSource,
  parseReleaseYear,
  publicTracks,
  readRememberedClientId,
  sanitizeClientId,
  writeRememberedClientId,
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

async function failure(promise, matches, code) {
  try { await promise; }
  catch (error) {
    assert(matches.test(error.message), "Expected a helpful error, got: " + error.message);
    assert(!error.message.includes("fixture"), "Error must not contain private request details");
    if (code) assertEqual(error.code, code);
    return error;
  }
  throw new Error("Request unexpectedly succeeded");
}

function fakeGoogle(state) {
  return async () => {
    state.loads = (state.loads || 0) + 1;
    return {
      initTokenClient(config) {
        state.config = config;
        return { requestAccessToken(request) {
          state.requests = state.requests || [];
          state.requests.push(request);
          state.lastRequest = request;
          if (state.onRequest) {
            state.onRequest(config, request);
            return;
          }
          if (state.throwStart) throw new Error("fixture start failed");
          if (state.blocked) config.error_callback({ type: "popup_failed_to_open" });
          else if (state.closed) config.error_callback({ type: "popup_closed" });
          else if (state.oauthError) config.callback({ error: state.oauthError });
          else config.callback({
            access_token: state.token || "fixture-token",
            expires_in: state.expiresIn ?? 300,
            scope: state.denied ? "" : config.scope,
          });
        } };
      },
      hasGrantedAllScopes(response, scope) { return response.scope === scope; },
      revoke(token, done) {
        state.revokedTokens = state.revokedTokens || [];
        state.revokedTokens.push(token);
        state.revoked = token === (state.token || "fixture-token");
        done({ successful: !state.revokeError });
      },
    };
  };
}

function memoryStorage(fail = false) {
  const map = new Map();
  return {
    getItem(key) {
      if (fail) throw new Error("blocked");
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (fail) throw new Error("blocked");
      map.set(key, String(value));
    },
    removeItem(key) {
      if (fail) throw new Error("blocked");
      map.delete(key);
    },
    size: () => map.size,
  };
}

test("import sources include music browse URLs, videos, playlists and explicit likes", () => {
  assertEqual(parseImportSource("https://music.youtube.com/browse/VL" + list + "?x=1"), { listId: list });
  assertEqual(parseImportSource("https://www.youtube.com/watch?v=" + id(1) + "&list=" + list), { listId: list });
  assertEqual(parseImportSource("OLAK5uy_fixture"), { listId: "OLAK5uy_fixture" });
  assertEqual(parseImportSource("https://music.youtube.com/playlist?list=LM"), { likes: true });
  assertEqual(parseImportSource("https://music.youtube.com/browse/VLLM"), { likes: true });
  assertEqual(parseImportSource("VLLL"), { likes: true });
  assertEqual(parseImportSource("https://youtu.be/" + id(1) + "?t=1m4s&list=LL"), { ...row(1), startSeconds: 64 });
  assertEqual(parseImportSource("https://music.youtube.com/playlist?list=RDCLAK5uy_fixture"), null);
  assertEqual(parseImportSource("https://youtube.com.invalid/playlist?list=" + list), null);
  assertEqual(parseImportSource("https://youtube.com/playlist?list=WL"), null);
  assertEqual(inspectImportSource("https://music.youtube.com/playlist?list=RDCLAK5uy_fixture").reason, "radio");
  assertEqual(inspectImportSource("https://youtube.com/playlist?list=WL").reason, "watch-later");
  assertEqual(inspectImportSource("https://music.youtube.com/browse/MPREb_1234567890").reason, "album-browse");
  assertEqual(inspectImportSource("https://youtube.com/playlist?list=LL123456789012").reason, "likes");
  assertEqual(inspectImportSource("https://youtu.be/" + id(1) + "\nhttps://youtu.be/" + id(2)).reason, "multiple");
  assertEqual(inspectImportSource("   ").reason, "empty");
});

test("client ID config reads host meta, rejects placeholders and saves only by opt-in", () => {
  const valid = "123456789012-abcDEF_99.apps.googleusercontent.com";
  assertEqual(sanitizeClientId("  " + valid + "  "), valid);
  for (const bad of ["", "   ", "YOUR_CLIENT_ID", "placeholder", "REPLACE_ME", "bad id", "<client>", "id\nline"]) {
    assertEqual(sanitizeClientId(bad), "");
  }
  const fakeDoc = (content) => ({
    querySelector(selector) {
      if (selector !== 'meta[name="' + CLIENT_ID_META + '"]') return null;
      return content === null ? null : { getAttribute: (name) => name === "content" ? content : null };
    },
  });
  assertEqual(configuredClientId(fakeDoc(null)), "");
  assertEqual(configuredClientId(fakeDoc("PLACEHOLDER")), "");
  assertEqual(configuredClientId(fakeDoc("  " + valid + " ")), valid);

  const storage = memoryStorage();
  assertEqual(readRememberedClientId(storage), "");
  assert(writeRememberedClientId(valid, false, storage));
  assertEqual(storage.size(), 0);
  assert(writeRememberedClientId(valid, true, storage));
  assertEqual(storage.getItem(CLIENT_ID_STORAGE_KEY), valid);
  assertEqual(readRememberedClientId(storage), valid);
  assert(writeRememberedClientId(valid, false, storage));
  assertEqual(storage.size(), 0);
  assertEqual(readRememberedClientId(storage), "");
  assert(!writeRememberedClientId(valid, true, memoryStorage(true)));
  assertEqual(readRememberedClientId(memoryStorage(true)), "");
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
    assert(ids.length <= 50, "videos.list batch must stay at or below 50 IDs");
    return ok(ids.slice(0, 50).reverse().map((key) => video(Number(key.slice(4)))).filter((v) => v.id !== id(42)));
  } });
  const result = await client.importSongs(list, { apiKey: "fixture-key" });
  assertEqual(calls.length, 20);
  assertEqual(calls.filter((path) => path.endsWith("/videos")).length, 10);
  assertEqual([result.tracks.length, result.skipped, result.blocked, result.duplicates, result.limited], [498, 2, 1, 1, true]);
  assertEqual([result.tracks[0].videoId, result.tracks.at(-1).videoId], [id(0), id(499)]);
});

test("sparse lists page past 10 pages safely up to 500 and guard against empty or cyclic tokens", async () => {
  // 15 sparse pages of 10 items + 2 empty pages -> 150 items total, 3 video batches of 50.
  let videoBatches = [];
  let pageCount = 0;
  const sparseClient = createYouTubeClient({ fetcher: async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/playlistItems")) {
      const page = Number(searchParams.get("pageToken") || 0);
      pageCount++;
      if (page === 3 || page === 8) return ok([], String(page + 1));
      const group = page > 8 ? page - 2 : page > 3 ? page - 1 : page;
      const items = Array.from({ length: 10 }, (_, i) => ({ contentDetails: row(group * 10 + i) }));
      return ok(items, page < 16 ? String(page + 1) : undefined);
    }
    const ids = searchParams.get("id").split(",");
    videoBatches.push(ids.length);
    return ok(ids.map((key) => video(Number(key.slice(4)))));
  } });
  const sparse = await sparseClient.importSongs(list, { apiKey: "fixture-key" });
  assertEqual([pageCount, sparse.tracks.length, sparse.limited], [17, 150, false]);
  assertEqual(videoBatches, [50, 50, 50]);

  // 26 sparse pages of 20 items -> safely capped at 500 items with 10 video batches of 50.
  videoBatches = [];
  const cappedClient = createYouTubeClient({ fetcher: async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/playlistItems")) {
      const page = Number(searchParams.get("pageToken") || 0);
      const items = Array.from({ length: 20 }, (_, i) => ({ contentDetails: row(page * 20 + i) }));
      return ok(items, String(page + 1));
    }
    const ids = searchParams.get("id").split(",");
    videoBatches.push(ids.length);
    return ok(ids.map((key) => video(Number(key.slice(4)))));
  } });
  const capped = await cappedClient.importSongs(list, { apiKey: "fixture-key" });
  assertEqual([capped.tracks.length, capped.limited], [500, true]);
  assertEqual(videoBatches, Array(10).fill(50));

  // Endless empty pages stop cleanly at the consecutive empty-page cap with zero videos.list calls.
  let emptyCalls = 0;
  let videoCalls = 0;
  const emptyClient = createYouTubeClient({ fetcher: async (url) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith("/videos")) videoCalls++;
    emptyCalls++;
    return ok([], "next-" + emptyCalls);
  } });
  const emptyResult = await emptyClient.importSongs(list, { apiKey: "fixture-key" });
  assertEqual([emptyResult.tracks.length, emptyResult.limited, videoCalls], [0, true, 0]);
  assert(emptyCalls <= 6, "Empty pagination must stop promptly");

  // Repeating page token cycle stops immediately without looping.
  let cycleCalls = 0;
  const cycleClient = createYouTubeClient({ fetcher: async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/playlistItems")) {
      cycleCalls++;
      const token = searchParams.get("pageToken") || "";
      return ok([{ contentDetails: row(cycleCalls) }], token === "A" ? "B" : "A");
    }
    const ids = searchParams.get("id").split(",");
    return ok(ids.map((key) => video(Number(key.slice(4)))));
  } });
  const cycled = await cycleClient.importSongs(list, { apiKey: "fixture-key" });
  assertEqual([cycleCalls, cycled.limited], [3, true]);

  // Pathological 1-item-per-page sparse list stops safely at the page cap.
  let singleCalls = 0;
  const singleClient = createYouTubeClient({ fetcher: async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/playlistItems")) {
      singleCalls++;
      return ok([{ contentDetails: row(singleCalls) }], "p-" + singleCalls);
    }
    const ids = searchParams.get("id").split(",");
    return ok(ids.map((key) => video(Number(key.slice(4)))));
  } });
  const single = await singleClient.importSongs(list, { apiKey: "fixture-key" });
  assertEqual([singleCalls, single.tracks.length, single.limited], [50, 50, true]);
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
  assertEqual(state.lastRequest, { prompt: "" });
  assertEqual(await client.playlists(), [{ id: list, title: "My songs" }]);
  const result = await client.importSongs("likes", { apiKey: "fixture-key" });
  assertEqual(result.tracks.map((item) => item.videoId), [id(1), id(2)]);
  assertEqual([result.skipped, result.blocked, result.nonMusic, result.likes], [1, 0, 1, true]);
  assertEqual(calls[2].searchParams.get("playlistId"), "LL");
  assert(calls.every(({ init }) => init.headers.Authorization === "Bearer fixture-token" && !init.headers["X-Goog-Api-Key"]));
  assert(!JSON.stringify(client).includes("fixture"));
  assert(await client.disconnect());
  assert(state.revoked && !client.connected());
  await failure(client.playlists(), /Connect/);
});

test("prepared GIS runs requestAccessToken synchronously with return or choose-account prompts", async () => {
  const state = { loads: 0 };
  let syncInvoked = false;
  state.onRequest = (config) => {
    syncInvoked = true;
    config.callback({ access_token: "fixture-token", expires_in: 300, scope: config.scope });
  };
  const client = createYouTubeClient({ identity: fakeGoogle(state) });
  assert(!client.ready() && state.loads === 0);
  assert(await client.prepare());
  assert(client.ready() && state.loads === 1);
  const first = client.connect("fixture-client");
  assert(syncInvoked, "connect must invoke requestAccessToken synchronously once GIS is prepared");
  await first;
  assertEqual(state.lastRequest, { prompt: "" });
  const firstSession = client.session();
  assert(firstSession > 0);
  await failure(client.connect("fixture-client", { prompt: "select_account" }), /Disconnect/, "already_connected");
  await client.disconnect();
  assertEqual(client.session(), 0);
  syncInvoked = false;
  const second = client.connect("fixture-client", { prompt: "select_account" });
  assert(syncInvoked);
  await second;
  assertEqual(state.lastRequest, { prompt: "select_account" });
  assert(client.session() > firstSession);
  assertEqual(state.loads, 1);
});

test("popup recovery, abort on close/disconnect and late token revocation prevent leaks", async () => {
  const state = { blocked: true };
  const client = createYouTubeClient({ identity: fakeGoogle(state) });
  await failure(client.connect("fixture-client"), /pop-ups/, "popup_blocked");
  state.blocked = false;
  state.oauthError = "interaction_required";
  await failure(client.connect("fixture-client"), /Choose account/, "interaction_required");
  state.oauthError = "invalid_client";
  await failure(client.connect("fixture-client"), /client ID/, "invalid_client");
  state.oauthError = "";

  // Hanging popup aborted by AbortSignal (dialog close) and late callback token revoked.
  let lateCallback;
  state.onRequest = (config) => { lateCallback = config.callback; };
  const controller = new AbortController();
  const pending = failure(client.connect("fixture-client", { signal: controller.signal }), /cancelled/, "cancelled");
  controller.abort();
  await pending;
  assert(!client.connected());
  lateCallback({ access_token: "fixture-late-token", expires_in: 300, scope: state.config.scope });
  assertEqual(state.revokedTokens, ["fixture-late-token"]);
  assert(!client.connected());

  // Hanging popup cancelled by disconnect and timed-out popup rejected cleanly.
  const waiting = failure(client.connect("fixture-client"), /cancelled/, "cancelled");
  await client.disconnect();
  await waiting;
  await failure(client.connect("fixture-client", { timeoutMs: 20 }), /timed out/, "popup_timeout");
});

test("clock expiry blocks stale account reads without falling back to an API key", async () => {
  let clock = 100000;
  const state = { expiresIn: 120 };
  const client = createYouTubeClient({
    identity: fakeGoogle(state),
    now: () => clock,
    fetcher: async () => { throw new Error("should not call network when expired"); },
  });
  await client.connect("fixture-client");
  assert(client.connected() && !client.expired());
  clock += 120000;
  assert(client.expired());
  assert(!client.connected());
  assertEqual(client.session(), 0);
  await failure(client.playlists(), /expired/, "expired");
  await failure(client.importSongs("likes", { apiKey: "fixture-key" }), /expired/, "expired");
  await failure(client.importSongs(list, { apiKey: "fixture-key", requireAuth: true }), /expired/, "expired");
});

test("denied scope, closed popup, access expiry and HTTP/non-JSON/network errors remain safe", async () => {
  const state = { closed: true };
  let mode = "json";
  const client = createYouTubeClient({ identity: fakeGoogle(state), fetcher: async () => {
    if (mode === "network") throw new TypeError("fixture offline");
    if (mode === "non-json") return { status: state.status, ok: state.status === 200, json: async () => { throw new SyntaxError("fixture html"); } };
    if (mode === "null-json") return { status: 200, ok: true, json: async () => null };
    return {
      status: state.status,
      ok: state.status >= 200 && state.status < 300,
      json: async () => ({ error: { message: "fixture", errors: state.reason ? [{ reason: state.reason }] : [] } }),
    };
  } });
  await failure(client.connect("fixture"), /pop-ups/, "popup_closed");
  state.closed = false;
  state.denied = true;
  await failure(client.connect("fixture"), /not granted/, "access_denied");
  state.denied = false;
  await client.connect("fixture");
  state.status = 401;
  await failure(client.playlists(), /expired/, "expired");
  assert(!client.connected());
  assert(client.expired());
  assert(!await client.disconnect());
  assert(!client.expired());

  state.status = 429;
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /limit/, "rate_limit");
  mode = "non-json";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /limit/, "rate_limit");

  mode = "json";
  state.status = 403;
  state.reason = "quotaExceeded";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /limit/, "rate_limit");
  state.reason = "accessNotConfigured";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /not enabled/, "forbidden");
  state.reason = "ipRefererBlocked";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /referrer/, "forbidden");
  state.reason = "forbidden";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /403/, "forbidden");
  mode = "non-json";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /403/, "forbidden");

  // Signed-in 403 reports account/playlist permission failure without leaking fixture details.
  await client.connect("fixture");
  mode = "json";
  state.status = 403;
  state.reason = "insufficientPermissions";
  await failure(client.playlists(), /403/, "forbidden");
  await client.disconnect();

  mode = "non-json";
  state.status = 200;
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /unexpected response/, "invalid_response");
  mode = "null-json";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /unexpected response/, "invalid_response");
  mode = "network";
  await failure(client.importSongs(list, { apiKey: "fixture-key" }), /Could not reach YouTube/, "network");

  await failure(client.importSongs("https://youtube.com/playlist?list=WL", { apiKey: "fixture-key" }), /Watch Later/, "private_source");
  await failure(client.importSongs("https://music.youtube.com/playlist?list=RDCLAK5uy_fixture", { apiKey: "fixture-key" }), /Radio/, "unsupported_source");

  const cancelled = new AbortController();
  cancelled.abort();
  await failure(client.importSongs(list, { apiKey: "fixture-key", signal: cancelled.signal }), /cancelled/, "cancelled");
});

test("public oEmbed import reports rate limit, 403, network and non-JSON cleanly", async () => {
  const catalog = [{ title: "Tom Sawyer", artist: "Rush", year: 1981 }];
  const entries = [row(1), row(2), row(3), row(4)];
  let calls = 0;
  const mixed = await publicTracks(entries, {
    catalog,
    fetcher: async (url, init) => {
      calls++;
      assertEqual(init.credentials, "omit");
      assertEqual(init.redirect, "error");
      if (url.searchParams.get("url").endsWith(id(1))) {
        return { ok: true, status: 200, json: async () => ({ title: "Rush - Tom Sawyer", author_name: "Studio" }) };
      }
      if (url.searchParams.get("url").endsWith(id(2))) return { ok: false, status: 403, json: async () => ({}) };
      if (url.searchParams.get("url").endsWith(id(3))) return { ok: true, status: 200, json: async () => { throw new SyntaxError("html"); } };
      return { ok: false, status: 429, json: async () => ({}) };
    },
  });
  assertEqual([calls, mixed.tracks.length, mixed.tracks[0].year, mixed.forbidden, mixed.invalidResponses, mixed.limited],
    [4, 1, 1981, 1, 1, true]);

  const offline = await publicTracks([row(1), row(2)], {
    fetcher: async () => { throw new TypeError("offline"); },
  });
  assertEqual([offline.tracks.length, offline.networkErrors, offline.attempted], [0, 2, 2]);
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
