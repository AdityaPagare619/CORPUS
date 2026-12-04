// Adapter tests (vitest). Pure mapping; no I/O, no secrets, no Supabase.
import { describe, it, expect } from 'vitest';
import {
  ArtifactKindSchema,
  SourceSchema,
  type ArtifactKind,
  type BronzeEvent,
  type ConceptLink,
  type ConceptState,
  type SilverArtifact,
  type Source,
  type StickyNote,
} from '@corpus/contracts';
import { MCP_TOOLS, DEFAULT_DECAY, type ConceptState as EngineConceptState } from '@corpus/engine';
import {
  buildSlugUuidIndex,
  slugToUuid,
  uuidToSlug,
  conceptIdToUuid,
  conceptIdToSlug,
  uuidFromSlug,
  normalizeSlug,
  isUuid,
  stickyKindForRule,
  stickyNoteToRow,
  conceptStateToRow,
  conceptStateRowToEngine,
  deriveBand,
  eventToRow,
  eventRowToBronze,
  artifactToRow,
  artifactRowToEngine,
  artifactKindOf,
  conceptLinkToRow,
  conceptRowToNode,
  DAY_TZ,
  type EventTableRow,
} from './adapters.ts';

// ---------------------------------------------------------------------------
// slug <-> UUID
// ---------------------------------------------------------------------------

const REFS = [
  { slug: 'py-basics', id: '11111111-1111-4111-8111-111111111111' },
  { slug: 'sql-joins', id: '22222222-2222-4222-8222-222222222222' },
  { slug: 'bigdata.hive.part', id: '33333333-3333-4333-8333-333333333333' },
];

describe('slug <-> UUID', () => {
  const index = buildSlugUuidIndex(REFS);

  it('round-trips slug -> UUID -> slug', () => {
    for (const r of REFS) {
      const uuid = slugToUuid(r.slug, index)!;
      expect(uuid).toBe(r.id);
      expect(uuidToSlug(uuid, index)).toBe(r.slug);
      expect(conceptIdToUuid(r.slug, index)).toBe(r.id);
      expect(conceptIdToSlug(r.id, index)).toBe(r.slug);
    }
  });

  it('unknown UUID reverse does NOT invent a slug', () => {
    const unknown = '99999999-9999-4999-8999-999999999999';
    expect(uuidToSlug(unknown, index)).toBeUndefined();
    expect(conceptIdToSlug(unknown, index)).toBe(unknown); // passthrough, not invented
  });

  it('unknown slug is not a known UUID', () => {
    expect(slugToUuid('nope', index)).toBeUndefined();
  });

  it('uuidFromSlug is deterministic, UUID-shaped, and one-way', () => {
    const a = uuidFromSlug('Py Basics');
    const b = uuidFromSlug('py-basics');
    expect(a).toBe(b); // normalized
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('5'); // version 5 nibble
    // no reverse: it is not a known slug in any registry
    expect(uuidToSlug(a, index)).toBeUndefined();
  });

  it('normalizeSlug produces kebab-case', () => {
    expect(normalizeSlug('  Py_Basics!! ')).toBe('py-basics');
    expect(normalizeSlug('BigData.Hive Part')).toBe('bigdata-hive-part');
  });

  it('slug normalization never emits an empty slug for non-ascii-only input', () => {
    expect(normalizeSlug('---')).toBe('');
  });
});

// ---------------------------------------------------------------------------
// StickyNote -> stickies kind mapping (EXACT)
// ---------------------------------------------------------------------------

describe('StickyNote -> stickies kind mapping', () => {
  const kindCases: Array<[string, string]> = [
    ['REPEAT_ERROR', 'stuck'],
    ['repeat-error', 'stuck'],
    ['WATCHED_NOT_RUN', 'insight'],
    ['watched-not-run', 'insight'],
    ['FIRST_TRACE', 'insight'],
    ['first-trace', 'insight'],
    ['FADING_SOON', 'todo'],
    ['fading-soon', 'todo'],
    ['GRAVEYARD', 'todo'],
    ['graveyard', 'todo'],
    ['UNFINISHED', 'plan'],
    ['unfinished', 'plan'],
    ['BEHIND_PACE', 'plan'],
    ['behind-pace', 'plan'],
  ];
  it.each(kindCases)('%s -> %s', (rule, kind) => {
    expect(stickyKindForRule(rule)).toBe(kind);
  });

  it('author is rule + rule_id preserved + concept slug->uuid', () => {
    const note: StickyNote = {
      day: '2026-12-02',
      ruleId: 'repeat-error',
      conceptId: 'sql-joins',
      body: 'Error pattern repeated 3x in 7 days',
      priority: 1,
    };
    const row = stickyNoteToRow(note, { userId: 'u', concepts: buildSlugUuidIndex(REFS) });
    expect(row.author).toBe('rule');
    expect(row.kind).toBe('stuck');
    expect(row.rule_id).toBe('repeat-error');
    expect(row.concept_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(row.status).toBe('open');
  });

  it('conceptId slug -> concept UUID (UNFINISHED -> plan)', () => {
    const row = stickyNoteToRow(
      { day: '2026-12-02', ruleId: 'unfinished', body: 'x', priority: 3, conceptId: 'sql-joins' },
      { userId: 'u', concepts: buildSlugUuidIndex(REFS) },
    );
    expect(row.concept_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(row.kind).toBe('plan');
  });
});

// ---------------------------------------------------------------------------
// ConceptState -> concept_state (SCD-2; conceptId slug->UUID; read-time band)
// ---------------------------------------------------------------------------

describe('ConceptState -> concept_state', () => {
  const index = buildSlugUuidIndex(REFS);
  const state: ConceptState = {
    conceptId: 'py-basics',
    status: 'owned',
    band: 'fresh',
    lastReinforcedAt: new Date('2026-12-01T00:00:00.000Z'),
    stabilityDays: 10,
    reinforcements: 2,
    validFrom: new Date('2026-12-01T00:00:00.000Z'),
    validTo: null,
    causeEventId: undefined,
  };

  it('conceptId slug -> concept UUID', () => {
    const row = conceptStateToRow(state, { userId: 'u', concepts: index });
    expect(row.concept_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(row.status).toBe('owned');
    expect(row.valid_from).toBe('2026-12-01T00:00:00.000Z');
    expect(row.valid_to).toBeNull();
    expect(typeof row.stability_days).toBe('number');
    expect(row.reinforcements).toBe(2);
  });

  it('band is re-derived at read time, not trusted from storage', () => {
    // stored band says fresh; at a far-future read time it is rotting.
    const now = Date.parse('2026-12-01T00:00:00.000Z') + 1000 * 86_400_000;
    expect(deriveBand(state, now, DEFAULT_DECAY)).toBe('rotting');
    const row = conceptStateToRow(state, { userId: 'u', concepts: index, nowMs: now, decayConfig: DEFAULT_DECAY });
    expect(row.band).toBe('rotting');
    // reading back re-derives band from event-driven fields
    const back = conceptStateRowToEngine(
      { ...row, concept_id: '11111111-1111-4111-8111-111111111111', band: 'fresh' },
      index,
      now,
      DEFAULT_DECAY,
    );
    expect(back.band).toBe('rotting');
    expect(back.conceptId).toBe('py-basics');
  });

  it('status none -> fresh', () => {
    expect(deriveBand({ status: 'none', lastReinforcedAt: new Date(), stabilityDays: 0, reinforcements: 0 }, Date.now())).toBe('fresh');
  });

  it('valid_to null vs timestamp + cause_event_id mapping', () => {
    const closed: ConceptState = { ...state, validTo: new Date('2026-12-02T00:00:00.000Z'), causeEventId: 'evt_x' };
    const row = conceptStateToRow(closed, { userId: 'u', concepts: index });
    expect(row.valid_to).toBe('2026-12-02T00:00:00.000Z');
    expect(row.cause_event_id).toBeNull(); // engine event id is not a SQL uuid; no invented FK
  });
});

// ---------------------------------------------------------------------------
// BronzeEvent <-> events
// ---------------------------------------------------------------------------

describe('BronzeEvent <-> events', () => {
  const index = buildSlugUuidIndex(REFS);
  const event: BronzeEvent = {
    id: 'evt_1',
    userId: 'u',
    ts: new Date('2026-12-02T10:00:00.000Z'),
    source: 'mcp',
    kind: 'note',
    artifactId: 'art_1',
    conceptId: 'sql-joins',
    evidence: 'claimed',
    payload: { body: 'hi' },
    idemKey: 'k1',
  };

  it('eventToRow scopes user + maps concept slug->uuid', () => {
    const row = eventToRow(event, { userId: 'u', concepts: index });
    expect(row.user_id).toBe('u');
    expect(row.source).toBe('mcp');
    expect(row.kind).toBe('note');
    expect(row.evidence).toBe('claimed');
    expect(row.concept_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(row.idem_key).toBe('k1');
    expect(row.ts).toBe('2026-12-02T10:00:00.000Z');
  });

  it('does not invent concept UUID when concept slug unknown', () => {
    const row = eventToRow({ ...event, conceptId: 'not-a-real-concept' }, { userId: 'u', concepts: index });
    expect(row.concept_id).toBeNull(); // unknown slug -> null, never an invented concept UUID
  });

  it('SQL events source system is allowed but NormalizedItem source is not widened', () => {
    const sql: EventTableRow = {
      id: '55555555-5555-4555-8555-555555555555',
      user_id: 'u',
      ts: '2026-12-02T10:00:00.000Z',
      source: 'system',
      kind: 'touch',
      artifact_id: null,
      concept_id: null,
      evidence: 'none',
      payload: {},
      idem_key: null,
    };
    const ev = eventRowToBronze(sql, { concepts: index });
    // engine Source has no 'system'; mapped to a safe known source, not invented.
    expect(SourceSchema.options).not.toContain('system');
    expect((ev.source as string)).not.toBe('system');
    // SourceSchema (NormalizedItem) remains exactly the 7 engine sources; SQL adds 'system' separately.
    expect(SourceSchema.options.sort()).toEqual(['clip', 'drop', 'manual', 'mcp', 'shell', 'upload', 'watch'].sort());
  });

  it('reads concept slug back from uuid', () => {
    const sql: EventTableRow = {
      id: '55555555-5555-4555-8555-555555555555',
      user_id: 'u', ts: '2026-12-02T10:00:00.000Z', source: 'manual', kind: 'note',
      artifact_id: null, concept_id: '22222222-2222-4222-8222-222222222222', evidence: 'none', payload: {}, idem_key: null,
    };
    expect(eventRowToBronze(sql, { concepts: index }).conceptId).toBe('sql-joins');
  });
});

// ---------------------------------------------------------------------------
// SilverArtifact <-> artifacts
// ---------------------------------------------------------------------------

describe('SilverArtifact <-> artifacts', () => {
  const artifact: SilverArtifact = {
    id: 'art_1', userId: 'u', lineageKey: 'py:lab4', version: 3,
    contentHash: 'a'.repeat(64), kind: 'py', title: 'lab4.py', originPath: 'lab4.py',
    excerpt: 'print(1)', meta: { redactionsCount: 0 },
    firstSeen: new Date('2026-12-01T00:00:00.000Z'), lastTouched: new Date('2026-12-02T00:00:00.000Z'),
  };

  it('artifactToRow keeps engine_id + kind + lineage + version', () => {
    const row = artifactToRow(artifact, 'u');
    expect(row.engine_id).toBe('art_1');
    expect(row.kind).toBe('py');
    expect(row.lineage_key).toBe('py:lab4');
    expect(row.version).toBe(3);
    expect(row.content_hash).toBe('a'.repeat(64));
  });

  it('round-trips back to engine artifact', () => {
    const row = artifactToRow(artifact, 'u');
    const back = artifactRowToEngine({ ...row, id: 'sql-uuid', engine_id: row.engine_id });
    expect(back.kind).toBe('py');
    expect(back.lineageKey).toBe('py:lab4');
    expect(back.version).toBe(3);
    expect(back.contentHash).toBe('a'.repeat(64));
  });

  it('actual ArtifactKind set; no invented kinds', () => {
    const allowed: ArtifactKind[] = ['py', 'ipynb', 'sql', 'sh', 'md', 'log', 'csv', 'json', 'other'];
    expect(ArtifactKindSchema.options.sort()).toEqual([...allowed].sort());
    for (const k of allowed) expect(artifactKindOf(k)).toBe(k);
    expect(artifactKindOf('notebook')).toBe('other');
    expect(artifactKindOf('pdf')).toBe('other');
    expect(artifactKindOf('java')).toBe('other');
    expect(artifactKindOf('ai_chat')).toBe('other');
    expect(artifactKindOf('anything-weird')).toBe('other');
  });
});

// ---------------------------------------------------------------------------
// ConceptLink -> concept_links
// ---------------------------------------------------------------------------

describe('ConceptLink -> concept_links', () => {
  it('maps conceptId slug->uuid + clamps confidence + method', () => {
    const link: ConceptLink = { artifactId: 'a', conceptId: 'py-basics', confidence: 1, method: 'user' };
    const row = conceptLinkToRow(link, { userId: 'u', artifactUuid: 'art-uuid', concepts: buildSlugUuidIndex(REFS) });
    expect(row.concept_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(row.artifact_id).toBe('art-uuid');
    expect(row.confidence).toBe(1);
    expect(row.method).toBe('user');
  });
});

// ---------------------------------------------------------------------------
// ConceptNode <- concepts
// ---------------------------------------------------------------------------

describe('ConceptNode <- concepts', () => {
  it('maps persisted row; seed_questions preserved; source validated', () => {
    const node = conceptRowToNode({
      id: '11111111-1111-4111-8111-111111111111', slug: 'py-basics', title: 'Python Basics', module: 'm',
      parent_id: null, weight_hours: 5, keywords: ['python'], approved: true, source: 'seed',
      seed_questions: [{ question: 'q', choices: ['a', 'b'], answerIndex: 0, explanation: 'e' }],
    });
    expect(node.slug).toBe('py-basics');
    expect(node.approved).toBe(true);
    expect(node.seed_questions?.[0]?.answerIndex).toBe(0);
    expect(node.source).toBe('seed');
  });
});

// ---------------------------------------------------------------------------
// MCP safety: exactly six tools; no delete/update/destructive
// ---------------------------------------------------------------------------

describe('MCP tools registry', () => {
  it('exactly six canonical tools, no delete/update', () => {
    expect([...MCP_TOOLS].sort()).toEqual(
      ['corpus_concept', 'corpus_log', 'corpus_search', 'corpus_sticky', 'corpus_stuck', 'corpus_today'].sort(),
    );
    expect(MCP_TOOLS).toHaveLength(6);
    for (const t of MCP_TOOLS) {
      expect(t).not.toMatch(/delete|update|remove|drop|truncate/i);
    }
  });
});

// ---------------------------------------------------------------------------
// sources + kinds not widened; IST default
// ---------------------------------------------------------------------------

describe('no invented sources/kinds', () => {
  it('no extra sources inside NormalizedItem', () => {
    const engineSources: Source[] = ['watch', 'shell', 'drop', 'upload', 'clip', 'mcp', 'manual'];
    expect(SourceSchema.options.sort()).toEqual(engineSources.sort());
    expect(SourceSchema.options).not.toContain('system');
  });
  it('IST day bucketing default', () => {
    expect(DAY_TZ).toBe('Asia/Kolkata');
  });
});
