import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { Lesson, NoteSection } from '../types/lesson';
import { downloadTextFile, lessonToMarkdown } from '../utils/storage';
import RichMarkdown from './RichMarkdown';

interface NotesViewProps {
  lesson: Lesson;
  isGeneratingMasterNotes: boolean;
  onGenerateMasterNotes: () => Promise<void>;
  onDeleteMasterNotes: () => void;
  onDeleteLesson: () => void;
  onSpeakText: (text: string) => void;
  onExpandSection: (sectionId: string, section: NoteSection) => Promise<void>;
  expandingSectionId: string | null;
}

export default function NotesView({
  lesson,
  isGeneratingMasterNotes,
  onGenerateMasterNotes,
  onDeleteMasterNotes,
  onDeleteLesson,
  onSpeakText,
  onExpandSection,
  expandingSectionId,
}: NotesViewProps) {
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<'none' | 'master' | 'lesson'>('none');
  const [viewMode, setViewMode] = useState<'master' | 'structured'>(
    lesson.masterNotesMarkdown ? 'master' : 'structured',
  );

  const hasMasterNotes = Boolean(lesson.masterNotesMarkdown && lesson.masterNotesMarkdown.trim().length > 150);

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(lessonToMarkdown(lesson));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDownloadMd = () => {
    const slug = lesson.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    downloadTextFile(`${slug || 'studastra-notes'}.md`, lessonToMarkdown(lesson));
  };

  const handlePrint = () => {
    window.print();
  };

  const showMaster = (viewMode === 'master' && hasMasterNotes) || (hasMasterNotes && viewMode !== 'structured');

  return (
    <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 space-y-6">
      {/* Toolbar */}
      <div className="no-print flex flex-col gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete Chapter Notes · {lesson.subject}
              {hasMasterNotes ? ' · Full Textbook Edition Ready' : ''}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {lesson.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadMd}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Markdown</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>

            {confirmDelete === 'lesson' ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs">
                <span className="text-red-800 dark:text-red-300 font-medium">Delete?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete('none');
                    onDeleteLesson();
                  }}
                  className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete('none')}
                  className="px-1.5 py-0.5 text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete('lesson')}
                title="Delete saved lesson & notes"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>

        {/* Mode switch + Full Chapter Master Notes generator */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {hasMasterNotes ? (
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('master')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  showMaster
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Full Chapter Master Notes
              </button>
              <button
                type="button"
                onClick={() => setViewMode('structured')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  !showMaster
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Section Breakdown ({lesson.noteSections.length})
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {isGeneratingMasterNotes
                ? 'Writing full textbook-grade chapter notes (derivations, tables, solved numericals, Q&A)...'
                : 'Upgrade to complete coaching-level chapter notes with derivations, formula tables & solved numericals.'}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {hasMasterNotes && (
              confirmDelete === 'master' ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs">
                  <span className="text-red-800 dark:text-red-300 font-medium">Clear master notes?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete('none');
                      onDeleteMasterNotes();
                      setViewMode('structured');
                    }}
                    className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete('none')}
                    className="px-1.5 py-0.5 text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete('master')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-red-600 hover:border-red-300 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Notes</span>
                </button>
              )
            )}

            <button
              type="button"
              disabled={isGeneratingMasterNotes}
              onClick={async () => {
                await onGenerateMasterNotes();
                setViewMode('master');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {isGeneratingMasterNotes ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Writing Full Chapter Notes...</span>
                </>
              ) : hasMasterNotes ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Regenerate Deeper Notes</span>
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5" />
                  <span>Generate Full Chapter Notes</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Printable Notebook Sheet */}
      <article className="print-sheet bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-10 space-y-8 shadow-sm">
        {/* Document Header */}
        <div className="space-y-3 pb-6 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{lesson.subject} · {lesson.sourceLabel}</span>
            <span className="tabular-nums">~{lesson.estimatedMinutes} min study</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-tight">
            {lesson.title}
          </h2>
        </div>

        {/* Full Chapter Master Notes Mode */}
        {showMaster && lesson.masterNotesMarkdown ? (
          <RichMarkdown content={lesson.masterNotesMarkdown} />
        ) : (
          <div className="space-y-9">
            {isGeneratingMasterNotes && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex items-center gap-3 text-sm text-blue-800 dark:text-blue-200">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>
                  Writing full textbook-grade master notes right now — complete derivations, formula tables, 5+ solved examples &amp; exam Q&amp;A. Showing quick breakdown below until ready.
                </span>
              </div>
            )}

            <p className="text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed max-w-3xl">
              {lesson.overview}
            </p>

            {/* Key Takeaways */}
            {lesson.keyTakeaways.length > 0 && (
              <section className="print-break-avoid space-y-3">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Key Takeaways
                </h3>
                <ul className="space-y-2">
                  {lesson.keyTakeaways.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 mt-0.5 tabular-nums">
                        {idx + 1}.
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Structured Section Breakdown */}
            {lesson.noteSections.map((sec, idx) => {
              const isExpanding = expandingSectionId === sec.id;
              return (
                <section
                  key={sec.id}
                  className="print-break-avoid pt-7 border-t border-slate-200 dark:border-slate-800 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                      {idx + 1}. {sec.heading}
                    </h3>
                    <div className="no-print flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => onSpeakText(`${sec.heading}. ${sec.summary}. ${sec.detailedPoints.join('. ')}`)}
                        className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Read</span>
                      </button>
                      <button
                        type="button"
                        disabled={isExpanding}
                        onClick={() => onExpandSection(sec.id, sec)}
                        className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {isExpanding ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Expanding...</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Deepen Note</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <p className="text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {sec.summary}
                  </p>

                  <ul className="space-y-2 pl-1">
                    {sec.detailedPoints.map((pt, pIdx) => (
                      <li key={pIdx} className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                        <span className="text-blue-600 dark:text-blue-400 mt-1.5 w-1.5 h-1.5 rounded-full bg-current shrink-0" aria-hidden="true" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>

                  {sec.formulasOrRules.length > 0 && (
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-1.5">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Formulas &amp; Rules
                      </p>
                      {sec.formulasOrRules.map((f, fIdx) => (
                        <p key={fIdx} className="font-mono text-sm text-slate-900 dark:text-sky-300">
                          {f}
                        </p>
                      ))}
                    </div>
                  )}

                  {sec.example && (
                    <div className="rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 px-4 py-3 space-y-1">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Worked Example
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {sec.example}
                      </p>
                    </div>
                  )}

                  {sec.examTip && (
                    <p className="text-sm text-amber-900 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl px-4 py-2.5 leading-relaxed">
                      <span className="font-semibold">Exam Tip: </span>
                      {sec.examTip}
                    </p>
                  )}
                </section>
              );
            })}

            {lesson.examPitfalls.length > 0 && (
              <section className="print-break-avoid pt-7 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Common Mistakes to Avoid
                </h3>
                <ul className="space-y-2">
                  {lesson.examPitfalls.map((pit, idx) => (
                    <li key={idx} className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {idx + 1}. {pit}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {/* Grounded Sources */}
        {lesson.citations.length > 0 && (
          <section className="pt-7 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Sources &amp; References
            </h3>
            <div className="flex flex-col gap-1.5">
              {lesson.citations.map((cit, idx) => (
                <a
                  key={idx}
                  href={cit.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline truncate"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate">{cit.title || cit.url}</span>
                </a>
              ))}
            </div>
          </section>
        )}
      </article>
    </div>
  );
}
