import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Lesson, LessonLanguage } from '../types/lesson';
import { compressImageIfNeeded } from '../utils/imageCompress';

interface DoubtFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  data: string;
  previewUrl?: string;
}

interface DoubtSolverViewProps {
  defaultLanguage: LessonLanguage;
  pastDoubtLessons: Lesson[];
  onStartDoubtClass: (lesson: Lesson) => void;
  onDeleteLesson: (lessonId: string) => void;
}

const MAX_FILES = 8;
const MAX_SINGLE_FILE_BYTES = 18 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAllowedType(mime: string, name: string): string | null {
  if (mime.startsWith('image/')) return mime;
  if (mime === 'application/pdf') return mime;
  if (mime.startsWith('video/')) return mime;
  const lower = name.toLowerCase();
  if (/\.(png|jpe?g|webp|gif)$/.test(lower)) return mime || 'image/jpeg';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (/\.(mp4|webm|mov|m4v)$/.test(lower)) return mime || 'video/mp4';
  return null;
}

export default function DoubtSolverView({
  defaultLanguage,
  pastDoubtLessons,
  onStartDoubtClass,
  onDeleteLesson,
}: DoubtSolverViewProps) {
  const [files, setFiles] = useState<DoubtFileItem[]>([]);
  const [note, setNote] = useState('');
  const [language, setLanguage] = useState<LessonLanguage>(defaultLanguage);
  const [error, setError] = useState<string | null>(null);
  const [isSolving, setIsSolving] = useState(false);
  const [stageText, setStageText] = useState('');
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isBengali = language === 'bn' || language === 'banglish';

  const totalBytes = useMemo(
    () => files.reduce((acc, f) => acc + f.sizeBytes, 0),
    [files],
  );

  const addFiles = async (selectedList: FileList | File[]) => {
    setError(null);
    const arr = Array.from(selectedList);
    if (arr.length === 0) return;

    const currentCount = files.length;
    if (currentCount + arr.length > MAX_FILES) {
      setError(
        isBengali
          ? `একবারে সর্বোচ্চ ${MAX_FILES}টি ফাইল (ছবি, PDF বা ভিডিও) যোগ করতে পারবে।`
          : `You can add up to ${MAX_FILES} files (images, PDFs, or videos) in one batch.`,
      );
      return;
    }

    let runningBytes = totalBytes;
    const added: DoubtFileItem[] = [];

    for (const file of arr) {
      const mime = isAllowedType(file.type, file.name);
      if (!mime) {
        setError(
          isBengali
            ? `"${file.name}" সাপোর্ট করে না। শুধু ছবি (PNG/JPG/WebP), PDF বা ভিডিও (MP4/WebM/MOV) দাও।`
            : `"${file.name}" is unsupported. Use PNG/JPG/WebP images, PDFs, or MP4/WebM/MOV videos.`,
        );
        continue;
      }
      if (file.size > MAX_SINGLE_FILE_BYTES) {
        setError(
          isBengali
            ? `"${file.name}" ১৮ MB-এর চেয়ে বড়। ছোট বা কম্প্রেস করা ফাইল দাও।`
            : `"${file.name}" is larger than 18 MB. Please upload a smaller clip or file.`,
        );
        continue;
      }
      if (runningBytes + file.size > MAX_TOTAL_BYTES) {
        setError(
          isBengali
            ? 'সব ফাইল মিলিয়ে মোট সাইজ ৩২ MB-এর মধ্যে রাখো।'
            : 'Please keep total upload size under 32 MB per batch.',
        );
        break;
      }
      try {
        const processed = await compressImageIfNeeded(file, 1400, 0.8);
        runningBytes += processed.sizeBytes;
        added.push({
          id: `df-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: processed.name,
          mimeType: processed.mimeType,
          sizeBytes: processed.sizeBytes,
          data: processed.data,
          previewUrl: processed.mimeType.startsWith('image/')
            ? `data:${processed.mimeType};base64,${processed.data}`
            : undefined,
        });
      } catch {
        setError(
          isBengali ? `"${file.name}" পড়া যায়নি। আবার চেষ্টা করো।` : `Could not read "${file.name}".`,
        );
      }
    }

    if (added.length > 0) {
      setFiles((prev) => [...prev, ...added]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      void addFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      void addFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const handleSolveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (files.length === 0 && !note.trim()) {
      setError(
        isBengali
          ? 'অন্তত একটি প্রশ্নের ছবি, PDF, ভিডিও দাও অথবা নিচের বক্সে প্রশ্ন লিখে দাও।'
          : 'Please attach at least one photo, PDF, video, or write your question below.',
      );
      return;
    }

    setIsSolving(true);
    setProgressDone(0);
    setProgressTotal(0);
    setStageText(
      isBengali
        ? 'ফাইলগুলো পাঠানো হচ্ছে এবং সব প্রশ্ন পড়া হচ্ছে...'
        : 'Uploading files and extracting every question...',
    );

    try {
      // Step 1: Instantly queue the batch job (<50ms — immune to reverse-proxy timeouts!)
      let startJson: { jobId?: string; error?: string } | null = null;
      let startErr: unknown;
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          const res = await fetch('/api/doubts/jobs/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              files: files.map((f) => ({
                name: f.name,
                mimeType: f.mimeType,
                data: f.data,
              })),
              note: note.trim(),
              language,
            }),
          });
          const raw = await res.text();
          let parsed: { jobId?: string; error?: string } = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            if (res.status === 413) {
              throw new Error(
                isBengali
                  ? 'ফাইলগুলো একসাথে অনেক বড় হয়ে গেছে। কম ফাইল বা ছোট ছবি/ভিডিও দিয়ে চেষ্টা করো।'
                  : 'Uploaded files together are too large. Try fewer files or a smaller clip.',
              );
            }
            throw new Error(
              isBengali
                ? 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করো।'
                : 'Connection interrupted. Please try again.',
            );
          }
          if (!res.ok) {
            throw new Error(
              parsed.error ||
                (isBengali
                  ? 'ডাউট কাজ শুরু করা যায়নি। আবার চেষ্টা করো।'
                  : 'Could not start doubt solving job.'),
            );
          }
          startJson = parsed;
          break;
        } catch (err: any) {
          startErr = err;
          if (/বড় হয়ে গেছে|too large/i.test(err?.message || '')) throw err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
      }

      const jobId = startJson?.jobId;
      if (!jobId) {
        throw startErr || new Error(isBengali ? 'ডাউট কাজ শুরু করা যায়নি।' : 'Failed to start doubt job.');
      }

      // Step 2: Poll every 1.2s (tiny <5ms JSON response — zero timeout even on 25-question pages!)
      let consecutiveErrors = 0;
      const maxPollDurationMs = 4 * 60 * 1000;
      const pollStart = Date.now();

      while (true) {
        if (Date.now() - pollStart > maxPollDurationMs) {
          throw new Error(
            isBengali
              ? 'সমাধান তৈরি হতে বেশি সময় লেগেছে। কম প্রশ্ন বা পরিষ্কার ছবি দিয়ে আবার চেষ্টা করো।'
              : 'Solving took too long. Please try fewer questions or clearer photos.',
          );
        }

        await new Promise((r) => setTimeout(r, 1200));

        try {
          const pollRes = await fetch(`/api/doubts/jobs/${encodeURIComponent(jobId)}`, {
            cache: 'no-store',
          });
          const raw = await pollRes.text();
          let state: {
            status?: 'extracting' | 'solving' | 'done' | 'error';
            stageText?: string;
            done?: number;
            total?: number;
            elapsedSec?: number;
            lesson?: Lesson;
            error?: string;
          } = {};
          try {
            state = raw ? JSON.parse(raw) : {};
          } catch {
            throw new Error('non-json poll response');
          }

          if (pollRes.status === 404) {
            throw new Error(
              isBengali
                ? 'সেশনটি রিসেট হয়ে গেছে — একবার আবার বাটনে ক্লিক করো।'
                : 'Session expired — please tap Solve again.',
            );
          }

          if (!pollRes.ok) {
            throw new Error(state.error || 'poll error');
          }

          consecutiveErrors = 0;
          if (typeof state.total === 'number' && state.total > 0) {
            setProgressTotal(state.total);
            setProgressDone(state.done || 0);
          }
          if (state.stageText) {
            const elapsedSuffix =
              state.status === 'extracting' && typeof state.elapsedSec === 'number' && state.elapsedSec >= 6
                ? ` (${state.elapsedSec}s)`
                : '';
            setStageText(`${state.stageText}${elapsedSuffix}`);
          }

          if (state.status === 'error') {
            throw new Error(
              state.error ||
                (isBengali
                  ? 'ডাউট সমাধান করতে সমস্যা হয়েছে। আবার চেষ্টা করো।'
                  : 'Failed to solve your doubts.'),
            );
          }

          if (state.status === 'done' && state.lesson) {
            setFiles([]);
            setNote('');
            onStartDoubtClass(state.lesson);
            return;
          }
        } catch (pollErr: any) {
          const msg = String(pollErr?.message || '');
          // Fatal job errors stop immediately; transient network blips keep polling up to 8 times
          if (
            /রিসেট হয়ে গেছে|Session expired|স্পষ্ট কোনো প্রশ্ন|Could not read|AI সার্ভার|ব্যস্ত|usage limit|Failed to solve|ডাউট সমাধান করতে সমস্যা/.test(
              msg,
            )
          ) {
            throw pollErr;
          }
          consecutiveErrors += 1;
          if (consecutiveErrors >= 8) {
            throw new Error(
              isBengali
                ? 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে। ইন্টারনেট চেক করে আবার চেষ্টা করো।'
                : 'Connection to the server was interrupted. Please check your internet and retry.',
            );
          }
        }
      }
    } catch (err: any) {
      const rawMsg = String(err?.message || '');
      const isNetworkErr = /failed to fetch|networkerror|load failed/i.test(rawMsg);
      setError(
        isNetworkErr
          ? isBengali
            ? 'সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে। ইন্টারনেট চেক করে বা ছোট সাইজের ছবি/কম ফাইল দিয়ে আবার চেষ্টা করো।'
            : 'Connection to the server was interrupted. Please check your internet or try a smaller upload and retry.'
          : rawMsg ||
              (isBengali ? 'ডাউট সমাধান করতে সমস্যা হয়েছে।' : 'Failed to process your doubt files.'),
      );
    } finally {
      setIsSolving(false);
      setStageText('');
      setProgressDone(0);
      setProgressTotal(0);
    }
  };

  return (
    <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Header */}
      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
          <MessageSquarePlus className="w-4 h-4" />
          <span>{isBengali ? 'লাইভ ডাউট সমাধান ক্লাস' : 'Batch Doubt Solver'}</span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          {isBengali
            ? 'সব ডাউটের ছবি, PDF ও ভিডিও একসাথে দাও'
            : 'Drop all your doubt photos, PDFs & videos together'}
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
          {isBengali
            ? 'AI সব প্রশ্ন এক এক করে পড়বে, তারপর লাইভ স্মার্টবোর্ডে এসে খুব আস্তে, ধৈর্য ধরে প্রতিটি প্রশ্নের step-by-step সমাধান করে ভালোভাবে বুঝিয়ে দেবে।'
            : 'Your tutor reads every question across all uploaded photos, PDFs, and videos, then opens a calm live smartboard class to solve each one slowly step by step.'}
        </p>
      </div>

      {/* Main Upload Form */}
      <form
        onSubmit={handleSolveBatch}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 space-y-6 shadow-sm"
      >
        {/* Multi-file Drag & Drop Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`rounded-2xl border-2 border-dashed px-6 py-10 text-center cursor-pointer transition-colors ${
            isDragging
              ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-blue-400 bg-slate-50/70 dark:bg-slate-950/40'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf,video/mp4,video/webm,video/quicktime"
            onChange={handleFileChange}
            className="hidden"
          />
          <div className="mx-auto w-12 h-12 rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
            <Upload className="w-6 h-6" />
          </div>
          <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
            {isBengali
              ? 'ছবি, PDF ও ভিডিও একসাথে সিলেক্ট করো বা এখানে ছেড়ে দাও'
              : 'Click to select multiple images, PDFs & videos (or drop here)'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            {isBengali
              ? `সর্বোচ্চ ${MAX_FILES}টি ফাইল · PNG, JPG, WebP, PDF, MP4, WebM, MOV · মোট ৩২ MB`
              : `Up to ${MAX_FILES} files · PNG, JPG, WebP, PDF, MP4, WebM, MOV · 32 MB total`}
          </p>
        </div>

        {/* Attached Files Preview Grid */}
        {files.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="font-semibold">
                {isBengali
                  ? `${files.length}টি ফাইল যোগ করা হয়েছে (${formatSize(totalBytes)})`
                  : `${files.length} attached (${formatSize(totalBytes)})`}
              </span>
              <button
                type="button"
                onClick={() => setFiles([])}
                className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
              >
                {isBengali ? 'সব মুছে দাও' : 'Clear all'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {files.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60"
                >
                  {item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                    />
                  ) : item.mimeType === 'application/pdf' ? (
                    <div className="w-12 h-12 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                      <Film className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                      {item.mimeType.startsWith('image/') && <ImageIcon className="w-3 h-3" />}
                      {item.mimeType === 'application/pdf' && 'PDF'}
                      {item.mimeType.startsWith('video/') && 'Video'}
                      <span>· {formatSize(item.sizeBytes)}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveFile(item.id)}
                    aria-label="Remove file"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Optional Note */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            {isBengali
              ? 'কোন প্রশ্নগুলোতে বেশি সমস্যা হচ্ছে? (ঐচ্ছিক)'
              : 'Any specific doubts or question numbers? (Optional)'}
          </label>
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              isBengali
                ? 'যেমন: ছবির ৩ ও ৫ নম্বর অঙ্কটা বুঝতে পারছি না, আর PDF-এর শেষের পাতার derivation টা খুব আস্তে বোঝাবে...'
                : 'e.g., Please explain Q3 and Q5 slowly, and show every algebra step for the derivation on the last PDF page...'
            }
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          />
        </div>

        {/* Language & Submit */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="flex items-center gap-1.5">
            {(['bn', 'banglish', 'en', 'hi'] as LessonLanguage[]).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  language === lang
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {lang === 'bn' ? 'বাংলা' : lang === 'banglish' ? 'Banglish' : lang === 'hi' ? 'हिन्दी' : 'English'}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={isSolving || (files.length === 0 && !note.trim())}
            className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold rounded-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
          >
            {isSolving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isBengali ? 'সমাধান তৈরি হচ্ছে...' : 'Solving doubts...'}</span>
              </>
            ) : (
              <>
                <span>
                  {isBengali ? 'লাইভ ক্লাসে সব ডাউট সমাধান করো' : 'Solve All in Live Class'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>

        {isSolving && stageText && (
          <div className="px-4 py-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs font-medium text-blue-800 dark:text-blue-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{stageText}</span>
              </div>
              {progressTotal > 0 && (
                <span className="font-mono tabular-nums shrink-0">
                  {progressDone}/{progressTotal}
                </span>
              )}
            </div>
            {progressTotal > 0 && (
              <div className="w-full h-1.5 rounded-full bg-blue-200/70 dark:bg-blue-900 overflow-hidden">
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.round((progressDone / progressTotal) * 100))}%` }}
                />
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </form>

      {/* Past Doubt Sessions */}
      {pastDoubtLessons.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            {isBengali ? 'আগের ডাউট ক্লাসগুলো' : 'Previous Doubt Classes'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pastDoubtLessons.map((dl) => (
              <div
                key={dl.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {dl.title}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {dl.steps.length} {isBengali ? 'টি প্রশ্ন' : 'questions'} · {dl.sourceLabel}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartDoubtClass(dl)}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:opacity-90 cursor-pointer"
                  >
                    {isBengali ? 'খোলো' : 'Open'}
                  </button>
                  {pendingDeleteId === dl.id ? (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteLesson(dl.id);
                        setPendingDeleteId(null);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white cursor-pointer"
                    >
                      {isBengali ? 'নিশ্চিত' : 'Delete'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(dl.id)}
                      aria-label="Delete doubt session"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
