// Lantern Deep — input: keyboard, mouse click-to-move, touch swipe.
// This module translates devices into intentions and hands them to main
// through callbacks; it never touches game state directly.

const KEY_DIRECTIONS = {
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  KeyW: { dx: 0, dy: -1 },
  KeyS: { dx: 0, dy: 1 },
  KeyA: { dx: -1, dy: 0 },
  KeyD: { dx: 1, dy: 0 },
};

const KEY_ACTIONS = {
  KeyH: "hint",
  KeyR: "restart",
  KeyM: "mute",
  KeyP: "pause",
  Escape: "pause",
  Enter: "confirm",
  Space: "confirm",
};

export class Input {
  // callbacks: onDirection(dx, dy) fires on each fresh key press,
  // onAction(name) for hint/restart/pause/mute/confirm,
  // onCellClick(clientX, clientY) for mouse and tap,
  // onSwipe(dx, dy) for touch swipes.
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.held = new Map(); // code -> direction, in press order
    this.dashHeld = false;
    this.touchStart = null;
    this.attach();
  }

  attach() {
    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
    window.addEventListener("keyup", (event) => this.handleKeyUp(event));
    window.addEventListener("blur", () => {
      this.held.clear();
      this.dashHeld = false;
    });

    this.canvas.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch") {
        this.touchStart = { x: event.clientX, y: event.clientY, at: performance.now() };
      } else {
        this.callbacks.onCellClick(event.clientX, event.clientY);
      }
    });

    this.canvas.addEventListener("pointerup", (event) => {
      if (event.pointerType !== "touch" || !this.touchStart) return;
      const dx = event.clientX - this.touchStart.x;
      const dy = event.clientY - this.touchStart.y;
      const distance = Math.hypot(dx, dy);
      this.touchStart = null;
      if (distance < 24) {
        this.callbacks.onCellClick(event.clientX, event.clientY);
      } else if (Math.abs(dx) > Math.abs(dy)) {
        this.callbacks.onSwipe(Math.sign(dx), 0);
      } else {
        this.callbacks.onSwipe(0, Math.sign(dy));
      }
    });

    this.canvas.addEventListener("pointercancel", () => {
      this.touchStart = null;
    });
  }

  handleKeyDown(event) {
    if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
      this.dashHeld = true;
      return;
    }

    const direction = KEY_DIRECTIONS[event.code];
    if (direction) {
      event.preventDefault();
      if (!event.repeat) {
        this.held.set(event.code, direction);
        this.callbacks.onDirection(direction.dx, direction.dy);
      }
      return;
    }

    const action = KEY_ACTIONS[event.code];
    if (action && !event.repeat) {
      if (action === "confirm") event.preventDefault();
      this.callbacks.onAction(action);
    }
  }

  handleKeyUp(event) {
    if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
      this.dashHeld = false;
      return;
    }
    this.held.delete(event.code);
  }

  // The most recently pressed still-held direction, for hold-to-walk.
  heldDirection() {
    let latest = null;
    for (const direction of this.held.values()) latest = direction;
    return latest;
  }

  clearHeld() {
    this.held.clear();
  }
}
