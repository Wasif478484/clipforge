import { beforeEach, describe, expect, it } from 'vitest';
import { useEditorStore } from '../store/editorStore';
import { hydrateClip } from '../lib/render';

const clip = hydrateClip({ id: 'c1', assetId: 'a1', name: 'clip', duration: 2 });

describe('editorStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useEditorStore.getState().reset();
  });

  it('starts with an empty project', () => {
    const state = useEditorStore.getState();
    expect(state.projectName).toBe('Untitled project');
    expect(state.assets).toEqual([]);
    expect(state.clips).toEqual([]);
    expect(state.texts).toEqual([]);
    expect(state.selection).toBeNull();
  });

  it('sets values directly', () => {
    const { setProjectName, setAspect, setAssets, setClips, setTexts, setSelection } = useEditorStore.getState();
    setProjectName('My project');
    setAspect('9:16');
    setAssets([{ id: 'a1', name: 'asset', kind: 'video', url: 'blob:x', duration: 1 }]);
    setClips([clip]);
    setTexts([{ id: 't1', text: 'hi', x: 0.5, y: 0.5, size: 12, color: 'white', start: 0, duration: 1, animation: 'none' }]);
    setSelection({ type: 'clip', id: 'c1' });

    const state = useEditorStore.getState();
    expect(state.projectName).toBe('My project');
    expect(state.aspect).toBe('9:16');
    expect(state.assets).toHaveLength(1);
    expect(state.clips).toEqual([clip]);
    expect(state.texts).toHaveLength(1);
    expect(state.selection).toEqual({ type: 'clip', id: 'c1' });
  });

  it('accepts updater functions', () => {
    const { setClips, setProjectName } = useEditorStore.getState();
    setClips([clip]);
    setClips((prev) => [...prev, hydrateClip({ id: 'c2' })]);
    setProjectName((prev) => `${prev} 2`);
    expect(useEditorStore.getState().clips.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(useEditorStore.getState().projectName).toBe('Untitled project 2');
  });

  it('reset restores every field to the initial state', () => {
    const initialAspect = useEditorStore.getState().aspect;
    const store = useEditorStore.getState();
    store.setProjectName('Changed');
    store.setAspect(initialAspect === '16:9' ? '9:16' : '16:9');
    store.setAssets([{ id: 'a1', name: 'asset', kind: 'audio', url: 'blob:x', duration: 1 }]);
    store.setClips([clip]);
    store.setTexts([{ id: 't1', text: 'hi', x: 0, y: 0, size: 12, color: 'white', start: 0, duration: 1, animation: 'none' }]);
    store.setSelection({ type: 'text', id: 't1' });

    store.reset();
    const state = useEditorStore.getState();
    expect(state.projectName).toBe('Untitled project');
    expect(state.aspect).toBe(initialAspect);
    expect(state.assets).toEqual([]);
    expect(state.clips).toEqual([]);
    expect(state.texts).toEqual([]);
    expect(state.selection).toBeNull();
  });
});
