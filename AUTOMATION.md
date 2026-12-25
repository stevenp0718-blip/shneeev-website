# How shneeev.com runs itself

Read this before changing anything. This repo is public and the site is served from its root, so never put keys or private details in any file.

## What happens after a video upload

1. The Cloudflare Worker `shneeev-video-scheduler` wakes every 5 minutes. It starts the GitHub workflow when the YouTube feed shows a new upload, or when 10 minutes have passed since the last run. It is edited in the Cloudflare dashboard, not here; `docs/cloudflare-video-scheduler.js` is only a reference copy.
2. `.github/workflows/update-videos.yml` runs. GitHub's own schedule is only a backup and is often hours late.
3. `scripts/updateVideos.js` reads the channel's uploads playlist (not search, which would use up the YouTube quota at this pace), finds the 3 newest public videos longer than 3 minutes and writes `videos.json` and `reviews.json`.
4. If the description has a review or ranked-list block, it also builds a page in `reviews/` or `lists/`.
5. The changes are pushed to `main`, and Cloudflare Pages publishes them.
6. `scripts/sendDiscordNotification.js` posts the @everyone alert through a webhook.
7. `scripts/sendReviewNotification.js` emails confirmed subscribers through Resend. It links to the page if there is one, otherwise to YouTube. The email look is in `emailHtml` there; keep it matching `publication.css`.
8. The sent lists are saved, so nobody is alerted twice.

The NEW badge is worked out in `script.js` and lasts 7 days.

## Things that break easily

- **YouTube descriptions are input.** Everything from the `THIS IS USED FOR PAGE AUTOMATION ON MY WEBSITE` heading down is read by the site. Other text belongs above it.
- **Review block:** needs Official Product Link (https), Verdict (PASS or FAIL) and Short Verdict. Included Extras, Price, Review Type and `Spec Name:` lines are optional.
- **Ranked lists:** see `RANKED-LIST-TEMPLATE.md`.
- **`discord-notified-videos.json` and `notified-videos.json`** stop repeat alerts. Never empty or delete them. Videos older than 14 days are never announced.
- **Page addresses come from the video title.** Renaming a recent review video creates a second page.
- **Pages without the `AUTO-GENERATED` comment** were edited by hand and are never overwritten.
- **Commission wording:** if a description says a code may earn a commission, the page says so too. Keep that true.
- **Changing `script.js`:** also change its `?v=` number in `index.html`. Browsers keep the old copy for up to 4 hours otherwise.
- `functions/api/feed.js` reads `videos.json` and `reviews.json` from `main` on GitHub, so the repo must stay public with that name. If it fails, `script.js` uses the copy published with the site.

## Newsletter signup

`newsletter.js` sends to `functions/api/subscribe.js` (bot check, limits, confirmation email), then `functions/api/confirm.js` adds the person to Resend. Temporary signup records are in the Cloudflare KV binding `NEWSLETTER_KV`.

## Where the keys live (names only)

- **GitHub Actions secrets:** `YOUTUBE_API_KEY`, `DISCORD_WEBHOOK_URL`, `RESEND_API_KEY`, `RESEND_SEGMENT_ID`
- **Cloudflare Pages:** `RESEND_API_KEY`, `TURNSTILE_SECRET`, `RESEND_SEGMENT_ID`
- **Cloudflare Worker:** `GITHUB_TOKEN`. If it expires, new videos are only picked up by the slow backup.

## Making a change safely

1. Work on a branch. Pushing it runs `npm test` with no keys, so nothing can be sent.
2. Never start "Update YouTube Videos" just to test. On `main` it can send real alerts.
3. Merge to `main` only after the tests pass. That publishes the site.
4. To undo, revert the commit. Do not roll back the two sent lists.

If an alert fails, the run now shows as failed and tries again on the next check.
