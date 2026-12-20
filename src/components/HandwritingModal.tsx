import React, { useRef, useState } from 'react';
import { Loader2, PenTool, RotateCcw, Upload, X } from 'lucide-react';
import {
  DEFAULT_HANDWRITING_PROFILE,
  HANDWRITING_SAMPLE_BN,
  HANDWRITING_SAMPLE_EN,
  type HandwritingProfile,
} from '../types/handwriting';
import type { LessonLanguage } from '../types/lesson';
import { compressImageIfNeeded } from '../utils/imageCompress';
import HandwrittenText from './HandwrittenText';

interface HandwritingModalProps {
  profile: HandwritingProfile;
  language: LessonLanguage;
  onSaveProfile: (next: HandwritingProfile) => void;
  onClose: () => void;
}

export default function HandwritingModal({
  profile,
  language,
  onSaveProfile,
  onClose,
}: HandwritingModalProps) {
  const isBn = language === 'bn' || language === 'banglish';
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replayKey, setReplayKey] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (!file.type.startsWith('image/')) {
      setError(isBn ? 'অনুগ্রহ করে PNG/JPG/WebP ছবি আপলোড করো।' : 'Please upload a PNG, JPG, or WebP photo.');
      return;
    }

    setAnalyzing(true);
    setError(null);
    try {
      const processed = await compressImageIfNeeded(file, 1200, 0.8);
      const imageBase64 = processed.data;
      const dataUrl = `data:${processed.mimeType};base64,${imageBase64}`;
      const res = await fetch('/api/handwriting/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType: processed.mimeType,
          language,
        }),
      });
      const raw = await res.text();
      let data: { profile?: HandwritingProfile; error?: string } = {};
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error(
          isBn
            ? 'সার্ভার থেকে সঠিক উত্তর আসেনি। কয়েক সেকেন্ড পরে আবার চেষ্টা করো।'
            : 'Unexpected response from server. Please try again.',
        );
      }
      if (!res.ok || !data.profile) {
        throw new Error(data.error || 'Could not analyze handwriting photo.');
      }

      // Store compact preview only if reasonably small for localStorage quota
      const nextProfile: HandwritingProfile = {
        ...data.profile,
        sampleImageUrl: dataUrl.length < 350000 ? dataUrl : undefined,
      };
      onSaveProfile(nextProfile);
      setReplayKey((k) => k + 1);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isBn
          ? 'হাতের লেখা বিশ্লেষণ করা যায়নি। আরেকটি পরিষ্কার ছবি দাও।'
          : 'Could not analyze the photo. Please try a clearer image.',
      );
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="max-w-xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <PenTool className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <span>{isBn ? 'আমার হাতের লেখায় AI টিউটর লিখবে' : 'Personal Handwriting Style'}</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {isBn
                ? 'সাদা কাগজে নিচের বাংলা ও ইংরেজি লাইন দুটি লিখে পরিষ্কার ছবি তুলে আপলোড করো। AI তোমার লেখার ভঙ্গি, বাঁক, ফাঁকা জায়গা ও মোটা-সরু ধরন বিশ্লেষণ করে বোর্ডে সেই স্টাইলেই অক্ষরে-অক্ষরে লাইভ লিখবে।'
                : 'Write the sample Bengali & English lines below on white paper and upload a clear photo. The AI matches your slant, spacing, weight, and font style on the live smartboard.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Exact Sample Sentences */}
        <div className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/30 p-4 space-y-2.5 text-xs">
          <p className="font-semibold text-blue-900 dark:text-blue-300">
            {isBn ? 'সাদা কাগজে এই ২টি লাইন লিখে ছবি তোলো:' : 'Write these 2 lines on plain paper:'}
          </p>
          <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed">
            {HANDWRITING_SAMPLE_BN}
          </p>
          <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed">
            {HANDWRITING_SAMPLE_EN}
          </p>
        </div>

        {/* Upload Button */}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={handleUpload}
          />
          <button
            type="button"
            disabled={analyzing}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white cursor-pointer"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isBn ? 'হাতের লেখা বিশ্লেষণ হচ্ছে...' : 'Analyzing handwriting...'}</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>{isBn ? 'হাতের লেখার ছবি আপলোড করো' : 'Upload Handwriting Photo'}</span>
              </>
            )}
          </button>

          {profile.isCustom && (
            <button
              type="button"
              onClick={() => {
                onSaveProfile(DEFAULT_HANDWRITING_PROFILE);
                setReplayKey((k) => k + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-red-400 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isBn ? 'ডিফল্টে ফেরাও' : 'Reset Default'}</span>
            </button>
          )}
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
        )}

        {/* Live Writing Preview */}
        <div className="rounded-xl board-surface-chalk p-4 space-y-2.5 text-white border border-slate-700">
          <div className="flex items-center justify-between text-[11px] text-emerald-200/90">
            <span>
              {profile.name} · {profile.bengaliFont} / {profile.englishFont} · slant {profile.slantDeg}°
            </span>
            <button
              type="button"
              onClick={() => setReplayKey((k) => k + 1)}
              className="text-amber-300 hover:underline cursor-pointer font-semibold"
            >
              {isBn ? 'আবার লিখে দেখাও' : 'Replay'}
            </button>
          </div>
          <p className="text-base sm:text-lg leading-relaxed min-h-[3.5rem]">
            <HandwrittenText
              key={`bn-${replayKey}-${profile.bengaliFont}-${profile.slantDeg}`}
              text="আজ আমরা বল ও গতিসূত্র শিখব: F = dp/dt = ma"
              profile={profile}
              isChalk
              replayKey={replayKey}
            />
          </p>
          {profile.summary && (
            <p className="text-[11px] text-slate-300/90 pt-1 border-t border-white/10">
              {profile.summary}
            </p>
          )}
        </div>

        {profile.sampleImageUrl && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {isBn ? 'সংরক্ষিত নমুনা ছবি:' : 'Saved sample photo:'}
            </p>
            <img
              src={profile.sampleImageUrl}
              alt="Uploaded handwriting sample"
              className="max-h-32 rounded-lg border border-slate-200 dark:border-slate-700 object-contain bg-white"
            />
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 dark:bg-blue-600 text-white cursor-pointer"
          >
            {isBn ? 'বোর্ডে ফিরে যাও' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
}
