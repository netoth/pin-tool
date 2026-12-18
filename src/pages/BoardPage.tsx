import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, MoreHorizontal, Pencil, Plus, Scissors, Share2, Pin as PinIcon, Trash2 } from 'lucide-react';
import type { Board, Edge, Endpoint, Pin, Win } from '../types';
import {
  DEFAULT_WINDOW_WIDTH,
  GRID,
  createPin,
  createWindow,
  db,
  deleteEdge,
  deleteNoteCascade,
  deletePinCascade,
  deleteWindowCascade,
  duplicateWindow,
  isBoardEmpty,
  savePinPosition,
  saveWindowPosition,
  toggleEdge,
  updateBoardTitle,
  updateWindowContent,
} from '../db';
import { BoardWindow } from '../components/BoardWindow';
import { ImageLightbox } from '../components/Blocks';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ShareDialog } from '../components/ShareDialog';
import { IconButton } from '../components/IconButton';
import { clamp, debounce } from '../lib/format';
import { toast } from '../lib/toast';
import { fill, messages, pluralize, useI18n } from '../i18n';

type Tool = 'select' | 'pin' | 'scissors';

const SUPPORTS_ZOOM = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('zoom', '1.2');

interface Point {
  x: number;
  y: number;
}

interface Anchor extends Point {
  nx: number;
  ny: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
}

const DEFAULT_WIN_HEIGHT = 110;
const PIN_SIZE = 30;
/** Keep a thread's start point away from a small zone around each corner. */
const ANCHOR_CORNER_MARGIN = 12;

/**
 * Point where the line from the centre toward `towards` leaves a box border,
 * with the outward normal of the crossed side. The anchor can slide along any
 * side, but never into the small zone around a corner.
 */
function edgeAnchor(box: Box, height: number, towards: Point): Anchor {
  const h = Math.max(1, height);
  const cx = box.x + box.width / 2;
  const cy = box.y + h / 2;
  const dx = towards.x - cx;
  const dy = towards.y - cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: cx, y: box.y, nx: 0, ny: -1 };
  }
  const halfW = box.width / 2;
  const halfH = h / 2;
  const tx = dx === 0 ? Infinity : halfW / Math.abs(dx);
  const ty = dy === 0 ? Infinity : halfH / Math.abs(dy);
  const marginX = Math.min(ANCHOR_CORNER_MARGIN, halfW * 0.45);
  const marginY = Math.min(ANCHOR_CORNER_MARGIN, halfH * 0.45);
  if (tx <= ty) {
    const y = cy + clamp(dy * tx, -halfH + marginY, halfH - marginY);
    return { x: cx + Math.sign(dx) * halfW, y, nx: Math.sign(dx), ny: 0 };
  }
  const x = cx + clamp(dx * ty, -halfW + marginX, halfW - marginX);
  return { x, y: cy + Math.sign(dy) * halfH, nx: 0, ny: Math.sign(dy) };
}

/** Connection anchor of a pin: starts at the pin centre, leaves like a window. */
function pinAnchor(pin: Pin, towards: Point): Anchor {
  const cx = pin.gx * GRID;
  const cy = pin.gy * GRID;
  const border = edgeAnchor(
    { x: cx - PIN_SIZE / 2, y: cy - PIN_SIZE / 2, width: PIN_SIZE },
    PIN_SIZE,
    towards,
  );
  return { x: cx, y: cy, nx: border.nx, ny: border.ny };
}

function direction(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  return len > 0.001 ? { x: dx / len, y: dy / len } : { x: 0, y: 0 };
}

/** Cubic Bézier that leaves each endpoint along its own normal. */
function curvePath(a: Anchor, b: Anchor): string {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const pull = Math.min(dist * 0.42, 300);
  return `M ${a.x} ${a.y} C ${a.x + a.nx * pull} ${a.y + a.ny * pull}, ${b.x + b.nx * pull} ${
    b.y + b.ny * pull
  }, ${b.x} ${b.y}`;
}

interface ConnectState {
  from: Endpoint;
  x: number;
  y: number;
}

type Gesture =
  | {
      mode: 'pan';
      pointerId: number;
      startX: number;
      startY: number;
      panX: number;
      panY: number;
      moved: boolean;
      panning: boolean;
    }
  | { mode: 'pinch'; startDist: number; startScale: number; worldMid: { x: number; y: number }; ids: [number, number] }
  | null;

export function BoardPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { m } = useI18n();
  const viewportRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const boardMenuRef = useRef<HTMLDivElement>(null);
  const winListRef = useRef<HTMLDivElement>(null);
  const dragGhostRef = useRef<HTMLDivElement>(null);
  const [dragWinId, setDragWinId] = useState<string | null>(null);
  const [dragOverWinId, setDragOverWinId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<{ id: string; label: string; top: number; left: number; width: number; height: number } | null>(null);

  const [board, setBoard] = useState<Board | null>(null);
  const [title, setTitle] = useState('');
  const [wins, setWins] = useState<Win[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [scale, setScale] = useState(1);
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmWin, setConfirmWin] = useState<Win | null>(null);
  const [lightboxImageId, setLightboxImageId] = useState<string | null>(null);
  const [confirmBoard, setConfirmBoard] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [connect, setConnect] = useState<ConnectState | null>(null);
  const [freshWins, setFreshWins] = useState<Set<string>>(() => new Set());
  const [movingPin, setMovingPin] = useState<string | null>(null);
  const [stack, setStack] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [winHeights, setWinHeights] = useState<Record<string, number>>({});

  // Everything about a window that can change how tall it renders. Positions
  // are excluded so dragging does not remeasure on every pointer move.
  const heightKey = useMemo(
    () =>
      wins
        .map((w) => `${w.id}|${w.collapsed}|${w.width}|${w.title}|${JSON.stringify(w.blocks)}`)
        .join('\n'),
    [wins],
  );

  const winsRef = useRef(wins);
  const pinsRef = useRef(pins);
  const panRef = useRef(pan);
  const scaleRef = useRef(scale);
  const toolRef = useRef(tool);
  const titleRef = useRef(title);
  winsRef.current = wins;
  pinsRef.current = pins;
  panRef.current = pan;
  scaleRef.current = scale;
  toolRef.current = tool;
  titleRef.current = title;

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<Gesture>(null);
  const pendingSaves = useRef(new Map<string, { timer: number; win: Win }>());
  const bootRef = useRef(false);

  const saveTitle = useRef(debounce((boardId: string, value: string) => {
    // A titleless board with no objects is a draft; it is removed on leave.
    if (isBoardEmpty(value, winsRef.current, pinsRef.current)) return;
    updateBoardTitle(boardId, value).catch(() => toast(messages().board.saveTitleError, 'error'));
  }, 400));

  const saveView = useRef(
    debounce((boardId: string, p: { x: number; y: number }, s: number) => {
      try {
        localStorage.setItem(`pt:view:${boardId}`, JSON.stringify({ ...p, scale: s }));
      } catch {
        /* ignore */
      }
    }, 300),
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      const loaded = await db.notes.get(id);
      if (!alive) return;
      if (!loaded || loaded.deletedAt || loaded.kind !== 'board') {
        navigate('/', { replace: true });
        return;
      }
      const [w, p, e] = await Promise.all([
        db.windows.where('boardId').equals(id).toArray(),
        db.pins.where('boardId').equals(id).toArray(),
        db.edges.where('boardId').equals(id).toArray(),
      ]);
      if (!alive) return;
      const liveWins = w.filter((x) => !x.deletedAt);
      const liveIds = new Set(liveWins.map((x) => x.id));
      let savedOrder: string[] = [];
      try {
        const raw = localStorage.getItem(`pt:stack:${id}`);
        const parsed = raw ? (JSON.parse(raw) as unknown) : null;
        if (Array.isArray(parsed)) {
          savedOrder = parsed.filter((x): x is string => typeof x === 'string' && liveIds.has(x));
        }
      } catch {
        /* ignore */
      }
      const rest = [...liveWins]
        .sort((a, b) => a.updatedAt - b.updatedAt)
        .map((x) => x.id)
        .filter((x) => !savedOrder.includes(x));
      setBoard(loaded);
      setTitle(loaded.title);
      setWins(liveWins);
      setStack([...new Set([...savedOrder, ...rest])]);
      setPins(p.filter((x) => !x.deletedAt));
      setEdges(e.filter((x) => !x.deletedAt));
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [id, navigate]);

  // center view once the board is mounted
  useEffect(() => {
    if (!ready || bootRef.current) return;
    bootRef.current = true;
    const el = viewportRef.current;
    if (!el) return;
    try {
      const raw = localStorage.getItem(`pt:view:${id}`);
      if (raw) {
        const saved = JSON.parse(raw) as { x: number; y: number; scale: number };
        if (typeof saved.x === 'number' && typeof saved.y === 'number' && typeof saved.scale === 'number') {
          setPan({ x: saved.x, y: saved.y });
          setScale(saved.scale);
          return;
        }
      }
    } catch {
      /* ignore */
    }
    setPan({ x: Math.round(el.clientWidth / 2), y: Math.round(el.clientHeight / 2) });
  }, [ready, id]);

  // Window height depends on its content, so measure rendered windows to find
  // where a connection can actually leave their borders.
  useLayoutEffect(() => {
    if (!ready) return;
    const root = worldRef.current;
    if (!root) return;

    const measure = () => {
      const currentScale = scaleRef.current || 1;
      const next: Record<string, number> = {};
      for (const el of root.querySelectorAll<HTMLElement>('.win')) {
        const node = el.dataset.node;
        if (!node?.startsWith('w:')) continue;
        const height = el.getBoundingClientRect().height / currentScale;
        if (height > 0) next[node.slice(2)] = Math.round(height * 10) / 10;
      }
      setWinHeights((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((key) => Math.abs((prev[key] ?? -1) - next[key]) < 0.5)
        ) {
          return prev;
        }
        return next;
      });
    };

    measure();

    // Images finish loading after the first paint and change the height
    // without touching window data, so observe the rendered boxes as well.
    const observer = new ResizeObserver(measure);
    for (const el of root.querySelectorAll('.win')) observer.observe(el);

    return () => observer.disconnect();
  }, [ready, heightKey, editing, scale]);

  useEffect(() => {
    if (!ready) return;
    saveView.current(id, pan, scale);
  }, [pan, scale, ready, id]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(`pt:stack:${id}`, JSON.stringify(stack));
    } catch {
      /* ignore */
    }
  }, [stack, ready, id]);

  useEffect(() => {
    if (!boardMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!boardMenuRef.current?.contains(e.target as Node)) setBoardMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [boardMenuOpen]);

  useEffect(() => {
    if (!ready) return;
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const wx = (e.clientX - rect.left - panRef.current.x) / scaleRef.current;
      const wy = (e.clientY - rect.top - panRef.current.y) / scaleRef.current;
      const next = Math.round(clamp(scaleRef.current * Math.exp(-e.deltaY * 0.0012), 0.35, 2.2) * 100) / 100;
      setScale(next);
      setPan({ x: e.clientX - rect.left - wx * next, y: e.clientY - rect.top - wy * next });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxImageId) {
          setLightboxImageId(null);
          return;
        }
        setTool('select');
        setSelected(null);
        setEditing(null);
        setConnect(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImageId]);

  useEffect(() => {
    return () => {
      saveTitle.current.cancel();
      if (board) {
        if (isBoardEmpty(titleRef.current, winsRef.current, pinsRef.current)) {
          deleteNoteCascade(board.id).catch(() => undefined);
        } else {
          updateBoardTitle(board.id, titleRef.current).catch(() => undefined);
        }
      }
      for (const [winId, { win }] of pendingSaves.current) {
        updateWindowContent(winId, { title: win.title, blocks: win.blocks, collapsed: win.collapsed }).catch(() => undefined);
      }
      pendingSaves.current.clear();
    };
  }, [board]);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - panRef.current.x) / scaleRef.current,
      y: (clientY - rect.top - panRef.current.y) / scaleRef.current,
    };
  };

  const scheduleWindowSave = (winId: string, win: Win) => {
    const current = pendingSaves.current.get(winId);
    if (current) window.clearTimeout(current.timer);
    const timer = window.setTimeout(() => {
      pendingSaves.current.delete(winId);
      updateWindowContent(winId, { title: win.title, blocks: win.blocks, collapsed: win.collapsed }).catch(() =>
        toast(messages().board.saveWindowError, 'error'),
      );
    }, 450);
    pendingSaves.current.set(winId, { timer, win });
  };

  const patchWin = (winId: string, patch: Partial<Pick<Win, 'title' | 'blocks' | 'collapsed'>>) => {
    const current = winsRef.current.find((w) => w.id === winId);
    if (!current) return;
    const next = { ...current, ...patch };
    setWins((prev) => prev.map((w) => (w.id === winId ? next : w)));
    scheduleWindowSave(winId, next);
  };

  const moveWinInList = (dragId: string, targetId: string, after: boolean) => {
    if (dragId === targetId) return;
    setWins((prev) => {
      const from = prev.findIndex((w) => w.id === dragId);
      const target = prev.findIndex((w) => w.id === targetId);
      if (from < 0 || target < 0) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      let insertAt = next.findIndex((w) => w.id === targetId);
      if (insertAt < 0) return prev;
      if (after) insertAt += 1;
      if (insertAt === from) return prev;
      next.splice(insertAt, 0, item);

      // FLIP animation for smoother reorder.
      requestAnimationFrame(() => {
        const list = winListRef.current;
        if (!list) return;
        const items = Array.from(list.querySelectorAll<HTMLElement>('[data-win-item]'));
        for (const el of items) {
          const idAttr = el.dataset.winItem;
          if (!idAttr || idAttr === dragId) continue;
          const prevTop = (el as any).__ptTop as number | undefined;
          const nextTop = el.getBoundingClientRect().top;
          (el as any).__ptTop = nextTop;
          if (prevTop === undefined) continue;
          const dy = prevTop - nextTop;
          if (Math.abs(dy) < 1) continue;
          el.getAnimations().forEach((a) => a.cancel());
          el.animate(
            [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
            { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
          );
        }
      });
      return next;
    });
  };

  const startWinListDrag = (e: React.PointerEvent, winId: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const list = winListRef.current;
    const row = (e.currentTarget as HTMLElement).closest('[data-win-item]') as HTMLElement | null;
    if (!list || !row) return;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const offsetY = e.clientY - rowRect.top;
    const startScroll = list.scrollTop;
    const label = winsRef.current.find((w) => w.id === winId)?.title.trim() || m.window.defaultTitle;

    // Store initial tops for FLIP.
    for (const el of Array.from(list.querySelectorAll<HTMLElement>('[data-win-item]'))) {
      (el as any).__ptTop = el.getBoundingClientRect().top;
    }

    setDragWinId(winId);
    setDragOverWinId(winId);
    setDragGhost({
      id: winId,
      label,
      top: rowRect.top - listRect.top + startScroll,
      left: 0,
      width: rowRect.width,
      height: rowRect.height,
    });

    let lastTarget: string | null = null;
    let lastAfter = false;
    const onMove = (ev: PointerEvent) => {
      const lr = list.getBoundingClientRect();
      const y = ev.clientY - lr.top + list.scrollTop - offsetY;
      const maxY = Math.max(0, list.scrollHeight - rowRect.height);
      const clamped = Math.max(0, Math.min(maxY, y));
      if (dragGhostRef.current) {
        dragGhostRef.current.style.transform = `translateY(${clamped}px)`;
      }

      const items = Array.from(list.querySelectorAll<HTMLElement>('[data-win-item]'));
      let targetId: string | null = null;
      let after = false;
      for (const item of items) {
        const idAttr = item.dataset.winItem;
        if (!idAttr || idAttr === winId) continue;
        const rect = item.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (ev.clientY < mid) {
          targetId = idAttr;
          after = false;
          break;
        }
        targetId = idAttr;
        after = true;
      }
      if (!targetId || (targetId === lastTarget && after === lastAfter)) return;
      lastTarget = targetId;
      lastAfter = after;
      setDragOverWinId(targetId);
      moveWinInList(winId, targetId, after);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragWinId(null);
      setDragOverWinId(null);
      setDragGhost(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
  };

  /* ---------------------------- pointer pan / zoom --------------------------- */

  const beginCanvasGesture = (e: React.PointerEvent, panning: boolean) => {
    const el = viewportRef.current;
    if (!el) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 1) {
      gestureRef.current = {
        mode: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
        moved: false,
        panning,
      };
    } else if (pointers.current.size === 2) {
      const pts = [...pointers.current.values()];
      const a = pts[0];
      const b = pts[1];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gestureRef.current = {
        mode: 'pinch',
        startDist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        startScale: scaleRef.current,
        worldMid: toWorld(mid.x, mid.y),
        ids: [...pointers.current.keys()] as [number, number],
      };
    }
  };

  // Right button moves the board even if the press starts over a window or a
  // pin. Capturing before those objects receive the event keeps them untouched.
  const onCanvasPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 2) return;
    if (pointers.current.size > 0) return;
    e.preventDefault();
    e.stopPropagation();
    beginCanvasGesture(e, true);
  };

  const onCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // Left button pans only from empty canvas: interactive objects stop the
    // event before it gets here. Right button is handled above in capture.
    beginCanvasGesture(e, true);
  };

  const onCanvasPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;
    if (!g) return;

    if (g.mode === 'pan' && pointers.current.size === 1) {
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true;
      if (g.panning) setPan({ x: g.panX + dx, y: g.panY + dy });
      return;
    }

    if (g.mode === 'pinch' && pointers.current.size >= 2) {
      const pts = [...pointers.current.values()];
      const a = pts[0];
      const b = pts[1];
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const next = Math.round(clamp(g.startScale * (dist / g.startDist), 0.35, 2.2) * 100) / 100;
      setScale(next);
      setPan({ x: mid.x - rect.left - g.worldMid.x * next, y: mid.y - rect.top - g.worldMid.y * next });
    }
  };

  const onCanvasPointerUp = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    const g = gestureRef.current;
    if (!g) return;

    if (g.mode === 'pan' && g.pointerId === e.pointerId) {
      if (!g.moved && !g.panning) {
        if (toolRef.current === 'pin') {
          const world = toWorld(e.clientX, e.clientY);
          const gx = Math.round(world.x / GRID);
          const gy = Math.round(world.y / GRID);
          createPin(id, gx, gy).then((pin) => {
            if (pin) {
              setPins((prev) => [...prev, pin]);
              toast(m.board.pinPlaced);
            }
          });
        } else if (toolRef.current === 'select') {
          setSelected(null);
          setEditing(null);
        }
      }
      gestureRef.current = null;
      return;
    }

    if (g.mode === 'pinch') {
      if (pointers.current.size === 1) {
        const [pointerId, pos] = [...pointers.current.entries()][0];
        gestureRef.current = {
          mode: 'pan',
          pointerId,
          startX: pos.x,
          startY: pos.y,
          panX: panRef.current.x,
          panY: panRef.current.y,
          moved: true,
          panning: true,
        };
      } else if (pointers.current.size === 0) {
        gestureRef.current = null;
      }
    }
  };

  /* ------------------------------- window drag ------------------------------ */

  const onBarDown = (e: React.PointerEvent, win: Win) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, wx: win.x, wy: win.y };
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / scaleRef.current;
      const dy = (ev.clientY - start.y) / scaleRef.current;
      const nx = Math.round((start.wx + dx) / GRID) * GRID;
      const ny = Math.round((start.wy + dy) / GRID) * GRID;
      setWins((prev) => prev.map((w) => (w.id === win.id ? { ...w, x: nx, y: ny } : w)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const current = winsRef.current.find((w) => w.id === win.id);
      if (current) saveWindowPosition(current, current.x, current.y).catch(() => toast(m.board.saveError, 'error'));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  /* ------------------------------ connections ------------------------------- */

  const heightOf = (win: Win) => winHeights[win.id] ?? (win.collapsed ? 26 : DEFAULT_WIN_HEIGHT);

  /** Anchor of an endpoint when the connection heads toward `towards`. */
  const connectAnchor = (endpoint: Endpoint, towards: Point): Anchor | null => {
    if (endpoint.kind === 'window') {
      const win = wins.find((w) => w.id === endpoint.id);
      if (!win) return null;
      return edgeAnchor(win, heightOf(win), towards);
    }
    const pin = pins.find((p) => p.id === endpoint.id);
    if (!pin) return null;
    return pinAnchor(pin, towards);
  };

  const beginConnectDrag = (from: Endpoint, clientX: number, clientY: number) => {
    const origin = toWorld(clientX, clientY);
    if (!connectAnchor(from, origin)) return;
    setConnect({ from, x: origin.x, y: origin.y });

    const move = (ev: PointerEvent) => {
      const world = toWorld(ev.clientX, ev.clientY);
      setConnect({ from, x: world.x, y: world.y });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setConnect(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const targetEl = el?.closest('[data-node]') as HTMLElement | null;
      const node = targetEl?.dataset.node;
      if (!node) return;
      const [kind, targetId] = node.split(':');
      if (!targetId) return;
      const target: Endpoint = { kind: kind === 'w' ? 'window' : 'pin', id: targetId };
      if (target.kind === from.kind && target.id === from.id) return;
      toggleEdge(id, from, target)
        .then(async (result) => {
          if (result === 'ignored') return;
          const next = await db.edges.where('boardId').equals(id).toArray();
          setEdges(next.filter((x) => !x.deletedAt));
          toast(result === 'added' ? m.board.connectionCreated : m.board.connectionRemoved);
        })
        .catch(() => toast(m.board.connectionError, 'error'));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  const startConnect = (from: Endpoint, e: React.PointerEvent) => {
    if (toolRef.current === 'scissors') return;
    e.stopPropagation();
    beginConnectDrag(from, e.clientX, e.clientY);
  };

  /* -------------------------------- pin drag -------------------------------- */

  const beginPinDrag = (pin: Pin, startX: number, startY: number) => {
    const startWorld = toWorld(startX, startY);
    const offsetX = startWorld.x - pin.gx * GRID;
    const offsetY = startWorld.y - pin.gy * GRID;
    let lastGx = pin.gx;
    let lastGy = pin.gy;
    setMovingPin(pin.id);

    const move = (ev: PointerEvent) => {
      const world = toWorld(ev.clientX, ev.clientY);
      const gx = Math.round((world.x - offsetX) / GRID);
      const gy = Math.round((world.y - offsetY) / GRID);
      if (gx === lastGx && gy === lastGy) return;
      lastGx = gx;
      lastGy = gy;
      setPins((prev) => prev.map((p) => (p.id === pin.id ? { ...p, gx, gy } : p)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setMovingPin(null);
      if (lastGx !== pin.gx || lastGy !== pin.gy) {
        savePinPosition(pin, lastGx, lastGy).catch(() => toast(m.board.pinMoveError, 'error'));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('pointercancel', up, { once: true });
  };

  const onPinPointerDown = (e: React.PointerEvent, pin: Pin) => {
    e.stopPropagation();
    if (toolRef.current === 'scissors') return;

    // Mouse: left button draws a line, Shift+left moves the pin.
    // Right button is reserved for moving the board (handled in capture phase).
    if (e.pointerType === 'mouse') {
      if (e.button === 0) {
        if (e.shiftKey) {
          e.preventDefault();
          beginPinDrag(pin, e.clientX, e.clientY);
        } else {
          beginConnectDrag({ kind: 'pin', id: pin.id }, e.clientX, e.clientY);
        }
      }
      return;
    }

    // Touch/pen: hold to move, drag right away to draw a line.
    let lastX = e.clientX;
    let lastY = e.clientY;
    let activated = false;
    let connecting = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    const timer = window.setTimeout(() => {
      activated = true;
      cleanup();
      navigator.vibrate?.(12);
      beginPinDrag(pin, lastX, lastY);
    }, 420);
    const onMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (activated || connecting) return;
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 8) {
        connecting = true;
        cleanup();
        beginConnectDrag({ kind: 'pin', id: pin.id }, ev.clientX, ev.clientY);
      }
    };
    const onUp = () => cleanup();

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
  };

  const cutPin = (pin: Pin) => {
    deletePinCascade(id, pin.id)
      .then(() => {
        setPins((prev) => prev.filter((p) => p.id !== pin.id));
        setEdges((prev) =>
          prev.filter((e) => !(e.a.kind === 'pin' && e.a.id === pin.id) && !(e.b.kind === 'pin' && e.b.id === pin.id)),
        );
        toast(m.board.pinDeleted);
      })
      .catch(() => toast(m.board.pinDeleteError, 'error'));
  };

  const cutEdge = (edge: Edge) => {
    deleteEdge(edge.id)
      .then(() => {
        setEdges((prev) => prev.filter((e) => e.id !== edge.id));
        toast(m.board.connectionDeleted);
      })
      .catch(() => toast(m.board.connectionDeleteError, 'error'));
  };

  /* -------------------------------- actions --------------------------------- */

  const raiseWin = (winId: string) => {
    setStack((prev) => {
      if (prev[prev.length - 1] === winId) return prev;
      return [...prev.filter((x) => x !== winId), winId];
    });
    setSelected(winId);
    setEditing((prev) => (prev === winId ? prev : null));
  };

  const addWindow = async () => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const center = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const win = await createWindow(id, center.x - DEFAULT_WINDOW_WIDTH / 2, center.y - 80);
    setWins((prev) => [...prev, win]);
    setStack((prev) => [...prev, win.id]);
    setSelected(win.id);
    setEditing(win.id);
    setTool('select');
  };

  const duplicateWin = async (win: Win) => {
    const copy = await duplicateWindow(id, win.id);
    if (copy) {
      setWins((prev) => [...prev, copy]);
      setStack((prev) => [...prev, copy.id]);
      setSelected(copy.id);
      setEditing(null);
      setFreshWins((prev) => new Set(prev).add(copy.id));
      toast(m.board.windowDuplicated);
    }
  };

  const touchWin = (winId: string) => {
    setFreshWins((prev) => {
      if (!prev.has(winId)) return prev;
      const next = new Set(prev);
      next.delete(winId);
      return next;
    });
  };

  const removeWin = async () => {
    if (!confirmWin) return;
    const win = confirmWin;
    await deleteWindowCascade(id, win.id);
    setWins((prev) => prev.filter((w) => w.id !== win.id));
    setStack((prev) => prev.filter((x) => x !== win.id));
    setEdges((prev) =>
      prev.filter((e) => !(e.a.kind === 'window' && e.a.id === win.id) && !(e.b.kind === 'window' && e.b.id === win.id)),
    );
    setConfirmWin(null);
    setSelected(null);
    setEditing(null);
    toast(m.board.windowDeleted);
  };

  const removeBoard = async () => {
    await deleteNoteCascade(id);
    navigate('/', { replace: true });
    toast(m.board.boardDeleted);
  };

  /* --------------------------------- render --------------------------------- */

  const edgeShapes = useMemo(() => {
    const winMap = new Map(wins.map((w) => [w.id, w]));
    const pinMap = new Map(pins.map((p) => [p.id, p]));
    const heightOf = (win: Win) => winHeights[win.id] ?? (win.collapsed ? 26 : DEFAULT_WIN_HEIGHT);
    const centerOf = (endpoint: Endpoint): Point | null => {
      if (endpoint.kind === 'window') {
        const w = winMap.get(endpoint.id);
        return w ? { x: w.x + w.width / 2, y: w.y + heightOf(w) / 2 } : null;
      }
      const p = pinMap.get(endpoint.id);
      return p ? { x: p.gx * GRID, y: p.gy * GRID } : null;
    };
    const anchorOf = (endpoint: Endpoint, towards: Point): Anchor | null => {
      if (endpoint.kind === 'window') {
        const w = winMap.get(endpoint.id);
        return w ? edgeAnchor(w, heightOf(w), towards) : null;
      }
      const p = pinMap.get(endpoint.id);
      return p ? pinAnchor(p, towards) : null;
    };
    return edges
      .map((edge) => {
        const centerA = centerOf(edge.a);
        const centerB = centerOf(edge.b);
        if (!centerA || !centerB) return null;
        const a = anchorOf(edge.a, centerB);
        const b = anchorOf(edge.b, centerA);
        if (!a || !b) return null;
        return { edge, path: curvePath(a, b) };
      })
      .filter((x): x is { edge: Edge; path: string } => Boolean(x));
  }, [edges, wins, pins, winHeights]);

  // Windows are painted in DOM order, so the last entry in `stack` is on top.
  const orderedWins = useMemo(() => {
    const byId = new Map(wins.map((w) => [w.id, w]));
    const seen = new Set<string>();
    const result: Win[] = [];
    for (const winId of stack) {
      const win = byId.get(winId);
      if (win) {
        result.push(win);
        seen.add(winId);
      }
    }
    for (const win of wins) {
      if (!seen.has(win.id)) result.push(win);
    }
    return result;
  }, [wins, stack]);

  const gridSize = GRID * scale;
  const gridStyle: React.CSSProperties = {
    backgroundImage:
      'linear-gradient(to right, var(--grid-minor) 1px, transparent 1px), linear-gradient(to bottom, var(--grid-minor) 1px, transparent 1px), linear-gradient(to right, var(--grid-major) 1px, transparent 1px), linear-gradient(to bottom, var(--grid-major) 1px, transparent 1px)',
    backgroundSize: `${gridSize}px ${gridSize}px, ${gridSize}px ${gridSize}px, ${gridSize * 5}px ${gridSize * 5}px, ${gridSize * 5}px ${gridSize * 5}px`,
    backgroundPosition: `${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px, ${pan.x}px ${pan.y}px`,
  };

  if (!board) {
    return <div className="page page-loading">{m.board.loading}</div>;
  }

  const selectedWin = wins.find((w) => w.id === selected) ?? null;

  return (
    <div className={`board-page tool-${tool}`}>
      <header className="topbar board-topbar">
        <button className="icon-btn" onClick={() => navigate('/')} aria-label={m.common.back} title={m.common.back}>
          <ArrowLeft size={19} />
        </button>
        <input
          className="board-title-input"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            saveTitle.current(id, e.target.value);
          }}
          placeholder={m.board.titlePlaceholder}
          aria-label={m.board.titleLabel}
        />
        <div className="topbar-actions">
          <div className="board-menu-wrap" ref={boardMenuRef}>
            <button
              className={`icon-btn ${boardMenuOpen ? 'is-active' : ''}`}
              title={m.board.menu}
              aria-label={m.board.menu}
              aria-expanded={boardMenuOpen}
              onClick={() => setBoardMenuOpen((v) => !v)}
            >
              <MoreHorizontal size={19} />
            </button>
            {boardMenuOpen && (
              <div className="board-menu">
                <div className="board-menu-head">
                  <strong>{title.trim() || m.common.untitled}</strong>
                  <span className="board-menu-meta">
                    {wins.length} {pluralize(wins.length, 'window')} · {pins.length}{' '}
                    {pluralize(pins.length, 'pin')} · {edges.length} {pluralize(edges.length, 'edge')}
                  </span>
                  <span className="muted small">{m.board.menuDescription}</span>
                </div>
                <div className="board-menu-actions">
                  <button
                    className="board-menu-item"
                    onClick={() => {
                      setBoardMenuOpen(false);
                      setShareOpen(true);
                    }}
                  >
                    <Share2 size={16} strokeWidth={1.7} />
                    <span>{m.common.share}</span>
                  </button>
                  <button
                    className="board-menu-item is-danger"
                    onClick={() => {
                      setBoardMenuOpen(false);
                      setConfirmBoard(true);
                    }}
                  >
                    <Trash2 size={16} strokeWidth={1.7} />
                    <span>{m.common.delete}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="board-stage">
        <div
          className="board-viewport"
          ref={viewportRef}
          style={gridStyle}
          onPointerDownCapture={onCanvasPointerDownCapture}
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onCanvasPointerMove}
          onPointerUp={onCanvasPointerUp}
          onPointerCancel={onCanvasPointerUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div
            className="world"
            ref={worldRef}
            style={{ transform: `translate(${Math.round(pan.x)}px, ${Math.round(pan.y)}px)` }}
          >
            <div
              className="world-scale"
              style={SUPPORTS_ZOOM ? { zoom: scale } : { transform: `scale(${scale})`, transformOrigin: '0 0' }}
            >
              <svg className="edge-layer" width="1" height="1" aria-hidden="true">
                {edgeShapes.map(({ edge, path }) => (
                  <g key={edge.id}>
                    <path d={path} className="edge-line" />
                    {tool === 'scissors' && (
                      <path
                        d={path}
                        className="edge-hit"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          cutEdge(edge);
                        }}
                      />
                    )}
                  </g>
                ))}
                {connect && (() => {
                  const start = connectAnchor(connect.from, { x: connect.x, y: connect.y });
                  if (!start) return null;
                  const end: Anchor = { x: connect.x, y: connect.y, nx: 0, ny: 0 };
                  const back = direction(end, start);
                  end.nx = back.x;
                  end.ny = back.y;
                  return <path d={curvePath(start, end)} className="edge-line edge-temp" />;
                })()}
              </svg>

              {orderedWins.map((win) => (
                <BoardWindow
                  key={win.id}
                  win={win}
                  selected={selected === win.id}
                  editing={editing === win.id}
                  highlighted={freshWins.has(win.id)}
                  onRaise={() => raiseWin(win.id)}
                  onBarDown={onBarDown}
                  onDotDown={(e, w) => startConnect({ kind: 'window', id: w.id }, e)}
                  onTouch={() => touchWin(win.id)}
                  onSelect={() => {
                    setSelected(win.id);
                    setEditing(null);
                  }}
                  onDone={() => setEditing(null)}
                  onImageClick={setLightboxImageId}
                  onPatch={(patch) => patchWin(win.id, patch)}
                  onToggleCollapse={() => patchWin(win.id, { collapsed: !win.collapsed })}
                />
              ))}

              {pins.map((pin) => (
                <button
                  key={pin.id}
                  className={`board-pin ${tool === 'scissors' ? 'is-cuttable' : ''} ${
                    movingPin === pin.id ? 'is-moving' : ''
                  }`}
                  style={{ left: pin.gx * GRID - 15, top: pin.gy * GRID - 15 }}
                  data-node={`p:${pin.id}`}
                  title={tool === 'scissors' ? m.board.deletePin : m.board.pinTooltip}
                  aria-label={m.board.pin}
                  onPointerDown={(e) => onPinPointerDown(e, pin)}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (tool === 'scissors') cutPin(pin);
                  }}
                >
                  <PinIcon size={17} strokeWidth={1.9} />
                </button>
              ))}
            </div>
          </div>

          {wins.length === 0 && pins.length === 0 && (
            <div className="board-empty">
              <p>{m.board.emptyTitle}</p>
              <p className="muted small">{m.board.emptyHint}</p>
            </div>
          )}

          {tool !== 'select' && (
            <div className="board-hint">
              {tool === 'pin' ? m.board.toolPinHint : m.board.toolCutHint}
            </div>
          )}
        </div>

        <div className="board-windows-panel" onPointerDown={(e) => e.stopPropagation()}>
          <div className="board-windows-panel-head">
            <span>{m.board.windowsList}</span>
            <span className="board-windows-count">{wins.length}</span>
          </div>
          <div className={`board-windows-list${dragWinId ? ' is-dragging' : ''}`} role="list" aria-label={m.board.windowsList} ref={winListRef}>
            {dragGhost && (
              <div
                ref={dragGhostRef}
                className="board-window-ghost"
                style={{ width: dragGhost.width, height: dragGhost.height, transform: `translateY(${dragGhost.top}px)` }}
                aria-hidden="true"
              >
                <span className="board-window-item-dot" />
                <span className="board-window-item-title">{dragGhost.label}</span>
              </div>
            )}
            {wins.length === 0 ? (
              <div className="board-windows-empty">{m.board.noWindows}</div>
            ) : (
              wins.map((win) => {
                const label = win.title.trim() || m.window.defaultTitle;
                const active = selected === win.id || editing === win.id;
                const dragging = dragWinId === win.id;
                const over = dragOverWinId === win.id && dragWinId !== null && dragWinId !== win.id;
                return (
                  <div
                    key={win.id}
                    role="listitem"
                    data-win-item={win.id}
                    className={`board-window-item${active ? ' is-active' : ''}${dragging ? ' is-dragging' : ''}${over ? ' is-over' : ''}`}
                    title={label}
                  >
                    <button
                      type="button"
                      className="board-window-item-main"
                      onClick={() => {
                        setSelected(win.id);
                        setEditing(null);
                        setPan((p) => {
                          const el = viewportRef.current;
                          if (!el) return p;
                          const rect = el.getBoundingClientRect();
                          const h = heightOf(win);
                          const targetX = rect.width / 2 - (win.x + win.width / 2) * scaleRef.current;
                          const targetY = rect.height / 2 - (win.y + h / 2) * scaleRef.current;
                          return { x: Math.round(targetX), y: Math.round(targetY) };
                        });
                      }}
                    >
                      <span
                        className="board-window-dot-handle"
                        role="button"
                        aria-label={m.board.dragWindow}
                        title={m.board.dragWindow}
                        onPointerDown={(e) => startWinListDrag(e, win.id)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="board-window-item-dot" aria-hidden="true" />
                      </span>
                      <span className="board-window-item-title">{label}</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="board-tools" onPointerDown={(e) => e.stopPropagation()}>
          <div className="board-tools-group">
            <IconButton icon={Plus} label={m.board.createWindow} size="lg" onClick={addWindow} />
            <IconButton
              icon={PinIcon}
              label={m.board.placePin}
              active={tool === 'pin'}
              onClick={() => setTool((t) => (t === 'pin' ? 'select' : 'pin'))}
            />
            <IconButton
              icon={Scissors}
              label={m.board.scissors}
              active={tool === 'scissors'}
              onClick={() => setTool((t) => (t === 'scissors' ? 'select' : 'scissors'))}
            />
          </div>
          {selectedWin && (
            <div className="board-tools-group board-tools-actions">
              <IconButton
                icon={Pencil}
                label={m.common.edit}
                onClick={() => {
                  setSelected(selectedWin.id);
                  setEditing(selectedWin.id);
                  if (selectedWin.collapsed) patchWin(selectedWin.id, { collapsed: false });
                }}
              />
              <IconButton icon={Copy} label={m.common.duplicate} onClick={() => duplicateWin(selectedWin)} />
              <IconButton icon={Trash2} label={m.common.delete} danger onClick={() => setConfirmWin(selectedWin)} />
            </div>
          )}
        </div>
      </div>

      {lightboxImageId && (
        <ImageLightbox imageId={lightboxImageId} onClose={() => setLightboxImageId(null)} />
      )}

      <ConfirmDialog
        open={Boolean(confirmWin)}
        title={m.board.deleteWindowTitle}
        message={
          confirmWin
            ? fill(m.board.deleteWindowMessage, { title: confirmWin.title || m.window.defaultTitle })
            : ''
        }
        onConfirm={removeWin}
        onCancel={() => setConfirmWin(null)}
      />
      <ConfirmDialog
        open={confirmBoard}
        title={m.board.deleteBoardTitle}
        message={fill(m.board.deleteBoardMessage, { title: title || m.common.untitled })}
        onConfirm={removeBoard}
        onCancel={() => setConfirmBoard(false)}
      />
      <ShareDialog open={shareOpen} note={board ? { ...board, title } : null} onClose={() => setShareOpen(false)} />
    </div>
  );
}
