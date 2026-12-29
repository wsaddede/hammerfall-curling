// input.js — Keyboard, mouse and touch input for Hammerfall Curling.
// Responsibility: translate raw browser events into logical canvas
// coordinates and semantic callbacks (aim, charge, deliver, sweep,
// spin, pause). It knows nothing about game rules; main.js decides
// what each gesture means in the current phase.

import { CANVAS_HEIGHT, CANVAS_WIDTH } from './config.js';

export class InputController {
  constructor(canvas, handlers) {
    this.canvas = canvas;
    this.handlers = handlers;
    this.pointer = { x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2, down: false, pointerType: 'mouse' };
    this.keysDown = new Set();
    this.attached = false;
    this.boundHandlers = {
      pointerMove: (event) => this.handlePointerMove(event),
      pointerDown: (event) => this.handlePointerDown(event),
      pointerUp: (event) => this.handlePointerUp(event),
      pointerCancel: (event) => this.handlePointerUp(event),
      keyDown: (event) => this.handleKeyDown(event),
      keyUp: (event) => this.handleKeyUp(event),
      contextMenu: (event) => event.preventDefault(),
    };
  }

  attachInputListeners() {
    if (this.attached) return;
    this.attached = true;
    this.canvas.addEventListener('pointermove', this.boundHandlers.pointerMove);
    this.canvas.addEventListener('pointerdown', this.boundHandlers.pointerDown);
    window.addEventListener('pointerup', this.boundHandlers.pointerUp);
    window.addEventListener('pointercancel', this.boundHandlers.pointerCancel);
    window.addEventListener('keydown', this.boundHandlers.keyDown);
    window.addEventListener('keyup', this.boundHandlers.keyUp);
    this.canvas.addEventListener('contextmenu', this.boundHandlers.contextMenu);
  }

  detachInputListeners() {
    if (!this.attached) return;
    this.attached = false;
    this.canvas.removeEventListener('pointermove', this.boundHandlers.pointerMove);
    this.canvas.removeEventListener('pointerdown', this.boundHandlers.pointerDown);
    window.removeEventListener('pointerup', this.boundHandlers.pointerUp);
    window.removeEventListener('pointercancel', this.boundHandlers.pointerCancel);
    window.removeEventListener('keydown', this.boundHandlers.keyDown);
    window.removeEventListener('keyup', this.boundHandlers.keyUp);
    this.canvas.removeEventListener('contextmenu', this.boundHandlers.contextMenu);
  }

  // Map a browser event into the fixed 1280x720 logical space, whatever
  // size the canvas is actually displayed at (desktop or phone).
  convertEventToLogicalPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH / Math.max(1, rect.width);
    const scaleY = CANVAS_HEIGHT / Math.max(1, rect.height);
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  handlePointerMove(event) {
    const point = this.convertEventToLogicalPoint(event);
    this.pointer.x = point.x;
    this.pointer.y = point.y;
    this.pointer.pointerType = event.pointerType || 'mouse';
    if (this.handlers.onPointerMove) {
      this.handlers.onPointerMove(point, this.pointer);
    }
  }

  handlePointerDown(event) {
    const point = this.convertEventToLogicalPoint(event);
    this.pointer.x = point.x;
    this.pointer.y = point.y;
    this.pointer.down = true;
    this.pointer.pointerType = event.pointerType || 'mouse';
    if (this.canvas.setPointerCapture && event.pointerId !== undefined) {
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch (error) {
        // Pointer capture is a nicety, never a requirement.
      }
    }
    if (this.handlers.onPointerDown) {
      this.handlers.onPointerDown(point, this.pointer);
    }
    event.preventDefault();
  }

  handlePointerUp(event) {
    const point = this.convertEventToLogicalPoint(event);
    const wasDown = this.pointer.down;
    this.pointer.x = point.x;
    this.pointer.y = point.y;
    this.pointer.down = false;
    if (wasDown && this.handlers.onPointerUp) {
      this.handlers.onPointerUp(point, this.pointer);
    }
  }

  handleKeyDown(event) {
    const key = event.key;
    const gameKeys = [
      ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
      'q', 'Q', 'e', 'E', 'm', 'M', 'Enter', 'Escape', 'p', 'P',
    ];
    if (gameKeys.includes(key)) event.preventDefault();
    if (event.repeat) {
      // Held arrows still fine-tune aim through the repeat stream.
      if (key.startsWith('Arrow') && this.handlers.onKeyDown) {
        this.handlers.onKeyDown(key, true);
      }
      return;
    }
    this.keysDown.add(key.toLowerCase());
    if (this.handlers.onKeyDown) this.handlers.onKeyDown(key, false);
  }

  handleKeyUp(event) {
    this.keysDown.delete(event.key.toLowerCase());
    if (this.handlers.onKeyUp) this.handlers.onKeyUp(event.key);
  }

  isKeyHeld(key) {
    return this.keysDown.has(key.toLowerCase());
  }

  isSweepKeyHeld() {
    return this.isKeyHeld(' ') || this.isKeyHeld('s');
  }
}

export function createInputController(canvas, handlers) {
  const controller = new InputController(canvas, handlers);
  controller.attachInputListeners();
  return controller;
}

// Aim angle from the hack to a logical pointer point. Clamped to a
// sane delivery cone so wild pointer positions cannot aim backwards.
export function computeAimAngleFromPoint(hackPoint, pointerPoint) {
  const rawAngle = Math.atan2(pointerPoint.y - hackPoint.y, pointerPoint.x - hackPoint.x);
  const maximumDeflection = 0.32; // about 18 degrees either way
  return Math.max(-maximumDeflection, Math.min(maximumDeflection, rawAngle));
}

export function describeControlsHint(phase) {
  switch (phase) {
    case 'aiming':
      return 'Move mouse to aim · Hold mouse / Space to charge · Release to deliver · Q/E handle';
    case 'charging':
      return 'Release to deliver — Guard, Draw and Takeout weights are marked on the meter';
    case 'sliding':
      return 'Hold and drag in front of the stone to sweep · Watch the stamina bar';
    case 'ai-turn':
      return 'Yellow is calling the shot…';
    default:
      return 'Q/E handle · M mute · Arrows fine-tune aim and weight';
  }
}
