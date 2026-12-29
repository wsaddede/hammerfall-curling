// physics.js — Stone motion simulation for Hammerfall Curling.
// Responsibility: friction, low-speed curl, elastic stone collisions with
// spin transfer, sweeping effects, boundary removal and fixed-step
// integration. Pure simulation only: no rendering, no rules scoring.

import { ICE, PHYSICS, SHEET, clampNumber } from './config.js';

let nextStoneSerial = 1;

export function createStone(teamId, x, y) {
  const stone = {
    serial: nextStoneSerial,
    team: teamId,
    x,
    y,
    vx: 0,
    vy: 0,
    spin: 0, // -1 counter-clockwise, +1 clockwise, fractional after hits
    handleAngle: Math.random() * Math.PI * 2,
    radius: ICE.stoneRadius,
    state: 'rest', // rest | sliding | removed | delivered
    deliveredThisShot: false,
    touchedAnotherStone: false,
    crossedFarHogLine: false,
    wasInHouseAtDelivery: false,
    trail: [],
    removalReason: '',
    fadeAlpha: 1,
  };
  nextStoneSerial += 1;
  return stone;
}

export function resetStoneSerialCounter() {
  nextStoneSerial = 1;
}

export function cloneStone(stone) {
  return {
    ...stone,
    trail: stone.trail ? stone.trail.slice() : [],
  };
}

export function cloneStoneSet(stones) {
  return stones.map((stone) => cloneStone(stone));
}

export function stoneSpeed(stone) {
  return Math.hypot(stone.vx, stone.vy);
}

export function isStoneInHouse(stone) {
  const dx = stone.x - ICE.houseCenterX;
  const dy = stone.y - ICE.centerY;
  return Math.hypot(dx, dy) <= ICE.houseRadius + stone.radius * 0.35;
}

export function isStoneCountingInHouse(stone) {
  // A stone counts when any part of it touches the twelve-foot ring.
  const dx = stone.x - ICE.houseCenterX;
  const dy = stone.y - ICE.centerY;
  return Math.hypot(dx, dy) <= ICE.houseRadius + stone.radius;
}

export function isStoneInFreeGuardZone(stone) {
  return (
    stone.x > ICE.farHogLineX &&
    stone.x < ICE.houseCenterX - ICE.houseRadius &&
    Math.abs(stone.y - ICE.centerY) < SHEET.height / 2 &&
    !isStoneCountingInHouse(stone)
  );
}

export function isStoneGuardingHouse(stone) {
  return (
    stone.x > ICE.farHogLineX &&
    stone.x < ICE.houseCenterX - ICE.houseRadius * 0.55 &&
    Math.abs(stone.y - ICE.centerY) < ICE.houseRadius
  );
}

export function deliverStone(stone, angleRadians, releaseSpeed, spinDirection) {
  stone.vx = Math.cos(angleRadians) * releaseSpeed;
  stone.vy = Math.sin(angleRadians) * releaseSpeed;
  stone.spin = spinDirection;
  stone.state = 'sliding';
  stone.deliveredThisShot = true;
  stone.touchedAnotherStone = false;
  stone.crossedFarHogLine = stone.x >= ICE.farHogLineX;
  stone.trail = [{ x: stone.x, y: stone.y }];
  stone.fadeAlpha = 1;
  stone.removalReason = '';
}

// Curl acceleration grows as the stone slows: real granite barely bends
// at takeout weight and hooks hard in the last metres of a draw. The
// lateral direction is the right-hand perpendicular of travel for a
// clockwise (positive) handle, mirrored for counter-clockwise.
export function computeCurlAcceleration(stone, sweepFactor) {
  const speed = stoneSpeed(stone);
  if (speed < 0.5 || stone.spin === 0) return { ax: 0, ay: 0 };
  const lowSpeedBoost =
    PHYSICS.curlReferenceSpeed / (speed + PHYSICS.curlSpeedOffset);
  let magnitude = PHYSICS.curlStrength * Math.min(1.35, lowSpeedBoost);
  magnitude *= Math.abs(stone.spin);
  if (sweepFactor > 0) {
    magnitude *= 1 - sweepFactor * (1 - PHYSICS.sweepCurlMultiplier);
  }
  const rightX = -stone.vy / speed;
  const rightY = stone.vx / speed;
  const sign = stone.spin > 0 ? 1 : -1;
  return { ax: rightX * magnitude * sign, ay: rightY * magnitude * sign };
}

export function computeFrictionDeceleration(stone, sweepFactor) {
  const speed = stoneSpeed(stone);
  let deceleration =
    PHYSICS.baseDeceleration + PHYSICS.speedDecelerationFactor * speed;
  if (sweepFactor > 0) {
    deceleration *= 1 - sweepFactor * (1 - PHYSICS.sweepFrictionMultiplier);
  }
  return deceleration;
}

// Sweeping only helps when the brush is working the ice just in front of
// the running stone. Returns 0..1 effectiveness for this instant.
export function computeSweepEffectiveness(stone, brush) {
  if (!brush || !brush.active || stone.state !== 'sliding') return 0;
  const speed = stoneSpeed(stone);
  if (speed < 8) return 0;
  const aheadX = stone.x + (stone.vx / speed) * stone.radius * 1.5;
  const aheadY = stone.y + (stone.vy / speed) * stone.radius * 1.5;
  const brushDistance = Math.hypot(brush.x - aheadX, brush.y - aheadY);
  if (brushDistance > PHYSICS.sweepReachDistance) return 0;
  const proximity = 1 - brushDistance / PHYSICS.sweepReachDistance;
  const staminaFactor = brush.stamina === undefined ? 1 : clampNumber(brush.stamina, 0, 1);
  return clampNumber(0.35 + proximity * 0.65, 0, 1) * staminaFactor;
}

function integrateStoneMotion(stone, dt, sweepFactor) {
  const speed = stoneSpeed(stone);
  if (speed <= 0) return;
  const curl = computeCurlAcceleration(stone, sweepFactor);
  stone.vx += curl.ax * dt;
  stone.vy += curl.ay * dt;

  const speedAfterCurl = stoneSpeed(stone);
  const deceleration = computeFrictionDeceleration(stone, sweepFactor);
  const speedLoss = deceleration * dt;
  if (speedAfterCurl <= Math.max(speedLoss, PHYSICS.stopSpeedThreshold * dt * 8)) {
    if (speedAfterCurl < PHYSICS.stopSpeedThreshold) {
      stone.vx = 0;
      stone.vy = 0;
      return;
    }
  }
  const scale = Math.max(0, speedAfterCurl - speedLoss) / speedAfterCurl;
  stone.vx *= scale;
  stone.vy *= scale;

  stone.x += stone.vx * dt;
  stone.y += stone.vy * dt;
  stone.handleAngle += stone.spin * dt * 2.4;
  stone.spin *= Math.max(0, 1 - PHYSICS.spinDecayPerSecond * dt * 0.12);

  if (stone.deliveredThisShot && stone.x >= ICE.farHogLineX) {
    stone.crossedFarHogLine = true;
  }
}

// Elastic collision between equal-mass granite stones. Normal velocity
// components exchange with restitution; a slice of tangential velocity
// and handle spin transfers so hit-and-roll behaviour feels alive.
export function resolveStoneCollision(first, second, events) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const minimumDistance = first.radius + second.radius;
  const distance = Math.hypot(dx, dy);
  if (distance === 0 || distance >= minimumDistance) return false;

  const normalX = dx / distance;
  const normalY = dy / distance;
  const overlap = minimumDistance - distance;

  // Separate the pair so they never stay interpenetrated.
  const firstMovable = first.state === 'sliding';
  const secondMovable = second.state === 'sliding';
  if (firstMovable && secondMovable) {
    first.x -= normalX * overlap * 0.5;
    first.y -= normalY * overlap * 0.5;
    second.x += normalX * overlap * 0.5;
    second.y += normalY * overlap * 0.5;
  } else if (firstMovable) {
    first.x -= normalX * overlap;
    first.y -= normalY * overlap;
  } else if (secondMovable) {
    second.x += normalX * overlap;
    second.y += normalY * overlap;
  }

  const relativeNormalSpeed =
    (first.vx - second.vx) * normalX + (first.vy - second.vy) * normalY;
  if (relativeNormalSpeed <= 0) return false;

  const impulse =
    ((1 + PHYSICS.restitution) / 2) * relativeNormalSpeed;
  first.vx -= impulse * normalX;
  first.vy -= impulse * normalY;
  second.vx += impulse * normalX;
  second.vy += impulse * normalY;

  // Tangential friction drags the struck stone slightly sideways and
  // passes some handle rotation across the contact.
  const tangentX = -normalY;
  const tangentY = normalX;
  const relativeTangentSpeed =
    (first.vx - second.vx) * tangentX + (first.vy - second.vy) * tangentY;
  const tangentImpulse = relativeTangentSpeed * PHYSICS.tangentialFriction;
  first.vx -= tangentImpulse * tangentX;
  first.vy -= tangentImpulse * tangentY;
  second.vx += tangentImpulse * tangentX;
  second.vy += tangentImpulse * tangentY;

  const spinTransfer =
    (first.spin - second.spin) * PHYSICS.spinTransferFactor;
  first.spin -= spinTransfer;
  second.spin += spinTransfer;

  if (second.state === 'rest') second.state = 'sliding';
  if (first.state === 'rest') first.state = 'sliding';
  first.touchedAnotherStone = true;
  second.touchedAnotherStone = true;

  if (events) {
    events.push({
      type: 'collision',
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      impactSpeed: relativeNormalSpeed,
      strikerTeam: first.team,
      struckTeam: second.team,
      struckStone: second,
      strikerStone: first,
    });
  }
  return true;
}

export function markStoneRemoved(stone, reason) {
  if (stone.state === 'removed') return;
  stone.state = 'removed';
  stone.removalReason = reason;
  stone.fadeAlpha = 1;
}

// Stones that cross a side line or pass fully over the back line leave
// play. They keep sliding visually toward the boards but no longer
// collide or count.
export function applyBoundaryRemoval(stone, events) {
  if (stone.state !== 'sliding') return false;
  const sideMargin = stone.radius * 0.25;
  if (stone.y < sideMargin || stone.y > SHEET.height - sideMargin) {
    markStoneRemoved(stone, 'side-line');
    if (events) events.push({ type: 'removed', stone, reason: 'side-line' });
    return true;
  }
  if (stone.x - stone.radius > ICE.backLineX) {
    markStoneRemoved(stone, 'back-line');
    if (events) events.push({ type: 'removed', stone, reason: 'back-line' });
    return true;
  }
  if (stone.x < -stone.radius * 2) {
    markStoneRemoved(stone, 'behind-hack');
    if (events) events.push({ type: 'removed', stone, reason: 'behind-hack' });
    return true;
  }
  return false;
}

function advanceRemovedStone(stone, dt) {
  // Removed stones coast to the boards with heavier friction and fade.
  stone.x += stone.vx * dt;
  stone.y += stone.vy * dt;
  const damping = Math.max(0, 1 - 2.6 * dt);
  stone.vx *= damping;
  stone.vy *= damping;
  stone.handleAngle += stone.spin * dt * 2.0;
  if (stoneSpeed(stone) < 26) {
    stone.fadeAlpha = Math.max(0, stone.fadeAlpha - dt * 1.6);
  }
}

export function anyStoneMoving(stones) {
  return stones.some(
    (stone) => stone.state === 'sliding' && stoneSpeed(stone) > 0.5,
  );
}

export function allStonesSettled(stones) {
  return !stones.some(
    (stone) =>
      stone.state === 'sliding' && stoneSpeed(stone) > PHYSICS.stopSpeedThreshold,
  );
}

// One fixed simulation step for the whole sheet. The brush argument is
// the active sweeping state ({x, y, active, stamina}) in sheet-local
// coordinates, or null. Collision/removal events are appended to the
// optional events array for audio and commentary.
export function simulateStonePhysics(stones, dt, brush, events) {
  for (const stone of stones) {
    if (stone.state === 'sliding') {
      const sweepFactor = stone.deliveredThisShot
        ? computeSweepEffectiveness(stone, brush)
        : 0;
      stone.currentSweepFactor = sweepFactor;
      integrateStoneMotion(stone, dt, sweepFactor);
      if (stoneSpeed(stone) < PHYSICS.stopSpeedThreshold && stone.state === 'sliding') {
        stone.vx = 0;
        stone.vy = 0;
        stone.state = 'rest';
      }
      applyBoundaryRemoval(stone, events);
    } else if (stone.state === 'removed') {
      advanceRemovedStone(stone, dt);
    }
  }

  // Pairwise collisions; at most sixteen stones, so the quadratic loop
  // is trivial and keeps the simulation deterministic.
  for (let i = 0; i < stones.length; i += 1) {
    const first = stones[i];
    if (first.state !== 'sliding' && first.state !== 'rest') continue;
    for (let j = i + 1; j < stones.length; j += 1) {
      const second = stones[j];
      if (second.state !== 'sliding' && second.state !== 'rest') continue;
      if (first.state === 'rest' && second.state === 'rest') continue;
      resolveStoneCollision(first, second, events);
    }
  }
}

// Run a cloned position forward until everything stops. Used by the AI
// candidate search and by the aiming prediction arc, so what the player
// sees predicted is exactly what the physics will do.
export function simulateShotToRest(stones, brush, options = {}) {
  const dt = options.timeStep || 1 / 120;
  const maximumSeconds = options.maximumSeconds || PHYSICS.maximumSimulationSeconds;
  const events = [];
  const pathPoints = [];
  const delivered = stones.find((stone) => stone.deliveredThisShot);
  let elapsed = 0;
  let sampleTimer = 0;
  while (elapsed < maximumSeconds) {
    simulateStonePhysics(stones, dt, brush || null, events);
    elapsed += dt;
    sampleTimer += dt;
    if (options.recordPath && delivered && sampleTimer >= (options.pathSampleSeconds || 0.09)) {
      sampleTimer = 0;
      pathPoints.push({ x: delivered.x, y: delivered.y, speed: stoneSpeed(delivered) });
    }
    if (allStonesSettled(stones)) break;
  }
  for (const stone of stones) {
    if (stone.state === 'sliding') {
      stone.vx = 0;
      stone.vy = 0;
      stone.state = 'rest';
    }
  }
  return { stones, events, pathPoints, elapsedSeconds: elapsed };
}

// Predict the delivered stone's path for the aiming display. Stops the
// drawn arc at first contact so the line never hooks through a stone.
export function predictShotPath(stones, angleRadians, releaseSpeed, spinDirection) {
  const clones = cloneStoneSet(stones.filter((stone) => stone.state !== 'removed'));
  const shooter = createStone('red', ICE.hackX, ICE.centerY);
  shooter.serial = -1;
  deliverStone(shooter, angleRadians, releaseSpeed, spinDirection);
  clones.push(shooter);
  const points = [{ x: shooter.x, y: shooter.y }];
  const dt = 1 / 180;
  let elapsed = 0;
  let contactPoint = null;
  while (elapsed < PHYSICS.maximumSimulationSeconds) {
    const events = [];
    simulateStonePhysics(clones, dt, null, events);
    elapsed += dt;
    if (points.length === 0 || Math.hypot(shooter.x - points[points.length - 1].x, shooter.y - points[points.length - 1].y) > 7) {
      points.push({ x: shooter.x, y: shooter.y });
    }
    const hit = events.find((event) => event.type === 'collision');
    if (hit) {
      contactPoint = { x: hit.x, y: hit.y, struckTeam: hit.struckTeam };
      break;
    }
    if (shooter.state !== 'sliding' || stoneSpeed(shooter) < PHYSICS.stopSpeedThreshold) break;
  }
  points.push({ x: shooter.x, y: shooter.y });
  return {
    points: smoothPathPoints(points),
    restingPoint: { x: shooter.x, y: shooter.y },
    contactPoint,
    crossedHogLine: shooter.crossedFarHogLine,
  };
}

// Light Chaikin smoothing so the dashed prediction arc reads as one
// clean curve with no kink at the release point or at sample joins.
export function smoothPathPoints(points) {
  if (points.length < 3) return points.slice();
  let current = points.slice();
  for (let pass = 0; pass < 2; pass += 1) {
    const next = [current[0]];
    for (let i = 0; i < current.length - 1; i += 1) {
      const a = current[i];
      const b = current[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

export function recordStoneTrailPoint(stone) {
  if (!stone.trail) stone.trail = [];
  const last = stone.trail[stone.trail.length - 1];
  if (!last || Math.hypot(stone.x - last.x, stone.y - last.y) > 9) {
    stone.trail.push({ x: stone.x, y: stone.y });
    if (stone.trail.length > 140) stone.trail.shift();
  }
}

export function snapshotStonePositions(stones) {
  return stones.map((stone) => ({
    serial: stone.serial,
    x: stone.x,
    y: stone.y,
    state: stone.state,
    team: stone.team,
  }));
}

export function restoreStonePositions(stones, snapshot) {
  for (const saved of snapshot) {
    const stone = stones.find((candidate) => candidate.serial === saved.serial);
    if (!stone) continue;
    stone.x = saved.x;
    stone.y = saved.y;
    stone.vx = 0;
    stone.vy = 0;
    stone.state = saved.state === 'removed' ? 'removed' : 'rest';
    stone.fadeAlpha = 1;
    stone.removalReason = '';
  }
}
