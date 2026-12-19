import { useEffect, useRef, useState } from 'react';
import { DownloadIcon, TrashIcon, PlusIcon } from '../icons';
import { downloadBlob, uid } from '../util';
import { ACCENT } from '../theme';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';

/** Label + slider row used throughout the image editor side panel. */
function Range({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-[11px] font-bold text-ink-muted">{label}</span>
      <Slider aria-label={label.split(' — ')[0]} min={min} max={max} step={step} value={[value]} onValueChange={([next]) => onChange(next)} />
    </div>
  );
}

interface Adjustments {
  brightness: number; contrast: number; saturation: number; hue: number;
  temperature: number; exposure: number; sharpness: number; opacity: number; sepia: number;
  levels: { black: number; white: number; gamma: number };
}

const DEFAULT_ADJ: Adjustments = {
  brightness: 1, contrast: 1, saturation: 1, hue: 0, temperature: 0, exposure: 0, sharpness: 0, opacity: 1, sepia: 0,
  levels: { black: 0, white: 255, gamma: 1 },
};

interface Layer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blendMode: string;
  canvas: HTMLCanvasElement;
  kind: 'base' | 'draw' | 'text' | 'shape';
}

const PRESETS: { name: string; adj: Partial<Adjustments>; filter: string }[] = [
  { name: 'Original', adj: {}, filter: 'none' },
  { name: 'Cinematic', adj: { contrast: 1.15, saturation: 0.9, temperature: -0.1, exposure: -0.05 }, filter: 'none' },
  { name: 'Vintage', adj: { saturation: 0.7, temperature: 0.15, contrast: 0.95, sepia: 0.3 }, filter: 'sepia(0.3)' },
  { name: 'B&W', adj: { saturation: 0 }, filter: 'grayscale(1)' },
  { name: 'Warm', adj: { temperature: 0.2, saturation: 1.1 }, filter: 'none' },
  { name: 'Cool', adj: { temperature: -0.2, saturation: 1.05 }, filter: 'none' },
  { name: 'Vivid', adj: { saturation: 1.35, contrast: 1.1 }, filter: 'none' },
  { name: 'Fade', adj: { contrast: 0.85, brightness: 1.05, saturation: 0.85 }, filter: 'none' },
  { name: 'Dramatic', adj: { contrast: 1.3, saturation: 1.15, exposure: -0.1 }, filter: 'none' },
  { name: 'Soft', adj: { contrast: 0.9, brightness: 1.05, saturation: 0.9 }, filter: 'none' },
];

type Tool = 'select' | 'crop' | 'brush' | 'eraser' | 'text' | 'rect' | 'circle' | 'line' | 'arrow' | 'clone';

interface Props {
  initialImage: string; // object URL or data URL
  initialName?: string;
  onClose: () => void;
  onExportRecent?: (name: string, blob: Blob) => void;
}


function ToolIcon({ tool }: { tool: Tool }) {
  const props = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  switch (tool) {
    case 'select': return <svg {...props}><path d='M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z'/><path d='M13 13l6 6'/></svg>;
    case 'crop': return <svg {...props}><path d='M6 2v14a2 2 0 0 0 2 2h14'/><path d='M2 6h14a2 2 0 0 1 2 2v14'/></svg>;
    case 'brush': return <svg {...props}><path d='M12 19l7-7 3 3-7 7-3-3z'/><path d='M18 13l-1.5-7.5L2 2l3.5 14.5L13 18'/><path d='M2 2l7.5 1.5'/><path d='M19 22l.01 0'/></svg>;
    case 'eraser': return <svg {...props}><path d='M20 20H7L3 16l11-11 7 7-3 3 5 5z'/><path d='M6 17l-3 3'/></svg>;
    case 'text': return <svg {...props}><path d='M4 7V5h16v2'/><path d='M9 20h6'/><path d='M12 5v15'/></svg>;
    case 'rect': return <svg {...props}><rect x='3' y='3' width='18' height='18' rx='2'/></svg>;
    case 'circle': return <svg {...props}><circle cx='12' cy='12' r='9'/></svg>;
    case 'line': return <svg {...props}><path d='M5 19L19 5'/></svg>;
    case 'arrow': return <svg {...props}><path d='M5 12h14'/><path d='M12 5l7 7-7 7'/></svg>;
    case 'clone': return <svg {...props}><path d='M9 9h6v6H9z'/><path d='M3 3h4v4H3z'/><path d='M7 5h2'/></svg>;
    default: return null;
  }
}

export default function ImageEditor({ initialImage, initialName, onClose, onExportRecent }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const levelsCache = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [sourceName] = useState(initialName ?? 'image');
  const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });
  const [adj, setAdj] = useState<Adjustments>({ ...DEFAULT_ADJ });
  const [preset, setPreset] = useState('Original');
  const [tool, setTool] = useState<Tool>('select');
  const [brushColor, setBrushColor] = useState('white');
  const [brushSize, setBrushSize] = useState(12);
  const [brushOpacity, setBrushOpacity] = useState(1);
  const [textValue, setTextValue] = useState('Text');
  const [textSize, setTextSize] = useState(48);
  const [textColor, setTextColor] = useState('white');
  const [shapeStroke, setShapeStroke] = useState('white');
  const [shapeFill, setShapeFill] = useState('transparent');
  const [shapeWidth, setShapeWidth] = useState(3);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [activeLayer, setActiveLayer] = useState<string | null>(null);
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [lastPt, setLastPt] = useState<{ x: number; y: number } | null>(null);
  const [cloneSource, setCloneSource] = useState<{ x: number; y: number } | null>(null);
  const cloneOffset = useRef<{ x: number; y: number } | null>(null);
  const [shapeStart, setShapeStart] = useState<{ x: number; y: number } | null>(null);
  const [bgRemoving, setBgRemoving] = useState(false);
  const [exportFmt, setExportFmt] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [exportQuality, setExportQuality] = useState(0.92);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);

  // Load source image.
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      setSource(img);
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      setCanvasSize({ w, h });
      // base layer
      const base = document.createElement('canvas');
      base.width = w; base.height = h;
      const ctx = base.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const layer: Layer = { id: uid(), name: 'Background', visible: true, opacity: 1, blendMode: 'source-over', canvas: base, kind: 'base' };
      setLayers([layer]);
      setActiveLayer(layer.id);
    };
    img.src = initialImage;
  }, [initialImage]);

  // The editor owns the image URL it was opened with: revoke it on swap/unmount.
  useEffect(() => () => {
    if (initialImage.startsWith('blob:')) URL.revokeObjectURL(initialImage);
  }, [initialImage]);

  // Render composite.
  const render = () => {
    const canvas = canvasRef.current;
    if (!canvas || !source) return;
    const { w, h } = canvasSize;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Base image with adjustments + filter.
    const baseLayer = layers.find((l) => l.kind === 'base' && l.visible);
    if (baseLayer) {
      // Levels (cached LUT) — applied before the CSS-filter chain.
      let baseSrc: HTMLCanvasElement = baseLayer.canvas;
      const { black, white, gamma } = adj.levels;
      if (black !== 0 || white !== 255 || gamma !== 1) {
        const key = `${baseLayer.canvas.width}x${baseLayer.canvas.height}:${black},${white},${gamma}`;
        if (!levelsCache.current || levelsCache.current.key !== key) {
          const c = document.createElement('canvas');
          c.width = baseLayer.canvas.width; c.height = baseLayer.canvas.height;
          const cctx = c.getContext('2d')!;
          cctx.drawImage(baseLayer.canvas, 0, 0);
          const imgData = cctx.getImageData(0, 0, c.width, c.height);
          const range = Math.max(1, white - black);
          const lut = new Uint8Array(256);
          for (let i = 0; i < 256; i++) {
            let v = (i - black) / range;
            v = Math.max(0, Math.min(1, v));
            v = Math.pow(v, 1 / Math.max(0.01, gamma));
            lut[i] = Math.round(v * 255);
          }
          for (let i = 0; i < imgData.data.length; i += 4) {
            imgData.data[i] = lut[imgData.data[i]];
            imgData.data[i + 1] = lut[imgData.data[i + 1]];
            imgData.data[i + 2] = lut[imgData.data[i + 2]];
          }
          cctx.putImageData(imgData, 0, 0);
          levelsCache.current = { key, canvas: c };
        }
        baseSrc = levelsCache.current!.canvas;
      }
      ctx.save();
      ctx.globalAlpha = baseLayer.opacity * adj.opacity;
      const filt = [
        `brightness(${adj.brightness})`,
        `contrast(${adj.contrast})`,
        `saturate(${adj.saturation})`,
        `hue-rotate(${adj.hue}deg)`,
        adj.temperature !== 0 ? `sepia(${Math.abs(adj.temperature) * 0.4})` : '',
        adj.exposure !== 0 ? `brightness(${1 + adj.exposure})` : '',
        adj.sharpness > 0 ? `contrast(${1 + adj.sharpness * 0.3})` : '',
      ].filter(Boolean).join(' ');
      ctx.filter = filt || 'none';
      ctx.drawImage(baseSrc, 0, 0);
      ctx.filter = 'none';
      ctx.restore();
    }

    // Drawing layers.
    for (const layer of layers) {
      if (layer.kind === 'base' || !layer.visible) continue;
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = (layer.blendMode as GlobalCompositeOperation) || 'source-over';
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.restore();
    }

    // Crop overlay.
    if (tool === 'crop' && cropRect) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, 0, w, h);
      ctx.clearRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2;
      ctx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      // rule of thirds
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 3; i++) {
        ctx.beginPath(); ctx.moveTo(cropRect.x + (cropRect.w * i) / 3, cropRect.y); ctx.lineTo(cropRect.x + (cropRect.w * i) / 3, cropRect.y + cropRect.h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cropRect.x, cropRect.y + (cropRect.h * i) / 3); ctx.lineTo(cropRect.x + cropRect.w, cropRect.y + (cropRect.h * i) / 3); ctx.stroke();
      }
      ctx.restore();
    }
  };

  useEffect(() => { render(); });

  // ---- helpers ----
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  };

  const pushHistory = () => {};

  // ---- tool handlers ----
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const pt = getCanvasPoint(e);
    if (tool === 'crop') {
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
      setDrawing(true);
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      const layer = layers.find((l) => l.kind === 'draw' && l.id === activeLayer);
      const target = layer ?? layers.find((l) => l.kind === 'draw');
      if (!target) {
        const newLayer: Layer = { id: uid(), name: `Layer ${layers.length + 1}`, visible: true, opacity: 1, blendMode: 'source-over', canvas: document.createElement('canvas'), kind: 'draw' };
        newLayer.canvas.width = canvasSize.w; newLayer.canvas.height = canvasSize.h;
        setLayers((ls) => [...ls, newLayer]);
        setActiveLayer(newLayer.id);
        const ctx = newLayer.canvas.getContext('2d')!;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
        ctx.strokeStyle = brushColor; ctx.lineWidth = brushSize; ctx.globalAlpha = brushOpacity;
        ctx.beginPath(); ctx.moveTo(pt.x, pt.y);
        setLastPt(pt);
        setDrawing(true);
        return;
      }
      const ctx = target.canvas.getContext('2d')!;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = brushColor; ctx.lineWidth = brushSize; ctx.globalAlpha = brushOpacity;
      ctx.beginPath(); ctx.moveTo(pt.x, pt.y);
      setLastPt(pt);
      setDrawing(true);
      return;
    }
    if (tool === 'clone') {
      if (!cloneSource) {
        setCloneSource(pt);
        return;
      }
      cloneOffset.current = { x: pt.x - cloneSource.x, y: pt.y - cloneSource.y };
      const layer = layers.find((l) => l.kind === 'draw' && l.id === activeLayer)
        ?? layers.filter((l) => l.kind === 'draw').pop();
      let target = layer;
      if (!target) {
        const newLayer: Layer = { id: uid(), name: `Clone ${layers.length + 1}`, visible: true, opacity: 1, blendMode: 'source-over', canvas: document.createElement('canvas'), kind: 'draw' };
        newLayer.canvas.width = canvasSize.w; newLayer.canvas.height = canvasSize.h;
        setLayers((ls) => [...ls, newLayer]);
        setActiveLayer(newLayer.id);
        target = newLayer;
      }
      const baseLayer = layers.find((l) => l.kind === 'base');
      if (!baseLayer) return;
      const ctx = target.canvas.getContext('2d')!;
      const r = brushSize / 2;
      const off = cloneOffset.current ?? { x: 0, y: 0 };
      const srcX = pt.x - off.x;
      const srcY = pt.y - off.y;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(baseLayer.canvas, srcX - r, srcY - r, r * 2, r * 2, pt.x - r, pt.y - r, r * 2, r * 2);
      ctx.restore();
      setLayers((ls) => [...ls]);
      setLastPt(pt);
      setDrawing(true);
      return;
    }
    if (tool === 'text') {
      const layer = document.createElement('canvas');
      layer.width = canvasSize.w; layer.height = canvasSize.h;
      const ctx = layer.getContext('2d')!;
      ctx.font = `700 ${textSize}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = textColor;
      ctx.textBaseline = 'top';
      ctx.fillText(textValue, pt.x, pt.y);
      const newLayer: Layer = { id: uid(), name: `Text: ${textValue.slice(0, 12)}`, visible: true, opacity: 1, blendMode: 'source-over', canvas: layer, kind: 'text' };
      setLayers((ls) => [...ls, newLayer]);
      setActiveLayer(newLayer.id);
      pushHistory();
      return;
    }
    if (tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow') {
      setShapeStart(pt);
      setDrawing(true);
      return;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    const pt = getCanvasPoint(e);
    if (tool === 'crop' && cropRect) {
      setCropRect({ x: cropRect.x, y: cropRect.y, w: pt.x - cropRect.x, h: pt.y - cropRect.y });
      return;
    }
    if (tool === 'clone' && drawing && cloneOffset.current) {
      const target = layers.find((l) => l.kind === 'draw' && l.id === activeLayer) ?? layers.filter((l) => l.kind === 'draw').pop();
      const baseLayer = layers.find((l) => l.kind === 'base');
      if (!target || !baseLayer || !lastPt) return;
      const ctx = target.canvas.getContext('2d')!;
      const r = brushSize / 2;
      const srcX = pt.x - cloneOffset.current.x;
      const srcY = pt.y - cloneOffset.current.y;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(baseLayer.canvas, srcX - r, srcY - r, r * 2, r * 2, pt.x - r, pt.y - r, r * 2, r * 2);
      ctx.restore();
      setLastPt(pt);
      setLayers((ls) => [...ls]);
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      const target = layers.find((l) => l.kind === 'draw' && l.id === activeLayer) ?? layers.filter((l) => l.kind === 'draw').pop();
      if (!target || !lastPt) return;
      const ctx = target.canvas.getContext('2d')!;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
      ctx.strokeStyle = brushColor; ctx.lineWidth = brushSize; ctx.globalAlpha = brushOpacity;
      ctx.beginPath(); ctx.moveTo(lastPt.x, lastPt.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
      setLastPt(pt);
      // force re-render
      setLayers((ls) => [...ls]);
      return;
    }
    if ((tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow') && shapeStart) {
      // preview by re-rendering with a temp overlay — store in cropRect-like temp
      setCropRect({ x: shapeStart.x, y: shapeStart.y, w: pt.x - shapeStart.x, h: pt.y - shapeStart.y });
      return;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    setDrawing(false);
    const pt = getCanvasPoint(e);
    if (tool === 'crop') {
      // normalize rect
      if (cropRect) {
        const r = { ...cropRect };
        if (r.w < 0) { r.x += r.w; r.w = -r.w; }
        if (r.h < 0) { r.y += r.h; r.h = -r.h; }
        if (r.w > 5 && r.h > 5) setCropRect(r);
        else setCropRect(null);
      }
      return;
    }
    if (tool === 'clone') {
      setLastPt(null);
      cloneOffset.current = null;
      pushHistory();
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      setLastPt(null);
      pushHistory();
      return;
    }
    if ((tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow') && shapeStart) {
      const layer = document.createElement('canvas');
      layer.width = canvasSize.w; layer.height = canvasSize.h;
      const ctx = layer.getContext('2d')!;
      const x = Math.min(shapeStart.x, pt.x);
      const y = Math.min(shapeStart.y, pt.y);
      const w = Math.abs(pt.x - shapeStart.x);
      const h = Math.abs(pt.y - shapeStart.y);
      ctx.strokeStyle = shapeStroke; ctx.lineWidth = shapeWidth; ctx.fillStyle = shapeFill;
      if (tool === 'rect') {
        if (shapeFill !== 'transparent') ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
      } else if (tool === 'circle') {
        ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (shapeFill !== 'transparent') ctx.fill();
        ctx.stroke();
      } else if (tool === 'line') {
        ctx.beginPath(); ctx.moveTo(shapeStart.x, shapeStart.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
      } else if (tool === 'arrow') {
        ctx.beginPath(); ctx.moveTo(shapeStart.x, shapeStart.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
        // arrowhead
        const ang = Math.atan2(pt.y - shapeStart.y, pt.x - shapeStart.x);
        const ah = 14;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x - ah * Math.cos(ang - Math.PI / 6), pt.y - ah * Math.sin(ang - Math.PI / 6));
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x - ah * Math.cos(ang + Math.PI / 6), pt.y - ah * Math.sin(ang + Math.PI / 6));
        ctx.stroke();
      }
      const newLayer: Layer = { id: uid(), name: `${tool} shape`, visible: true, opacity: 1, blendMode: 'source-over', canvas: layer, kind: 'shape' };
      setLayers((ls) => [...ls, newLayer]);
      setActiveLayer(newLayer.id);
      setCropRect(null);
      setShapeStart(null);
      pushHistory();
    }
  };

  const applyCrop = () => {
    if (!cropRect || !source) return;
    const r = { ...cropRect };
    if (r.w < 0) { r.x += r.w; r.w = -r.w; }
    if (r.h < 0) { r.y += r.h; r.h = -r.h; }
    if (r.w < 5 || r.h < 5) return;
    // crop the base layer canvas
    const base = layers.find((l) => l.kind === 'base');
    if (!base) return;
    const newCanvas = document.createElement('canvas');
    newCanvas.width = Math.round(r.w);
    newCanvas.height = Math.round(r.h);
    const ctx = newCanvas.getContext('2d')!;
    ctx.drawImage(base.canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    // also crop draw layers
    const newLayers = layers.map((l) => {
      if (l.kind === 'base') return { ...l, canvas: newCanvas };
      const c = document.createElement('canvas');
      c.width = newCanvas.width; c.height = newCanvas.height;
      const cctx = c.getContext('2d')!;
      cctx.drawImage(l.canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      return { ...l, canvas: c };
    });
    setLayers(newLayers);
    setCanvasSize({ w: newCanvas.width, h: newCanvas.height });
    setCropRect(null);
    setTool('select');
    pushHistory();
  };

  const rotate = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    const newW = deg % 180 === 0 ? canvasSize.w : canvasSize.h;
    const newH = deg % 180 === 0 ? canvasSize.h : canvasSize.w;
    const newLayers = layers.map((l) => {
      const c = document.createElement('canvas');
      c.width = newW; c.height = newH;
      const ctx = c.getContext('2d')!;
      ctx.translate(newW / 2, newH / 2);
      ctx.rotate(rad);
      ctx.drawImage(l.canvas, -canvasSize.w / 2, -canvasSize.h / 2);
      return { ...l, canvas: c };
    });
    setLayers(newLayers);
    setCanvasSize({ w: newW, h: newH });
    pushHistory();
  };

  const flip = (axis: 'h' | 'v') => {
    const newLayers = layers.map((l) => {
      const c = document.createElement('canvas');
      c.width = canvasSize.w; c.height = canvasSize.h;
      const ctx = c.getContext('2d')!;
      if (axis === 'h') { ctx.translate(canvasSize.w, 0); ctx.scale(-1, 1); }
      else { ctx.translate(0, canvasSize.h); ctx.scale(1, -1); }
      ctx.drawImage(l.canvas, 0, 0);
      return { ...l, canvas: c };
    });
    setLayers(newLayers);
    pushHistory();
  };

  const resize = (newW: number, newH: number) => {
    if (newW < 1 || newH < 1) return;
    const newLayers = layers.map((l) => {
      const c = document.createElement('canvas');
      c.width = newW; c.height = newH;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(l.canvas, 0, 0, newW, newH);
      return { ...l, canvas: c };
    });
    setLayers(newLayers);
    setCanvasSize({ w: newW, h: newH });
    pushHistory();
  };

  const applyPreset = (name: string) => {
    const p = PRESETS.find((x) => x.name === name);
    if (!p) return;
    setPreset(name);
    setAdj((a) => ({ ...a, ...p.adj }));
  };

  const applyAdjustment = (key: keyof Adjustments, value: number) => {
    setAdj((a) => ({ ...a, [key]: value }));
  };

  const removeBackground = async () => {
    if (!source) return;
    setBgRemoving(true);
    try {
      const { ImageSegmenter, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const vision = await FilesetResolver.forVisionTasks(
        `${import.meta.env.BASE_URL}wasm`,
      );
      const segmenter = await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `${import.meta.env.BASE_URL}models/selfie_segmenter.tflite`,
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
      });
      const result = segmenter.segment(source);
      const mask = result.categoryMask;
      if (!mask) throw new Error('No mask returned');
      // Apply mask to base layer.
      const base = layers.find((l) => l.kind === 'base');
      if (!base) return;
      const w = base.canvas.width, h = base.canvas.height;
      const ctx = base.canvas.getContext('2d')!;
      const imgData = ctx.getImageData(0, 0, w, h);
      const maskData = mask.getAsFloat32Array ? mask.getAsFloat32Array() : null;
      // Fallback: use category mask as Uint8Array.
      const categories = mask.getAsUint8Array ? mask.getAsUint8Array() : null;
      for (let i = 0; i < w * h; i++) {
        let isSubject = true;
        if (categories) isSubject = categories[i] === 1; // 1 = person
        else if (maskData) isSubject = maskData[i] > 0.5;
        if (!isSubject) imgData.data[i * 4 + 3] = 0;
      }
      ctx.putImageData(imgData, 0, 0);
      setLayers((ls) => [...ls]);
      pushHistory();
      segmenter.close();
    } catch (err) {
      console.error(err);
      alert('Background removal failed. Check console for details.');
    } finally {
      setBgRemoving(false);
    }
  };


  const exportImage = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const mime = exportFmt === 'png' ? 'image/png' : exportFmt === 'jpeg' ? 'image/jpeg' : 'image/webp';
    canvas.toBlob((blob) => {
      if (!blob) return;
      const base = sourceName.replace(/\.[^.]+$/, '') || 'clipforge';
      downloadBlob(blob, `${base}.${exportFmt}`);
      onExportRecent?.(base, blob);
    }, mime, exportQuality);
  };

  const handleBatchFiles = (files: FileList | File[]) => {
    setBatchFiles(Array.from(files));
  };

  const runBatch = async () => {
    if (batchFiles.length === 0) return;
    setBatchRunning(true);
    for (const file of batchFiles) {
      const url = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      // Apply same edits to a temp canvas.
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      const filt = [
        `brightness(${adj.brightness})`, `contrast(${adj.contrast})`, `saturate(${adj.saturation})`,
        `hue-rotate(${adj.hue}deg)`,
        adj.temperature !== 0 ? `sepia(${Math.abs(adj.temperature) * 0.4})` : '',
        adj.exposure !== 0 ? `brightness(${1 + adj.exposure})` : '',
      ].filter(Boolean).join(' ');
      ctx.filter = filt || 'none';
      ctx.drawImage(img, 0, 0);
      ctx.filter = 'none';
      // Draw annotation layers scaled.
      for (const layer of layers) {
        if (layer.kind === 'base' || !layer.visible) continue;
        ctx.save(); ctx.globalAlpha = layer.opacity;
        ctx.drawImage(layer.canvas, 0, 0, c.width, c.height);
        ctx.restore();
      }
      const mime = exportFmt === 'png' ? 'image/png' : exportFmt === 'jpeg' ? 'image/jpeg' : 'image/webp';
      const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, mime, exportQuality));
      if (blob) downloadBlob(blob, `${file.name.replace(/\.[^.]+$/, '')}_edited.${exportFmt}`);
      URL.revokeObjectURL(url);
      await new Promise((r) => setTimeout(r, 300)); // pace downloads
    }
    setBatchRunning(false);
  };

  const addLayer = () => {
    const c = document.createElement('canvas');
    c.width = canvasSize.w; c.height = canvasSize.h;
    const layer: Layer = { id: uid(), name: `Layer ${layers.length + 1}`, visible: true, opacity: 1, blendMode: 'source-over', canvas: c, kind: 'draw' };
    setLayers((ls) => [...ls, layer]);
    setActiveLayer(layer.id);
  };

  const removeLayer = (id: string) => {
    setLayers((ls) => ls.filter((l) => l.id !== id));
    if (activeLayer === id) setActiveLayer(null);
  };

  const toggleLayer = (id: string) => {
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l)));
  };

  const setLayerOpacity = (id: string, opacity: number) => {
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, opacity } : l)));
  };

  const moveLayer = (id: string, dir: -1 | 1) => {
    setLayers((ls) => {
      const idx = ls.findIndex((l) => l.id === id);
      if (idx < 0) return ls;
      const newIdx = idx + dir;
      if (newIdx < 0 || newIdx >= ls.length) return ls;
      const arr = [...ls];
      [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
      return arr;
    });
  };

  if (!source) {
    return (
      <div className="flex h-full flex-col overflow-hidden bg-canvas">
        <div className="m-auto text-[13px] text-ink-muted">Loading image…</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-canvas">
      <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface-1 px-3.5 py-2.5">
        <Button variant="ghost" size="sm" onClick={onClose}>← Back</Button>
        <div className="truncate whitespace-nowrap text-[12px] font-extrabold tracking-wide text-ink-muted">{sourceName} · {canvasSize.w}×{canvasSize.h}</div>
        <div className="flex flex-wrap items-center gap-1">
          {(['select', 'crop', 'brush', 'eraser', 'clone', 'text', 'rect', 'circle', 'line', 'arrow'] as Tool[]).map((t) => (
            <Button key={t} variant="ghost" size="icon" className={cn('size-[34px] rounded-lg text-[18px]', tool === t && 'border-accent bg-accent-soft text-accent-hover')} onClick={() => setTool(t)} title={t}>
              <ToolIcon tool={t} />
            </Button>
          ))}
        </div>
        <div className="min-w-0 flex-1" />
        <Button variant="ghost" size="sm" onClick={removeBackground} disabled={bgRemoving}>
          {bgRemoving ? 'Removing…' : 'Remove BG'}
        </Button>
        <Select value={exportFmt} onValueChange={(value) => setExportFmt(value as 'png' | 'jpeg' | 'webp')}>
          <SelectTrigger className="w-[86px]" aria-label="Export format"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="png">PNG</SelectItem>
            <SelectItem value="jpeg">JPEG</SelectItem>
            <SelectItem value="webp">WebP</SelectItem>
          </SelectContent>
        </Select>
        <Slider className="w-20" aria-label="Export quality" min={0.5} max={1} step={0.01} value={[exportQuality]} onValueChange={([value]) => setExportQuality(value)} />
        <Button onClick={exportImage}><DownloadIcon size={15} /> Export</Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-canvas p-5">
          <canvas
            ref={canvasRef}
            className="max-h-full max-w-full rounded-lg border border-hairline"
            style={{ cursor: tool === 'brush' || tool === 'eraser' ? 'crosshair' : tool === 'crop' ? 'crosshair' : 'default' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
          {tool === 'crop' && cropRect && cropRect.w !== 0 && (
            <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 gap-2 rounded-md border border-hairline bg-surface-3 px-2.5 py-2">
              <Button size="sm" onClick={applyCrop}>Apply crop</Button>
              <Button variant="ghost" size="sm" onClick={() => setCropRect(null)}>Cancel</Button>
            </div>
          )}
        </div>

        <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-hairline bg-surface-1">
          {/* Adjustments */}
          <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
            <h3 className="m-0 mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Adjustments</h3>
            {[
              ['brightness', 'Brightness', 0, 2, 0.01],
              ['contrast', 'Contrast', 0, 2, 0.01],
              ['saturation', 'Saturation', 0, 2, 0.01],
              ['hue', 'Hue', 0, 360, 1],
              ['temperature', 'Temperature', -1, 1, 0.01],
              ['exposure', 'Exposure', -1, 1, 0.01],
              ['sharpness', 'Sharpness', 0, 1, 0.01],
              ['opacity', 'Opacity', 0, 1, 0.01],
            ].map(([key, label, min, max, step]) => (
              <Range key={key as string}
                label={`${label as string} — ${(adj[key as keyof Adjustments] as number).toFixed(key === 'hue' ? 0 : 2)}`}
                min={min as number} max={max as number} step={step as number}
                value={adj[key as keyof Adjustments] as number}
                onChange={(value) => applyAdjustment(key as keyof Adjustments, value)} />
            ))}
            <div className="mt-1 border-t border-hairline pt-3 text-[10px] font-extrabold uppercase tracking-[0.16em] text-accent">Levels</div>
            <Range label={`Black point — ${adj.levels.black}`} min={0} max={254} value={adj.levels.black}
              onChange={(value) => setAdj((a) => ({ ...a, levels: { ...a.levels, black: value } }))} />
            <Range label={`White point — ${adj.levels.white}`} min={1} max={255} value={adj.levels.white}
              onChange={(value) => setAdj((a) => ({ ...a, levels: { ...a.levels, white: value } }))} />
            <Range label={`Gamma — ${adj.levels.gamma.toFixed(2)}`} min={0.1} max={3} step={0.01} value={adj.levels.gamma}
              onChange={(value) => setAdj((a) => ({ ...a, levels: { ...a.levels, gamma: value } }))} />
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAdj((a) => ({ ...a, levels: { black: 0, white: 255, gamma: 1 } }))}>
              Reset levels
            </Button>
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAdj({ ...DEFAULT_ADJ })}>Reset all</Button>
          </div>

          {/* Presets */}
          <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
            <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Filters / Presets</h3>
            <div className="grid grid-cols-2 gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.name} onClick={() => applyPreset(p.name)}
                  className={preset === p.name
                    ? 'rounded-sm border border-accent bg-accent-soft px-2.5 py-2 text-[11px] font-bold text-accent-hover'
                    : 'rounded-sm border border-hairline bg-surface-2 px-2.5 py-2 text-[11px] font-bold text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink'}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {/* Transform */}
          <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
            <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Transform</h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => rotate(90)}>Rotate 90°</Button>
              <Button variant="ghost" size="sm" onClick={() => rotate(-90)}>Rotate -90°</Button>
              <Button variant="ghost" size="sm" onClick={() => flip('h')}>Flip H</Button>
              <Button variant="ghost" size="sm" onClick={() => flip('v')}>Flip V</Button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <label className="grid flex-1 basis-0 gap-1.5 text-[11px] font-bold text-ink-muted">Width<Input type="number" min={1} className="tabular-nums" value={canvasSize.w} onChange={(e) => resize(Number(e.target.value), canvasSize.h)} /></label>
              <label className="grid flex-1 basis-0 gap-1.5 text-[11px] font-bold text-ink-muted">Height<Input type="number" min={1} className="tabular-nums" value={canvasSize.h} onChange={(e) => resize(canvasSize.w, Number(e.target.value))} /></label>
            </div>
            <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => { const s = Math.min(canvasSize.w, canvasSize.h); resize(s, s); }}>Square (1:1)</Button>
          </div>

          {/* Brush / text / shape settings */}
          {tool === 'clone' && (
            <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
              <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Clone stamp</h3>
              <p className="m-0 mb-2 text-[11px] leading-relaxed text-ink-subtle">
                {cloneSource ? `Source set at (${Math.round(cloneSource.x)}, ${Math.round(cloneSource.y)}). Click/drag to stamp.` : 'Click on the image to set the source point.'}
              </p>
              <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setCloneSource(null)} disabled={!cloneSource}>
                Reset source
              </Button>
            </div>
          )}  {/* end clone */}
          {(tool === 'brush' || tool === 'eraser') && (
            <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
              <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Brush</h3>
              <label className="flex items-center gap-2 text-[11px] font-bold text-ink-muted">Color<input type="color" className="h-8 w-11 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={brushColor} onChange={(e) => setBrushColor(e.target.value)} /></label>
              <Range label={`Size — ${brushSize}px`} min={1} max={80} value={brushSize} onChange={setBrushSize} />
              <Range label={`Opacity — ${Math.round(brushOpacity * 100)}%`} min={0.05} max={1} step={0.05} value={brushOpacity} onChange={setBrushOpacity} />
            </div>
          )}
          {tool === 'text' && (
            <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
              <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Text</h3>
              <label className="grid gap-1.5 text-[11px] font-bold text-ink-muted">Content<Input type="text" value={textValue} onChange={(e) => setTextValue(e.target.value)} /></label>
              <Range label={`Size — ${textSize}px`} min={12} max={200} value={textSize} onChange={setTextSize} />
              <label className="flex items-center gap-2 text-[11px] font-bold text-ink-muted">Color<input type="color" className="h-8 w-11 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={textColor} onChange={(e) => setTextColor(e.target.value)} /></label>
            </div>
          )}
          {(tool === 'rect' || tool === 'circle' || tool === 'line' || tool === 'arrow') && (
            <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
              <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Shape</h3>
              <label className="flex items-center gap-2 text-[11px] font-bold text-ink-muted">Stroke<input type="color" className="h-8 w-11 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={shapeStroke} onChange={(e) => setShapeStroke(e.target.value)} /></label>
              <Range label={`Stroke width — ${shapeWidth}px`} min={1} max={20} value={shapeWidth} onChange={setShapeWidth} />
              <div className="flex items-end gap-2">
                <label className="flex flex-1 items-center gap-2 text-[11px] font-bold text-ink-muted">Fill<input type="color" className="h-8 w-11 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={shapeFill === 'transparent' ? 'white' : shapeFill} onChange={(e) => setShapeFill(e.target.value)} /></label>
                <Button variant="ghost" size="sm" onClick={() => setShapeFill('transparent')}>Transparent</Button>
              </div>
            </div>
          )}

          {/* Layers */}
          <div className="grid gap-2.5 border-b border-hairline p-[18px] last:border-b-0">
            <h3 className="m-0 flex items-center justify-between text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">
              Layers <Button variant="ghost" size="sm" className="h-6 px-2" onClick={addLayer}><PlusIcon size={13} /> Add</Button>
            </h3>
            <div className="flex flex-col gap-1.5">
              {layers.map((l) => (
                <div key={l.id} className={`flex items-center gap-1.5 rounded-sm border px-2 py-1.5 ${activeLayer === l.id ? 'border-accent bg-accent-soft' : 'border-hairline bg-surface-2'}`} onClick={() => setActiveLayer(l.id)}>
                  <button className="w-[26px] shrink-0 border-0 bg-transparent text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink-subtle hover:text-accent" onClick={(e) => { e.stopPropagation(); toggleLayer(l.id); }} title={l.visible ? 'Hide' : 'Show'}>
                    {l.visible ? 'On' : 'Off'}
                  </button>
                  <span className="flex-1 truncate text-[11px] text-ink">{l.name}</span>
                  <span onClick={(e) => e.stopPropagation()}>
                    <Select value={l.blendMode} onValueChange={(value) => setLayers((ls) => ls.map((x) => (x.id === l.id ? { ...x, blendMode: value } : x)))}>
                      <SelectTrigger className="h-6 w-[86px] px-1.5 text-[9px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="source-over">Normal</SelectItem>
                        <SelectItem value="multiply">Multiply</SelectItem>
                        <SelectItem value="screen">Screen</SelectItem>
                        <SelectItem value="overlay">Overlay</SelectItem>
                        <SelectItem value="darken">Darken</SelectItem>
                        <SelectItem value="lighten">Lighten</SelectItem>
                        <SelectItem value="color-dodge">Dodge</SelectItem>
                        <SelectItem value="color-burn">Burn</SelectItem>
                        <SelectItem value="hard-light">Hard light</SelectItem>
                        <SelectItem value="soft-light">Soft light</SelectItem>
                        <SelectItem value="difference">Difference</SelectItem>
                        <SelectItem value="exclusion">Exclusion</SelectItem>
                      </SelectContent>
                    </Select>
                  </span>
                  <span className="w-[50px] shrink-0" onClick={(e) => e.stopPropagation()}>
                    <Slider aria-label="Layer opacity" min={0} max={1} step={0.05} value={[l.opacity]} onValueChange={([value]) => setLayerOpacity(l.id, value)} />
                  </span>
                  <button className="rounded-md bg-transparent p-1 text-[13px] text-ink-subtle hover:bg-surface-3 hover:text-ink" onClick={(e) => { e.stopPropagation(); moveLayer(l.id, -1); }} title="Move up">↑</button>
                  <button className="rounded-md bg-transparent p-1 text-[13px] text-ink-subtle hover:bg-surface-3 hover:text-ink" onClick={(e) => { e.stopPropagation(); moveLayer(l.id, 1); }} title="Move down">↓</button>
                  {l.kind !== 'base' && (
                    <button className="rounded-md bg-transparent p-1 text-[13px] text-ink-subtle hover:bg-surface-3 hover:text-destructive" onClick={(e) => { e.stopPropagation(); removeLayer(l.id); }} title="Delete"><TrashIcon size={12} /></button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Batch */}
          <div className="grid gap-2.5 p-[18px] last:border-b-0">
            <h3 className="m-0 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">Batch processing</h3>
            <label className="flex cursor-pointer items-center justify-center rounded-md border border-dashed border-hairline-strong bg-surface-2 px-3 py-3 text-[11px] text-ink-subtle transition-colors hover:border-accent hover:text-ink">
              <input type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files?.length) handleBatchFiles(e.target.files); e.target.value = ''; }} />
              <span>Select images to batch-export</span>
            </label>
            {batchFiles.length > 0 && (
              <div className="text-[11px] text-ink-muted">
                {batchFiles.length} image{batchFiles.length === 1 ? '' : 's'} selected
              </div>
            )}
            <Button size="sm" className="w-full" onClick={runBatch} disabled={batchFiles.length === 0 || batchRunning}>
              {batchRunning ? 'Processing…' : 'Apply edits & export all'}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
