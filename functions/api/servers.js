// The game servers for the main page: asks the status page and passes on only what the page shows.
const HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
};

export async function onRequestGet() {
    try {
        const response = await fetch("https://status.shneeev.com/api/status", {
            headers: { Accept: "application/json" },
            cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 10, "300-599": 0 } },
            signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) return json({ error: "Servers unavailable." }, 502);

        const { servers } = await response.json();
        if (!Array.isArray(servers)) return json({ error: "Servers unavailable." }, 502);
        return json({ servers: servers.map(pick) });
    } catch {
        return json({ error: "Servers unavailable." }, 502);
    }
}

export function onRequest() {
    return json({ error: "Method not allowed." }, 405);
}

function pick(s) {
    return {
        id: s.id, name: s.name, game: s.game, address: s.address, connectUrl: s.connectUrl,
        online: Boolean(s.online), map: s.map, version: s.version, players: s.players || 0,
        maxPlayers: s.maxPlayers || 0,
        names: (s.playerList || []).slice(0, 24).map(player => player.name || "Player")
    };
}

function json(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: HEADERS });
}
