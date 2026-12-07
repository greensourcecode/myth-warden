// Myth Warden's service worker (the owner's 53, 2026-11-11): the browser keeps the game's files, so a visit after the
// first starts at once and the zones seen before load with no connection.
// One cache a build: "myth-warden-" + BUILD (tools/publish.lua writes the build's id here as it publishes). A new
// build's worker takes over at once (skipWaiting, claim) and the page reloads once to be served by it
// (web/engine_template.html), so a page never runs one build's files with another's. The page itself is asked of
// the network first (the newest; the cache if there's no connection), every other file of the cache first: the
// engine's, the archive, the zones as they're fetched and the music and art the game fetches in the background after
// the start (streamed/: main/streamed.lua, 2026-11-19; the music the page's own players fetch, partOf below), so after
// one whole visit a second one has all of them offline.
// What isn't in the cache is asked of the site itself (fromSite), never answered by the browser's own HTTP cache: the
// engine's and the archive's files keep their names in every build, and the site lets a browser keep a file 10 minutes,
// so a new build's worker filling its cache from there could keep the last build's files under the new build's name.
const BUILD = "9c824f463b6e";
const CACHE = "myth-warden-" + BUILD;

// The site's own answer: "no-cache" makes the browser ask the site whether its kept copy is still the file (an unchanged
// one costs a short "not modified").
function fromSite(request) {
    return fetch(request, { cache: "no-cache" });
}

// A request for part of a file (a Range header: the page's music players, web/engine_template.html, ask for
// "bytes=0-" and on) answered from the whole file, kept in the cache as any other is: fetched whole the first time
// (asked without the header: the site's answer to it is a 206, which a cache can't keep), then the part asked for cut from it, a 206 as the site's would be (Safari plays only
// that; Chrome and Firefox take a whole 200 too).
async function partOf(request, cache) {
    let whole = await cache.match(request.url);
    if (!whole) {
        const response = await fetch(request.url, { cache: "no-cache" });
        if (response.status !== 200 || response.type !== "basic") {
            return response;
        }
        await cache.put(request.url, response.clone());
        whole = response;
    }
    const body = await whole.blob();
    const asked = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range").trim());
    let start = 0, end = body.size - 1;
    if (asked && asked[1] !== "") {
        start = Number(asked[1]);
        if (asked[2] !== "") {
            end = Math.min(end, Number(asked[2]));
        }
    } else if (asked && asked[2] !== "") {
        start = Math.max(0, body.size - Number(asked[2])); // (the last so many bytes)
    }
    if (!asked || start > end) {
        return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + body.size } });
    }
    const part = body.slice(start, end + 1);
    return new Response(part, { status: 206, headers: {
        "Content-Type": whole.headers.get("Content-Type") || body.type,
        "Content-Length": String(part.size),
        "Content-Range": "bytes " + start + "-" + end + "/" + body.size,
        "Accept-Ranges": "bytes",
    } });
}

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith("myth-warden-") && key !== CACHE) {
                await caches.delete(key);
            }
        }
        await self.clients.claim();
    })());
});

self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) {
        return;
    }
    // (the game asking which build is published, main/update_check.lua: always the site's own answer, never kept)
    if (new URL(request.url).pathname.endsWith("/sw.js")) {
        return;
    }
    if (request.mode === "navigate") {
        event.respondWith((async () => {
            try {
                const response = await fromSite(request);
                if (response.ok) {
                    (await caches.open(CACHE)).put(request, response.clone());
                }
                return response;
            } catch (problem) {
                return (await caches.match(request)) || Response.error();
            }
        })());
        return;
    }
    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        if (request.headers.has("range")) {
            return partOf(request, cache);
        }
        const kept = await cache.match(request);
        if (kept) {
            return kept;
        }
        const response = await fromSite(request);
        if (response.status === 200 && response.type === "basic") {
            cache.put(request, response.clone());
        }
        return response;
    })());
});
