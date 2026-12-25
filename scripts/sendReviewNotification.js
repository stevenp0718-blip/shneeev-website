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
        return { kind: "guide", heading: "New guide", button: "Read the full guide", link: `${SITE}/${video.reviewPath}` };
    }
    if (hasPage) {
        return { kind: "review", heading: "New review", button: "Read the full review", link: `${SITE}/${video.reviewPath}` };
    }
    return { kind: "video", heading: "New video", button: "Watch the video", link: video.url };
}

// Same look as the website (publication.css): charcoal, off-white, plain Arial,
// square corners and underlined links. Email apps need the styles inline.
function emailHtml({ heading, title, url, button, verdictMarkup, thumbnail }) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#181818">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#181818" style="background:#181818">
<tr><td align="center" style="padding:0 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#101010" style="max-width:620px;background:#101010;color:#f0eee8;font-family:Arial,Helvetica,sans-serif;font-weight:400;text-align:left">
<tr><td align="center" style="padding:28px 26px 22px;border-bottom:1px solid #41413f">
<a href="${SITE}/" style="color:#f0eee8;font-size:26px;line-height:1.1;text-decoration:none">shneeev</a>
<div style="margin-top:5px;color:#aaa8a1;font-size:12px;line-height:1.4">Equipment Reviews</div>
</td></tr>
<tr><td style="padding:32px 26px 38px">
<p style="margin:0 0 12px;color:#aaa8a1;font-size:14px;line-height:1.5">${heading}</p>
<h1 style="margin:0 0 24px;color:#f0eee8;font-size:34px;line-height:1.15;font-weight:400">${title}</h1>
<a href="${url}" style="color:#f0eee8"><img src="${thumbnail}" alt="" width="568" style="display:block;width:100%;height:auto;border:0;margin:0 0 24px"></a>
${verdictMarkup}
<p style="margin:0"><a href="${url}" style="display:inline-block;padding:0 0 4px;border-bottom:1px solid #f0eee8;color:#f0eee8;font-size:16px;line-height:1.5;text-decoration:none">${button}</a></p>
</td></tr>
<tr><td style="padding:22px 26px 30px;border-top:1px solid #41413f;color:#aaa8a1;font-size:13px;line-height:1.6">You received this because you confirmed review alerts at shneeev.com. <a href="{{{RESEND_UNSUBSCRIBE_URL}}}" style="color:#f0eee8;text-decoration:underline">Unsubscribe</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function buildBroadcast(video, segmentId, pageReady = true) {
    const { kind, heading, button, link } = describe(video, pageReady);
    const title = escapeHtml(video.title);
    const url = escapeHtml(link);
    const verdict = { pass: "PASS", fail: "FAIL" }[video.verdict];
    const verdictMarkup = kind === "review" && verdict
        ? `<p style="margin:0 0 24px;padding:16px 0;border-top:1px solid #41413f;border-bottom:1px solid #41413f;color:#aaa8a1;font-size:16px;line-height:1.5">shneeev Scale: <span style="color:#f0eee8">${verdict}</span></p>`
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
        html: emailHtml({ heading, title, url, button, verdictMarkup, thumbnail: escapeHtml(video.thumbnail) })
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
