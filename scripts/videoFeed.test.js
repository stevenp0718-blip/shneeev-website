// Runs entirely offline: YouTube and the website are replaced with fakes.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { findLatestLongFormVideos } = require("./updateVideos");

const item = (id, day, extra = {}) => ({
    id,
    snippet: { title: id, publishedAt: `2026-12-${day}T00:00:00Z`, liveBroadcastContent: "none", ...extra.snippet },
    contentDetails: { duration: extra.duration || "PT8M" },
    status: { privacyStatus: extra.privacy || "public" }
});

function fakeYouTube(pages) {
    const all = new Map(pages.flat().map(video => [video.id, video]));
    return {
        playlistItems: {
            list: async ({ playlistId, pageToken }) => {
                assert.strictEqual(playlistId, "UUJuA9lf14Cg8sxqkx-a4n8g");
                const page = Number(pageToken || 0);
                return { data: {
                    items: pages[page].map(video => ({ contentDetails: { videoId: video.id } })),
                    nextPageToken: page + 1 < pages.length ? String(page + 1) : undefined
                } };
            }
        },
        videos: { list: async ({ id }) => ({ data: { items: id.map(value => all.get(value)) } }) }
    };
}

async function testFindingVideos() {
    const ids = async pages => (await findLatestLongFormVideos(fakeYouTube(pages))).map(video => video.id);
    assert.deepStrictEqual(await ids([
        [item("short", "25", { duration: "PT3M" }), item("private", "24", { privacy: "private" }),
            item("unlisted", "24", { privacy: "unlisted" }),
            item("live", "23", { snippet: { liveBroadcastContent: "live" } }), item("older", "20")],
        [item("newest", "22"), item("oldest", "10"), item("middle", "21")]
    ]), ["newest", "middle", "older"]);
    assert.deepStrictEqual(await ids([[item("only", "01")]]), ["only"]);
}

async function testWebsiteFeed() {
    const source = fs.readFileSync(path.join(__dirname, "..", "script.js"), "utf8").replace(/\r\n/g, "\n");
    const code = source.match(/async function fetchFeed\(type\) \{[\s\S]*?\n\}/)[0];
    const load = async respond => {
        const calls = [];
        const context = vm.createContext({
            Date, AbortController, setTimeout, clearTimeout, Error, Array,
            fetch: async url => { calls.push(url.split("?")[0]); return respond(url); }
        });
        vm.runInContext(code, context);
        return { result: await context.fetchFeed("videos").catch(error => error), calls };
    };
    const good = { ok: true, json: async () => ["video"] };
    const isLive = url => url.startsWith("/api/");

    assert.deepStrictEqual((await load(() => good)).calls, ["/api/feed"]);
    for (const failure of [
        () => ({ ok: false, status: 502 }),
        () => { throw new Error("offline"); },
        () => ({ ok: true, json: async () => ({ error: "Feed unavailable." }) }),
        () => ({ ok: true, json: async () => { throw new Error("not JSON"); } })
    ]) {
        const { result, calls } = await load(url => isLive(url) ? failure() : good);
        assert.deepStrictEqual([...result], ["video"]);
        assert.deepStrictEqual(calls, ["/api/feed", "/videos.json"]);
    }
    assert.match((await load(() => ({ ok: false }))).result.message, /unavailable/);
    assert(!source.includes("onclick="), "Inline handlers are blocked by the site's security policy.");
}

(async () => {
    await testFindingVideos();
    await testWebsiteFeed();
    console.log("Video lookup and website feed tests passed.");
})().catch(error => {
    console.error(error);
    process.exit(1);
});
