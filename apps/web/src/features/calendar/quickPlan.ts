// quickPlan.ts — deterministic natural-language plan parser (no LLM).
// "Verify SQL Window Functions tomorrow 7pm" → { day, time, slot, kind, concept }.
import { shiftDay } from '../../lib/time';
import { slotForHour, weekdayIndex, type ConceptLite, type Slot } from './calendarViewModel';
import type { BlockKind } from './calendarPlanStore';

export interface ParsedPlan {
  day: string; slot: Slot; time?: string; minutes: number; kind: BlockKind;
  conceptId?: string; conceptTitle?: string; title: string; dayWasGiven: boolean;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const STOP = new Set('a an the on at in for to of and my me do some quick session block plan schedule'.split(' '));

function nextYearDay(today: string, month: number, day: number): string {
  const y = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  let key = `${y}-${pad(month + 1)}-${pad(day)}`;
  if (key < today) key = `${y + 1}-${pad(month + 1)}-${pad(day)}`;
  return key;
}

export function parseQuickPlan(input: string, today: string, concepts: ConceptLite[], moduleNames: Record<string, string>): ParsedPlan {
  let s = ` ${input.toLowerCase().replace(/[,]/g, ' ')} `;
  const take = (re: RegExp) => { const m = re.exec(s); if (m) s = s.replace(m[0], ' '); return m; };

  // ---- day
  let day = shiftDay(today, 1); let dayWasGiven = false;
  let m: RegExpExecArray | null;
  if ((m = take(/\s(today|tonight)\s/))) { day = today; dayWasGiven = true; if (m[1] === 'tonight') s += ' evening '; }
  else if (take(/\s(tomorrow|tmrw|tmr)\s/)) { day = shiftDay(today, 1); dayWasGiven = true; }
  else if ((m = take(/\s(?:\+|in\s+)(\d{1,2})\s*(?:d|days?)\s/))) { day = shiftDay(today, Number(m[1])); dayWasGiven = true; }
  else if ((m = take(/\s(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s/))) { day = nextYearDay(today, MONTHS.indexOf(m[2]!), Number(m[1])); dayWasGiven = true; }
  else if ((m = take(/\s(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d{1,2})(?:st|nd|rd|th)?\s/))) { day = nextYearDay(today, MONTHS.indexOf(m[1]!), Number(m[2])); dayWasGiven = true; }
  else if ((m = take(/\s(next\s+)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s/))) {
    const target = WEEKDAYS.indexOf(m[2]!); const cur = weekdayIndex(today);
    let delta = (target - cur + 7) % 7; if (delta === 0) delta = 7; if (m[1]) delta += delta < 7 ? 7 : 0;
    day = shiftDay(today, delta); dayWasGiven = true;
  }

  // ---- time / slot
  let time: string | undefined; let slot: Slot | undefined;
  if ((m = take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s/))) {
    let h = Number(m[1]) % 12; if (m[3] === 'pm') h += 12;
    time = `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`; slot = slotForHour(h);
  } else if ((m = take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\s/))) { time = `${m[1]!.padStart(2, '0')}:${m[2]}`; slot = slotForHour(Number(m[1])); }
  if (!slot) {
    if (take(/\s(morning|am)\s/)) slot = 'morning';
    else if (take(/\s(afternoon|noon)\s/)) slot = 'afternoon';
    else if (take(/\s(evening)\s/)) slot = 'evening';
    else if (take(/\s(night|late)\s/)) slot = 'late';
  }

  // ---- duration
  let minutes = 20;
  if ((m = take(/\s(\d{1,3})\s*(m|min|mins|minutes)\s/))) minutes = Number(m[1]);
  else if ((m = take(/\s(\d(?:\.\d)?)\s*(h|hr|hrs|hours?)\s/))) minutes = Math.round(Number(m[1]) * 60);

  // ---- kind
  let kind: BlockKind = 'study';
  if (/\s(verify|recall|revise|revision|review|quiz|check)\s/.test(s)) kind = 'verify';
  if (/\s(exam|mock|test|viva|checkpoint|interview|ccee|assessment)\s/.test(s)) { kind = 'exam'; if (minutes === 20) minutes = 60; }
  if (/\s(doubt|ask)\s/.test(s)) kind = 'doubt';

  // ---- concept (token overlap against 77 titles + module names)
  const words = s.split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
  let best: { c: ConceptLite; score: number } | null = null;
  for (const c of concepts) {
    const title = c.title.toLowerCase();
    const mod = (moduleNames[c.module] ?? '').toLowerCase();
    let score = 0;
    for (const w of words) {
      const clean = w.replace(/[^a-z0-9]/g, '');
      if (clean.length < 2 || /^(verify|recall|revise|review|exam|mock|test|study|practice|lab|quiz)$/.test(clean)) continue;
      if (new RegExp(`\\b${clean}`).test(title)) score += clean.length > 3 ? 2 : 1;
      else if (mod.includes(w)) score += 0.5;
    }
    if (score > 0 && (!best || score > best.score)) best = { c, score };
  }
  const conceptMatch = best && best.score >= 2 ? best.c : undefined;

  const pretty = input.replace(/\s+/g, ' ').trim();
  const title = pretty.replace(/\b(today|tonight|tomorrow|tmrw|tmr|next\s+\w+|in\s+\d+\s*days?|\+\d+d|at\s+\d{1,2}(:\d{2})?\s*(am|pm)?|\d{1,2}(:\d{2})?\s*(am|pm)|morning|afternoon|evening|night|\d+\s*(m|min|mins|minutes|h|hr|hrs|hours?))\b/gi, '')
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{1,2}\b|\b\d{1,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, '')
    .replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/gi, '').replace(/\s+/g, ' ').trim();

  return {
    day, slot: slot ?? (kind === 'exam' ? 'morning' : 'evening'), time, minutes, kind,
    conceptId: conceptMatch?.slug, conceptTitle: conceptMatch?.title,
    title: title || conceptMatch?.title || 'Study block', dayWasGiven,
  };
}
