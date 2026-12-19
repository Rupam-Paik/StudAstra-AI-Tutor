export type BookCategory = 'cengage' | 'rd-sharma' | 'classic' | 'problem-bank' | 'biology';

export interface BookItem {
  id: string;
  title: string;
  author: string;
  category: BookCategory;
  subject:
    | 'Algebra'
    | 'Calculus'
    | 'Coordinate Geometry'
    | 'Trigonometry'
    | 'Vectors & 3D'
    | 'Complete Math'
    | 'Biology'
    | 'Genetics & Evolution'
    | 'Complete Biology';
  driveFileId?: string;
  driveFolderId?: string;
  role: 'theory' | 'problems' | 'both';
  description: string;
  defaultChapters: string[];
}

export interface BookSubtopic {
  id: string;
  title: string;
  estimatedMinutes: number;
  keyConcepts: string[];
  formulasFocus: string[];
}

export interface HomeworkProblem {
  id: string;
  number: number;
  question: string;
  hint: string;
  sourceBook: string;
  difficulty: 'easy' | 'medium' | 'hard';
  completed: boolean;
}

export interface HomeworkAssignment {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterTitle: string;
  subtopicTitle: string;
  assignedAt: number;
  dueDate: string;
  problems: HomeworkProblem[];
  parentNotifiedAt?: number;
}

export interface StrictClassSession {
  bookId: string;
  bookTitle: string;
  author: string;
  driveFileId?: string;
  chapterTitle: string;
  subtopic: BookSubtopic;
  targetMinutes: number;
  hwCount: 10 | 20;
  sourceBookForHw: string;
  parentPhone?: string;
}

export interface BookClassProgress {
  completedSubtopicKeys: string[]; // `${bookId}::${chapterTitle}::${subtopicTitle}`
  vivaScores: Record<string, number>;
  lastTabSwitchCount: number;
  parentPhone: string;
  studentName: string;
  totalStudyMinutes: number;
}
