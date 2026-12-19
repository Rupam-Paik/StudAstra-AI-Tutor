export type BengaliHandFont = 'Atma' | 'Galada' | 'Mina' | 'Hind Siliguri' | 'Noto Sans Bengali';
export type EnglishHandFont =
  | 'Kalam'
  | 'Caveat'
  | 'Patrick Hand'
  | 'Indie Flower'
  | 'Shadows Into Light';

export interface HandwritingProfile {
  name: string;
  bengaliFont: BengaliHandFont;
  englishFont: EnglishHandFont;
  slantDeg: number; // -8 to 10
  letterSpacingEm: number; // -0.02 to 0.08
  wordSpacingEm: number; // 0 to 0.25
  fontScale: number; // 0.9 to 1.25
  strokeWeight: 400 | 500 | 600 | 700;
  wobblePx: number; // 0 to 2.5
  writeSpeedMs: number; // 18 to 55 ms per grapheme
  sampleImageUrl?: string; // tiny preview data URL
  summary?: string;
  isCustom: boolean;
}

export const DEFAULT_HANDWRITING_PROFILE: HandwritingProfile = {
  name: 'Classic Teacher Hand',
  bengaliFont: 'Atma',
  englishFont: 'Kalam',
  slantDeg: -2,
  letterSpacingEm: 0.01,
  wordSpacingEm: 0.08,
  fontScale: 1.08,
  strokeWeight: 500,
  wobblePx: 0.8,
  writeSpeedMs: 28,
  summary: 'Warm natural classroom chalk/marker handwriting.',
  isCustom: false,
};

export const HANDWRITING_SAMPLE_BN =
  'আজকের গণিত ও বিজ্ঞানের ক্লাসে আমরা মন দিয়ে প্রতিটি সূত্র শিখব — E = mc², x² + y² = r²।';

export const HANDWRITING_SAMPLE_EN =
  'The quick brown fox jumps over the lazy dog 0123456789 — F = ma, Δx → 0.';
