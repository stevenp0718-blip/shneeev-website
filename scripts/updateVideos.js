const fs = require("fs");
const {
    createOrUpdateReviewPage,
    parseReviewDescription
} = require("./reviewPageGenerator");
const {
    createOrUpdateListPage,
    parseListDescription
} = require("./listPageGenerator");

const API_KEY = process.env.YOUTUBE_API_KEY;
const CHANNEL_ID = "UCJuA9lf14Cg8sxqkx-a4n8g";
// Every channel has an uploads playlist whose ID is the channel ID with UU instead of UC.
const UPLOADS_PLAYLIST_ID = CHANNEL_ID.replace(/^UC/, "UU");
const MAX_RESULTS = 3;
const SHORTS_MAX_SECONDS = 180;
const PAGE_SIZE = 50;
const MAX_PAGES = 5;

// The two YouTube reads this needs, without any outside package: packages would run
// in the same job that may publish the site. Errors never contain the key.
function youtubeApi(key) {
    const list = resource => async params => {
        const query = new URLSearchParams();
        for (const [name, value] of Object.entries(params)) {
            if (value !== undefined) query.set(name, [].concat(value).join(","));
        }
        const response = await fetch(`https://www.googleapis.com/youtube/v3/${resource}?${query}`, {
            headers: { "X-Goog-Api-Key": key },
            signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) throw new Error(`YouTube ${resource} failed: HTTP ${response.status}`);
        return { data: await response.json() };
    };
    return { playlistItems: { list: list("playlistItems") }, videos: { list: list("videos") } };
}

async function updateVideos() {
    if (!API_KEY) {
        throw new Error("Missing YOUTUBE_API_KEY secret.");
    }

    const youtube = youtubeApi(API_KEY);

    const latestVideos = await findLatestLongFormVideos(youtube);
    // Never replace the homepage list with an empty one.
    if (!latestVideos.length) throw new Error("YouTube returned no full-length videos.");

    const existingVideos = fs.existsSync("videos.json")
        ? JSON.parse(fs.readFileSync("videos.json", "utf8"))
        : [];
    const existingReviews = fs.existsSync("reviews.json")
        ? JSON.parse(fs.readFileSync("reviews.json", "utf8"))
        : existingVideos.filter(video => video.reviewPath);
    const reviewMetadata = new Map(
        [...existingReviews, ...existingVideos]
            .filter(video => video.reviewPath)
            .map(video => [
                new URL(video.url).searchParams.get("v"),
                {
                    reviewPath: video.reviewPath,
                    verdict: video.verdict,
                    contentType: video.contentType
                }
            ])
    );

    const videos = latestVideos.map(video => {
        const videoId = video.id;
        const metadata = reviewMetadata.get(videoId);
        const reviewData = parseReviewDescription(video.snippet.description);
        const listData = parseListDescription(video.snippet.description);
        const videoRecord = {
            title: video.snippet.title,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            thumbnail:
                video.snippet.thumbnails.maxres?.url ||
                video.snippet.thumbnails.high?.url ||
                video.snippet.thumbnails.medium?.url ||
                video.snippet.thumbnails.default?.url,
            published: video.snippet.publishedAt,
            duration: formatDuration(video.contentDetails?.duration)
        };
        const generatedReviewPath = reviewData
            ? createOrUpdateReviewPage(videoRecord, reviewData)
            : null;
        const generatedListPath = !reviewData && listData
            ? createOrUpdateListPage(videoRecord, listData)
            : null;
        const generatedPagePath = generatedReviewPath || generatedListPath;
        const contentType = generatedReviewPath
            ? "review"
            : generatedListPath
                ? "ranked-list"
                : metadata?.contentType;

        return {
            ...videoRecord,
            ...((generatedPagePath || metadata?.reviewPath)
                ? { reviewPath: generatedPagePath || metadata.reviewPath }
                : {}),
            ...((reviewData?.verdict || metadata?.verdict)
                ? { verdict: reviewData?.verdict || metadata.verdict }
                : {}),
            ...(contentType ? { contentType } : {})
        };
    });

    const reviewCatalog = new Map(
        existingReviews
            .filter(video => video.reviewPath)
            .map(video => [
                new URL(video.url).searchParams.get("v"),
                video
            ])
    );
    for (const video of videos.filter(video => video.reviewPath)) {
        reviewCatalog.set(
            new URL(video.url).searchParams.get("v"),
            video
        );
    }
    const reviews = [...reviewCatalog.values()]
        .sort((a, b) => new Date(b.published) - new Date(a.published));

    fs.writeFileSync(
        "videos.json",
        JSON.stringify(videos, null, 2)
    );
    fs.writeFileSync(
        "reviews.json",
        JSON.stringify(reviews, null, 2)
    );

    console.log(`Updated ${videos.length} homepage videos and ${reviews.length} searchable reviews.`);
}

// Reads the uploads playlist instead of search: new videos appear sooner and it
// costs about 2 quota units per run instead of over 100.
async function findLatestLongFormVideos(youtube) {
    const found = new Map();
    let pageToken;

    for (let page = 0; page < MAX_PAGES && found.size < MAX_RESULTS; page += 1) {
        const response = await youtube.playlistItems.list({
            part: ["contentDetails"],
            playlistId: UPLOADS_PLAYLIST_ID,
            maxResults: PAGE_SIZE,
            pageToken
        });
        const ids = (response.data.items || [])
            .map(item => item.contentDetails?.videoId)
            .filter(Boolean);

        if (ids.length) {
            const detailsResponse = await youtube.videos.list({
                part: ["contentDetails", "snippet", "status"],
                id: ids
            });

            for (const video of detailsResponse.data.items || []) {
                if (video.status?.privacyStatus !== "public") continue;
                if (video.snippet?.liveBroadcastContent !== "none") continue;
                if (durationInSeconds(video.contentDetails?.duration) <= SHORTS_MAX_SECONDS) continue;
                found.set(video.id, video);
            }
        }

        pageToken = response.data.nextPageToken;
        if (!pageToken) break;
    }

    if (found.size < MAX_RESULTS) {
        console.warn(`Only found ${found.size} long-form videos after checking ${MAX_PAGES} pages.`);
    }

    return [...found.values()]
        .sort((a, b) => new Date(b.snippet.publishedAt) - new Date(a.snippet.publishedAt))
        .slice(0, MAX_RESULTS);
}

function formatDuration(isoDuration) {
    if (!isoDuration) return "0:00";
    const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    const hours = Number(match?.[1] || 0);
    const minutes = Number(match?.[2] || 0);
    const seconds = Number(match?.[3] || 0);
    const totalMinutes = hours * 60 + minutes;
    return `${totalMinutes}:${String(seconds).padStart(2, "0")}`;
}

function durationInSeconds(isoDuration) {
    if (!isoDuration) return 0;
    const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    const hours = Number(match?.[1] || 0);
    const minutes = Number(match?.[2] || 0);
    const seconds = Number(match?.[3] || 0);
    return hours * 3600 + minutes * 60 + seconds;
}

if (require.main === module) {
    updateVideos().catch(error => {
        console.error(error);
        process.exit(1);
    });
}

module.exports = { findLatestLongFormVideos, youtubeApi };
