// rules.js — Curling match rules for Hammerfall Curling.
// Responsibility: end scoring, hammer rotation, blank ends, extra ends,
// hog-line and free-guard-zone enforcement, and match-state bookkeeping.
// It reads stone positions from physics.js but never moves stones itself,
// except restoring a position after a free-guard-zone violation.

import { ICE, MATCH, TEAMS, formatEndLabel, opposingTeam } from './config.js';
import {
  isStoneCountingInHouse,
  isStoneInFreeGuardZone,
  restoreStonePositions,
} from './physics.js';

export function createMatchState(options) {
  const regulationEnds = options.regulationEnds || MATCH.defaultEndCount;
  const firstHammerTeam = options.firstHammerTeam || 'red';
  return {
    regulationEnds,
    currentEnd: 1,
    hammerTeam: firstHammerTeam,
    firstHammerTeam,
    endScores: [], // [{end, red, yellow, scoringTeam, blank}]
    totals: { red: 0, yellow: 0 },
    stonesThrownThisEnd: 0,
    stonesRemaining: {
      red: MATCH.stonesPerTeamPerEnd,
      yellow: MATCH.stonesPerTeamPerEnd,
    },
    freeGuardZoneEnabled: options.freeGuardZoneEnabled !== false,
    matchWinner: null,
    extraEndsPlayed: 0,
    statistics: {
      red: createTeamStatistics(),
      yellow: createTeamStatistics(),
    },
  };
}

export function createTeamStatistics() {
  return {
    stonesDelivered: 0,
    takeoutsMade: 0,
    guardsPlaced: 0,
    drawsIntoHouse: 0,
    closestDrawDistance: Infinity,
    hogLineViolations: 0,
    endsScored: 0,
    steals: 0,
    blankEndsKept: 0,
  };
}

export function teamToThrowNext(match) {
  // The team without the hammer throws first in the end; throws then
  // strictly alternate, so parity of stones thrown decides the turn.
  const firstTeam = opposingTeam(match.hammerTeam);
  return match.stonesThrownThisEnd % 2 === 0
    ? firstTeam
    : opposingTeam(firstTeam);
}

export function isHammerStone(match) {
  return match.stonesThrownThisEnd === MATCH.stonesPerTeamPerEnd * 2 - 1;
}

export function stonesRemainingForTeam(match, teamId) {
  return match.stonesRemaining[teamId];
}

export function registerStoneDelivered(match, teamId) {
  match.stonesThrownThisEnd += 1;
  match.stonesRemaining[teamId] = Math.max(0, match.stonesRemaining[teamId] - 1);
  match.statistics[teamId].stonesDelivered += 1;
}

export function isEndComplete(match) {
  return match.stonesThrownThisEnd >= MATCH.stonesPerTeamPerEnd * 2;
}

export function distanceFromButton(stone) {
  return Math.hypot(stone.x - ICE.houseCenterX, stone.y - ICE.centerY);
}

// The heart of curling scoring: only the team owning the stone closest
// to the button scores, one point per stone closer than the opponent's
// best. Stones outside the twelve-foot ring never count.
export function scoreEnd(stones) {
  const counting = stones
    .filter((stone) => stone.state !== 'removed' && isStoneCountingInHouse(stone))
    .map((stone) => ({ stone, distance: distanceFromButton(stone) }))
    .sort((a, b) => a.distance - b.distance);

  if (counting.length === 0) {
    return {
      scoringTeam: null,
      points: 0,
      blank: true,
      countingStones: [],
      closestDistance: Infinity,
      summary: 'Blank end — no stones in the house.',
    };
  }

  const scoringTeam = counting[0].stone.team;
  const opponentBest = counting.find((entry) => entry.stone.team !== scoringTeam);
  const opponentBestDistance = opponentBest ? opponentBest.distance : Infinity;
  const scoringEntries = counting.filter(
    (entry) => entry.stone.team === scoringTeam && entry.distance < opponentBestDistance,
  );

  return {
    scoringTeam,
    points: scoringEntries.length,
    blank: false,
    countingStones: scoringEntries.map((entry) => entry.stone),
    closestDistance: counting[0].distance,
    opponentBestDistance,
    summary: `${TEAMS[scoringTeam].displayName} scores ${scoringEntries.length}.`,
  };
}

// Current shot rock picture mid-end, for HUD hints and AI evaluation.
export function describeHouseSituation(stones) {
  const result = scoreEnd(stones);
  const inHouse = stones.filter(
    (stone) => stone.state !== 'removed' && isStoneCountingInHouse(stone),
  );
  return {
    shotTeam: result.scoringTeam,
    shotCount: result.points,
    stonesInHouse: inHouse.length,
    redInHouse: inHouse.filter((stone) => stone.team === 'red').length,
    yellowInHouse: inHouse.filter((stone) => stone.team === 'yellow').length,
    closestDistance: result.closestDistance,
  };
}

// Hammer goes to the team that did not score; a blank end keeps the
// hammer where it is. This single rule creates most curling strategy.
export function determineNextHammerTeam(match, endResult) {
  if (endResult.blank || !endResult.scoringTeam) return match.hammerTeam;
  return opposingTeam(endResult.scoringTeam);
}

export function recordEndResult(match, endResult) {
  const entry = {
    end: match.currentEnd,
    red: endResult.scoringTeam === 'red' ? endResult.points : 0,
    yellow: endResult.scoringTeam === 'yellow' ? endResult.points : 0,
    scoringTeam: endResult.scoringTeam,
    blank: endResult.blank,
    hammerTeam: match.hammerTeam,
    label: formatEndLabel(match.currentEnd, match.regulationEnds),
  };
  match.endScores.push(entry);
  match.totals.red += entry.red;
  match.totals.yellow += entry.yellow;

  if (endResult.scoringTeam) {
    const stats = match.statistics[endResult.scoringTeam];
    stats.endsScored += 1;
    if (endResult.scoringTeam !== match.hammerTeam) stats.steals += 1;
  } else {
    match.statistics[match.hammerTeam].blankEndsKept += 1;
  }
  return entry;
}

export function isRegulationComplete(match) {
  return match.currentEnd >= match.regulationEnds;
}

export function matchLeader(match) {
  if (match.totals.red === match.totals.yellow) return null;
  return match.totals.red > match.totals.yellow ? 'red' : 'yellow';
}

// Decide what happens after an end is recorded: next end, extra end on
// a tie, or the match is over. A team that cannot mathematically catch
// up still plays out the ends — club curlers finish their game.
export function advanceAfterEnd(match, endResult) {
  const nextHammer = determineNextHammerTeam(match, endResult);
  if (!isRegulationComplete(match)) {
    match.currentEnd += 1;
    match.hammerTeam = nextHammer;
    resetEndCounters(match);
    return { action: 'next-end', hammerTeam: nextHammer };
  }
  const leader = matchLeader(match);
  if (!leader) {
    match.currentEnd += 1;
    match.extraEndsPlayed += 1;
    match.hammerTeam = nextHammer;
    resetEndCounters(match);
    return { action: 'extra-end', hammerTeam: nextHammer };
  }
  match.matchWinner = leader;
  return { action: 'match-over', winner: leader };
}

export function resetEndCounters(match) {
  match.stonesThrownThisEnd = 0;
  match.stonesRemaining = {
    red: MATCH.stonesPerTeamPerEnd,
    yellow: MATCH.stonesPerTeamPerEnd,
  };
}

// Hog line: a delivered stone that stops short of the far hog line
// without touching another stone is removed from play.
export function enforceHogLineRule(deliveredStone) {
  if (!deliveredStone || deliveredStone.state === 'removed') {
    return { removed: false, reason: '' };
  }
  const fullyShort = deliveredStone.x + deliveredStone.radius < ICE.farHogLineX;
  if (fullyShort && !deliveredStone.touchedAnotherStone) {
    deliveredStone.state = 'removed';
    deliveredStone.removalReason = 'hog-line';
    deliveredStone.fadeAlpha = 1;
    return { removed: true, reason: 'hog-line' };
  }
  return { removed: false, reason: '' };
}

// Free guard zone: during the first five stones of the end, an opponent
// guard sitting between the hog line and the house may not be removed
// from play. Violations restore the guard and remove the delivered
// stone, matching the spirit of the real rule.
export function enforceFreeGuardZoneRule(match, stones, snapshot, deliveredStone, throwingTeam) {
  if (!match.freeGuardZoneEnabled) return { violation: false };
  if (match.stonesThrownThisEnd > MATCH.freeGuardZoneStoneCount) {
    return { violation: false };
  }
  const opponent = opposingTeam(throwingTeam);
  const protectedGuards = snapshot.filter((saved) => {
    if (saved.team !== opponent || saved.state === 'removed') return false;
    const probe = { x: saved.x, y: saved.y, radius: ICE.stoneRadius };
    return isStoneInFreeGuardZone(probe);
  });
  for (const saved of protectedGuards) {
    const current = stones.find((stone) => stone.serial === saved.serial);
    if (!current) continue;
    const knockedOut =
      current.state === 'removed' ||
      current.x + current.radius < ICE.farHogLineX ||
      Math.abs(current.y - ICE.centerY) > 204 - current.radius * 0.25;
    if (knockedOut) {
      restoreStonePositions(stones, snapshot);
      if (deliveredStone) {
        deliveredStone.state = 'removed';
        deliveredStone.removalReason = 'free-guard-zone';
        deliveredStone.fadeAlpha = 1;
      }
      return { violation: true, restoredGuardSerial: saved.serial };
    }
  }
  return { violation: false };
}

export function updateShotStatistics(match, context) {
  const stats = match.statistics[context.throwingTeam];
  if (context.opponentStonesRemoved > 0) {
    stats.takeoutsMade += context.opponentStonesRemoved;
  }
  const delivered = context.deliveredStone;
  if (delivered && delivered.state !== 'removed') {
    const distance = distanceFromButton(delivered);
    if (isStoneCountingInHouse(delivered)) {
      stats.drawsIntoHouse += 1;
      if (distance < stats.closestDrawDistance) {
        stats.closestDrawDistance = distance;
      }
    } else if (
      delivered.x > ICE.farHogLineX &&
      delivered.x < ICE.houseCenterX - ICE.houseRadius &&
      Math.abs(delivered.y - ICE.centerY) < ICE.houseRadius
    ) {
      stats.guardsPlaced += 1;
    }
  }
  if (context.hogLineRemoved) stats.hogLineViolations += 1;
}

export function buildResultHeadline(match) {
  const winner = match.matchWinner || matchLeader(match);
  if (!winner) return 'Honours even';
  const margin = Math.abs(match.totals.red - match.totals.yellow);
  const winnerName = TEAMS[winner].displayName;
  if (match.extraEndsPlayed > 0) return `${winnerName} wins it in the extra end`;
  if (margin === 1) return `${winnerName} steals the last point`;
  if (margin >= 5) return `${winnerName} runs away with it`;
  return `${winnerName} takes the match`;
}

export function describeHammerAdvantage(match) {
  const hammerName = TEAMS[match.hammerTeam].displayName;
  return `${hammerName} holds the hammer — last stone of the end.`;
}

export function scoreboardRows(match) {
  const rows = [];
  const totalColumns = Math.max(match.regulationEnds, match.endScores.length);
  for (const teamId of ['red', 'yellow']) {
    const cells = [];
    for (let end = 1; end <= totalColumns; end += 1) {
      const entry = match.endScores.find((score) => score.end === end);
      cells.push(entry ? String(entry[teamId]) : '·');
    }
    rows.push({
      team: teamId,
      displayName: TEAMS[teamId].displayName,
      cells,
      total: match.totals[teamId],
      hasHammer: match.hammerTeam === teamId,
    });
  }
  return rows;
}
