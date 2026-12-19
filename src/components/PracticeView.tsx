import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  Shuffle,
  XCircle,
} from 'lucide-react';
import type { Lesson } from '../types/lesson';

interface PracticeViewProps {
  lesson: Lesson;
  isGeneratingExtras?: boolean;
  onToggleFlashcardMastered: (cardId: string) => void;
  onQuizCompleted: (scorePct: number) => void;
}

export default function PracticeView({
  lesson,
  isGeneratingExtras = false,
  onToggleFlashcardMastered,
  onQuizCompleted,
}: PracticeViewProps) {
  const [mode, setMode] = useState<'quiz' | 'flashcards'>('quiz');

  // Flashcard state
  const [cardOrder, setCardOrder] = useState<string[]>(() => lesson.flashcards.map((c) => c.id));
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);

  // Sync cardOrder when lesson changes
  const orderedCards = useMemo(() => {
    const map = new Map(lesson.flashcards.map((c) => [c.id, c]));
    const existing = cardOrder.map((id) => map.get(id)).filter(Boolean);
    if (existing.length === lesson.flashcards.length) {
      return existing as typeof lesson.flashcards;
    }
    return lesson.flashcards;
  }, [lesson.flashcards, cardOrder]);

  const currentCard = orderedCards[Math.min(cardIdx, Math.max(0, orderedCards.length - 1))];
  const masteredCount = lesson.flashcards.filter((c) => c.mastered).length;

  // Quiz state
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [retryOnlyMissed, setRetryOnlyMissed] = useState(false);

  const visibleQuestions = useMemo(() => {
    if (!retryOnlyMissed) return lesson.quiz;
    return lesson.quiz.filter((q) => answers[q.id] !== q.correctIndex);
  }, [lesson.quiz, retryOnlyMissed, answers]);

  const answeredCount = visibleQuestions.filter((q) => answers[q.id] !== undefined).length;
  const correctCount = visibleQuestions.filter((q) => answers[q.id] === q.correctIndex).length;

  const handleShuffle = () => {
    const shuffled = [...orderedCards].sort(() => Math.random() - 0.5).map((c) => c.id);
    setCardOrder(shuffled);
    setCardIdx(0);
    setFlipped(false);
    setShowHint(false);
  };

  const handleSelectOption = (questionId: string, optIdx: number) => {
    if (quizSubmitted) return;
    setAnswers((prev) => ({ ...prev, [questionId]: optIdx }));
  };

  const handleSubmitQuiz = () => {
    if (visibleQuestions.length === 0) return;
    const score = Math.round((correctCount / visibleQuestions.length) * 100);
    setQuizSubmitted(true);
    if (!retryOnlyMissed) {
      onQuizCompleted(score);
    }
  };

  const handleResetQuiz = (missedOnly = false) => {
    if (missedOnly) {
      const nextAnswers = { ...answers };
      lesson.quiz.forEach((q) => {
        if (nextAnswers[q.id] !== q.correctIndex) {
          delete nextAnswers[q.id];
        }
      });
      setAnswers(nextAnswers);
      setRetryOnlyMissed(true);
    } else {
      setAnswers({});
      setRetryOnlyMissed(false);
    }
    setQuizSubmitted(false);
  };

  return (
    <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 space-y-8">
      {/* Header + Segmented Mode Control */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Practice &amp; Recall · {lesson.subject}
            {lesson.quizBestScore !== undefined && ` · Best Quiz: ${lesson.quizBestScore}%`}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            {lesson.title}
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl shrink-0">
          <button
            type="button"
            onClick={() => setMode('quiz')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'quiz'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            MCQ Quiz ({lesson.quiz.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('flashcards')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'flashcards'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Flashcards ({lesson.flashcards.length})
          </button>
        </div>
      </div>

      {/* Mode 1: Adaptive MCQ Quiz */}
      {mode === 'quiz' && (
        <div className="space-y-6">
          {quizSubmitted && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {retryOnlyMissed ? 'Missed Questions Review' : 'Quiz Result'}
                </p>
                <p className="font-display text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
                  {correctCount} / {visibleQuestions.length} ({Math.round((correctCount / Math.max(visibleQuestions.length, 1)) * 100)}%)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {correctCount < visibleQuestions.length && !retryOnlyMissed && (
                  <button
                    type="button"
                    onClick={() => handleResetQuiz(true)}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white transition-colors cursor-pointer"
                  >
                    Retry Missed
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleResetQuiz(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-blue-400 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retake Full Quiz</span>
                </button>
              </div>
            </div>
          )}

          {visibleQuestions.length === 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 px-6 text-center space-y-2">
              {isGeneratingExtras ? (
                <div className="inline-flex items-center gap-2 text-sm text-blue-700 dark:text-blue-400 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Preparing your quiz questions in the background...</span>
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No quiz questions generated for this lesson yet.
                </p>
              )}
            </div>
          )}

          <div className="space-y-5">
            {visibleQuestions.map((q, idx) => {
              const selected = answers[q.id];
              const isCorrect = selected === q.correctIndex;
              return (
                <article
                  key={q.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-xs text-slate-500 dark:text-slate-400 capitalize tabular-nums">
                        Question {idx + 1} · {q.difficulty}
                      </p>
                      <h2 className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed">
                        {q.question}
                      </h2>
                    </div>
                    {quizSubmitted && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                          isCorrect ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {isCorrect ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                        <span>{isCorrect ? 'Correct' : 'Review'}</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    {q.options.map((opt, optIdx) => {
                      const picked = selected === optIdx;
                      const isAnswer = optIdx === q.correctIndex;
                      let classes =
                        'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-200 hover:border-blue-400';

                      if (quizSubmitted) {
                        if (isAnswer) {
                          classes =
                            'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200';
                        } else if (picked && !isAnswer) {
                          classes =
                            'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200';
                        } else {
                          classes =
                            'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-500';
                        }
                      } else if (picked) {
                        classes =
                          'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 font-medium';
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={quizSubmitted}
                          onClick={() => handleSelectOption(q.id, optIdx)}
                          className={`text-left px-4 py-3 rounded-xl border text-sm transition-colors flex items-start gap-3 cursor-pointer disabled:cursor-default ${classes}`}
                        >
                          <span className="font-mono text-xs font-semibold mt-0.5 shrink-0">
                            {String.fromCharCode(65 + optIdx)}.
                          </span>
                          <span className="flex-1 leading-snug">{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  {quizSubmitted && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      <span className="font-semibold text-slate-900 dark:text-white">Explanation: </span>
                      {q.explanation}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {!quizSubmitted && visibleQuestions.length > 0 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {answeredCount} of {visibleQuestions.length} answered
              </p>
              <button
                type="button"
                disabled={answeredCount === 0}
                onClick={handleSubmitQuiz}
                className="px-6 py-2.5 text-sm font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors cursor-pointer"
              >
                Check Answers
              </button>
            </div>
          )}
        </div>
      )}

      {/* Mode 2: Interactive Flashcards */}
      {mode === 'flashcards' && (
        <div className="space-y-6">
          {!currentCard ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 px-6 text-center">
              {isGeneratingExtras ? (
                <div className="inline-flex items-center gap-2 text-sm text-blue-700 dark:text-blue-400 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Preparing your flashcards in the background...</span>
                </div>
              ) : (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No flashcards generated for this lesson.
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="tabular-nums">
                  Card {cardIdx + 1} of {orderedCards.length} · {masteredCount} mastered
                </span>
                <button
                  type="button"
                  onClick={handleShuffle}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>Shuffle</span>
                </button>
              </div>

              {/* 3D Flip Card */}
              <div
                onClick={() => setFlipped((f) => !f)}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    setFlipped((f) => !f);
                  }
                }}
                role="button"
                tabIndex={0}
                className="perspective-1000 w-full h-72 sm:h-80 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-2xl"
              >
                <div
                  className={`relative w-full h-full transition-transform duration-500 transform-style-3d ${
                    flipped ? 'rotate-y-180' : ''
                  }`}
                >
                  {/* Front */}
                  <div className="absolute inset-0 backface-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 flex flex-col items-center justify-center text-center space-y-4 shadow-sm">
                    <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                      Question · Tap to reveal answer
                    </p>
                    <p className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white leading-snug max-w-xl">
                      {currentCard.front}
                    </p>
                    {showHint && currentCard.hint && (
                      <p className="text-xs text-amber-800 dark:text-amber-300 pt-2">
                        Hint: {currentCard.hint}
                      </p>
                    )}
                  </div>

                  {/* Back */}
                  <div className="absolute inset-0 backface-hidden rotate-y-180 rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-slate-800 p-8 flex flex-col items-center justify-center text-center space-y-4 shadow-sm">
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      Answer · Tap to flip back
                    </p>
                    <p className="text-base sm:text-lg font-medium text-slate-900 dark:text-white leading-relaxed max-w-xl">
                      {currentCard.back}
                    </p>
                  </div>
                </div>
              </div>

              {/* Flashcard controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cardIdx === 0}
                    onClick={() => {
                      setCardIdx((i) => Math.max(0, i - 1));
                      setFlipped(false);
                      setShowHint(false);
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={cardIdx >= orderedCards.length - 1}
                    onClick={() => {
                      setCardIdx((i) => Math.min(orderedCards.length - 1, i + 1));
                      setFlipped(false);
                      setShowHint(false);
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {currentCard.hint && !flipped && (
                    <button
                      type="button"
                      onClick={() => setShowHint((h) => !h)}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-amber-400 cursor-pointer"
                    >
                      {showHint ? 'Hide Hint' : 'Show Hint'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onToggleFlashcardMastered(currentCard.id)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                      currentCard.mastered
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-emerald-500'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{currentCard.mastered ? 'Mastered' : 'Mark Mastered'}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
