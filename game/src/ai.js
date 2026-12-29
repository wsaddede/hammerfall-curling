// ai.js — Opponent shot selection for Hammerfall Curling.
// Responsibility: read the house situation, generate candidate shots
// (guards, draws, freezes, takeouts, peels, raises), solve each one by
// simulating it with the real physics, score the resulting position,
// and execute the winner with difficulty-scaled human error. The AI
// also decides when to sweep its own stone.

import {
  ICE,
  MATCH,
  SHOT_NAMES,
  estimateReleaseSpeedForDistance,
  estimateStoppingDistance,
  opposingTeam,
  powerForReleaseSpeed,
} from './config.js';
import {
  cloneStoneSet,
  createStone,
  deliverStone,
  isStoneCountingInHouse,
  isStoneGuardingHouse,
  isStoneInFreeGuardZone,
  simulateShotToRest,
  stoneSpeed,
} from './physics.js';
import { distanceFromButton, scoreEnd } from './rules.js';

function gaussianRandom(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function liveStones(stones) {
  return stones.filter((stone) => stone.state !== 'removed');
}

function guardCoverValue(stone, stones) {
  // A guard is worth most when it sits on the line between the hack and
  // a counting stone (or the button), screening it from takeouts.
  const protectedPoints = stones
    .filter((other) => other.team === stone.team && isStoneCountingInHouse(other))
    .map((other) => ({ x: other.x, y: other.y }));
  protectedPoints.push({ x: ICE.houseCenterX, y: ICE.centerY });
  let best = 0;
  for (const point of protectedPoints) {
    const lineFraction =
      (stone.x - ICE.hackX) / Math.max(1, point.x - ICE.hackX);
    if (lineFraction < 0.35 || lineFraction > 1) continue;
    const lineY = ICE.centerY + (point.y - ICE.centerY) * lineFraction;
    const offset = Math.abs(stone.y - lineY);
    const cover = Math.max(0, 1 - offset / (ICE.stoneRadius * 2.6));
    best = Math.max(best, cover);
  }
  return best;
}

// Static evaluation of a resting position from the AI team's viewpoint.
// Positive is good for the AI. This is the function candidate shots are
// judged by after full physics simulation, so tactics emerge from the
// position values rather than from scripted preferences.
export function evaluatePosition(stones, aiTeam, context) {
  const opponent = opposingTeam(aiTeam);
  const live = liveStones(stones);
  const endScore = scoreEnd(live);
  const stonesLeft = context ? context.stonesRemainingTotal : 8;
  const endProgress = 1 - stonesLeft / (MATCH.stonesPerTeamPerEnd * 2);
  let value = 0;

  if (endScore.scoringTeam === aiTeam) {
    value += endScore.points * (1.5 + endProgress * 1.6);
  } else if (endScore.scoringTeam === opponent) {
    value -= endScore.points * (1.5 + endProgress * 1.6);
  }

  for (const stone of live) {
    const sign = stone.team === aiTeam ? 1 : -1;
    if (isStoneCountingInHouse(stone)) {
      const distance = distanceFromButton(stone);
      value += sign * 1.15 * Math.exp(-distance / 95);
      // A counting stone buried behind its own guard is hard to remove.
      const covered = live.some(
        (guard) =>
          guard.team === stone.team &&
          isStoneGuardingHouse(guard) &&
          guardCoverValue(guard, live) > 0.45,
      );
      if (covered) value += sign * 0.42;
      else if (context && context.tacticalDepth >= 2 && stonesLeft > 2) {
        value -= sign * 0.18; // exposed shot stone invites a takeout
      }
    } else if (isStoneGuardingHouse(stone)) {
      value += sign * (0.28 + guardCoverValue(stone, live) * 0.62);
    } else if (stone.x > ICE.farHogLineX) {
      value += sign * 0.05;
    }
  }

  // Hammer economics: with the hammer, a blank is acceptable and a
  // multi-point end is gold; without it, holding shot late is a steal.
  if (context) {
    const aiHasHammer = context.hammerTeam === aiTeam;
    if (aiHasHammer && endScore.blank) value += 0.22;
    if (!aiHasHammer && endScore.scoringTeam === aiTeam && stonesLeft <= 3) {
      value += 0.55;
    }
    if (aiHasHammer && endScore.scoringTeam === aiTeam && endScore.points >= 2) {
      value += 0.5;
    }
    // Late in the match, protect a lead / chase a deficit.
    const scoreDiff = (context.totals[aiTeam] || 0) - (context.totals[opponent] || 0);
    if (context.currentEnd >= context.regulationEnds) {
      value += scoreDiff * 0.04;
    }
  }
  return value;
}

function buildCandidateShots(stones, aiTeam, context) {
  const opponent = opposingTeam(aiTeam);
  const live = liveStones(stones);
  const opponentInHouse = live.filter(
    (stone) => stone.team === opponent && isStoneCountingInHouse(stone),
  );
  const ownInHouse = live.filter(
    (stone) => stone.team === aiTeam && isStoneCountingInHouse(stone),
  );
  const opponentGuards = live.filter(
    (stone) => stone.team === opponent && isStoneInFreeGuardZone(stone),
  );
  const ownGuards = live.filter(
    (stone) => stone.team === aiTeam && isStoneGuardingHouse(stone),
  );
  const situation = scoreEnd(live);
  const aiIsShot = situation.scoringTeam === aiTeam;
  const stonesThrown = context.stonesThrownThisEnd;
  const candidates = [];
  const add = (type, targetX, targetY, arrivalSpeed, spin, priority) => {
    candidates.push({ type, targetX, targetY, arrivalSpeed, spin, priority });
  };

  // Guards: centre guard early or when protecting shot stone, corner
  // guards when building a multi-point end with the hammer.
  const guardPriority = stonesThrown < 4 || aiIsShot ? 9 : 5;
  add('guard', 712, ICE.centerY, 0, 1, guardPriority);
  add('guard', 712, ICE.centerY, 0, -1, guardPriority);
  add('guard', 752, ICE.centerY - 52, 0, 1, guardPriority - 1);
  add('guard', 752, ICE.centerY + 52, 0, -1, guardPriority - 1);
  add('guard', 668, ICE.centerY - 86, 0, -1, 4);
  add('guard', 668, ICE.centerY + 86, 0, 1, 4);
  add('guard', 788, ICE.centerY, 0, 1, guardPriority - 2);

  // Draws. Both handle directions are always offered: with a centre
  // guard in the way, one curl direction arcs around it while the other
  // crashes into it, and the simulator can tell the difference.
  const drawPriority = opponentInHouse.length === 0 ? 9 : 7;
  for (const spin of [1, -1]) {
    add('draw', ICE.houseCenterX, ICE.centerY, 0, spin, drawPriority);
    add('draw', ICE.houseCenterX - 58, ICE.centerY - 46, 0, spin, drawPriority - 1);
    add('draw', ICE.houseCenterX - 58, ICE.centerY + 46, 0, spin, drawPriority - 1);
    add('draw', ICE.houseCenterX + 62, ICE.centerY - 52, 0, spin, 5);
    add('draw', ICE.houseCenterX + 62, ICE.centerY + 52, 0, spin, 5);
    add('draw', ICE.houseCenterX - 105, ICE.centerY, 0, spin, 6);
  }
  // Wide-line draws that start well outside a centre guard and curl
  // back in behind it — the classic answer to a guard on the centre line.
  if (opponentGuards.length > 0 || ownGuards.length > 0) {
    add('draw', ICE.houseCenterX - 18, ICE.centerY - 30, 0, 1, 8);
    add('draw', ICE.houseCenterX - 18, ICE.centerY + 30, 0, -1, 8);
    add('draw', ICE.houseCenterX + 24, ICE.centerY, 0, 1, 7);
    add('draw', ICE.houseCenterX + 24, ICE.centerY, 0, -1, 7);
  }

  // Takeouts and hit-and-rolls on every opponent stone that matters.
  for (const target of opponentInHouse) {
    add('takeout', target.x, target.y, 215, 0, 10);
    add('takeout', target.x, target.y, 165, 1, 8);
    add('takeout', target.x, target.y, 165, -1, 8);
    add('hitAndRoll', target.x, target.y, 118, 1, 7);
    add('hitAndRoll', target.x, target.y, 118, -1, 7);
    // Freeze: draw up tight in front of the shot stone.
    add('freeze', target.x - ICE.stoneRadius * 2.05, target.y, 0, 1, 7);
    add('freeze', target.x - ICE.stoneRadius * 2.05, target.y, 0, -1, 7);
  }

  // Peeling opponent guards is only legal once the free guard zone
  // window has passed (or when the rule is switched off).
  const peelLegal =
    !context.freeGuardZoneEnabled ||
    stonesThrown >= MATCH.freeGuardZoneStoneCount;
  if (peelLegal) {
    for (const guard of opponentGuards) {
      add('peel', guard.x, guard.y, 235, 0, 7);
      add('takeout', guard.x, guard.y, 180, 1, 5);
      add('takeout', guard.x, guard.y, 180, -1, 5);
    }
  }

  // Raises: tap an own guard into the house when it sits on a good line.
  for (const guard of ownGuards) {
    if (ownInHouse.length < 3) {
      add('raise', guard.x, guard.y, 92, 0, 6);
    }
  }

  // With the hammer and nothing to gain, blanking keeps last stone.
  if (context.hammerTeam === aiTeam && situation.blank && stonesThrown >= 12) {
    add('blankAttempt', ICE.houseCenterX + 40, ICE.centerY, 260, 0, 6);
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}

// Solve release angle/speed for one candidate by simulating and
// correcting. Draw-weight shots correct on resting position; hit-weight
// shots correct on the contact point and arrival pace.
export function solveCandidateShot(stones, aiTeam, candidate, refinementPasses) {
  const travelDistance = Math.max(
    60,
    Math.hypot(candidate.targetX - ICE.hackX, candidate.targetY - ICE.centerY),
  );
  let releaseSpeed = estimateReleaseSpeedForDistance(
    travelDistance,
    candidate.arrivalSpeed,
  );
  const initialReleaseSpeed = releaseSpeed;
  // Draw-weight shots may never escalate into smash weight just because
  // a guard blocked the line; they must find a way around instead.
  const maximumReleaseSpeed =
    candidate.arrivalSpeed > 40 ? 680 : initialReleaseSpeed + 34;
  let angle = Math.atan2(candidate.targetY - ICE.centerY, candidate.targetX - ICE.hackX);
  let simulation = null;
  // Once a blocker forces the line wider, later corrections may not
  // pull the angle back into the blocker while chasing the target.
  let widenedAngleLimit = null;

  for (let pass = 0; pass < refinementPasses; pass += 1) {
    simulation = runCandidateSimulation(stones, aiTeam, angle, releaseSpeed, candidate.spin);
    const shooter = simulation.shooter;
    const contact = simulation.events.find((event) => event.type === 'collision');

    if (candidate.arrivalSpeed > 40 && contact) {
      const lateralError = contact.y - candidate.targetY;
      angle -= lateralError / travelDistance;
      const impact = contact.impactSpeed || candidate.arrivalSpeed;
      releaseSpeed += (candidate.arrivalSpeed - impact) * 0.55;
    } else if (candidate.arrivalSpeed > 40 && !contact) {
      // Missed everything: correct toward where the stone crossed the
      // target's x-plane, and add a touch of weight.
      const lateralError = shooter.y - candidate.targetY;
      angle -= (lateralError / travelDistance) * 0.8;
      if (shooter.x < candidate.targetX) releaseSpeed += 14;
    } else if (contact) {
      // Blocked by a stone on the way in: widen the line against the
      // curl so the next attempt arcs around the blocker, and hold
      // the weight at draw pace rather than blasting through it.
      angle -= candidate.spin * 0.03;
      widenedAngleLimit = angle;
      releaseSpeed = Math.min(releaseSpeed, initialReleaseSpeed + 8);
    } else {
      const lateralError = shooter.y - candidate.targetY;
      const lengthError = candidate.targetX - shooter.x;
      angle -= lateralError / travelDistance;
      releaseSpeed += lengthError * 0.19;
    }
    if (widenedAngleLimit !== null && candidate.spin > 0) {
      angle = Math.min(angle, widenedAngleLimit);
    } else if (widenedAngleLimit !== null && candidate.spin < 0) {
      angle = Math.max(angle, widenedAngleLimit);
    }
    releaseSpeed = Math.max(140, Math.min(maximumReleaseSpeed, releaseSpeed));
  }

  simulation = runCandidateSimulation(stones, aiTeam, angle, releaseSpeed, candidate.spin);
  return { angle, releaseSpeed, simulation };
}

function runCandidateSimulation(stones, aiTeam, angle, releaseSpeed, spin) {
  const clones = cloneStoneSet(liveStones(stones));
  const shooter = createStone(aiTeam, ICE.hackX, ICE.centerY);
  shooter.serial = -1000 - Math.floor(Math.random() * 1000);
  deliverStone(shooter, angle, releaseSpeed, spin);
  clones.push(shooter);
  const result = simulateShotToRest(clones, null, { timeStep: 1 / 60 });
  return { stones: result.stones, events: result.events, shooter };
}

// Penalise a candidate that wrecks the AI's own guard. Without this the
// evaluator sometimes accepts trading a perfect centre guard for a
// marginal draw; real skips protect their guards.
function ownGuardDamagePenalty(beforeStones, afterStones, aiTeam) {
  let penalty = 0;
  for (const before of beforeStones) {
    if (before.team !== aiTeam || before.state === 'removed') continue;
    if (!isStoneGuardingHouse(before)) continue;
    const after = afterStones.find((stone) => stone.serial === before.serial);
    if (!after || after.state === 'removed') {
      penalty += 4.0;
    } else {
      const moved = Math.hypot(after.x - before.x, after.y - before.y);
      if (moved > ICE.stoneRadius * 1.4) penalty += Math.min(5.0, moved / 34);
    }
  }
  return penalty;
}

function opponentRemovalBonus(beforeStones, afterStones, aiTeam) {
  const opponent = opposingTeam(aiTeam);
  let bonus = 0;
  for (const before of beforeStones) {
    if (before.team !== opponent || before.state === 'removed') continue;
    const after = afterStones.find((stone) => stone.serial === before.serial);
    if (!after || after.state === 'removed') {
      bonus += isStoneCountingInHouse(before) ? 0.9 : 0.45;
    }
  }
  return bonus;
}

// Main entry: choose the AI's next shot. Returns everything the game
// needs to display the tactic and deliver the stone.
export function chooseAiShot(stones, aiTeam, match, difficulty, rng = Math.random) {
  const context = {
    hammerTeam: match.hammerTeam,
    stonesThrownThisEnd: match.stonesThrownThisEnd,
    stonesRemainingTotal:
      match.stonesRemaining.red + match.stonesRemaining.yellow,
    freeGuardZoneEnabled: match.freeGuardZoneEnabled,
    totals: match.totals,
    currentEnd: match.currentEnd,
    regulationEnds: match.regulationEnds,
    tacticalDepth: difficulty.tacticalDepth,
  };
  const candidates = buildCandidateShots(stones, aiTeam, context)
    .slice(0, difficulty.candidateBudget);
  const refinementPasses = difficulty.tacticalDepth >= 3 ? 5 : difficulty.tacticalDepth === 2 ? 4 : 3;
  const baselineValue = evaluatePosition(stones, aiTeam, context);

  let best = null;
  for (const candidate of candidates) {
    const solved = solveCandidateShot(stones, aiTeam, candidate, refinementPasses);
    const afterStones = solved.simulation.stones;
    let value = evaluatePosition(afterStones, aiTeam, context);
    value -= ownGuardDamagePenalty(stones, afterStones, aiTeam);
    // A draw, freeze or guard that crashes into our own stone has
    // failed its purpose even if the wreckage lands kindly; only a
    // called raise may deliberately strike an own guard.
    if (['draw', 'freeze', 'guard'].includes(candidate.type)) {
      const crashedIntoOwn = solved.simulation.events.some(
        (event) => event.type === 'collision' && event.struckTeam === aiTeam,
      );
      if (crashedIntoOwn) value -= 5.5;
    }
    value += opponentRemovalBonus(stones, afterStones, aiTeam);
    // Prefer shots that actually reach the playing area.
    const shooter = solved.simulation.shooter;
    if (shooter.state === 'removed' && candidate.arrivalSpeed === 0) value -= 1.4;
    if (shooter.x + shooter.radius < ICE.farHogLineX && !shooter.touchedAnotherStone) {
      value -= 2.2;
    }
    value += gaussianRandom(rng) * difficulty.evaluationNoise;
    if (!best || value > best.value) {
      best = { candidate, solved, value };
    }
  }

  const { candidate, solved } = best;
  // Human error, scaled by difficulty, applied after the decision so
  // the tactic is sound even when the execution wobbles.
  const angleError =
    gaussianRandom(rng) * difficulty.angleErrorDegrees * (Math.PI / 180);
  const powerErrorFactor =
    1 + (gaussianRandom(rng) * difficulty.powerErrorPercent) / 100;
  const executedSpeed = solved.releaseSpeed * powerErrorFactor;

  return {
    type: candidate.type,
    label: SHOT_NAMES[candidate.type] || candidate.type,
    angleRadians: solved.angle + angleError,
    plannedAngleRadians: solved.angle,
    releaseSpeed: executedSpeed,
    power: powerForReleaseSpeed(executedSpeed),
    spin: candidate.spin,
    targetX: candidate.targetX,
    targetY: candidate.targetY,
    desiredStopX: candidate.arrivalSpeed > 40 ? candidate.targetX + 130 : candidate.targetX,
    arrivalSpeed: candidate.arrivalSpeed,
    expectedValue: best.value,
    baselineValue,
    sweepSkill: difficulty.sweepSkill,
  };
}

// While its stone slides, the AI sweeps when the projected stopping
// point falls short of the called weight, or to hold the line when the
// stone is curling toward trouble. Skill gates how early it reacts.
export function decideAiSweeping(stone, shotPlan, brushState) {
  if (!stone || stone.state !== 'sliding') return false;
  const speed = stoneSpeed(stone);
  if (speed < 55) return false;
  if (brushState.stamina <= 0.04) return false;
  const projectedStopX =
    stone.x + estimateStoppingDistance(speed) * (stone.vx / Math.max(1, speed));
  const shortBy = shotPlan.desiredStopX - projectedStopX;
  const reactionThreshold = 46 - shotPlan.sweepSkill * 34;
  if (shortBy > reactionThreshold && stone.x < shotPlan.targetX) return true;
  // Hold the line: heavy curl while still short of the house.
  if (
    Math.abs(stone.spin) > 0.4 &&
    stone.x > ICE.farHogLineX &&
    stone.x < ICE.houseCenterX - ICE.houseRadius &&
    shortBy > -30 &&
    shotPlan.arrivalSpeed === 0
  ) {
    return shotPlan.sweepSkill > 0.6;
  }
  return false;
}

export function describeAiIntent(shotPlan, teamName) {
  const phrases = {
    guard: 'puts up a guard',
    draw: 'draws toward the button',
    takeout: 'calls the takeout',
    freeze: 'freezes onto shot stone',
    hitAndRoll: 'hits and rolls',
    peel: 'peels the guard',
    raise: 'raises the guard in',
    blankAttempt: 'plays for the blank',
  };
  return `${teamName} ${phrases[shotPlan.type] || 'delivers'}`;
}
