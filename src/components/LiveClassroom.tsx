import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  FileText,
  ImagePlus,
  ListChecks,
  Loader2,
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  Send,
  Video,
} from 'lucide-react';
import type { Lesson } from '../types/lesson';
import type { StrictClassSession } from '../types/bookClass';
import {
  computeRmsLevel,
  downsampleFloat32,
  floatTo16BitPCMBase64,
  Pcm24kPlayer,
} from '../utils/liveAudio';
import { compressImageIfNeeded } from '../utils/imageCompress';
import TeacherSmartboard, {
  type SmartboardItem,
  type SmartboardPage,
} from './TeacherSmartboard';

interface LiveCaption {
  id: string;
  role: 'student' | 'teacher';
  text: string;
}

interface BoardTarget {
  id: string;
  sectionIndex: number;
  text: string;
  kind: 'title' | 'formula' | 'point' | 'example';
}

interface LaserCoords {
  x: number;
  y: number;
  visible: boolean;
}

type LiveStatus = 'idle' | 'connecting' | 'live' | 'error';

interface LiveClassroomProps {
  lesson: Lesson;
  teacherVoice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  isGeneratingMasterNotes: boolean;
  strictSession?: StrictClassSession | null;
  parentMode?: { pendingSummary: string; studentName: string } | null;
  onStrictClassCompleted?: (vivaScore: number, feedback: string, session: StrictClassSession) => void;
  onExitParentMode?: () => void;
  onOpenNotes: () => void;
  onOpenPractice: () => void;
}

export default function LiveClassroom({
  lesson,
  teacherVoice,
  isGeneratingMasterNotes,
  strictSession = null,
  parentMode = null,
  onStrictClassCompleted,
  onExitParentMode,
  onOpenNotes,
  onOpenPractice,
}: LiveClassroomProps) {
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isTeacherSpeaking, setIsTeacherSpeaking] = useState(false);
  const [studentSpeaking, setStudentSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micLevelUi, setMicLevelUi] = useState(0);
  const [micSuspended, setMicSuspended] = useState(false);
  const [micUnavailable, setMicUnavailable] = useState(false);
  const [teachingPace, setTeachingPace] = useState<'slow' | 'normal'>('slow');
  const [micMode, setMicMode] = useState<'auto' | 'hold'>('auto');
  const [isHoldingTalk, setIsHoldingTalk] = useState(false);
  const [activeSubtab, setActiveSubtab] = useState<'board' | 'concepts' | 'outline' | 'transcript' | 'video' | 'pdf'>('board');
  const [vivaUnlocked, setVivaUnlocked] = useState(false);
  const [vivaResult, setVivaResult] = useState<{ score: number; feedback: string } | null>(null);
  const [tabSwitches, setTabSwitches] = useState(0);
  const [focusWarning, setFocusWarning] = useState<string | null>(null);
  const [captions, setCaptions] = useState<LiveCaption[]>([]);
  const [currentTeacherLine, setCurrentTeacherLine] = useState('');
  const [currentStudentLine, setCurrentStudentLine] = useState('');
  const [quickText, setQuickText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);

  // Exhaustive book concept checklist (loaded via /api/books/concept-pack in strict book classes)
  const [conceptPack, setConceptPack] = useState<
    Array<{
      id: string;
      title: string;
      detail: string;
      formulaOrTerm?: string;
      kind: string;
      done?: boolean;
    }>
  >([]);
  const [loadingConceptPack, setLoadingConceptPack] = useState(false);

  // Live Laser Pointer & Multi-Page Teacher Smartboard state
  const [laserTargetId, setLaserTargetId] = useState<string | null>(null);
  const [laserLabel, setLaserLabel] = useState('');
  const [laserCoords, setLaserCoords] = useState<LaserCoords>({ x: 0, y: 0, visible: false });
  const [laserEnabled, setLaserEnabled] = useState(true);
  const [boardPages, setBoardPages] = useState<SmartboardPage[]>(() => [
    { id: 'page-1', title: lesson.title, items: [] },
  ]);
  const [activePageIndex, setActivePageIndex] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const manualStopRef = useRef(false);
  const playerRef = useRef<Pcm24kPlayer | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const conceptPackSentRef = useRef(false);
  const mutedRef = useRef(false);
  const statusRef = useRef<LiveStatus>('idle');
  const micLevelRef = useRef(0);
  const teacherSpeakingRef = useRef(false);
  const micModeRef = useRef<'auto' | 'hold'>('auto');
  const holdingTalkRef = useRef(false);
  const lastLoudVoiceAtRef = useRef(0);
  const loudStreakRef = useRef(0);
  const teacherBufferRef = useRef('');
  const studentBufferRef = useRef('');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const targetRefs = useRef<Record<string, HTMLElement | null>>({});

  mutedRef.current = isMuted;
  statusRef.current = status;
  teacherSpeakingRef.current = isTeacherSpeaking;
  micModeRef.current = micMode;
  holdingTalkRef.current = isHoldingTalk;

  const isBengali = lesson.language === 'bn' || lesson.language === 'banglish';

  // Deterministic board target map sent to the live Gemini tutor
  const boardTargets = useMemo<BoardTarget[]>(() => {
    const list: BoardTarget[] = [];
    lesson.noteSections.forEach((sec, sIdx) => {
      list.push({ id: `sec-${sIdx}-title`, sectionIndex: sIdx, text: sec.heading, kind: 'title' });
      sec.formulasOrRules.forEach((f, fIdx) => {
        list.push({ id: `sec-${sIdx}-f${fIdx}`, sectionIndex: sIdx, text: f, kind: 'formula' });
      });
      sec.detailedPoints.slice(0, 5).forEach((p, pIdx) => {
        list.push({ id: `sec-${sIdx}-p${pIdx}`, sectionIndex: sIdx, text: p, kind: 'point' });
      });
      if (sec.example) {
        list.push({
          id: `sec-${sIdx}-ex`,
          sectionIndex: sIdx,
          text: sec.example.slice(0, 120),
          kind: 'example',
        });
      }
    });
    return list;
  }, [lesson.noteSections]);

  // Smoothly position the glowing red laser dot over the active smartboard target element
  const updateLaserPosition = useCallback((targetId: string | null, shouldScroll = false) => {
    if (!targetId || !boardContainerRef.current) {
      setLaserCoords((prev) => ({ ...prev, visible: false }));
      return;
    }
    const el = targetRefs.current[targetId];
    const container = boardContainerRef.current;
    if (!el) return;

    const elRect = el.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const x = Math.max(12, Math.min(boxRect.width - 18, elRect.left - boxRect.left + Math.min(28, elRect.width * 0.12)));
    const y = elRect.top - boxRect.top + container.scrollTop + elRect.height / 2;

    setLaserCoords({ x, y, visible: true });

    if (shouldScroll) {
      const targetTopInContainer = elRect.top - boxRect.top + container.scrollTop;
      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;
      if (targetTopInContainer < viewTop + 36 || targetTopInContainer > viewBottom - 70) {
        container.scrollTo({ top: Math.max(0, targetTopInContainer - 80), behavior: 'smooth' });
      }
    }
  }, []);

  useEffect(() => {
    if (!laserTargetId || !laserEnabled || activeSubtab !== 'outline') {
      setLaserCoords((prev) => ({ ...prev, visible: false }));
      return;
    }
    const id = requestAnimationFrame(() => updateLaserPosition(laserTargetId, true));
    const onResize = () => updateLaserPosition(laserTargetId, false);
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('resize', onResize);
    };
  }, [laserTargetId, laserEnabled, activeSubtab, updateLaserPosition]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [captions.length, currentTeacherLine]);

  useEffect(() => {
    if (status !== 'live') {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [status]);

  useEffect(() => {
    if (status !== 'live') {
      setAudioLevel(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      const outLvl = playerRef.current?.getOutputLevel() ?? 0;
      const inLvl = mutedRef.current ? 0 : micLevelRef.current;
      const combined = Math.max(outLvl, inLvl);
      setAudioLevel((prev) => prev * 0.72 + combined * 0.28);
      setMicLevelUi((prev) => prev * 0.65 + inLvl * 0.35);
      setStudentSpeaking(!mutedRef.current && inLvl > 0.12);
      setMicSuspended(inputCtxRef.current?.state === 'suspended');
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [status]);

  const flushTeacherLine = useCallback(() => {
    const text = teacherBufferRef.current.trim();
    if (text) {
      setCaptions((prev) => [...prev, { id: `t-${Date.now()}-${Math.random()}`, role: 'teacher', text }]);
      teacherBufferRef.current = '';
      setCurrentTeacherLine('');
    }
  }, []);

  const flushStudentLine = useCallback(() => {
    const text = studentBufferRef.current.trim();
    if (text) {
      setCaptions((prev) => [...prev, { id: `s-${Date.now()}-${Math.random()}`, role: 'student', text }]);
      studentBufferRef.current = '';
      setCurrentStudentLine('');
    }
  }, []);

  const stopLiveClass = useCallback((isManual = true) => {
    manualStopRef.current = isManual;
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore close race
      }
      wsRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // Ignore
      }
      silentGainRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (playerRef.current) {
      playerRef.current.close();
      playerRef.current = null;
    }
    flushStudentLine();
    flushTeacherLine();
    micLevelRef.current = 0;
    conceptPackSentRef.current = false;
    setMicLevelUi(0);
    setMicSuspended(false);
    setIsTeacherSpeaking(false);
    setStudentSpeaking(false);
    setAudioLevel(0);
    setIsMuted(false);
    statusRef.current = 'idle';
    setStatus('idle');
  }, [flushStudentLine, flushTeacherLine]);

  // Reset smartboard pages cleanly when switching lessons or modes
  useEffect(() => {
    setBoardPages([{ id: `page-${lesson.id}`, title: lesson.title, items: [] }]);
    setActivePageIndex(0);
    setLaserTargetId(null);
    setLaserLabel('');
    setCaptions([]);
    setVivaUnlocked(false);
    setVivaResult(null);
    setTabSwitches(0);
    setFocusWarning(null);
    setConceptPack([]);
    conceptPackSentRef.current = false;
    return () => {
      stopLiveClass();
    };
  }, [lesson.id, lesson.title, strictSession?.subtopic.id, parentMode?.pendingSummary, stopLiveClass]);

  // Auto-load exhaustive line-by-line book concept checklist when entering a strict book class
  useEffect(() => {
    if (!strictSession) {
      setConceptPack([]);
      return;
    }
    let cancelled = false;
    setLoadingConceptPack(true);
    fetch('/api/books/concept-pack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookTitle: strictSession.bookTitle,
        author: strictSession.author,
        chapterTitle: strictSession.chapterTitle,
        subtopicTitle: strictSession.subtopic.title,
        keyConcepts: strictSession.subtopic.keyConcepts,
        formulasFocus: strictSession.subtopic.formulasFocus,
        language: lesson.language,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          concepts?: Array<{
            id: string;
            title: string;
            detail: string;
            formulaOrTerm?: string;
            kind: string;
          }>;
        };
      })
      .then((data) => {
        if (cancelled || !data?.concepts?.length) return;
        setConceptPack(data.concepts.map((c) => ({ ...c, done: false })));
      })
      .catch(() => {
        // Fallback silently to initial outline
      })
      .finally(() => {
        if (!cancelled) setLoadingConceptPack(false);
      });
    return () => {
      cancelled = true;
    };
  }, [strictSession, lesson.language]);

  // Push full exhaustive concept checklist straight into the live tutor session once ready
  useEffect(() => {
    if (
      status !== 'live' ||
      conceptPack.length === 0 ||
      conceptPackSentRef.current ||
      wsRef.current?.readyState !== WebSocket.OPEN
    ) {
      return;
    }
    conceptPackSentRef.current = true;
    const checklistText = conceptPack
      .map(
        (c, i) =>
          `${i + 1}. [${c.kind.toUpperCase()}] ${c.title}: ${c.detail}${
            c.formulaOrTerm ? ` (${c.formulaOrTerm})` : ''
          }`,
      )
      .join('\n');
    wsRef.current.send(
      JSON.stringify({
        type: 'context_update',
        text: `COMPLETE TEXTBOOK CONCEPT CHECKLIST — Teach EVERY single one of these items in order on the smartboard (using writeOnBoard, drawFormulaBox, drawDiagram, drawSketch) before starting the final viva:\n${checklistText}`,
      }),
    );
  }, [status, conceptPack]);

  // Strict Focus Lock: browser tab-close warning + tab-switch detection
  useEffect(() => {
    if (!strictSession || vivaUnlocked || status !== 'live') return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    const handleVisibility = () => {
      if (document.hidden) {
        setTabSwitches((c) => c + 1);
      } else {
        setFocusWarning(
          isBengali
            ? 'মনোযোগ সরে গিয়েছিল! অন্য ট্যাবে না গিয়ে ক্লাস ও লাইভ ভাইভা শেষ করো।'
            : 'Distraction detected! Please stay in this tab until the class and viva test finish.',
        );
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isBengali, status, strictSession, vivaUnlocked]);

  const buildFullNotesContext = () => {
    if (lesson.masterNotesMarkdown && lesson.masterNotesMarkdown.trim().length > 200) {
      return lesson.masterNotesMarkdown.slice(0, 12000);
    }
    const parts: string[] = [lesson.overview];
    lesson.noteSections.forEach((sec, idx) => {
      parts.push(
        `\n${idx + 1}. ${sec.heading}\n${sec.summary}\n${sec.detailedPoints.join(' ')}\n${
          sec.formulasOrRules.length ? `Formulas: ${sec.formulasOrRules.join('; ')}` : ''
        }\n${sec.example ? `Example: ${sec.example}` : ''}`,
      );
    });
    return parts.join('\n').slice(0, 12000);
  };

  const startLiveClass = useCallback(
    async (startingSubtopic?: string) => {
      stopLiveClass(false);
      manualStopRef.current = false;
      setErrorMsg(null);
      setMicUnavailable(false);
      statusRef.current = 'connecting';
      setStatus('connecting');
      setActiveSubtab('board');
      setLaserEnabled(true);
      teacherBufferRef.current = '';
      studentBufferRef.current = '';
      setCurrentTeacherLine('');
      setCurrentStudentLine('');

      try {
        // Unlock speaker audio SYNCHRONOUSLY inside the user's Start click gesture
        // so browsers never block the AI tutor's voice playback.
        const player = new Pcm24kPlayer((speaking) => {
          setIsTeacherSpeaking(speaking);
        });
        player.unlock();
        playerRef.current = player;

        // Create & resume input AudioContext SYNCHRONOUSLY if supported.
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        let inputCtx: AudioContext | null = null;
        if (AudioCtx) {
          try {
            inputCtx = new AudioCtx();
            inputCtxRef.current = inputCtx;
            if (inputCtx.state === 'suspended') {
              inputCtx.resume().catch(() => {});
            }
          } catch {
            inputCtx = null;
            inputCtxRef.current = null;
          }
        }

        // Soft mic acquisition: if the laptop has no mic, permission is denied, or
        // the embedded iframe blocks microphone capture, STILL start the live class
        // in Listen + Smartboard + Typed/Photo Doubt mode instead of failing hard.
        let stream: MediaStream | null = null;
        if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
            micStreamRef.current = stream;
          } catch {
            stream = null;
            micStreamRef.current = null;
            setMicUnavailable(true);
          }
        } else {
          setMicUnavailable(true);
        }

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/api/live-tutor`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (pingTimerRef.current !== null) {
            window.clearInterval(pingTimerRef.current);
          }
          pingTimerRef.current = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'ping' }));
              } catch {
                // Ignore transient send error
              }
            }
          }, 20000);

          if (strictSession && !document.fullscreenElement) {
            document.documentElement.requestFullscreen?.().catch(() => {});
          }
          const richConceptContext =
            conceptPack.length > 0
              ? `\n\nCOMPLETE TEXTBOOK CONCEPT CHECKLIST (${conceptPack.length} items — teach ALL of them one by one!):\n${conceptPack
                  .map(
                    (c, idx) =>
                      `${idx + 1}. [${c.kind}] ${c.title}: ${c.detail}${
                        c.formulaOrTerm ? ` (${c.formulaOrTerm})` : ''
                      }`,
                  )
                  .join('\n')}`
              : '';
          conceptPackSentRef.current = conceptPack.length > 0;

          ws.send(
            JSON.stringify({
              type: 'init',
              lessonTitle: parentMode
                ? 'Parent Homework Report'
                : strictSession
                ? `${strictSession.bookTitle} — ${strictSession.subtopic.title}`
                : lesson.title,
              subject: lesson.subject,
              language: lesson.language,
              voice: teacherVoice,
              overview: lesson.overview,
              fullNotesContext: strictSession
                ? `Book: ${strictSession.bookTitle} by ${strictSession.author}\nChapter: ${strictSession.chapterTitle}\nSubtopic: ${strictSession.subtopic.title}\nKey concepts to teach line-by-line: ${strictSession.subtopic.keyConcepts.join(', ')}\nFormulas & derivations to cover: ${strictSession.subtopic.formulasFocus.join(', ')}\nTarget deep session: ${strictSession.targetMinutes} minutes.${richConceptContext}`
                : buildFullNotesContext(),
              currentSubtopic: strictSession?.subtopic.title || startingSubtopic,
              boardTargets,
              strictMode: Boolean(strictSession),
              bookTitle: strictSession?.bookTitle,
              chapterTitle: strictSession?.chapterTitle,
              targetMinutes: strictSession?.targetMinutes,
              parentMode: Boolean(parentMode),
              pendingHwSummary: parentMode?.pendingSummary,
              studentName: parentMode?.studentName,
              teachingPace,
              isDoubtBatch: Boolean(lesson.isDoubtBatch),
            }),
          );
        };

        ws.onmessage = (event) => {
          let msg: any;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }

          if (msg.type === 'pong') {
            return;
          }

          if (msg.type === 'ready') {
            statusRef.current = 'live';
            setStatus('live');

            if (stream && AudioCtx) {
              try {
                const activeInputCtx = inputCtxRef.current ?? new AudioCtx();
                inputCtxRef.current = activeInputCtx;
                if (activeInputCtx.state === 'suspended') {
                  activeInputCtx.resume().catch(() => {});
                }
                const source = activeInputCtx.createMediaStreamSource(stream);
                const processor = activeInputCtx.createScriptProcessor(2048, 1, 1);
                // Silent gain node keeps ScriptProcessor running WITHOUT echoing mic back to speakers
                const silentGain = activeInputCtx.createGain();
                silentGain.gain.value = 0;
                processorRef.current = processor;
                silentGainRef.current = silentGain;

                processor.onaudioprocess = (e) => {
                  if (ws.readyState !== WebSocket.OPEN || mutedRef.current || statusRef.current !== 'live') {
                    micLevelRef.current = 0;
                    loudStreakRef.current = 0;
                    return;
                  }
                  try {
                    const raw = e.inputBuffer.getChannelData(0);
                    const lvl = computeRmsLevel(raw);
                    micLevelRef.current = lvl;

                    // Bulletproof Push-to-Talk mode: send audio ONLY while the student holds the Talk button
                    if (micModeRef.current === 'hold') {
                      if (!holdingTalkRef.current) {
                        loudStreakRef.current = 0;
                        return;
                      }
                    } else {
                      // Auto Smart Listen with Acoustic Echo Shield + RMS Noise Gate:
                      // Stops laptop speaker echo, fan noise & breathing from triggering phantom "হ্যাঁ হ্যাঁ" replies!
                      const nowMs = Date.now();
                      const teacherTalking = teacherSpeakingRef.current;
                      if (teacherTalking) {
                        // Require 3 consecutive clearly-loud frames to barge in over speaker echo
                        if (lvl >= 0.11) {
                          loudStreakRef.current += 1;
                        } else {
                          loudStreakRef.current = 0;
                        }
                        if (loudStreakRef.current < 3) {
                          return;
                        }
                        lastLoudVoiceAtRef.current = nowMs;
                      } else {
                        // Quiet room noise gate (0.025 RMS) with 450ms trailing hangover so word endings never clip
                        if (lvl >= 0.025) {
                          lastLoudVoiceAtRef.current = nowMs;
                        } else if (nowMs - lastLoudVoiceAtRef.current > 450) {
                          return;
                        }
                      }
                    }

                    const downsampled = downsampleFloat32(raw, activeInputCtx.sampleRate, 16000);
                    const b64 = floatTo16BitPCMBase64(downsampled);
                    ws.send(JSON.stringify({ type: 'audio', data: b64 }));
                  } catch {
                    // Ignore transient mic frame errors
                  }
                };

                source.connect(processor);
                processor.connect(silentGain);
                silentGain.connect(activeInputCtx.destination);
              } catch {
                setMicUnavailable(true);
              }
            }
          } else if (msg.type === 'audio' && msg.data) {
            playerRef.current?.enqueueBase64Pcm(msg.data);
          } else if (msg.type === 'input_transcript' && msg.text) {
            playerRef.current?.flush();
            flushTeacherLine();
            studentBufferRef.current += msg.text;
            setCurrentStudentLine(studentBufferRef.current);
          } else if (msg.type === 'output_transcript' && msg.text) {
            flushStudentLine();
            teacherBufferRef.current += msg.text;
            setCurrentTeacherLine(teacherBufferRef.current);
          } else if (msg.type === 'board_item' && msg.item) {
            const newItem = msg.item as SmartboardItem;
            setActiveSubtab('board');
            setBoardPages((prev) => {
              const safe = prev.length > 0 ? prev : [{ id: 'page-1', title: lesson.title, items: [] }];
              const lastIdx = safe.length - 1;
              const next = safe.map((p, idx) =>
                idx === lastIdx ? { ...p, items: [...p.items, newItem] } : p,
              );
              setActivePageIndex(lastIdx);
              return next;
            });
            setLaserTargetId(newItem.id);
            setLaserLabel(
              newItem.kind === 'formulaBox'
                ? isBengali
                  ? 'মূল সূত্র'
                  : 'Key formula'
                : newItem.kind === 'diagram'
                ? isBengali
                  ? 'ডায়াগ্রাম'
                  : 'Diagram'
                : newItem.kind === 'sketch'
                ? isBengali
                  ? 'স্কেচ চিত্র'
                  : 'Sketch'
                : newItem.kind === 'warning'
                ? isBengali
                  ? 'পরীক্ষার ফাঁদ'
                  : 'Exam trap'
                : isBengali
                ? 'এখানে দেখো'
                : 'Writing now',
            );
          } else if (msg.type === 'board_highlight' && msg.targetId) {
            const targetId = String(msg.targetId);
            const hlColor = ['yellow', 'red', 'green'].includes(msg.color) ? msg.color : 'yellow';
            setBoardPages((prev) =>
              prev.map((page) => ({
                ...page,
                items: page.items.map((it) =>
                  it.id === targetId ? { ...it, highlight: hlColor } : it,
                ),
              })),
            );
            setLaserTargetId(targetId);
            setLaserLabel(isBengali ? 'খুব গুরুত্বপূর্ণ' : 'Highlighted');
          } else if (msg.type === 'board_clear') {
            const topicTitle = typeof msg.topicTitle === 'string' && msg.topicTitle.trim()
              ? msg.topicTitle.trim()
              : lesson.title;
            const headingId = typeof msg.headingId === 'string' ? msg.headingId : `b-${Date.now()}`;
            setActiveSubtab('board');
            setBoardPages((prev) => {
              const nextPage: SmartboardPage = {
                id: `page-${Date.now()}`,
                title: topicTitle,
                items: [{ id: headingId, kind: 'heading', text: topicTitle, color: 'blue' }],
              };
              const updated = prev.length === 1 && prev[0].items.length === 0 ? [nextPage] : [...prev, nextPage];
              setActivePageIndex(updated.length - 1);
              return updated;
            });
            setLaserTargetId(headingId);
            setLaserLabel(isBengali ? 'নতুন টপিক' : 'New board');
          } else if (msg.type === 'laser' && msg.targetId) {
            const targetId = String(msg.targetId);
            setLaserTargetId(targetId);
            setLaserLabel(msg.label ? String(msg.label) : '');
            if (targetId.startsWith('sec-')) {
              setActiveSubtab('outline');
            } else {
              setActiveSubtab('board');
              setBoardPages((prev) => {
                const pageIdx = prev.findIndex((p) => p.items.some((it) => it.id === targetId));
                if (pageIdx !== -1) setActivePageIndex(pageIdx);
                return prev;
              });
            }
          } else if (msg.type === 'class_completed') {
            const score = Number(msg.vivaScore) || 80;
            const feedback = String(msg.feedback || '');
            setVivaUnlocked(true);
            setVivaResult({ score, feedback });
            if (document.fullscreenElement) {
              document.exitFullscreen?.().catch(() => {});
            }
            if (strictSession && onStrictClassCompleted) {
              onStrictClassCompleted(score, feedback, strictSession);
            }
          } else if (msg.type === 'interrupted') {
            playerRef.current?.flush();
            flushTeacherLine();
          } else if (msg.type === 'turn_complete') {
            flushTeacherLine();
            flushStudentLine();
          } else if (msg.type === 'error') {
            const errText = msg.message || (isBengali ? 'লাইভ ক্লাসের সংযোগে সমস্যা হয়েছে। আবার Start চাপো।' : 'Live voice connection error. Please press Start again.');
            stopLiveClass(true);
            setErrorMsg(errText);
            setStatus('error');
          } else if (msg.type === 'closed') {
            const wasActive = statusRef.current === 'live' || statusRef.current === 'connecting';
            if (wasActive && !manualStopRef.current) {
              stopLiveClass(false);
              setErrorMsg(
                isBengali
                  ? 'লাইভ ক্লাস সেশনটি বন্ধ হয়ে গেছে। আবার চালিয়ে যেতে Start চাপো।'
                  : 'The live class session ended. Press Start Live Class to resume.',
              );
              setStatus('error');
            }
          }
        };

        ws.onerror = () => {
          const msgText = isBengali
            ? 'লাইভ ক্লাস সার্ভারে কানেক্ট করা যায়নি। ইন্টারনেট চেক করে আবার Start চাপো।'
            : 'Could not connect to the live voice tutor. Please check your connection and press Start again.';
          stopLiveClass(false);
          setErrorMsg(msgText);
          setStatus('error');
        };

        ws.onclose = (ev) => {
          if (pingTimerRef.current !== null) {
            window.clearInterval(pingTimerRef.current);
            pingTimerRef.current = null;
          }
          const wasActive = statusRef.current === 'live' || statusRef.current === 'connecting';
          if (wasActive && !manualStopRef.current) {
            stopLiveClass(false);
            const codeHint = ev?.code && ev.code !== 1000 ? ` (code ${ev.code})` : '';
            setErrorMsg(
              isBengali
                ? `লাইভ ক্লাস কানেকশন কেটে গেছে${codeHint}। আবার Start চাপলেই ক্লাস চালু হবে।`
                : `Live class disconnected${codeHint}. Press Start Live Class to reconnect.`,
            );
            setStatus('error');
          }
        };
      } catch (err: any) {
        stopLiveClass(false);
        setErrorMsg(
          err?.message ||
            (isBengali
              ? 'ক্লাস শুরু করা যায়নি। আবার চেষ্টা করো।'
              : 'Could not start the live class. Please try again.'),
        );
        setStatus('error');
      }
    },
    [
      boardTargets,
      conceptPack,
      flushStudentLine,
      flushTeacherLine,
      isBengali,
      lesson,
      parentMode,
      stopLiveClass,
      strictSession,
      teacherVoice,
      teachingPace,
    ],
  );

  const sendLiveNudge = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (status === 'live' && wsRef.current?.readyState === WebSocket.OPEN) {
      // Stop any buffered teacher audio immediately so the student gets an instant reply
      playerRef.current?.flush();
      flushTeacherLine();
      setCaptions((prev) => [...prev, { id: `s-${Date.now()}`, role: 'student', text: trimmed }]);
      wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
      setQuickText('');
    }
  };

  // Student clicks any item written by the teacher on the smartboard
  const handleSmartboardItemClick = (item: SmartboardItem) => {
    const labelText =
      item.kind === 'formulaBox'
        ? `${item.label}: ${item.formula}`
        : item.kind === 'diagram'
        ? `${item.title} (${item.nodes.join(' → ')})`
        : item.kind === 'sketch'
        ? item.title
        : item.text;
    setLaserTargetId(item.id);
    setLaserLabel(isBengali ? 'তুমি এখানে দেখছ' : 'Your pointer');
    if (status === 'live') {
      sendLiveNudge(
        isBengali
          ? `আমি স্মার্টবোর্ডে এই অংশটাতে পয়েন্টার রেখেছি: "${labelText.slice(0, 140)}"। এটা আরেকটু সহজ করে উদাহরণসহ বুঝিয়ে দাও।`
          : `I pointed at this on the smartboard: "${labelText.slice(0, 140)}". Please explain it more clearly with an example.`,
      );
    } else {
      void startLiveClass(labelText.slice(0, 80));
    }
  };

  // Student clicks any line/formula in the Chapter Outline tab to point & ask live!
  const handleStudentPointClick = (target: BoardTarget) => {
    setLaserTargetId(target.id);
    setLaserLabel(isBengali ? 'তুমি এখানে দেখছ' : 'Your pointer');
    if (status === 'live') {
      sendLiveNudge(
        isBengali
          ? `আমি চ্যাপ্টার আউটলাইনের এই লাইনটাতে ক্লিক করেছি: "${target.text.slice(0, 120)}"। এটা স্মার্টবোর্ডে লিখে সহজ করে বুঝিয়ে দাও।`
          : `I clicked this topic in the outline: "${target.text.slice(0, 120)}". Please write it on the smartboard and teach it clearly.`,
      );
    } else {
      void startLiveClass(target.text.slice(0, 80));
    }
  };

  const handlePhotoShow = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file (PNG, JPG, WebP).');
      return;
    }
    if (status !== 'live' || wsRef.current?.readyState !== WebSocket.OPEN) {
      setErrorMsg(
        isBengali
          ? 'আগে Start Live Class বাটনে চাপ দিয়ে লাইভ ক্লাস শুরু করো, তারপর ছবি দেখাও।'
          : 'Start the live class first, then show a photo of your question.',
      );
      return;
    }
    try {
      const processed = await compressImageIfNeeded(file, 1400, 0.8);
      wsRef.current.send(
        JSON.stringify({
          type: 'image',
          data: processed.data,
          mimeType: processed.mimeType,
          prompt: isBengali
            ? 'আমি একটা প্রশ্ন বা ছবির ফটো দেখালাম। ভালো করে দেখে একজন আসল টিউটরের মতো খুব আস্তে মুখে বলে ধাপে ধাপে সমাধান করে দাও এবং প্রতিটি ধাপ writeOnBoard দিয়ে বোর্ডে লেখো।'
            : 'I just showed you a photo of a question. Look at it carefully, explain it slowly step by step aloud, and write every key step with writeOnBoard.',
        }),
      );
      setCaptions((prev) => [
        ...prev,
        { id: `img-${Date.now()}`, role: 'student', text: `[Showed photo: ${file.name}]` },
      ]);
    } catch {
      setErrorMsg('Could not read the selected photo.');
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const activeScale = status === 'live' ? 1 + audioLevel * 0.28 : 1;
  const outerScale = status === 'live' ? 1 + audioLevel * 0.44 : 1;

  const statusText =
    status === 'connecting'
      ? isBengali
        ? 'লাইভ টিউটর যুক্ত হচ্ছে...'
        : 'Connecting live tutor...'
      : status === 'live'
      ? isTeacherSpeaking
        ? isBengali
          ? 'টিউটর লেজার পয়েন্টার নিয়ে পড়াচ্ছেন — যেকোনো সময় প্রশ্ন করো'
          : 'Teacher is speaking with live laser — interrupt anytime'
        : isMuted
        ? isBengali
          ? 'মাইক্রোফোন মিউট করা আছে'
          : 'Microphone muted'
        : studentSpeaking
        ? isBengali
          ? 'তোমার কথা শুনছি...'
          : 'Listening to you...'
        : isBengali
        ? 'লাইভ ক্লাস চলছে — বোর্ডের যেকোনো লাইনে ক্লিকও করতে পারো'
        : 'Live class active — speak or click any line to point'
      : isBengali
      ? 'Start চাপলেই টিউটর লেজার পয়েন্টার নিয়ে লাইভ পড়াবে'
      : 'Press Start for a live voice tutor with red laser smartboard';

  const quickNudges = isBengali
    ? [
        { label: 'আরও সহজ করে বোঝাও', text: 'এই অংশটা আরও সহজ করে একটা সাধারণ জীবনের উদাহরণ দিয়ে বোঝাও।' },
        { label: 'উদাহরণ দাও', text: 'এখন একটা ছোট উদাহরণ বা অঙ্ক করে দেখাও আর বোর্ডে মূল ধাপগুলো লেখো।' },
        { label: 'আমাকে প্রশ্ন করো', text: 'আমি ঠিক বুঝেছি কিনা দেখতে আমাকে একটা ছোট প্রশ্ন করো।' },
        { label: 'পরের অংশে যাও', text: 'বুঝেছি! এবার লেজার পয়েন্টার পরের টপিকে নিয়ে পড়াও।' },
      ]
    : [
        { label: 'Explain simpler', text: 'Explain this point more simply with an everyday analogy.' },
        { label: 'Give example', text: 'Walk me through a worked example and write key lines on the board.' },
        { label: 'Check me', text: 'Ask me a quick question to verify I understood.' },
        { label: 'Next topic', text: 'Got it! Move the laser pointer to the next topic and continue.' },
      ];

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Compact Lesson Title Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {lesson.subject} · {lesson.sourceLabel}
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate">
            {lesson.title}
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenNotes}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-blue-400 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>{isGeneratingMasterNotes ? 'Writing Notes...' : 'Full Chapter Notes'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenPractice}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-blue-400 transition-colors whitespace-nowrap cursor-pointer"
          >
            Quiz &amp; Cards
          </button>
        </div>
      </div>

      {/* Main Split: Invisible Voice Tutor (left) + Live Laser Smartboard (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Invisible Real-Human Voice Tutor */}
        <section className="lg:col-span-4 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 sm:px-6 py-8 flex flex-col items-center text-center space-y-6 shadow-sm lg:sticky lg:top-20">
          <div className="flex flex-col items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            <span>{statusText}</span>
            {status === 'live' && (
              <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                {formatTimer(elapsedSec)}
              </span>
            )}
          </div>

          {/* Reactive Audio Presence Ring */}
          <div className="relative w-36 h-36 sm:w-44 sm:h-44 flex items-center justify-center">
            <div
              className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                status === 'live'
                  ? isTeacherSpeaking
                    ? 'bg-blue-500/12 dark:bg-blue-400/15'
                    : studentSpeaking
                    ? 'bg-emerald-500/15 dark:bg-emerald-400/20'
                    : 'bg-slate-300/20 dark:bg-slate-700/25'
                  : 'bg-slate-200/40 dark:bg-slate-800/40'
              }`}
              style={{ transform: `scale(${outerScale})` }}
            />
            <div
              className={`absolute inset-4 rounded-full border transition-transform duration-150 ${
                status === 'live'
                  ? isTeacherSpeaking
                    ? 'border-blue-400/50 dark:border-blue-400/60'
                    : studentSpeaking
                    ? 'border-emerald-400/60'
                    : 'border-slate-300 dark:border-slate-600'
                  : 'border-slate-300/70 dark:border-slate-700'
              }`}
              style={{ transform: `scale(${activeScale})` }}
            />
            <div
              className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-full flex items-center justify-center transition-colors duration-200 ${
                status === 'live'
                  ? isTeacherSpeaking
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/25'
                    : studentSpeaking
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/25'
                    : 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              {status === 'connecting' ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : status === 'live' ? (
                <div className="flex items-end gap-1.5 h-7" aria-hidden="true">
                  {[0.5, 0.9, 1.0, 0.75, 0.45].map((mult, idx) => (
                    <span
                      key={idx}
                      className="w-1.5 rounded-full bg-white transition-all duration-100"
                      style={{
                        height: `${Math.max(22, Math.round(Math.min(1, audioLevel * 1.45 + (isTeacherSpeaking ? 0.25 : 0.05)) * mult * 100))}%`,
                      }}
                    />
                  ))}
                </div>
              ) : (
                <Mic className="w-7 h-7" />
              )}
            </div>
          </div>

          {/* Live Caption Line */}
          <div className="min-h-[3.5rem] flex flex-col justify-center">
            {currentTeacherLine ? (
              <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed">
                {currentTeacherLine}
              </p>
            ) : currentStudentLine ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400 italic">
                You: {currentStudentLine}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {isBengali
                  ? 'টিউটর ডানদিকের বোর্ডে লাল লেজার পয়েন্টার নিয়ে আসল শিক্ষকের মতো ধরে ধরে পড়াবে।'
                  : 'Your invisible tutor guides a glowing red laser pointer across the board while speaking.'}
              </p>
            )}
          </div>

          {/* Controls */}
          <div className="w-full space-y-2.5">
            {status !== 'live' ? (
              <button
                type="button"
                disabled={status === 'connecting'}
                onClick={() => startLiveClass()}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-70 text-white transition-colors cursor-pointer"
              >
                {status === 'connecting' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{isBengali ? 'শুরু হচ্ছে...' : 'Connecting...'}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>{isBengali ? 'Start Live Class' : 'Start Live Class'}</span>
                  </>
                )}
              </button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {!micUnavailable && (
                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-full border transition-colors cursor-pointer ${
                      isMuted
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>{isMuted ? 'Unmute' : 'Mute'}</span>
                  </button>
                )}

                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handlePhotoShow}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  title="Show question photo"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-blue-400 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{isBengali ? 'ছবি দেখাও' : 'Photo'}</span>
                </button>

                {strictSession && !vivaUnlocked ? (
                  <button
                    type="button"
                    onClick={() =>
                      setFocusWarning(
                        isBengali
                          ? 'ক্লাস লক করা আছে! সব কনসেপ্ট ও লাইভ ইন্টারভিউ টেস্ট (Viva) শেষ না করা পর্যন্ত End বাটন খুলবে না।'
                          : 'Class locked! Complete all concepts and pass the live oral viva test before ending.',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 cursor-not-allowed"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{isBengali ? 'Locked (Viva বাকি)' : 'Locked'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      stopLiveClass();
                      if (parentMode && onExitParentMode) onExitParentMode();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-full bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>End</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {strictSession && (
            <div className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5 text-[11px] text-slate-700 dark:text-slate-300 space-y-1 text-left">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{vivaUnlocked ? (isBengali ? 'ইন্টারভিউ পাশ!' : 'Viva Passed!') : (isBengali ? 'ফোকাস লক চালু' : 'Focus Lock Active')}</span>
                <span className="font-mono tabular-nums">
                  {Math.floor(elapsedSec / 60)}/{strictSession.targetMinutes}m
                </span>
              </div>
              {tabSwitches > 0 && (
                <p className="text-amber-700 dark:text-amber-400 font-medium">
                  {isBengali ? `ট্যাব পরিবর্তন: ${tabSwitches} বার` : `Tab switches: ${tabSwitches}`}
                </p>
              )}
              {vivaResult && (
                <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                  Viva {vivaResult.score}% · {vivaResult.feedback}
                </p>
              )}
            </div>
          )}

          {focusWarning && (
            <div className="w-full px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
              {focusWarning}
            </div>
          )}

          {/* Live Mic Signal & Quick Interrupt Box (always visible when live) */}
          {status === 'live' && (
            <div className="w-full space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {/* Teaching Pace Toggle (Slow by default so student absorbs every step) */}
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 font-medium">
                  {isBengali ? 'পড়ানোর গতি:' : 'Pace:'}
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800/70">
                  {(['slow', 'normal'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setTeachingPace(p);
                        if (wsRef.current?.readyState === WebSocket.OPEN) {
                          wsRef.current.send(
                            JSON.stringify({
                              type: 'context_update',
                              text:
                                p === 'slow'
                                  ? 'STUDENT PREFERENCE UPDATE: Slow down noticeably! Speak calmly, explain ONLY ONE tiny step at a time, pause gently, and wait for the student.'
                                  : 'STUDENT PREFERENCE UPDATE: Use a normal comfortable teaching pace (2-3 crisp sentences per turn).',
                            }),
                          );
                        }
                      }}
                      className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                        teachingPace === p
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p === 'slow' ? (isBengali ? 'আস্তে (Slow)' : 'Slow') : isBengali ? 'স্বাভাবিক' : 'Normal'}
                    </button>
                  ))}
                </div>
              </div>

              {micUnavailable ? (
                <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 text-left leading-relaxed">
                  {isBengali
                    ? 'মাইক পাওয়া যায়নি — নিচের বক্সে লিখে বা ছবি দিয়ে প্রশ্ন করো, টিউটর মুখে ও বোর্ডে উত্তর দেবেন!'
                    : 'No mic detected — type or upload a photo below and your tutor will explain aloud and on the board!'}
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Mic Mode Switcher: Auto (Echo Shield) vs Hold-to-Talk */}
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      {isBengali ? 'কথা বলার মোড:' : 'Mic mode:'}
                    </span>
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800/70">
                      <button
                        type="button"
                        onClick={() => {
                          setMicMode('auto');
                          setIsHoldingTalk(false);
                        }}
                        className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                          micMode === 'auto'
                            ? 'bg-slate-900 dark:bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isBengali ? 'অটো' : 'Auto'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMicMode('hold')}
                        className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                          micMode === 'hold'
                            ? 'bg-slate-900 dark:bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isBengali ? 'চেপে ধরে বলো' : 'Hold to talk'}
                      </button>
                    </div>
                  </div>

                  {micMode === 'hold' ? (
                    <button
                      type="button"
                      onPointerDown={() => {
                        playerRef.current?.flush();
                        holdingTalkRef.current = true;
                        setIsHoldingTalk(true);
                      }}
                      onPointerUp={() => {
                        holdingTalkRef.current = false;
                        setIsHoldingTalk(false);
                      }}
                      onPointerLeave={() => {
                        holdingTalkRef.current = false;
                        setIsHoldingTalk(false);
                      }}
                      onPointerCancel={() => {
                        holdingTalkRef.current = false;
                        setIsHoldingTalk(false);
                      }}
                      className={`w-full py-2.5 rounded-xl text-xs font-semibold transition-all select-none touch-none cursor-pointer ${
                        isHoldingTalk
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-blue-400'
                      }`}
                    >
                      {isHoldingTalk
                        ? isBengali
                          ? 'শুনছি... এখন প্রশ্ন করো'
                          : 'Listening... speak now'
                        : isBengali
                        ? 'চেপে ধরে প্রশ্ন বলো (কোনো নয়েজ যাবে না)'
                        : 'Hold to speak your question'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                      <span className="shrink-0 font-medium">
                        {isMuted
                          ? isBengali
                            ? 'মাইক মিউট'
                            : 'Mic muted'
                          : studentSpeaking
                          ? isBengali
                            ? 'শুনছি...'
                            : 'Hearing you...'
                          : isTeacherSpeaking
                          ? isBengali
                            ? 'টিউটর বলছেন...'
                            : 'Echo shield on'
                          : isBengali
                          ? 'মাইক চালু'
                          : 'Mic ready'}
                      </span>
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-75 ${
                            isMuted ? 'bg-amber-400' : studentSpeaking ? 'bg-emerald-500' : 'bg-blue-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.round(micLevelUi * 100))}%` }}
                        />
                      </div>
                      {micSuspended && (
                        <button
                          type="button"
                          onClick={() => inputCtxRef.current?.resume().catch(() => {})}
                          className="px-2 py-0.5 rounded bg-amber-600 text-white font-semibold cursor-pointer"
                        >
                          {isBengali ? 'চালু করো' : 'Fix Mic'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sendLiveNudge(quickText);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder={isBengali ? 'থামিয়ে প্রশ্ন করো বা লিখে দাও...' : 'Interrupt & ask a question...'}
                  className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                <button
                  type="submit"
                  disabled={!quickText.trim()}
                  aria-label="Send question"
                  className="p-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {quickNudges.map((n) => (
                  <button
                    key={n.label}
                    type="button"
                    onClick={() => sendLiveNudge(n.text)}
                    className="px-3 py-1.5 text-[11px] font-medium rounded-full border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 transition-colors cursor-pointer"
                  >
                    {n.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="w-full px-3 py-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Live Laser Smartboard + Transcript + Video */}
        <section className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
          {/* Sub-navigation bar */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveSubtab('board')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  activeSubtab === 'board'
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isBengali ? 'লাইভ স্মার্টবোর্ড' : 'Live Smartboard'}
              </button>
              <button
                type="button"
                onClick={() => setActiveSubtab('outline')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  activeSubtab === 'outline'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isBengali ? 'চ্যাপ্টার আউটলাইন' : 'Chapter Outline'}
              </button>
              <button
                type="button"
                onClick={() => setActiveSubtab('transcript')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  activeSubtab === 'transcript'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Conversation ({captions.length})
              </button>
              {strictSession && (
                <button
                  type="button"
                  onClick={() => setActiveSubtab('concepts')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    activeSubtab === 'concepts'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>
                    {isBengali ? 'বইয়ের সব কনসেপ্ট' : 'Book Concepts'}
                    {conceptPack.length > 0
                      ? ` (${conceptPack.filter((c) => c.done).length}/${conceptPack.length})`
                      : ''}
                  </span>
                </button>
              )}
              {strictSession?.driveFileId && (
                <button
                  type="button"
                  onClick={() => setActiveSubtab('pdf')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    activeSubtab === 'pdf'
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Book PDF</span>
                </button>
              )}
              {lesson.youtubeId && (
                <button
                  type="button"
                  onClick={() => setActiveSubtab('video')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    activeSubtab === 'video'
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>YouTube</span>
                </button>
              )}
            </div>
          </div>

          {/* TAB 1: REAL Live Interactive Teacher Smartboard (Chalk / Whiteboard + Diagrams + Laser + Student Pen) */}
          {activeSubtab === 'board' && (
            <TeacherSmartboard
              pages={boardPages}
              activePageIndex={activePageIndex}
              onSelectPage={(idx) => setActivePageIndex(idx)}
              onNewBlankPage={() => {
                setBoardPages((prev) => {
                  const next: SmartboardPage = {
                    id: `page-${Date.now()}`,
                    title: isBengali ? `বোর্ড পৃষ্ঠা ${prev.length + 1}` : `Board Page ${prev.length + 1}`,
                    items: [],
                  };
                  const updated = [...prev, next];
                  setActivePageIndex(updated.length - 1);
                  return updated;
                });
              }}
              laserTargetId={laserTargetId}
              laserLabel={laserLabel}
              laserEnabled={laserEnabled}
              onToggleLaser={() => setLaserEnabled((v) => !v)}
              isLive={status === 'live'}
              isBengali={isBengali}
              lessonTitle={lesson.title}
              onItemClick={handleSmartboardItemClick}
              onStartLive={() => void startLiveClass()}
            />
          )}

          {/* TAB 2: Chapter Outline Reference with Click-to-Teach Laser */}
          {activeSubtab === 'outline' && (
            <div className="flex flex-col">
              {/* Scrollable Board Canvas with Animated Red Laser Overlay */}
              <div
                ref={boardContainerRef}
                className="relative whiteboard-grid max-h-[620px] overflow-y-auto p-5 sm:p-7 space-y-7"
              >
                {/* Floating Glowing Red Laser Pointer Dot */}
                {laserEnabled && laserCoords.visible && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 z-20 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
                    style={{
                      transform: `translate(${laserCoords.x}px, ${laserCoords.y}px)`,
                    }}
                  >
                    <div className="relative -translate-x-1/2 -translate-y-1/2 flex items-center gap-2">
                      {/* Soft outer red laser glow */}
                      <span className="absolute -inset-3 rounded-full bg-red-500/25 blur-sm" />
                      {/* Mid ring */}
                      <span className="absolute -inset-1.5 rounded-full border border-red-400/70" />
                      {/* Core bright laser tip */}
                      <span className="relative block w-3 h-3 rounded-full bg-red-500 shadow-[0_0_14px_4px_rgba(239,68,68,0.9)]" />
                      {laserLabel && (
                        <span className="whitespace-nowrap px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold shadow-sm -translate-y-5 -translate-x-1">
                          {laserLabel}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isBengali
                    ? 'টিপস: যেকোনো লাইন বা ফর্মুলায় ক্লিক করে লেজার পয়েন্টার বসিয়ে সরাসরি ওই অংশটা বুঝে নিতে পারো।'
                    : 'Tip: Click any heading, bullet, or formula to move the laser pointer there and ask the live tutor.'}
                </p>

                {lesson.noteSections.map((sec, sIdx) => {
                  const titleId = `sec-${sIdx}-title`;
                  const isTitleActive = laserEnabled && laserTargetId === titleId;
                  return (
                    <section
                      key={sec.id}
                      className="space-y-3 pb-6 border-b border-slate-200/80 dark:border-slate-800 last:border-b-0"
                    >
                      <button
                        type="button"
                        ref={(el) => {
                          targetRefs.current[titleId] = el;
                        }}
                        onClick={() =>
                          handleStudentPointClick({
                            id: titleId,
                            sectionIndex: sIdx,
                            text: sec.heading,
                            kind: 'title',
                          })
                        }
                        className={`w-full text-left font-display text-lg sm:text-xl font-bold px-3 py-2 rounded-xl transition-all cursor-pointer ${
                          isTitleActive
                            ? 'bg-red-50/90 dark:bg-red-950/35 text-slate-900 dark:text-white ring-1 ring-red-300 dark:ring-red-800'
                            : 'text-slate-900 dark:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        {sIdx + 1}. {sec.heading}
                      </button>

                      {/* Formulas */}
                      {sec.formulasOrRules.length > 0 && (
                        <div className="space-y-2 pl-2">
                          {sec.formulasOrRules.map((f, fIdx) => {
                            const fId = `sec-${sIdx}-f${fIdx}`;
                            const active = laserEnabled && laserTargetId === fId;
                            return (
                              <button
                                key={fId}
                                type="button"
                                ref={(el) => {
                                  targetRefs.current[fId] = el;
                                }}
                                onClick={() =>
                                  handleStudentPointClick({
                                    id: fId,
                                    sectionIndex: sIdx,
                                    text: f,
                                    kind: 'formula',
                                  })
                                }
                                className={`w-full text-left px-4 py-2.5 rounded-xl font-mono text-sm transition-all cursor-pointer border ${
                                  active
                                    ? 'bg-red-50/90 dark:bg-red-950/40 border-red-400 dark:border-red-700 text-red-950 dark:text-red-100'
                                    : 'bg-slate-900 dark:bg-slate-950 border-slate-800 text-sky-300 hover:border-red-400/70'
                                }`}
                              >
                                {f}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Key Points */}
                      <div className="space-y-1.5 pl-2">
                        {sec.detailedPoints.slice(0, 5).map((pt, pIdx) => {
                          const pId = `sec-${sIdx}-p${pIdx}`;
                          const active = laserEnabled && laserTargetId === pId;
                          return (
                            <button
                              key={pId}
                              type="button"
                              ref={(el) => {
                                targetRefs.current[pId] = el;
                              }}
                              onClick={() =>
                                handleStudentPointClick({
                                  id: pId,
                                  sectionIndex: sIdx,
                                  text: pt,
                                  kind: 'point',
                                })
                              }
                              className={`w-full text-left px-3 py-2 rounded-lg text-sm leading-relaxed transition-all cursor-pointer flex items-start gap-2.5 ${
                                active
                                  ? 'bg-red-50/90 dark:bg-red-950/30 text-slate-950 dark:text-white ring-1 ring-red-300 dark:ring-red-800'
                                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 mt-1 shrink-0 tabular-nums">
                                0{pIdx + 1}
                              </span>
                              <span>{pt}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Worked Example */}
                      {sec.example && (() => {
                        const exId = `sec-${sIdx}-ex`;
                        const active = laserEnabled && laserTargetId === exId;
                        return (
                          <button
                            type="button"
                            ref={(el) => {
                              targetRefs.current[exId] = el;
                            }}
                            onClick={() =>
                              handleStudentPointClick({
                                id: exId,
                                sectionIndex: sIdx,
                                text: sec.example,
                                kind: 'example',
                              })
                            }
                            className={`w-full text-left px-4 py-3 rounded-xl text-xs sm:text-sm leading-relaxed transition-all cursor-pointer border ${
                              active
                                ? 'bg-red-50/90 dark:bg-red-950/35 border-red-300 dark:border-red-700 text-slate-900 dark:text-white'
                                : 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                            }`}
                          >
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {isBengali ? 'উদাহরণ: ' : 'Example: '}
                            </span>
                            {sec.example}
                          </button>
                        );
                      })()}
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: Live Conversation Transcript */}
          {activeSubtab === 'transcript' && (
            <div className="p-5 space-y-4">
              <div className="max-h-[480px] overflow-y-auto space-y-3 pr-1">
                {captions.length === 0 && !currentTeacherLine && !currentStudentLine ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-10">
                    {isBengali
                      ? 'লাইভ ক্লাস শুরু করলে তোমার আর টিউটরের সমস্ত কথাবার্তা এখানে লেখা দেখাবে।'
                      : 'Everything you and your live tutor say will appear here in real time.'}
                  </p>
                ) : (
                  <>
                    {captions.map((c) => (
                      <div
                        key={c.id}
                        className={`text-sm leading-relaxed ${
                          c.role === 'student'
                            ? 'text-emerald-800 dark:text-emerald-300'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span className="font-semibold mr-2 text-xs text-slate-500 dark:text-slate-400">
                          {c.role === 'student' ? 'You:' : 'Teacher:'}
                        </span>
                        <span>{c.text}</span>
                      </div>
                    ))}
                    {currentTeacherLine && (
                      <div className="text-sm leading-relaxed text-slate-900 dark:text-white">
                        <span className="font-semibold mr-2 text-xs text-blue-600 dark:text-blue-400">
                          Teacher:
                        </span>
                        <span>{currentTeacherLine}</span>
                      </div>
                    )}
                    <div ref={transcriptEndRef} />
                  </>
                )}
              </div>

              {status === 'live' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendLiveNudge(quickText);
                  }}
                  className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800"
                >
                  <input
                    type="text"
                    value={quickText}
                    onChange={(e) => setQuickText(e.target.value)}
                    placeholder={isBengali ? 'চাইলে লিখেও প্রশ্ন পাঠাতে পারো...' : 'Or type a silent note/question while live...'}
                    className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                  <button
                    type="submit"
                    disabled={!quickText.trim()}
                    className="p-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB: Exhaustive Line-by-Line Book Concepts Checklist */}
          {activeSubtab === 'concepts' && strictSession && (
            <div className="p-5 space-y-4 max-h-[560px] overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {strictSession.bookTitle} — {strictSession.subtopic.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isBengali
                      ? 'যেকোনো কনসেপ্টে ক্লিক করলে টিউটর সাথে সাথে স্মার্টবোর্ডে এঁকে বোঝাবে।'
                      : 'Click any concept to have the tutor immediately draw and teach it on the board.'}
                  </p>
                </div>
                {loadingConceptPack && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{isBengali ? 'বইয়ের তালিকা তৈরি হচ্ছে...' : 'Loading full list...'}</span>
                  </span>
                )}
              </div>

              {conceptPack.length === 0 && !loadingConceptPack ? (
                <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                  {strictSession.subtopic.keyConcepts.map((kc, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800"
                    >
                      <span>
                        {idx + 1}. {kc}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubtab('board');
                          const q = isBengali
                            ? `বইয়ের এই কনসেপ্টটা বোর্ডে এঁকে ও সূত্র লিখে বিস্তারিত বুঝিয়ে দাও: "${kc}"`
                            : `Please draw and teach this book concept thoroughly on the smartboard: "${kc}"`;
                          if (status === 'live') sendLiveNudge(q);
                          else void startLiveClass(kc);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white cursor-pointer shrink-0"
                      >
                        {isBengali ? 'বোর্ডে পড়াও' : 'Teach'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {conceptPack.map((c, idx) => (
                    <div
                      key={c.id}
                      className={`p-3.5 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                        c.done
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setConceptPack((prev) =>
                            prev.map((item) =>
                              item.id === c.id ? { ...item, done: !item.done } : item,
                            ),
                          )
                        }
                        className="flex items-start gap-2.5 text-left min-w-0 cursor-pointer"
                      >
                        {c.done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400">
                              #{idx + 1} · {c.kind}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 dark:text-white">
                              {c.title}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {c.detail}
                          </p>
                          {c.formulaOrTerm && (
                            <p className="font-mono text-xs text-sky-700 dark:text-sky-300">
                              {c.formulaOrTerm}
                            </p>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubtab('board');
                          const q = isBengali
                            ? `এখন বইয়ের এই কনসেপ্টটা (#${idx + 1}: "${c.title}" — ${c.detail}) স্মার্টবোর্ডে লিখে, সূত্র বক্স ও প্রয়োজনে স্কেচ এঁকে সহজ করে বুঝিয়ে দাও!`
                            : `Please teach Concept #${idx + 1}: "${c.title}" (${c.detail}) on the live smartboard right now using writeOnBoard, drawFormulaBox, or drawSketch!`;
                          if (status === 'live') sendLiveNudge(q);
                          else void startLiveClass(c.title);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {isBengali ? 'বোর্ডে পড়াও' : 'Teach on Board'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Original Google Drive Book PDF Viewer */}
          {activeSubtab === 'pdf' && strictSession?.driveFileId && (
            <div className="p-4">
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 h-[560px] w-full">
                <iframe
                  src={`https://drive.google.com/file/d/${strictSession.driveFileId}/preview`}
                  title={strictSession.bookTitle}
                  className="w-full h-full"
                  allow="autoplay"
                />
              </div>
            </div>
          )}

          {/* TAB 5: Embedded YouTube Lecture */}
          {activeSubtab === 'video' && lesson.youtubeId && (
            <div className="p-4">
              <div className="rounded-xl overflow-hidden bg-slate-950 aspect-video max-h-[440px] mx-auto w-full">
                <iframe
                  src={`https://www.youtube.com/embed/${lesson.youtubeId}`}
                  title={lesson.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="w-full h-full"
                />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
