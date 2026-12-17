import { useEffect } from 'react';

interface Options {
  togglePlay: () => void;
  undo: () => void;
  redo: () => void;
  saveToRecent: () => void;
  deleteSelection: () => void;
  copySelection: () => void;
  pasteClipboard: () => void;
  duplicateSelection: () => void;
  canSplit: boolean;
  split: () => void;
  setCommandOpen: (open: boolean) => void;
}

/** Global editor shortcuts: transport, undo/redo, save, clipboard and split. */
export function useKeyboardShortcuts({
  togglePlay, undo, redo, saveToRecent, deleteSelection, copySelection,
  pasteClipboard, duplicateSelection, canSplit, split, setCommandOpen,
}: Options) {
  useEffect(() => {
    const onCommandKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === 'Escape') setCommandOpen(false);
    };
    window.addEventListener('keydown', onCommandKey);
    return () => window.removeEventListener('keydown', onCommandKey);
  }, [setCommandOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
      if (typing || e.repeat) return;
      // Space activates focused buttons/links; don't steal it from them.
      const interactive = target?.closest('button, a, [role="button"], [role="slider"], summary');
      if (e.code === 'Space') {
        if (interactive) return;
        e.preventDefault();
        togglePlay();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        void saveToRecent();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelection();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        copySelection();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
        e.preventDefault();
        pasteClipboard();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        duplicateSelection();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        if (canSplit) split();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, deleteSelection, split, canSplit, undo, redo, saveToRecent, copySelection, pasteClipboard, duplicateSelection]);
}
