import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type {
  Lesson,
  LessonDepth,
  LessonLanguage,
  NoteSection,
  SourceType,
  UploadedFilePayload,
} from './types/lesson';
import type {
  BookClassProgress,
  HomeworkAssignment,
  HomeworkProblem,
  StrictClassSession,
} from './types/bookClass';
import {
  type AppSettings,
  loadBookProgress,
  loadHomework,
  loadLessons,
  loadSettings,
  saveBookProgress,
  saveHomework,
  saveLessons,
  saveSettings,
} from './utils/storage';
import { speakWithBrowserFallback, stopBrowserSpeech } from './utils/voice';
import LessonStudio from './components/LessonStudio';
import BookClassesView from './components/BookClassesView';
import DoubtSolverView from './components/DoubtSolverView';
import LiveClassroom from './components/LiveClassroom';
import NotesView from './components/NotesView';
import PracticeView from './components/PracticeView';
import LibraryView from './components/LibraryView';

type ActiveView = 'studio' | 'books' | 'doubts' | 'classroom' | 'notes' | 'practice' | 'library';

async function parseJsonResponse<T extends { error?: string }>(
  res: Response,
  lang: LessonLanguage,
): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) {
    throw new Error(
      lang === 'bn'
        ? 'সার্ভার থেকে কোনো উত্তর আসেনি। একটু পরে আবার চেষ্টা করুন।'
        : 'Server returned an empty response. Please try again in a moment.',
    );
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (res.status === 502 || res.status === 503 || res.status === 504 || /^\s*<!doctype|^\s*<html/i.test(raw)) {
      throw new Error(
        lang === 'bn'
          ? 'সার্ভার উত্তর দিতে বেশি সময় নিয়েছে বা রিস্টার্ট হচ্ছিল। কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
          : 'The server took too long to respond or was restarting. Please wait a few seconds and try again.',
      );
    }
    throw new Error(
      lang === 'bn'
        ? 'সার্ভার থেকে সঠিক তথ্য আসেনি। আবার চেষ্টা করুন।'
        : 'Received an unexpected response from the server. Please try again.',
    );
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [lessons, setLessons] = useState<Lesson[]>(() => loadLessons());
  const [activeView, setActiveView] = useState<ActiveView>('studio');
  const [activeLessonId, setActiveLessonId] = useState<string | null>(() => {
    const initial = loadLessons();
    return initial.length > 0 ? initial[0].id : null;
  });

  // Strict Book Classes & Parent Accountability state
  const [bookProgress, setBookProgress] = useState<BookClassProgress>(() => loadBookProgress());
  const [homework, setHomework] = useState<HomeworkAssignment[]>(() => loadHomework());
  const [activeStrictSession, setActiveStrictSession] = useState<StrictClassSession | null>(null);
  const [activeParentMode, setActiveParentMode] = useState<{
    pendingSummary: string;
    studentName: string;
  } | null>(null);
  const [transientLesson, setTransientLesson] = useState<Lesson | null>(null);

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStage, setGenerationStage] = useState('');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generatingMasterNotesId, setGeneratingMasterNotesId] = useState<string | null>(null);
  const [generatingExtrasId, setGeneratingExtrasId] = useState<string | null>(null);
  const [expandingSectionId, setExpandingSectionId] = useState<string | null>(null);

  // One-shot audio reader (used inside NotesView "Read" buttons)
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  const activeLesson = lessons.find((l) => l.id === activeLessonId) ?? null;

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveLessons(lessons);
  }, [lessons]);

  useEffect(() => {
    saveBookProgress(bookProgress);
  }, [bookProgress]);

  useEffect(() => {
    saveHomework(homework);
  }, [homework]);

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    stopBrowserSpeech();
  }, []);

  const speakText = useCallback(
    async (text: string, langOverride?: LessonLanguage) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      stopSpeaking();
      const targetLang = langOverride ?? activeLesson?.language ?? settings.defaultLanguage;

      try {
        const res = await fetch('/api/tutor/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: cleaned,
            language: targetLang,
            voice: settings.teacherVoice,
          }),
        });
        if (!res.ok) throw new Error('TTS fallback');
        const data = await parseJsonResponse<{ audioBase64?: string; mimeType?: string; error?: string }>(
          res,
          targetLang,
        );
        if (!data.audioBase64) throw new Error('No audio');
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
        };
        await audio.play();
      } catch {
        speakWithBrowserFallback(cleaned, targetLang);
      }
    },
    [activeLesson?.language, settings.defaultLanguage, settings.teacherVoice, stopSpeaking],
  );

  const updateLesson = useCallback((lessonId: string, updater: (prev: Lesson) => Lesson) => {
    setLessons((prev) =>
      prev.map((item) => (item.id === lessonId ? { ...updater(item), updatedAt: Date.now() } : item)),
    );
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Generate exhaustive textbook-grade Full Chapter Master Notes
  const generateMasterNotes = useCallback(
    async (targetLesson: Lesson, silent = false) => {
      setGeneratingMasterNotesId(targetLesson.id);
      try {
        const res = await fetch('/api/lesson/deep-notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: targetLesson.title,
            subject: targetLesson.subject,
            sourceLabel: targetLesson.sourceLabel,
            overview: targetLesson.overview,
            language: targetLesson.language,
            existingOutline: targetLesson.noteSections.map((s) => s.heading),
          }),
        });
        const data = await parseJsonResponse<{ markdown?: string; error?: string }>(
          res,
          targetLesson.language,
        );
        if (!res.ok || !data.markdown) {
          throw new Error(data.error || 'Could not generate full chapter notes.');
        }

        updateLesson(targetLesson.id, (prev) => ({
          ...prev,
          masterNotesMarkdown: data.markdown,
          masterNotesGeneratedAt: Date.now(),
        }));
        showToast(
          targetLesson.language === 'bn'
            ? 'সম্পূর্ণ চ্যাপ্টারের বিস্তারিত নোটস তৈরি হয়ে গেছে!'
            : 'Full chapter textbook notes are ready!',
        );
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Failed to generate master notes.');
        }
      } finally {
        setGeneratingMasterNotesId((curr) => (curr === targetLesson.id ? null : curr));
      }
    },
    [showToast, updateLesson],
  );

  // Generate flashcards & quiz quietly in the background so classroom opens immediately
  const generateLessonExtras = useCallback(
    async (targetLesson: Lesson) => {
      setGeneratingExtrasId(targetLesson.id);
      try {
        const res = await fetch('/api/lesson/extras', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: targetLesson.title,
            subject: targetLesson.subject,
            overview: targetLesson.overview,
            language: targetLesson.language,
            depth: targetLesson.depth,
            sectionHeadings: targetLesson.noteSections.map((s) => s.heading),
          }),
        });
        if (!res.ok) return;
        const data = await parseJsonResponse<{
          flashcards?: Lesson['flashcards'];
          quiz?: Lesson['quiz'];
          error?: string;
        }>(res, targetLesson.language);
        if (data.flashcards?.length || data.quiz?.length) {
          updateLesson(targetLesson.id, (prev) => ({
            ...prev,
            flashcards: data.flashcards && data.flashcards.length > 0 ? data.flashcards : prev.flashcards,
            quiz: data.quiz && data.quiz.length > 0 ? data.quiz : prev.quiz,
          }));
        }
      } catch {
        // Silent background enhancement
      } finally {
        setGeneratingExtrasId((curr) => (curr === targetLesson.id ? null : curr));
      }
    },
    [updateLesson],
  );

  // Create a new lesson and automatically kick off background quiz/flashcards + deep textbook notes
  const handleGenerateLesson = useCallback(
    async (params: {
      sourceType: SourceType;
      content: string;
      titleHint?: string;
      language: LessonLanguage;
      depth: LessonDepth;
      fileData?: UploadedFilePayload;
    }) => {
      stopSpeaking();
      setIsGenerating(true);
      setGenerationError(null);
      setGenerationStage(
        params.sourceType === 'youtube'
          ? 'Checking YouTube lecture & opening your live classroom...'
          : params.sourceType === 'url'
          ? 'Reading webpage & opening your live classroom...'
          : params.sourceType === 'file'
          ? 'Reading your file & opening your live classroom...'
          : 'Starting your live voice tutor & laser smartboard...',
      );

      try {
        const res = await fetch('/api/lesson/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await parseJsonResponse<{ lesson?: Lesson; error?: string }>(res, params.language);
        if (!res.ok || !data.lesson) {
          throw new Error(data.error || 'Could not build lesson. Please try again.');
        }

        const newLesson = data.lesson;
        setLessons((prev) => [newLesson, ...prev]);
        setActiveLessonId(newLesson.id);
        setActiveStrictSession(null);
        setActiveParentMode(null);
        setTransientLesson(null);
        setActiveView('classroom');
        showToast(
          newLesson.language === 'bn'
            ? 'রেডি! এখন Start Live Class চেপে লাইভ পড়া শুরু করো।'
            : 'Ready! Tap Start Live Class to begin.',
        );

        // Run flashcards/quiz and exhaustive textbook notes in parallel while student studies live
        void generateLessonExtras(newLesson);
        void generateMasterNotes(newLesson, true);
      } catch (err) {
        setGenerationError(err instanceof Error ? err.message : 'Something went wrong while building the lesson.');
      } finally {
        setIsGenerating(false);
        setGenerationStage('');
      }
    },
    [generateLessonExtras, generateMasterNotes, showToast, stopSpeaking],
  );

  // Expand a single note section deeper
  const handleExpandSection = useCallback(
    async (sectionId: string, section: NoteSection) => {
      if (!activeLesson) return;
      setExpandingSectionId(sectionId);
      try {
        const res = await fetch('/api/lesson/expand-note', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lessonTitle: activeLesson.title,
            heading: section.heading,
            summary: section.summary,
            language: activeLesson.language,
          }),
        });
        const data = await parseJsonResponse<{
          extraPoints?: string[];
          workedExample?: string;
          mnemonic?: string;
          error?: string;
        }>(res, activeLesson.language);
        if (!res.ok) {
          throw new Error(data.error || 'Could not expand this note section.');
        }

        updateLesson(activeLesson.id, (prev) => ({
          ...prev,
          noteSections: prev.noteSections.map((sec) =>
            sec.id === sectionId
              ? {
                  ...sec,
                  detailedPoints: [...sec.detailedPoints, ...(data.extraPoints ?? [])],
                  example: data.workedExample
                    ? `${sec.example ? `${sec.example}\n\n` : ''}${data.workedExample}`
                    : sec.example,
                  examTip: data.mnemonic
                    ? `${sec.examTip ? `${sec.examTip} · ` : ''}Mnemonic: ${data.mnemonic}`
                    : sec.examTip,
                }
              : sec,
          ),
        }));
        showToast('Added deeper points and worked example.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to expand note.');
      } finally {
        setExpandingSectionId(null);
      }
    },
    [activeLesson, showToast, updateLesson],
  );

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, [stopSpeaking]);

  const handleUpdateBookProgress = useCallback((patch: Partial<BookClassProgress>) => {
    setBookProgress((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleStartStrictClass = useCallback(
    (session: StrictClassSession) => {
      stopSpeaking();
      const lang = settings.defaultLanguage;
      const now = Date.now();
      const shell: Lesson = {
        id: `strict-${now}`,
        title: `${session.chapterTitle} — ${session.subtopic.title}`,
        subject: `${session.bookTitle} (${session.author})`,
        sourceType: 'topic',
        sourceLabel: session.bookTitle,
        sourceUrl: session.driveFileId
          ? `https://drive.google.com/file/d/${session.driveFileId}/view`
          : undefined,
        language: lang,
        depth: 'mastery',
        estimatedMinutes: session.targetMinutes,
        overview:
          lang === 'bn'
            ? `${session.bookTitle} বইয়ের "${session.chapterTitle}" অধ্যায়ের "${session.subtopic.title}" সাব-টপিকের গভীর লাইভ ক্লাস। শেষ পর্যন্ত মন দিয়ে শিখুন এবং মৌখিক ভাইভা টেস্ট দিন।`
            : `Deep live class on "${session.subtopic.title}" from ${session.bookTitle} — ${session.chapterTitle}. Complete the concepts and live oral viva to unlock homework.`,
        keyTakeaways: session.subtopic.keyConcepts,
        examPitfalls: [],
        steps: session.subtopic.keyConcepts.map((concept, idx) => ({
          stepNumber: idx + 1,
          title: concept,
          conceptTag: session.chapterTitle,
          spokenScript: '',
          keyPoints: [concept],
          formulas: idx === 0 ? session.subtopic.formulasFocus : [],
          diagramNodes: [],
          analogy: '',
          memoryHook: '',
          checkpointQuestion: '',
          checkpointAnswer: '',
        })),
        noteSections: [
          {
            id: `sec-strict-${now}`,
            heading: session.subtopic.title,
            summary: `${session.bookTitle} · ${session.chapterTitle}`,
            detailedPoints: session.subtopic.keyConcepts,
            formulasOrRules: session.subtopic.formulasFocus,
            example: '',
            examTip: '',
          },
        ],
        flashcards: [],
        quiz: [],
        citations: [],
        doubts: [],
        currentStepIndex: 0,
        createdAt: now,
        updatedAt: now,
      };
      setTransientLesson(shell);
      setActiveStrictSession(session);
      setActiveParentMode(null);
      setActiveView('classroom');
    },
    [settings.defaultLanguage, stopSpeaking],
  );

  const handleStartParentReport = useCallback(
    (pendingSummary: string) => {
      stopSpeaking();
      const lang = settings.defaultLanguage;
      const now = Date.now();
      const studentName = bookProgress.studentName.trim() || 'Student';
      const shell: Lesson = {
        id: `parent-${now}`,
        title: lang === 'bn' ? 'অভিভাবকের সাথে লাইভ রিপোর্ট' : 'Parent Homework Report',
        subject: 'Parent Accountability',
        sourceType: 'topic',
        sourceLabel: 'StudAstra Homework Tracker',
        language: lang,
        depth: 'quick',
        estimatedMinutes: 5,
        overview: pendingSummary,
        keyTakeaways: [],
        examPitfalls: [],
        steps: [],
        noteSections: [],
        flashcards: [],
        quiz: [],
        citations: [],
        doubts: [],
        currentStepIndex: 0,
        createdAt: now,
        updatedAt: now,
      };
      setTransientLesson(shell);
      setActiveStrictSession(null);
      setActiveParentMode({ pendingSummary, studentName });
      setActiveView('classroom');
    },
    [bookProgress.studentName, settings.defaultLanguage, stopSpeaking],
  );

  const handleStrictClassCompleted = useCallback(
    async (vivaScore: number, _feedback: string, session: StrictClassSession) => {
      const subtopicKey = `${session.bookId}::${session.chapterTitle}::${session.subtopic.title}`;
      setBookProgress((prev) => ({
        ...prev,
        completedSubtopicKeys: prev.completedSubtopicKeys.includes(subtopicKey)
          ? prev.completedSubtopicKeys
          : [...prev.completedSubtopicKeys, subtopicKey],
        vivaScores: { ...prev.vivaScores, [subtopicKey]: vivaScore },
        totalStudyMinutes: prev.totalStudyMinutes + session.targetMinutes,
      }));

      const lang = settings.defaultLanguage;
      try {
        const res = await fetch('/api/books/homework', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookTitle: session.bookTitle,
            chapterTitle: session.chapterTitle,
            subtopicTitle: session.subtopic.title,
            sourceBookForHw: session.sourceBookForHw,
            count: session.hwCount,
            language: lang,
          }),
        });
        const data = await parseJsonResponse<{
          problems?: Array<{
            number: number;
            question: string;
            hint: string;
            sourceBook: string;
            difficulty: 'easy' | 'medium' | 'hard';
          }>;
          error?: string;
        }>(res, lang);

        if (res.ok && data.problems && data.problems.length > 0) {
          const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
          const problems: HomeworkProblem[] = data.problems.map((p, idx) => ({
            id: `hw-p-${Date.now()}-${idx}`,
            number: p.number ?? idx + 1,
            question: p.question,
            hint: p.hint || '',
            sourceBook: p.sourceBook || session.sourceBookForHw,
            difficulty: p.difficulty || 'medium',
            completed: false,
          }));
          const assignment: HomeworkAssignment = {
            id: `hw-${Date.now()}`,
            bookId: session.bookId,
            bookTitle: session.bookTitle,
            chapterTitle: session.chapterTitle,
            subtopicTitle: session.subtopic.title,
            assignedAt: Date.now(),
            dueDate: tomorrow,
            problems,
          };
          setHomework((prev) => [assignment, ...prev]);
          showToast(
            lang === 'bn'
              ? `ভাইভা পাস (${vivaScore}%)! ${problems.length}টি হোমওয়ার্ক Books ট্যাবে যোগ হয়েছে।`
              : `Viva passed (${vivaScore}%)! ${problems.length} homework problems added under Books.`,
          );
          return;
        }
      } catch {
        // Still toast viva pass even if HW generation fails transiently
      }
      showToast(
        lang === 'bn'
          ? `ভাইভা পাস (${vivaScore}%)! এখন চাইলে ক্লাস শেষ করতে পারো।`
          : `Viva passed (${vivaScore}%)! You may now end the class.`,
      );
    },
    [settings.defaultLanguage, showToast],
  );

  const handleToggleProblemDone = useCallback((assignmentId: string, problemId: string) => {
    setHomework((prev) =>
      prev.map((hw) =>
        hw.id === assignmentId
          ? {
              ...hw,
              problems: hw.problems.map((p) =>
                p.id === problemId ? { ...p, completed: !p.completed } : p,
              ),
            }
          : hw,
      ),
    );
  }, []);

  const handleDeleteHomework = useCallback(
    (assignmentId: string) => {
      setHomework((prev) => prev.filter((hw) => hw.id !== assignmentId));
      showToast(settings.defaultLanguage === 'bn' ? 'হোমওয়ার্ক মুছে ফেলা হয়েছে।' : 'Homework deleted.');
    },
    [settings.defaultLanguage, showToast],
  );

  const handleSolveProblemWithTutor = useCallback(
    (question: string, sourceBook: string) => {
      void handleGenerateLesson({
        sourceType: 'topic',
        content: question,
        titleHint: sourceBook,
        language: settings.defaultLanguage,
        depth: 'quick',
      });
    },
    [handleGenerateLesson, settings.defaultLanguage],
  );

  const handleOpenLesson = (lesson: Lesson, tab: 'classroom' | 'notes' | 'practice') => {
    stopSpeaking();
    setActiveStrictSession(null);
    setActiveParentMode(null);
    setTransientLesson(null);
    setActiveLessonId(lesson.id);
    setActiveView(tab);
  };

  const handleStartDoubtClass = useCallback(
    (doubtLesson: Lesson) => {
      stopSpeaking();
      setActiveStrictSession(null);
      setActiveParentMode(null);
      setTransientLesson(null);
      setLessons((prev) => {
        const exists = prev.some((l) => l.id === doubtLesson.id);
        return exists ? prev : [doubtLesson, ...prev];
      });
      setActiveLessonId(doubtLesson.id);
      setActiveView('classroom');
      showToast(
        doubtLesson.language === 'bn'
          ? `${doubtLesson.steps.length}টি ডাউট প্রস্তুত! Start Live Class চাপো।`
          : `${doubtLesson.steps.length} doubts ready! Tap Start Live Class.`,
      );
    },
    [showToast, stopSpeaking],
  );

  const classroomLesson = transientLesson ?? activeLesson;

  const navItems: Array<{ id: ActiveView; label: string; disabled?: boolean }> = [
    { id: 'books', label: 'Books' },
    { id: 'doubts', label: 'Doubts' },
    { id: 'classroom', label: 'Classroom', disabled: !classroomLesson },
    { id: 'notes', label: 'Notes', disabled: !activeLesson },
    { id: 'practice', label: 'Practice', disabled: !activeLesson },
    { id: 'library', label: 'Library' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#f7f8fa] dark:bg-[#0b1120] text-slate-900 dark:text-slate-100 overflow-x-hidden">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[#f7f8fa]/95 dark:bg-[#0b1120]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1400px] h-full mx-auto px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
          {/* Zone 1: Single wordmark element */}
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              setActiveStrictSession(null);
              setActiveParentMode(null);
              setTransientLesson(null);
              setActiveView('studio');
            }}
            className="font-display text-sm sm:text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            StudAstra AI teacher
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav className="hidden lg:flex items-center gap-5 xl:gap-7 text-sm font-medium">
            {navItems.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.id === 'books' || item.id === 'library') {
                      setActiveStrictSession(null);
                      setActiveParentMode(null);
                      setTransientLesson(null);
                    }
                    setActiveView(item.id);
                  }}
                  className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    active
                      ? 'text-blue-600 dark:text-blue-400 underline underline-offset-8 decoration-2'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setActiveStrictSession(null);
                setActiveParentMode(null);
                setTransientLesson(null);
                setActiveView('studio');
              }}
              className="px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              New Lesson
            </button>
          </div>
        </div>
      </header>

      {/* Compact mobile/tablet nav bar below header */}
      <nav className="lg:hidden no-print border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 flex items-center justify-around text-xs font-medium overflow-x-auto">
        {navItems.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => setActiveView(item.id)}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 ${
                active
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      <main className="flex-1">
        {activeView === 'studio' && (
          <LessonStudio
            defaultLanguage={settings.defaultLanguage}
            isGenerating={isGenerating}
            generationStage={generationStage}
            error={generationError}
            recentLessons={lessons}
            onGenerate={handleGenerateLesson}
            onOpenLesson={handleOpenLesson}
            onDeleteLesson={(lessonId) => {
              setLessons((prev) => prev.filter((l) => l.id !== lessonId));
              if (activeLessonId === lessonId) {
                setActiveLessonId(null);
              }
              showToast('Saved lesson & notes deleted.');
            }}
            onClearError={() => setGenerationError(null)}
          />
        )}

        {activeView === 'books' && (
          <BookClassesView
            language={settings.defaultLanguage}
            progress={bookProgress}
            homework={homework}
            onUpdateProgress={handleUpdateBookProgress}
            onStartStrictClass={handleStartStrictClass}
            onStartParentReport={handleStartParentReport}
            onToggleProblemDone={handleToggleProblemDone}
            onDeleteHomework={handleDeleteHomework}
            onSolveProblemWithTutor={handleSolveProblemWithTutor}
          />
        )}

        {activeView === 'doubts' && (
          <DoubtSolverView
            defaultLanguage={settings.defaultLanguage}
            pastDoubtLessons={lessons.filter((l) => l.isDoubtBatch)}
            onStartDoubtClass={handleStartDoubtClass}
            onDeleteLesson={(lessonId) => {
              setLessons((prev) => prev.filter((l) => l.id !== lessonId));
              if (activeLessonId === lessonId) {
                setActiveLessonId(null);
              }
              showToast(
                settings.defaultLanguage === 'bn'
                  ? 'ডাউট ক্লাসটি মুছে ফেলা হয়েছে।'
                  : 'Doubt class deleted.',
              );
            }}
          />
        )}

        {activeView === 'classroom' && classroomLesson && (
          <LiveClassroom
            lesson={classroomLesson}
            teacherVoice={settings.teacherVoice}
            isGeneratingMasterNotes={generatingMasterNotesId === classroomLesson.id}
            strictSession={activeStrictSession}
            parentMode={activeParentMode}
            onStrictClassCompleted={handleStrictClassCompleted}
            onExitParentMode={() => {
              setActiveParentMode(null);
              setTransientLesson(null);
              setActiveView('books');
            }}
            onOpenNotes={() => setActiveView('notes')}
            onOpenPractice={() => setActiveView('practice')}
          />
        )}

        {activeView === 'notes' && activeLesson && (
          <NotesView
            lesson={activeLesson}
            isGeneratingMasterNotes={generatingMasterNotesId === activeLesson.id}
            onGenerateMasterNotes={() => generateMasterNotes(activeLesson, false)}
            onDeleteMasterNotes={() => {
              updateLesson(activeLesson.id, (prev) => ({
                ...prev,
                masterNotesMarkdown: undefined,
                masterNotesGeneratedAt: undefined,
              }));
              showToast('Master notes deleted.');
            }}
            onDeleteLesson={() => {
              const targetId = activeLesson.id;
              setLessons((prev) => prev.filter((l) => l.id !== targetId));
              setActiveLessonId(null);
              setActiveView('studio');
              showToast('Lesson & saved notes deleted.');
            }}
            onSpeakText={(txt) => speakText(txt, activeLesson.language)}
            onExpandSection={handleExpandSection}
            expandingSectionId={expandingSectionId}
          />
        )}

        {activeView === 'practice' && activeLesson && (
          <PracticeView
            lesson={activeLesson}
            isGeneratingExtras={generatingExtrasId === activeLesson.id}
            onToggleFlashcardMastered={(cardId) =>
              updateLesson(activeLesson.id, (prev) => ({
                ...prev,
                flashcards: prev.flashcards.map((c) =>
                  c.id === cardId ? { ...c, mastered: !c.mastered } : c,
                ),
              }))
            }
            onQuizCompleted={(scorePct) => {
              updateLesson(activeLesson.id, (prev) => ({
                ...prev,
                quizBestScore:
                  prev.quizBestScore !== undefined ? Math.max(prev.quizBestScore, scorePct) : scorePct,
                quizCompletedCount: (prev.quizCompletedCount ?? 0) + 1,
              }));
              showToast(`Quiz saved: ${scorePct}%`);
            }}
          />
        )}

        {activeView === 'library' && (
          <LibraryView
            lessons={lessons}
            settings={settings}
            onUpdateSettings={updateSettings}
            onOpenLesson={handleOpenLesson}
            onToggleBookmark={(lessonId) =>
              updateLesson(lessonId, (prev) => ({ ...prev, bookmarked: !prev.bookmarked }))
            }
            onDeleteLesson={(lessonId) => {
              setLessons((prev) => prev.filter((l) => l.id !== lessonId));
              if (activeLessonId === lessonId) {
                setActiveLessonId(null);
                setActiveView('studio');
              }
              showToast('Lesson & saved notes deleted.');
            }}
            onClearAllLessons={() => {
              setLessons([]);
              setActiveLessonId(null);
              setActiveView('studio');
              showToast('All saved lessons & notes deleted.');
            }}
            onCreateNew={() => setActiveView('studio')}
          />
        )}
      </main>

      {/* Quiet Footer with Theme Switcher */}
      <footer className="no-print border-t border-slate-200 dark:border-slate-800 mt-10">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>StudAstra AI teacher · Real-time voice tutor &amp; full-chapter notes</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            >
              {settings.theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{settings.theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Subtle transient toast notification */}
      {toast && (
        <div
          role="status"
          className="no-print fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
