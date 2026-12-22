# SPEC: PUTT & SABOTAGE

3D browser party game: simultaneous mini-golf (Golf It!) plus trap building on a shared course (Ultimate Chicken Horse, below UCH). Desktop, mouse and keyboard. All in-game text is natural Russian.

Stack: Vite, TypeScript, Three.js (WebGL), Rapier3D compat (`await RAPIER.init()`), PeerJS, Vitest.

---

## 1. Modes and lobby

- **Соло:** 1 player vs 3 bots, one click to start.
- **Хот-сит:** 2-4 players on one PC, see 3.6.
- **Онлайн:** up to 4 players over PeerJS, 4-character code or `?room=XXXX`; bots fill empty slots if enabled.

Lobby: `Играть соло`, `Хот-сит (1 ПК)`, `Создать комнату`, `Войти по коду`, copy invite link, 3 course cards, target score (300 / 500 / 800, default 500), toggles `Прыжок мяча (Hop)` (on by default) and `Добить ботами`, nickname, ball colour and pattern (4), hat (6). Settings: graphics Low / Medium / High, volumes, advanced network. Everything persists in `localStorage`.

---

## 2. Contracts

`src/constants.ts`: every number in this file. `TRAP_SPECS` per object: footprint in cells, collider sizes in metres, pivot, rotation step, category, hazard weight, effect radius.

`src/types.ts`:
- phases `LOBBY | PARTY_BOX | BUILD_PHASE | PLAY_PHASE | SCORE_PHASE | TIEBREAKER | VICTORY`;
- player state, including `hatId`, `hopAvailable`, `hasCoin`, `isComebackEligible`, `lastSafePosition`, `lastTrapOwnerId`, `lastBumpedByPlayerId`;
- 13 trap ids, taunts, VFX and audio events, discriminated unions of network packets;
- course schema with `getSurfaceHeightAt(x, z): number | null` (null means void), `noBuildZones`, waypoints;
- interfaces `IPhysicsWorld`, `IAssetFactory`, `ISceneManager`, `ISoundEngine`, `IBotController`, `INetworkManager`, `IUIManager`.

`IPhysicsWorld` must expose `getSurfaceTypeAt(x, z)` and
`raycastAimPreview(origin, dir, power, maxBounces)` returning `{ points, estimatedStop, hitsHazard, endsInVoid }`. Bots need the last three; a line alone does not tell them how hard to hit.

Rules:
- `src/core/` and `src/physics/` do not import Three.js, so they run in Node tests.
- All randomness goes through one seeded RNG.
- Trap motion is a pure function of `roundTime`, so it is identical on all clients.

---

## 3. Game loop

### 3.1 `PARTY_BOX` (12 s or until everyone has picked)
A wooden crate with 5-6 cards (icon, title, short effect). In solo and online everyone grabs at once; the host settles races.

Director:
- Rounds 1-2 favour ramp, bumper, fan, boost, ice, portals, coin.
- After 1 `НЕПРОХОДИМО!`: at least 1 `Бомба` and 1 `Трамплин`.
- After 2 in a row: a `Супер-бомба`.
- After 2 `СЛИШКОМ ЛЕГКО!` in a row: higher weights for saw, cannon, black hole, windmill, fan, glue, and always 1 `Золотая монета`.

### 3.2 `BUILD_PHASE` (18 s or until everyone has placed)
- Angled overview camera: RMB drag orbits, WASD pans, wheel zooms.
- 1.0 m grid at the height from `getSurfaceHeightAt`, soft fade around the cursor.
- Green or red ghost plus live coloured ghosts of the others.
- `R` or a short RMB click (under 200 ms and 6 px) rotates. LMB places.
- **Rotation step: 45° only for `1x1` objects, 90° for `2x1` and `2x2`.** A `2x1` object at 45° does not fit the grid and breaks the occupancy check.
- No building within 2.2 m of the tee, within 2.0 m of the cup and in `noBuildZones` (slopes). Checked for the whole footprint. Zones pulse red.
- Occupancy check by `gridOccupancy`.
- `Бомба` / `Супер-бомба` highlights player traps within 2.5 / 4.5 m and destroys them on click. The course itself is indestructible.
- Portals take 2 clicks (blue, then orange) with a glowing arc between them. If time runs out after the first click, the exit is placed automatically 4-6 m away on a valid cell; if there is none, the first portal is removed.
- If time runs out before placing, the item is lost.
- Each trap carries a pennant in its owner's colour.

### 3.3 `PLAY_PHASE` (50 s)
- Everyone starts at the tee. Balls ignore each other for the first 1.5 s or 0.8 m, and collisions switch on only when the balls do not overlap; otherwise they shoot apart.
- After the first goal: `timeLeft = min(timeLeft, 15)`, the `ПОТОРОПИСЬ!` banner, the percussion pulse.
- 8-stroke limit.
- LMB drag anywhere on the canvas is a slingshot relative to camera yaw: power ring, percentage, dotted line with 2 wall bounces. Cancel: RMB, `Esc` or returning within 18 px.
- **A shot is allowed** when the ball is asleep, or its speed has stayed below 0.35 m/s for 0.3 s, or 6 s have passed since the last stroke. Otherwise a fan or a black hole can hold a ball in motion and the player never gets to shoot.
- **Hop** (`F` or Space while the ball moves and is grounded): `vy = +5.2 m/s`, once per stroke, a ring indicator on the ball and in the HUD. This gives 0.82 m of height and 0.63 s of air.
- Course walls are 0.35 m high, so a hop clears them on purpose.
- Camera: RMB drag orbits, wheel zooms, `Tab` is the overhead view, `R` respawns (+1 stroke), `1-4` are taunts (`ХА-ХА!`, `ПОДЛО!`, `ОЙ!`, `СЮДА!`) with a 2.5 s cooldown. `preventDefault` for `Tab` and Space.
- Finished players spectate, `Q` / `E` switch.

**Death:** falling below `y < -5.5`, the saw, the core of a black hole. Particles, sound, camera shake, +1 stroke, respawn after 1.0 s at `lastSafePosition`. That is the last resting point from which the player took a shot, not the last touched point, otherwise the ball respawns right under the saw. If the point is taken, use the nearest free one.

**Attribution:** `lastTrapOwnerId` and `lastBumpedByPlayerId` live for 3.5 s. If both are present, the more recent one gets the credit. No points for killing yourself.

**`В МИЛЛИМЕТРЕ!`:** +5, at most 2 per round. The ball passed close to a hazard and survived the next 0.6 s:
- saw, puck: gap between surfaces under 0.25 m;
- black hole: 0.45-0.85 m from the centre (below 0.45 m is already death);
- edge of the void: under 0.25 m at a speed above 2.5 m/s, otherwise points drip just for rolling over the bridge.

### 3.4 `SCORE_PHASE` (7 s)
- **Everyone finished:** 0 points, `СЛИШКОМ ЛЕГКО!`. Exception: whoever carried the coin to the cup gets +45.
- **Nobody finished:** 0 points for everyone, `НЕПРОХОДИМО!`.
- **Some finished:**

| Points | For | Colour |
|---|---|---|
| +100 | Гол | green |
| +50 | Хоул-ин-ван (1 stroke) | bright gold |
| +60 | Камбэк (finished, trailed the leader by 150+ at round start) | magenta |
| +45 | Монета (carried to the cup) | amber |
| +30 | Первый (fastest) | gold |
| +25 | Снайпер (fewest strokes among finishers; a tie pays everyone tied) | cyan |
| +20 | Ловушка (per opponent death caused by your trap) | red |
| +15 | Таран (per opponent bumped into death) | orange |
| +5 | В миллиметре | lime |

Ловушка, Таран and В миллиметре are paid to non-finishers too.

### 3.5 Match end
- The match ends when someone reaches the target score. The highest total wins.
- **`СУПЕРФИНАЛ!` only when the top totals are equal:** 60 s on the same course between those tied. The first ball in the cup wins. If nobody makes it, the ball closest to the cup wins.
- Podium: orbit around the course, confetti, 1st / 2nd / 3rd in their hats, awards `Снайпер матча`, `Главный саботажник`, `Мастер тарана`, `Счастливчик`, buttons `Реванш (чистая трасса)` and `В лобби`.

### 3.6 Hot-seat
- Picking and placing go in turn, starting with whoever is last on points.
- Play goes **stroke by stroke**, 20 s to aim, banner `Ход игрока: ...`. All balls stay on the course, so ramming works. Traps keep moving during aiming.
- There is no round timer. After the first goal everyone else has at most 3 strokes left.
- `Первый` goes to whoever finished on the earliest turn.

---

## 4. The 13 objects (`TRAP_SPECS`)

1. **`ramp` Трамплин, 2x1.** Wooden wedge, turf, 25° (0.93 m high), leading edge sunk 0.015 m.
2. **`boost` Ускоритель, 2x1.** Scrolling chevrons, impulse along its direction, turbo ribbon.
3. **`ice` Лёд, 2x2.** Damping 0.03, friction 0.01, no rolling resistance.
4. **`glue` Клей, 2x2.** Amber puddle with bubbles, damping x8.
5. **`bumper` Бампер, 1x1.** Pinball mushroom, radial impulse, squash and flash. Sets the trap owner.
6. **`fan` Вентилятор, 1x1.** Turbine, 4.8 x 1.4 m wind tunnel, visible wind ribbons. Sets the trap owner.
7. **`windmill` Мельница, 1x1.** Rotating cross blades, kinematic collider, angle from `roundTime`. The blades stay within the footprint.
8. **`saw` Пила, 2x1.** Blade slides along a track by `sin(roundTime * speed)`. Lethal.
9. **`cannon` Шайбомёт, 1x1.** 0.5 s telegraph, a puck every 2.8 s by `roundTime`. The puck is not lethal but knocks the ball away and sets the trap owner. It lives 3.0 s or 2 wall bounces. Pucks come from a pool.
10. **`portal` Порталы, two 1x1.** Keep the speed along the exit normal plus a minimum push. 0.45 s cooldown.
11. **`blackhole` Чёрная дыра, 1x1.** Gravity within 2.2 m, death at 0.45 m. The pull is zero within 1.0 m of the cup.
12. **`gold_coin` Золотая монета, 1x1.** One carrier at a time: whoever touches it first. If the carrier dies, the coin returns to its place.
13. **`bomb` Бомба / Супер-бомба.** 2.5 / 4.5 m, build phase only.

---

## 5. Physics

- Gravity -16.5. Step 1/60 with 2 substeps of 1/120. Accumulator with `maxFrameDelta = 0.05`. All timers run on simulation time.
- Ball: radius 0.18, CCD on, `linearDamping 0.48`, `angularDamping 0.65`, friction 0.42.
- **Rolling resistance:** a constant 0.9 m/s² deceleration while grounded (applied to linear and angular velocity). With damping alone a 10 m/s shot takes about 7 s to stop, so a round is mostly waiting; with it, about 3 s.
- Maximum shot speed 14 m/s (about 14 m on flat ground), minimum 0.8. These are starting values, tuned at Gate 1.
- **Restitution:** Rapier has no per-pair values. Ball `0.85` with the default `Average` rule; all static colliders have their own value with the `Min` rule. Result: ball-ball 0.85, ball-wall 0.52, ball-cup-floor 0.08. Ice friction also uses `Min`, otherwise it averages to 0.215 and is not slippery.
- Sleep: slower than 0.16 m/s for 0.25 s while grounded, not on a slope or ice, not inside a fan or black hole.

**The course surface is one trimesh per level with the `TriMeshFlags.FIX_INTERNAL_EDGES` flag,** including the slopes and an octagonal hole for the cup. Do not assemble the surface from adjacent boxes: on their seams the ball jumps by 0.15 m at 6 m/s and by 0.65 m at 12 m/s. A trimesh without the flag jumps too.

**Cup:** `R_CUP = 0.34`. Octagon with vertices at radius 0.354 (deviation from the circle about 0.014 m), walls 0.48 m deep in the same trimesh, a box as the floor (restitution 0.08, friction 0.9). A goal is when the ball centre is below -0.22 m and within the cup radius.

Kinematics only through `setNextKinematicTranslation` / `setNextKinematicRotation`.

**Required tests** (`tests/physics.test.ts`):
- the ball rolls across the whole course at 2, 6 and 12 m/s with a vertical jump below 0.01 m;
- restitution of ball-ball, ball-wall and ball-cup-floor is within 0.05 of the target;
- the ball drops into the cup at 1-4 m/s from 8 directions;
- a 14 m/s ball does not pass through a wall;
- `getSurfaceHeightAt` on both levels of Bastion, on the slope and over the void;
- portal cooldown, black hole near the cup, a shot is available after 6 s in a fan's stream.

---

## 6. Courses

Each is a floating island with a stone underbelly, scenery outside the playing area, a waypoint graph for bots, and all sizes multiples of 1 m.

1. **`Солнечная поляна`, 24 x 12.** Gentle bend, a bottleneck in the middle, one open edge.
2. **`Два острова`, 26 x 12.** Two 11 x 12 islands, a 4 m gap, a bridge 3 m wide (3 cells) without railings.
3. **`Бастион`, 22 x 18.** L-shaped, two levels: tee on a terrace at `y = 1.6`, a smooth slope (`noBuildZone`), a lower courtyard at `y = 0` with open corners.

---

## 7. Presentation

### 7.1 Models and textures
- Look: a toy diorama, thick bevels, glossy plastic, painted wood. No bare cubes.
- Everything is built in code: `LatheGeometry`, bevelled `ExtrudeGeometry`, `TubeGeometry`, `mergeGeometries`. **No Blender and no `.glb`**, otherwise every object has to be made twice (model plus fallback).
- Sizes come strictly from `TRAP_SPECS`.
- Shaders: portal vortex, boost chevrons, black hole disk, sky gradient.
- Canvas textures: mowed grass, wood, ball dimples, 4 ball patterns, hazard stripes.
- Identical objects share geometry and materials; scenery uses `InstancedMesh`.

### 7.2 Scene, camera, VFX
- `RoomEnvironment` through `PMREMGenerator`, `HemisphereLight`, directional light with a 2048 shadow map, `ACESFilmicToneMapping`. Shadows: `PCFShadowMap` (`PCFSoftShadowMap` was removed from this Three.js version and prints a warning).
- Clouds, a flag that rises as a ball approaches, hats that tilt by inertia, a drop shadow under an airborne ball, speed ribbons.
- Aim ring, hop indicator, dotted line, build grid, ghosts.
- Camera modes: Play, Build, Spectator, Tiebreaker, Victory. Shake, and a 40 ms local visual hit-stop that never stops the simulation.
- Callouts: `ГОЛ!`, `ХОУЛ-ИН-ВАН!`, `В МИЛЛИМЕТРЕ!`, `+20 ЛОВУШКА!`, `ТАРАН!`, taunt bubbles.
- Low / Medium / High change pixel ratio, shadows and particle count. Target: 60 fps on Medium, under 150 draw calls.

### 7.3 UI
- Tactile toy style, readable at 1280x720.
- HUD: phase, timer, round; crate with cards; key hints for the build phase; stroke counter, hop indicator, taunts, spectator controls.
- `ПОТОРОПИСЬ!` and `СУПЕРФИНАЛ!` banners. Score bars split into coloured segments from 3.4, leader's crown, `МАТЧ-ПОИНТ`.
- All panels carry `.ui-interactive` and do not let clicks through to the canvas.

### 7.4 Audio
- Web Audio only, no files. Chain: panner, dry signal plus a 0.65 s procedural reverb, compressor, master.
- Panning follows the position **relative to the camera**, not world X: the camera orbits.
- At most 16 voices, 40 ms cooldown per sound.
- Putter strike by power, rolling by surface (grass, wood, ice, glue), wall bounce, ball clack, cup and fanfare, sounds for the 13 objects, hop, 4 taunts, UI, countdown, score marimba, a sad trombone for 0 points.
- Park ambience; percussion during `ПОТОРОПИСЬ!`.

---

## 8. Bots

- `Снайпер` (accurate, few risks), `Тролль` (traps on chokepoints, rams), `Хаотик` (large spread, bank shots, hops). Different hats.
- Picking: human-like delay; bombs after `НЕПРОХОДИМО!`, the coin when behind.
- Placing: along waypoints and chokepoints with a sensible rotation: a fan blows towards the edge, a cannon fires along the bridge, a ramp faces the gap. The ghost moves visibly.
- Aiming: go through 24 directions x 4 powers with `raycastAimPreview`, score by `estimatedStop`, `hitsHazard`, `endsInVoid` and distance to the next waypoint, then add the persona's error. Spread the search over several frames.
- Hop when a saw or glue is ahead and the timing fits. Rare taunts.

**Balance simulation** (`tests/bots.test.ts`, separate from the regular run): 50 matches of 4 bots without graphics. Print the share of `СЛИШКОМ ЛЕГКО!`, `НЕПРОХОДИМО!` and partial rounds, and the match length in rounds. Target: at least 50% partial rounds and 5-9 rounds to 500 points. If it misses, tune trap weights, the stroke limit and the timer.

---

## 9. Network

- The host is authoritative. Peer id `puttsabotage-XXXX`, no ambiguous characters. If the id is taken, generate another one.
- `?room=XXXX` joins automatically; the parameter is removed on leaving.
- **Two channels per guest:** a reliable one for phases, traps, score, taunts, and one with `reliable: false` for snapshots. On a reliable channel one lost packet delays all the following ones.
- Snapshots at 25 Hz: balls, pucks, `roundTime`. Interpolation buffer 110 ms (70 ms is under two snapshots, any jitter causes stutter). Late snapshots are dropped. Ball rotation comes from movement.
- **The guest simulates their own ball locally** with the same `PhysicsWorld` and smoothly corrects it to the host's snapshots. Otherwise a last-moment hop arrives a round trip late and the main trick of the game does not work online.
- Build ghosts at 10 Hz.
- **The host's simulation is ticked by a Web Worker timer** whenever the tab is hidden: `requestAnimationFrame` stops in a background tab and the match would freeze for everyone.
- The host validates packets: phase, sender, power range, cell validity.
- STUN: `stun.l.google.com:19302`, `stun1.l.google.com:19302`, `stun.cloudflare.com:3478`. Advanced settings: own TURN and own PeerJS server.
- 12 s connection timeout with a clear Russian explanation: without TURN some players behind strict NAT will not connect.
- Guest left: a bot takes over. Host left: a message and return to the lobby. Signalling reconnects by itself.
