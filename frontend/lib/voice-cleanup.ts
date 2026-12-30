import type { Locale } from "@/components/LanguageContext";

export interface SpeechSegmentInput {
  text: string;
  isFinal: boolean;
}

export interface VoiceCleanupResult {
  rawText: string;
  cleanedText: string;
  removedCount: number;
  correctedWords: string[];
  changed: boolean;
}

const SINGLE_FILLERS_EN = new Set([
  "um",
  "umm",
  "ummm",
  "uh",
  "uhh",
  "uhhh",
  "er",
  "erm",
  "ermm",
  "ah",
  "ahh",
  "eh",
  "hmm",
  "hmmm",
  "uhm",
]);

const SINGLE_FILLERS_INDIC = new Set([
  "अं",
  "अह",
  "उम",
  "उम्म",
  "हं",
  "हम्म",
  "hmm",
  "uh",
  "um",
  "erm",
]);

const PHRASE_FILLER_PATTERNS: RegExp[] = [
  /\b(?:you\s+know|i\s+mean|kind\s+of|sort\s+of|so\s+yeah|yeah\s+so|like\s+uh|uh\s+like)\b/gi,
  /\b(?:matlab\s+ki|yaani\s+ki)\b/gi,
];

// Common speech-to-text civic complaint misspellings -> corrected forms
const CIVIC_SPELLING_MAP: Record<string, string> = {
  watr: "water",
  watter: "water",
  watar: "water",
  wter: "water",
  pipelein: "pipeline",
  pipline: "pipeline",
  piplline: "pipeline",
  pipelin: "pipeline",
  leakege: "leakage",
  lekage: "leakage",
  likage: "leakage",
  leeking: "leaking",
  electrcity: "electricity",
  electrisity: "electricity",
  eletricity: "electricity",
  electricty: "electricity",
  elecrticity: "electricity",
  stretlight: "streetlight",
  streetlite: "streetlight",
  streatlight: "streetlight",
  stritlight: "streetlight",
  pothol: "pothole",
  potholl: "pothole",
  potehole: "pothole",
  pothols: "potholes",
  drinage: "drainage",
  drenage: "drainage",
  dranage: "drainage",
  drainag: "drainage",
  drainje: "drainage",
  garbge: "garbage",
  garbege: "garbage",
  garbag: "garbage",
  garbaje: "garbage",
  sewag: "sewage",
  sewge: "sewage",
  sweage: "sewage",
  sever: "sewer",
  brokn: "broken",
  brocken: "broken",
  brokwn: "broken",
  damged: "damaged",
  damaeged: "damaged",
  dammaged: "damaged",
  overflwing: "overflowing",
  overfloing: "overflowing",
  bloked: "blocked",
  blokced: "blocked",
  blockd: "blocked",
  sanitaion: "sanitation",
  sanitasion: "sanitation",
  santation: "sanitation",
  hospitl: "hospital",
  hospitel: "hospital",
  ambulence: "ambulance",
  ambulanc: "ambulance",
  trasformer: "transformer",
  transfomer: "transformer",
  transfarmer: "transformer",
  repare: "repair",
  repir: "repair",
  repar: "repair",
  problm: "problem",
  problum: "problem",
  probem: "problem",
  complnt: "complaint",
  complint: "complaint",
  complanit: "complaint",
  suplly: "supply",
  suply: "supply",
  suppli: "supply",
  noice: "noise",
  streat: "street",
  strret: "street",
  roadd: "road",
  mornng: "morning",
  yestrday: "yesterday",
  urgnt: "urgent",
  emergncy: "emergency",
  trafic: "traffic",
  signel: "signal",
  pedestrain: "pedestrian",
  footpeth: "footpath",
  brige: "bridge",
};

const MULTIWORD_FIXES: Array<[RegExp, string]> = [
  [/\bpot\s+hole(s?)\b/gi, "pothole$1"],
  [/\bstreet\s+lite(s?)\b/gi, "streetlight$1"],
  [/\bpipe\s+line(s?)\b/gi, "pipeline$1"],
  [/\bover\s+flow(ing|ed|s?)\b/gi, "overflow$1"],
  [/\bman\s+hole(s?)\b/gi, "manhole$1"],
  [/\bdrain\s+age\b/gi, "drainage"],
  [/\bwater\s+suply\b/gi, "water supply"],
];

function normToken(token: string): string {
  return token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
}

/**
 * Append `incoming` onto `existing` while dropping overlapping word suffixes/prefixes.
 * Fixes mobile & desktop Chrome Web Speech API carrying over repeated phrase tails.
 */
export function appendWithOverlapDedupe(existing: string, incoming: string): string {
  const left = existing.trim();
  const right = incoming.trim();
  if (!left) return right;
  if (!right) return left;

  const leftWords = left.split(/\s+/);
  const rightWords = right.split(/\s+/);
  const leftNorm = leftWords.map(normToken);
  const rightNorm = rightWords.map(normToken);

  // If the entire new chunk is already identical to the tail of left, skip it completely.
  if (rightWords.length <= leftWords.length) {
    const tail = leftNorm.slice(leftNorm.length - rightNorm.length);
    if (tail.every((w, i) => w === rightNorm[i] && w.length > 0)) {
      return left;
    }
  }

  // If left is completely contained as a prefix of a cumulative Chrome rewrite, replace with right.
  if (rightWords.length > leftWords.length) {
    const prefix = rightNorm.slice(0, leftNorm.length);
    if (prefix.every((w, i) => w === leftNorm[i] && w.length > 0)) {
      return right;
    }
  }

  // Find longest suffix of left matching prefix of right (up to 12 words).
  const maxOverlap = Math.min(12, leftWords.length, rightWords.length);
  for (let k = maxOverlap; k >= 1; k -= 1) {
    let matches = true;
    for (let i = 0; i < k; i += 1) {
      const lw = leftNorm[leftNorm.length - k + i];
      const rw = rightNorm[i];
      if (!lw || !rw || lw !== rw) {
        matches = false;
        break;
      }
    }
    if (matches) {
      const remainder = rightWords.slice(k).join(" ").trim();
      return remainder ? `${left} ${remainder}` : left;
    }
  }

  return `${left} ${right}`;
}

/**
 * Safely combine Web Speech API result segments with overlap deduplication.
 */
export function mergeSpeechSegments(segments: SpeechSegmentInput[]): {
  finalText: string;
  interimText: string;
  combinedText: string;
} {
  let finalText = "";
  let interimText = "";
  for (const seg of segments) {
    const chunk = seg.text.trim();
    if (!chunk) continue;
    if (seg.isFinal) {
      finalText = appendWithOverlapDedupe(finalText, chunk);
    } else {
      interimText = appendWithOverlapDedupe(interimText, chunk);
    }
  }
  const combinedText = appendWithOverlapDedupe(finalText, interimText);
  return { finalText, interimText, combinedText };
}

function collapseRepeatedPhrases(words: string[]): { words: string[]; removed: number } {
  let current = [...words];
  let totalRemoved = 0;

  // Collapse repeated n-grams (size 4 down to 1) back-to-back.
  for (let n = 4; n >= 1; n -= 1) {
    let i = 0;
    const next: string[] = [];
    while (i < current.length) {
      if (i + 2 * n <= current.length) {
        let same = true;
        for (let j = 0; j < n; j += 1) {
          const a = normToken(current[i + j]);
          const b = normToken(current[i + n + j]);
          if (!a || !b || a !== b) {
            same = false;
            break;
          }
        }
        if (same) {
          // Keep the first occurrence and drop the duplicate copy.
          totalRemoved += n;
          for (let j = 0; j < n; j += 1) {
            next.push(current[i + j]);
          }
          i += 2 * n;
          // Also drop further consecutive identical copies.
          while (i + n <= current.length) {
            let more = true;
            for (let j = 0; j < n; j += 1) {
              const a = normToken(next[next.length - n + j]);
              const b = normToken(current[i + j]);
              if (!a || !b || a !== b) {
                more = false;
                break;
              }
            }
            if (!more) break;
            totalRemoved += n;
            i += n;
          }
          continue;
        }
      }
      next.push(current[i]);
      i += 1;
    }
    current = next;
  }

  return { words: current, removed: totalRemoved };
}

function preserveCase(original: string, replacement: string): string {
  if (!original) return replacement;
  if (original === original.toUpperCase() && original.length > 1) {
    return replacement.toUpperCase();
  }
  if (original[0] === original[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Deterministic client-side transcript cleaner:
 * - Removes spoken fillers ("um", "uh", "you know", "matlab ki", etc.)
 * - Collapses stutters & carried-over duplicate words/phrases
 * - Fixes common civic speech-to-text misspellings
 * - Preserves locations, numbers, Marathi/Hindi script, and factual content
 */
export function cleanVoiceTranscript(
  raw: string,
  locale: Locale = "en",
  options?: { finalizePunctuation?: boolean }
): VoiceCleanupResult {
  const original = raw || "";
  if (!original.trim()) {
    return {
      rawText: original,
      cleanedText: "",
      removedCount: 0,
      correctedWords: [],
      changed: false,
    };
  }

  let working = original.replace(/\s+/g, " ").trim();
  let removedCount = 0;
  const correctedWords: string[] = [];

  for (const pat of PHRASE_FILLER_PATTERNS) {
    working = working.replace(pat, () => {
      removedCount += 1;
      return " ";
    });
  }

  for (const [pat, repl] of MULTIWORD_FIXES) {
    working = working.replace(pat, (matched, ...args) => {
      const replacement = repl.replace(/\$1/g, String(args[0] ?? ""));
      if (matched.toLowerCase() !== replacement.toLowerCase()) {
        correctedWords.push(`${matched.trim()} -> ${replacement}`);
      }
      return preserveCase(matched, replacement);
    });
  }

  const rawTokens = working.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const filteredTokens: string[] = [];
  for (const token of rawTokens) {
    const norm = normToken(token);
    if (!norm) {
      if (token === "," || token === "." || token === "।") {
        // Skip stray floating punctuation
        removedCount += 1;
      }
      continue;
    }
    const isFiller =
      SINGLE_FILLERS_EN.has(norm) || (locale !== "en" && SINGLE_FILLERS_INDIC.has(norm));
    if (isFiller) {
      removedCount += 1;
      continue;
    }
    const mapped = CIVIC_SPELLING_MAP[norm];
    if (mapped) {
      const lead = token.match(/^[^\p{L}\p{N}]+/u)?.[0] ?? "";
      const trail = token.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? "";
      const core = token.slice(lead.length, token.length - trail.length);
      const replacedCore = preserveCase(core, mapped);
      correctedWords.push(`${core} -> ${replacedCore}`);
      filteredTokens.push(`${lead}${replacedCore}${trail}`);
    } else {
      filteredTokens.push(token);
    }
  }

  const deduped = collapseRepeatedPhrases(filteredTokens);
  removedCount += deduped.removed;

  let cleaned = deduped.words
    .join(" ")
    .replace(/\s+([,.;:!?।])/g, "$1")
    .replace(/([,;:])\s*([,.;:!?।])/g, "$2")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (options?.finalizePunctuation && cleaned) {
    // Capitalize first Latin character only; leave Devanagari untouched.
    if (/^[a-z]/.test(cleaned)) {
      cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
    }
    if (!/[.!?।]$/.test(cleaned)) {
      cleaned += locale === "en" ? "." : "।";
    }
  }

  return {
    rawText: original,
    cleanedText: cleaned,
    removedCount,
    correctedWords: Array.from(new Set(correctedWords)).slice(0, 12),
    changed: cleaned !== original.trim(),
  };
}
