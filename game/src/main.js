// main.js — Game state machine and main loop for Hammerfall Curling.
// Responsibility: own the match, drive phases (menu, aiming, charging,
// sliding, AI turn, end scoring, settlement, screenshot scenes), wire
// input/audio/AI/rules together, and hand a view state to render.js
// every frame. All simulation runs on a fixed timestep.

import {
  DEFAULT_DIFFICULTY_ID,
  DIFFICULTIES,
  ICE,
  MATCH,
  POWER,
  SHEET,
  TEAMS,
  clampNumber,
  formatEndLabel,
  releaseSpeedForPower,
} from './config.js';
import {
  allStonesSettled,
  createStone,
  deliverStone,
  isStoneCountingInHouse,
  isStoneGuardingHouse,
  predictShotPath,
  recordStoneTrailPoint,
  simulateStonePhysics,
  snapshotStonePositions,
  stoneSpeed,
} from './physics.js';
import {
  advanceAfterEnd,
  buildResultHeadline,
  createMatchState,
  describeHammerAdvantage,
  enforceFreeGuardZoneRule,
  enforceHogLineRule,
  isEndComplete,
  isHammerStone,
  recordEndResult,
  registerStoneDelivered,
  scoreEnd,
  teamToThrowNext,
  updateShotStatistics,
} from './rules.js';
import { chooseAiShot, decideAiSweeping, describeAiIntent } from './ai.js';
import { LAYOUT, drawGameFrame } from './render.js';
import { computeAimAngleFromPoint, createInputController, describeControlsHint } from './input.js';
import { createAudioEngine } from './audio.js';
import { createBroadcastDesk } from './broadcast.js';
import { buildShotScene, parseShotParameter } from './shots.js';

const canvas = document.getElementById('gameCanvas');
const context2d = canvas.getContext('2d');
const audio = createAudioEngine();
const broadcast = createBroadcastDesk();

// The resting aim preset: a soft, wide guard-weight line. A player who
// only presses Enter therefore parks stones short and wide instead of
// drawing to the button for free — aiming is the game.
const PRESET_AIM_ANGLE = Math.atan2(64, 660);
const PRESET_AIM_POWER = 20;

const game = {
  phase: 'menu',
  match: null,
  stones: [],
  difficultyId: DEFAULT_DIFFICULTY_ID,
  regulationEnds: MATCH.defaultEndCount,
  firstHammerChoice: 'random',
  freeGuardZoneEnabled: true,
  currentTeam: 'red',
  aim: { angleRadians: PRESET_AIM_ANGLE, power: PRESET_AIM_POWER, spin: 1 },
  chargeDirection: 1,
  brush: { x: 0, y: 0, active: false, stamina: 1, team: 'red' },
  sweepTrail: [],
  bannerText: '',
  bannerTeam: null,
  tacticLabel: '',
  highlightSerials: [],
  velocityLines: [],
  impactEffects: [],
  freezeTimer: 0,
  freezeLabel: '',
  hitstopUsedThisShot: false,
  scorePanel: null,
  settlement: null,
  showCloseUp: true,
  paused: false,
  timeSeconds: 0,
  phaseTimer: 0,
  aiPlan: null,
  deliveredStone: null,
  preShotSnapshot: null,
  throwingTeam: null,
  pendingEndResult: null,
  predictionCache: { key: '', prediction: null },
  accumulator: 0,
  shotSceneName: null,
};

function difficulty() {
  return DIFFICULTIES[game.difficultyId];
}

function setBanner(text, teamId = null) {
  game.bannerText = text;
  game.bannerTeam = teamId;
}

function startMatch() {
  let firstHammer = 'red';
  if (game.firstHammerChoice === 'ai') firstHammer = 'yellow';
  else if (game.firstHammerChoice === 'random') {
    firstHammer = Math.random() < 0.5 ? 'red' : 'yellow';
  }
  game.match = createMatchState({
    regulationEnds: game.regulationEnds,
    firstHammerTeam: firstHammer,
    freeGuardZoneEnabled: game.freeGuardZoneEnabled,
  });
  broadcast.resetForMatch(firstHammer);
  game.settlement = null;
  game.scorePanel = null;
  hideMenuOverlay();
  beginEnd();
  audio.ensureAudioContext();
  audio.playButtonClick();
}

function beginEnd() {
  game.stones = [];
  game.highlightSerials = [];
  game.velocityLines = [];
  game.impactEffects = [];
  game.freezeTimer = 0;
  game.sweepTrail = [];
  game.scorePanel = null;
  game.showCloseUp = true;
  const match = game.match;
  setBanner(
    `${formatEndLabel(match.currentEnd, match.regulationEnds)} · ${describeHammerAdvantage(match)}`,
    match.hammerTeam,
  );
  broadcast.updateWinProbability(match, game.stones);
  beginTurn();
}

function beginTurn() {
  const match = game.match;
  game.currentTeam = teamToThrowNext(match);
  game.deliveredStone = null;
  game.aiPlan = null;
  game.brush.active = false;
  game.brush.stamina = 1;
  game.brush.team = game.currentTeam;
  game.sweepTrail = [];
  game.predictionCache.key = '';

  const hammerNote = isHammerStone(match) ? ' · Hammer stone' : '';
  if (game.currentTeam === 'red') {
    game.phase = 'aiming';
    game.aim.angleRadians = PRESET_AIM_ANGLE;
    game.aim.power = PRESET_AIM_POWER;
    game.aim.spin = 1;
    game.tacticLabel = 'Red: your shot';
    setBanner(
      `${formatEndLabel(match.currentEnd, match.regulationEnds)} · Red to throw${hammerNote}`,
      'red',
    );
  } else {
    game.phase = 'ai-thinking';
    game.phaseTimer = MATCH.aiThinkingSeconds;
    game.tacticLabel = 'Yellow: reading the ice…';
    setBanner(
      `${formatEndLabel(match.currentEnd, match.regulationEnds)} · Yellow to throw${hammerNote}`,
      'yellow',
    );
  }
}

function deliverCurrentStone(teamId, angleRadians, releaseSpeed, spin, shotLabel) {
  const stone = createStone(teamId, ICE.hackX, ICE.centerY);
  game.preShotSnapshot = snapshotStonePositions(game.stones);
  game.throwingTeam = teamId;
  deliverStone(stone, angleRadians, releaseSpeed, spin);
  game.stones.push(stone);
  game.deliveredStone = stone;
  registerStoneDelivered(game.match, teamId);
  game.phase = 'sliding';
  game.hitstopUsedThisShot = false;
  game.freezeTimer = 0;
  game.brush.active = false;
  game.brush.stamina = 1;
  game.brush.team = teamId;
  game.sweepTrail = [];
  game.tacticLabel = `${TEAMS[teamId].displayName}: ${shotLabel}`;
  broadcast.announceShotIntent(teamId, shotLabel);
  audio.playDeliveryWhoosh();
}

function deliverPlayerShot() {
  const releaseSpeed = releaseSpeedForPower(game.aim.power);
  const label = labelForPlayerWeight(game.aim.power);
  deliverCurrentStone('red', game.aim.angleRadians, releaseSpeed, game.aim.spin, label);
}

function labelForPlayerWeight(power) {
  if (power < 27) return 'Guard weight';
  if (power < 42) return 'Draw weight';
  if (power < 60) return 'Hit weight';
  return 'Takeout weight';
}

function startAiAimDisplay() {
  game.aiPlan = chooseAiShot(game.stones, 'yellow', game.match, difficulty());
  game.phase = 'ai-aiming';
  game.phaseTimer = MATCH.aiAimDisplaySeconds;
  game.aim.angleRadians = game.aiPlan.angleRadians;
  game.aim.power = game.aiPlan.power;
  game.aim.spin = game.aiPlan.spin;
  game.tacticLabel = `Yellow: ${game.aiPlan.label}`;
  setBanner(describeAiIntent(game.aiPlan, 'Yellow'), 'yellow');
  game.predictionCache.key = '';
}

function finalizeShot() {
  const match = game.match;
  const delivered = game.deliveredStone;
  const throwingTeam = game.throwingTeam;

  const opponentBefore = game.preShotSnapshot.filter(
    (saved) => saved.team !== throwingTeam && saved.state !== 'removed',
  );
  const fgzResult = enforceFreeGuardZoneRule(
    match, game.stones, game.preShotSnapshot, delivered, throwingTeam,
  );
  const hogResult = fgzResult.violation
    ? { removed: false }
    : enforceHogLineRule(delivered);

  const opponentRemoved = opponentBefore.filter((saved) => {
    const current = game.stones.find((stone) => stone.serial === saved.serial);
    return !current || current.state === 'removed';
  }).length;

  updateShotStatistics(match, {
    throwingTeam,
    deliveredStone: delivered,
    opponentStonesRemoved: fgzResult.violation ? 0 : opponentRemoved,
    hogLineRemoved: hogResult.removed,
  });

  const deliveredInHouse =
    delivered && delivered.state !== 'removed' && isStoneCountingInHouse(delivered);
  broadcast.announceShotOutcome({
    throwingTeam,
    hogLineRemoved: hogResult.removed,
    freeGuardViolation: fgzResult.violation,
    opponentStonesRemoved: fgzResult.violation ? 0 : opponentRemoved,
    deliveredInHouse,
    closestDistance: delivered
      ? Math.hypot(delivered.x - ICE.houseCenterX, delivered.y - ICE.centerY)
      : Infinity,
    deliveredIsGuard:
      delivered && delivered.state !== 'removed' && isStoneGuardingHouse(delivered),
    deliveredRemoved: delivered && delivered.state === 'removed',
  });
  if (hogResult.removed) {
    setBanner('Hog line — stone removed', throwingTeam);
    audio.playHogLineBuzz();
  } else if (fgzResult.violation) {
    setBanner('Free guard zone — guard restored', throwingTeam);
    audio.playHogLineBuzz();
  } else if (opponentRemoved >= 2) {
    setBanner('Double takeout!', throwingTeam);
    audio.playCrowdSwell(0.9);
  } else if (opponentRemoved === 1) {
    setBanner('Takeout!', throwingTeam);
    audio.playCrowdSwell(0.55);
  }
  broadcast.updateWinProbability(match, game.stones);

  // Clear per-shot flags so trails and sweeping only track live stones.
  for (const stone of game.stones) stone.deliveredThisShot = false;
  game.deliveredStone = null;
  game.aiPlan = null;
  game.brush.active = false;

  if (isEndComplete(match)) {
    beginEndScoring();
  } else {
    beginTurn();
  }
}

function beginEndScoring() {
  const match = game.match;
  const result = scoreEnd(game.stones);
  game.pendingEndResult = result;
  game.highlightSerials = result.countingStones.map((stone) => stone.serial);
  recordEndResult(match, result);
  broadcast.announceEndResult(match, result);
  broadcast.updateWinProbability(match, game.stones);

  if (result.blank) {
    setBanner('Blank end', match.hammerTeam);
    game.scorePanel = {
      headline: 'Blank end',
      detail: `${TEAMS[match.hammerTeam].displayName} keeps the hammer for the next end.`,
    };
  } else {
    const scorerName = TEAMS[result.scoringTeam].displayName;
    const stole = result.scoringTeam !== match.hammerTeam;
    setBanner(
      stole
        ? `Steal of ${result.points} for ${scorerName}`
        : `${scorerName} scores ${result.points}`,
      result.scoringTeam,
    );
    game.scorePanel = {
      headline: `${scorerName} scores ${result.points}`,
      detail: stole
        ? `A steal against the hammer. ${result.points === 1 ? 'One stone' : `${result.points} stones`} counting.`
        : `Hammer converted. ${result.points === 1 ? 'One stone' : `${result.points} stones`} counting.`,
    };
  }
  game.tacticLabel = `${formatEndLabel(match.currentEnd, match.regulationEnds)} complete`;
  game.showCloseUp = false;
  game.phase = 'end-scoring';
  game.phaseTimer = MATCH.endScoringPauseSeconds;
  audio.playScoreChime(result.points, result.scoringTeam === 'red');
  if (result.points >= 2) audio.playCrowdSwell(0.7);
}

function finishEndScoring() {
  const match = game.match;
  const advance = advanceAfterEnd(match, game.pendingEndResult);
  game.pendingEndResult = null;
  game.scorePanel = null;
  game.highlightSerials = [];
  if (advance.action === 'match-over') {
    beginSettlement();
  } else {
    if (advance.action === 'extra-end') {
      broadcast.setCommentary('Tied after regulation — we go to an extra end!', 0.5);
    }
    beginEnd();
  }
}

function beginSettlement() {
  const match = game.match;
  game.phase = 'match-over';
  game.showCloseUp = false;
  game.settlement = {
    headline: buildResultHeadline(match),
    scoreLine:
      `Red ${match.totals.red} — ${match.totals.yellow} Yellow` +
      (match.matchWinner === 'red' ? ' · You win!' : ' · Yellow wins'),
    storyLines: broadcast.buildMatchStory(match),
  };
  game.tacticLabel = 'Final score';
  setBanner('Match complete', match.matchWinner);
  audio.playMatchWinFanfare(match.matchWinner === 'red');
  audio.playCrowdSwell(0.85);
}

function updateSlidingPhase(dt) {
  const delivered = game.deliveredStone;
  updateBrushState(dt, delivered);

  // Heavy-hit freeze: hold the simulation for a cinematic beat while
  // the impact effect blooms. Input and timers keep running, and the
  // physics state is untouched, so the shot resolves identically.
  if (game.freezeTimer > 0) {
    game.freezeTimer = Math.max(0, game.freezeTimer - dt);
    return;
  }

  game.accumulator += dt;
  const step = 1 / 240;
  let guard = 0;
  while (game.accumulator >= step && guard < 40) {
    const events = [];
    simulateStonePhysics(game.stones, step, game.brush, events);
    for (const event of events) {
      if (event.type === 'collision') {
        audio.playCollisionClack(event.impactSpeed);
        if (event.impactSpeed > 190) broadcast.excitement = Math.min(1, broadcast.excitement + 0.12);
        if (event.impactSpeed > 105) {
          game.impactEffects.push({
            x: event.x,
            y: event.y,
            age: 0,
            life: 0.85,
            power: Math.min(1.5, 0.55 + event.impactSpeed / 260),
            seed: Math.floor(event.x * 13 + event.y * 7 + game.timeSeconds * 100),
          });
          if (game.impactEffects.length > 6) game.impactEffects.shift();
        }
        // Real-play hitstop is a 0.06s tick on the first heavy
        // collision of the shot only; the long cinematic freeze
        // lives in the screenshot scene, not in the player's hands.
        if (event.impactSpeed > 215 && !game.hitstopUsedThisShot) {
          game.hitstopUsedThisShot = true;
          game.freezeTimer = 0.06;
          game.freezeLabel =
            event.strikerTeam !== event.struckTeam ? 'TAKEOUT' : 'BIG HIT';
        }
      }
    }
    game.accumulator -= step;
    guard += 1;
  }

  for (const stone of game.stones) {
    if (stone.state === 'sliding') recordStoneTrailPoint(stone);
  }
  if (game.brush.active && delivered && delivered.state === 'sliding') {
    const last = game.sweepTrail[game.sweepTrail.length - 1];
    if (!last || Math.hypot(game.brush.x - last.x, game.brush.y - last.y) > 8) {
      game.sweepTrail.push({ x: game.brush.x, y: game.brush.y });
      if (game.sweepTrail.length > 220) game.sweepTrail.shift();
    }
  }

  const fastest = Math.max(0, ...game.stones.map((stone) => stoneSpeed(stone)));
  audio.updateSlideSound(fastest, game.brush.active);

  if (allStonesSettled(game.stones)) {
    audio.updateSlideSound(0, false);
    finalizeShot();
  }
}

function updateBrushState(dt, delivered) {
  const brush = game.brush;
  let wantsSweep = false;
  if (game.throwingTeam === 'red') {
    wantsSweep = input.pointer.down || input.isSweepKeyHeld();
    if (wantsSweep && delivered && delivered.state === 'sliding') {
      if (input.pointer.down) {
        brush.x = clampNumber(input.pointer.x - SHEET.x, 0, SHEET.width);
        brush.y = clampNumber(input.pointer.y - SHEET.y, 0, SHEET.height);
      } else {
        placeBrushAheadOfStone(delivered);
      }
    }
  } else if (game.throwingTeam === 'yellow' && game.aiPlan && delivered) {
    wantsSweep = decideAiSweeping(delivered, game.aiPlan, brush);
    if (wantsSweep) placeBrushAheadOfStone(delivered);
  }

  brush.active = Boolean(
    wantsSweep && delivered && delivered.state === 'sliding' && brush.stamina > 0.02,
  );
  if (brush.active) {
    brush.stamina = Math.max(0, brush.stamina - dt * 0.34);
  } else {
    brush.stamina = Math.min(1, brush.stamina + dt * 0.1);
  }
}

function placeBrushAheadOfStone(stone) {
  const speed = Math.max(1, stoneSpeed(stone));
  game.brush.x = stone.x + (stone.vx / speed) * (stone.radius + 22);
  game.brush.y = stone.y + (stone.vy / speed) * (stone.radius + 22);
}

function currentPrediction() {
  if (game.phase !== 'aiming' && game.phase !== 'charging' && game.phase !== 'ai-aiming') {
    return null;
  }
  const key = [
    game.aim.angleRadians.toFixed(4),
    game.aim.power.toFixed(1),
    game.aim.spin,
    game.stones.length,
    game.stones.map((stone) => `${stone.serial}:${Math.round(stone.x)},${Math.round(stone.y)},${stone.state}`).join('|'),
  ].join(';');
  if (game.predictionCache.key === key) return game.predictionCache.prediction;
  const prediction = predictShotPath(
    game.stones,
    game.aim.angleRadians,
    releaseSpeedForPower(game.aim.power),
    game.aim.spin,
  );
  game.predictionCache = { key, prediction };
  return prediction;
}

function buildViewState() {
  const aimingVisible =
    game.phase === 'aiming' || game.phase === 'charging' ||
    game.phase === 'ai-aiming' || (game.phase === 'shot' && game.shotShowAim);
  return {
    match: game.match,
    stones: game.stones,
    phase: game.phase,
    timeSeconds: game.timeSeconds,
    bannerText: game.bannerText,
    bannerTeam: game.bannerTeam,
    tacticLabel: game.tacticLabel,
    commentary: broadcast.commentary,
    winProbabilityLabel: broadcast.winProbabilityLabel(),
    difficultyName: difficulty().displayName,
    muted: audio.muted,
    paused: game.paused,
    currentTeam: game.currentTeam,
    aim: {
      visible: aimingVisible,
      angleRadians: game.aim.angleRadians,
      power: game.aim.power,
      spin: game.aim.spin,
      prediction: game.phase === 'shot' ? game.shotPrediction : currentPrediction(),
    },
    brush: game.brush,
    sweepTrail: game.sweepTrail,
    stamina: game.brush.stamina,
    highlightSerials: game.highlightSerials,
    velocityLines: game.velocityLines,
    impactEffects: game.impactEffects,
    freezeFrame: game.freezeTimer > 0 || game.shotFreeze === true,
    freezeLabel: game.freezeLabel,
    scorePanel: game.scorePanel,
    settlement: game.settlement,
    showCloseUp: game.showCloseUp,
  };
}

function updateGame(dt) {
  game.timeSeconds += dt;
  broadcast.updateBroadcastClock(dt);
  if (game.paused) return;
  if (game.phase !== 'shot') {
    for (const effect of game.impactEffects) effect.age += dt;
    game.impactEffects = game.impactEffects.filter((effect) => effect.age < effect.life);
  }

  switch (game.phase) {
    case 'charging': {
      game.aim.power += game.chargeDirection * POWER.chargeRatePerSecond * dt;
      if (game.aim.power >= 100) {
        game.aim.power = 100;
        game.chargeDirection = -1;
      } else if (game.aim.power <= 0) {
        game.aim.power = 0;
        game.chargeDirection = 1;
      }
      break;
    }
    case 'sliding':
      updateSlidingPhase(dt);
      break;
    case 'ai-thinking':
      game.phaseTimer -= dt;
      if (game.phaseTimer <= 0) startAiAimDisplay();
      break;
    case 'ai-aiming':
      game.phaseTimer -= dt;
      if (game.phaseTimer <= 0) {
        const plan = game.aiPlan;
        deliverCurrentStone('yellow', plan.angleRadians, plan.releaseSpeed, plan.spin, plan.label);
        game.aiPlan = plan; // keep plan for sweeping decisions
      }
      break;
    case 'end-scoring':
      game.phaseTimer -= dt;
      if (game.phaseTimer <= 0) finishEndScoring();
      break;
    default:
      break;
  }
}

let lastFrameTime = performance.now();
function runMainLoop(now) {
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  updateGame(dt);
  drawGameFrame(context2d, buildViewState());
  requestAnimationFrame(runMainLoop);
}

// ---------- Input wiring ----------

function pointInsideRect(point, rect) {
  return (
    point.x >= rect.x && point.x <= rect.x + rect.width &&
    point.y >= rect.y && point.y <= rect.y + rect.height
  );
}

function handlePointerMove(point) {
  if (game.phase !== 'aiming') return;
  if (point.x < SHEET.x + 40) return;
  const hackPoint = { x: SHEET.x + ICE.hackX, y: SHEET.y + ICE.centerY };
  game.aim.angleRadians = computeAimAngleFromPoint(hackPoint, point);
}

function handlePointerDown(point) {
  audio.ensureAudioContext();
  if (game.phase === 'match-over') {
    if (pointInsideRect(point, LAYOUT.rematchButton)) startMatch();
    return;
  }
  if (pointInsideRect(point, LAYOUT.spinCounterButton)) { game.aim.spin = -1; return; }
  if (pointInsideRect(point, LAYOUT.spinNoneButton)) { game.aim.spin = 0; return; }
  if (pointInsideRect(point, LAYOUT.spinClockwiseButton)) { game.aim.spin = 1; return; }
  if (pointInsideRect(point, LAYOUT.muteButton)) { audio.toggleMute(); return; }
  if (pointInsideRect(point, LAYOUT.menuButton)) { showMenuOverlay(); return; }

  if (game.phase === 'aiming') {
    // Pressing on the ice starts the weight charge; release delivers.
    game.phase = 'charging';
    game.aim.power = 0;
    game.chargeDirection = 1;
  }
}

function handlePointerUp() {
  if (game.phase !== 'charging') return;
  if (game.aim.power < 5) {
    game.phase = 'aiming';
    game.aim.power = PRESET_AIM_POWER;
    return;
  }
  deliverPlayerShot();
}

function handleKeyDown(key) {
  audio.ensureAudioContext();
  const lower = key.toLowerCase();
  if (lower === 'm') { audio.toggleMute(); return; }
  if (key === 'Escape') { showMenuOverlay(); return; }
  if (lower === 'p' && game.phase !== 'menu' && game.phase !== 'shot') {
    game.paused = !game.paused;
    return;
  }
  if (game.phase === 'match-over' && key === 'Enter') { startMatch(); return; }
  if (game.phase === 'end-scoring' && key === 'Enter') { finishEndScoring(); return; }

  if (game.phase === 'aiming') {
    if (lower === 'q') game.aim.spin = game.aim.spin === -1 ? 0 : -1;
    else if (lower === 'e') game.aim.spin = game.aim.spin === 1 ? 0 : 1;
    else if (key === 'ArrowLeft') game.aim.angleRadians -= 0.0035;
    else if (key === 'ArrowRight') game.aim.angleRadians += 0.0035;
    else if (key === 'ArrowUp') game.aim.power = clampNumber(game.aim.power + 1, 0, 100);
    else if (key === 'ArrowDown') game.aim.power = clampNumber(game.aim.power - 1, 0, 100);
    else if (key === ' ') {
      game.phase = 'charging';
      game.aim.power = 0;
      game.chargeDirection = 1;
    } else if (key === 'Enter') {
      deliverPlayerShot();
    }
    game.aim.angleRadians = clampNumber(game.aim.angleRadians, -0.32, 0.32);
  }
}

function handleKeyUp(key) {
  if (key === ' ' && game.phase === 'charging') {
    if (game.aim.power < 5) {
      game.phase = 'aiming';
      game.aim.power = PRESET_AIM_POWER;
    } else {
      deliverPlayerShot();
    }
  }
}

const input = createInputController(canvas, {
  onPointerMove: handlePointerMove,
  onPointerDown: handlePointerDown,
  onPointerUp: handlePointerUp,
  onKeyDown: handleKeyDown,
  onKeyUp: handleKeyUp,
});

// ---------- Menu overlay wiring ----------

const menuOverlay = document.getElementById('menuOverlay');

function showMenuOverlay() {
  game.phase = 'menu';
  game.paused = false;
  menuOverlay.classList.add('visible');
}

function hideMenuOverlay() {
  menuOverlay.classList.remove('visible');
}

function refreshMenuSelection() {
  document.querySelectorAll('[data-difficulty]').forEach((element) => {
    element.classList.toggle('selected', element.dataset.difficulty === game.difficultyId);
  });
  document.querySelectorAll('[data-ends]').forEach((element) => {
    element.classList.toggle('selected', Number(element.dataset.ends) === game.regulationEnds);
  });
  document.querySelectorAll('[data-hammer]').forEach((element) => {
    element.classList.toggle('selected', element.dataset.hammer === game.firstHammerChoice);
  });
  const profile = difficulty();
  const description = document.getElementById('difficultyDescription');
  if (description) {
    description.textContent =
      `${profile.displayName}: ${profile.tagline} ` +
      `Aim error about ${profile.angleErrorDegrees}°, weight error about ${profile.powerErrorPercent}%.`;
  }
  const fgzToggle = document.getElementById('freeGuardToggle');
  if (fgzToggle) fgzToggle.checked = game.freeGuardZoneEnabled;
}

function wireMenuControls() {
  document.querySelectorAll('[data-difficulty]').forEach((element) => {
    element.addEventListener('click', () => {
      game.difficultyId = element.dataset.difficulty;
      refreshMenuSelection();
      audio.ensureAudioContext();
      audio.playButtonClick();
    });
  });
  document.querySelectorAll('[data-ends]').forEach((element) => {
    element.addEventListener('click', () => {
      game.regulationEnds = Number(element.dataset.ends);
      refreshMenuSelection();
    });
  });
  document.querySelectorAll('[data-hammer]').forEach((element) => {
    element.addEventListener('click', () => {
      game.firstHammerChoice = element.dataset.hammer;
      refreshMenuSelection();
    });
  });
  const fgzToggle = document.getElementById('freeGuardToggle');
  if (fgzToggle) {
    fgzToggle.addEventListener('change', () => {
      game.freeGuardZoneEnabled = fgzToggle.checked;
    });
  }
  const startButton = document.getElementById('startButton');
  if (startButton) startButton.addEventListener('click', startMatch);
  refreshMenuSelection();
}

// ---------- Screenshot scenes & boot ----------

function applyShotScene(shotName) {
  const scene = buildShotScene(shotName);
  if (!scene) return false;
  game.phase = 'shot';
  game.shotSceneName = shotName;
  game.match = scene.match;
  game.stones = scene.stones;
  game.bannerText = scene.bannerText;
  game.bannerTeam = 'red';
  game.tacticLabel = scene.tacticLabel;
  game.aim.angleRadians = scene.aimAngleRadians;
  game.aim.power = scene.power;
  game.aim.spin = scene.spin;
  game.shotShowAim = scene.showAim;
  game.shotPrediction = scene.showAim
    ? predictShotPath(scene.stones, scene.aimAngleRadians, releaseSpeedForPower(scene.power), scene.spin)
    : null;
  game.brush = scene.brush
    ? { ...scene.brush }
    : { x: 0, y: 0, active: false, stamina: 1, team: 'red' };
  game.sweepTrail = scene.sweepTrail || [];
  game.highlightSerials = scene.highlightSerials || [];
  game.velocityLines = scene.velocityLines || [];
  game.impactEffects = scene.impactEffects || [];
  game.shotFreeze = scene.freezeFrame === true;
  game.freezeLabel = scene.freezeLabel || '';
  game.scorePanel = scene.scorePanel || null;
  game.showCloseUp = scene.showCloseUp !== false;
  game.currentTeam = 'red';
  broadcast.setCommentary(scene.commentary);
  broadcast.updateWinProbability(scene.match, scene.stones);
  hideMenuOverlay();
  return true;
}

function bootGame() {
  wireMenuControls();
  const shotName = parseShotParameter(window.location.search);
  if (shotName && applyShotScene(shotName)) {
    // Screenshot mode: frozen composition, no menu.
  } else {
    // Behind the menu, show a live-looking end so the first paint
    // already reads as a curling game.
    applyShotScene('cover');
    game.phase = 'menu';
    game.tacticLabel = '';
    showMenuOverlay();
  }
  requestAnimationFrame(runMainLoop);
}

bootGame();

// Small read-only handle for automated checks and curious players.
window.HammerfallCurling = Object.freeze({
  describeState() {
    return {
      phase: game.phase,
      bannerText: game.bannerText,
      tacticLabel: game.tacticLabel,
      controlsHint: describeControlsHint(game.phase),
      totals: game.match ? { ...game.match.totals } : null,
      currentEnd: game.match ? game.match.currentEnd : null,
      stonesInPlay: game.stones.filter((stone) => stone.state !== 'removed').length,
    };
  },
});
