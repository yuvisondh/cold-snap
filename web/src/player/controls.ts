import { STAND, type Input } from "./walker";

const TYPING = "input, textarea, select, [contenteditable]";
const PRESSABLE = "button, a, summary, [role]";
const STICK = 56;

/**
 * Keyboard, mouse, touch and gamepad, turned into one wish for the next moment.
 *
 * WASD moves, arrow up and down too; arrow left and right (or Q and E) turn the view, so everything
 * works from the keyboard alone. Shift sprints, C switches between walk and jog, Space jumps, V changes the camera.
 * Touch: left thumb moves, right thumb looks, a tap walks there. The mouse drags to look and double-clicks to walk.
 */
export class Controls {
  /** Radians to turn right and up since the last `readLook`. */
  private turned = 0;
  private tilted = 0;
  /** Multiplies the camera distance since the last `readLook`. */
  private zoomed = 1;
  /** Where the person tapped to walk to, in clip coordinates, until read. */
  private tapped: { x: number; y: number } | null = null;
  private readonly keys = new Set<string>();
  private readonly pointers = new Map<number, { x: number; y: number; startX: number; startY: number; at: number; role: "stick" | "look" }>();
  private stick = { x: 0, y: 0 };
  private walks = false;
  private running = false;
  private jumps = false;
  private seen = false;
  private viewKey = false;
  private readonly pad: TouchPad | null;

  constructor(private readonly canvas: HTMLCanvasElement, touch: boolean) {
    this.pad = touch ? new TouchPad(() => (this.jumps = this.seen = true), (on) => (this.running = on)) : null;
    // Without this the browser takes over a dragging thumb to scroll.
    canvas.style.touchAction = "none";
    addEventListener("keydown", (e) => this.key(e, true));
    addEventListener("keyup", (e) => this.key(e, false));
    addEventListener("blur", () => this.release());
    document.addEventListener("visibilitychange", () => this.release());
    canvas.addEventListener("pointerdown", (e) => this.down(e));
    canvas.addEventListener("pointermove", (e) => this.drag(e));
    canvas.addEventListener("pointerup", (e) => this.up(e));
    canvas.addEventListener("pointercancel", (e) => this.up(e));
    canvas.addEventListener("dblclick", (e) => (this.tapped = this.clip(e)));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("wheel", (e) => {
      this.zoomed *= Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0015);
      e.preventDefault();
    }, { passive: false });
  }

  /** Hides the mouse and looks around without holding a button. Call from a click; Escape ends it. */
  lock(): void {
    void this.canvas.requestPointerLock();
  }

  /** The movement for the next tick. `facing` is where the camera looks, in radians clockwise from north. */
  read(facing: number): Input {
    let x = Number(this.keys.has("KeyD")) - Number(this.keys.has("KeyA")) + this.stick.x;
    let y = Number(this.keys.has("KeyW") || this.keys.has("ArrowUp")) - Number(this.keys.has("KeyS") || this.keys.has("ArrowDown")) + this.stick.y;
    let sprint = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.running;
    const pad = gamepad();
    if (pad) {
      x += dead(pad.axes[0]);
      y -= dead(pad.axes[1]);
      sprint ||= !!pad.buttons[7]?.pressed || !!pad.buttons[10]?.pressed;
      this.jumps ||= !!pad.buttons[0]?.pressed;
    }
    const jump = this.jumps || this.keys.has("Space");
    this.jumps = false;
    const length = Math.min(Math.hypot(x, y), 1);
    if (length < 0.08) return { ...STAND, jump };
    this.seen = true;
    const angle = Math.round(((facing + Math.atan2(x, y)) / (2 * Math.PI)) * 256) & 255;
    // A half-pushed stick walks. A full push jogs.
    const slow = this.walks || length < 0.6;
    return { angle, push: Math.round(slow && !this.walks ? Math.min(length / 0.6, 1) * 15 : length * 15), pace: sprint && length > 0.6 ? 2 : slow ? 0 : 1, jump };
  }

  /** How far the view was turned since the last call. */
  readLook(dt: number): { turn: number; tilt: number; zoom: number } {
    const keyTurn = Number(this.keys.has("ArrowRight") || this.keys.has("KeyE")) - Number(this.keys.has("ArrowLeft") || this.keys.has("KeyQ"));
    const pad = gamepad();
    const look = {
      turn: this.turned + keyTurn * 1.9 * dt + (pad ? curve(dead(pad.axes[2])) * 2.8 * dt : 0),
      tilt: this.tilted - (pad ? curve(dead(pad.axes[3])) * 1.8 * dt : 0),
      zoom: this.zoomed,
    };
    if (pad?.buttons[3]?.pressed !== this.padView) this.viewKey ||= this.padView = !!pad?.buttons[3]?.pressed;
    if (look.turn || look.tilt) this.seen = true;
    this.turned = this.tilted = 0;
    this.zoomed = 1;
    return look;
  }
  private padView: boolean | undefined = false;

  readTap(): { x: number; y: number } | null {
    const tap = this.tapped;
    this.tapped = null;
    return tap;
  }

  /** True once after the camera key was pressed. */
  readViewKey(): boolean {
    const pressed = this.viewKey;
    this.viewKey = false;
    return pressed;
  }

  /** True once if the person did anything since the last call. */
  readTouched(): boolean {
    const seen = this.seen;
    this.seen = false;
    return seen;
  }

  private key(event: KeyboardEvent, down: boolean): void {
    if (!down) return void this.keys.delete(event.code);
    const target = event.target instanceof Element ? event.target : null;
    if (event.ctrlKey || event.metaKey || event.altKey || target?.closest(TYPING)) return;
    // A focused button keeps the keys that press it or move between buttons.
    if (target?.closest(PRESSABLE) && /^(Space|Enter|Arrow)/.test(event.code)) return;
    if (!/^(Key[WASDQECV]|Arrow\w+|Space|Shift\w+)$/.test(event.code)) return;
    if (event.code === "Space" || event.code.startsWith("Arrow")) event.preventDefault();
    if (event.repeat) return;
    if (event.code === "KeyC") this.walks = !this.walks;
    if (event.code === "KeyV") this.viewKey = true;
    this.keys.add(event.code);
    this.seen = true;
  }

  private release(): void {
    this.keys.clear();
    this.pointers.clear();
    this.stick = { x: 0, y: 0 };
    this.pad?.show(null);
  }

  private down(event: PointerEvent): void {
    // Take the keyboard back from whatever button was used last.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const x = event.clientX - left;
    const y = event.clientY - top;
    const taken = [...this.pointers.values()].some((p) => p.role === "stick");
    const role = this.pad && event.pointerType === "touch" && !taken && x < width * 0.45 && y > height * 0.4 ? "stick" : "look";
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, at: event.timeStamp, role });
    this.canvas.setPointerCapture(event.pointerId);
    if (role === "stick") this.pad!.show({ x: event.clientX, y: event.clientY, dx: 0, dy: 0 });
  }

  private drag(event: PointerEvent): void {
    if (document.pointerLockElement === this.canvas) return this.look(event.movementX, event.movementY, 0.0022);
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    if (pointer.role === "stick") {
      let sx = event.clientX - pointer.startX;
      let sy = event.clientY - pointer.startY;
      const length = Math.hypot(sx, sy);
      // The ring follows a thumb that wanders off, so it never loses its grip.
      if (length > STICK * 1.4) {
        pointer.startX += (sx / length) * (length - STICK * 1.4);
        pointer.startY += (sy / length) * (length - STICK * 1.4);
      }
      if (length > STICK) sx *= STICK / length, sy *= STICK / length;
      this.stick = { x: sx / STICK, y: -sy / STICK };
      this.pad!.show({ x: pointer.startX, y: pointer.startY, dx: sx, dy: sy });
    } else {
      const other = [...this.pointers].find(([id, p]) => id !== event.pointerId && p.role === "look")?.[1];
      if (other) {
        const before = Math.hypot(pointer.x - other.x, pointer.y - other.y);
        this.zoomed *= before / Math.max(Math.hypot(event.clientX - other.x, event.clientY - other.y), 1);
      } else if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 4) {
        this.look(dx, dy, event.pointerType === "touch" ? 0.0062 : 0.0036);
      }
    }
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  }

  private up(event: PointerEvent): void {
    const pointer = this.pointers.get(event.pointerId);
    this.pointers.delete(event.pointerId);
    if (!pointer) return;
    const still = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 8 && event.timeStamp - pointer.at < 260;
    if (still && event.type === "pointerup" && event.pointerType === "touch") this.tapped = this.clip(event), this.seen = true;
    if (pointer.role === "stick") {
      this.stick = { x: 0, y: 0 };
      this.pad!.show(null);
    }
  }

  private look(dx: number, dy: number, scale: number): void {
    this.turned += dx * scale;
    this.tilted -= dy * scale;
  }

  private clip(event: MouseEvent): { x: number; y: number } {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    return { x: ((event.clientX - left) / width) * 2 - 1, y: 1 - ((event.clientY - top) / height) * 2 };
  }
}

/** The thumb ring and the two buttons on touch screens. */
class TouchPad {
  private readonly ring = document.createElement("div");
  private readonly knob = document.createElement("div");
  private readonly run = document.createElement("button");
  private on = false;

  constructor(jump: () => void, private readonly onRun: (on: boolean) => void) {
    const style = document.createElement("style");
    style.textContent = `
      .pad-ring, .pad-ring div { position: fixed; border-radius: 50%; pointer-events: none; box-sizing: border-box; }
      .pad-ring { width: ${STICK * 2}px; height: ${STICK * 2}px; margin: -${STICK}px; border: 2px solid rgb(255 255 255 / .7); background: rgb(12 20 28 / .28); opacity: .45; transition: opacity .15s; }
      .pad-ring div { position: absolute; left: 50%; top: 50%; width: 48px; height: 48px; margin: -24px; background: rgb(255 255 255 / .85); }
      .pad-button { position: fixed; right: calc(16px + env(safe-area-inset-right)); width: 68px; height: 68px; border-radius: 50%; border: 2px solid rgb(255 255 255 / .8); background: rgb(12 20 28 / .6); color: #fff; font: 600 15px/1 system-ui, sans-serif; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; }
      .pad-button[aria-pressed=true] { background: #fff; color: #0c141c; }
      .pad-button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }`;
    this.ring.className = "pad-ring";
    this.ring.append(this.knob);
    const hop = document.createElement("button");
    hop.className = this.run.className = "pad-button";
    hop.textContent = "Jump";
    hop.style.bottom = "calc(92px + env(safe-area-inset-bottom))";
    hop.addEventListener("pointerdown", (e) => { e.preventDefault(); jump(); });
    // Keyboard and switch users get a click without a pointer.
    hop.addEventListener("click", (e) => e.detail === 0 && jump());
    this.run.textContent = "Run";
    this.run.style.bottom = "calc(172px + env(safe-area-inset-bottom))";
    this.run.setAttribute("aria-pressed", "false");
    this.run.addEventListener("click", () => this.setRun(!this.on));
    document.body.append(style, this.ring, hop, this.run);
    this.show(null);
  }

  show(at: { x: number; y: number; dx: number; dy: number } | null): void {
    this.ring.style.opacity = at ? "0.95" : "";
    this.ring.style.left = at ? `${at.x}px` : `calc(${STICK + 22}px + env(safe-area-inset-left))`;
    this.ring.style.top = at ? `${at.y}px` : `calc(100% - ${STICK + 98}px - env(safe-area-inset-bottom))`;
    this.knob.style.transform = at ? `translate(${at.dx}px, ${at.dy}px)` : "";
    if (!at && this.on) this.setRun(false);
  }

  private setRun(on: boolean): void {
    this.on = on;
    this.run.setAttribute("aria-pressed", String(on));
    this.onRun(on);
  }
}

function gamepad(): Gamepad | null {
  return navigator.getGamepads?.().find((p) => p?.connected && p.mapping === "standard") ?? null;
}

function dead(value = 0): number {
  return Math.abs(value) < 0.15 ? 0 : (value - Math.sign(value) * 0.15) / 0.85;
}

function curve(value: number): number {
  return value * Math.abs(value);
}
