import type { LessonLanguage } from '../types/lesson';

export type VoiceCommandType =
  | 'next_step'
  | 'prev_step'
  | 'speak_step'
  | 'stop_speaking'
  | 'open_notes'
  | 'open_practice'
  | 'open_classroom'
  | 'open_library'
  | 'open_studio'
  | 'toggle_video'
  | 'toggle_theme_dark'
  | 'toggle_theme_light'
  | 'turn_off_mic'
  | 'ask_doubt';

export interface ParsedVoiceCommand {
  type: VoiceCommandType;
  text: string;
}

export function getSpeechRecognitionLang(language: LessonLanguage): string {
  switch (language) {
    case 'bn':
    case 'banglish':
      return 'bn-IN';
    case 'hi':
      return 'hi-IN';
    default:
      return 'en-IN';
  }
}

export function parseVoiceCommand(rawTranscript: string): ParsedVoiceCommand {
  const t = rawTranscript.trim();
  const lower = t.toLowerCase();

  // Short direct navigation/control commands take precedence
  if (t.length <= 45) {
    if (/(stop mic|mic off|listening off|মাইক বন্ধ|চুপ থাকো|শোনা বন্ধ)/.test(lower)) {
      return { type: 'turn_off_mic', text: t };
    }
    if (/(next step|next slide|go next|move forward|পরের স্লাইড|পরের ধাপ|সামনে যাও|পোরের|porer|next)/.test(lower)) {
      return { type: 'next_step', text: t };
    }
    if (/(previous step|previous slide|go back|prev slide|আগের স্লাইড|আগের ধাপ|পেছনে যাও|ager|previous|go back)/.test(lower)) {
      return { type: 'prev_step', text: t };
    }
    if (/(stop speaking|stop reading|pause voice|be quiet|silence|থামো|পড়া থামাও|thamo|pause)/.test(lower)) {
      return { type: 'stop_speaking', text: t };
    }
    if (/(read this|teach me|explain this|repeat|speak again|আরেকবার বলো|পড়ে শোনাও|পড়াও|porao|arekbar|play voice)/.test(lower)) {
      return { type: 'speak_step', text: t };
    }
    if (/(open notes|show notes|go to notes|নোটস খোলো|নোট দেখাও|notes kholo|notes)/.test(lower)) {
      return { type: 'open_notes', text: t };
    }
    if (/(open quiz|start quiz|flashcard|practice|কুইজ|প্র্যাকটিস|ফ্ল্যাশকার্ড|quiz)/.test(lower)) {
      return { type: 'open_practice', text: t };
    }
    if (/(open classroom|whiteboard|show board|ক্লাসরুম|হোয়াইটবোর্ড|বোর্ড দেখাও|classroom)/.test(lower)) {
      return { type: 'open_classroom', text: t };
    }
    if (/(open library|saved lessons|লাইব্রেরি|সেভ করা পড়া|library)/.test(lower)) {
      return { type: 'open_library', text: t };
    }
    if (/(new lesson|create lesson|home|নতুন পড়া|নতুন ক্লাস|হোম|notun class)/.test(lower)) {
      return { type: 'open_studio', text: t };
    }
    if (/(show video|open video|hide video|ভিডিও দেখাও|ভিডিও বন্ধ|video)/.test(lower)) {
      return { type: 'toggle_video', text: t };
    }
    if (/(dark mode|ডার্ক মোড|কালো থিম)/.test(lower)) {
      return { type: 'toggle_theme_dark', text: t };
    }
    if (/(light mode|লাইট মোড|সাদা থিম)/.test(lower)) {
      return { type: 'toggle_theme_light', text: t };
    }
  }

  return { type: 'ask_doubt', text: t };
}

export function speakWithBrowserFallback(
  text: string,
  language: LessonLanguage,
  onEnd?: () => void,
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const targetLang = getSpeechRecognitionLang(language);
    utter.lang = targetLang;
    utter.rate = 0.96;
    utter.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const exactVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.split('-')[0].toLowerCase()));
    if (exactVoice) {
      utter.voice = exactVoice;
    }

    utter.onend = () => onEnd?.();
    utter.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function stopBrowserSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}
