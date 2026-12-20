export type LessonLanguage = 'en' | 'bn' | 'hi' | 'banglish';
export type LessonDepth = 'quick' | 'detailed' | 'mastery';
export type SourceType = 'youtube' | 'url' | 'topic' | 'text' | 'file';

export interface SourceCitation {
  url: string;
  title?: string;
}

export interface WhiteboardDiagramNode {
  label: string;
  detail: string;
}

export interface TeachingStep {
  stepNumber: number;
  title: string;
  conceptTag: string;
  spokenScript: string;
  keyPoints: string[];
  formulas: string[];
  diagramNodes: WhiteboardDiagramNode[];
  analogy: string;
  memoryHook: string;
  checkpointQuestion: string;
  checkpointAnswer: string;
}

export interface NoteSection {
  id: string;
  heading: string;
  summary: string;
  detailedPoints: string[];
  formulasOrRules: string[];
  example: string;
  examTip: string;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  hint: string;
  mastered?: boolean;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface DoubtMessage {
  id: string;
  role: 'student' | 'teacher';
  text: string;
  boardNote?: string;
  suggestedFollowUp?: string;
  imagePreview?: string;
  timestamp: number;
}

export interface Lesson {
  id: string;
  title: string;
  subject: string;
  sourceType: SourceType;
  sourceLabel: string;
  youtubeId?: string;
  sourceUrl?: string;
  language: LessonLanguage;
  depth: LessonDepth;
  estimatedMinutes: number;
  overview: string;
  keyTakeaways: string[];
  examPitfalls: string[];
  steps: TeachingStep[];
  noteSections: NoteSection[];
  flashcards: Flashcard[];
  quiz: QuizQuestion[];
  masterNotesMarkdown?: string;
  masterNotesGeneratedAt?: number;
  citations: SourceCitation[];
  doubts: DoubtMessage[];
  currentStepIndex: number;
  quizBestScore?: number;
  quizCompletedCount?: number;
  createdAt: number;
  updatedAt: number;
  bookmarked?: boolean;
  isDoubtBatch?: boolean;
}

export interface UploadedFilePayload {
  name: string;
  mimeType: string;
  data: string; // base64 without data URL prefix
}
