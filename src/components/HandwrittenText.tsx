import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { HandwritingProfile } from '../types/handwriting';

function splitGraphemes(text: string): string[] {
  if (!text) return [];
  try {
    const Segmenter = (Intl as any).Segmenter;
    if (Segmenter) {
      const seg = new Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(seg.segment(text), (part: any) => part.segment as string);
    }
  } catch {
    // Fallback below
  }
  return Array.from(text);
}

export function handwritingStyleFor(profile: HandwritingProfile): React.CSSProperties {
  return {
    fontFamily: `"${profile.englishFont}", "${profile.bengaliFont}", "Noto Sans Bengali", cursive, sans-serif`,
    fontWeight: profile.strokeWeight,
    letterSpacing: `${profile.letterSpacingEm}em`,
    wordSpacing: `${profile.wordSpacingEm}em`,
    transform: `skewX(${-profile.slantDeg}deg)`,
    transformOrigin: 'left bottom',
    display: 'inline-block',
    fontSize: `${Math.round(profile.fontScale * 100)}%`,
  };
}

interface HandwrittenTextProps {
  text: string;
  profile: HandwritingProfile;
  isChalk?: boolean;
  instant?: boolean;
  className?: string;
  speedMultiplier?: number;
  replayKey?: number;
  onComplete?: () => void;
}

export default function HandwrittenText({
  text,
  profile,
  isChalk = true,
  instant = false,
  className = '',
  speedMultiplier = 1,
  replayKey = 0,
  onComplete,
}: HandwrittenTextProps) {
  const graphemes = useMemo(() => splitGraphemes(text), [text]);
  const [visibleCount, setVisibleCount] = useState<number>(() => (instant ? graphemes.length : 0));
  const doneRef = useRef(false);

  useEffect(() => {
    if (instant) {
      setVisibleCount(graphemes.length);
      return;
    }
    setVisibleCount(0);
    doneRef.current = false;
    if (graphemes.length === 0) return;

    let idx = 0;
    let timer = 0;

    const step = () => {
      idx += 1;
      setVisibleCount(idx);
      if (idx >= graphemes.length) {
        if (!doneRef.current) {
          doneRef.current = true;
          onComplete?.();
        }
        return;
      }
      const ch = graphemes[idx - 1];
      const base = Math.max(14, profile.writeSpeedMs * speedMultiplier);
      // Human pen cadence: slight pause at punctuation & spaces, tiny organic variation
      let delay = base + ((idx * 7) % 9);
      if (/[।.!?]/.test(ch)) delay = base * 5.2;
      else if (/[,;:—–]/.test(ch)) delay = base * 2.8;
      else if (ch === ' ') delay = base * 1.15;
      else if (ch === '\n') delay = base * 4.0;
      timer = window.setTimeout(step, delay);
    };

    timer = window.setTimeout(step, 40);
    return () => {
      window.clearTimeout(timer);
    };
  }, [graphemes, instant, profile.writeSpeedMs, speedMultiplier, replayKey, onComplete]);

  const isWriting = visibleCount < graphemes.length;
  const shown = graphemes.slice(0, visibleCount).join('');

  return (
    <span className={className} style={handwritingStyleFor(profile)}>
      <span className="whitespace-pre-wrap">{shown}</span>
      {isWriting && (
        <span
          aria-hidden="true"
          className={`inline-block align-baseline ml-0.5 w-[2.5px] h-[1.05em] rounded-full animate-pulse ${
            isChalk
              ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.95)]'
              : 'bg-blue-600 shadow-[0_0_6px_rgba(37,99,235,0.75)]'
          }`}
          style={{
            transform: `translateY(${((visibleCount % 3) - 1) * profile.wobblePx * 0.45}px)`,
          }}
        />
      )}
    </span>
  );
}
