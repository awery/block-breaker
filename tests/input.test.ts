import { describe, expect, it, vi } from 'vitest';
import { Input } from '../src/input/input';

interface KeyInit {
  code: string;
  key?: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  target?: { tagName: string };
}

/** Vitest runs in Node, which has Event but not KeyboardEvent, so build one by hand. */
function keyEvent(type: 'keydown' | 'keyup', init: KeyInit): Event {
  const event = new Event(type, { cancelable: true });
  const { target, ...fields } = init;
  Object.assign(event, { repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...fields });
  if (target) Object.defineProperty(event, 'target', { value: target });
  return event;
}

function setup() {
  const target = new EventTarget();
  const input = new Input(target);
  const press = (init: KeyInit) => {
    const event = keyEvent('keydown', init);
    target.dispatchEvent(event);
    return event;
  };
  const release = (code: string) => target.dispatchEvent(keyEvent('keyup', { code }));
  return { target, input, press, release };
}

describe('Input', () => {
  it('tracks held keys', () => {
    const { input, press, release } = setup();
    expect(input.isDown('forward')).toBe(false);
    press({ code: 'KeyW' });
    expect(input.isDown('forward')).toBe(true);
    release('KeyW');
    expect(input.isDown('forward')).toBe(false);
  });

  it('binds by physical position, so AZERTY ZQSD drives like WASD', () => {
    const { input, press } = setup();
    // What an AZERTY keyboard sends for the four keys in the WASD positions.
    press({ code: 'KeyW', key: 'z' });
    press({ code: 'KeyA', key: 'q' });
    press({ code: 'KeyS', key: 's' });
    press({ code: 'KeyD', key: 'd' });
    expect(input.isDown('forward')).toBe(true);
    expect(input.isDown('left')).toBe(true);
    expect(input.isDown('back')).toBe(true);
    expect(input.isDown('right')).toBe(true);
  });

  it('does not treat the AZERTY keys labelled W and A as movement', () => {
    const { input, press } = setup();
    // On AZERTY the key labelled W sits in the QWERTY Z position, and A in the Q position.
    press({ code: 'KeyZ', key: 'w' });
    press({ code: 'KeyQ', key: 'a' });
    expect(input.isDown('forward')).toBe(false);
    expect(input.isDown('left')).toBe(false);
  });

  it('keeps the arrow keys for aiming, separate from driving', () => {
    const { input, press, release } = setup();
    press({ code: 'ArrowUp' });
    expect(input.isDown('aimUp')).toBe(true);
    expect(input.isDown('forward')).toBe(false);
    release('ArrowUp');
    expect(input.isDown('aimUp')).toBe(false);
  });

  it('holds an action while any of its keys is down', () => {
    const { input, press, release } = setup();
    press({ code: 'ShiftLeft' });
    press({ code: 'ShiftRight' });
    release('ShiftLeft');
    expect(input.isDown('fast')).toBe(true);
    release('ShiftRight');
    expect(input.isDown('fast')).toBe(false);
  });

  it('fires press listeners once per key press, not on auto-repeat', () => {
    const { input, press } = setup();
    const listener = vi.fn();
    input.onPress('toggleDebug', listener);
    press({ code: 'F3' });
    press({ code: 'F3', repeat: true });
    press({ code: 'F3', repeat: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('suppresses the browser default for bound keys only', () => {
    const { press } = setup();
    expect(press({ code: 'F3' }).defaultPrevented).toBe(true);
    expect(press({ code: 'F5' }).defaultPrevented).toBe(false);
  });

  it('leaves browser shortcuts alone', () => {
    const { input, press } = setup();
    const event = press({ code: 'KeyW', ctrlKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(input.isDown('forward')).toBe(false);
  });

  it('ignores keys typed into a form field', () => {
    const { input, press } = setup();
    press({ code: 'KeyW', target: { tagName: 'INPUT' } });
    expect(input.isDown('forward')).toBe(false);
    // A function key is not typing: F3 works from inside a field too.
    const debug = vi.fn();
    input.onPress('toggleDebug', debug);
    press({ code: 'F3', target: { tagName: 'INPUT' } });
    expect(debug).toHaveBeenCalledTimes(1);
  });

  it('fires with Space and boosts with Shift', () => {
    const { input, press } = setup();
    press({ code: 'Enter' });
    expect(input.isDown('fire')).toBe(false);
    press({ code: 'Space' });
    expect(input.isDown('fire')).toBe(true);
    expect(input.isDown('boost')).toBe(false);
    press({ code: 'ShiftLeft' });
    expect(input.isDown('boost')).toBe(true);
  });

  it('releases everything when the window loses focus', () => {
    const { target, input, press } = setup();
    press({ code: 'KeyW' });
    target.dispatchEvent(new Event('blur'));
    expect(input.isDown('forward')).toBe(false);
  });

  it('leaves the keys to a menu while disabled, apart from the debug key', () => {
    const { input, press } = setup();
    const fire = vi.fn();
    const debug = vi.fn();
    const pause = vi.fn();
    input.onPress('fire', fire);
    input.onPress('toggleDebug', debug);
    input.onPress('pause', pause);
    press({ code: 'KeyW' });
    input.setEnabled(false);
    // What was held when the menu opened is let go.
    expect(input.isDown('forward')).toBe(false);
    // Enter and Space must reach the menu's buttons, so their default is left alone.
    expect(press({ code: 'Enter' }).defaultPrevented).toBe(false);
    expect(press({ code: 'Space' }).defaultPrevented).toBe(false);
    press({ code: 'KeyW' });
    press({ code: 'Escape' });
    expect(fire).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    expect(input.isDown('forward')).toBe(false);
    press({ code: 'F3' });
    expect(debug).toHaveBeenCalledTimes(1);

    input.setEnabled(true);
    press({ code: 'Space' });
    press({ code: 'KeyP' });
    expect(fire).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops listening after dispose', () => {
    const { input, press } = setup();
    input.dispose();
    press({ code: 'KeyW' });
    expect(input.isDown('forward')).toBe(false);
  });
});
