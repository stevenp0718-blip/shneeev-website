// Copy transcribed from the Cloudflare dashboard 2026-12-23. Not the live file. Compare with Cloudflare before reusing.
const BASE = 'https://api.github.com/repos/stevenp0718-blip/shneeev-website/actions/workflows/update-videos.yml';
export default {
  async fetch() { return new Response('Not found', { status: 404 }); },
  async scheduled(event, env) {
    if (!env.GITHUB_TOKEN) throw new Error('Scheduler credential missing');
    const headers = { Authorization: 'Bearer ' + env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'shneeev-video-scheduler' };
    const runsResponse = await fetch(BASE + '/runs?per_page=1', { headers });
    if (!runsResponse.ok) throw new Error('Workflow status failed: HTTP ' + runsResponse.status);
    const last = (await runsResponse.json()).workflow_runs[0];
    if (last && last.status !== 'completed') { console.log('Sync already pending'); return; }
    const elapsed = last ? Date.now() - Date.parse(last.created_at) : Infinity;
    // Thirty-minute fallback catches edits, late feed updates and Shorts without excess API usage.
    let shouldDispatch = elapsed >= 30 * 60 * 1000;
    if (!shouldDispatch && elapsed >= 4 * 60 * 1000) {
      try {
        const feed = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=UCJuA9lf14Cg8sxqkx-a4n8g');
        if (!feed.ok) throw new Error('Feed HTTP ' + feed.status);
        const xml = await feed.text();
        const dates = [...xml.matchAll(/<published>([^<]+)<\/published>/g)].map(m => Date.parse(m[1])).filter(Number.isFinite);
        if (!dates.length) throw new Error('Feed unavailable');
        shouldDispatch = Math.max(...dates) > Date.parse(last.created_at);
      } catch (error) { console.warn('Upload feed unavailable; 30-minute fallback remains active'); }
    }
    if (!shouldDispatch) { console.log('No new upload; skipped'); return; }
    const response = await fetch(BASE + '/dispatches', { method: 'POST', headers, body: JSON.stringify({ ref: 'main' }) });
    if (!response.ok) throw new Error('Workflow dispatch failed: HTTP ' + response.status);
    console.log('Video workflow dispatched');
  }
};
