import { describe, expect, it } from 'vitest';
import { UNIVERSAL_CHARGE_FULL_SEC } from '@aeroshuttle/shared';
import { InputManager, type InputEventTargetLike } from '../input/inputManager.js';

class FakeEventTarget implements InputEventTargetLike {
  private readonly listeners = new Map<string, Set<EventListener>>();
  public hidden = false;

  public addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = typeof listener === 'function' ? listener : listener.handleEvent.bind(listener);
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  public removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    const fn = typeof listener === 'function' ? listener : listener.handleEvent.bind(listener);
    this.listeners.get(type)?.delete(fn);
  }

  public emit(type: string, event: Record<string, unknown> = {}): { defaultPrevented: boolean } {
    let defaultPrevented = false;
    const ev = {
      ...event,
      preventDefault: () => {
        defaultPrevented = true;
      },
    } as unknown as Event;
    for (const fn of this.listeners.get(type) ?? []) {
      fn(ev);
    }
    return { defaultPrevented };
  }

  public getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
}

describe('M4.8 InputManager: 3-Button Prevention, Channel Switch Feint & Anti-Stuck Safeguards', () => {
  it('prevents native middle-button auto-scroll and right-click context menu on canvas', () => {
    const canvas = new FakeEventTarget();
    const win = new FakeEventTarget();
    const doc = new FakeEventTarget();
    let now = 1000;

    const mgr = new InputManager(canvas, {
      windowTarget: win,
      documentTarget: doc,
      nowProvider: () => now,
    });

    const mdMid = canvas.emit('mousedown', { button: 1 });
    const auxMid = canvas.emit('auxclick', { button: 1 });
    const pdMid = canvas.emit('pointerdown', { button: 1 });
    const ctxMenu = canvas.emit('contextmenu', { button: 2 });
    const mdLeft = canvas.emit('mousedown', { button: 0 });

    expect(mdMid.defaultPrevented).toBe(true);
    expect(auxMid.defaultPrevented).toBe(true);
    expect(pdMid.defaultPrevented).toBe(true);
    expect(ctxMenu.defaultPrevented).toBe(true);
    expect(mdLeft.defaultPrevented).toBe(false);

    mgr.dispose();
  });

  it('supports mutual-exclusion channel switch feints and cleans charge immediately on blur / visibilitychange / pointercancel', () => {
    const canvas = new FakeEventTarget();
    const win = new FakeEventTarget();
    const doc = new FakeEventTarget();
    let now = 2000;

    const mgr = new InputManager(canvas, {
      windowTarget: win,
      documentTarget: doc,
      nowProvider: () => now,
    });

    // 1. Hold Left (ATTACK) for 300 ms
    canvas.emit('pointerdown', { button: 0 });
    now += 300;
    let frame = mgr.consumeFrameInput();
    expect(frame.holdCategory).toBe('ATTACK');
    expect(frame.releaseIntent).toBeNull();
    expect(frame.chargeLevel).toBeCloseTo(300 / (UNIVERSAL_CHARGE_FULL_SEC * 1000), 3);

    // 2. Feint switch to Right (TRANSITION_NET) without releasing Left -> cancels Left cleanly
    canvas.emit('pointerdown', { button: 2 });
    now += 200;
    frame = mgr.consumeFrameInput();
    expect(frame.holdCategory).toBe('TRANSITION_NET');
    expect(frame.releaseCategory).toBeNull();

    // 3. Releasing old Left button must NOT fire ATTACK
    win.emit('pointerup', { button: 0 });
    frame = mgr.consumeFrameInput();
    expect(frame.releaseCategory).toBeNull();
    expect(frame.holdCategory).toBe('TRANSITION_NET');

    // 4. Releasing active Right button fires TRANSITION_NET with feintSwitched & isHoldRelease
    win.emit('pointerup', { button: 2 });
    frame = mgr.consumeFrameInput();
    expect(frame.releaseCategory).toBe('TRANSITION_NET');
    expect(frame.releaseIntent).toBe('control');
    expect(frame.feintSwitched).toBe(true);
    expect(frame.isHoldRelease).toBe(true);

    // 5. Window blur / visibilitychange / pointercancel resets stuck hold & keys immediately
    canvas.emit('pointerdown', { button: 1 }); // middle button CLEAR_LIFT
    now += 250;
    win.emit('blur');
    frame = mgr.consumeFrameInput();
    expect(frame.holdIntent).toBeNull();
    expect(frame.holdCategory).toBeNull();
    expect(frame.releaseIntent).toBeNull();
    expect(frame.chargeLevel).toBe(0);

    win.emit('keydown', { code: 'KeyF', repeat: false });
    now += 150;
    doc.hidden = true;
    doc.emit('visibilitychange');
    frame = mgr.consumeFrameInput();
    expect(frame.holdIntent).toBeNull();
    expect(frame.chargeLevel).toBe(0);

    canvas.emit('pointerdown', { button: 0 });
    now += 150;
    canvas.emit('pointercancel');
    frame = mgr.consumeFrameInput();
    expect(frame.holdIntent).toBeNull();
    expect(frame.chargeLevel).toBe(0);

    mgr.dispose();
  });
});
