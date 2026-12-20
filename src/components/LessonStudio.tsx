import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileText,
  Globe,
  Loader2,
  Mic,
  PlayCircle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Lesson,
  LessonDepth,
  LessonLanguage,
  SourceType,
  UploadedFilePayload,
} from '../types/lesson';
import { compressImageIfNeeded } from '../utils/imageCompress';

interface LessonStudioProps {
  defaultLanguage: LessonLanguage;
  isGenerating: boolean;
  generationStage: string;
  error: string | null;
  recentLessons: Lesson[];
  onGenerate: (params: {
    sourceType: SourceType;
    content: string;
    titleHint?: string;
    language: LessonLanguage;
    depth: LessonDepth;
    fileData?: UploadedFilePayload;
  }) => void;
  onOpenLesson: (lesson: Lesson, tab: 'classroom' | 'notes' | 'practice') => void;
  onDeleteLesson: (lessonId: string) => void;
  onClearError: () => void;
}

const SOURCE_TABS: Array<{ id: SourceType; label: string; icon: React.ReactNode }> = [
  { id: 'youtube', label: 'YouTube', icon: <PlayCircle className="w-4 h-4" /> },
  { id: 'topic', label: 'Topic', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'url', label: 'Web Link', icon: <Globe className="w-4 h-4" /> },
  { id: 'text', label: 'Paste Text', icon: <FileText className="w-4 h-4" /> },
  { id: 'file', label: 'Image / PDF', icon: <Upload className="w-4 h-4" /> },
];

const STARTER_TOPICS: Array<{ label: string; topic: string; subject: string }> = [
  { label: "Newton's Laws of Motion", topic: "Newton's Laws of Motion with real-life examples and numericals", subject: 'Physics' },
  { label: 'Thermodynamics First Law', topic: 'First Law of Thermodynamics, internal energy, heat, and work', subject: 'Physics' },
  { label: 'Photosynthesis Light Reaction', topic: 'Photosynthesis: Light reaction, ATP, NADPH, and Calvin cycle', subject: 'Biology' },
  { label: 'Quadratic Equations', topic: 'Quadratic equations, discriminant, roots, and factoring shortcuts', subject: 'Mathematics' },
];

const LANGUAGE_LABELS: Record<LessonLanguage, string> = {
  bn: 'বাংলা',
  banglish: 'Banglish',
  en: 'English',
  hi: 'हिन्दी',
};

const DEPTH_LABELS: Record<LessonDepth, string> = {
  quick: 'Quick Revision',
  detailed: 'Detailed Lesson',
  mastery: 'Exam Mastery',
};

const HERO_IMAGE = '/src/assets/images/hero_study_whiteboard_1797677774091.jpg';

export default function LessonStudio({
  defaultLanguage,
  isGenerating,
  generationStage,
  error,
  recentLessons,
  onGenerate,
  onOpenLesson,
  onDeleteLesson,
  onClearError,
}: LessonStudioProps) {
  const [sourceType, setSourceType] = useState<SourceType>('youtube');
  const [content, setContent] = useState('');
  const [titleHint, setTitleHint] = useState('');
  const [language, setLanguage] = useState<LessonLanguage>(defaultLanguage);
  const [depth, setDepth] = useState<LessonDepth>('detailed');
  const [fileData, setFileData] = useState<UploadedFilePayload | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const titleHintRef = useRef<HTMLInputElement | null>(null);

  const isLiveYouTubeUrl = sourceType === 'youtube' && /\/live\//i.test(content);
  const needsTitleHint = Boolean(error && /অপশনাল বক্স|optional box|title or topic|ভিডিওটির নাম/i.test(error));

  useEffect(() => {
    if (!isGenerating) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  useEffect(() => {
    if (needsTitleHint && titleHintRef.current) {
      titleHintRef.current.focus();
    }
  }, [needsTitleHint]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      setFileError('Please choose a file under 12 MB.');
      return;
    }
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setFileError('Supported formats: PNG, JPG, WebP, or PDF.');
      return;
    }
    try {
      const processed = await compressImageIfNeeded(file, 1600, 0.84);
      setFileData({ name: processed.name, mimeType: processed.mimeType, data: processed.data });
      if (!titleHint) {
        setTitleHint(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch {
      setFileError('Could not read that file. Please try again.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onClearError();
    setFileError(null);

    if (sourceType === 'file') {
      if (!fileData) {
        setFileError('Please upload an image or PDF of your lecture or notes.');
        return;
      }
      onGenerate({
        sourceType: 'file',
        content: content.trim(),
        titleHint: titleHint.trim() || undefined,
        language,
        depth,
        fileData,
      });
      return;
    }

    if (!content.trim()) {
      setFileError(
        sourceType === 'youtube'
          ? 'Paste a YouTube lecture link to begin.'
          : sourceType === 'url'
          ? 'Paste a webpage or article link to begin.'
          : sourceType === 'text'
          ? 'Paste lecture text or transcript to begin.'
          : 'Enter a topic or chapter name to begin.',
      );
      return;
    }

    onGenerate({
      sourceType,
      content: content.trim(),
      titleHint: titleHint.trim() || undefined,
      language,
      depth,
    });
  };

  const handleQuickStarter = (topicText: string) => {
    setSourceType('topic');
    setContent(topicText);
    setTitleHint('');
    onClearError();
    setFileError(null);
    onGenerate({
      sourceType: 'topic',
      content: topicText,
      language,
      depth,
    });
  };

  const placeholderText: Record<SourceType, string> = {
    youtube: 'https://www.youtube.com/watch?v=... (paste any lecture link)',
    topic: 'e.g., Electromagnetic Induction, Organic Mechanisms, Calculus Limits',
    url: 'https://... (paste an article, textbook page, or Wikipedia link)',
    text: 'Paste your lecture transcript, rough class notes, or textbook excerpt here...',
    file: 'Optional: Add focus instructions (e.g., "Explain derivations step by step")',
  };

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 sm:py-12 space-y-14">
      {/* Hero 2-column split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
          <div className="space-y-3">
            <p className="text-xs font-medium tracking-wide text-blue-700 dark:text-blue-400">
              Personal Live Tutor · Detailed Notes · Hands-Free Voice
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
              Turn any lecture into live lessons and exam-ready notes.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Share a YouTube link, article, topic, or class notes. StudAstra AI teacher builds complete structured notes, explains every step aloud on a whiteboard, answers your doubts live, and quizzes you for mastery.
            </p>
          </div>

          {/* Composer Card */}
          <form
            onSubmit={handleSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm"
          >
            {/* Segmented source selector */}
            <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
              {SOURCE_TABS.map((tab) => {
                const active = sourceType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => {
                      setSourceType(tab.id);
                      setFileError(null);
                      onClearError();
                    }}
                    className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Source Input */}
            <div className="space-y-3">
              {sourceType === 'file' ? (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    className="hidden"
                    onChange={handleFilePick}
                  />
                  {fileData ? (
                    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{fileData.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{fileData.mimeType}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setFileData(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        aria-label="Remove file"
                        className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-7 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 hover:border-blue-500 dark:hover:border-blue-400 transition-colors flex flex-col items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        Upload lecture photo, diagram, or PDF
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        PNG, JPG, WebP, or PDF up to 12 MB
                      </span>
                    </button>
                  )}
                  <input
                    type="text"
                    value={content}
                    disabled={isGenerating}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder={placeholderText.file}
                    className="w-full px-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              ) : sourceType === 'text' ? (
                <textarea
                  rows={4}
                  value={content}
                  disabled={isGenerating}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder={placeholderText.text}
                  className="w-full px-4 py-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-y"
                />
              ) : (
                <input
                  type="text"
                  value={content}
                  disabled={isGenerating}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder={placeholderText[sourceType]}
                  className="w-full px-4 py-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              )}

              <input
                ref={titleHintRef}
                type="text"
                value={titleHint}
                disabled={isGenerating}
                onChange={(e) => setTitleHint(e.target.value)}
                placeholder={
                  sourceType === 'youtube'
                    ? 'Optional: Video title or exam level (e.g., Class 11 JEE, HSC Physics)'
                    : 'Optional: Your goal or class level (e.g., Class 10, NEET, University)'
                }
                className={`w-full px-4 py-2.5 text-xs rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-colors ${
                  needsTitleHint
                    ? 'border-amber-500 ring-2 ring-amber-500/30'
                    : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500/40'
                }`}
              />
              {isLiveYouTubeUrl && !titleHint.trim() && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  {language === 'bn'
                    ? 'টিপস: YouTube লাইভ লিংক অনেক সময় ব্লক থাকে — উপরের বক্সে টপিক বা ভিডিওর নাম লিখলে সাথে সাথেই ক্লাস শুরু হবে।'
                    : 'Tip: YouTube often blocks live links — add the video title or topic above for an instant start.'}
                </p>
              )}
            </div>

            {/* Language, Depth & Primary Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium">Language</span>
                  <select
                    value={language}
                    disabled={isGenerating}
                    onChange={(e) => setLanguage(e.target.value as LessonLanguage)}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 cursor-pointer"
                  >
                    {(Object.keys(LANGUAGE_LABELS) as LessonLanguage[]).map((lang) => (
                      <option key={lang} value={lang}>
                        {LANGUAGE_LABELS[lang]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-medium">Depth</span>
                  <select
                    value={depth}
                    disabled={isGenerating}
                    onChange={(e) => setDepth(e.target.value as LessonDepth)}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 cursor-pointer"
                  >
                    {(Object.keys(DEPTH_LABELS) as LessonDepth[]).map((d) => (
                      <option key={d} value={d}>
                        {DEPTH_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <button
                type="submit"
                disabled={isGenerating}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-70 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="tabular-nums">
                      Starting{elapsedSeconds > 0 ? ` (${elapsedSeconds}s)` : '...'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>Build Lesson &amp; Teach</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>

            {isGenerating && (
              <p className="text-xs text-blue-700 dark:text-blue-400 font-medium">
                {generationStage || 'Opening live voice tutor & laser smartboard...'} Full textbook notes will keep building in the background.
              </p>
            )}

            {(fileError || error) && (
              <div className="px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                {fileError || error}
              </div>
            )}
          </form>

          {/* Quick starter topics */}
          <div className="space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Or start immediately with a live AI-generated lesson:
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {STARTER_TOPICS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => handleQuickStarter(item.topic)}
                  className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline underline-offset-4 decoration-slate-300 dark:decoration-slate-700 hover:decoration-blue-500 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right visual anchor */}
        <div className="lg:col-span-5 flex flex-col">
          <div className="relative flex-1 min-h-[280px] lg:min-h-0 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE}
                alt="Study desk with interactive mathematical whiteboard tablet and handwritten notebook"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-slate-100 dark:bg-slate-900">
                <BookOpen className="w-10 h-10 text-blue-600 dark:text-blue-400 mb-3" />
                <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  StudAstra Live Classroom
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent p-6 text-white">
              <p className="text-xs text-slate-200 font-medium mb-1">
                Voice-First Interactive Classroom
              </p>
              <p className="text-sm font-semibold leading-snug">
                Step-by-step whiteboard teaching, real spoken explanations, and instant doubt solving in বাংলা, Banglish, English, or हिन्दी.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 4 clean capability columns below hero split */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 pt-8 border-t border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
            01. Lecture to Notes
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Extracts key concepts, formulas, worked examples, and exam pitfalls from YouTube links, webpages, PDFs, or pasted text.
          </p>
        </div>
        <div className="space-y-1.5">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
            02. Live Whiteboard Teacher
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Teaches slide by slide with visual flow diagrams, everyday analogies, memory hooks, and natural spoken audio.
          </p>
        </div>
        <div className="space-y-1.5">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <span>03. Hands-Free Voice</span>
            <Mic className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Say "next slide", "পরের ধাপ", "read again", or interrupt with any spoken doubt without touching the mouse inside the app.
          </p>
        </div>
        <div className="space-y-1.5">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
            04. Flashcards &amp; Quiz
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Locks every chapter into memory with active-recall flashcards, adaptive MCQs, explanations, and printable Markdown notes.
          </p>
        </div>
      </section>

      {/* Recent saved lessons */}
      {recentLessons.length > 0 && (
        <section className="space-y-5 pt-4 border-t border-slate-200 dark:border-slate-800">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              Continue Learning
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {recentLessons.length} saved locally
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {recentLessons.slice(0, 3).map((lesson) => {
              const stepNum = Math.min(lesson.currentStepIndex + 1, Math.max(lesson.steps.length, 1));
              return (
                <article
                  key={lesson.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-blue-400 dark:hover:border-blue-500 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {lesson.subject} · {LANGUAGE_LABELS[lesson.language]} · {lesson.estimatedMinutes} min
                      </p>
                      {pendingDeleteId === lesson.id ? (
                        <div className="inline-flex items-center gap-1 text-[11px] shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPendingDeleteId(null);
                              onDeleteLesson(lesson.id);
                            }}
                            className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="px-1 text-slate-500 hover:underline cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(lesson.id)}
                          aria-label="Delete saved lesson"
                          title="Delete lesson & notes"
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white line-clamp-2">
                      {lesson.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {lesson.overview}
                    </p>
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {lesson.steps.length > 0
                        ? `Step ${stepNum} of ${lesson.steps.length}`
                        : `${lesson.noteSections.length} sections`}
                    </span>
                    <div className="flex items-center gap-3 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => onOpenLesson(lesson, 'notes')}
                        className="text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                      >
                        Notes
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenLesson(lesson, 'classroom')}
                        className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                      >
                        Resume
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
