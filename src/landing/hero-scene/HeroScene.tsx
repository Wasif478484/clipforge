import { useEffect, useRef, useState } from 'react';
import { createHeroScene, type HeroSceneHandle } from './scene';

export default function HeroScene({ paused = false }: { paused?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<HeroSceneHandle | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const handle = createHeroScene(el);
    if (!handle) {
      console.warn('[HeroScene] WebGL unavailable; showing the static fallback.');
      setWebglUnavailable(true);
      return undefined;
    }
    handleRef.current = handle;
    return () => {
      handleRef.current = null;
      handle.dispose();
    };
  }, []);

  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    if (paused) handle.pause();
    else handle.resume();
  }, [paused]);

  if (webglUnavailable) {
    return <div className="layer hero-scene__fallback" aria-hidden="true" />;
  }
  return <canvas ref={canvasRef} className="layer hero-scene__canvas" aria-hidden="true" />;
}
