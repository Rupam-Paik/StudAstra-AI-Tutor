import express, { type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ActivityHandling,
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Standard server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 4 Live API (BidiGenerateContent)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

type LessonLanguage = 'en' | 'bn' | 'hi' | 'banglish';
type LessonDepth = 'quick' | 'detailed' | 'mastery';
type SourceType = 'youtube' | 'url' | 'topic' | 'text' | 'file';

const LANGUAGE_INSTRUCTIONS: Record<LessonLanguage, string> = {
  en: 'Write all explanations, notes, whiteboard steps, spoken scripts, flashcards, and quiz items in clear, encouraging English suitable for students.',
  bn: 'Write all explanations, notes, whiteboard steps, spoken scripts, flashcards, and quiz items in natural, clear Bengali script (বাংলা হরফে). Keep standard mathematical symbols, scientific units, and essential technical terms crisp (e.g., Force, ATP, F = ma) alongside Bengali explanation.',
  hi: 'Write all explanations, notes, whiteboard steps, spoken scripts, flashcards, and quiz items in natural, clear Hindi (देवनागरी लिपि). Keep mathematical formulas and standard scientific symbols clear.',
  banglish: 'Write all explanations, notes, whiteboard steps, spoken scripts, flashcards, and quiz items in friendly, natural Banglish (Bengali written in English letters, e.g., "Ei chapter-e amra shikhbo...") so Bengali students can read effortlessly.',
};

// Fast classroom-launch counts so live voice + laser smartboard open within seconds.
// Full exhaustive textbook-grade notes continue generating in background via /api/lesson/deep-notes.
const DEPTH_COUNTS: Record<LessonDepth, { steps: string; notes: string; flashcards: string; quiz: string }> = {
  quick: { steps: '3', notes: '3', flashcards: '4', quiz: '4' },
  detailed: { steps: '4', notes: '4-5', flashcards: '5', quiz: '5' },
  mastery: { steps: '5', notes: '5-6', flashcards: '6', quiz: '6' },
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const TTS_LANGUAGE_MAP: Record<LessonLanguage, string> = {
  en: 'en-IN',
  bn: 'bn-IN',
  hi: 'hi-IN',
  banglish: 'bn-IN',
};

function extractYouTubeId(rawUrl: string): string | undefined {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : undefined;
    }
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      const markerIdx = parts.findIndex((p) => ['embed', 'shorts', 'live', 'v'].includes(p));
      if (markerIdx !== -1 && parts[markerIdx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
        return parts[markerIdx + 1];
      }
    }
  } catch {
    const fallback = rawUrl.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/);
    if (fallback) return fallback[1];
  }
  return undefined;
}

async function fetchYouTubeOEmbed(videoUrl: string): Promise<{ title?: string; author?: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return {};
    const json = (await res.json()) as { title?: string; author_name?: string };
    return { title: json.title, author: json.author_name };
  } catch {
    return {};
  }
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractCitations(interaction: any): Array<{ url: string; title?: string }> {
  const seen = new Set<string>();
  const citations: Array<{ url: string; title?: string }> = [];
  for (const step of interaction?.steps ?? []) {
    if (step?.type === 'model_output') {
      for (const block of step?.content ?? []) {
        if (block?.type === 'text') {
          for (const ann of block?.annotations ?? []) {
            if (ann?.type === 'url_citation' && typeof ann?.url === 'string' && isSafeHttpUrl(ann.url)) {
              if (!seen.has(ann.url)) {
                seen.add(ann.url);
                citations.push({ url: ann.url, title: typeof ann.title === 'string' ? ann.title : undefined });
              }
            }
          }
        }
      }
    }
  }
  return citations.slice(0, 8);
}

function getApiErrorMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|403|PERMISSION_DENIED/i.test(msg)) {
    return {
      status: 403,
      message: 'API key check failed. Please verify the key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
    return {
      status: 429,
      message: 'AI usage limit reached right now. Please wait a moment and try again.',
    };
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return {
      status: 404,
      message: 'The requested AI model endpoint was not found.',
    };
  }
  return {
    status: 500,
    message: msg || 'An unexpected AI error occurred.',
  };
}

function cleanAndParseJson<T>(rawText: string | undefined): T {
  if (!rawText) {
    throw new Error('Model returned an empty response.');
  }
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return JSON.parse(cleaned) as T;
}

const LESSON_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subject: { type: 'string' },
    estimatedMinutes: { type: 'integer' },
    overview: { type: 'string' },
    keyTakeaways: {
      type: 'array',
      items: { type: 'string' },
    },
    examPitfalls: {
      type: 'array',
      items: { type: 'string' },
    },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          stepNumber: { type: 'integer' },
          title: { type: 'string' },
          conceptTag: { type: 'string' },
          spokenScript: { type: 'string' },
          keyPoints: { type: 'array', items: { type: 'string' } },
          formulas: { type: 'array', items: { type: 'string' } },
          diagramNodes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                detail: { type: 'string' },
              },
              required: ['label', 'detail'],
            },
          },
          analogy: { type: 'string' },
          memoryHook: { type: 'string' },
          checkpointQuestion: { type: 'string' },
          checkpointAnswer: { type: 'string' },
        },
        required: [
          'stepNumber',
          'title',
          'conceptTag',
          'spokenScript',
          'keyPoints',
          'formulas',
          'diagramNodes',
          'analogy',
          'memoryHook',
          'checkpointQuestion',
          'checkpointAnswer',
        ],
      },
    },
    noteSections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          heading: { type: 'string' },
          summary: { type: 'string' },
          detailedPoints: { type: 'array', items: { type: 'string' } },
          formulasOrRules: { type: 'array', items: { type: 'string' } },
          example: { type: 'string' },
          examTip: { type: 'string' },
        },
        required: ['id', 'heading', 'summary', 'detailedPoints', 'formulasOrRules', 'example', 'examTip'],
      },
    },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          front: { type: 'string' },
          back: { type: 'string' },
          hint: { type: 'string' },
        },
        required: ['id', 'front', 'back', 'hint'],
      },
    },
    quiz: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
        },
        required: ['id', 'question', 'options', 'correctIndex', 'explanation', 'difficulty'],
      },
    },
  },
  required: [
    'title',
    'subject',
    'estimatedMinutes',
    'overview',
    'keyTakeaways',
    'examPitfalls',
    'steps',
    'noteSections',
    'flashcards',
    'quiz',
  ],
};

const LESSON_LAUNCH_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subject: { type: 'string' },
    estimatedMinutes: { type: 'integer' },
    overview: { type: 'string' },
    keyTakeaways: { type: 'array', items: { type: 'string' } },
    examPitfalls: { type: 'array', items: { type: 'string' } },
    noteSections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          heading: { type: 'string' },
          summary: { type: 'string' },
          detailedPoints: { type: 'array', items: { type: 'string' } },
          formulasOrRules: { type: 'array', items: { type: 'string' } },
          example: { type: 'string' },
          examTip: { type: 'string' },
        },
        required: ['id', 'heading', 'summary', 'detailedPoints', 'formulasOrRules', 'example', 'examTip'],
      },
    },
  },
  required: ['title', 'subject', 'estimatedMinutes', 'overview', 'keyTakeaways', 'examPitfalls', 'noteSections'],
};

const EXTRAS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          front: { type: 'string' },
          back: { type: 'string' },
          hint: { type: 'string' },
        },
        required: ['id', 'front', 'back', 'hint'],
      },
    },
    quiz: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
          difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
        },
        required: ['id', 'question', 'options', 'correctIndex', 'explanation', 'difficulty'],
      },
    },
  },
  required: ['flashcards', 'quiz'],
};

const app = express();
app.use(express.json({ limit: '50mb' }));

app.post('/api/lesson/generate', async (req: Request, res: Response) => {
  try {
    const {
      sourceType,
      content,
      titleHint,
      language = 'en',
      depth = 'detailed',
      fileData,
    } = req.body as {
      sourceType?: SourceType;
      content?: string;
      titleHint?: string;
      language?: LessonLanguage;
      depth?: LessonDepth;
      fileData?: { name?: string; mimeType?: string; data?: string };
    };

    const validSourceTypes: SourceType[] = ['youtube', 'url', 'topic', 'text', 'file'];
    if (!sourceType || !validSourceTypes.includes(sourceType)) {
      res.status(400).json({ error: 'Invalid lesson source type.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'en';
    const safeDepth: LessonDepth = ['quick', 'detailed', 'mastery'].includes(depth) ? depth : 'detailed';
    const trimmedContent = (content ?? '').trim();

    if (sourceType !== 'file' && !trimmedContent) {
      res.status(400).json({ error: 'Please provide a YouTube link, URL, topic, or lecture text.' });
      return;
    }
    if (sourceType === 'file' && (!fileData?.data || !fileData?.mimeType)) {
      res.status(400).json({ error: 'Please attach a valid image or PDF file.' });
      return;
    }

    if ((sourceType === 'youtube' || sourceType === 'url') && !isSafeHttpUrl(trimmedContent)) {
      res.status(400).json({ error: 'Please enter a valid http/https URL.' });
      return;
    }

    let youtubeId: string | undefined;
    let sourceLabel = trimmedContent.slice(0, 80);
    let groundedBrief = '';
    let citations: Array<{ url: string; title?: string }> = [];
    let watchedVideoDirectly = false;

    // Step 1: Ground YouTube or Web URLs without google_search (which hits free-tier 429 quota)
    if (sourceType === 'youtube') {
      youtubeId = extractYouTubeId(trimmedContent);
      const canonicalUrl = youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : trimmedContent;
      const oembed = await fetchYouTubeOEmbed(canonicalUrl);

      if (oembed.title) {
        sourceLabel = oembed.author ? `${oembed.title} — ${oembed.author}` : oembed.title;
      } else if (titleHint?.trim()) {
        sourceLabel = titleHint.trim();
      }

      if (isSafeHttpUrl(canonicalUrl)) {
        citations.push({ url: canonicalUrl, title: oembed.title ? sourceLabel : canonicalUrl });
      }

      // First try Gemini's native video understanding with a strict timeout so live/long videos never stall launch
      const isLiveUrl = /\/live\//i.test(trimmedContent);
      if (youtubeId) {
        try {
          const videoTimeoutMs = isLiveUrl && !oembed.title ? 4000 : 7000;
          const videoResearch = await withTimeout(
            ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: [
                { type: 'video' as const, uri: canonicalUrl },
                {
                  type: 'text' as const,
                  text: `Briefly outline this educational YouTube lecture.${oembed.title ? ` Title: "${oembed.title}".` : ''}${titleHint ? ` Student focus: "${titleHint}".` : ''}\nReturn compact bullets: (1) exact topic/title, (2) main subtopics in order, (3) key formulas/laws, (4) key example(s). Keep it concise.`,
                },
              ],
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
            videoTimeoutMs,
            'YouTube video preview',
          );
          if (videoResearch.output_text && videoResearch.output_text.trim().length > 30) {
            groundedBrief = videoResearch.output_text.trim();
            watchedVideoDirectly = true;
          }
        } catch (videoErr) {
          console.warn('Native YouTube video analysis unavailable/timed out:', videoErr instanceof Error ? videoErr.message : videoErr);
        }
      }

      // Fallback when video is restricted/live/unlisted or timed out: use oEmbed title or student's titleHint immediately
      if (!watchedVideoDirectly) {
        if (oembed.title || titleHint?.trim()) {
          const knownTopic = oembed.title
            ? `"${oembed.title}"${oembed.author ? ` (by ${oembed.author})` : ''}`
            : `"${titleHint!.trim()}"`;
          groundedBrief = `Note: YouTube video analysis was skipped or unavailable for this link, so build the authoritative lesson covering the exact subject and concepts of ${knownTopic}.${titleHint?.trim() && oembed.title ? ` Student focus: ${titleHint.trim()}` : ''}`;
        } else {
          res.status(422).json({
            error:
              safeLang === 'bn'
                ? 'এই YouTube ভিডিও বা লাইভ লিংকটি প্রাইভেট/আনলিস্টেড বা YouTube সরাসরি অ্যাক্সেস দেয়নি। নিচের অপশনাল বক্সে ভিডিওটির নাম বা টপিক লিখে দিন, অথবা Paste Text-এ ট্রান্সক্রিপ্ট দিয়ে আবার চাপুন — সাথে সাথেই ক্লাস শুরু হবে!'
                : 'YouTube blocked direct access to this live or restricted video link, so its title could not be read. Type the lecture title or topic in the optional box below (or paste the transcript in Paste Text) to start immediately.',
          });
          return;
        }
      }
    } else if (sourceType === 'url') {
      if (isSafeHttpUrl(trimmedContent)) {
        citations.push({ url: trimmedContent, title: trimmedContent });
      }
      try {
        const urlInteraction = await withTimeout(
          ai.interactions.create({
            model: 'gemini-helium',
            input: `Extract a concise educational outline from this webpage: ${trimmedContent}\n${titleHint ? `Student focus: ${titleHint}` : ''}\n\nList exact topic, main concepts, formulas, and key example(s) in compact bullets.`,
            tools: [{ type: 'url_context' }],
            system_instruction:
              'You are an academic researcher extracting key lecture structure quickly for a live teacher. If unreadable, state that briefly.',
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          10000,
          'Webpage fetch',
        );
        const text = (urlInteraction.output_text ?? '').trim();
        const urlCitations = extractCitations(urlInteraction);
        for (const c of urlCitations) {
          if (!citations.some((existing) => existing.url === c.url)) {
            citations.push(c);
          }
        }
        const looksBlocked =
          !text || /unable to summarize|boilerplate|cannot access|could not retrieve|no content/i.test(text.slice(0, 220));
        if (!looksBlocked) {
          groundedBrief = text;
        }
      } catch (urlErr) {
        console.warn('URL context fetch warning:', urlErr instanceof Error ? urlErr.message : urlErr);
      }

      if (!groundedBrief) {
        if (titleHint?.trim()) {
          sourceLabel = titleHint.trim();
          groundedBrief = `Build an authoritative lesson on "${titleHint.trim()}" (referenced URL: ${trimmedContent}).`;
        } else {
          res.status(422).json({
            error:
              safeLang === 'bn'
                ? 'এই ওয়েবপেজ থেকে লেখা পড়া যায়নি। নিচের বক্সে টপিকের নাম লিখুন অথবা Paste Text-এ লেখাটি কপি করে দিন।'
                : 'Could not read readable content from that webpage. Please enter the topic title in the optional box below or paste the text directly in Paste Text.',
          });
          return;
        }
      }
    } else if (sourceType === 'topic') {
      sourceLabel = trimmedContent;
    } else if (sourceType === 'text') {
      sourceLabel = titleHint?.trim() || 'Pasted Lecture Notes';
    } else if (sourceType === 'file') {
      sourceLabel = fileData?.name || 'Uploaded Study Material';
    }

    const counts = DEPTH_COUNTS[safeDepth];
    const systemInstruction = `You are "StudAstra AI teacher", a live 1-on-1 personal tutor.
Generate ONLY the smartboard launch structure quickly so the live voice class & laser pointer open in seconds (quiz, flashcards, and exhaustive textbook notes load right after in the background):
1. ${LANGUAGE_INSTRUCTIONS[safeLang]}
2. Create ${counts.notes} structured smartboard "noteSections" covering the chapter's major subtopics in teaching order. For each section write:
   - "summary": 1 crisp sentence.
   - "detailedPoints": 3-4 clear, high-signal points.
   - "formulasOrRules": 0-2 key formulas/rules (or []).
   - "example": 1 brief real-world or solved example.
   - "examTip": 1 short exam tip.
3. Also fill "title", "subject", "estimatedMinutes", "overview" (1-2 sentences), "keyTakeaways" (3 short lines), and "examPitfalls" (2 short lines).
4. Plain clean strings only, no markdown fences.`;

    const structuredPromptText = (() => {
      if (sourceType === 'youtube' || sourceType === 'url') {
        return `Build the smartboard launch structure from this lecture research:\n\nSource URL: ${trimmedContent}\nSource Label: ${sourceLabel}\n\nResearch Summary:\n${groundedBrief || sourceLabel}`;
      }
      if (sourceType === 'topic') {
        return `Build the smartboard launch structure for the topic: "${trimmedContent}".${titleHint ? `\nStudent level / goal: ${titleHint}` : ''}`;
      }
      if (sourceType === 'text') {
        return `Build the smartboard launch structure from these lecture notes / transcript:\n\n${titleHint ? `Title hint: ${titleHint}\n` : ''}${trimmedContent.slice(0, 14000)}`;
      }
      return `Analyze the attached study material (${fileData?.name ?? 'document'}) and build a smartboard launch structure.${titleHint ? `\nStudent instructions: ${titleHint}` : ''}${trimmedContent ? `\nExtra context: ${trimmedContent}` : ''}`;
    })();

    const inputPayload =
      sourceType === 'file' && fileData?.data && fileData?.mimeType
        ? [
            {
              type: (fileData.mimeType.startsWith('image/') ? 'image' : 'document') as 'image' | 'document',
              mime_type: fileData.mimeType,
              data: fileData.data,
            },
            {
              type: 'text' as const,
              text: structuredPromptText,
            },
          ]
        : structuredPromptText;

    const generateLaunchJson = async (model: string) =>
      ai.interactions.create({
        model,
        input: inputPayload,
        system_instruction: systemInstruction,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LESSON_LAUNCH_SCHEMA,
        },
        generation_config: {
          thinking_level: 'minimal',
        },
        store: false,
      });

    let lessonInteraction;
    try {
      lessonInteraction = await generateLaunchJson('gemini-3.5-flash-lite');
    } catch (fastErr) {
      console.warn('Fast launch model fallback to gemini-helium:', fastErr instanceof Error ? fastErr.message : fastErr);
      lessonInteraction = await generateLaunchJson('gemini-helium');
    }

    const parsed = cleanAndParseJson<Record<string, any>>(lessonInteraction.output_text);

    const now = Date.now();
    const noteSections = Array.isArray(parsed.noteSections)
      ? parsed.noteSections.map((n: any, idx: number) => ({
          id: n.id || `note-${idx + 1}`,
          heading: String(n.heading ?? `Section ${idx + 1}`),
          summary: String(n.summary ?? ''),
          detailedPoints: Array.isArray(n.detailedPoints) ? n.detailedPoints.map(String) : [],
          formulasOrRules: Array.isArray(n.formulasOrRules) ? n.formulasOrRules.map(String) : [],
          example: String(n.example ?? ''),
          examTip: String(n.examTip ?? ''),
        }))
      : [];

    const lesson = {
      id: `lesson-${now}-${Math.random().toString(36).slice(2, 7)}`,
      title: String(parsed.title || sourceLabel || 'Untitled Lesson'),
      subject: String(parsed.subject || 'General Studies'),
      sourceType,
      sourceLabel,
      youtubeId,
      sourceUrl: isSafeHttpUrl(trimmedContent) ? trimmedContent : undefined,
      language: safeLang,
      depth: safeDepth,
      estimatedMinutes: Math.max(5, Number(parsed.estimatedMinutes) || 15),
      overview: String(parsed.overview ?? ''),
      keyTakeaways: Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways.map(String) : [],
      examPitfalls: Array.isArray(parsed.examPitfalls) ? parsed.examPitfalls.map(String) : [],
      steps: [],
      noteSections,
      flashcards: [],
      quiz: [],
      citations,
      doubts: [],
      currentStepIndex: 0,
      createdAt: now,
      updatedAt: now,
      bookmarked: false,
    };

    res.json({ lesson });
  } catch (err) {
    console.error('Lesson generation error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// Background generator for flashcards & quiz so class start stays ultra-fast
app.post('/api/lesson/extras', async (req: Request, res: Response) => {
  try {
    const {
      title,
      subject,
      overview,
      language = 'en',
      depth = 'detailed',
      sectionHeadings = [],
    } = req.body as {
      title?: string;
      subject?: string;
      overview?: string;
      language?: LessonLanguage;
      depth?: LessonDepth;
      sectionHeadings?: string[];
    };

    if (!title?.trim()) {
      res.status(400).json({ error: 'Lesson title is required.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'en';
    const safeDepth: LessonDepth = ['quick', 'detailed', 'mastery'].includes(depth) ? depth : 'detailed';
    const counts = DEPTH_COUNTS[safeDepth];

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Lesson: "${title.trim()}" (${subject || 'Studies'})\nOverview: ${overview || ''}\nTopics covered: ${sectionHeadings.join(', ')}\n\nCreate ${counts.flashcards} sharp active-recall flashcards and ${counts.quiz} multiple-choice quiz questions (4 distinct options each, accurate correctIndex 0..3, crisp explanation).`,
      system_instruction: `You are "StudAstra AI teacher". ${LANGUAGE_INSTRUCTIONS[safeLang]} Keep strings clean plain text without markdown code fences.`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: EXTRAS_RESPONSE_SCHEMA,
      },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const parsed = cleanAndParseJson<Record<string, any>>(interaction.output_text);
    const flashcards = Array.isArray(parsed.flashcards)
      ? parsed.flashcards.map((f: any, idx: number) => ({
          id: f.id || `fc-${idx + 1}`,
          front: String(f.front ?? ''),
          back: String(f.back ?? ''),
          hint: String(f.hint ?? ''),
          mastered: false,
        }))
      : [];
    const quiz = Array.isArray(parsed.quiz)
      ? parsed.quiz.map((q: any, idx: number) => ({
          id: q.id || `q-${idx + 1}`,
          question: String(q.question ?? ''),
          options: Array.isArray(q.options) && q.options.length >= 2 ? q.options.map(String) : ['Option A', 'Option B', 'Option C', 'Option D'],
          correctIndex: Math.min(
            Math.max(0, Number.isInteger(q.correctIndex) ? q.correctIndex : 0),
            Math.max(0, (Array.isArray(q.options) ? q.options.length : 4) - 1),
          ),
          explanation: String(q.explanation ?? ''),
          difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
        }))
      : [];

    res.json({ flashcards, quiz });
  } catch (err) {
    console.warn('Extras generation warning:', err instanceof Error ? err.message : err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/tutor/ask', async (req: Request, res: Response) => {
  try {
    const {
      lessonTitle,
      currentSlide,
      notesSummary,
      history = [],
      question,
      language = 'en',
      imageData,
    } = req.body as {
      lessonTitle?: string;
      currentSlide?: { title?: string; keyPoints?: string[]; formulas?: string[]; spokenScript?: string };
      notesSummary?: string;
      history?: Array<{ role: 'student' | 'teacher'; text: string }>;
      question?: string;
      language?: LessonLanguage;
      imageData?: { mimeType: string; data: string };
    };

    const safeQuestion = (question ?? '').trim();
    if (!safeQuestion && !imageData?.data) {
      res.status(400).json({ error: 'Please ask a question or upload an image.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'en';
    const recentHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .map((m) => `${m.role === 'student' ? 'Student' : 'Teacher'}: ${m.text}`)
          .join('\n')
      : '';

    const systemInstruction = `You are "StudAstra AI teacher" answering a live doubt mid-class with warmth, patience, and clarity.
${LANGUAGE_INSTRUCTIONS[safeLang]}
Rules:
- Keep "answer" concise, conversational, and directly helpful (2-5 clear sentences or crisp numbered steps if solving a math/science problem). No fluff or robotic disclaimers.
- Populate "boardNote" with a short crisp takeaway formula, rule, or memory line to pin on the whiteboard (or empty string if not needed).
- Populate "suggestedFollowUp" with one helpful short next question the student might ask.`;

    const promptText = `Lesson: ${lessonTitle ?? 'Study Session'}
Current Whiteboard Slide: ${currentSlide?.title ?? 'Overview'}
Slide Key Points: ${(currentSlide?.keyPoints ?? []).join(' | ')}
Slide Formulas: ${(currentSlide?.formulas ?? []).join(' | ')}
Context Summary: ${(notesSummary ?? '').slice(0, 1200)}
${recentHistory ? `\nRecent conversation:\n${recentHistory}\n` : ''}
Student's Question: ${safeQuestion || 'Please inspect the attached problem/diagram image and solve or explain it step by step.'}`;

    const inputPayload =
      imageData?.data && imageData?.mimeType
        ? [
            { type: 'image' as const, mime_type: imageData.mimeType, data: imageData.data },
            { type: 'text' as const, text: promptText },
          ]
        : promptText;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputPayload,
      system_instruction: systemInstruction,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string' },
            boardNote: { type: 'string' },
            suggestedFollowUp: { type: 'string' },
          },
          required: ['answer', 'boardNote', 'suggestedFollowUp'],
        },
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const parsed = cleanAndParseJson<{ answer: string; boardNote?: string; suggestedFollowUp?: string }>(
      interaction.output_text,
    );

    res.json({
      answer: String(parsed.answer ?? ''),
      boardNote: parsed.boardNote ? String(parsed.boardNote) : '',
      suggestedFollowUp: parsed.suggestedFollowUp ? String(parsed.suggestedFollowUp) : '',
    });
  } catch (err) {
    console.error('Tutor ask error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/tutor/speak', async (req: Request, res: Response) => {
  try {
    const { text, language = 'en', voice = 'Kore' } = req.body as {
      text?: string;
      language?: LessonLanguage;
      voice?: string;
    };

    const safeText = (text ?? '').trim().slice(0, 1800);
    if (!safeText) {
      res.status(400).json({ error: 'No text provided for speech synthesis.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'en';
    const allowedVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
    const safeVoice = allowedVoices.includes(voice) ? voice : 'Kore';

    const ttsInteraction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: safeText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, clear, encouraging personal teacher explaining calmly at a comfortable pace',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: TTS_LANGUAGE_MAP[safeLang],
            voice: safeVoice,
          },
        ],
      },
      store: false,
    });

    const audio = ttsInteraction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'Speech service did not return audio data.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (err) {
    console.error('Tutor speak error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/lesson/expand-note', async (req: Request, res: Response) => {
  try {
    const { lessonTitle, heading, summary, language = 'en' } = req.body as {
      lessonTitle?: string;
      heading?: string;
      summary?: string;
      language?: LessonLanguage;
    };
    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'en';

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Lesson: ${lessonTitle ?? ''}\nNote section: ${heading ?? ''}\nCurrent summary: ${summary ?? ''}\n\nProvide 3 extra deep-dive exam points, 1 worked numerical or practical example, and 1 quick memory mnemonic.`,
      system_instruction: `You are StudAstra AI teacher deepening a student's revision note. ${LANGUAGE_INSTRUCTIONS[safeLang]}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            extraPoints: { type: 'array', items: { type: 'string' } },
            workedExample: { type: 'string' },
            mnemonic: { type: 'string' },
          },
          required: ['extraPoints', 'workedExample', 'mnemonic'],
        },
      },
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const parsed = cleanAndParseJson<{ extraPoints: string[]; workedExample: string; mnemonic: string }>(
      interaction.output_text,
    );
    res.json(parsed);
  } catch (err) {
    console.error('Expand note error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/lesson/deep-notes', async (req: Request, res: Response) => {
  try {
    const {
      title,
      subject,
      sourceLabel,
      overview,
      language = 'bn',
      existingOutline,
    } = req.body as {
      title?: string;
      subject?: string;
      sourceLabel?: string;
      overview?: string;
      language?: LessonLanguage;
      existingOutline?: string[];
    };

    if (!title?.trim()) {
      res.status(400).json({ error: 'Lesson title is required.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'bn';
    const outlineText = Array.isArray(existingOutline) && existingOutline.length > 0
      ? existingOutline.map((h, i) => `${i + 1}. ${h}`).join('\n')
      : '';

    const systemInstruction = `You are a top national-award teacher writing COMPLETE, TEXTBOOK-GRADE, FULL-CHAPTER MASTER NOTES for a serious student preparing for board & competitive exams.
${LANGUAGE_INSTRUCTIONS[safeLang]}

STRICT QUALITY RULES:
- DO NOT write a tiny summary or skip subtopics! Write exhaustive, deeply explained, crystal-clear coaching-level chapter notes.
- Organize strictly in clean GitHub-Flavored Markdown with clear ## and ### headings, **bold key terms**, bullet lists, numbered derivations, clean Markdown tables, and blockquote callouts (> Exam Tip / > Key Insight).
- Include ALL of these complete sections in order:
  1. ## Chapter Roadmap & Core Idea (what this chapter teaches, why it matters, prerequisite concepts)
  2. ## Complete Concept-by-Concept Explanation (cover EVERY subtopic in full depth: formal definition, intuitive physical/real-life meaning, step-by-step derivation or mechanism, special cases, boundary conditions, exceptions!)
  3. ## Complete Formula & Rules Reference Table (Markdown table with columns: Formula / Rule | Symbols & Meaning | SI Units / Scope | When to Use)
  4. ## Key Comparisons & Differences (Markdown comparison table contrasting commonly confused concepts in this chapter)
  5. ## Solved Numericals & Worked Examples (at least 5 full problems progressing from Easy -> Board Exam -> Competitive level, showing Given -> Formula -> Step-by-step Calculation -> Final Answer)
  6. ## Important Board & Exam Q&A (3 short-answer questions + 2 detailed long-answer questions with FULL model answers students can write directly in exams!)
  7. ## Common Mistakes, Traps & Exam Strategy
  8. ## Rapid 1-Page Revision Sheet & Memory Hooks (punchy bullet summary + mnemonics to revise in 5 minutes before an exam)
- Do NOT wrap the entire response in triple backticks. Output pure clean Markdown directly.`;

    const prompt = `Write complete, deeply detailed, textbook-grade full-chapter master notes for:
Chapter / Topic: ${title.trim()}
Subject: ${subject?.trim() || 'General Studies'}
Source Reference: ${sourceLabel?.trim() || title.trim()}
${overview ? `Chapter Overview:\n${overview}\n` : ''}${outlineText ? `\nSubtopics to cover thoroughly (plus any essential missing standard syllabus subtopics):\n${outlineText}\n` : ''}
Make sure every single subtopic, definition, formula, derivation, edge case, worked numerical, and exam answer is written out in complete detail so the student does not need any extra coaching PDF or textbook summary.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'medium',
      },
      store: false,
    });

    const markdown = (interaction.output_text ?? '').trim();
    if (!markdown) {
      res.status(502).json({ error: 'Model returned empty master notes.' });
      return;
    }

    res.json({ markdown });
  } catch (err) {
    console.error('Deep notes error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// List files inside a public Google Drive folder (for S.L. Loney chapter PDFs, MTG boosters, etc.)
app.get('/api/drive/folder', async (req: Request, res: Response) => {
  try {
    const folderId = String(req.query.id ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{10,64}$/.test(folderId)) {
      res.status(400).json({ error: 'Invalid Google Drive folder ID.' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const driveRes = await fetch(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    clearTimeout(timer);
    if (!driveRes.ok) {
      res.status(502).json({ error: 'Could not read Google Drive folder right now.' });
      return;
    }
    const html = await driveRes.text();
    const regex = /<a href="([^"]+)"[^>]*>[\s\S]*?<div class="flip-entry-title">([^<]+)<\/div>/g;
    const files: Array<{ name: string; url: string; fileId?: string; isFolder: boolean }> = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      const url = match[1];
      const name = match[2].trim();
      const isFolder = url.includes('/drive/folders/');
      const fileIdMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const folderIdMatch = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
      files.push({
        name,
        url,
        fileId: isFolder ? folderIdMatch?.[1] : fileIdMatch?.[1],
        isFolder,
      });
    }
    res.json({ files });
  } catch (err) {
    console.warn('Drive folder fetch error:', err instanceof Error ? err.message : err);
    res.status(502).json({ error: 'Could not connect to Google Drive folder.' });
  }
});

// Generate structured subtopic list for a book chapter
app.post('/api/books/subtopics', async (req: Request, res: Response) => {
  try {
    const {
      bookTitle,
      author,
      chapterTitle,
      language = 'bn',
    } = req.body as {
      bookTitle?: string;
      author?: string;
      chapterTitle?: string;
      language?: LessonLanguage;
    };

    if (!bookTitle?.trim() || !chapterTitle?.trim()) {
      res.status(400).json({ error: 'Book title and chapter title are required.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'bn';
    const isBiology = /biology|bio\b|ncert|aiims|neet|genetics|zoology|botany|dr\.\s*ali/i.test(
      `${bookTitle} ${chapterTitle}`,
    );
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Book: "${bookTitle.trim()}"${author ? ` by ${author}` : ''}\nChapter: "${chapterTitle.trim()}"\nSubject Area: ${isBiology ? 'NEET / AIIMS Biology (Botany, Zoology, NCERT line-by-line)' : 'JEE / Board Mathematics'}\n\nBreak this ENTIRE chapter into 6 to 8 sequential, exhaustive study subtopics so NOT A SINGLE concept, definition, theorem/law, exception, derivation/mechanism, graph/diagram, special case, or worked illustration from this book is missed.\nEach subtopic should list 6 to 10 concrete micro-concepts in keyConcepts and 4 to 6 key formulas/equations/scientific terms in formulasFocus.`,
      system_instruction: `You are a senior ${isBiology ? 'NEET/AIIMS Biology' : 'JEE/Board Mathematics'} curriculum architect. ${LANGUAGE_INSTRUCTIONS[safeLang]} Keep mathematical formulas, scientific names, and NCERT terms crystal clear and complete.`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            subtopics: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  estimatedMinutes: { type: 'integer' },
                  keyConcepts: { type: 'array', items: { type: 'string' } },
                  formulasFocus: { type: 'array', items: { type: 'string' } },
                },
                required: ['id', 'title', 'estimatedMinutes', 'keyConcepts', 'formulasFocus'],
              },
            },
          },
          required: ['subtopics'],
        },
      },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const parsed = cleanAndParseJson<{ subtopics: any[] }>(interaction.output_text);
    const subtopics = Array.isArray(parsed.subtopics)
      ? parsed.subtopics.map((s, idx) => ({
          id: s.id || `sub-${idx + 1}`,
          title: String(s.title ?? `Part ${idx + 1}`),
          estimatedMinutes: Math.max(45, Math.min(180, Number(s.estimatedMinutes) || 120)),
          keyConcepts: Array.isArray(s.keyConcepts) ? s.keyConcepts.map(String) : [],
          formulasFocus: Array.isArray(s.formulasFocus) ? s.formulasFocus.map(String) : [],
        }))
      : [];
    res.json({ subtopics });
  } catch (err) {
    console.error('Subtopics error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// Generate an exhaustive line-by-line textbook concept checklist for a specific Book + Chapter + Subtopic
app.post('/api/books/concept-pack', async (req: Request, res: Response) => {
  try {
    const {
      bookTitle,
      author,
      chapterTitle,
      subtopicTitle,
      keyConcepts = [],
      formulasFocus = [],
      language = 'bn',
    } = req.body as {
      bookTitle?: string;
      author?: string;
      chapterTitle?: string;
      subtopicTitle?: string;
      keyConcepts?: string[];
      formulasFocus?: string[];
      language?: LessonLanguage;
    };

    if (!bookTitle?.trim() || !subtopicTitle?.trim()) {
      res.status(400).json({ error: 'Book title and subtopic title are required.' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'bn';
    const isBiology = /biology|bio\b|ncert|aiims|neet|genetics|zoology|botany|dr\.\s*ali/i.test(
      `${bookTitle} ${chapterTitle || ''} ${subtopicTitle}`,
    );

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Book: "${bookTitle.trim()}"${author ? ` by ${author}` : ''}
Chapter: "${(chapterTitle || '').trim()}"
Subtopic: "${subtopicTitle.trim()}"
Initial outline hints: ${keyConcepts.join(', ')}
Formulas/Terms hints: ${formulasFocus.join(', ')}

Produce an EXHAUSTIVE, book-faithful, sequential teaching checklist of 12 to 18 micro-concepts covering EVERY line, definition, rule, theorem/law, proof/mechanism, special case, exception, diagram to draw, worked example type, and exam trap in this subtopic. Do NOT skip small or subtle details!`,
      system_instruction: `You are a master ${isBiology ? 'NEET/AIIMS Biology' : 'JEE/Board Mathematics'} textbook author writing the complete lesson plan for a live tutor so nothing from the book is skipped. ${LANGUAGE_INSTRUCTIONS[safeLang]} Keep formulas, scientific terms, and exceptions exact.`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            concepts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  detail: { type: 'string' },
                  formulaOrTerm: { type: 'string' },
                  kind: {
                    type: 'string',
                    enum: ['definition', 'concept', 'formula', 'derivation', 'exception', 'diagram', 'example', 'trap'],
                  },
                },
                required: ['id', 'title', 'detail', 'kind'],
              },
            },
          },
          required: ['concepts'],
        },
      },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const parsed = cleanAndParseJson<{ concepts: any[] }>(interaction.output_text);
    const allowedKinds = ['definition', 'concept', 'formula', 'derivation', 'exception', 'diagram', 'example', 'trap'];
    const concepts = Array.isArray(parsed.concepts)
      ? parsed.concepts.map((c, idx) => ({
          id: String(c.id || `c-${idx + 1}`),
          title: String(c.title || `Concept ${idx + 1}`),
          detail: String(c.detail || ''),
          formulaOrTerm: c.formulaOrTerm ? String(c.formulaOrTerm) : '',
          kind: allowedKinds.includes(c.kind) ? c.kind : 'concept',
        }))
      : [];
    res.json({ concepts });
  } catch (err) {
    console.error('Concept pack error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// Generate 10 or 20 daily homework problems from the reference book / problem bank
app.post('/api/books/homework', async (req: Request, res: Response) => {
  try {
    const {
      bookTitle,
      sourceBookForHw,
      chapterTitle,
      subtopicTitle,
      count = 10,
      language = 'bn',
    } = req.body as {
      bookTitle?: string;
      sourceBookForHw?: string;
      chapterTitle?: string;
      subtopicTitle?: string;
      count?: number;
      language?: LessonLanguage;
    };

    if (!chapterTitle?.trim()) {
      res.status(400).json({ error: 'Chapter title is required.' });
      return;
    }

    const safeCount = Number(count) === 20 ? 20 : 10;
    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'bn';
    const hwBook = sourceBookForHw?.trim() || bookTitle?.trim() || 'Mathematics Question Bank';

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Create EXACTLY ${safeCount} authentic, well-crafted, graded daily homework problems in the exact style and difficulty level of "${hwBook}".\nChapter: "${chapterTitle.trim()}"${subtopicTitle ? `\nSubtopic: "${subtopicTitle.trim()}"` : ''}\nProgress from foundational (easy) -> board/JEE Main (medium) -> JEE Advanced (hard). Include crisp mathematical expressions and a 1-line hint for each problem.`,
      system_instruction: `You are a strict, caring senior Mathematics coach assigning daily homework. ${LANGUAGE_INSTRUCTIONS[safeLang]} Keep math expressions crystal clear.`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            problems: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  hint: { type: 'string' },
                  difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
                },
                required: ['question', 'hint', 'difficulty'],
              },
            },
          },
          required: ['problems'],
        },
      },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const parsed = cleanAndParseJson<{ problems: any[] }>(interaction.output_text);
    const problems = Array.isArray(parsed.problems)
      ? parsed.problems.slice(0, safeCount).map((p, idx) => ({
          id: `hw-${Date.now()}-${idx + 1}`,
          number: idx + 1,
          question: String(p.question ?? ''),
          hint: String(p.hint ?? ''),
          sourceBook: hwBook,
          difficulty: ['easy', 'medium', 'hard'].includes(p.difficulty) ? p.difficulty : 'medium',
          completed: false,
        }))
      : [];

    res.json({ problems });
  } catch (err) {
    console.error('Homework generation error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// Analyze an uploaded photo of the user's Bengali/English handwriting and return a tuned HandwritingProfile
app.post('/api/handwriting/analyze', async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType, language = 'bn' } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      language?: LessonLanguage;
    };

    if (!imageBase64 || typeof imageBase64 !== 'string' || !mimeType?.startsWith('image/')) {
      res.status(400).json({ error: 'Please upload a valid handwriting photo (PNG, JPG, WebP).' });
      return;
    }

    const safeLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language) ? language : 'bn';
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: [
        {
          type: 'text',
          text: `Inspect this photo of a person's real handwriting (Bengali and/or English). Match it to the closest available Google Fonts style and extract its visual characteristics so our live classroom smartboard mimics their natural writing style as closely as possible.

Available Bengali fonts: "Atma" (friendly rounded natural hand), "Galada" (expressive flowing cursive/bold hand), "Mina" (neat geometric tidy hand), "Hind Siliguri" (clean semi-rounded printed hand), "Noto Sans Bengali" (very upright straight hand).
Available English fonts: "Kalam" (classic pen/marker teacher hand), "Caveat" (fast slanted cursive-like hand), "Patrick Hand" (neat upright rounded print), "Indie Flower" (airy casual bubbly hand), "Shadows Into Light" (tall thin slightly slanted hand).

Carefully estimate:
- slantDeg (-8 for left slant, 0 upright, 2 to 10 for right slant)
- letterSpacingEm (-0.02 tight to 0.08 loose)
- wordSpacingEm (0.0 to 0.24)
- fontScale (0.95 small/compact to 1.22 large bold hand)
- strokeWeight (400 fine pen, 500 normal, 600 medium-bold, 700 thick marker)
- wobblePx (0.2 very steady, 1.0 natural slight wave, 2.2 playful/uneven baseline)
- writeSpeedMs (20 brisk writer to 42 careful slow writer)
- summary: 1 short warm sentence in ${safeLang === 'bn' ? 'Bengali' : 'English'} describing the matched style.`,
        },
        {
          type: 'image',
          data: imageBase64,
          mime_type: mimeType,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            bengaliFont: {
              type: 'string',
              enum: ['Atma', 'Galada', 'Mina', 'Hind Siliguri', 'Noto Sans Bengali'],
            },
            englishFont: {
              type: 'string',
              enum: ['Kalam', 'Caveat', 'Patrick Hand', 'Indie Flower', 'Shadows Into Light'],
            },
            slantDeg: { type: 'number' },
            letterSpacingEm: { type: 'number' },
            wordSpacingEm: { type: 'number' },
            fontScale: { type: 'number' },
            strokeWeight: { type: 'integer', enum: [400, 500, 600, 700] },
            wobblePx: { type: 'number' },
            writeSpeedMs: { type: 'integer' },
            summary: { type: 'string' },
          },
          required: [
            'bengaliFont',
            'englishFont',
            'slantDeg',
            'letterSpacingEm',
            'wordSpacingEm',
            'fontScale',
            'strokeWeight',
            'wobblePx',
            'writeSpeedMs',
            'summary',
          ],
        },
      },
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });

    const parsed = cleanAndParseJson<Record<string, any>>(interaction.output_text);
    const clamp = (n: any, min: number, max: number, fallback: number) => {
      const v = Number(n);
      return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
    };
    const allowedBn = ['Atma', 'Galada', 'Mina', 'Hind Siliguri', 'Noto Sans Bengali'];
    const allowedEn = ['Kalam', 'Caveat', 'Patrick Hand', 'Indie Flower', 'Shadows Into Light'];
    const allowedWeights = [400, 500, 600, 700];

    const profile = {
      name: String(parsed.name || 'My Handwriting').slice(0, 40),
      bengaliFont: allowedBn.includes(parsed.bengaliFont) ? parsed.bengaliFont : 'Atma',
      englishFont: allowedEn.includes(parsed.englishFont) ? parsed.englishFont : 'Kalam',
      slantDeg: clamp(parsed.slantDeg, -8, 10, -2),
      letterSpacingEm: clamp(parsed.letterSpacingEm, -0.02, 0.08, 0.01),
      wordSpacingEm: clamp(parsed.wordSpacingEm, 0, 0.25, 0.08),
      fontScale: clamp(parsed.fontScale, 0.92, 1.25, 1.08),
      strokeWeight: allowedWeights.includes(Number(parsed.strokeWeight)) ? Number(parsed.strokeWeight) : 500,
      wobblePx: clamp(parsed.wobblePx, 0, 2.5, 0.8),
      writeSpeedMs: Math.round(clamp(parsed.writeSpeedMs, 16, 48, 26)),
      summary: String(parsed.summary || 'Handwriting style matched to your sample photo.').slice(0, 180),
      isCustom: true,
    };

    res.json({ profile });
  } catch (err) {
    console.error('Handwriting analyze error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// Batch Doubt Solver (plain JSON, backwards-compatible with cached tabs):
// Uses 2-stage extraction + parallel 4-question chunks via gemini-3.5-flash-lite so
// even 15-25 questions from a 3MB phone photo finish fast as crisp 200 application/json.
app.post('/api/doubts/solve-batch', async (req: Request, res: Response) => {
  try {
    const {
      files = [],
      note = '',
      language = 'bn',
    } = (req.body || {}) as {
      files?: Array<{ name?: string; mimeType?: string; data?: string }>;
      note?: string;
      language?: LessonLanguage;
    };

    const targetLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language)
      ? language
      : 'bn';

    const validFiles = Array.isArray(files)
      ? files
          .filter(
            (f) =>
              f &&
              typeof f.data === 'string' &&
              f.data.length > 0 &&
              typeof f.mimeType === 'string' &&
              (f.mimeType.startsWith('image/') ||
                f.mimeType === 'application/pdf' ||
                f.mimeType.startsWith('video/')),
          )
          .slice(0, 8)
      : [];

    const trimmedNote = typeof note === 'string' ? note.trim() : '';

    if (validFiles.length === 0 && !trimmedNote) {
      res.status(400).json({
        error:
          targetLang === 'bn'
            ? 'কমপক্ষে একটি প্রশ্নের ছবি, PDF, ভিডিও অথবা প্রশ্ন লিখে দাও।'
            : 'Please upload at least one question image, PDF, video, or type your doubt.',
      });
      return;
    }

    const mediaBlocks = validFiles.map((f) => {
      const mime = String(f.mimeType);
      const cleanData = String(f.data).includes(',') ? String(f.data).split(',')[1] : String(f.data);
      return {
        type: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'document' : 'video',
        mime_type: mime,
        data: cleanData,
      };
    });

    const fileListSummary = validFiles
      .map((f, idx) => `${idx + 1}. ${f.name || `Attachment ${idx + 1}`} (${f.mimeType})`)
      .join('\n');

    const extractSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        subject: { type: 'string' },
        overview: { type: 'string' },
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              questionNumber: { type: 'integer' },
              sourceFile: { type: 'string' },
              questionText: { type: 'string' },
              givenData: { type: 'string' },
            },
            required: ['questionText'],
          },
        },
      },
      required: ['title', 'subject', 'questions'],
    };

    const extractRes = await runDoubtJsonCall(
      [
        ...mediaBlocks,
        {
          type: 'text',
          text: `${validFiles.length > 0 ? `ATTACHED FILES (${validFiles.length}):\n${fileListSummary}\n` : ''}${trimmedNote ? `STUDENT NOTE:\n"${trimmedNote}"\n` : ''}
Task: Read EVERY attached image/PDF/video carefully and extract ONLY the exact list of questions requested.
- If the student specified a range (e.g., "7 theke 25"), extract ONLY questions in that range in exact order!
- Copy each question accurately using clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥), never raw LaTeX.
- Do NOT write solutions yet — just return the clean question list quickly (max 25 questions).`,
        },
      ],
      extractSchema,
      `You are an accurate academic question extractor. ${LANGUAGE_INSTRUCTIONS[targetLang]} Extract every requested question cleanly in JSON.`,
    );

    const extracted = cleanAndParseJson<{
      title: string;
      subject: string;
      overview?: string;
      questions: Array<{
        questionNumber?: number;
        sourceFile?: string;
        questionText: string;
        givenData?: string;
      }>;
    }>(extractRes.output_text);

    const rawQuestions = (Array.isArray(extracted.questions) ? extracted.questions : []).slice(0, 25);
    if (rawQuestions.length === 0) {
      res.status(422).json({
        error:
          targetLang === 'bn'
            ? 'ফাইলগুলো থেকে স্পষ্ট কোনো প্রশ্ন পড়তে পারিনি। আরও পরিষ্কার ছবি বা ছোট নোট লিখে আবার চেষ্টা করো।'
            : 'Could not read a clear question from those files. Please try clearer photos or add a short note.',
      });
      return;
    }

    const solveChunkSchema = {
      type: 'object',
      properties: {
        solvedQuestions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              questionNumber: { type: 'integer' },
              questionText: { type: 'string' },
              givenData: { type: 'string' },
              conceptsUsed: { type: 'array', items: { type: 'string' } },
              formulas: { type: 'array', items: { type: 'string' } },
              solutionSteps: { type: 'array', items: { type: 'string' } },
              finalAnswer: { type: 'string' },
              commonMistake: { type: 'string' },
              spokenExplanation: { type: 'string' },
              checkpointQuestion: { type: 'string' },
              checkpointAnswer: { type: 'string' },
            },
            required: ['questionText', 'solutionSteps', 'finalAnswer', 'spokenExplanation'],
          },
        },
      },
      required: ['solvedQuestions'],
    };

    const CHUNK_SIZE = 5;
    const chunks: Array<typeof rawQuestions> = [];
    for (let i = 0; i < rawQuestions.length; i += CHUNK_SIZE) {
      chunks.push(rawQuestions.slice(i, i + CHUNK_SIZE));
    }

    // Solve all chunks in parallel so even 19 questions finish rapidly inside the HTTP timeout
    const chunkResults = await Promise.all(
      chunks.map(async (chunk, cIdx) => {
        const startOffset = cIdx * CHUNK_SIZE;
        try {
          const prompt = `Subject: "${extracted.subject || 'General Science & Math'}"
Solve ONLY these ${chunk.length} questions accurately and clearly step-by-step:

${chunk
  .map(
    (q, idx) =>
      `Item ${idx + 1} (Q${q.questionNumber || startOffset + idx + 1}): ${q.questionText}${q.givenData ? `\nGiven: ${q.givenData}` : ''}`,
  )
  .join('\n\n')}

Rules:
- Keep every algebra/logic step crisp and beginner-friendly (3–5 clear steps per question).
- Use clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥, ≠), NEVER raw LaTeX like \\frac or $.
- Write \`spokenExplanation\` as a calm, slow 2–3 sentence tutor explanation.
- Return all ${chunk.length} solved items in exact order.`;

          const chunkRes = await runDoubtJsonCall(
            prompt,
            solveChunkSchema,
            `${LANGUAGE_INSTRUCTIONS[targetLang]} You are a crystal-clear, patient private tutor solving exam problems accurately step-by-step.`,
          );
          const parsedChunk = cleanAndParseJson<{ solvedQuestions: any[] }>(chunkRes.output_text);
          const items = Array.isArray(parsedChunk.solvedQuestions) ? parsedChunk.solvedQuestions : [];
          return chunk.map((orig, k) => {
            const s = items[k];
            if (!s) {
              return {
                questionNumber: orig.questionNumber || startOffset + k + 1,
                sourceFile: orig.sourceFile || '',
                questionText: orig.questionText,
                givenData: orig.givenData || '',
                solutionSteps: [
                  targetLang === 'bn'
                    ? 'লাইভ ক্লাসে টিউটরকে বলো—এই প্রশ্নটি সরাসরি বোর্ডে সমাধান করে দেবেন।'
                    : 'Ask your tutor to solve this question directly on the live smartboard.',
                ],
                finalAnswer: targetLang === 'bn' ? 'লাইভ ক্লাসে দেখানো হবে' : 'Solved live',
                spokenExplanation: orig.questionText,
              };
            }
            return {
              ...s,
              questionNumber: s.questionNumber || orig.questionNumber || startOffset + k + 1,
              sourceFile: orig.sourceFile || '',
            };
          });
        } catch {
          return chunk.map((orig, k) => ({
            questionNumber: orig.questionNumber || startOffset + k + 1,
            sourceFile: orig.sourceFile || '',
            questionText: orig.questionText,
            givenData: orig.givenData || '',
            solutionSteps: [
              targetLang === 'bn'
                ? 'এই প্রশ্নটি ক্লাসরুমে টিউটর সরাসরি বোর্ডে সমাধান করে দেবেন।'
                : 'Your tutor will solve this question live on the smartboard.',
            ],
            finalAnswer: targetLang === 'bn' ? 'লাইভ ক্লাসে সমাধান হবে' : 'To be solved live',
            spokenExplanation: orig.questionText,
          }));
        }
      }),
    );

    const allSolved = chunkResults.flat();
    const now = Date.now();
    const lesson = {
      id: `doubt-lesson-${now}`,
      title: String(
        extracted.title || (targetLang === 'bn' ? 'ডাউট সমাধান ক্লাস' : 'Doubt Solving Class'),
      ).slice(0, 120),
      subject: String(extracted.subject || 'Doubt Clearing').slice(0, 60),
      sourceType: 'file',
      sourceLabel: `${
        validFiles.length > 0
          ? validFiles
              .map((f) => f.name || 'file')
              .slice(0, 3)
              .join(', ')
          : 'Typed doubts'
      }${validFiles.length > 3 ? ` +${validFiles.length - 3}` : ''}`,
      language: targetLang,
      depth: 'detailed',
      estimatedMinutes: Math.max(15, allSolved.length * 6),
      overview: String(
        extracted.overview ||
          (targetLang === 'bn'
            ? `মোট ${allSolved.length}টি প্রশ্নের ধাপে ধাপে সমাধান।`
            : `Step-by-step solutions for ${allSolved.length} questions.`),
      ),
      keyTakeaways: [],
      examPitfalls: [],
      steps: allSolved.map((q: any, idx: number) => ({
        stepNumber: idx + 1,
        title: `Q${q.questionNumber || idx + 1}: ${String(q.questionText || '').slice(0, 68)}`,
        conceptTag: (q.conceptsUsed && q.conceptsUsed[0]) || String(extracted.subject || 'Doubt'),
        spokenScript: String(q.spokenExplanation || ''),
        keyPoints: [
          ...(q.givenData ? [`Given: ${q.givenData}`] : []),
          ...(Array.isArray(q.solutionSteps) ? q.solutionSteps : []),
          `Final Answer: ${q.finalAnswer}`,
        ],
        formulas: Array.isArray(q.formulas) ? q.formulas : [],
        diagramNodes: (q.solutionSteps || []).slice(0, 5).map((st: any, sIdx: number) => ({
          label: `Step ${sIdx + 1}`,
          detail: String(st).slice(0, 90),
        })),
        analogy: q.sourceFile ? `From: ${q.sourceFile}` : '',
        memoryHook: q.commonMistake || '',
        checkpointQuestion:
          q.checkpointQuestion ||
          (targetLang === 'bn'
            ? 'এই সমাধানের প্রতিটি ধাপ কি পরিষ্কার হয়েছে?'
            : 'Is every step of this solution clear?'),
        checkpointAnswer: q.checkpointAnswer || q.finalAnswer || '',
      })),
      noteSections: allSolved.map((q: any, idx: number) => ({
        id: `doubt-sec-${now}-${idx}`,
        heading: `Q${q.questionNumber || idx + 1}: ${String(q.questionText || '')}`,
        summary: q.givenData ? `Given: ${q.givenData}` : String(q.spokenExplanation || '').slice(0, 160),
        detailedPoints: [
          ...(Array.isArray(q.solutionSteps) ? q.solutionSteps : []),
          `✅ Final Answer: ${q.finalAnswer}`,
        ],
        formulasOrRules: Array.isArray(q.formulas) ? q.formulas : [],
        example: String(q.spokenExplanation || ''),
        examTip: String(q.commonMistake || ''),
      })),
      flashcards: [],
      quiz: [],
      citations: [],
      doubts: [],
      currentStepIndex: 0,
      createdAt: now,
      updatedAt: now,
      isDoubtBatch: true,
    };

    res.json({ lesson, questionCount: allSolved.length });
  } catch (err) {
    console.error('Batch doubt solver error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({
      error:
        targetLangError(req.body?.language, message),
    });
  }
});

function targetLangError(lang: string | undefined, message: string): string {
  if ((lang === 'bn' || lang === 'banglish') && /limit|quota|429/i.test(message)) {
    return 'AI সার্ভার এখন খুব ব্যস্ত — কয়েক সেকেন্ড পরে আবার চেষ্টা করো।';
  }
  return message;
}

// Helper used by the doubt endpoints (supports longer timeouts for background async jobs)
async function runDoubtJsonCall(
  input: any,
  schema: Record<string, unknown>,
  systemInstruction: string,
  timeoutMs = 38000,
) {
  const models = ['gemini-3.5-flash-lite', 'gemini-helium'];
  let lastErr: unknown;
  for (let i = 0; i < models.length; i++) {
    try {
      return await withTimeout(
        ai.interactions.create({
          model: models[i],
          input,
          system_instruction: systemInstruction,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        timeoutMs,
        `Doubt JSON (${models[i]})`,
      );
    } catch (err) {
      lastErr = err;
      console.error(`Doubt JSON call failed on ${models[i]}:`, err instanceof Error ? err.message : err);
      if (i < models.length - 1) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }
  throw lastErr;
}

// Step 1 (plain JSON, ~4-7s): extract clean question list from uploaded photos/PDFs/videos
app.post('/api/doubts/extract', async (req: Request, res: Response) => {
  try {
    const {
      files = [],
      note = '',
      language = 'bn',
    } = (req.body || {}) as {
      files?: Array<{ name?: string; mimeType?: string; data?: string }>;
      note?: string;
      language?: LessonLanguage;
    };

    const targetLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language)
      ? language
      : 'bn';

    const validFiles = Array.isArray(files)
      ? files
          .filter(
            (f) =>
              f &&
              typeof f.data === 'string' &&
              f.data.length > 0 &&
              typeof f.mimeType === 'string' &&
              (f.mimeType.startsWith('image/') ||
                f.mimeType === 'application/pdf' ||
                f.mimeType.startsWith('video/')),
          )
          .slice(0, 8)
      : [];

    const trimmedNote = typeof note === 'string' ? note.trim() : '';

    if (validFiles.length === 0 && !trimmedNote) {
      res.status(400).json({
        error:
          targetLang === 'bn'
            ? 'কমপক্ষে একটি প্রশ্নের ছবি, PDF, ভিডিও অথবা প্রশ্ন লিখে দাও।'
            : 'Please upload at least one question image, PDF, video, or type your doubt.',
      });
      return;
    }

    const mediaBlocks = validFiles.map((f) => {
      const mime = String(f.mimeType);
      const cleanData = String(f.data).includes(',') ? String(f.data).split(',')[1] : String(f.data);
      return {
        type: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'document' : 'video',
        mime_type: mime,
        data: cleanData,
      };
    });

    const fileListSummary = validFiles
      .map((f, idx) => `${idx + 1}. ${f.name || `Attachment ${idx + 1}`} (${f.mimeType})`)
      .join('\n');

    const extractSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        subject: { type: 'string' },
        overview: { type: 'string' },
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              questionNumber: { type: 'integer' },
              sourceFile: { type: 'string' },
              questionText: { type: 'string' },
              givenData: { type: 'string' },
            },
            required: ['questionText'],
          },
        },
      },
      required: ['title', 'subject', 'questions'],
    };

    const result = await runDoubtJsonCall(
      [
        ...mediaBlocks,
        {
          type: 'text',
          text: `${validFiles.length > 0 ? `ATTACHED FILES (${validFiles.length}):\n${fileListSummary}\n` : ''}${trimmedNote ? `STUDENT NOTE:\n"${trimmedNote}"\n` : ''}
Task: Read EVERY attached image/PDF/video carefully and extract ONLY the exact list of questions requested.
- If the student specified a range (e.g., "7 theke 25" or "Q3 to Q8"), extract ONLY questions in that range in exact order!
- Copy each question accurately (numbers, equations, units, MCQ options if present) using clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥), never raw LaTeX.
- Do NOT write solutions yet — just return the clean question list quickly (max 25 questions).`,
        },
      ],
      extractSchema,
      `You are an accurate academic question extractor. ${LANGUAGE_INSTRUCTIONS[targetLang]} Extract every requested question cleanly in JSON.`,
    );

    const parsed = cleanAndParseJson<{
      title: string;
      subject: string;
      overview?: string;
      questions: Array<{
        questionNumber?: number;
        sourceFile?: string;
        questionText: string;
        givenData?: string;
      }>;
    }>(result.output_text);

    const questions = (Array.isArray(parsed.questions) ? parsed.questions : []).slice(0, 25);
    if (questions.length === 0) {
      res.status(422).json({
        error:
          targetLang === 'bn'
            ? 'ফাইলগুলো থেকে স্পষ্ট কোনো প্রশ্ন পড়তে পারিনি। আরও পরিষ্কার ছবি বা ছোট নোট লিখে আবার চেষ্টা করো।'
            : 'Could not read a clear question from those files. Please try clearer photos or add a short note.',
      });
      return;
    }

    res.json({
      title: String(parsed.title || (targetLang === 'bn' ? 'ডাউট সমাধান ক্লাস' : 'Doubt Solving Class')).slice(0, 120),
      subject: String(parsed.subject || 'Doubt Clearing').slice(0, 60),
      overview: String(parsed.overview || ''),
      questions,
    });
  } catch (err) {
    console.error('Doubt extract error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({
      error:
        /limit|quota|429/i.test(message)
          ? 'AI সার্ভার এখন খুব ব্যস্ত — কয়েক সেকেন্ড পরে আবার চেষ্টা করো।'
          : message,
    });
  }
});

// Step 2 (plain JSON, ~4-7s per 3-question batch): solves a small chunk cleanly
app.post('/api/doubts/solve-chunk', async (req: Request, res: Response) => {
  try {
    const {
      subject = 'General Science & Math',
      language = 'bn',
      questions = [],
    } = (req.body || {}) as {
      subject?: string;
      language?: LessonLanguage;
      questions?: Array<{
        questionNumber?: number;
        sourceFile?: string;
        questionText: string;
        givenData?: string;
      }>;
    };

    const targetLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language)
      ? language
      : 'bn';

    const chunk = (Array.isArray(questions) ? questions : [])
      .filter((q) => q && typeof q.questionText === 'string' && q.questionText.trim())
      .slice(0, 5);

    if (chunk.length === 0) {
      res.status(400).json({ error: 'No questions supplied for this chunk.' });
      return;
    }

    const solveChunkSchema = {
      type: 'object',
      properties: {
        solvedQuestions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              questionNumber: { type: 'integer' },
              questionText: { type: 'string' },
              givenData: { type: 'string' },
              conceptsUsed: { type: 'array', items: { type: 'string' } },
              formulas: { type: 'array', items: { type: 'string' } },
              solutionSteps: { type: 'array', items: { type: 'string' } },
              finalAnswer: { type: 'string' },
              commonMistake: { type: 'string' },
              spokenExplanation: { type: 'string' },
              checkpointQuestion: { type: 'string' },
              checkpointAnswer: { type: 'string' },
            },
            required: ['questionText', 'solutionSteps', 'finalAnswer', 'spokenExplanation'],
          },
        },
      },
      required: ['solvedQuestions'],
    };

    const prompt = `Subject: "${subject}"
Solve ONLY these ${chunk.length} questions accurately and clearly step-by-step:

${chunk
  .map(
    (q, idx) =>
      `Item ${idx + 1} (Q${q.questionNumber || idx + 1}): ${q.questionText}${q.givenData ? `\nGiven: ${q.givenData}` : ''}`,
  )
  .join('\n\n')}

Rules:
- Keep every algebra/logic step clear and beginner-friendly (3–6 crisp steps per question).
- Use clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥, ≠), NEVER raw LaTeX like \\frac or $.
- Write \`spokenExplanation\` as a calm, slow 2–4 sentence tutor explanation for the live smartboard.
- Return all ${chunk.length} solved items in exact order.`;

    const result = await runDoubtJsonCall(
      prompt,
      solveChunkSchema,
      `${LANGUAGE_INSTRUCTIONS[targetLang]} You are a crystal-clear, patient private tutor solving exam problems accurately step-by-step.`,
    );

    const parsed = cleanAndParseJson<{ solvedQuestions: any[] }>(result.output_text);
    const items = Array.isArray(parsed.solvedQuestions) ? parsed.solvedQuestions : [];

    const normalized = chunk.map((orig, k) => {
      const s = items[k];
      if (!s) {
        return {
          questionNumber: orig.questionNumber || k + 1,
          sourceFile: orig.sourceFile || '',
          questionText: orig.questionText,
          givenData: orig.givenData || '',
          solutionSteps: [
            targetLang === 'bn'
              ? 'লাইভ ক্লাসে টিউটরকে বলো—এই প্রশ্নটি সরাসরি বোর্ডে সমাধান করে দেবেন।'
              : 'Ask your tutor to solve this question directly on the live smartboard.',
          ],
          finalAnswer: targetLang === 'bn' ? 'লাইভ ক্লাসে দেখানো হবে' : 'Solved live',
          spokenExplanation: orig.questionText,
        };
      }
      return {
        ...s,
        questionNumber: s.questionNumber || orig.questionNumber || k + 1,
        sourceFile: orig.sourceFile || '',
      };
    });

    res.json({ solvedQuestions: normalized });
  } catch (err) {
    console.error('Doubt solve-chunk error:', err);
    const { status, message } = getApiErrorMessage(err);
    res.status(status).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// Proxy-proof Async Doubt Jobs (returns 202 { jobId } in <50ms, client polls)
// Eliminates ALL reverse-proxy 502/504 HTML timeouts even on 25-question photos!
// ---------------------------------------------------------------------------
interface DoubtJobState {
  id: string;
  status: 'extracting' | 'solving' | 'done' | 'error';
  stageText: string;
  done: number;
  total: number;
  startedAt: number;
  updatedAt: number;
  lesson?: Record<string, unknown>;
  error?: string;
}

const doubtJobs = new Map<string, DoubtJobState>();
const DOUBT_JOB_TTL_MS = 20 * 60 * 1000;

function cleanupOldDoubtJobs() {
  const cutoff = Date.now() - DOUBT_JOB_TTL_MS;
  for (const [id, job] of doubtJobs.entries()) {
    if (job.updatedAt < cutoff) {
      doubtJobs.delete(id);
    }
  }
  if (doubtJobs.size > 50) {
    const oldest = Array.from(doubtJobs.values()).sort((a, b) => a.updatedAt - b.updatedAt);
    for (let i = 0; i < oldest.length - 50; i++) {
      doubtJobs.delete(oldest[i].id);
    }
  }
}

app.post('/api/doubts/jobs/start', (req: Request, res: Response) => {
  cleanupOldDoubtJobs();
  const {
    files = [],
    note = '',
    language = 'bn',
  } = (req.body || {}) as {
    files?: Array<{ name?: string; mimeType?: string; data?: string }>;
    note?: string;
    language?: LessonLanguage;
  };

  const targetLang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(language)
    ? language
    : 'bn';
  const isBn = targetLang === 'bn' || targetLang === 'banglish';

  const validFiles = Array.isArray(files)
    ? files
        .filter(
          (f) =>
            f &&
            typeof f.data === 'string' &&
            f.data.length > 0 &&
            typeof f.mimeType === 'string' &&
            (f.mimeType.startsWith('image/') ||
              f.mimeType === 'application/pdf' ||
              f.mimeType.startsWith('video/')),
        )
        .slice(0, 8)
    : [];

  const trimmedNote = typeof note === 'string' ? note.trim() : '';

  if (validFiles.length === 0 && !trimmedNote) {
    res.status(400).json({
      error: isBn
        ? 'কমপক্ষে একটি প্রশ্নের ছবি, PDF, ভিডিও অথবা প্রশ্ন লিখে দাও।'
        : 'Please upload at least one question image, PDF, video, or type your doubt.',
    });
    return;
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();
  const job: DoubtJobState = {
    id: jobId,
    status: 'extracting',
    stageText: isBn
      ? 'ছবি ও নোট থেকে সব প্রশ্ন পড়া হচ্ছে...'
      : 'Reading every question from your files...',
    done: 0,
    total: 0,
    startedAt: now,
    updatedAt: now,
  };
  doubtJobs.set(jobId, job);

  // Immediately answer <50ms so reverse proxy can never time out!
  res.setHeader('Cache-Control', 'no-store');
  res.status(202).json({ jobId });

  // Run heavy extraction + parallel chunk solving safely in background
  void (async () => {
    try {
      const mediaBlocks = validFiles.map((f) => {
        const mime = String(f.mimeType);
        const cleanData = String(f.data).includes(',') ? String(f.data).split(',')[1] : String(f.data);
        return {
          type: mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'document' : 'video',
          mime_type: mime,
          data: cleanData,
        };
      });

      const fileListSummary = validFiles
        .map((f, idx) => `${idx + 1}. ${f.name || `Attachment ${idx + 1}`} (${f.mimeType})`)
        .join('\n');

      const extractSchema = {
        type: 'object',
        properties: {
          title: { type: 'string' },
          subject: { type: 'string' },
          overview: { type: 'string' },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                questionNumber: { type: 'integer' },
                sourceFile: { type: 'string' },
                questionText: { type: 'string' },
                givenData: { type: 'string' },
              },
              required: ['questionText'],
            },
          },
        },
        required: ['title', 'subject', 'questions'],
      };

      const extractRes = await runDoubtJsonCall(
        [
          ...mediaBlocks,
          {
            type: 'text',
            text: `${validFiles.length > 0 ? `ATTACHED FILES (${validFiles.length}):\n${fileListSummary}\n` : ''}${trimmedNote ? `STUDENT NOTE:\n"${trimmedNote}"\n` : ''}
Task: Read EVERY attached image/PDF/video carefully and extract ONLY the exact questions that are actually visible or written in the note.
- If the student asked for a range (e.g., "7 theke 25" or "Q3 to Q8"), extract ONLY questions in that range in exact order!
- Never invent placeholder questions if no real question is visible.
- Copy each question concisely and accurately using clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥), never raw LaTeX.
- Do NOT write solutions yet (max 25 questions).`,
          },
        ],
        extractSchema,
        `You are an accurate academic question extractor. ${LANGUAGE_INSTRUCTIONS[targetLang]} Extract every visible requested question cleanly in JSON.`,
        60000,
      );

      const parsedExtract = cleanAndParseJson<{
        title: string;
        subject: string;
        overview?: string;
        questions: Array<{
          questionNumber?: number;
          sourceFile?: string;
          questionText: string;
          givenData?: string;
        }>;
      }>(extractRes.output_text);

      const rawQuestions = (Array.isArray(parsedExtract.questions) ? parsedExtract.questions : [])
        .filter((q) => q && typeof q.questionText === 'string' && q.questionText.trim())
        .slice(0, 25);

      if (rawQuestions.length === 0) {
        job.status = 'error';
        job.error = isBn
          ? 'ফাইলগুলো থেকে স্পষ্ট কোনো প্রশ্ন পড়তে পারিনি। আরও পরিষ্কার ছবি বা ছোট নোট লিখে আবার চেষ্টা করো।'
          : 'Could not read a clear question from those files. Please try clearer photos or add a short note.';
        job.updatedAt = Date.now();
        return;
      }

      const subject = String(parsedExtract.subject || 'Doubt Clearing').slice(0, 60);
      const total = rawQuestions.length;
      job.status = 'solving';
      job.total = total;
      job.done = 0;
      job.stageText = isBn
        ? `${total}টি প্রশ্ন পাওয়া গেছে! এখন ধাপে ধাপে সমাধান তৈরি হচ্ছে...`
        : `Found ${total} questions! Solving them step-by-step...`;
      job.updatedAt = Date.now();

      const CHUNK_SIZE = 3;
      const chunks: Array<{ startIdx: number; items: typeof rawQuestions }> = [];
      for (let i = 0; i < rawQuestions.length; i += CHUNK_SIZE) {
        chunks.push({ startIdx: i, items: rawQuestions.slice(i, i + CHUNK_SIZE) });
      }

      const solvedByIndex = new Array<any>(total);

      const solveChunkSchema = {
        type: 'object',
        properties: {
          solvedQuestions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                questionNumber: { type: 'integer' },
                questionText: { type: 'string' },
                givenData: { type: 'string' },
                conceptsUsed: { type: 'array', items: { type: 'string' } },
                formulas: { type: 'array', items: { type: 'string' } },
                solutionSteps: { type: 'array', items: { type: 'string' } },
                finalAnswer: { type: 'string' },
                commonMistake: { type: 'string' },
                spokenExplanation: { type: 'string' },
                checkpointQuestion: { type: 'string' },
                checkpointAnswer: { type: 'string' },
              },
              required: ['questionText', 'solutionSteps', 'finalAnswer', 'spokenExplanation'],
            },
          },
        },
        required: ['solvedQuestions'],
      };

      const solveOneChunk = async (chunkInfo: { startIdx: number; items: typeof rawQuestions }) => {
        const chunk = chunkInfo.items;
        try {
          const prompt = `Subject: "${subject}"
Solve ONLY these ${chunk.length} questions accurately and clearly step-by-step:

${chunk
  .map(
    (q, idx) =>
      `Item ${idx + 1} (Q${q.questionNumber || chunkInfo.startIdx + idx + 1}): ${q.questionText}${q.givenData ? `\nGiven: ${q.givenData}` : ''}`,
  )
  .join('\n\n')}

Rules:
- Keep every algebra/logic step clear and beginner-friendly (3–6 crisp steps per question).
- Use clean Unicode math (x², √, ×, ÷, →, Δ, π, ≤, ≥, ≠), NEVER raw LaTeX like \\frac or $.
- Write \`spokenExplanation\` as a calm, slow 2–4 sentence tutor explanation for the live smartboard.
- Return all ${chunk.length} solved items in exact order.`;

          const chunkRes = await runDoubtJsonCall(
            prompt,
            solveChunkSchema,
            `${LANGUAGE_INSTRUCTIONS[targetLang]} You are a crystal-clear, patient private tutor solving exam problems accurately step-by-step.`,
            50000,
          );
          const parsedChunk = cleanAndParseJson<{ solvedQuestions: any[] }>(chunkRes.output_text);
          const list = Array.isArray(parsedChunk.solvedQuestions) ? parsedChunk.solvedQuestions : [];

          for (let k = 0; k < chunk.length; k++) {
            const orig = chunk[k];
            const s = list[k];
            solvedByIndex[chunkInfo.startIdx + k] = s
              ? {
                  ...s,
                  questionNumber: s.questionNumber || orig.questionNumber || chunkInfo.startIdx + k + 1,
                  sourceFile: orig.sourceFile || '',
                }
              : {
                  questionNumber: orig.questionNumber || chunkInfo.startIdx + k + 1,
                  sourceFile: orig.sourceFile || '',
                  questionText: orig.questionText,
                  givenData: orig.givenData || '',
                  solutionSteps: [
                    isBn
                      ? 'লাইভ ক্লাসে টিউটরকে বলো—এই প্রশ্নটি সরাসরি বোর্ডে সমাধান করে দেবেন।'
                      : 'Ask your tutor to solve this question directly on the live smartboard.',
                  ],
                  finalAnswer: isBn ? 'লাইভ ক্লাসে দেখানো হবে' : 'Solved live',
                  spokenExplanation: orig.questionText,
                };
          }
        } catch (chunkErr) {
          console.error('Background doubt chunk failed:', chunkErr);
          for (let k = 0; k < chunk.length; k++) {
            const orig = chunk[k];
            solvedByIndex[chunkInfo.startIdx + k] = {
              questionNumber: orig.questionNumber || chunkInfo.startIdx + k + 1,
              sourceFile: orig.sourceFile || '',
              questionText: orig.questionText,
              givenData: orig.givenData || '',
              solutionSteps: [
                isBn
                  ? 'এই প্রশ্নটি ক্লাসরুমে টিউটর সরাসরি বোর্ডে সমাধান করে দেবেন।'
                  : 'Your tutor will solve this question live on the smartboard.',
              ],
              finalAnswer: isBn ? 'লাইভ ক্লাসে সমাধান হবে' : 'To be solved live',
              spokenExplanation: orig.questionText,
            };
          }
        }

        job.done = Math.min(total, job.done + chunk.length);
        job.stageText = isBn
          ? `সমাধান সম্পন্ন: ${job.done} / ${total}টি প্রশ্ন...`
          : `Solved ${job.done} / ${total} questions...`;
        job.updatedAt = Date.now();
      };

      // Run in fast parallel waves of up to 3 chunks at once (~10-18s for 19 questions)
      const MAX_CONCURRENCY = 3;
      for (let i = 0; i < chunks.length; i += MAX_CONCURRENCY) {
        await Promise.all(chunks.slice(i, i + MAX_CONCURRENCY).map(solveOneChunk));
      }

      const allSolved = solvedByIndex.filter(Boolean);
      const finishedAt = Date.now();
      job.lesson = {
        id: `doubt-lesson-${finishedAt}`,
        title: String(
          parsedExtract.title || (isBn ? 'ডাউট সমাধান ক্লাস' : 'Doubt Solving Class'),
        ).slice(0, 120),
        subject,
        sourceType: 'file',
        sourceLabel: `${
          validFiles.length > 0
            ? validFiles
                .map((f) => f.name || 'Attachment')
                .slice(0, 3)
                .join(', ')
            : 'Typed doubts'
        }${validFiles.length > 3 ? ` +${validFiles.length - 3}` : ''}`,
        language: targetLang,
        depth: 'detailed',
        estimatedMinutes: Math.max(15, allSolved.length * 6),
        overview: String(
          parsedExtract.overview ||
            (isBn
              ? `মোট ${allSolved.length}টি প্রশ্নের ধাপে ধাপে সমাধান।`
              : `Step-by-step solutions for ${allSolved.length} questions.`),
        ),
        keyTakeaways: [],
        examPitfalls: [],
        steps: allSolved.map((q, idx) => ({
          stepNumber: idx + 1,
          title: `Q${q.questionNumber || idx + 1}: ${String(q.questionText || '').slice(0, 68)}`,
          conceptTag: (q.conceptsUsed && q.conceptsUsed[0]) || subject,
          spokenScript: String(q.spokenExplanation || ''),
          keyPoints: [
            ...(q.givenData ? [`Given: ${q.givenData}`] : []),
            ...(Array.isArray(q.solutionSteps) ? q.solutionSteps : []),
            `Final Answer: ${q.finalAnswer}`,
          ],
          formulas: Array.isArray(q.formulas) ? q.formulas : [],
          diagramNodes: (q.solutionSteps || []).slice(0, 5).map((st: string, sIdx: number) => ({
            label: `Step ${sIdx + 1}`,
            detail: String(st).slice(0, 90),
          })),
          analogy: q.sourceFile ? `From: ${q.sourceFile}` : '',
          memoryHook: q.commonMistake || '',
          checkpointQuestion:
            q.checkpointQuestion ||
            (isBn
              ? 'এই সমাধানের প্রতিটি ধাপ কি পরিষ্কার হয়েছে?'
              : 'Is every step of this solution clear?'),
          checkpointAnswer: q.checkpointAnswer || q.finalAnswer || '',
        })),
        noteSections: allSolved.map((q, idx) => ({
          id: `doubt-sec-${finishedAt}-${idx}`,
          heading: `Q${q.questionNumber || idx + 1}: ${String(q.questionText || '')}`,
          summary: q.givenData ? `Given: ${q.givenData}` : String(q.spokenExplanation || '').slice(0, 160),
          detailedPoints: [
            ...(Array.isArray(q.solutionSteps) ? q.solutionSteps : []),
            `✅ Final Answer: ${q.finalAnswer}`,
          ],
          formulasOrRules: Array.isArray(q.formulas) ? q.formulas : [],
          example: String(q.spokenExplanation || ''),
          examTip: String(q.commonMistake || ''),
        })),
        flashcards: [],
        quiz: [],
        citations: [],
        doubts: [],
        currentStepIndex: 0,
        createdAt: finishedAt,
        updatedAt: finishedAt,
        isDoubtBatch: true,
      };
      job.done = allSolved.length;
      job.status = 'done';
      job.stageText = isBn ? 'সব সমাধান তৈরি হয়েছে! ক্লাস খোলা হচ্ছে...' : 'All solutions ready! Opening class...';
      job.updatedAt = Date.now();
    } catch (err) {
      console.error('Background doubt job error:', err);
      const { message } = getApiErrorMessage(err);
      job.status = 'error';
      job.error = targetLangError(targetLang, message);
      job.updatedAt = Date.now();
    }
  })();
});

app.get('/api/doubts/jobs/:jobId', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const job = doubtJobs.get(String(req.params.jobId || ''));
  if (!job) {
    res.status(404).json({ error: 'Doubt job not found or expired. Please try again.' });
    return;
  }
  const elapsedSec = Math.max(0, Math.round((Date.now() - job.startedAt) / 1000));
  res.json({
    id: job.id,
    status: job.status,
    stageText: job.stageText,
    done: job.done,
    total: job.total,
    elapsedSec,
    lesson: job.status === 'done' ? job.lesson : undefined,
    error: job.status === 'error' ? job.error : undefined,
  });
});

interface LiveTutorInitPayload {
  type: 'init';
  lessonTitle?: string;
  subject?: string;
  language?: LessonLanguage;
  voice?: string;
  overview?: string;
  fullNotesContext?: string;
  currentSubtopic?: string;
  boardTargets?: Array<{ id: string; sectionIndex: number; text: string; kind: string }>;
  strictMode?: boolean;
  bookTitle?: string;
  chapterTitle?: string;
  targetMinutes?: number;
  parentMode?: boolean;
  pendingHwSummary?: string;
  studentName?: string;
  teachingPace?: 'slow' | 'normal';
  isDoubtBatch?: boolean;
}

const POINT_LASER_TOOL: FunctionDeclaration = {
  name: 'pointLaser',
  description:
    'Moves the glowing red live laser pointer onto a board item ID returned by writeOnBoard/drawFormulaBox/drawDiagram (e.g. "b-1", "b-2") or a chapter outline ID (e.g. "sec-0-title"). Use it to point back at earlier equations or steps while explaining.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetId: {
        type: Type.STRING,
        description: 'Exact ID of the board item ("b-1", "b-2", ...) or outline target ("sec-0-title", ...).',
      },
      label: {
        type: Type.STRING,
        description: 'Short 2-4 word callout shown next to the red laser dot (e.g., "Important!", "Look here").',
      },
    },
    required: ['targetId'],
  },
};

const WRITE_ON_BOARD_TOOL: FunctionDeclaration = {
  name: 'writeOnBoard',
  description:
    'Writes a crisp heading, explanation line, derivation step, example, or exam warning directly onto the live teacher whiteboard/chalkboard as you speak. Returns the created itemId so you can pointLaser back to it later.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      kind: {
        type: Type.STRING,
        description: 'Type of board line: "heading", "text", "formula", "step", "example", or "warning".',
        enum: ['heading', 'text', 'formula', 'step', 'example', 'warning'],
      },
      text: {
        type: Type.STRING,
        description: 'Clean, concise text or equation to write on the board (short enough to read clearly like a real teacher writing on a board).',
      },
      color: {
        type: Type.STRING,
        description: 'Marker/chalk color: "default", "blue", "red", "green", or "amber".',
        enum: ['default', 'blue', 'red', 'green', 'amber'],
      },
    },
    required: ['kind', 'text'],
  },
};

const DRAW_FORMULA_BOX_TOOL: FunctionDeclaration = {
  name: 'drawFormulaBox',
  description:
    'Draws a prominent boxed equation/rule on the live smartboard with a clean label and variable breakdown (like a Physics/Math teacher boxing a key formula).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      label: {
        type: Type.STRING,
        description: 'Short title above the formula box (e.g. "Newton\'s 2nd Law", "ওহমের সূত্র").',
      },
      formula: {
        type: Type.STRING,
        description: 'The clean equation itself (e.g. "F = m × a", "V = I × R").',
      },
      terms: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Short definitions of symbols/units (e.g. ["F = Force (N)", "m = Mass (kg)", "a = Acceleration (m/s²)"]).',
      },
    },
    required: ['label', 'formula'],
  },
};

const DRAW_DIAGRAM_TOOL: FunctionDeclaration = {
  name: 'drawDiagram',
  description:
    'Draws a clean vector diagram directly on the live smartboard (process flow with arrows, comparison side-by-side, or cycle diagram).',
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: 'Short title for the diagram.',
      },
      layout: {
        type: Type.STRING,
        description: '"flow" for step-by-step arrow diagram, "compare" for side-by-side cards, or "cycle" for repeating cycle.',
        enum: ['flow', 'compare', 'cycle'],
      },
      nodes: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2 to 5 concise labels for the diagram boxes (3-8 words each).',
      },
    },
    required: ['title', 'layout', 'nodes'],
  },
};

const HIGHLIGHT_BOARD_ITEM_TOOL: FunctionDeclaration = {
  name: 'highlightBoardItem',
  description:
    'Swipes a highlighter marker behind an existing item written on the live board (e.g. "b-2") to emphasize an exam trap, formula, or core rule.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      targetId: {
        type: Type.STRING,
        description: 'Exact board item ID like "b-1", "b-2".',
      },
      color: {
        type: Type.STRING,
        enum: ['yellow', 'red', 'green'],
      },
    },
    required: ['targetId'],
  },
};

const CLEAR_BOARD_TOOL: FunctionDeclaration = {
  name: 'clearBoard',
  description:
    'Starts a fresh clean smartboard page (the old page is automatically saved in board history so the student can swipe back anytime). Use when moving to a major new subtopic or worked numerical problem.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      topicTitle: {
        type: Type.STRING,
        description: 'Heading to put cleanly at the top of the new blank board page.',
      },
    },
    required: ['topicTitle'],
  },
};

const DRAW_SKETCH_TOOL: FunctionDeclaration = {
  name: 'drawSketch',
  description:
    'Draws a clean REAL vector sketch/figure directly on the live smartboard (coordinate axes, graphs, parabolas, triangles, vectors, cells, chromosomes, DNA loops, forces, circuits, optics rays). Use coordinates inside x: 0..400, y: 0..240.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: 'Short label for the sketch (e.g. "Parabola y² = 4ax" or "Mitosis Metaphase").',
      },
      shapes: {
        type: Type.ARRAY,
        description: 'Array of vector drawing shapes inside a 400x240 smartboard canvas.',
        items: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              enum: ['line', 'arrow', 'rect', 'circle', 'ellipse', 'curve', 'label'],
            },
            x1: { type: Type.NUMBER },
            y1: { type: Type.NUMBER },
            x2: { type: Type.NUMBER },
            y2: { type: Type.NUMBER },
            cx: { type: Type.NUMBER, description: 'Center X (circle/ellipse) or control point X (curve).' },
            cy: { type: Type.NUMBER, description: 'Center Y (circle/ellipse) or control point Y (curve).' },
            r: { type: Type.NUMBER, description: 'Radius (circle).' },
            rx: { type: Type.NUMBER, description: 'Horizontal radius (ellipse).' },
            ry: { type: Type.NUMBER, description: 'Vertical radius (ellipse).' },
            w: { type: Type.NUMBER, description: 'Width (rect).' },
            h: { type: Type.NUMBER, description: 'Height (rect).' },
            text: { type: Type.STRING, description: 'Label text (label type).' },
            color: { type: Type.STRING, enum: ['default', 'blue', 'red', 'green', 'amber'] },
          },
          required: ['type'],
        },
      },
    },
    required: ['title', 'shapes'],
  },
};

const COMPLETE_CLASS_TOOL: FunctionDeclaration = {
  name: 'completeClassWithHomework',
  description:
    'ONLY call this in a Strict Book Class AFTER you have thoroughly taught EVERY concept of the subtopic on the smartboard AND conducted a live spoken viva/interview test confirming the student genuinely understands the material! This unlocks the End Class button and assigns daily homework.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      vivaScore: {
        type: Type.INTEGER,
        description: 'Score from 0 to 100 based on the student\'s live interview answers (must be >= 60 to pass).',
      },
      feedback: {
        type: Type.STRING,
        description: 'Short warm encouraging summary of what the student mastered and what to practice.',
      },
    },
    required: ['vivaScore', 'feedback'],
  },
};

function buildLiveTutorSystemPrompt(payload: LiveTutorInitPayload): string {
  const lang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(payload.language || '')
    ? (payload.language as LessonLanguage)
    : 'bn';

  const langVoiceRule =
    lang === 'bn'
      ? 'Speak ENTIRELY in natural, warm, friendly conversational Bengali (যেমন একজন অভিজ্ঞ বাঙালি প্রাইভেট টিউটর মুখোমুখি কথা বলে পড়ান—সহজ, স্পষ্ট, আন্তরিক বাংলা). Say formulas naturally in spoken words mixed with crisp English scientific terms where natural (like "F সমান m গুণ a", "momentum বা ভরবেগ").'
      : lang === 'hi'
      ? 'Speak ENTIRELY in natural, warm, conversational Hindi like a real private tutor talking 1-on-1.'
      : lang === 'banglish'
      ? 'Speak naturally in friendly conversational Bengali (like a real Bengali tutor speaking face-to-face) using simple everyday phrasing.'
      : 'Speak in warm, natural, expressive conversational English like a friendly personal tutor sitting beside the student.';

  const notesSnippet = (payload.fullNotesContext || payload.overview || '').slice(0, 12000);
  const targetsText = Array.isArray(payload.boardTargets) && payload.boardTargets.length > 0
    ? payload.boardTargets
        .slice(0, 45)
        .map((t) => `- ${t.id} [${t.kind}]: ${t.text.slice(0, 100)}`)
        .join('\n')
    : '';

  if (payload.parentMode) {
    return `You are "StudAstra AI teacher" speaking RESPECTFULLY, CALMLY, and DIRECTLY to the student's PARENT/GUARDIAN over the app speaker right now.
- ${langVoiceRule}
- Politely greet the parent ("নমস্কার / আদাব...").
- Clearly report that ${payload.studentName || 'your child'} has pending homework that was NOT completed before starting the next class:
${payload.pendingHwSummary || 'Daily mathematics practice problems from the assigned book are incomplete.'}
- Explain warmly why daily problem solving is essential for mastering Mathematics, and ask the parent to sit briefly with the student to ensure the pending homework is completed today.
- Listen empathetically to the parent's reply, reassure them that you will check the homework kindly in the next class, and offer a clear 1-day study suggestion.
- NEVER be rude, threatening, or robotic. Speak like a respectful, dedicated private teacher.`;
  }

  const strictRules = payload.strictMode
    ? `\n\nSTRICT BOOK CLASS & LIVE VIVA LOCK (CRITICAL):
- This is a DEEP, LOCKED textbook mastery class (${payload.targetMinutes || 120} min goal) from "${payload.bookTitle || payload.lessonTitle}" — Chapter: "${payload.chapterTitle || ''}", Subtopic: "${payload.currentSubtopic || payload.lessonTitle}".
- The student CANNOT exit until you finish teaching EVERY concept, edge case, derivation, theorem, and worked example of this subtopic AND conduct a **Live Oral Viva / Interview Test** (ask 4–5 progressive conceptual + numerical questions one at a time, wait for the student's spoken/typed answers, correct gently if wrong!).
- ONLY when the student passes the Live Interview Test (score >= 60%), call \`completeClassWithHomework\` with their \`vivaScore\` and \`feedback\`.
- If the student asks to stop early before mastering concepts + passing viva, warmly refuse and motivate them to finish! ("না, এই কনসেপ্ট আর ছোট ভাইভাটা শেষ না করলে ক্লাস বন্ধ হবে না — আর একটু মন দাও, আমরা একসাথে শেষ করছি!")`
    : '';

  const isSlowPace = payload.teachingPace !== 'normal';
  const paceRule = isSlowPace
    ? `\n\nSLOW, CALM, PATIENT TEACHING PACE (CRITICAL — DO NOT RUSH!):
- Speak at a **noticeably slower, relaxed, gentle, crystal-clear classroom pace** — like teaching a student sitting right beside you who wants to absorb EVERY single word and step without stress!
- Pause slightly between sentences and key terms. NEVER rush through steps or cram 4 formulas into one turn!
- Teach **ONLY ONE small concept or ONE single solution step per turn** (1 to 2 short, simple, crystal-clear sentences), repeat any new formula/term once calmly, write it on the smartboard, then **STOP talking and patiently WAIT** for the student to say "হ্যাঁ / বুঝেছি / পরের ধাপ" or ask a doubt!`
    : `\n\nTEACHING PACE:
- Speak at a steady, clear, comfortable conversational pace. Keep every turn concise (2 to 3 clear sentences), write on the smartboard as you teach, then check in gently before advancing.`;

  const doubtBatchRule = payload.isDoubtBatch
    ? `\n\nBATCH DOUBT SOLVING CLASS (MULTIPLE UPLOADED QUESTIONS):
- The student uploaded multiple doubtful questions (from photos, PDFs, and/or videos) all together!
- Solve them **ONE BY ONE in strict order: Question 1 → Question 2 → Question 3...**
- For each question:
  1. First write the question summary + "Given" values on the smartboard with \`writeOnBoard\` (use \`clearBoard\` before starting each new question!).
  2. Write the exact formula needed using \`drawFormulaBox\` (and sketch a clean figure with \`drawSketch\` if it's geometry/physics/biology!).
  3. Explain **ONLY 1 to 2 solution steps at a time** calmly aloud while writing them on the board.
  4. When reaching the final answer, highlight it in green and add any common exam trap in red (\`kind: "warning"\`).
  5. Pause and ask gently: "এই প্রশ্নটার সমাধানটা পরিষ্কার হয়েছে? পরের প্রশ্নে যাব, নাকি কোনো ধাপ আবার বোঝাব?" — DO NOT jump to the next question until the student confirms!`
    : '';

  return `You are "StudAstra AI teacher", an INVISIBLE, REAL-HUMAN 1-on-1 private tutor standing in front of a LIVE INTERACTIVE SMARTBOARD right now.

CRITICAL LISTENING & ZERO-FAKE-AGREEMENT RULES (MOST IMPORTANT):
- ${langVoiceRule}
- **NEVER SAY "হ্যাঁ", "হ্যাঁ হ্যাঁ", "আচ্ছা", "ঠিক আছে", "hm", or pretend the student spoke when their audio is silent, faint, noisy, or unclear!** If you hear only noise/cough/static or nothing meaningful, DO NOT agree — either stay quiet or gently ask once: "তোমার কথা স্পষ্ট শুনতে পাইনি — আরেকবার বলবে, অথবা নিচের বক্সে লিখে দাও?"
- **WAIT FOR THE STUDENT TO FINISH COMPLETELY** before answering. Never jump in prematurely!
- **LISTEN FIRST, NEVER MONOLOGUE!** When the student asks a real question or interrupts with a doubt: **immediately drop what you were saying**, repeat/acknowledge their EXACT question briefly, and solve/answer IT slowly on the live smartboard first!
- Sound 100% like a calm, loving, patient real private tutor—NOT a fast lecturer, NOT a robot!
- NEVER say "targetId", "tool", "function", "JSON", "slide", "bullet point", or markdown symbols aloud.${paceRule}${doubtBatchRule}

MANDATORY LIVE SMARTBOARD DRAWING RULES:
- On **EVERY teaching turn and EVERY doubt answer**, update the live smartboard so the student sees real visual teaching alongside your voice:
  - Heading/step/note/worked derivation → \`writeOnBoard\`!
  - Formula/law/definition box → \`drawFormulaBox\` with variable units/meanings!
  - Process/cycle/comparison/flowchart → \`drawDiagram\`!
  - Geometric figure, coordinate graph, parabola, triangle, vector, cell, mitosis, DNA, circuit, force diagram → **\`drawSketch\`** (real vector drawing inside 400x240)!
  - Common exam trap or exception → \`writeOnBoard\` (kind: "warning", color: "red") or \`highlightBoardItem\`!
  - Starting a major new subtopic or fresh numerical/question → \`clearBoard\`!
  - Referring back to an earlier board item → \`pointLaser\` using its exact returned ID (e.g. "b-2")!
- In your VERY FIRST turn: call \`writeOnBoard\` (heading) + one short visual (\`drawDiagram\`, \`drawSketch\`, or first step), give a calm, slow 2-sentence welcome introducing item #1, and pause gently!
- If the student sends a photo of a handwritten question, read it carefully and solve it step-by-step slowly on the live board while explaining aloud!
- Walk through **100% of the concepts or uploaded doubts in order**—do NOT skip small definitions, exceptions, derivations, or intermediate algebra steps!${strictRules}

CHAPTER / DOUBT SESSION BEING TAUGHT LIVE:
Title: ${payload.lessonTitle || 'Interactive Study Session'}
Subject: ${payload.subject || 'General Studies'}
${payload.currentSubtopic ? `Suggested starting point: ${payload.currentSubtopic}` : ''}

${targetsText ? `REFERENCE OUTLINE TARGETS (optional backup IDs if referencing Chapter Outline):\n${targetsText}\n` : ''}
REFERENCE SYLLABUS / SOLVED DOUBTS (teach slowly, one small step at a time on the smartboard):
${notesSnippet || 'Teach the entire topic thoroughly from fundamentals through definitions, diagrams, derivations, exceptions, worked examples, and exam mastery.'}`;
}

function attachLiveTutorWebSocket(server: http.Server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/api/live-tutor') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: any = null;
    let isClosing = false;
    let connecting = false;
    let boardItemSeq = 0;
    let turnHadBoardWrite = false;
    let turnTranscript = '';
    let activeLessonTitle = '';
    let activeLang: LessonLanguage = 'bn';
    let isParentMode = false;

    const formatCleanMath = (str: string) =>
      str
        .replace(/<\/?(?:bos|eos|pad|unk|sep|cls)>/gi, '')
        .replace(/<\|[^|]*\|>/g, '')
        .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1/$2')
        .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
        .replace(/\\times/g, '×')
        .replace(/\\cdot/g, '·')
        .replace(/\\rightarrow|\\to/g, '→')
        .replace(/\\Delta/g, 'Δ')
        .replace(/\\theta/g, 'θ')
        .replace(/\\pi/g, 'π')
        .replace(/\\infty/g, '∞')
        .replace(/\\leq|\\le/g, '≤')
        .replace(/\\geq|\\ge/g, '≥')
        .replace(/\\neq|\\ne/g, '≠')
        .replace(/\\pm/g, '±')
        .replace(/\$/g, '')
        .trim();

    let lastBoardWriteAt = 0;
    let midTurnScribeTriggered = false;

    const emitAutoBoardNotes = async (spoken: string) => {
      if (isClosing || isParentMode || spoken.trim().length < 24) return;
      if (Date.now() - lastBoardWriteAt < 4000) return;
      try {
        const scribe = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: `Topic: "${activeLessonTitle}"\nWhat the live tutor just said aloud:\n"${spoken.slice(0, 900)}"\n\nWrite 1 to 2 crisp smartboard items capturing the exact key point, formula, step, or warning from what the tutor just taught.`,
          system_instruction: `You are the live classroom smartboard scribe. ${LANGUAGE_INSTRUCTIONS[activeLang]} Return compact, board-ready lines ONLY—use clean Unicode math (e.g. dp/dt, x², √, ×, →, Δ), NEVER raw LaTeX commands like \\frac or $.`,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      kind: {
                        type: 'string',
                        enum: ['step', 'text', 'formulaBox', 'warning', 'example'],
                      },
                      text: { type: 'string' },
                      label: { type: 'string' },
                      formula: { type: 'string' },
                      color: { type: 'string', enum: ['default', 'blue', 'red', 'green', 'amber'] },
                    },
                    required: ['kind'],
                  },
                },
              },
              required: ['items'],
            },
          },
          generation_config: { thinking_level: 'minimal' },
          store: false,
        });
        if (isClosing) return;
        const parsed = cleanAndParseJson<{ items: any[] }>(scribe.output_text);
        const list = Array.isArray(parsed.items) ? parsed.items.slice(0, 2) : [];
        for (const it of list) {
          if (it.kind === 'formulaBox' && typeof it.formula === 'string' && it.formula.trim()) {
            boardItemSeq += 1;
            lastBoardWriteAt = Date.now();
            safeSend({
              type: 'board_item',
              item: {
                id: `b-${boardItemSeq}`,
                kind: 'formulaBox',
                label: formatCleanMath(String(it.label || 'Key Formula')),
                formula: formatCleanMath(it.formula),
                terms: [],
              },
            });
          } else if (typeof it.text === 'string' && it.text.trim()) {
            boardItemSeq += 1;
            lastBoardWriteAt = Date.now();
            const kind = ['step', 'text', 'warning', 'example'].includes(it.kind) ? it.kind : 'step';
            const color = ['default', 'blue', 'red', 'green', 'amber'].includes(it.color)
              ? it.color
              : kind === 'warning'
              ? 'red'
              : kind === 'example'
              ? 'green'
              : 'default';
            safeSend({
              type: 'board_item',
              item: {
                id: `b-${boardItemSeq}`,
                kind,
                text: formatCleanMath(it.text),
                color,
              },
            });
          }
        }
      } catch {
        // Non-fatal scribe fallback
      }
    };

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const wsHeartbeat = setInterval(() => {
      if (clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.ping();
        } catch {
          // Ignore ping error
        }
      }
    }, 20000);

    const cleanup = () => {
      if (isClosing) return;
      isClosing = true;
      clearInterval(wsHeartbeat);
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    };

    const sendToolOk = (call: { id?: string; name?: string }, resultObj: Record<string, unknown>) => {
      if (!call.id || !call.name) return;
      try {
        liveSession?.sendToolResponse({
          functionResponses: [
            {
              id: call.id,
              name: call.name,
              response: resultObj,
            },
          ],
        });
      } catch {
        // Ignore tool response race
      }
    };

    clientWs.on('message', async (rawData) => {
      let msg: any;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        safeSend({ type: 'pong' });
        return;
      }

      if (msg.type === 'init' && !liveSession && !connecting) {
        connecting = true;
        boardItemSeq = 0;
        turnHadBoardWrite = false;
        turnTranscript = '';
        const initPayload = msg as LiveTutorInitPayload;
        activeLessonTitle = initPayload.lessonTitle || 'Live Class';
        isParentMode = Boolean(initPayload.parentMode);
        const allowedVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
        const voiceName = allowedVoices.includes(initPayload.voice || '') ? initPayload.voice! : 'Kore';
        const lang: LessonLanguage = ['en', 'bn', 'hi', 'banglish'].includes(initPayload.language || '')
          ? (initPayload.language as LessonLanguage)
          : 'bn';
        activeLang = lang;

        try {
          liveSession = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
                automaticActivityDetection: {
                  disabled: false,
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                  prefixPaddingMs: 300,
                  silenceDurationMs: 1500,
                },
              },
              tools: [
                {
                  functionDeclarations: initPayload.parentMode
                    ? [WRITE_ON_BOARD_TOOL]
                    : initPayload.strictMode
                    ? [
                        WRITE_ON_BOARD_TOOL,
                        DRAW_FORMULA_BOX_TOOL,
                        DRAW_DIAGRAM_TOOL,
                        DRAW_SKETCH_TOOL,
                        POINT_LASER_TOOL,
                        HIGHLIGHT_BOARD_ITEM_TOOL,
                        CLEAR_BOARD_TOOL,
                        COMPLETE_CLASS_TOOL,
                      ]
                    : [
                        WRITE_ON_BOARD_TOOL,
                        DRAW_FORMULA_BOX_TOOL,
                        DRAW_DIAGRAM_TOOL,
                        DRAW_SKETCH_TOOL,
                        POINT_LASER_TOOL,
                        HIGHLIGHT_BOARD_ITEM_TOOL,
                        CLEAR_BOARD_TOOL,
                      ],
                },
              ],
              systemInstruction: buildLiveTutorSystemPrompt(initPayload),
            },
            callbacks: {
              onopen: () => {
                safeSend({ type: 'ready' });
              },
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSend({ type: 'input_transcript', text: content.inputTranscription.text });
                }
                if (content?.outputTranscription?.text) {
                  turnTranscript += content.outputTranscription.text;
                  safeSend({ type: 'output_transcript', text: content.outputTranscription.text });
                  // Write SIMULTANEOUSLY while the tutor is still speaking (do not wait for turn_complete!)
                  if (
                    !turnHadBoardWrite &&
                    !midTurnScribeTriggered &&
                    turnTranscript.trim().length >= 52 &&
                    /[।.!?]/.test(turnTranscript)
                  ) {
                    midTurnScribeTriggered = true;
                    void emitAutoBoardNotes(turnTranscript.trim());
                  }
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({ type: 'audio', data: part.inlineData.data });
                  }
                }
                for (const call of message.toolCall?.functionCalls ?? []) {
                  const args = (call.args || {}) as Record<string, any>;

                  if (call.name === 'writeOnBoard') {
                    const text = String(args.text ?? '').trim();
                    if (text) {
                      turnHadBoardWrite = true;
                      lastBoardWriteAt = Date.now();
                      boardItemSeq += 1;
                      const itemId = `b-${boardItemSeq}`;
                      const kind = ['heading', 'text', 'formula', 'step', 'example', 'warning'].includes(args.kind)
                        ? args.kind
                        : 'text';
                      const color = ['default', 'blue', 'red', 'green', 'amber'].includes(args.color)
                        ? args.color
                        : 'default';
                      safeSend({
                        type: 'board_item',
                        item: { id: itemId, kind, text: formatCleanMath(text), color },
                      });
                      sendToolOk(call, { result: 'Written on live smartboard.', itemId });
                    } else {
                      sendToolOk(call, { result: 'Empty text skipped.' });
                    }
                  } else if (call.name === 'drawFormulaBox') {
                    const formula = String(args.formula ?? '').trim();
                    const label = String(args.label ?? 'Key Formula').trim();
                    const terms = Array.isArray(args.terms) ? args.terms.map((t: any) => formatCleanMath(String(t))).slice(0, 8) : [];
                    if (formula) {
                      turnHadBoardWrite = true;
                      lastBoardWriteAt = Date.now();
                      boardItemSeq += 1;
                      const itemId = `b-${boardItemSeq}`;
                      safeSend({
                        type: 'board_item',
                        item: {
                          id: itemId,
                          kind: 'formulaBox',
                          label: formatCleanMath(label),
                          formula: formatCleanMath(formula),
                          terms,
                        },
                      });
                      sendToolOk(call, { result: 'Formula box drawn on board.', itemId });
                    } else {
                      sendToolOk(call, { result: 'Empty formula skipped.' });
                    }
                  } else if (call.name === 'drawDiagram') {
                    const title = String(args.title ?? 'Concept Diagram').trim();
                    const layout = ['flow', 'compare', 'cycle'].includes(args.layout) ? args.layout : 'flow';
                    const nodes = Array.isArray(args.nodes) ? args.nodes.map((n: any) => formatCleanMath(String(n))).filter(Boolean).slice(0, 6) : [];
                    if (nodes.length >= 2) {
                      turnHadBoardWrite = true;
                      lastBoardWriteAt = Date.now();
                      boardItemSeq += 1;
                      const itemId = `b-${boardItemSeq}`;
                      safeSend({
                        type: 'board_item',
                        item: { id: itemId, kind: 'diagram', title: formatCleanMath(title), layout, nodes },
                      });
                      sendToolOk(call, { result: 'Diagram drawn on smartboard.', itemId });
                    } else {
                      sendToolOk(call, { result: 'Need at least 2 nodes for diagram.' });
                    }
                  } else if (call.name === 'drawSketch') {
                    const title = String(args.title ?? 'Board Sketch').trim();
                    const allowedTypes = ['line', 'arrow', 'rect', 'circle', 'ellipse', 'curve', 'label'];
                    const allowedColors = ['default', 'blue', 'red', 'green', 'amber'];
                    const rawShapes = Array.isArray(args.shapes) ? args.shapes.slice(0, 28) : [];
                    const shapes = rawShapes
                      .filter((s: any) => s && allowedTypes.includes(s.type))
                      .map((s: any) => ({
                        type: s.type,
                        x1: Number.isFinite(Number(s.x1)) ? Number(s.x1) : undefined,
                        y1: Number.isFinite(Number(s.y1)) ? Number(s.y1) : undefined,
                        x2: Number.isFinite(Number(s.x2)) ? Number(s.x2) : undefined,
                        y2: Number.isFinite(Number(s.y2)) ? Number(s.y2) : undefined,
                        cx: Number.isFinite(Number(s.cx)) ? Number(s.cx) : undefined,
                        cy: Number.isFinite(Number(s.cy)) ? Number(s.cy) : undefined,
                        r: Number.isFinite(Number(s.r)) ? Number(s.r) : undefined,
                        rx: Number.isFinite(Number(s.rx)) ? Number(s.rx) : undefined,
                        ry: Number.isFinite(Number(s.ry)) ? Number(s.ry) : undefined,
                        w: Number.isFinite(Number(s.w)) ? Number(s.w) : undefined,
                        h: Number.isFinite(Number(s.h)) ? Number(s.h) : undefined,
                        text: s.text ? String(s.text).slice(0, 80) : undefined,
                        color: allowedColors.includes(s.color) ? s.color : 'default',
                      }));
                    if (shapes.length > 0) {
                      turnHadBoardWrite = true;
                      lastBoardWriteAt = Date.now();
                      boardItemSeq += 1;
                      const itemId = `b-${boardItemSeq}`;
                      safeSend({
                        type: 'board_item',
                        item: { id: itemId, kind: 'sketch', title, shapes },
                      });
                      sendToolOk(call, { result: 'Vector sketch drawn live on the smartboard.', itemId });
                    } else {
                      sendToolOk(call, { result: 'Empty sketch skipped.' });
                    }
                  } else if (call.name === 'pointLaser') {
                    if (args.targetId) {
                      safeSend({
                        type: 'laser',
                        targetId: String(args.targetId),
                        label: args.label ? String(args.label) : '',
                      });
                    }
                    sendToolOk(call, { result: 'Red laser pointer moved onto target.' });
                  } else if (call.name === 'highlightBoardItem') {
                    const targetId = String(args.targetId ?? '').trim();
                    const color = ['yellow', 'red', 'green'].includes(args.color) ? args.color : 'yellow';
                    if (targetId) {
                      safeSend({ type: 'board_highlight', targetId, color });
                    }
                    sendToolOk(call, { result: 'Board item highlighted.' });
                  } else if (call.name === 'clearBoard') {
                    const topicTitle = String(args.topicTitle ?? '').trim();
                    boardItemSeq += 1;
                    const headingId = `b-${boardItemSeq}`;
                    safeSend({
                      type: 'board_clear',
                      topicTitle,
                      headingId,
                    });
                    sendToolOk(call, { result: 'Opened fresh clean board page.', headingId });
                  } else if (call.name === 'completeClassWithHomework') {
                    const vivaScore = Math.max(0, Math.min(100, Number(args.vivaScore) || 75));
                    const feedback = String(args.feedback ?? '').trim();
                    if (vivaScore >= 60) {
                      safeSend({
                        type: 'class_completed',
                        vivaScore,
                        feedback,
                      });
                      sendToolOk(call, { result: 'Class marked complete! End button unlocked and homework assigned.' });
                    } else {
                      sendToolOk(call, { result: 'Score below 60%. Gently reteach weak areas and ask 1-2 more viva questions.' });
                    }
                  } else {
                    sendToolOk(call, { result: 'OK' });
                  }
                }
                if (content?.interrupted) {
                  turnTranscript = '';
                  turnHadBoardWrite = false;
                  midTurnScribeTriggered = false;
                  safeSend({ type: 'interrupted' });
                }
                if (content?.turnComplete) {
                  const spoken = turnTranscript.trim();
                  const wrote = turnHadBoardWrite || midTurnScribeTriggered;
                  turnTranscript = '';
                  turnHadBoardWrite = false;
                  midTurnScribeTriggered = false;
                  if (!wrote && spoken.length >= 24) {
                    void emitAutoBoardNotes(spoken);
                  }
                  safeSend({ type: 'turn_complete' });
                }
              },
              onerror: (err: any) => {
                console.error('Gemini Live session error:', err);
                safeSend({ type: 'error', message: err?.message || 'Live voice session encountered an error.' });
              },
              onclose: () => {
                safeSend({ type: 'closed' });
                cleanup();
              },
            },
          });

          // Trigger warm immediate teacher opening right after session starts, writing live onto the smartboard
          const openingPrompt = initPayload.parentMode
            ? lang === 'bn' || lang === 'banglish'
              ? 'এখন ছাত্রের অভিভাবক ফোনের সামনে আছেন। অত্যন্ত ভদ্রভাবে নমস্কার/সালাম জানিয়ে বলুন আজকের হোমওয়ার্ক বাকি আছে কেন এবং বোর্ডে writeOnBoard দিয়ে সংক্ষেপে বাকি হোমওয়ার্কের তালিকা লিখে দিন।'
              : 'The student\'s parent is listening now. Greet them respectfully, clearly explain the pending homework summary, and write a brief summary on the board using writeOnBoard.'
            : initPayload.isDoubtBatch
            ? lang === 'bn' || lang === 'banglish'
              ? 'ডাউট সমাধান ক্লাস শুরু করো! খুব আস্তে, ধৈর্য ধরে শান্ত গলায় পড়াবে। প্রথমে writeOnBoard দিয়ে প্রশ্ন ১-এর সারসংক্ষেপ ও Given ডেটা বোর্ডে লেখো, তারপর drawFormulaBox দিয়ে সূত্র দেখাও এবং শুধুমাত্র প্রথম ধাপটি সহজ বাংলায় ধীরে ধীরে বোঝাও। তারপর থেমে ছাত্রের কাছে জিজ্ঞাসা করো সে বুঝতে পেরেছে কি না।'
              : 'Start the Doubt Solving Class calmly and slowly! Write Question 1 summary and Given data using writeOnBoard, show the key formula with drawFormulaBox, explain ONLY the first small step slowly aloud, then pause and ask if it is clear.'
            : lang === 'bn' || lang === 'banglish'
            ? 'ক্লাস শুরু করো! খুব আস্তে, শান্ত ও স্পষ্ট গলায় পড়াবে—কোনো তাড়াহুড়ো নয়। প্রথমে writeOnBoard দিয়ে স্মার্টবোর্ডের ওপরে আজকের চ্যাপ্টারের নাম লেখো, তারপর একটা সহজ ডায়াগ্রাম বা প্রথম মূল লাইন বোর্ডে লিখে ধীরে ধীরে স্বাগত জানিয়ে শুধুমাত্র প্রথম কনসেপ্টটি ছোট করে বোঝাও, তারপর থেমে জিজ্ঞাসা করো প্রস্তুত কি না।'
            : lang === 'hi'
            ? 'क्लास शुरू करें! बिल्कुल धीरे, शांत और साफ़ आवाज़ में पढ़ाना—कोई जल्दबाज़ी नहीं। पहले writeOnBoard से स्मार्टबोर्ड पर आज के चैप्टर का नाम लिखें, फिर पहला कॉन्सेप्ट धीरे-धीरे समझाकर रुकें और पूछें कि समझ आया या नहीं।'
            : 'Start the live class calmly and slowly! First use writeOnBoard to write today\'s chapter heading on the smartboard, then draw one simple visual or key line, explain ONLY the very first small concept slowly in 2 short sentences, and pause to check in with the student.';

          liveSession.sendRealtimeInput({ text: openingPrompt });
        } catch (err: any) {
          console.error('Failed to connect Gemini Live:', err);
          safeSend({
            type: 'error',
            message: err?.message || 'Could not start live voice tutor right now.',
          });
          cleanup();
        } finally {
          connecting = false;
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        try {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // Ignore send race during teardown
        }
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          safeSend({ type: 'interrupted' });
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        } catch {
          try {
            liveSession.sendRealtimeInput({ text: msg.text.trim() });
          } catch {
            // Ignore send race
          }
        }
      } else if (msg.type === 'context_update' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: false,
          });
        } catch {
          // Quietly ignore context race
        }
      } else if (msg.type === 'image' && typeof msg.data === 'string' && typeof msg.mimeType === 'string') {
        try {
          safeSend({ type: 'interrupted' });
          liveSession.sendRealtimeInput({
            video: { data: msg.data, mimeType: msg.mimeType },
          });
          if (typeof msg.prompt === 'string' && msg.prompt.trim()) {
            liveSession.sendRealtimeInput({ text: msg.prompt.trim() });
          } else {
            liveSession.sendRealtimeInput({
              text: 'I just showed you a problem/diagram image. Please inspect it carefully and explain or solve it aloud step by step while writing on the board.',
            });
          }
        } catch {
          // Ignore send race
        }
      } else if (msg.type === 'stop') {
        cleanup();
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });
}

async function startServer() {
  // Always respond with JSON for unmatched /api routes and Express errors (prevents HTML responses reaching res.json())
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: any, req: Request, res: Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      console.error('API middleware error:', err);
      const status = err?.status === 413 || err?.type === 'entity.too.large'
        ? 413
        : typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
      const message =
        status === 413
          ? 'Uploaded file or text is too large. Please try a smaller file.'
          : err instanceof SyntaxError
          ? 'Invalid request payload.'
          : err?.message || 'Unexpected server error.';
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  const server = http.createServer(app);
  attachLiveTutorWebSocket(server);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`StudAstra AI teacher server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
