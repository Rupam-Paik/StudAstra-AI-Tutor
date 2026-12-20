import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eraser,
  MousePointer2,
  PenLine,
  PenTool,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { HandwritingProfile } from '../types/handwriting';
import { loadHandwritingProfile, saveHandwritingProfile } from '../utils/storage';
import HandwrittenText from './HandwrittenText';
import HandwritingModal from './HandwritingModal';

export type BoardMarkerColor = 'default' | 'blue' | 'red' | 'green' | 'amber';
export type BoardHighlightColor = 'yellow' | 'red' | 'green';

export interface SmartboardTextItem {
  id: string;
  kind: 'heading' | 'text' | 'formula' | 'step' | 'example' | 'warning';
  text: string;
  color: BoardMarkerColor;
  highlight?: BoardHighlightColor;
}

export interface SmartboardFormulaBoxItem {
  id: string;
  kind: 'formulaBox';
  label: string;
  formula: string;
  terms: string[];
  highlight?: BoardHighlightColor;
}

export interface SmartboardDiagramItem {
  id: string;
  kind: 'diagram';
  title: string;
  layout: 'flow' | 'compare' | 'cycle';
  nodes: string[];
  highlight?: BoardHighlightColor;
}

export interface SmartboardSketchShape {
  type: 'line' | 'arrow' | 'rect' | 'circle' | 'ellipse' | 'curve' | 'label';
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  cx?: number;
  cy?: number;
  r?: number;
  rx?: number;
  ry?: number;
  w?: number;
  h?: number;
  text?: string;
  color?: BoardMarkerColor;
}

export interface SmartboardSketchItem {
  id: string;
  kind: 'sketch';
  title: string;
  shapes: SmartboardSketchShape[];
  highlight?: BoardHighlightColor;
}

export type SmartboardItem =
  | SmartboardTextItem
  | SmartboardFormulaBoxItem
  | SmartboardDiagramItem
  | SmartboardSketchItem;

export interface SmartboardPage {
  id: string;
  title: string;
  items: SmartboardItem[];
}

interface TeacherSmartboardProps {
  pages: SmartboardPage[];
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onNewBlankPage: () => void;
  laserTargetId: string | null;
  laserLabel: string;
  laserEnabled: boolean;
  onToggleLaser: () => void;
  isLive: boolean;
  isBengali: boolean;
  lessonTitle: string;
  onItemClick: (item: SmartboardItem) => void;
  onStartLive?: () => void;
}

type ToolMode = 'pointer' | 'pen' | 'eraser';

export default function TeacherSmartboard({
  pages,
  activePageIndex,
  onSelectPage,
  onNewBlankPage,
  laserTargetId,
  laserLabel,
  laserEnabled,
  onToggleLaser,
  isLive,
  isBengali,
  lessonTitle,
  onItemClick,
  onStartLive,
}: TeacherSmartboardProps) {
  const [boardTheme, setBoardTheme] = useState<'chalk' | 'white'>('chalk');
  const [tool, setTool] = useState<ToolMode>('pointer');
  const [inkColor, setInkColor] = useState('#fde047');
  const [laserCoords, setLaserCoords] = useState({ x: 0, y: 0, visible: false });
  const [hasInk, setHasInk] = useState(false);
  const [handwritingProfile, setHandwritingProfile] = useState<HandwritingProfile>(() =>
    loadHandwritingProfile(),
  );
  const [showHandwritingModal, setShowHandwritingModal] = useState(false);

  const handleSaveHandwriting = (next: HandwritingProfile) => {
    setHandwritingProfile(next);
    saveHandwritingProfile(next);
  };

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const isChalk = boardTheme === 'chalk';
  const currentPage = pages[Math.min(activePageIndex, Math.max(0, pages.length - 1))];
  const items = currentPage?.items ?? [];

  // Switch sensible default pen color when board theme changes
  const handleToggleTheme = () => {
    setBoardTheme((prev) => {
      const next = prev === 'chalk' ? 'white' : 'chalk';
      setInkColor(next === 'chalk' ? '#fde047' : '#2563eb');
      return next;
    });
  };

  // Position glowing red laser dot onto active board item
  const updateLaserPos = useCallback((targetId: string | null, shouldScroll = false) => {
    if (!targetId || !stageRef.current) {
      setLaserCoords((prev) => ({ ...prev, visible: false }));
      return;
    }
    const el = itemRefs.current[targetId];
    const container = stageRef.current;
    if (!el) {
      setLaserCoords((prev) => ({ ...prev, visible: false }));
      return;
    }
    const elRect = el.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const x = Math.max(18, Math.min(boxRect.width - 28, elRect.left - boxRect.left + Math.min(34, elRect.width * 0.14)));
    const y = elRect.top - boxRect.top + container.scrollTop + Math.min(28, elRect.height / 2);

    setLaserCoords({ x, y, visible: true });

    if (shouldScroll) {
      const topInBox = elRect.top - boxRect.top + container.scrollTop;
      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;
      if (topInBox < viewTop + 40 || topInBox + elRect.height > viewBottom - 40) {
        container.scrollTo({ top: Math.max(0, topInBox - 70), behavior: 'smooth' });
      }
    }
  }, []);

  useEffect(() => {
    if (!laserTargetId || !laserEnabled) {
      setLaserCoords((prev) => ({ ...prev, visible: false }));
      return;
    }
    const raf = requestAnimationFrame(() => updateLaserPos(laserTargetId, true));
    const onResize = () => updateLaserPos(laserTargetId, false);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, [laserTargetId, laserEnabled, items.length, activePageIndex, updateLaserPos]);

  // Auto-scroll gently to bottom as teacher writes fresh content live
  useEffect(() => {
    if (stageRef.current && items.length > 0) {
      stageRef.current.scrollTo({
        top: stageRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
  }, [items.length]);

  // Sync student canvas size to stage dimensions
  useEffect(() => {
    const syncCanvas = () => {
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      if (!canvas || !stage) return;
      const rect = stage.getBoundingClientRect();
      const targetW = Math.max(1, Math.floor(rect.width));
      const targetH = Math.max(1, Math.floor(Math.max(rect.height, stage.scrollHeight)));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        const snapshot = canvas.width > 0 && canvas.height > 0 ? canvas.toDataURL() : null;
        canvas.width = targetW;
        canvas.height = targetH;
        if (snapshot && hasInk) {
          const img = new Image();
          img.onload = () => {
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(img, 0, 0);
          };
          img.src = snapshot;
        }
      }
    };
    syncCanvas();
    const timer = window.setTimeout(syncCanvas, 200);
    window.addEventListener('resize', syncCanvas);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', syncCanvas);
    };
  }, [items.length, activePageIndex, hasInk]);

  const clearInk = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  // Clear ink cleanly when changing board pages
  useEffect(() => {
    clearInk();
  }, [activePageIndex]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pointer') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    lastPtRef.current = getCanvasPoint(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || tool === 'pointer') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !lastPtRef.current) return;

    const pt = getCanvasPoint(e);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = 22;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 3.2;
    }
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();

    lastPtRef.current = pt;
    if (tool === 'pen') setHasInk(true);
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPtRef.current = null;
  };

  const colorClassForText = (color: BoardMarkerColor) => {
    if (isChalk) {
      switch (color) {
        case 'blue':
          return 'text-sky-300';
        case 'red':
          return 'text-rose-300';
        case 'green':
          return 'text-emerald-300';
        case 'amber':
          return 'text-amber-300';
        default:
          return 'text-slate-100';
      }
    }
    switch (color) {
      case 'blue':
        return 'text-blue-800';
      case 'red':
        return 'text-red-700';
      case 'green':
        return 'text-emerald-800';
      case 'amber':
        return 'text-amber-800';
      default:
        return 'text-slate-900';
    }
  };

  const highlightClass = (hl?: BoardHighlightColor) => {
    if (!hl) return '';
    if (isChalk) {
      if (hl === 'red') return 'bg-rose-500/20 ring-1 ring-rose-400/50';
      if (hl === 'green') return 'bg-emerald-500/20 ring-1 ring-emerald-400/50';
      return 'bg-amber-400/20 ring-1 ring-amber-300/60';
    }
    if (hl === 'red') return 'bg-red-100/90 ring-1 ring-red-300';
    if (hl === 'green') return 'bg-emerald-100/90 ring-1 ring-emerald-300';
    return 'bg-amber-100/95 ring-1 ring-amber-300';
  };

  // Pre-compute step numbering on the active page
  let stepCounter = 0;

  const inkSwatches = isChalk
    ? ['#fde047', '#f8fafc', '#7dd3fc', '#fda4af']
    : ['#2563eb', '#dc2626', '#059669', '#0f172a'];

  return (
    <div className="flex flex-col">
      {/* Smartboard Toolbar (clean marker tray feel) */}
      <div className="px-3 sm:px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        {/* Left: Page switcher */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={activePageIndex <= 0}
            onClick={() => onSelectPage(activePageIndex - 1)}
            aria-label="Previous board page"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono font-medium text-slate-700 dark:text-slate-300 tabular-nums px-1">
            Page {activePageIndex + 1}/{Math.max(1, pages.length)}
          </span>
          <button
            type="button"
            disabled={activePageIndex >= pages.length - 1}
            onClick={() => onSelectPage(activePageIndex + 1)}
            aria-label="Next board page"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onNewBlankPage}
            title="Start a fresh blank board page"
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 cursor-pointer ml-1"
          >
            <Plus className="w-3 h-3" />
            <span className="hidden sm:inline">{isBengali ? 'নতুন বোর্ড' : 'New Page'}</span>
          </button>
        </div>

        {/* Center/Right: Drawing tools + Laser + Chalk/White toggle */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setTool('pointer')}
              title="Point & ask teacher"
              className={`p-1.5 rounded-md cursor-pointer ${
                tool === 'pointer'
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTool('pen')}
              title="Student rough pen"
              className={`p-1.5 rounded-md cursor-pointer ${
                tool === 'pen'
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <PenLine className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              title="Erase rough marks"
              className={`p-1.5 rounded-md cursor-pointer ${
                tool === 'eraser'
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
          </div>

          {tool === 'pen' && (
            <div className="flex items-center gap-1 px-1">
              {inkSwatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setInkColor(hex)}
                  aria-label={`Pen color ${hex}`}
                  className={`w-4 h-4 rounded-full border transition-transform cursor-pointer ${
                    inkColor === hex ? 'scale-125 border-blue-500 ring-1 ring-blue-400' : 'border-slate-400/60'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          )}

          {hasInk && (
            <button
              type="button"
              onClick={clearInk}
              title="Clear all student rough ink"
              className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleLaser}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-full border transition-colors cursor-pointer ${
              laserEnabled
                ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                laserEnabled ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]' : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>Laser</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHandwritingModal(true)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
              handwritingProfile.isCustom
                ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400'
            }`}
          >
            <PenTool className="w-3 h-3" />
            <span>{isBengali ? 'হাতের লেখা' : 'Handwriting'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleTheme}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>{isChalk ? 'Whiteboard' : 'Chalkboard'}</span>
          </button>
        </div>
      </div>

      {/* Main Live Smartboard Canvas Area */}
      <div
        ref={stageRef}
        className={`relative min-h-[460px] lg:min-h-[540px] max-h-[680px] overflow-y-auto px-5 sm:px-8 py-6 sm:py-8 border-b-[6px] ${
          isChalk
            ? 'board-surface-chalk text-slate-100 border-[#2d1e15]'
            : 'board-surface-light text-slate-900 border-slate-300'
        }`}
      >
        {/* Subtle wooden/aluminum marker ledge cue at top corner */}
        <div
          className={`flex items-center justify-between text-[11px] pb-3 mb-5 border-b ${
            isChalk ? 'border-white/15 text-emerald-200/80' : 'border-slate-300/80 text-slate-500'
          }`}
        >
          <span className="font-mono truncate pr-3">
            {currentPage?.title || lessonTitle}
          </span>
          <span className="shrink-0">
            {isLive
              ? isBengali
                ? 'টিউটর সরাসরি লিখছেন...'
                : 'Tutor writing live'
              : isBengali
              ? 'ক্লাসরুম স্মার্টবোর্ড'
              : 'Smartboard Ready'}
          </span>
        </div>

        {/* Glowing Red Laser Pointer Dot Overlay */}
        {laserEnabled && laserCoords.visible && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-30 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{
              transform: `translate(${laserCoords.x}px, ${laserCoords.y}px)`,
            }}
          >
            <div className="relative -translate-x-1/2 -translate-y-1/2 flex items-center gap-2">
              <span className="absolute -inset-3 rounded-full bg-red-500/30 blur-sm" />
              <span className="absolute -inset-1.5 rounded-full border border-red-400/80" />
              <span className="relative block w-3 h-3 rounded-full bg-red-500 shadow-[0_0_16px_5px_rgba(239,68,68,0.95)]" />
              {laserLabel && (
                <span className="whitespace-nowrap px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold shadow -translate-y-5 -translate-x-1">
                  {laserLabel}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Transparent HTML5 Student Freehand Pen Canvas */}
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className={`absolute inset-0 z-20 touch-none ${
            tool === 'pointer' ? 'pointer-events-none' : 'pointer-events-auto cursor-crosshair'
          }`}
        />

        {/* Board Content Layer */}
        {items.length === 0 ? (
          <div className="relative z-10 min-h-[340px] flex flex-col items-center justify-center text-center space-y-4 px-4">
            <div
              className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
                isChalk
                  ? 'border-white/20 bg-white/5 text-amber-300'
                  : 'border-slate-300 bg-white text-blue-700'
              }`}
            >
              <PenLine className="w-6 h-6" />
            </div>
            <div className="space-y-2 max-w-md">
              <h2 className={`font-display text-xl sm:text-2xl font-bold ${isChalk ? 'text-white' : 'text-slate-900'}`}>
                {lessonTitle}
              </h2>
              <p className={`text-sm leading-relaxed ${isChalk ? 'text-emerald-100/80' : 'text-slate-600'}`}>
                {isLive
                  ? isBengali
                    ? 'টিউটর এখনই এই বোর্ডে লিখে, ফর্মুলা বক্স ও ডায়াগ্রাম এঁকে পড়াতে শুরু করছেন...'
                    : 'Your tutor is picking up the marker and starting to write on this board...'
                  : isBengali
                  ? 'এটি তোমার আসল লাইভ স্মার্টবোর্ড! বাঁদিকের Start Live Class বাটনে চাপলেই টিউটর এখানে হাতে-কলমে লিখে, সূত্র বক্স করে, ডায়াগ্রাম এঁকে আর লাল লেজার পয়েন্টার নিয়ে সরাসরি পড়াবে।'
                  : 'This is your blank live classroom smartboard! Tap Start Live Class and your tutor will write step by step, box key formulas, draw diagrams, and guide a glowing red laser pointer while teaching aloud.'}
              </p>
            </div>
            {!isLive && onStartLive && (
              <button
                type="button"
                onClick={onStartLive}
                className="px-5 py-2.5 text-sm font-semibold rounded-full bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
              >
                {isBengali ? 'এখনই লাইভ ক্লাস শুরু করো' : 'Start Live Class on Board'}
              </button>
            )}
          </div>
        ) : (
          <div className="relative z-10 space-y-5 pb-12">
            {items.map((item) => {
              const isPointed = laserEnabled && laserTargetId === item.id;
              const activeRing = isPointed
                ? isChalk
                  ? 'ring-1 ring-rose-400/80 bg-rose-500/10'
                  : 'ring-1 ring-red-400 bg-red-50/70'
                : '';

              if (item.kind === 'heading') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left px-3 py-2 rounded-xl transition-all cursor-pointer ${highlightClass(
                      item.highlight,
                    )} ${activeRing}`}
                  >
                    <h2
                      className={`text-2xl sm:text-3xl font-bold tracking-tight pb-1.5 border-b-2 inline-block ${
                        isChalk
                          ? 'text-amber-300 border-amber-300/60'
                          : 'text-blue-900 border-blue-700/70'
                      }`}
                    >
                      <HandwrittenText
                        text={item.text}
                        profile={handwritingProfile}
                        isChalk={isChalk}
                        speedMultiplier={0.75}
                      />
                    </h2>
                  </button>
                );
              }

              if (item.kind === 'formulaBox') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left rounded-2xl border-2 px-5 py-4 space-y-3 transition-all cursor-pointer ${
                      isChalk
                        ? 'border-sky-300/75 bg-sky-950/45 hover:border-sky-300'
                        : 'border-blue-700/80 bg-blue-50/80 hover:border-blue-800'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <p
                      className={`text-xs font-semibold uppercase tracking-wide ${
                        isChalk ? 'text-sky-300' : 'text-blue-800'
                      }`}
                    >
                      {item.label}
                    </p>
                    <p
                      className={`text-2xl sm:text-3xl font-bold tracking-wide ${
                        isChalk ? 'text-white' : 'text-slate-950'
                      }`}
                    >
                      <HandwrittenText
                        text={item.formula}
                        profile={handwritingProfile}
                        isChalk={isChalk}
                        speedMultiplier={1.1}
                      />
                    </p>
                    {item.terms.length > 0 && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 border-t border-current/15">
                        {item.terms.map((t, idx) => (
                          <span
                            key={idx}
                            className={`text-xs sm:text-sm font-mono ${
                              isChalk ? 'text-emerald-200' : 'text-slate-700'
                            }`}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              }

              if (item.kind === 'diagram') {
                return (
                  <div
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') onItemClick(item);
                    }}
                    className={`board-write-in rounded-2xl border p-4 sm:p-5 space-y-3 transition-all cursor-pointer ${
                      isChalk
                        ? 'border-white/25 bg-white/[0.04] hover:border-amber-300/60'
                        : 'border-slate-300 bg-white/90 hover:border-blue-500'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <p
                      className={`text-xs font-semibold uppercase tracking-wide ${
                        isChalk ? 'text-amber-300' : 'text-blue-800'
                      }`}
                    >
                      {item.title}
                    </p>

                    {item.layout === 'compare' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {item.nodes.map((node, idx) => (
                          <div
                            key={idx}
                            className={`rounded-xl border px-3.5 py-3 text-sm font-medium leading-snug ${
                              isChalk
                                ? 'border-emerald-300/40 bg-emerald-950/50 text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-900'
                            }`}
                          >
                            {node}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        {item.nodes.map((node, idx) => (
                          <React.Fragment key={idx}>
                            <div
                              className={`rounded-xl border-2 px-3.5 py-2.5 text-sm font-semibold leading-snug max-w-[230px] ${
                                isChalk
                                  ? 'border-amber-300/65 bg-amber-400/10 text-white'
                                  : 'border-blue-700/65 bg-blue-50 text-slate-900'
                              }`}
                            >
                              {node}
                            </div>
                            {(idx < item.nodes.length - 1 || item.layout === 'cycle') && (
                              <ArrowRight
                                className={`w-4 h-4 shrink-0 ${
                                  isChalk ? 'text-amber-300' : 'text-blue-700'
                                } ${item.layout === 'cycle' && idx === item.nodes.length - 1 ? 'opacity-70' : ''}`}
                              />
                            )}
                          </React.Fragment>
                        ))}
                        {item.layout === 'cycle' && (
                          <span
                            className={`text-[11px] font-mono ${
                              isChalk ? 'text-emerald-200/80' : 'text-slate-600'
                            }`}
                          >
                            (repeat)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              if (item.kind === 'sketch') {
                const strokeFor = (c?: BoardMarkerColor) => {
                  if (isChalk) {
                    if (c === 'blue') return '#7dd3fc';
                    if (c === 'red') return '#fda4af';
                    if (c === 'green') return '#6ee7b7';
                    if (c === 'amber') return '#fcd34d';
                    return '#f8fafc';
                  }
                  if (c === 'blue') return '#1d4ed8';
                  if (c === 'red') return '#dc2626';
                  if (c === 'green') return '#047857';
                  if (c === 'amber') return '#b45309';
                  return '#0f172a';
                };
                const markerId = `arrow-${item.id}`;
                return (
                  <div
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') onItemClick(item);
                    }}
                    className={`board-write-in rounded-2xl border p-4 space-y-2.5 transition-all cursor-pointer ${
                      isChalk
                        ? 'border-amber-300/35 bg-slate-950/35 hover:border-amber-300/70'
                        : 'border-slate-300 bg-white hover:border-blue-500'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <p
                      className={`text-xs font-semibold uppercase tracking-wide ${
                        isChalk ? 'text-amber-300' : 'text-blue-800'
                      }`}
                    >
                      {item.title}
                    </p>
                    <svg
                      viewBox="0 0 400 240"
                      className="w-full max-w-[520px] h-auto rounded-lg"
                      role="img"
                      aria-label={item.title}
                    >
                      <defs>
                        <marker
                          id={markerId}
                          markerWidth="8"
                          markerHeight="8"
                          refX="7"
                          refY="4"
                          orient="auto"
                        >
                          <path
                            d="M0,0 L8,4 L0,8 Z"
                            fill={isChalk ? '#fcd34d' : '#1d4ed8'}
                          />
                        </marker>
                      </defs>
                      {item.shapes.map((s, idx) => {
                        const stroke = strokeFor(s.color);
                        const drawStyle = { animationDelay: `${idx * 170}ms` };
                        if (s.type === 'line') {
                          return (
                            <line
                              key={idx}
                              x1={s.x1 ?? 0}
                              y1={s.y1 ?? 0}
                              x2={s.x2 ?? 0}
                              y2={s.y2 ?? 0}
                              stroke={stroke}
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'arrow') {
                          return (
                            <line
                              key={idx}
                              x1={s.x1 ?? 0}
                              y1={s.y1 ?? 0}
                              x2={s.x2 ?? 0}
                              y2={s.y2 ?? 0}
                              stroke={stroke}
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              markerEnd={`url(#${markerId})`}
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'rect') {
                          return (
                            <rect
                              key={idx}
                              x={s.x1 ?? 0}
                              y={s.y1 ?? 0}
                              width={Math.max(4, s.w ?? 60)}
                              height={Math.max(4, s.h ?? 40)}
                              rx="6"
                              fill="none"
                              stroke={stroke}
                              strokeWidth="2.4"
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'circle') {
                          return (
                            <circle
                              key={idx}
                              cx={s.cx ?? s.x1 ?? 200}
                              cy={s.cy ?? s.y1 ?? 120}
                              r={Math.max(2, s.r ?? 24)}
                              fill="none"
                              stroke={stroke}
                              strokeWidth="2.4"
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'ellipse') {
                          return (
                            <ellipse
                              key={idx}
                              cx={s.cx ?? s.x1 ?? 200}
                              cy={s.cy ?? s.y1 ?? 120}
                              rx={Math.max(2, s.rx ?? 40)}
                              ry={Math.max(2, s.ry ?? 24)}
                              fill="none"
                              stroke={stroke}
                              strokeWidth="2.4"
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'curve') {
                          const x1 = s.x1 ?? 40;
                          const y1 = s.y1 ?? 200;
                          const cx = s.cx ?? 200;
                          const cy = s.cy ?? 40;
                          const x2 = s.x2 ?? 360;
                          const y2 = s.y2 ?? 200;
                          return (
                            <path
                              key={idx}
                              d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`}
                              fill="none"
                              stroke={stroke}
                              strokeWidth="2.6"
                              strokeLinecap="round"
                              className="sketch-stroke-draw"
                              style={drawStyle}
                            />
                          );
                        }
                        if (s.type === 'label' && s.text) {
                          return (
                            <text
                              key={idx}
                              x={s.x1 ?? s.cx ?? 20}
                              y={s.y1 ?? s.cy ?? 20}
                              fill={stroke}
                              fontSize="14"
                              fontWeight="600"
                              fontFamily={`"${handwritingProfile.englishFont}", "${handwritingProfile.bengaliFont}", sans-serif`}
                            >
                              {s.text}
                            </text>
                          );
                        }
                        return null;
                      })}
                    </svg>
                  </div>
                );
              }

              if (item.kind === 'step') {
                stepCounter += 1;
                const sNum = stepCounter;
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left px-3 py-2 rounded-xl flex items-start gap-3 transition-all cursor-pointer ${highlightClass(
                      item.highlight,
                    )} ${activeRing}`}
                  >
                    <span
                      className={`font-mono text-xs font-bold px-2 py-0.5 rounded mt-0.5 shrink-0 tabular-nums ${
                        isChalk ? 'bg-sky-400/20 text-sky-200' : 'bg-blue-100 text-blue-900'
                      }`}
                    >
                      {sNum}
                    </span>
                    <span className={`text-base sm:text-lg leading-relaxed font-medium ${colorClassForText(item.color)}`}>
                      <HandwrittenText
                        text={item.text}
                        profile={handwritingProfile}
                        isChalk={isChalk}
                      />
                    </span>
                  </button>
                );
              }

              if (item.kind === 'formula') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left px-4 py-2.5 rounded-xl text-lg sm:text-xl font-semibold transition-all cursor-pointer ${
                      isChalk
                        ? 'text-sky-300 bg-white/[0.04]'
                        : 'text-blue-900 bg-blue-50/70'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <HandwrittenText
                      text={item.text}
                      profile={handwritingProfile}
                      isChalk={isChalk}
                      speedMultiplier={1.05}
                    />
                  </button>
                );
              }

              if (item.kind === 'warning') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left px-4 py-3 rounded-xl border-l-4 text-sm sm:text-base font-semibold transition-all cursor-pointer ${
                      isChalk
                        ? 'border-rose-400 bg-rose-500/15 text-rose-200'
                        : 'border-red-600 bg-red-50 text-red-900'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <HandwrittenText
                      text={`${isBengali ? 'সাবধান / পরীক্ষার পয়েন্ট: ' : 'Exam Alert: '}${item.text}`}
                      profile={handwritingProfile}
                      isChalk={isChalk}
                    />
                  </button>
                );
              }

              if (item.kind === 'example') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    onClick={() => onItemClick(item)}
                    className={`board-write-in w-full text-left px-4 py-3 rounded-xl border-l-4 text-sm sm:text-base leading-relaxed transition-all cursor-pointer ${
                      isChalk
                        ? 'border-emerald-400 bg-emerald-500/10 text-emerald-100'
                        : 'border-emerald-600 bg-emerald-50/80 text-slate-800'
                    } ${highlightClass(item.highlight)} ${activeRing}`}
                  >
                    <HandwrittenText
                      text={`${isBengali ? 'উদাহরণ: ' : 'Example: '}${item.text}`}
                      profile={handwritingProfile}
                      isChalk={isChalk}
                    />
                  </button>
                );
              }

              return (
                <button
                  key={item.id}
                  type="button"
                  ref={(el) => {
                    itemRefs.current[item.id] = el;
                  }}
                  onClick={() => onItemClick(item)}
                  className={`board-write-in w-full text-left px-3 py-1.5 rounded-lg text-base sm:text-lg leading-relaxed transition-all cursor-pointer ${colorClassForText(
                    item.color,
                  )} ${highlightClass(item.highlight)} ${activeRing}`}
                >
                  <HandwrittenText
                    text={item.text}
                    profile={handwritingProfile}
                    isChalk={isChalk}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Quiet bottom helper line on board tray */}
      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
        <span>
          {handwritingProfile.isCustom
            ? isBengali
              ? `হাতের লেখা: ${handwritingProfile.name} (${handwritingProfile.bengaliFont} / ${handwritingProfile.englishFont})`
              : `Handwriting: ${handwritingProfile.name}`
            : isBengali
            ? 'মাউস দিয়ে লেখার দরকার নেই — কাগজে কলম দিয়ে লিখে ছবি তুলে "হাতের লেখা" বাটনে আপলোড করো!'
            : 'No mouse drawing needed — snap a photo of pen-on-paper writing in "Handwriting" above!'}
        </span>
        {tool !== 'pointer' && (
          <span className="font-medium text-blue-600 dark:text-blue-400">
            {tool === 'pen' ? (isBengali ? 'পেন চালু' : 'Pen active') : isBengali ? 'ইরেজার চালু' : 'Eraser active'}
          </span>
        )}
      </div>

      {showHandwritingModal && (
        <HandwritingModal
          profile={handwritingProfile}
          language={isBengali ? 'bn' : 'en'}
          onSaveProfile={handleSaveHandwriting}
          onClose={() => setShowHandwritingModal(false)}
        />
      )}
    </div>
  );
}
