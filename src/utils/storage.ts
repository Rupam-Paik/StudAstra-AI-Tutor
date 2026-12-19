import type { Lesson, LessonLanguage } from '../types/lesson';
import type { BookClassProgress, HomeworkAssignment } from '../types/bookClass';
import { DEFAULT_HANDWRITING_PROFILE, type HandwritingProfile } from '../types/handwriting';

const LESSONS_KEY = 'studastra_ai_lessons_v1';
const SETTINGS_KEY = 'studastra_ai_settings_v1';

export interface AppSettings {
  theme: 'light' | 'dark';
  defaultLanguage: LessonLanguage;
  teacherVoice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  autoReadSteps: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  defaultLanguage: 'bn',
  teacherVoice: 'Kore',
  autoReadSteps: true,
};

export function loadLessons(): Lesson[] {
  try {
    const raw = window.localStorage.getItem(LESSONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLessons(lessons: Lesson[]): void {
  try {
    window.localStorage.setItem(LESSONS_KEY, JSON.stringify(lessons));
  } catch {
    // Storage quota reached or unavailable
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const BOOK_PROGRESS_KEY = 'studastra_book_progress_v1';
const HOMEWORK_KEY = 'studastra_homework_v1';

export const DEFAULT_BOOK_PROGRESS: BookClassProgress = {
  completedSubtopicKeys: [],
  vivaScores: {},
  lastTabSwitchCount: 0,
  parentPhone: '',
  studentName: '',
  totalStudyMinutes: 0,
};

export function loadBookProgress(): BookClassProgress {
  try {
    const raw = window.localStorage.getItem(BOOK_PROGRESS_KEY);
    if (!raw) return DEFAULT_BOOK_PROGRESS;
    return { ...DEFAULT_BOOK_PROGRESS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_BOOK_PROGRESS;
  }
}

export function saveBookProgress(progress: BookClassProgress): void {
  try {
    window.localStorage.setItem(BOOK_PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage errors
  }
}

export function loadHomework(): HomeworkAssignment[] {
  try {
    const raw = window.localStorage.getItem(HOMEWORK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHomework(items: HomeworkAssignment[]): void {
  try {
    window.localStorage.setItem(HOMEWORK_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

const HANDWRITING_KEY = 'studastra_handwriting_profile_v1';

export function loadHandwritingProfile(): HandwritingProfile {
  try {
    const raw = window.localStorage.getItem(HANDWRITING_KEY);
    if (!raw) return DEFAULT_HANDWRITING_PROFILE;
    return { ...DEFAULT_HANDWRITING_PROFILE, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_HANDWRITING_PROFILE;
  }
}

export function saveHandwritingProfile(profile: HandwritingProfile): void {
  try {
    window.localStorage.setItem(HANDWRITING_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function lessonToMarkdown(lesson: Lesson): string {
  if (lesson.masterNotesMarkdown && lesson.masterNotesMarkdown.trim().length > 200) {
    const header = [
      `# ${lesson.title}`,
      `**Subject:** ${lesson.subject} · **Source:** ${lesson.sourceLabel}`,
      lesson.sourceUrl ? `**Link:** ${lesson.sourceUrl}` : '',
      '',
      '---',
      '',
    ]
      .filter(Boolean)
      .join('\n');
    return `${header}\n${lesson.masterNotesMarkdown}`;
  }

  const lines: string[] = [];
  lines.push(`# ${lesson.title}`);
  lines.push(`**Subject:** ${lesson.subject} · **Source:** ${lesson.sourceLabel} · **Study Time:** ~${lesson.estimatedMinutes} min`);
  if (lesson.sourceUrl) lines.push(`**Link:** ${lesson.sourceUrl}`);
  lines.push('');
  lines.push('## Overview');
  lines.push(lesson.overview);
  lines.push('');

  if (lesson.keyTakeaways.length > 0) {
    lines.push('## Key Takeaways');
    lesson.keyTakeaways.forEach((item) => lines.push(`- ${item}`));
    lines.push('');
  }

  lines.push('## Detailed Notes');
  lesson.noteSections.forEach((sec, idx) => {
    lines.push(`### ${idx + 1}. ${sec.heading}`);
    lines.push(sec.summary);
    lines.push('');
    sec.detailedPoints.forEach((pt) => lines.push(`- ${pt}`));
    if (sec.formulasOrRules.length > 0) {
      lines.push('');
      lines.push('**Key Formulas & Rules:**');
      sec.formulasOrRules.forEach((f) => lines.push(`- \`${f}\``));
    }
    if (sec.example) {
      lines.push('');
      lines.push(`**Example:** ${sec.example}`);
    }
    if (sec.examTip) {
      lines.push('');
      lines.push(`**Exam Tip:** ${sec.examTip}`);
    }
    lines.push('');
  });

  if (lesson.examPitfalls.length > 0) {
    lines.push('## Common Mistakes & Exam Pitfalls');
    lesson.examPitfalls.forEach((item) => lines.push(`- ${item}`));
    lines.push('');
  }

  if (lesson.flashcards.length > 0) {
    lines.push('## Flashcards');
    lesson.flashcards.forEach((fc, idx) => {
      lines.push(`- **Q${idx + 1}:** ${fc.front}  \n  **A:** ${fc.back}`);
    });
    lines.push('');
  }

  if (lesson.citations.length > 0) {
    lines.push('## Sources');
    lesson.citations.forEach((c) => lines.push(`- [${c.title || c.url}](${c.url})`));
  }

  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
