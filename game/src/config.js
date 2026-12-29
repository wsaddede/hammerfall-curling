// config.js — Central configuration for Hammerfall Curling.
// Responsibility: every dimension, physical constant, colour, difficulty
// profile and tuning value used by the other modules lives here, so the
// physics, rules, AI and rendering code never hard-code magic numbers.

export const CANVAS_WIDTH = 1280;
export const CANVAS_HEIGHT = 720;

// The sheet is drawn horizontally: hack on the left, house on the right,
// so the whole playing surface fits one 1280x720 frame.
export const SHEET = Object.freeze({
  x: 56,
  y: 104,
  width: 1168,
  height: 408,
});

// Sheet-local coordinates (origin at the sheet's top-left corner).
// Scale is roughly 25 px per foot of real ice.
export const ICE = Object.freeze({
  centerY: 204,
  hackX: 92,
  nearHogLineX: 318,
  farHogLineX: 438,
  houseCenterX: 962,
  houseRadius: 150,
  backLineX: 1112,
  stoneRadius: 18,
  buttonRadius: 15,
  fourFootRadius: 50,
  eightFootRadius: 100,
  twelveFootRadius: 150,
});

export const TEAMS = Object.freeze({
  red: Object.freeze({
    id: 'red',
    displayName: 'Red',
    isHuman: true,
    handleColor: '#c62828',
    handleLightColor: '#ef5350',
    handleDarkColor: '#7f1414',
    bannerColor: '#b71c1c',
  }),
  yellow: Object.freeze({
    id: 'yellow',
    displayName: 'Yellow',
    isHuman: false,
    handleColor: '#f2b705',
    handleLightColor: '#ffd94d',
    handleDarkColor: '#9a7200',
    bannerColor: '#8a6500',
  }),
});

export function opposingTeam(teamId) {
  return teamId === 'red' ? 'yellow' : 'red';
}

// Friction model: deceleration = baseDeceleration + speedFactor * speed.
// A draw-weight stone (about 310 px/s) travels the hack-to-button
// distance and stops near the tee; guard weight stops in front of the
// house; takeout weight arrives with plenty of pace to spare.
export const PHYSICS = Object.freeze({
  fixedTimeStep: 1 / 240,
  baseDeceleration: 46,
  speedDecelerationFactor: 0.022,
  stopSpeedThreshold: 4.5,
  curlStrength: 12,
  curlReferenceSpeed: 150,
  curlSpeedOffset: 95,
  restitution: 0.93,
  tangentialFriction: 0.09,
  spinTransferFactor: 0.35,
  spinDecayPerSecond: 0.55,
  sweepFrictionMultiplier: 0.74,
  sweepCurlMultiplier: 0.60,
  sweepReachDistance: 105,
  maximumSimulationSeconds: 16,
});

// Power meter mapping. Power is presented to the player as 0..100 and
// converted to a release speed here so the meter, the AI solver and the
// prediction arc all agree on what a given weight means.
export const POWER = Object.freeze({
  minimumReleaseSpeed: 150,
  speedPerPowerPoint: 4.7,
  guardZoneCenterPower: 21,
  drawZoneCenterPower: 31,
  takeoutZoneCenterPower: 70,
  chargeRatePerSecond: 46,
});

export function releaseSpeedForPower(power) {
  const clamped = Math.max(0, Math.min(100, power));
  return POWER.minimumReleaseSpeed + clamped * POWER.speedPerPowerPoint;
}

export function powerForReleaseSpeed(speed) {
  const power = (speed - POWER.minimumReleaseSpeed) / POWER.speedPerPowerPoint;
  return Math.max(0, Math.min(100, power));
}

// Analytic stopping distance under the friction model above, used for
// meter reference marks and quick AI estimates. The full simulator is
// always the authority; this is only a closed-form approximation.
export function estimateStoppingDistance(releaseSpeed) {
  const a = PHYSICS.baseDeceleration;
  const b = PHYSICS.speedDecelerationFactor;
  if (releaseSpeed <= 0) return 0;
  // Integral of v / (a + b v) dv from 0 to releaseSpeed.
  return releaseSpeed / b - (a / (b * b)) * Math.log(1 + (b * releaseSpeed) / a);
}

export function estimateReleaseSpeedForDistance(distance, arrivalSpeed = 0) {
  // Invert estimateStoppingDistance by bisection; monotonic and cheap.
  let low = arrivalSpeed;
  let high = 760;
  const travel = Math.max(0, distance);
  for (let i = 0; i < 42; i += 1) {
    const mid = (low + high) / 2;
    const covered = estimateStoppingDistance(mid) - estimateStoppingDistance(arrivalSpeed);
    if (covered < travel) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export const MATCH = Object.freeze({
  stonesPerTeamPerEnd: 8,
  selectableEndCounts: Object.freeze([2, 4, 6, 8]),
  defaultEndCount: 4,
  freeGuardZoneStoneCount: 5,
  aiThinkingSeconds: 0.85,
  aiAimDisplaySeconds: 1.35,
  endScoringPauseSeconds: 3.4,
  bannerDisplaySeconds: 2.6,
});

// Difficulty profiles. The menu description text is generated from these
// same numbers, so what the player reads is what the AI actually does.
export const DIFFICULTIES = Object.freeze({
  club: Object.freeze({
    id: 'club',
    displayName: 'Club',
    tagline: 'A friendly club curler. Solid draws, loose takeouts, occasional gifts.',
    angleErrorDegrees: 0.8,
    powerErrorPercent: 3.2,
    evaluationNoise: 0.6,
    candidateBudget: 26,
    sweepSkill: 0.45,
    tacticalDepth: 1,
  }),
  pro: Object.freeze({
    id: 'pro',
    displayName: 'Pro',
    tagline: 'A tour regular. Guards the house, punishes loose stones, sweeps with intent.',
    angleErrorDegrees: 0.45,
    powerErrorPercent: 1.8,
    evaluationNoise: 0.38,
    candidateBudget: 44,
    sweepSkill: 0.75,
    tacticalDepth: 2,
  }),
  championship: Object.freeze({
    id: 'championship',
    displayName: 'Championship',
    tagline: 'World-class skip. Freezes, hit-and-rolls and ruthless hammer play.',
    angleErrorDegrees: 0.22,
    powerErrorPercent: 1.0,
    evaluationNoise: 0.14,
    candidateBudget: 72,
    sweepSkill: 0.95,
    tacticalDepth: 3,
  }),
});

export const DEFAULT_DIFFICULTY_ID = 'pro';

export const PALETTE = Object.freeze({
  pageBackground: '#0d2136',
  panelBackground: '#132c46',
  panelBorder: '#2c4d6e',
  panelText: '#eaf3fb',
  panelMutedText: '#9db8cf',
  iceLight: '#eef6fb',
  iceMid: '#dbeaf4',
  iceShade: '#c3dcee',
  iceLine: '#7fa8c4',
  houseBlue: '#2f6fb2',
  houseRed: '#c33b3b',
  houseWhite: '#f7fafc',
  hogLine: '#c62828',
  boardBackground: '#173a5c',
  boardText: '#cfe4f5',
  accentGold: '#f2b705',
  accentTeal: '#2ec4b6',
  danger: '#ef5350',
  good: '#66bb6a',
});

// Original rink-side board slogans. Pure decoration, drawn on the boards
// where no HUD banner ever overlaps them.
export const BOARD_SLOGANS = Object.freeze([
  'HAMMERFALL ARENA',
  'SWEEP HARD · DRAW SOFT',
  'NORTHLIGHT ICE CO.',
  'EST. 2026 · SHEET 4',
  'MIND THE HOG LINE',
  'GRANITE & GLORY',
]);

export const SHOT_NAMES = Object.freeze({
  guard: 'Guard',
  draw: 'Draw',
  takeout: 'Takeout',
  freeze: 'Freeze',
  hitAndRoll: 'Hit & Roll',
  peel: 'Peel',
  raise: 'Raise',
  blankAttempt: 'Blank Attempt',
});

export function clampNumber(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function lerpNumber(from, to, fraction) {
  return from + (to - from) * fraction;
}

export function distanceBetween(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

export function formatEndLabel(endNumber, regulationEnds) {
  if (endNumber <= regulationEnds) return `End ${endNumber}`;
  const extraIndex = endNumber - regulationEnds;
  return extraIndex === 1 ? 'Extra End' : `Extra End ${extraIndex}`;
}
