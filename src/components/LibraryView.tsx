import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Mic,
  Moon,
  Search,
  Sun,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { Lesson } from '../types/lesson';
import type { AppSettings } from '../utils/storage';

interface LibraryViewProps {
  lessons: Lesson[];
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenLesson: (lesson: Lesson, tab: 'classroom' | 'notes' | 'practice') => void;
  onToggleBookmark: (lessonId: string) => void;
  onDeleteLesson: (lessonId: string) => void;
  onClearAllLessons: () => void;
  onCreateNew: () => void;
}

const LANGUAGE_LABELS: Record<string, string> = {
  bn: 'বাংলা',
  banglish: 'Banglish',
  en: 'English',
  hi: 'हिन्दी',
};

const VOICE_COMMANDS = [
  { command: '"আরও সহজ করে বোঝাও" / "Explain simpler"', action: 'Re-explains the idea using a fresh everyday story' },
  { command: '"একটা উদাহরণ দাও" / "Give an example"', action: 'Walks through a concrete numerical or example aloud' },
  { command: '"আমাকে প্রশ্ন করো" / "Quiz me"', action: 'Tests your understanding with a live verbal question' },
  { command: '"থামো, প্রশ্ন আছে" / Just start speaking', action: 'Stops immediately and listens to your doubt' },
  { command: '"পরের টপিক পড়াও" / "Next subtopic"', action: 'Smoothly continues to the next chapter section' },
  { command: 'Show Question Photo button', action: 'Lets the live tutor see & solve handwritten problems' },
];

const COSMIC_IMAGE = '/src/assets/images/cosmic_orbit_learning_1797677773866.jpg';

export default function LibraryView({
  lessons,
  settings,
  onUpdateSettings,
  onOpenLesson,
  onToggleBookmark,
  onDeleteLesson,
  onClearAllLessons,
  onCreateNew,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [orbitImgFailed, setOrbitImgFailed] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lessons.filter((l) => {
      if (onlyBookmarked && !l.bookmarked) return false;
      if (!q) return true;
      return (
        l.title.toLowerCase().includes(q) ||
        l.subject.toLowerCase().includes(q) ||
        l.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [lessons, query, onlyBookmarked]);

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 space-y-12">
      {/* Header & filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Personal Study Library · Saved on this device
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Your Lessons &amp; Preferences
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search lessons..."
              className="pl-9 pr-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
          <button
            type="button"
            onClick={() => setOnlyBookmarked((b) => !b)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              onlyBookmarked
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span>Saved Only</span>
          </button>

          {lessons.length > 0 && (
            confirmClearAll ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs">
                <span className="text-red-800 dark:text-red-300 font-medium">Delete all?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearAll(false);
                    onClearAllLessons();
                  }}
                  className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-1.5 py-0.5 text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete All</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Saved Lessons Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch">
          <div className="md:col-span-7 p-8 sm:p-10 flex flex-col justify-center space-y-4">
            <BookOpen className="w-8 h-8 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              {lessons.length === 0 ? 'Your library is ready for your first lecture' : 'No lessons match your search'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-md">
              {lessons.length === 0
                ? 'Paste a YouTube lecture link, upload class notes, or enter any chapter topic. Every lesson, note sheet, and quiz is saved automatically right here for free.'
                : 'Try clearing your search filter to see all saved lessons.'}
            </p>
            <div>
              <button
                type="button"
                onClick={onCreateNew}
                className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
              >
                Create First Lesson
              </button>
            </div>
          </div>
          <div className="md:col-span-5 min-h-[200px] bg-slate-50 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
            {!orbitImgFailed ? (
              <img
                src={COSMIC_IMAGE}
                alt="Minimal orbital geometry illustration"
                referrerPolicy="no-referrer"
                onError={() => setOrbitImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-32 h-32 rounded-full border border-blue-200 dark:border-blue-900" />
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((lesson) => {
            const stepNum = Math.min(lesson.currentStepIndex + 1, Math.max(lesson.steps.length, 1));
            return (
              <article
                key={lesson.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4 hover:border-blue-400 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {lesson.subject} · {LANGUAGE_LABELS[lesson.language] || lesson.language}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(lesson.id)}
                        aria-label={lesson.bookmarked ? 'Remove bookmark' : 'Bookmark lesson'}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          lesson.bookmarked
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        }`}
                      >
                        <Bookmark className={`w-4 h-4 ${lesson.bookmarked ? 'fill-current' : ''}`} />
                      </button>
                      {pendingDeleteId === lesson.id ? (
                        <div className="inline-flex items-center gap-1 text-[11px]">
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
                            className="px-1.5 py-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(lesson.id)}
                          aria-label="Delete lesson"
                          title="Delete saved lesson & notes"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2">
                    {lesson.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                    {lesson.overview}
                  </p>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>Step {stepNum} / {lesson.steps.length || 1}</span>
                    <span>
                      {lesson.quizBestScore !== undefined ? `Best Quiz ${lesson.quizBestScore}%` : `${lesson.quiz.length} Quiz Qs`}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenLesson(lesson, 'classroom')}
                      className="px-2.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                    >
                      Teach
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenLesson(lesson, 'notes')}
                      className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 transition-colors cursor-pointer"
                    >
                      Notes
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenLesson(lesson, 'practice')}
                      className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400 transition-colors cursor-pointer"
                    >
                      Quiz
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Voice Commands & Preferences Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-8 border-t border-slate-200 dark:border-slate-800">
        {/* Hands-Free Voice Commands Guide */}
        <div className="lg:col-span-7 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Mic className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <span>Hands-Free Voice Commands</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Turn on Voice Mode in the Classroom to navigate and ask doubts without clicking inside this app. For device security, web browsers only allow voice control inside the app window rather than controlling external phone or desktop apps.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {VOICE_COMMANDS.map((vc) => (
              <div key={vc.command} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm">
                <span className="font-medium text-slate-900 dark:text-white">{vc.command}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">{vc.action}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Teacher Settings */}
        <div className="lg:col-span-5 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              Teacher Preferences
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Customize appearance and your default spoken tutor voice.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">Theme</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Switch light or dark classroom board</p>
              </div>
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {settings.theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{settings.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Teacher Voice</span>
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Spoken persona for live teaching</p>
              </div>
              <select
                value={settings.teacherVoice}
                onChange={(e) => onUpdateSettings({ teacherVoice: e.target.value as AppSettings['teacherVoice'] })}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white cursor-pointer"
              >
                <option value="Kore">Kore (Warm)</option>
                <option value="Puck">Puck (Energetic)</option>
                <option value="Zephyr">Zephyr (Calm)</option>
                <option value="Charon">Charon (Deep)</option>
                <option value="Fenrir">Fenrir (Steady)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">Default Language</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Preferred language for new lessons</p>
              </div>
              <select
                value={settings.defaultLanguage}
                onChange={(e) => onUpdateSettings({ defaultLanguage: e.target.value as AppSettings['defaultLanguage'] })}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white cursor-pointer"
              >
                <option value="bn">বাংলা</option>
                <option value="banglish">Banglish</option>
                <option value="en">English</option>
                <option value="hi">हिन्दी</option>
              </select>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
