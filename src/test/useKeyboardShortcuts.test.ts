import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';

type Options = Parameters<typeof useKeyboardShortcuts>[0];

function renderShortcuts(overrides: Partial<Options> = {}) {
  const handlers: Options = {
    togglePlay: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    saveToRecent: vi.fn(),
    deleteSelection: vi.fn(),
    copySelection: vi.fn(),
    pasteClipboard: vi.fn(),
    duplicateSelection: vi.fn(),
    canSplit: true,
    split: vi.fn(),
    setCommandOpen: vi.fn(),
    ...overrides,
  };
  const hook = renderHook(() => useKeyboardShortcuts(handlers));
  return { ...hook, handlers };
}

function press(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

describe('useKeyboardShortcuts', () => {
  it('toggles playback on Space and prevents page scroll', () => {
    const { handlers } = renderShortcuts();
    const event = press({ code: 'Space', key: ' ' });
    expect(handlers.togglePlay).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('maps undo/redo across Ctrl, Cmd, Shift+Z and Y', () => {
    const { handlers } = renderShortcuts();
    press({ key: 'z', ctrlKey: true });
    press({ key: 'z', metaKey: true });
    expect(handlers.undo).toHaveBeenCalledTimes(2);
    press({ key: 'z', ctrlKey: true, shiftKey: true });
    press({ key: 'y', ctrlKey: true });
    expect(handlers.redo).toHaveBeenCalledTimes(2);
  });

  it('splits on Ctrl/Cmd+B only when a split is possible', () => {
    const split = vi.fn();
    const { unmount } = renderShortcuts({ canSplit: true, split });
    press({ key: 'b', ctrlKey: true });
    expect(split).toHaveBeenCalledTimes(1);
    unmount();

    const blocked = renderShortcuts({ canSplit: false });
    press({ key: 'b', ctrlKey: true });
    expect(blocked.handlers.split).not.toHaveBeenCalled();
  });

  it('handles delete, save and clipboard shortcuts', () => {
    const { handlers } = renderShortcuts();
    press({ key: 'Delete' });
    press({ key: 'Backspace' });
    expect(handlers.deleteSelection).toHaveBeenCalledTimes(2);
    press({ key: 's', ctrlKey: true });
    press({ key: 'c', ctrlKey: true });
    press({ key: 'v', ctrlKey: true });
    press({ key: 'd', ctrlKey: true });
    expect(handlers.saveToRecent).toHaveBeenCalledTimes(1);
    expect(handlers.copySelection).toHaveBeenCalledTimes(1);
    expect(handlers.pasteClipboard).toHaveBeenCalledTimes(1);
    expect(handlers.duplicateSelection).toHaveBeenCalledTimes(1);
  });

  it('opens the command palette on Ctrl/Cmd+K and closes it on Escape', () => {
    const { handlers } = renderShortcuts();
    press({ key: 'k', ctrlKey: true });
    expect(handlers.setCommandOpen).toHaveBeenCalledWith(true);
    press({ key: 'Escape' });
    expect(handlers.setCommandOpen).toHaveBeenCalledWith(false);
  });

  it('ignores shortcuts while typing in a field', () => {
    const { handlers } = renderShortcuts();
    const input = document.createElement('input');
    document.body.appendChild(input);
    press({ code: 'Space', key: ' ' }, input);
    press({ key: 'z', ctrlKey: true }, input);
    press({ key: 'b', ctrlKey: true }, input);
    expect(handlers.togglePlay).not.toHaveBeenCalled();
    expect(handlers.undo).not.toHaveBeenCalled();
    expect(handlers.split).not.toHaveBeenCalled();
    input.remove();
  });

  it('removes its listeners on unmount', () => {
    const { handlers, unmount } = renderShortcuts();
    unmount();
    press({ code: 'Space', key: ' ' });
    expect(handlers.togglePlay).not.toHaveBeenCalled();
  });
});
