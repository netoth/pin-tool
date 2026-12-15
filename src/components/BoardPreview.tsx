import type { Edge, Pin, Win } from '../types';
import { useI18n } from '../i18n';

export function BoardPreview({ windows, pins, edges }: { windows: Win[]; pins: Pin[]; edges: Edge[] }) {
  const { m } = useI18n();
  const liveWins = windows.filter((w) => !w.deletedAt);
  const livePins = pins.filter((p) => !p.deletedAt);
  const liveEdges = edges.filter((e) => !e.deletedAt);

  const pts: Array<{ x: number; y: number }> = [];
  for (const w of liveWins) {
    pts.push({ x: w.x, y: w.y }, { x: w.x + w.width, y: w.y + 40 });
  }
  for (const p of livePins) pts.push({ x: p.gx * 24, y: p.gy * 24 });

  if (pts.length === 0) {
    return (
      <div className="board-preview board-preview-empty">
        <span>{m.common.pinsLabel}</span>
      </div>
    );
  }

  const pad = 16;
  const minX = Math.min(...pts.map((p) => p.x)) - pad;
  const minY = Math.min(...pts.map((p) => p.y)) - pad;
  const maxX = Math.max(...pts.map((p) => p.x)) + pad;
  const maxY = Math.max(...pts.map((p) => p.y)) + pad;
  const vw = Math.max(1, maxX - minX);
  const vh = Math.max(1, maxY - minY);

  const winById = new Map(liveWins.map((w) => [w.id, w]));
  const pinById = new Map(livePins.map((p) => [p.id, p]));

  const pos = (kind: 'window' | 'pin', id: string) => {
    if (kind === 'window') {
      const w = winById.get(id);
      return w ? { x: w.x + w.width, y: w.y } : null;
    }
    const p = pinById.get(id);
    return p ? { x: p.gx * 24, y: p.gy * 24 } : null;
  };

  return (
    <div className="board-preview">
      <svg viewBox={`${minX} ${minY} ${vw} ${vh}`} preserveAspectRatio="xMidYMid meet">
        <defs>
          <pattern id="mini-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="var(--grid-minor)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={minX} y={minY} width={vw} height={vh} fill="url(#mini-grid)" />
        {liveEdges.map((e) => {
          const a = pos(e.a.kind, e.a.id);
          const b = pos(e.b.kind, e.b.id);
          if (!a || !b) return null;
          return <line key={e.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--edge)" strokeWidth="2" />;
        })}
        {liveWins.map((w) => (
          <rect
            key={w.id}
            x={w.x}
            y={w.y}
            width={w.width}
            height={Math.max(28, Math.min(140, w.blocks.length * 28))}
            rx="8"
            fill="var(--win-bg)"
            stroke="var(--win-border)"
            strokeWidth="2"
          />
        ))}
        {livePins.map((p) => (
          <circle key={p.id} cx={p.gx * 24} cy={p.gy * 24} r="5" fill="var(--pin)" />
        ))}
      </svg>
    </div>
  );
}
