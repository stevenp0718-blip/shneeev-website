const fs = require("fs");
const path = require("path");

const SITE = "https://shneeev.com";
const root = path.join(__dirname, "..");
const videosPath = path.join(root, "videos.json");
const notifiedPath = path.join(root, "notified-videos.json");

// Never email about an old video that reappears in videos.json
// (for example because a newer one was deleted).
const MAX_AGE_DAYS = 14;

function videoId(url) {
    return new URL(url).searchParams.get("v");
}

function escapeHtml(value = "") {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
}

function isRecent(video, now = Date.now()) {
    const age = now - new Date(video.published).getTime();
    return Number.isFinite(age) && age <= MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}

function pendingVideos(videos, notified, now = Date.now()) {
    return [...videos].reverse().filter(video => {
        const id = videoId(video.url);
        return id && !notified.has(id) && isRecent(video, now);
    });
}

// A video can have a review page, a ranked guide page, or no page at all.
function describe(video, pageReady = true) {
    const hasPage = Boolean(video.reviewPath) && pageReady;
    if (hasPage && video.contentType === "ranked-list") {
        return { kind: "guide", heading: "NEW GUIDE", button: "Read the Full Guide", link: `${SITE}/${video.reviewPath}` };
    }
    if (hasPage) {
        return { kind: "review", heading: "NEW REVIEW", button: "Read the Full Review", link: `${SITE}/${video.reviewPath}` };
    }
    return { kind: "video", heading: "NEW VIDEO", button: "Watch the Video", link: video.url };
}

function buildBroadcast(video, segmentId, pageReady = true) {
    const { kind, heading, button, link } = describe(video, pageReady);
    const title = escapeHtml(video.title);
    const url = escapeHtml(link);
    const verdict = { pass: "PASS", fail: "FAIL" }[video.verdict];
    const verdictMarkup = kind === "review" && verdict
        ? `<p style="color:#9cab9f;font-size:18px">SHNEEEV Scale: <strong style="color:#f5f8f6">${verdict}</strong></p>`
        : "";

    return {
        segment_id: segmentId,
        from: "SHNEEEV <updates@updates.shneeev.com>",
        reply_to: "business@shneeev.com",
        // Resend limits broadcast names to 70 characters. Keep the full
        // title in the subject while using a safely shortened internal name.
        name: `New ${kind}: ${video.title}`.slice(0, 70),
        subject: `New SHNEEEV ${kind}: ${video.title}`,
        send: true,
        html: `<!doctype html><html><body style="margin:0;background:#07110b;color:#f5f8f6;font-family:Arial,sans-serif"><div style="max-width:620px;margin:auto;padding:42px 22px"><p style="color:#6fe39a;font-weight:800;letter-spacing:.18em">${heading}</p><a href="${url}"><img src="${escapeHtml(video.thumbnail)}" alt="" width="620" style="display:block;width:100%;border-radius:18px"></a><h1 style="font-size:34px;line-height:1.1">${title}</h1>${verdictMarkup}<p style="margin:30px 0"><a href="${url}" style="display:inline-block;background:#65d88f;color:#07110b;padding:15px 22px;border-radius:999px;font-weight:700;text-decoration:none">${button}</a></p><p style="color:#78877d;font-size:13px;line-height:1.6">You received this because you confirmed review alerts at shneeev.com. <a href="{{{RESEND_UNSUBSCRIBE_URL}}}" style="color:#9ee6b7">Unsubscribe</a></p></div></body></html>`
    };
}

// The page is pushed just before this runs, so wait until it is really live.
// Checks for the video ID because unknown addresses can still return a page.
async function pageIsLive(video, { attempts = 12, delayMs = 15000 } = {}) {
    if (!video.reviewPath) return false;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await fetch(`${SITE}/${video.reviewPath}?check=${Date.now()}`, { cache: "no-store" });
            if (response.ok && (await response.text()).includes(videoId(video.url))) return true;
        } catch {
            // Try again below.
        }
        if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return false;
}

async function main({ wait } = {}) {
    const apiKey = process.env.RESEND_API_KEY;
    const segmentId = process.env.RESEND_SEGMENT_ID;
    if (!apiKey || !segmentId) {
        throw new Error("Resend credentials are unavailable; no emails were sent.");
    }

    const videos = JSON.parse(fs.readFileSync(videosPath, "utf8"));
    const notified = new Set(JSON.parse(fs.readFileSync(notifiedPath, "utf8")));
    let failures = 0;

    for (const video of pendingVideos(videos, notified)) {
        const id = videoId(video.url);
        try {
            const pageReady = await pageIsLive(video, wait);
            if (video.reviewPath && !pageReady) {
                console.warn(`Page for ${id} is not live yet; linking to YouTube instead.`);
            }
            const response = await fetch("https://api.resend.com/broadcasts", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                    "Idempotency-Key": `review-${id}`
                },
                body: JSON.stringify(buildBroadcast(video, segmentId, pageReady))
            });
            if (!response.ok) {
                throw new Error(`Resend broadcast failed for ${id} (${response.status}): ${await response.text()}`);
            }
            // Save after every email so a later failure cannot cause a repeat.
            notified.add(id);
            fs.writeFileSync(notifiedPath, `${JSON.stringify([...notified], null, 2)}\n`);
            console.log(`Emailed subscribers about ${id}.`);
        } catch (error) {
            failures += 1;
            console.error(error.message);
        }
    }

    if (failures) throw new Error(`${failures} subscriber email(s) failed.`);
}

if (require.main === module) {
    main().catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}

module.exports = { buildBroadcast, describe, isRecent, main, pendingVideos };
