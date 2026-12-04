# map — area note

The species map is an iframe of `biip-maps-web` (`${VITE_MAPS_HOST}/rusys`). It can carry a
short-lived map token from `GET /api/maps/auth`.

## Files that matter
- `src/components/map/DisplayMap.tsx` — builds the iframe `src` (`auth`, `amateur`, `species`), posts `geom` / `filterFeatures` into it, and listens for `mapIframeMsg.auth.valid === false`.
- `src/utils/hooks.ts › useMapToken` — fetches the token and keeps it in the `mapToken` cookie until `expires`. `invalidateMapToken` drops it, with a 30 s cooldown.
- `src/pages/PlacesMap.tsx` — the full-page map (`/radavieciu-zemelapis`).
- `src/pages/ObservationForm/components/ObservationMapContainer.tsx` — the map in the observation form (`showAmateur={false}`).

## Invariants
- `DisplayMap` renders `LoaderComponent` instead of the iframe while `isFetching`. Any refetch of `['mapToken']` therefore unmounts the iframe and reloads the whole maps app.
- `useMapToken` must not refetch in the background (`refetchOnWindowFocus: false`). For a user with no token, the query stays enabled forever. Before this was set, every window focus, including a click from the map back to the page, reloaded the map.

## Contract
- `GET /api/maps/auth` → `{ token, expires }` for admins, experts and users with an approved GET request. Everyone else gets `{}`, which is valid and means "no private layers".
- maps-web validates the token with `GET /proxy/rusys/maps/auth/me`. If it is invalid, maps-web posts `{ mapIframeMsg: { auth: { valid: false } } }` and redirects itself to `/rusys` with no token.

## Traps
- A `401` on `/proxy/rusys/maps/access/my` is normal for any map viewer without a token. maps-web loads that layer every time, and the call takes about 50 ms. It is not why the map is slow.
- Real map load time is dominated by `/proxy/rusys/maps/hexagons` and `/hexagons/stats`, about 2 s each, measured 2026-12-04. Static chunks on `maps.biip.lt` are not cached by Cloudflare (`cf-cache-status: DYNAMIC`, a WAF `Set-Cookie` on every response), and origin TTFB sometimes spikes to 5 s.
- On the invalid-token path, `useMapToken › onSuccess` throws `Cannot destructure property 'token' of 'undefined'`. This exists on main and is not fixed yet.
- To reproduce locally: `VITE_MAPS_HOST=https://maps.biip.lt npx vite --port 8080`, set cookies `token` and `profileId`, and use Playwright `page.route('**/api/**')` to mock `users/me` and `maps/auth`.

_Updated 2026-12-04._
