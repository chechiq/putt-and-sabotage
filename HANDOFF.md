# PUTT & SABOTAGE release handoff

The current release brief supersedes the historical steps in START_PROMPT.md. The release runs on main. GitHub Pages builds from .github/workflows/deploy.yml with Node 24 and relative Vite assets.

## Runtime

- src/main.ts starts GameApp. Development builds support ?sandbox and expose window.game for diagnostics.
- The two simultaneous modes are solo with three seeded bots and host-authoritative PeerJS with 2–4 participants, including optional bots.
- GameEngine owns the rules and Rapier. GameApp drives inputs, bots, visual/audio feedback, room state and guest prediction. Hidden hosts use a worker clock.
- Every course has two or three permanent deflectors. Each deflector shares its transform with the renderer, build exclusions, solver and preview.
- Hop velocity is 3.5 m/s, outer rails are at least 0.55 m high, and the low saw can be cleared with a timed hop. Ball restitution is 0.52.
- All props, textures, icons and sounds are procedural. Three r188 uses PCFShadowMap because PCFSoftShadowMap was removed. High quality uses a 2048 map.
- The build extracts the pinned compat package's embedded WASM bytes as a hashed relative asset. Check scripts/smoke.mjs on any Rapier upgrade.
- Only the room host controls the course and score target. A TURN password is session-only. Public signalling and direct WebRTC depend on the network.

## Verification

- npx tsc --noEmit, npx vitest run (103 tests) and npm run build passed.
- Run npm run preview and node scripts/smoke.mjs [URL] with CHROMIUM set to an installed Chromium executable. Screenshots go under node_modules/.qa.
- Chromium at 1280×720 passed lobby, selection, placement, drag preview, Escape cancellation, HUD isolation, stroke, hop, camera controls, exit and all course switches. No browser errors or failed requests. WebGL, the WASM request and running AudioContext were verified.
- Three accelerated solo matches reached victory. Each rematch restarted on round one with zero traps. The main WebGL renderer reported 27–28 geometries and seven textures in the crate phase after cleanup.
- Two Chromium clients connected through a local PeerServer. Verified link auto-join, replicated shot and hop, snapshot stream, worker ticking with simulated visibility change, room URL cleanup and bot takeover on guest departure. Internet NAT traversal was not tested across different networks.
- Optional simulation uses BALANCE=50 with npx vitest run tests/bots.test.ts. Seeds 100–149 completed 50 matches in 330 rounds at target 500. Partial rounds 56.4%, all finished 41.8%, none finished 1.8%. Mean length 6.6 rounds.
