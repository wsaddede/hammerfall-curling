// broadcast.js — Television-style presentation layer for Hammerfall Curling.
// Responsibility: running commentary lines, win-probability estimation,
// crowd excitement tracking and end-of-end story summaries. It observes
// game events and produces text; it never changes game state.

import { TEAMS, opposingTeam } from './config.js';
import { describeHouseSituation } from './rules.js';

const OPENING_LINES = [
  'Welcome to Hammerfall Arena — sheet four is keen and true tonight.',
  'Granite on ice, hammer in hand. This one has the makings of a classic.',
  'The house is empty, the crowd is loud, and the first guard is coming.',
];

const TAKEOUT_LINES = [
  'Clean takeout! That stone is heading for the boards.',
  'Struck with authority — nothing left of that one.',
  'What a hit. The house just got a lot quieter.',
];

const DRAW_LINES = [
  'Soft weight, perfect line — that draw is buried.',
  'Right to the button. The skip could not have placed it better.',
  'Beautiful touch. That stone is counting all day.',
];

const GUARD_LINES = [
  'Guard goes up in front of the house.',
  'A sentry on the centre line. Takeouts just got harder.',
  'Protection placed. Now the house can fill up behind it.',
];

const MISS_LINES = [
  'That one slides through — too much weight.',
  'Light and wide. The ice gives nothing away for free.',
  'No good. The chance goes begging.',
];

function pickLine(lines, rng) {
  return lines[Math.floor(rng() * lines.length) % lines.length];
}

export class BroadcastDesk {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.commentary = pickLine(OPENING_LINES, rng);
    this.commentaryAge = 0;
    this.excitement = 0.25;
    this.lastShotLabel = '';
    this.winProbabilityRed = 0.5;
  }

  resetForMatch(firstHammerTeam) {
    this.commentary = pickLine(OPENING_LINES, this.rng);
    this.excitement = 0.3;
    this.winProbabilityRed = firstHammerTeam === 'red' ? 0.54 : 0.46;
    this.lastShotLabel = '';
  }

  setCommentary(text, excitementBoost = 0) {
    this.commentary = text;
    this.commentaryAge = 0;
    this.excitement = Math.min(1, this.excitement + excitementBoost);
  }

  updateBroadcastClock(dt) {
    this.commentaryAge += dt;
    // Excitement cools toward a simmer between shots.
    this.excitement += (0.22 - this.excitement) * Math.min(1, dt * 0.25);
  }

  announceShotIntent(teamId, shotLabel) {
    this.lastShotLabel = `${TEAMS[teamId].displayName}: ${shotLabel}`;
  }

  announceShotOutcome(context) {
    const teamName = TEAMS[context.throwingTeam].displayName;
    if (context.hogLineRemoved) {
      this.setCommentary(`${teamName} burns it at the hog line — stone removed.`, 0.08);
      return;
    }
    if (context.freeGuardViolation) {
      this.setCommentary('Free guard zone violation — the guard is restored.', 0.12);
      return;
    }
    if (context.opponentStonesRemoved >= 2) {
      this.setCommentary(`Double takeout by ${teamName}! The crowd is on its feet.`, 0.45);
      return;
    }
    if (context.opponentStonesRemoved === 1) {
      this.setCommentary(pickLine(TAKEOUT_LINES, this.rng), 0.3);
      return;
    }
    if (context.deliveredInHouse && context.closestDistance < 34) {
      this.setCommentary(pickLine(DRAW_LINES, this.rng), 0.28);
      return;
    }
    if (context.deliveredIsGuard) {
      this.setCommentary(pickLine(GUARD_LINES, this.rng), 0.1);
      return;
    }
    if (context.deliveredRemoved) {
      this.setCommentary(pickLine(MISS_LINES, this.rng), 0.05);
      return;
    }
    this.setCommentary(`${teamName} settles in. The end is taking shape.`, 0.06);
  }

  announceEndResult(match, endResult) {
    if (endResult.blank) {
      const keeper = TEAMS[match.hammerTeam].displayName;
      this.setCommentary(`Blank end — ${keeper} keeps the hammer.`, 0.12);
      return;
    }
    const scorer = TEAMS[endResult.scoringTeam].displayName;
    const stole = endResult.scoringTeam !== match.hammerTeam;
    if (stole && endResult.points >= 2) {
      this.setCommentary(`Steal of ${endResult.points} for ${scorer}! A hammer blow.`, 0.5);
    } else if (stole) {
      this.setCommentary(`${scorer} steals one against the hammer.`, 0.32);
    } else if (endResult.points >= 3) {
      this.setCommentary(`${scorer} counts ${endResult.points} — a crooked number!`, 0.45);
    } else {
      this.setCommentary(`${scorer} scores ${endResult.points}.`, 0.2);
    }
  }

  // A deliberately simple logistic model: score margin weighted by ends
  // remaining, hammer value, and who currently holds shot stone.
  updateWinProbability(match, stones) {
    const endsLeft = Math.max(
      0,
      match.regulationEnds - match.currentEnd +
        (match.stonesThrownThisEnd > 0 ? 0.5 : 1),
    );
    const margin = match.totals.red - match.totals.yellow;
    const hammerValue = match.hammerTeam === 'red' ? 0.55 : -0.55;
    const situation = describeHouseSituation(stones);
    let shotValue = 0;
    if (situation.shotTeam === 'red') shotValue = 0.35 * situation.shotCount;
    if (situation.shotTeam === 'yellow') shotValue = -0.35 * situation.shotCount;
    const leverage = 1.15 / (0.55 + endsLeft * 0.5);
    const logit = (margin + hammerValue * 0.6 + shotValue) * leverage;
    this.winProbabilityRed = 1 / (1 + Math.exp(-logit));
    return this.winProbabilityRed;
  }

  winProbabilityLabel() {
    const redPercent = Math.round(this.winProbabilityRed * 100);
    return `Win chance — Red ${redPercent}% · Yellow ${100 - redPercent}%`;
  }

  excitementLabel() {
    if (this.excitement > 0.75) return 'Crowd: electric';
    if (this.excitement > 0.5) return 'Crowd: roaring';
    if (this.excitement > 0.32) return 'Crowd: buzzing';
    return 'Crowd: attentive';
  }

  buildMatchStory(match) {
    const winner = match.matchWinner;
    const loser = winner ? opposingTeam(winner) : null;
    const lines = [];
    if (winner) {
      lines.push(
        `${TEAMS[winner].displayName} ${match.totals[winner]} — ` +
          `${match.totals[loser]} ${TEAMS[loser].displayName}`,
      );
    }
    const redStats = match.statistics.red;
    const yellowStats = match.statistics.yellow;
    lines.push(
      `Takeouts: Red ${redStats.takeoutsMade} · Yellow ${yellowStats.takeoutsMade}`,
    );
    lines.push(
      `Steals: Red ${redStats.steals} · Yellow ${yellowStats.steals}`,
    );
    const bestDraw = Math.min(redStats.closestDrawDistance, yellowStats.closestDrawDistance);
    if (Number.isFinite(bestDraw)) {
      const owner =
        redStats.closestDrawDistance <= yellowStats.closestDrawDistance
          ? 'Red'
          : 'Yellow';
      lines.push(`Closest draw of the match: ${owner}, ${Math.round(bestDraw)} px from the button`);
    }
    if (match.extraEndsPlayed > 0) {
      lines.push('Decided in an extra end — as it should be.');
    }
    return lines;
  }
}

export function createBroadcastDesk() {
  return new BroadcastDesk();
}
