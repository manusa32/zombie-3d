# Zombie 3D room relay

This small Cloudflare Worker relays room-code matchmaking and the host's authoritative game snapshots. The browser game remains a static site; only real-time rooms use this relay. Rooms allow one host and one guest, use six-character codes, and expire after 30 minutes without players.

## Deploy

The relay must be deployed separately; publishing the game does not deploy a server. Create a Cloudflare account at [Workers & Pages](https://dash.cloudflare.com/sign-up/workers-and-pages), then deploy this folder as the Worker `zombie-3d-room-relay` with `worker.js` as its entry point and `wrangler.jsonc` as its configuration. The configuration declares the `ROOMS` Durable Object binding and the first SQLite migration.

Copy the deployed Worker's `workers.dev` HTTPS URL. In Zombie 3D, open Online → Rooms, paste it into Relay URL, and create a room. The game upgrades the connection to WSS. No API key is needed: the relay checks player roles and message sizes, and only the host can publish game-state snapshots.
