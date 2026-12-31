// Game servers on the main page. Live data comes from /api/servers.
(() => {
    "use strict";
    const list = document.getElementById("serverList"), note = document.getElementById("serversNow");
    if (!list || !note) return;

    // The picture is the map being played, otherwise the game. First match wins.
    const PICTURES = [[/dust2/, "dust2"], [/mirage/, "mirage"], [/nuke/, "nuke"], [/^surf_|surf$/, "surf"], [/acrophobia|cs2 course/, "course"], [/cs2|counter/, "cs2"], [/minecraft/, "minecraft"], [/palworld/, "palworld"], [/7 ?days/, "seven"], [/satisfactory/, "satisfactory"], [/terraria/, "terraria"]];
    const MAPS = { de_dust2: "Dust 2", de_mirage: "Mirage", de_nuke: "Nuke" };
    const open = new Set();
    let shown = "", ready = false;

    function make(tag, props = {}, ...children) {
        const element = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (value == null) continue;
            if (key.startsWith("on")) element[key] = value; else element.setAttribute(key, value);
        }
        element.append(...children.filter(child => child != null));
        return element;
    }

    function picture(server) {
        // A map only counts if there is a picture of it (the first five), then the name of the server decides.
        for (const [text, choices] of [[server.online ? server.map : "", PICTURES.slice(0, 5)], [server.name, PICTURES], [server.game, PICTURES]]) {
            const hit = choices.find(([pattern]) => pattern.test(String(text || "").toLowerCase()));
            if (hit) return "assets/servers/" + hit[1] + ".jpg";
        }
        return "assets/mascot-portrait.png";
    }

    function copyButton(label, text, then) {
        const button = make("button", { type: "button", title: "Copies " + text }, label);
        button.onclick = async () => {
            try {
                await navigator.clipboard.writeText(text);
                button.textContent = "Copied";
            } catch {
                button.textContent = text;
            }
            then?.();
            setTimeout(() => { button.textContent = label; }, 2500);
        };
        return button;
    }

    function row(server) {
        const { id, name, game, address, online, players } = server;
        const minecraft = game === "minecraft";
        const who = !online ? "Offline right now." : (players ? players + (players === 1 ? " person is" : " people are") + " playing" : "Nobody is playing yet, be the first") + (server.map ? " on " + (MAPS[server.map] || server.map) : "") + ".";

        const names = make("p", {}, server.names.length ? server.names.join(", ") : players ? players + " on right now" : "Nobody is on right now.");
        names.hidden = !open.has(id + "names");
        const help = minecraft && address ? make("p", {}, "Address copied: " + address + ". In Minecraft Java open Multiplayer, then Direct Connection, and paste it." + (id === "minecraft" ? " On a phone or Windows Bedrock add a server with the same address and port 19132." : "")) : null;
        if (help) help.hidden = !open.has(id + "help");

        const links = make("div", { class: "serverLinks" },
            /^steam:\/\//.test(server.connectUrl || "") ? make("a", { href: server.connectUrl, title: "Opens the game and joins " + name }, "Connect") : null,
            help ? copyButton("Connect", address, () => { open.add(id + "help"); help.hidden = false; }) : null,
            game === "cs2" && address ? copyButton("Console Command", "connect " + address) : null,
            !minecraft && game !== "cs2" && address ? copyButton("Copy Address", address) : null,
            make("button", {
                type: "button", "aria-expanded": String(!names.hidden),
                onclick: event => {
                    names.hidden = !names.hidden;
                    event.currentTarget.setAttribute("aria-expanded", String(!names.hidden));
                    if (names.hidden) open.delete(id + "names"); else open.add(id + "names");
                }
            }, "Players"));

        return make("article", { class: "serverRow" + (online ? "" : " down") },
            make("div", { class: "serverPic" }, make("img", { src: picture(server), alt: "", width: 640, height: 360, loading: "lazy", decoding: "async" }), make("span", {}, online ? players + "/" + (server.maxPlayers || "?") + " ONLINE" : "OFFLINE")),
            make("div", {}, make("h3", {}, name), make("p", {}, who), links, help, names));
    }

    function render(servers) {
        const total = servers.reduce((sum, server) => sum + (server.online ? server.players : 0), 0);
        note.textContent = total ? total + (total === 1 ? " person is" : " people are") + " playing right now. Pick a server and join in." : "Pick a server, hit Connect, and come play with us.";
        const print = JSON.stringify(servers);
        if (print === shown) return;
        shown = print;
        const place = server => (server.game === "cs2" ? 0 : server.game === "minecraft" ? 1 : 2);
        list.replaceChildren(...[...servers].sort((a, b) => Number(b.online) - Number(a.online) || place(a) - place(b) || b.players - a.players).map(row));
        list.classList.add("ready");
        ready = true;
    }

    async function load() {
        try {
            const response = await fetch("/api/servers", { cache: "no-store" });
            if (!response.ok) throw new Error("HTTP " + response.status);
            render((await response.json()).servers);
        } catch {
            if (ready) return;
            list.classList.add("ready");
            list.replaceChildren(make("p", { class: "serverNote" }, "The servers can’t be checked right now. Trying again in a moment."));
        }
    }

    load();
    setInterval(() => { if (!document.hidden) load(); }, 20000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });

    // The reviews and servers above a menu target load late and push it away: stay on it until the visitor scrolls.
    let target = null, until = 0;
    const hold = hash => { target = /^#[a-z]+$/.test(hash || "") ? document.querySelector(hash) : null; until = Date.now() + 6000; };
    hold(location.hash);
    document.addEventListener("click", event => { const link = event.target.closest?.('a[href^="#"]'); if (link) hold(link.getAttribute("href")); });
    for (const type of ["wheel", "touchmove", "keydown", "mousedown"]) window.addEventListener(type, () => { target = null; }, { passive: true });
    if ("ResizeObserver" in window) new ResizeObserver(() => { if (target && Date.now() < until) target.scrollIntoView({ behavior: "instant" }); }).observe(document.body);
})();
