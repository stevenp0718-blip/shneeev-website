// Runs entirely offline: fetch is replaced, so nothing is emailed or posted.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { parseReviewDescription, renderReviewPage } = require("./reviewPageGenerator");

const DAY = 24 * 60 * 60 * 1000;
const ago = days => new Date(Date.now() - days * DAY).toISOString();
const video = (id, extra = {}) => ({
    title: `Video ${id}`, url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: "https://i.ytimg.com/x.jpg", published: ago(0), duration: "9:00", ...extra
});

const block = extra => `Intro text.\n${extra}\nBusiness inquiries: business@shneeev.com\n
---THIS IS USED FOR PAGE AUTOMATION ON MY WEBSITE---\n
SHNEEEV REVIEW
Official Product Link: https://example.com/
Verdict: PASS
Short Verdict: Great mouse.
END SHNEEEV REVIEW`;

function testReviewParsing() {
    const plain = parseReviewDescription(block(""));
    assert(plain, "A missing Included line must not block the page.");
    assert.strictEqual(plain.earnsCommission, false);
    const plainHtml = renderReviewPage(video("aaaaaaaaaaa"), plain, "Mouse", "reviews/mouse/");
    assert(!plainHtml.includes("Included extras</dt>"));
    assert(!plainHtml.includes("undefined"));
    assert(plainHtml.includes("https://status.shneeev.com/"), "Review pages must keep the Servers link.");
    assert(plainHtml.includes("I receive no commission"));

    const paid = parseReviewDescription(block("CODE: SHNEEEV (5% OFF)\nUsing my code helps support the channel. I may earn a commission on qualifying purchases."));
    assert.strictEqual(paid.earnsCommission, true);
    const paidHtml = renderReviewPage(video("aaaaaaaaaaa"), paid, "Mouse", "reviews/mouse/");
    assert(!paidHtml.includes("I receive no commission"));
    assert(paidHtml.includes("may earn a commission"));

    const extras = parseReviewDescription(block("").replace("Verdict: PASS", "Verdict: PASS\nIncluded Extras: Dots"));
    assert(renderReviewPage(video("aaaaaaaaaaa"), extras, "Mouse", "reviews/mouse/").includes("<dd>Dots</dd>"));
    assert.strictEqual(parseReviewDescription("No block here."), null);
    assert.strictEqual(parseReviewDescription(block("").replace("Verdict: PASS", "")), null);
}

// Runs the real scripts in a throwaway folder with a fake network.
async function run(script, { videos, notified, respond }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shneeev-test-"));
    const list = script === "sendReviewNotification.js" ? "notified-videos.json" : "discord-notified-videos.json";
    fs.mkdirSync(path.join(dir, "scripts"));
    fs.copyFileSync(path.join(__dirname, script), path.join(dir, "scripts", script));
    fs.writeFileSync(path.join(dir, "videos.json"), JSON.stringify(videos));
    fs.writeFileSync(path.join(dir, list), JSON.stringify(notified));
    const sent = [];
    const realFetch = global.fetch;
    global.fetch = async (url, options = {}) => {
        if (options.method !== "POST") return respond.page(String(url));
        const body = JSON.parse(options.body);
        const response = respond.send(body);
        if (response.ok) sent.push(body);
        return response;
    };
    let error = null;
    try {
        await require(path.join(dir, "scripts", script)).main({ wait: { attempts: 1, delayMs: 0 } });
    } catch (caught) {
        error = caught;
    } finally {
        global.fetch = realFetch;
    }
    const saved = JSON.parse(fs.readFileSync(path.join(dir, list), "utf8"));
    fs.rmSync(dir, { recursive: true, force: true });
    return { sent, saved, error };
}

const ok = { ok: true, status: 200, text: async () => "" };
const bad = { ok: false, status: 500, text: async () => "down" };
const live = id => ({ ok: true, status: 200, text: async () => `embed/${id}` });

async function testEmails() {
    process.env.RESEND_API_KEY = "test";
    process.env.RESEND_SEGMENT_ID = "test";
    const videos = [
        video("reviewAAAAA", { reviewPath: "reviews/a/", verdict: "pass", contentType: "review" }),
        video("videoBBBBBB"),
        video("listCCCCCCC", { reviewPath: "lists/c/", contentType: "ranked-list" }),
        video("oldDDDDDDDD", { published: ago(30) }),
        video("doneEEEEEEE")
    ];
    const page = url => live(url.includes("reviews/a/") ? "reviewAAAAA" : "listCCCCCCC");
    const first = await run("sendReviewNotification.js", { videos, notified: ["doneEEEEEEE"], respond: { page, send: () => ok } });
    assert.strictEqual(first.error, null);
    assert.deepStrictEqual(first.sent.map(item => item.subject), [
        "New SHNEEEV guide: Video listCCCCCCC", "New SHNEEEV video: Video videoBBBBBB", "New SHNEEEV review: Video reviewAAAAA"
    ]);
    const [guide, plain, review] = first.sent.map(item => item.html);
    assert(!guide.includes("FAIL") && !guide.includes("Scale"));
    assert(plain.includes("https://www.youtube.com/watch?v=videoBBBBBB") && !plain.includes("Scale"));
    assert(review.includes("https://shneeev.com/reviews/a/") && review.includes("PASS"));
    assert(first.sent.every(item => item.html.includes("{{{RESEND_UNSUBSCRIBE_URL}}}")));
    assert(first.sent.every(item => !/undefined|#65d88f|border-radius/.test(item.html)), "Emails must keep the website look.");

    const again = await run("sendReviewNotification.js", { videos, notified: first.saved, respond: { page, send: () => ok } });
    assert.strictEqual(again.sent.length, 0, "Nobody may be emailed twice.");

    const partial = await run("sendReviewNotification.js", {
        videos, notified: ["doneEEEEEEE"], respond: { page, send: body => body.subject.includes("videoBBBBBB") ? bad : ok }
    });
    assert(partial.error, "A failed email must be reported.");
    assert.deepStrictEqual(partial.saved, ["doneEEEEEEE", "listCCCCCCC", "reviewAAAAA"]);

    const notLive = await run("sendReviewNotification.js", {
        videos: [videos[0]], notified: [], respond: { page: () => live("homepage"), send: () => ok }
    });
    assert(notLive.sent[0].html.includes("https://www.youtube.com/watch?v=reviewAAAAA"));
}

async function testDiscord() {
    process.env.DISCORD_WEBHOOK_URL = "https://discord.com/api/webhooks/1/test";
    const videos = [video("newAAAAAAAA"), video("newBBBBBBBB"), video("oldDDDDDDDD", { published: ago(30) })];
    const respond = { page: () => bad, send: () => ok };
    const first = await run("sendDiscordNotification.js", { videos, notified: [], respond });
    assert.strictEqual(first.error, null);
    assert.deepStrictEqual(first.sent.map(item => item.embeds[0].title), ["Video newBBBBBBBB", "Video newAAAAAAAA"]);
    assert(first.sent[0].content.startsWith("@everyone"));
    const again = await run("sendDiscordNotification.js", { videos, notified: first.saved, respond });
    assert.strictEqual(again.sent.length, 0, "Nobody may be pinged twice.");
    const failed = await run("sendDiscordNotification.js", { videos, notified: [], respond: { page: () => bad, send: () => bad } });
    assert(failed.error);
    assert.deepStrictEqual(failed.saved, []);
}

(async () => {
    testReviewParsing();
    await testEmails();
    await testDiscord();
    console.log("Review page, email and Discord tests passed.");
})().catch(error => {
    console.error(error);
    process.exit(1);
});
