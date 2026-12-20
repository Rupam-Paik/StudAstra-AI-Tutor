import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  MessageCircle,
  PhoneCall,
  Trash2,
} from 'lucide-react';
import {
  BIOLOGY_DRIVE_FOLDER_URL,
  CATEGORY_LABELS,
  DRIVE_ROOT_FOLDER_URL,
  MATH_BOOK_LIBRARY,
} from '../data/mathLibrary';
import type {
  BookCategory,
  BookClassProgress,
  BookItem,
  BookSubtopic,
  HomeworkAssignment,
  StrictClassSession,
} from '../types/bookClass';
import type { LessonLanguage } from '../types/lesson';

interface BookClassesViewProps {
  language: LessonLanguage;
  progress: BookClassProgress;
  homework: HomeworkAssignment[];
  onUpdateProgress: (patch: Partial<BookClassProgress>) => void;
  onStartStrictClass: (session: StrictClassSession) => void;
  onStartParentReport: (pendingSummary: string) => void;
  onToggleProblemDone: (assignmentId: string, problemId: string) => void;
  onDeleteHomework: (assignmentId: string) => void;
  onSolveProblemWithTutor: (question: string, sourceBook: string) => void;
}

interface DriveFolderFile {
  name: string;
  url: string;
  fileId?: string;
  isFolder: boolean;
}

const MATH_PROBLEM_BANKS = [
  'I.A. Maron — Calculus of One Variable',
  'S.K. Goyal — Objective Mathematics',
  '3,000 Solved Problems in Calculus (Schaum’s)',
  'Cengage Series Illustrations & Exercises',
  'RD Sharma Objective (Main & Adv)',
  'Amit M. Agarwal — Integral Calculus',
];

const BIOLOGY_PROBLEM_BANKS = [
  'Objective Biology Vol 1 (Dr. Ali)',
  'Objective Biology Vol 2 (Dr. Ali)',
  'Arihant 27 Years NEET/AIPMT Biology Papers',
  'AIIMS Chapterwise Solved Papers (Biology)',
  'NCERT Gear Up Biology',
  'Genetics for NEET & Medical (Sanjay Khare)',
];

export default function BookClassesView({
  language,
  progress,
  homework,
  onUpdateProgress,
  onStartStrictClass,
  onStartParentReport,
  onToggleProblemDone,
  onDeleteHomework,
  onSolveProblemWithTutor,
}: BookClassesViewProps) {
  const isBn = language === 'bn' || language === 'banglish';
  const [subView, setSubView] = useState<'books' | 'homework' | 'parent'>('books');
  const [category, setCategory] = useState<'all' | BookCategory>('all');
  const [selectedBookId, setSelectedBookId] = useState<string>(MATH_BOOK_LIBRARY[0].id);
  const [selectedChapter, setSelectedChapter] = useState<string | null>(null);
  const [subtopicsCache, setSubtopicsCache] = useState<Record<string, BookSubtopic[]>>({});
  const [loadingSubtopicsKey, setLoadingSubtopicsKey] = useState<string | null>(null);
  const [subtopicError, setSubtopicError] = useState<string | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  // Live Drive subfolder browser (for S.L. Loney 23 chapter PDFs)
  const [folderFiles, setFolderFiles] = useState<Record<string, DriveFolderFile[]>>({});
  const [loadingFolderId, setLoadingFolderId] = useState<string | null>(null);

  // Pre-class Warning & Focus Contract Modal state
  const [pendingSession, setPendingSession] = useState<{
    book: BookItem;
    chapter: string;
    subtopic: BookSubtopic;
  } | null>(null);
  const [targetMinutes, setTargetMinutes] = useState<number>(120);
  const [hwCount, setHwCount] = useState<10 | 20>(10);
  const [sourceBookForHw, setSourceBookForHw] = useState<string>(MATH_PROBLEM_BANKS[0]);
  const [agreedWarning, setAgreedWarning] = useState(false);
  const [pendingDeleteHwId, setPendingDeleteHwId] = useState<string | null>(null);
  const [revealedHints, setRevealedHints] = useState<Record<string, boolean>>({});

  const selectedBook = MATH_BOOK_LIBRARY.find((b) => b.id === selectedBookId) ?? MATH_BOOK_LIBRARY[0];

  const filteredBooks = useMemo(() => {
    if (category === 'all') return MATH_BOOK_LIBRARY;
    return MATH_BOOK_LIBRARY.filter((b) => b.category === category);
  }, [category]);

  const pendingAssignments = useMemo(
    () => homework.filter((h) => h.problems.some((p) => !p.completed)),
    [homework],
  );
  const totalPendingCount = useMemo(
    () => pendingAssignments.reduce((acc, h) => acc + h.problems.filter((p) => !p.completed).length, 0),
    [pendingAssignments],
  );

  const pendingSummaryText = useMemo(() => {
    if (pendingAssignments.length === 0) return '';
    return pendingAssignments
      .map((a) => {
        const left = a.problems.filter((p) => !p.completed).length;
        return `${a.chapterTitle} (${a.subtopicTitle}): ${left}/${a.problems.length} problems left`;
      })
      .join('; ');
  }, [pendingAssignments]);

  const whatsappUrl = useMemo(() => {
    const cleanPhone = progress.parentPhone.replace(/[^\d]/g, '');
    const msg = isBn
      ? `নমস্কার, আমি StudAstra AI teacher। ${progress.studentName || 'আপনার সন্তান'}-এর এখনও ${totalPendingCount}টি হোমওয়ার্ক প্রশ্ন বাকি আছে: ${pendingSummaryText}। অনুগ্রহ করে আজ একটু বসে কাজটি শেষ করিয়ে দিন।`
      : `Hello from StudAstra AI teacher. ${progress.studentName || 'Your child'} currently has ${totalPendingCount} pending homework problem(s): ${pendingSummaryText}. Please help ensure these are completed today.`;
    return cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }, [isBn, pendingSummaryText, progress.parentPhone, progress.studentName, totalPendingCount]);

  const handleLoadChapter = async (book: BookItem, chapter: string) => {
    setSelectedChapter(chapter);
    setSubtopicError(null);
    const cacheKey = `${book.id}::${chapter}`;
    if (subtopicsCache[cacheKey]) return;

    setLoadingSubtopicsKey(cacheKey);
    try {
      const res = await fetch('/api/books/subtopics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookTitle: book.title,
          author: book.author,
          chapterTitle: chapter,
          language,
        }),
      });
      const text = await res.text();
      let data: { subtopics?: BookSubtopic[]; error?: string } = {};
      try {
        data = JSON.parse(text) as { subtopics?: BookSubtopic[]; error?: string };
      } catch {
        throw new Error(
          isBn
            ? 'সার্ভার থেকে উত্তর আসতে দেরি হয়েছে। আবার চেষ্টা করো।'
            : 'Server returned an unexpected response. Please try again.',
        );
      }
      if (!res.ok || !data.subtopics?.length) {
        throw new Error(data.error || 'Could not load chapter subtopics.');
      }
      setSubtopicsCache((prev) => ({ ...prev, [cacheKey]: data.subtopics! }));
    } catch (err) {
      setSubtopicError(err instanceof Error ? err.message : 'Failed to load subtopics.');
    } finally {
      setLoadingSubtopicsKey(null);
    }
  };

  const handleLoadDriveFolder = async (folderId: string) => {
    if (folderFiles[folderId]) return;
    setLoadingFolderId(folderId);
    try {
      const res = await fetch(`/api/drive/folder?id=${encodeURIComponent(folderId)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { files?: DriveFolderFile[] };
      if (data.files) {
        setFolderFiles((prev) => ({ ...prev, [folderId]: data.files! }));
      }
    } catch {
      // Quiet fallback to direct Drive link
    } finally {
      setLoadingFolderId(null);
    }
  };

  const activeCacheKey = selectedChapter ? `${selectedBook.id}::${selectedChapter}` : '';
  const activeSubtopics = activeCacheKey ? subtopicsCache[activeCacheKey] ?? [] : [];

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-7 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
            {isBn
              ? 'Google Drive বইয়ের লাইব্রেরি (Math ও Biology) · ২ ঘণ্টার ফোকাসড ক্লাস · লাইভ ইন্টারভিউ টেস্ট'
              : 'Attached Math & Biology Drive Libraries · Deep 2-Hr Classes · Live Viva Test'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            {isBn ? 'বই থেকে চ্যাপ্টারওয়াইজ ক্লাস শুরু করো' : 'Book Classes & Daily Practice'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setSubView('books')}
              className={`px-3.5 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'books'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {isBn ? 'চ্যাপ্টার ও বই' : 'Books & Chapters'}
            </button>
            <button
              type="button"
              onClick={() => setSubView('homework')}
              className={`px-3.5 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'homework'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {isBn ? `হোমওয়ার্ক (${totalPendingCount})` : `Homework (${totalPendingCount})`}
            </button>
            <button
              type="button"
              onClick={() => setSubView('parent')}
              className={`px-3.5 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'parent'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {isBn ? 'প্যারেন্ট রিপোর্ট' : 'Parent Mode'}
            </button>
          </div>
          <a
            href={DRIVE_ROOT_FOLDER_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-400"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Math Drive</span>
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href={BIOLOGY_DRIVE_FOLDER_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-400"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Biology Drive</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* Pending Homework Accountability Alert */}
      {totalPendingCount > 0 && subView !== 'parent' && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                {isBn
                  ? `তোমার ${totalPendingCount}টি হোমওয়ার্ক প্রশ্ন এখনও বাকি আছে!`
                  : `You have ${totalPendingCount} pending homework problem(s)!`}
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                {isBn
                  ? 'পরের ক্লাসে যাওয়ার আগে এগুলো শেষ করো, না হলে শিক্ষক অভিভাবকের সাথে কথা বলবেন।'
                  : 'Complete these before starting your next class, or let the AI teacher brief your parent.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSubView('homework')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-700 hover:bg-amber-800 text-white cursor-pointer"
            >
              {isBn ? 'হোমওয়ার্ক দেখো' : 'Open Homework'}
            </button>
            <button
              type="button"
              onClick={() => onStartParentReport(pendingSummaryText)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:border-amber-600 cursor-pointer"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>{isBn ? 'অভিভাবককে ডেকে কথা বলাও' : 'Call Parent (AI Speaker)'}</span>
            </button>
          </div>
        </div>
      )}

      {/* SUBVIEW 1: Chapterwise Books Library */}
      {subView === 'books' && (
        <div className="space-y-5">
          {/* Category Filter */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            {(['all', 'cengage', 'rd-sharma', 'classic', 'problem-bank', 'biology'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full border transition-colors cursor-pointer ${
                  category === cat
                    ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                }`}
              >
                {cat === 'all' ? `All Books (${MATH_BOOK_LIBRARY.length})` : CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Book Shelf */}
            <div className="lg:col-span-5 space-y-2.5">
              {filteredBooks.map((book) => {
                const active = selectedBook.id === book.id;
                const completedInBook = progress.completedSubtopicKeys.filter((k) =>
                  k.startsWith(`${book.id}::`),
                ).length;
                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => {
                      setSelectedBookId(book.id);
                      setSelectedChapter(null);
                      setSubtopicError(null);
                      setShowPdfPreview(false);
                      if (book.driveFolderId) {
                        void handleLoadDriveFolder(book.driveFolderId);
                      }
                    }}
                    className={`w-full text-left p-4 rounded-2xl border transition-colors cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-slate-900 border-blue-600 ring-1 ring-blue-500/30'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-400'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {book.subject} · {book.role === 'problems' ? 'Question Bank' : book.role === 'theory' ? 'Textbook' : 'Theory + Problems'}
                        </p>
                        <h2 className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug">
                          {book.title}
                        </h2>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {book.author}
                        </p>
                      </div>
                      <ChevronRight className={`w-4 h-4 shrink-0 mt-1 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                    </div>
                    {completedInBook > 0 && (
                      <p className="mt-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {completedInBook} subtopic{completedInBook > 1 ? 's' : ''} mastered
                      </p>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Right: Selected Book Chapters, Original PDF Preview & Subtopic Deep Classes */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                    {CATEGORY_LABELS[selectedBook.category]} · {selectedBook.author}
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                    {selectedBook.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {selectedBook.description}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {selectedBook.driveFileId && (
                    <button
                      type="button"
                      onClick={() => setShowPdfPreview((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-blue-400 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{showPdfPreview ? 'Hide PDF' : 'Read PDF'}</span>
                    </button>
                  )}
                  <a
                    href={
                      selectedBook.driveFileId
                        ? `https://drive.google.com/file/d/${selectedBook.driveFileId}/view`
                        : `https://drive.google.com/drive/folders/${selectedBook.driveFolderId}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400"
                  >
                    <span>Open Drive</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {/* Embedded Google Drive PDF Viewer */}
              {showPdfPreview && selectedBook.driveFileId && (
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 h-[440px]">
                  <iframe
                    src={`https://drive.google.com/file/d/${selectedBook.driveFileId}/preview`}
                    title={selectedBook.title}
                    className="w-full h-full"
                    allow="autoplay"
                  />
                </div>
              )}

              {/* Individual Drive Chapter PDFs (e.g., S.L. Loney 1.pdf..23.pdf) */}
              {selectedBook.driveFolderId && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Original Chapter PDFs in Drive
                    </h3>
                    {loadingFolderId === selectedBook.driveFolderId && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    )}
                  </div>
                  {(folderFiles[selectedBook.driveFolderId] ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {(folderFiles[selectedBook.driveFolderId] ?? [])
                        .sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10))
                        .map((f) => (
                          <a
                            key={f.url}
                            href={f.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 text-[11px] font-mono rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600"
                          >
                            {f.name}
                          </a>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Chapterwise List */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {isBn ? 'চ্যাপ্টার নির্বাচন করো (প্রতিটি চ্যাপ্টারে ডিপ সাব-টপিক ক্লাস)' : 'Choose a Chapter'}
                </h3>
                <div className="grid grid-cols-1 gap-2">
                  {selectedBook.defaultChapters.map((chapter, idx) => {
                    const isSelected = selectedChapter === chapter;
                    return (
                      <div key={chapter} className="space-y-2">
                        <button
                          type="button"
                          onClick={() => void handleLoadChapter(selectedBook, chapter)}
                          className={`w-full text-left px-4 py-3 rounded-xl border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/35 text-slate-900 dark:text-white'
                              : 'border-slate-200 dark:border-slate-800 hover:border-blue-400 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-sm font-semibold truncate">{chapter}</span>
                          </div>
                          {loadingSubtopicsKey === `${selectedBook.id}::${chapter}` ? (
                            <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                          ) : (
                            <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                              {isSelected ? 'Subtopics' : 'Open'}
                            </span>
                          )}
                        </button>

                        {/* Expanded Subtopics List */}
                        {isSelected && (
                          <div className="pl-4 sm:pl-6 space-y-2.5 pb-2">
                            {subtopicError && (
                              <p className="text-xs text-red-600 dark:text-red-400 px-2">{subtopicError}</p>
                            )}
                            {loadingSubtopicsKey === activeCacheKey && (
                              <p className="text-xs text-blue-700 dark:text-blue-400 px-2 py-2 flex items-center gap-2">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>
                                  {isBn
                                    ? 'বইয়ের সূচি অনুযায়ী সাব-টপিকগুলো সাজানো হচ্ছে...'
                                    : 'Breaking chapter into deep 2-hour subtopics...'}
                                </span>
                              </p>
                            )}
                            {activeSubtopics.map((sub, sIdx) => {
                              const key = `${selectedBook.id}::${chapter}::${sub.title}`;
                              const done = progress.completedSubtopicKeys.includes(key);
                              const vivaScore = progress.vivaScores[key];
                              return (
                                <div
                                  key={sub.id}
                                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                                >
                                  <div className="space-y-1.5 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                                        Part {sIdx + 1} · ~{sub.estimatedMinutes} min
                                      </span>
                                      {done && (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          <span>Mastered{vivaScore !== undefined ? ` (Viva ${vivaScore}%)` : ''}</span>
                                        </span>
                                      )}
                                    </div>
                                    <h4 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                      {sub.title}
                                    </h4>
                                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                                      {sub.keyConcepts.slice(0, 4).join(' · ')}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAgreedWarning(false);
                                      setSourceBookForHw(
                                        selectedBook.category === 'biology'
                                          ? BIOLOGY_PROBLEM_BANKS[0]
                                          : MATH_PROBLEM_BANKS[0],
                                      );
                                      setPendingSession({ book: selectedBook, chapter, subtopic: sub });
                                    }}
                                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    <Lock className="w-3.5 h-3.5" />
                                    <span>{isBn ? 'Start Class' : 'Start Class'}</span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: Daily 10–20 Problem Homework */}
      {subView === 'homework' && (
        <div className="space-y-6">
          {homework.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-blue-600 dark:text-blue-400 mx-auto" />
              <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                {isBn ? 'এখনও কোনো হোমওয়ার্ক অ্যাসাইন হয়নি' : 'No homework assigned yet'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isBn
                  ? 'যেকোনো একটি চ্যাপ্টারের লাইভ ক্লাস ও ইন্টারভিউ শেষ করলে রোজ ১০–২০টি প্রশ্নব্যাংক হোমওয়ার্ক এখানে যুক্ত হবে।'
                  : 'Finish any Book Class & Live Viva Test to automatically receive 10 or 20 daily homework problems here.'}
              </p>
            </div>
          ) : (
            homework.map((hw) => {
              const doneCount = hw.problems.filter((p) => p.completed).length;
              const allDone = doneCount === hw.problems.length && hw.problems.length > 0;
              return (
                <article
                  key={hw.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                    <div className="space-y-1">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {hw.bookTitle} · Due {hw.dueDate} ·{' '}
                        <span className={allDone ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                          {doneCount}/{hw.problems.length} solved
                        </span>
                      </p>
                      <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                        {hw.chapterTitle} — {hw.subtopicTitle}
                      </h2>
                    </div>

                    {pendingDeleteHwId === hw.id ? (
                      <div className="inline-flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setPendingDeleteHwId(null);
                            onDeleteHomework(hw.id);
                          }}
                          className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteHwId(null)}
                          className="px-2 py-1 text-slate-500 hover:underline cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteHwId(hw.id)}
                        aria-label="Delete homework"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="space-y-3">
                    {hw.problems.map((p) => {
                      const showHint = !!revealedHints[p.id];
                      return (
                        <div
                          key={p.id}
                          className={`rounded-xl border p-4 space-y-2 transition-colors ${
                            p.completed
                              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={p.completed}
                              onChange={() => onToggleProblemDone(hw.id, p.id)}
                              className="mt-1 h-4 w-4 accent-emerald-600 cursor-pointer shrink-0"
                            />
                            <div className="flex-1 space-y-1.5 min-w-0">
                              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 capitalize">
                                Problem {p.number} · {p.difficulty} · {p.sourceBook}
                              </p>
                              <p
                                className={`text-sm leading-relaxed ${
                                  p.completed
                                    ? 'line-through text-slate-500'
                                    : 'text-slate-900 dark:text-slate-100 font-medium'
                                }`}
                              >
                                {p.question}
                              </p>
                              {showHint && (
                                <p className="text-xs text-blue-700 dark:text-blue-300 bg-blue-50/80 dark:bg-blue-950/40 px-3 py-2 rounded-lg">
                                  Hint: {p.hint}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs font-medium">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedHints((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                                  }
                                  className="text-slate-600 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
                                >
                                  {showHint ? 'Hide Hint' : 'Show Hint'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onSolveProblemWithTutor(p.question, p.sourceBook)}
                                  className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                  {isBn ? 'টিউটরের কাছে বোর্ডে বুঝে নাও' : 'Ask Tutor on Board'}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* SUBVIEW 3: Honest Free Parent Accountability Mode */}
      {subView === 'parent' && (
        <div className="max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {isBn ? 'অভিভাবক রিপোর্ট ও ভয়েস মোড (১০০% ফ্রি)' : 'Parent Accountability & Voice Report (Free)'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {isBn
                ? 'ব্রাউজার থেকে সরাসরি মোবাইল নম্বরে অটোমেটিক ফোন কল করতে পেইড সার্ভিস (যেমন Twilio) লাগে। তাই সম্পূর্ণ ফ্রিতে দুটো উপায় রাখা হয়েছে: (১) অ্যাপের স্পিকারে AI শিক্ষক সরাসরি অভিভাবকের সাথে বাংলায় কথা বলবেন, (২) এক ক্লিকে অভিভাবকের WhatsApp-এ বিস্তারিত রিপোর্ট পাঠানো যাবে।'
                : 'Automated cellular phone dialing requires paid telecom services (like Twilio). For 100% free accountability, the AI teacher can speak directly to the parent on speaker mode AND prepare a one-click WhatsApp report.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{isBn ? 'ছাত্র/ছাত্রীর নাম' : 'Student Name'}</span>
              <input
                type="text"
                value={progress.studentName}
                onChange={(e) => onUpdateProgress({ studentName: e.target.value })}
                placeholder="e.g., Arjun"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{isBn ? 'অভিভাবকের WhatsApp নম্বর (দেশীয় কোডসহ)' : 'Parent WhatsApp Number (with country code)'}</span>
              <input
                type="tel"
                value={progress.parentPhone}
                onChange={(e) => onUpdateProgress({ parentPhone: e.target.value })}
                placeholder="+919876543210"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() =>
                onStartParentReport(
                  pendingSummaryText ||
                    (isBn ? 'বর্তমানে সব হোমওয়ার্ক সম্পূর্ণ আছে।' : 'All assigned homework is currently complete.'),
                )
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{isBn ? 'অভিভাবকের সাথে লাইভ কথা বলাও' : 'Speak to Parent Live'}</span>
            </button>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{isBn ? 'WhatsApp রিপোর্ট পাঠাও' : 'Send WhatsApp Report'}</span>
            </a>
          </div>
        </div>
      )}

      {/* Pre-Class Strict Warning & Focus Contract Modal */}
      {pendingSession && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-lg w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {isBn ? 'ক্লাস শুরুর আগে গুরুত্বপূর্ণ সতর্কবার্তা' : 'Strict Focus Class Warning'}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isBn
                    ? 'সময় নিয়ে মনোযোগ দিয়ে বসো! ক্লাস শুরু করলে এই সাব-টপিকের প্রতিটি কনসেপ্ট শেষ না করে ও লাইভ ভাইভা/ইন্টারভিউ টেস্টে পাশ না করা পর্যন্ত End বাটন লক থাকবে। অন্য ট্যাবে গেলে বা ট্যাব বন্ধ করতে চাইলে সতর্কবার্তা আসবে।'
                    : 'Set aside uninterrupted time before starting. The End button stays locked until the teacher finishes every concept of this subtopic and you pass the live oral interview test. Leaving or closing the tab triggers warnings.'}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-slate-900 dark:text-white">
                {pendingSession.book.title} — {pendingSession.chapter}
              </p>
              <p className="text-slate-600 dark:text-slate-300">{pendingSession.subtopic.title}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {isBn ? 'ক্লাসের লক্ষ্য সময়' : 'Class Duration Goal'}
                </span>
                <select
                  value={targetMinutes}
                  onChange={(e) => setTargetMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value={120}>2 Hours (Deep Mastery)</option>
                  <option value={90}>90 Minutes</option>
                  <option value={60}>60 Minutes</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {isBn ? 'দৈনিক হোমওয়ার্ক প্রশ্ন' : 'Daily Homework Problems'}
                </span>
                <select
                  value={hwCount}
                  onChange={(e) => setHwCount(Number(e.target.value) === 20 ? 20 : 10)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value={10}>10 Problems</option>
                  <option value={20}>20 Problems</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {isBn ? 'কোন প্রশ্নব্যাংক থেকে HW দেবে' : 'Question Bank for Homework'}
              </span>
              <select
                value={sourceBookForHw}
                onChange={(e) => setSourceBookForHw(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                {(pendingSession.book.category === 'biology'
                  ? BIOLOGY_PROBLEM_BANKS
                  : MATH_PROBLEM_BANKS
                ).map((pb) => (
                  <option key={pb} value={pb}>
                    {pb}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={agreedWarning}
                onChange={(e) => setAgreedWarning(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-blue-600 cursor-pointer"
              />
              <span>
                {isBn
                  ? 'আমি মনোযোগ দিয়ে পুরো ক্লাস ও লাইভ ইন্টারভিউ শেষ করতে প্রস্তুত এবং শেষে হোমওয়ার্ক করব।'
                  : 'I am ready to stay focused through the full class, pass the live viva test, and complete my daily homework.'}
              </span>
            </label>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingSession(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!agreedWarning}
                onClick={() => {
                  const chosen = pendingSession;
                  setPendingSession(null);
                  onStartStrictClass({
                    bookId: chosen.book.id,
                    bookTitle: chosen.book.title,
                    author: chosen.book.author,
                    driveFileId: chosen.book.driveFileId,
                    chapterTitle: chosen.chapter,
                    subtopic: chosen.subtopic,
                    targetMinutes,
                    hwCount,
                    sourceBookForHw,
                    parentPhone: progress.parentPhone || undefined,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isBn ? 'লকড লাইভ ক্লাসে ঢোকো' : 'Enter Locked Classroom'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
