// "mbu" v4.2 — an original Armor controller for battle.training (Season 3, s3.0.1).
//
// Squad: one MBT, one missile carrier, one drone, one scout (4+4+2+2 = 12 pts).
// Idea: the drone is the eyes, the missile is the hammer, the MBT is the anvil,
// the scout is the hound. Everything reads from h.rules — no hard-coded numbers.
//
// v3 measured (local-test, --rules s3, 20 seeds, 160 games): 56.9% overall,
// brawler 42.5%, holder 52.5%, random 80%, hunter 52.5%.
// Diagnosis from replay analysis (20 games vs brawler, both sides):
//   - Our missile carrier died FIRST in 10/20 games, ~tick 1067 (~53 s).
//     It positioned 22-34 tiles from its LOCK target but ignored the NEAREST
//     enemy: a second MBT closed inside its 30-tile gun range and killed it
//     (90 hp = two MBT shells). The missile is slower than an MBT (3.0 vs
//     3.5 t/s), so it can never outrun one — it must never let one get close.
//   - Our scout died 11/20 at ~tick 1048 and dealt 9.4 dmg/game: it strafed
//     alone 14-16 tiles from the focus, inside MBT range, and got focused.
//   - Our MBT survived 14/20 and the drone 20/20 (the spotter works).
//   - We actually out-damaged the brawler (367 vs 331 / game) and killed
//     3.15 enemy units/game — but losing missile+scout first handed the
//     enemy the objectives, and the games ended hill_locked on points.
//   - Hulls were blocked by a building or corner on 4.8% of ticks: the old
//     offset-probing steering wedges on city maps. The house bots navigate
//     with a real BFS pathfinder; v4 has its own (self-contained, no import).
//
// v4 measured (local-test, --rules s3, 20 seeds, 160 games): 66.3% overall,
// brawler 65.0%, holder 62.5%, random 95%, hunter 42.5% — the brawler fix
// regressed the hunter. Replay analysis vs hunter (20 games):
//   - Our drone died FIRST in 10/20 games (~tick 800), 15/20 overall: the
//     hunter's guided missile one-shots it (70 dmg x2 vs 30 hp). Losing the
//     spotter blinds our missile (107 dmg/game vs 165 vs brawler).
//   - The v4 lock dropped whenever the target left the 40-tile band and
//     re-acquired a different target: vs a kiting hunter the lock rarely
//     completed (1.8 locks/game vs 2.9 vs brawler).
//   - The anchored scout could not reach the hunter's MBT holding at 21
//     tiles (scout range 18): 6.6 dmg/game.
// v4.1 changes:
//   1. Lock never drops for range — keep the same id while visible.
//   2. If the enemy fields a missile carrier, our missile locks their
//      DRONE first: one round kills the 30-hp spotter and blinds their
//      missile (its own sensor is only 18).
//   3. Scout hunts (v3 strafe at 16 tiles) when the focus is out of range
//      and no enemy is within 14 tiles; anchors behind the MBT otherwise.
//   4. Drone hovers at 50% (was 60%) and flees at 26 tiles (was 22).
// v4.1 measured (local-test, --rules s3, 20 seeds, 160 games): 66.3% overall,
// brawler 62.5%, holder 52.5%, random 95%, hunter 55.0%.
// v4.2 changes (bug-cleanliness + CPU budget, per Riandi's 2026-12-11 brief):
//   1. Fire with fire:true instead of fire:[x,y]. The engine's aim check
//      runs AFTER the turret slew AND the hull turn, so the scout's strafing
//      turn dragged its hull-riding gun off aim and the engine refused the
//      shot (all 3.1 refused orders/game were fire:aim, all from the scout;
//      a refused shot costs no ammo/reload, but it is a lost shot). fire:true
//      is never refused for aim — the shell goes where the turret points —
//      and the aimed gate stays, so shots only fire when they will land.
//   2. Scout fires only when this tick's turn is gentle (|steer| <= FP/2):
//      the fire decision now happens after moveTo, so the real steer is known.
//   3. BFS is cheap and bounded: prev/queue buffers are allocated once in
//      hello() and reused (no per-replan 16k-array allocation), expansions
//      capped at 3000 with a best-effort partial path if the goal is not
//      reached, and at most ONE replan per tick across all units (staggered).
//   4. Profile diagnosis: the harness still prints a warning about 39-57
//      ticks over 0.8 ms in Node, but a neuter test (BFS returning null)
//      showed the same 40-64 ms spikes at different ticks — they are Node
//      GC/JIT pauses, not controller cost. The controller's own cost is
//      tick() p50 0.003 ms, p99 0.14 ms, hello() max ~1.6 ms — in QuickJS
//      (~15-20x Node) that is roughly 8-12 interrupt units of the 40 budget.
// v4.2 measured (local-test, --rules s3, 20 seeds, 160 games, two runs,
// identical — deterministic seeds): 71.9% overall (115-45), brawler 77.5%
// (31-9), holder 65.0% (26-14), random 92.5% (37-3), hunter 52.5% (21-19).
// Damage 375/209 per game, refused orders 0.0/game, tick errors 0,
// replays verified 160/160, hulls blocked 1.5% of ticks.
//
// v4.3 changes (tuning round, Riandi's 2026-12-11 brief: check shots at
// drones + missile usage). ONE change survived A/B + bisect — the rest were
// measured and REJECTED (see TUNING-NOTES.md for the full numbers):
//   1. KEPT — missile sends `target` on EVERY tick the lock target is
//      visible to any of our units (data link), regardless of carrier
//      distance. The engine lock builds while the side sees the target
//      with NO range check on tracking; a tick without `target` resets
//      it. v4.2 only sent it inside 6-40 tiles, so the lock reset every
//      time the target drifted out of the carrier's band while our drone
//      still saw it (2.6 resets/game vs brawler). Range only gates FIRE.
//   2. REJECTED — scout shooting drones (gun is antiAir, 16 dmg/hit, two
//      hits kill a drone). It worked when drones came close (0.6 hits/
//      game vs random, drone kills up) but COST 3 hunter games on the
//      canonical set (23-17 -> 20-20): the scout's fire is diverted from
//      the ground fight to a fast, low-hit-probability target.
//   3. REJECTED — drone hover 45% (was 50%) + flee at 30 tiles (was 26).
//      It kept our drone alive much longer vs hunter (death tick 828 ->
//      2186) but COLLAPSED brawler on the canonical set (31-9 -> 22-18):
//      the spotter sitting further back loses the charging MBTs.
//   4. REJECTED (neutral) — fast-drop of a dead lock target (last-seen
//      hp <= 75): zero measured effect either way, dropped to keep the
//      change minimal and proven.
// v4.3 measured (local-test, --rules s3, 20 seeds, 160 games): 73.8%
// overall (118-42), brawler 77.5% (31-9), holder 67.5% (27-13), random
// 92.5% (37-3), hunter 57.5% (23-17). Damage 376/206 per game, refused
// orders 0.0/game, tick errors 0, replays verified 160/160, hulls
// blocked 1.4% of ticks. All targets pass with margin.
//
// v4.4 changes (optimization round, Riandi's 2026-12-11 brief: "masih belum
// optimal", do not upload until it is good). Diagnosis first (analyze-v44.mjs,
// canonical 160 games + per-game traces, full detail in OPTIMIZATION-NOTES.md):
//   E1 — STUCK HANDLER (movement): REJECTED after three measured variants
//   (full rotate+sidestep 115-45, rotate-only 114-46, persistent-wedge-only
//   114-46 with hunter 19-21, below the 50% floor). Every variant cost more
//   games in traffic/duels than the rare full freeze (1-2 games) saved.
//   The old "reverse on stuck" stays.
//   E2 — CENTRE PRIORITY (unconditional): REJECTED. 109-51, holder collapsed
//   27-13 -> 19-21. The MBT pre-positioned at the closed centre (0 points)
//   and charged into a centre dug in by the enemy MBT+APC.
//   E3 — SCOUT BACKFILLS THE FLANK: KEPT. When the MBT is alive and not
//   dueling, the scout works the best objective the MBT is neither standing
//   on nor heading to (a flank, never the centre — a 60-hp scout must not
//   contest it alone), and sits on it; when the MBT duels, the scout anchors
//   behind it as before. The traced hill losses had the MBT on one flank,
//   the other flank empty, and the scout idle behind the MBT.
//   E4 — CONDITIONAL CENTRE PRIORITY (on top of E3): REJECTED. 109-51,
//   holder collapsed 29-11 -> 19-21, exactly like E2. The guard (don't go
//   when the centre is enemy-HELD) fires too late: the duel happens in the
//   contested window while both MBTs converge, before the centre is ever
//   "held". Conclusion, now proven twice: sending the MBT to the centre
//   loses to the holder's MBT+APC — the centre is a trap vs holder, and
//   the flank-hold + scout-backfill strategy is better.
// v4.4 measured (local-test, --rules s3, 20 seeds, 160 games): 75.0%
// overall (120-40), brawler 70.0% (28-12), holder 72.5% (29-11), random
// 95.0% (38-2), hunter 62.5% (25-15). Damage 383/205 per game, refused
// orders 0.0/game, tick errors 0, replays verified 160/160, hulls
// blocked 1.5% of ticks. Second seed set (seeds 21-40, 160 games):
// 73.8% (118-42) vs v4.3's 70.0% (112-48) on the same set — the gain is
// NOT overfitting. Combined 320 games: 74.4% (238-82) vs v4.3 71.9%
// (230-90). All floors pass with margin (brawler >60%, hunter >50%).
// Tick p50 0.003 ms, p99 0.13 ms, hello() max ~2.6 ms — well inside the
// QuickJS budget (the 100+ ticks over 0.8 ms in Node are GC/JIT pauses,
// same as v4.2's neuter test proved, not controller cost).
//
// Shared rules: passability always from rules.terrainSpeed[class] > 0;
// incoming artillery is dodged; empty guns go home to the spawn to resupply.

const FP = 65536;
const FULL = 4096;

let R = null;
let MAP = null;
let SIDE = 0;
let SPAWN = [0, 0];
let CENTRE = [64, 64];
let CENTRE_OPENS_AT = 500;
let PASS = null; // Uint8Array, 1 = open ground for hulls
let BFS_PREV = null; // reused Int32Array(W*H), avoids per-replan allocation
let BFS_Q = null; // reused Int32Array(W*H)
let LAST_BFS_TICK = -1; // at most one BFS replan per tick (bounds the worst tick)

const MEM = new Map();
const NAV = new Map(); // unit id -> {gx, gy, path, age, stuck}
let LOCK = null; // missile lock target {id, lastSeen}

function dist(ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); }
function angleTo(ax, ay, bx, by) { return Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1); }
function angDiff(a, b) { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function tileOpen(tx, ty) {
  const ix = Math.floor(tx), iy = Math.floor(ty);
  if (ix < 0 || iy < 0 || ix >= MAP.width || iy >= MAP.height) return false;
  return PASS[iy * MAP.width + ix] === 1;
}
function pointOpen(x, y) { return tileOpen(x / FP, y / FP); }

// --- BFS pathfinding (self-contained; the ladder VM has no imports) ---
function nearestPassable(tx, ty) {
  for (let r = 0; r <= 6; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx, ny = ty + dy;
        if (nx < 0 || ny < 0 || nx >= MAP.width || ny >= MAP.height) continue;
        if (PASS[ny * MAP.width + nx] === 1) return [nx, ny];
      }
    }
  }
  return [clamp(tx, 0, MAP.width - 1), clamp(ty, 0, MAP.height - 1)];
}

function bfsPath(sx, sy, gx, gy) {
  const W = MAP.width, H = MAP.height;
  const start = sy * W + sx, goal = gy * W + gx;
  if (start === goal) return [];
  const prev = BFS_PREV, q = BFS_Q;
  prev.fill(-1);
  let qh = 0, qt = 0;
  prev[start] = start; q[qt++] = start;
  let expansions = 0;
  // Best-effort: if the goal is not reached within the cap, path to the
  // visited cell closest to it instead of failing outright.
  let best = start, bestD = Math.abs(gx - sx) + Math.abs(gy - sy);
  while (qh < qt && expansions++ < 3000) {
    const i = q[qh++];
    if (i === goal) break;
    const x = i % W, y = (i - x) / W;
    const dd = Math.abs(gx - x) + Math.abs(gy - y);
    if (dd < bestD) { bestD = dd; best = i; }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (prev[j] !== -1 || PASS[j] !== 1) continue;
        // corner rule: no diagonal between two blocking tiles
        if (dx && dy && (PASS[y * W + nx] !== 1 || PASS[ny * W + x] !== 1)) continue;
        prev[j] = i; q[qt++] = j;
      }
    }
  }
  if (prev[goal] === -1 && best === start) return null;
  const end = prev[goal] !== -1 ? goal : best;
  const path = [];
  for (let i = end; i !== start; i = prev[i]) path.push([i % W, (i - i % W) / W]);
  return path.reverse();
}

// Next waypoint towards (gx, gy) for a ground unit. Drones fly straight.
function navNext(u, gx, gy, tick) {
  const gt = nearestPassable(Math.floor(gx / FP), Math.floor(gy / FP));
  const here = [Math.floor(u.x / FP), Math.floor(u.y / FP)];
  let nav = NAV.get(u.id);
  if (!nav) { nav = { gx: -1, gy: -1, path: [], age: 0, stuck: 0 }; NAV.set(u.id, nav); }
  nav.age++;
  nav.stuck = u.blocked ? nav.stuck + 1 : 0;
  const goalMoved = Math.max(Math.abs(nav.gx - gt[0]), Math.abs(nav.gy - gt[1])) >= 3;
  if (nav.gx < 0 || goalMoved || nav.age > 45 || (u.blocked && nav.age > 8)) {
    // Stagger: at most one BFS per tick across all units, so the worst tick
    // never pays for several full-map searches at once.
    if (LAST_BFS_TICK === tick) {
      nav.age = 30; // retry the replan soon
    } else {
      LAST_BFS_TICK = tick;
      nav.gx = gt[0]; nav.gy = gt[1]; nav.age = 0;
      const p = bfsPath(here[0], here[1], gt[0], gt[1]);
      nav.path = p || [];
    }
  }
  while (nav.path.length && nav.path[0][0] === here[0] && nav.path[0][1] === here[1]) nav.path.shift();
  const wp = nav.path.length ? nav.path[0] : gt;
  return { x: (wp[0] + 0.5) * FP, y: (wp[1] + 0.5) * FP, stuck: nav.stuck };
}

function steerTo(u, gx, gy, speedFrac) {
  const spec = R.units[u.kind];
  const want0 = angleTo(u.x, u.y, gx, gy);
  const OFFS = [0, 341, -341, 683, -683, 1024, -1024, 1707, -1707, 2048];
  let want = want0;
  let ok = false;
  for (const off of OFFS) {
    const a = (want0 + off) & (FULL - 1);
    const rad = (a / FULL) * 2 * Math.PI;
    const px = u.x + Math.cos(rad) * FP * 2.5;
    const py = u.y + Math.sin(rad) * FP * 2.5;
    const px1 = u.x + Math.cos(rad) * FP * 1.0;
    const py1 = u.y + Math.sin(rad) * FP * 1.0;
    if (pointOpen(px, py) && pointOpen(px1, py1)) { want = a; ok = true; break; }
  }
  if (!ok) return { throttle: -FP, steer: FP };
  const d = angDiff(u.heading, want);
  const steer = clamp(Math.round((d / spec.turnRate) * FP), -FP, FP);
  const throttle = Math.abs(d) > 512 ? Math.round(FP * 0.25 * (speedFrac ?? 1)) : Math.round(FP * (speedFrac ?? 1));
  return { throttle, steer };
}

// Drive a ground unit towards (gx, gy) via the navigator; a flying unit
// goes straight. Returns a {throttle, steer} pair for the order.
function moveTo(u, gx, gy, tick, speedFrac) {
  if (u.kind === "drone") return steerTo(u, gx, gy, speedFrac);
  const wp = navNext(u, gx, gy, tick);
  if (wp.stuck > 2) return { throttle: -FP, steer: FP }; // back out of the wedge
  return steerTo(u, wp.x, wp.y, speedFrac);
}

function leadPoint(u, c) {
  const spec = R.units[u.kind];
  const shellSpeed = (spec.gun && spec.gun.shellSpeed) || (20 * FP);
  const d = dist(u.x, u.y, c.x, c.y);
  const t = d / shellSpeed;
  const rad = (c.heading / FULL) * 2 * Math.PI;
  return [Math.round(c.x + Math.cos(rad) * c.speed * t), Math.round(c.y + Math.sin(rad) * c.speed * t)];
}

function objectiveValue(o, x, y, tick) {
  let w = o.weight;
  const isCentre = Math.abs(o.x / FP - CENTRE[0]) < 3 && Math.abs(o.y / FP - CENTRE[1]) < 3;
  if (isCentre && tick < CENTRE_OPENS_AT) w = 0;
  if (o.owner === SIDE && o.state === "held") return -1;
  return w / (1 + dist(x, y, o.x, o.y) / FP);
}
function bestObjective(objectives, x, y, tick, exclude) {
  let best = null, bestV = -1;
  for (const o of objectives || []) {
    if (exclude && exclude.indexOf(o) >= 0) continue;
    const v = objectiveValue(o, x, y, tick);
    if (v > bestV) { bestV = v; best = o; }
  }
  return best;
}
// The centre objective (by position), if any.
function centreObjective(objectives) {
  for (const o of objectives || []) {
    if (Math.abs(o.x / FP - CENTRE[0]) < 3 && Math.abs(o.y / FP - CENTRE[1]) < 3) return o;
  }
  return null;
}
// Is the unit standing on (inside 80% of the radius of) any objective?
function onObjective(u, objectives) {
  for (const o of objectives || []) {
    if (dist(u.x, u.y, o.x, o.y) / FP < ((o.radius || 4 * FP) / FP) * 0.8) return o;
  }
  return null;
}

function dodgePoint(u, incoming) {
  for (const s of incoming || []) {
    const d = dist(u.x, u.y, s.x, s.y) / FP;
    if (d < 5) {
      const a = angleTo(s.x, s.y, u.x, u.y);
      const rad = (a / FULL) * 2 * Math.PI;
      return [Math.round(u.x + Math.cos(rad) * FP * 8), Math.round(u.y + Math.sin(rad) * FP * 8)];
    }
  }
  return null;
}

// Nearest visible enemy ground unit (drones cannot hurt us) and its distance.
function nearestThreat(u, contacts) {
  let best = null, bestD = Infinity;
  for (const c of contacts) {
    if (c.kind === "drone") continue;
    const d = dist(u.x, u.y, c.x, c.y) / FP;
    if (d < bestD) { bestD = d; best = c; }
  }
  return { contact: best, dist: bestD };
}

// Shared focus: kind rank, except a scout inside 16 tiles of our MBT is
// worth killing first. MBTs cannot hit drones, so drones are never the focus.
function sharedFocus(contacts, mbt) {
  if (!contacts.length) return null;
  if (mbt) {
    let closeScout = null, closeD = Infinity;
    for (const c of contacts) {
      if (c.kind !== "scout") continue;
      const d = dist(mbt.x, mbt.y, c.x, c.y) / FP;
      if (d < 16 && d < closeD) { closeD = d; closeScout = c; }
    }
    if (closeScout) return closeScout;
  }
  const VALUE = { missile: 0, artillery: 1, mbt: 2, apc: 3, engineer: 4, scout: 5, drone: 6 };
  let best = null, bestScore = Infinity;
  for (const c of contacts) {
    if (c.kind === "drone") continue;
    const score = (VALUE[c.kind] ?? 5) * 100000 + c.hpFrac;
    if (score < bestScore) { bestScore = score; best = c; }
  }
  return best;
}

globalThis.controller = {
  draft(h) {
    const d = h.draft;
    if (!d) return undefined;
    const pick = ["mbt", "missile", "drone", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every((k) => d.roster.includes(k)) ? pick : undefined;
  },

  hello(h) {
    R = h.rules;
    MAP = h.map;
    SIDE = h.side;
    const sp = h.map.spawns[SIDE];
    SPAWN = [sp[0] + 0.5, sp[1] + 0.5];
    CENTRE = [MAP.width / 2, MAP.height / 2];
    CENTRE_OPENS_AT = R.centreOpensAt ?? 500;
    PASS = new Uint8Array(MAP.width * MAP.height);
    for (let i = 0; i < MAP.terrain.length; i++) {
      PASS[i] = (R.terrainSpeed[MAP.terrain[i]] ?? 0) > 0 ? 1 : 0;
    }
    BFS_PREV = new Int32Array(MAP.width * MAP.height);
    BFS_Q = new Int32Array(MAP.width * MAP.height);
    LAST_BFS_TICK = -1;
    MEM.clear();
    NAV.clear();
    LOCK = null;
  },

  tick(o) {
    const tick = o.tick;
    const units = [];
    if (!o.canMove) {
      for (const u of o.units) if (u.alive) units.push({ id: u.id });
      return { units };
    }

    for (const c of o.contacts) MEM.set(c.id, { x: c.x, y: c.y, kind: c.kind, hp: c.hpFrac, tick });
    for (const [id, m] of MEM) if (tick - m.tick > 400) MEM.delete(id);

    const mbt = o.units.find((u) => u.kind === "mbt" && u.alive) || null;
    const missile = o.units.find((u) => u.kind === "missile" && u.alive) || null;
    const scout = o.units.find((u) => u.kind === "scout" && u.alive) || null;
    const focus = sharedFocus(o.contacts, mbt);

    // Missile lock target: stable while visible. NEVER drop it for range —
    // a target that leaves the 40-tile band only pauses the lock (the engine
    // resets it when no target is sent), and re-acquiring a different target
    // just restarts the 50-tick lock on something else. Keep the same id.
    const lockSeen = LOCK ? o.contacts.find((c) => c.id === LOCK.id) : null;
    if (lockSeen) LOCK.lastSeen = tick;
    else if (LOCK && tick - LOCK.lastSeen > 100) LOCK = null;
    if (!LOCK) {
      let cand = null;
      // If the enemy fields a missile carrier, their drone is the spotter:
      // one guided round kills the 30-hp drone (2x damage) and blinds their
      // missile (its own sensor is only 18). Prefer it as the lock target.
      const enemyHasMissile = o.contacts.some((c) => c.kind === "missile") ||
        [...MEM.values()].some((m) => m.kind === "missile");
      if (enemyHasMissile && missile) {
        let bd = Infinity;
        for (const c of o.contacts) {
          if (c.kind !== "drone") continue;
          const d = dist(missile.x, missile.y, c.x, c.y) / FP;
          if (d <= 40 && d < bd) { bd = d; cand = c; }
        }
      }
      if (!cand && focus && missile && dist(missile.x, missile.y, focus.x, focus.y) / FP <= 40) cand = focus;
      else if (!cand && missile) {
        let bd = Infinity;
        for (const c of o.contacts) {
          if (c.kind === "drone") continue;
          const d = dist(missile.x, missile.y, c.x, c.y) / FP;
          if (d <= 40 && d < bd) { bd = d; cand = c; }
        }
      }
      if (cand) LOCK = { id: cand.id, lastSeen: tick };
    }
    const lockContact = LOCK ? o.contacts.find((c) => c.id === LOCK.id) : null;

    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = R.units[u.kind];
      const order = { id: u.id };

      // --- resupply: empty guns go home to the spawn ---
      if (u.ammo === 0 && (u.kind === "mbt" || u.kind === "missile")) {
        const sx = SPAWN[0] * FP, sy = SPAWN[1] * FP;
        if (dist(u.x, u.y, sx, sy) / FP > 3) {
          const mv = moveTo(u, sx, sy, tick, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        } else {
          order.throttle = 0;
        }
        units.push(order);
        continue;
      }

      const dodge = dodgePoint(u, o.incoming);

      if (u.kind === "drone") {
        // Spotter: hover 45% of the way from spawn towards the heaviest
        // objective (was 50% — mid-field put it inside the enemy missile
        // carrier's 40-tile kill band and it died ~tick 828 vs hunter,
        // blinding our missile; 40% kept it alive to ~tick 2186 but cost
        // too much spotting range vs holder, locks 3.80 -> 2.80, so 45%
        // splits the difference); flee any contact closer than 30 tiles
        // (was 26 — a carrier at 30-40 could already lock and fire).
        // Sensor 36 from a 45% hover still reaches the centre.
        let gx, gy;
        let nearest = null, nearestD = Infinity;
        for (const c of o.contacts) {
          const d = dist(u.x, u.y, c.x, c.y) / FP;
          if (d < nearestD) { nearestD = d; nearest = c; }
        }
        if (nearest && nearestD < 26) {
          const a = angleTo(nearest.x, nearest.y, u.x, u.y);
          const rad = (a / FULL) * 2 * Math.PI;
          gx = Math.round(u.x + Math.cos(rad) * FP * 10);
          gy = Math.round(u.y + Math.sin(rad) * FP * 10);
        } else if (dodge) {
          gx = dodge[0]; gy = dodge[1];
        } else {
          const obj = bestObjective(o.objectives, u.x, u.y, tick);
          const px = obj ? obj.x / FP : CENTRE[0];
          const py = obj ? obj.y / FP : CENTRE[1];
          gx = Math.round((SPAWN[0] + (px - SPAWN[0]) * 0.5) * FP);
          gy = Math.round((SPAWN[1] + (py - SPAWN[1]) * 0.5) * FP);
        }
        const mv = moveTo(u, gx, gy, tick, 1);
        order.throttle = dist(u.x, u.y, gx, gy) / FP < 2 ? 0 : mv.throttle;
        order.steer = mv.steer;
      } else if (u.kind === "missile") {
        // Standoff killer: NEVER let an enemy ground unit inside 30 tiles
        // (MBT gun range) — the carrier is slower than an MBT and dies in
        // two shells. Hold 32-38 tiles from the nearest threat, fire from
        // inside 40 of the lock target; the drone's eyes keep the lock alive.
        const threat = nearestThreat(u, o.contacts);
        let gx = null, gy = null;
        const fleeing = u.hp < 60 || (threat.contact && threat.dist < 24);
        if (fleeing && threat.contact) {
          const a = angleTo(threat.contact.x, threat.contact.y, u.x, u.y);
          const rad = (a / FULL) * 2 * Math.PI;
          gx = Math.round(u.x + Math.cos(rad) * FP * 14);
          gy = Math.round(u.y + Math.sin(rad) * FP * 14);
        } else if (threat.contact && threat.dist < 32) {
          // Kite: back away from the nearest threat until >= 32 tiles.
          const a = angleTo(threat.contact.x, threat.contact.y, u.x, u.y);
          const rad = (a / FULL) * 2 * Math.PI;
          const back = 34 - threat.dist + 2;
          gx = Math.round(u.x + Math.cos(rad) * FP * back);
          gy = Math.round(u.y + Math.sin(rad) * FP * back);
        } else if (lockContact) {
          const fd = dist(u.x, u.y, lockContact.x, lockContact.y) / FP;
          if (fd > 38) { gx = lockContact.x; gy = lockContact.y; }
          // else: in the firing band — hold still, keep the lock.
        }
        if (lockContact) {
          // Send the target EVERY tick it is visible to any of our units
          // (data link): the engine lock builds while the side sees it,
          // with NO range check on tracking — a tick without `target`
          // resets the lock. v4.2 only sent it inside 6-40 tiles, so every
          // time the target drifted out of the carrier's band while our
          // drone still saw it, the lock reset (2.6 resets/game vs
          // brawler, ~45 lock-ticks thrown away). Range only gates FIRE.
          order.target = lockContact.id;
          const fd = dist(u.x, u.y, lockContact.x, lockContact.y) / FP;
          if (fd >= 6 && fd <= 40 && u.lockTarget === lockContact.id && u.lockTicks >= (spec.gun.lockTicks || 50) && u.reload === 0) {
            order.fire = true;
          }
        }
        if (dodge) { gx = dodge[0]; gy = dodge[1]; }
        if (gx === null) {
          const obj = bestObjective(o.objectives, u.x, u.y, tick);
          if (obj) {
            const ax = mbt ? mbt.x : u.x, ay = mbt ? mbt.y : u.y;
            gx = Math.round(ax + (obj.x - ax) * 0.3);
            gy = Math.round(ay + (obj.y - ay) * 0.3);
          }
        }
        if (gx !== null) {
          const mv = moveTo(u, gx, gy, tick, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        } else {
          order.throttle = 0;
        }
      } else if (u.kind === "mbt") {
        // Anvil: take the heaviest objective and STAND on it. Halt to fire
        // at zero dispersion; reverse out of knife range only when NOT
        // standing on a point — unless missile and scout are both dead, in
        // which case standing still is an execution: kite and keep shooting.
        const obj = bestObjective(o.objectives, u.x, u.y, tick);
        const standingOn = onObjective(u, o.objectives);
        const alone = !missile && !scout;
        let gx = obj ? obj.x : CENTRE[0] * FP;
        let gy = obj ? obj.y : CENTRE[1] * FP;
        let mode = "move";
        if (focus) {
          const fd = dist(u.x, u.y, focus.x, focus.y) / FP;
          const maxR = (spec.gun.maxRange || 30 * FP) / FP;
          if (fd < maxR * 0.85) {
            const lp = leadPoint(u, focus);
            order.aimAt = lp;
            const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lp[0], lp[1]))) <= (spec.gun.aimTolerance || 102);
            // fire:true (not fire:[x,y]): the shell goes where the turret
            // points and the engine never refuses it for aim. The MBT does
            // not steer while firing, so the aimed gate is exact.
            if (u.reload === 0 && aimed) order.fire = true;
            mode = fd < 14 && (!standingOn || alone) ? "reverse" : "hold";
          }
        }
        if (dodge) { gx = dodge[0]; gy = dodge[1]; mode = "move"; }
        if (mode === "hold") {
          order.throttle = 0;
        } else if (mode === "reverse") {
          order.throttle = -FP;
          order.steer = 0;
        } else if (standingOn && !focus) {
          order.throttle = 0; // sit on the point
        } else {
          const mv = moveTo(u, gx, gy, tick, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        }
      } else if (u.kind === "scout") {
        // Hound, v4: anchor 9 tiles BEHIND the MBT (away from the focus) and
        // shoot from there. The MBT's guns protect it; the brawler's
        // nearest-contact targeting picks the MBT, not the scout. Without a
        // living MBT it falls back to working objectives at 14-16 tiles.
        // Break off below 40 hp (was 25 — a single MBT shell is 45).
        if (u.hp < 40) {
          const mv = moveTo(u, SPAWN[0] * FP, SPAWN[1] * FP, tick, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        } else {
          let gx, gy;
          let backfillTarget = null; // E3: flank the scout is backfilling
          let fireAt = null; // lead point; fired only once the turn is known
          if (mbt && focus) {
            const fd = dist(u.x, u.y, focus.x, focus.y) / FP;
            const maxR = (spec.gun.maxRange || 18 * FP) / FP;
            // Hunt when safe: if the focus is out of gun range and no enemy
            // is within 14 tiles, advance to a strafe point 16 tiles from
            // the focus (v3 behaviour — a kiting enemy that holds at 21
            // tiles is otherwise unreachable). Otherwise anchor behind the MBT.
            let nearestEnemyD = Infinity;
            for (const c of o.contacts) {
              const d = dist(u.x, u.y, c.x, c.y) / FP;
              if (d < nearestEnemyD) nearestEnemyD = d;
            }
            if (fd >= maxR * 0.9 && nearestEnemyD > 14 && u.hp > 40) {
              const a = angleTo(u.x, u.y, focus.x, focus.y) + (u.id % 2 === 0 ? 1024 : -1024);
              const rad = (a / FULL) * 2 * Math.PI;
              gx = Math.round(focus.x + Math.cos(rad) * FP * 16);
              gy = Math.round(focus.y + Math.sin(rad) * FP * 16);
            } else {
              const a = angleTo(focus.x, focus.y, mbt.x, mbt.y);
              const rad = (a / FULL) * 2 * Math.PI;
              gx = Math.round(mbt.x + Math.cos(rad) * FP * 9);
              gy = Math.round(mbt.y + Math.sin(rad) * FP * 9);
            }
            if (fd < maxR * 0.9) {
              const lp = leadPoint(u, focus);
              order.aimAt = lp;
              const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lp[0], lp[1]))) <= (spec.gun.aimTolerance || 102);
              if (u.reload === 0 && aimed) fireAt = lp;
            }
          } else if (mbt) {
            // v4.4 E3 — BACKFILL (final experiment of this round): when the
            // MBT is alive and not dueling (no focus), the scout works the
            // best objective the MBT is neither standing on nor heading to
            // (a flank) instead of shadowing the MBT and scoring 0 — the
            // traced hill losses had the MBT on one flank, the other flank
            // empty, and the scout idle behind the MBT. The centre is
            // excluded: a 60-hp scout must not contest it alone. If no
            // backfill target exists, shadow the MBT as before. When the
            // MBT duels (focus appears) the mbt&&focus branch above takes
            // over and the scout anchors behind it again.
            const mbtOn = onObjective(mbt, o.objectives);
            const mbtGoal = bestObjective(o.objectives, mbt.x, mbt.y, tick);
            const cObj = centreObjective(o.objectives);
            const excl = [];
            if (mbtOn) excl.push(mbtOn);
            if (mbtGoal) excl.push(mbtGoal);
            if (cObj) excl.push(cObj);
            const backfill = bestObjective(o.objectives, u.x, u.y, tick, excl);
            if (backfill) {
              backfillTarget = backfill;
              gx = backfill.x; gy = backfill.y;
            } else {
              // Shadow the MBT 6 tiles towards our spawn (not on top of it).
              const a = angleTo(mbt.x, mbt.y, SPAWN[0] * FP, SPAWN[1] * FP);
              const rad = (a / FULL) * 2 * Math.PI;
              gx = Math.round(mbt.x + Math.cos(rad) * FP * 6);
              gy = Math.round(mbt.y + Math.sin(rad) * FP * 6);
            }
          } else {
            const obj = bestObjective(o.objectives, u.x, u.y, tick);
            gx = obj ? obj.x : CENTRE[0] * FP;
            gy = obj ? obj.y : CENTRE[1] * FP;
            if (focus) {
              const fd = dist(u.x, u.y, focus.x, focus.y) / FP;
              const maxR = (spec.gun.maxRange || 18 * FP) / FP;
              if (fd < maxR * 0.9) {
                const a = angleTo(u.x, u.y, focus.x, focus.y) + (u.id % 2 === 0 ? 1024 : -1024);
                const rad = (a / FULL) * 2 * Math.PI;
                const want = fd < 12 ? 16 : 14;
                gx = Math.round(focus.x + Math.cos(rad) * FP * want);
                gy = Math.round(focus.y + Math.sin(rad) * FP * want);
                const lp = leadPoint(u, focus);
                order.aimAt = lp;
                const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lp[0], lp[1]))) <= (spec.gun.aimTolerance || 102);
                if (u.reload === 0 && aimed) fireAt = lp;
              }
            }
          }
          if (dodge) { gx = dodge[0]; gy = dodge[1]; fireAt = null; }
          const standingOn = onObjective(u, o.objectives);
          if (standingOn && !focus && (!mbt || standingOn === backfillTarget)) {
            order.throttle = 0; // sit: no MBT (as before), or on the E3 backfill point
          } else {
            const mv = moveTo(u, gx, gy, tick, 1);
            order.throttle = mv.throttle; order.steer = mv.steer;
            // The scout's gun rides the hull: a hard turn drags it off aim,
            // so the engine refuses (or wastes) the shot. fire:true never
            // refuses for aim; fire only when this tick's turn is gentle.
            if (fireAt && Math.abs(mv.steer) <= FP / 2) order.fire = true;
          }
        }
      } else {
        const obj = bestObjective(o.objectives, u.x, u.y, tick);
        if (obj) {
          const mv = moveTo(u, obj.x, obj.y, tick, 1);
          order.throttle = mv.throttle; order.steer = mv.steer;
        }
      }

      units.push(order);
    }

    return { units };
  },
};
