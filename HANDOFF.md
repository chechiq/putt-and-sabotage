# PUTT & SABOTAGE v3.0 release handoff

The current release brief supersedes the historical steps in START_PROMPT.md. The release runs on main. GitHub Pages builds from .github/workflows/deploy.yml with Node 24 and relative Vite assets.

## Runtime

- src/main.ts starts GameApp. Development builds support ?sandbox and expose window.game for diagnostics.
- Solo supports 0–3 bots. PeerJS rooms have 2–4 slots with host authority and optional bots. Only the play phase can be turn-based. The 15-second decision timer charges a stroke on expiry. Rolling gets up to 10 seconds before the next player can act.
- GameEngine owns the rules and Rapier. GameApp drives inputs, bots, visual/audio feedback, room state and guest prediction. Hidden hosts use a worker clock.
- Five courses share geometry between physics, rendering and previews. Fork uses a 2.2 m bridge with fractional edges. Colosseum uses four ramps up to y=0.7. PartyBox draws six different cards from 19 items, with one or two construction options. BotController and PartyRace share a deterministic botPlan. PeerJS sends normalized cursors at up to 15 Hz on putt-stream, separately from 30 Hz ball snapshots. Scoring awards 35 extra points for the only finisher when there are opponents.
- Hop velocity is 3.5 m/s, outer rails are at least 0.55 m high, and the low saw can be cleared with a timed hop. Ball restitution is 0.52.
- All props, textures, icons and sounds are procedural. Three r188 uses PCFShadowMap because PCFSoftShadowMap was removed. Low renders directly. Medium and High use RenderPass, thresholded UnrealBloomPass and OutputPass with ACES and sRGB. Shadow sizes are 512, 1024 and 2048. Atmosphere and Landmarks implement the five biomes. Putter and AimVisualizer handle the swing and bounce markers, with a 25° initial camera and Tab overhead. The score screen orbits the course.
- The build extracts the pinned compat package's embedded WASM bytes as a hashed relative asset. Check scripts/smoke.mjs on any Rapier upgrade.
- BuildGrid uses integer half-metre centres cx/cz and 45° rot. E/Q and Shift + wheel adjust elevation from −0.5 to +3 m. Requests carry absolute y, trapId and an explicit portal role. The host checks the elevation against the current deck, radius 0.55 m at tee/cup, permanent deflectors, bounds +4 m and oriented footprints on separate surface/prop layers. The first 400 ms after rendering Build ignore new presses.
- getSurfaceHeightAt in BuildGrid is shared by Terrain, shadows and previews. Building uses neutral platforms. During play Rapier kinematic decks follow trapMotion on the round clock (±2.2 m, 4 s). A placed prop stays at its world position when the deck moves or disappears. Inclined pads use a single quaternion for mesh, sensor and trigger tests.
- Guests rebind the local CourseDefinition after loading a host snapshot. The host rejects invalid placements on the reliable channel. The physics stream targets 30 Hz with 60 ms of Hermite interpolation and a per-ball teleportSeq.
- Only the room host controls the course and score target. A TURN password is session-only. Public signalling and direct WebRTC depend on the network.

## Verification

Run `npx tsc --noEmit`, `npx vitest run` and `npm run build` on Node 24. For headless Chromium set CHROMIUM to the browser executable, then run the production checks below.

```sh
node scripts/release-qa.mjs http://127.0.0.1:4173/ --preview
npm install --prefix node_modules/.qa-peer --no-audit --no-fund --ignore-scripts peer@1.0.2
PEER_MODULE=node_modules/.qa-peer/node_modules/peer node scripts/release-qa.mjs http://127.0.0.1:4173/ --preview --p2p
```

The optional PEER_MODULE path starts a loopback signalling server. The two tabs still use real PeerJS data channels and Rapier. Without PEER_MODULE the test uses public signalling. The test injects a pointer press at the first build DOM mutation to check the lockout, then uses ordinary Playwright mouse actions for placements and the stroke. The harness fixes the match seed for a bridge over water at +1 m, then checks the trap placed on its centre in the next solo round or by the host after the guest builds. It checks cursor replication, quality switches and captures all five courses. Temporary captures go to node_modules/.qa-v3. With a separate preview running, use node scripts/smoke.mjs http://127.0.0.1:4173/ for the extracted WASM and input regression checks. Cross-network NAT traversal and subjective audio quality need separate playtesting.
