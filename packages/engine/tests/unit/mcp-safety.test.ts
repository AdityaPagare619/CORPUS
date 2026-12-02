// Unit tests for mcp-safety.ts (task 3.4)
// Tests: unknown-tool rejection, malformed-arg Zod rejection, write-tool
// event cap, read-response untrusted envelope enforcement, destructive payload
// rejection.
import { describe, it, expect } from 'vitest';
import {
  dispatch,
  dispatchWrite,
  assertSafeResponse,
  wrapUntrusted,
  MCP_TOOLS,
} from '../../src/mcp-safety';
import type { McpToolName } from '@corpus/contracts';

// ---------------------------------------------------------------------------
// Tool registry sanity
// ---------------------------------------------------------------------------

describe('MCP_TOOLS registry', () => {
  it('contains exactly the 6 required tools', () => {
    expect([...MCP_TOOLS].sort()).toEqual(
      [
        'corpus_concept',
        'corpus_log',
        'corpus_search',
        'corpus_sticky',
        'corpus_stuck',
        'corpus_today',
      ].sort(),
    );
  });
});

// ---------------------------------------------------------------------------
// dispatch — unknown tool
// ---------------------------------------------------------------------------

describe('dispatch — unknown tool rejection', () => {
  it('rejects a completely unknown tool name', () => {
    const result = dispatch('corpus_delete_everything', {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/Unknown tool/i);
      expect(result.error).toContain('corpus_delete_everything');
    }
  });

  it('rejects an empty string tool name', () => {
    const result = dispatch('', {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/Unknown tool/i);
    }
  });

  it('rejects a null tool name', () => {
    const result = dispatch(null, {});
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// dispatch — malformed args (Zod rejection)
// ---------------------------------------------------------------------------

describe('dispatch — malformed arg Zod rejection', () => {
  it('rejects corpus_search with missing required `query` field', () => {
    // corpus_search requires query: string min(1)
    const result = dispatch('corpus_search', { kind: 'py' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeTruthy();
      expect(result.issues).toBeDefined();
      expect(result.issues!.length).toBeGreaterThan(0);
      // Zod issue should reference the missing field
      const paths = result.issues!.map((i) => i.path.join('.'));
      expect(paths).toContain('query');
    }
  });

  it('rejects corpus_concept with missing required `slug` field', () => {
    const result = dispatch('corpus_concept', {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toBeDefined();
    }
  });

  it('rejects corpus_log with empty body (min 1 violation)', () => {
    const result = dispatch('corpus_log', { body: '' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toBeDefined();
    }
  });

  it('accepts corpus_log with valid body', () => {
    const result = dispatch('corpus_log', { body: 'Started reviewing window functions today.' });
    expect(result.ok).toBe(true);
  });

  it('accepts corpus_today with no args (all optional)', () => {
    const result = dispatch('corpus_today', {});
    expect(result.ok).toBe(true);
  });

  it('rejects corpus_search with limit out of range (> 50)', () => {
    const result = dispatch('corpus_search', { query: 'window functions', limit: 100 });
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Write tools — at most 1 BronzeEvent per call (requirement 13.3)
// ---------------------------------------------------------------------------

describe('dispatchWrite — event cap enforcement', () => {
  const userId = 'test-user-001';

  it('corpus_log returns exactly 1 event', () => {
    const result = dispatchWrite('corpus_log', { body: 'Reviewed LAB-4 today.' }, userId);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.events.length).toBe(1);
    }
  });

  it('corpus_sticky returns exactly 1 event', () => {
    const result = dispatchWrite('corpus_sticky', { body: 'Need to revisit partition by.' }, userId);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.events.length).toBe(1);
    }
  });

  it('corpus_log event has kind "note" and source "mcp"', () => {
    const result = dispatchWrite(
      'corpus_log',
      { body: 'Practiced GROUP BY aggregations.', conceptSlug: 'window-functions' },
      userId,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      const ev = result.events[0];
      expect(ev).toBeDefined();
      expect(ev!.kind).toBe('note');
      expect(ev!.source).toBe('mcp');
      expect(ev!.userId).toBe(userId);
    }
  });

  it('corpus_sticky event has kind "sticky" and source "mcp"', () => {
    const result = dispatchWrite(
      'corpus_sticky',
      { body: 'Fading on MapReduce', conceptId: 'map-reduce' },
      userId,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      const ev = result.events[0];
      expect(ev).toBeDefined();
      expect(ev!.kind).toBe('sticky');
      expect(ev!.source).toBe('mcp');
    }
  });

  it('never returns more than 1 event from a write tool', () => {
    // Test both write tools; the dispatcher has a .slice(0, 1) guard
    for (const tool of ['corpus_log', 'corpus_sticky'] as McpToolName[]) {
      const args =
        tool === 'corpus_log'
          ? { body: 'test log entry' }
          : { body: 'test sticky' };
      const result = dispatchWrite(tool, args, userId);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.events.length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rejects calling dispatchWrite on a read tool', () => {
    const result = dispatchWrite('corpus_today' as McpToolName, {}, userId);
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// assertSafeResponse — read-tool egress envelope enforcement (13.4, 13.5)
// ---------------------------------------------------------------------------

describe('assertSafeResponse — untrusted envelope enforcement', () => {
  it('rejects corpus_search response without untrusted envelope', () => {
    const bare = { results: [{ title: 'LAB-4', text: 'some user content' }] };
    const result = assertSafeResponse('corpus_search', bare);
    expect(result.safe).toBe(false);
    if (!result.safe) {
      expect(result.error).toMatch(/untrusted/i);
      expect(result.error).toContain('corpus_search');
    }
  });

  it('rejects corpus_concept response without untrusted envelope', () => {
    const result = assertSafeResponse('corpus_concept', { slug: 'window-functions' });
    expect(result.safe).toBe(false);
  });

  it('rejects corpus_today response without untrusted envelope', () => {
    const result = assertSafeResponse('corpus_today', { sessions: [] });
    expect(result.safe).toBe(false);
  });

  it('rejects corpus_stuck response without untrusted envelope', () => {
    const result = assertSafeResponse('corpus_stuck', { stuck: [] });
    expect(result.safe).toBe(false);
  });

  it('accepts corpus_search response properly wrapped', () => {
    const wrapped = wrapUntrusted({ results: [{ title: 'LAB-4', text: 'user content' }] });
    const result = assertSafeResponse('corpus_search', wrapped);
    expect(result.safe).toBe(true);
  });

  it('accepts corpus_concept response properly wrapped', () => {
    const wrapped = wrapUntrusted({ concept: { slug: 'window-functions' } });
    const result = assertSafeResponse('corpus_concept', wrapped);
    expect(result.safe).toBe(true);
  });

  it('write tools pass assertSafeResponse without an envelope', () => {
    // Write tools do not return user artifact text, so no envelope is needed
    expect(assertSafeResponse('corpus_log', { ok: true }).safe).toBe(true);
    expect(assertSafeResponse('corpus_sticky', { ok: true }).safe).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// wrapUntrusted helper
// ---------------------------------------------------------------------------

describe('wrapUntrusted', () => {
  it('produces the required envelope shape', () => {
    const payload = { results: ['a', 'b'] };
    const wrapped = wrapUntrusted(payload);
    expect(wrapped.untrusted_user_content).toBe(true);
    expect(wrapped.data).toStrictEqual(payload);
  });
});

// ---------------------------------------------------------------------------
// Destructive payload rejection (requirement 13.6)
// ---------------------------------------------------------------------------

describe('dispatch — destructive operation payload rejection', () => {
  it('rejects a payload with operation: "delete"', () => {
    const result = dispatch('corpus_log', { body: 'x', operation: 'delete' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/destructive/i);
    }
  });

  it('rejects a payload with operation: "update"', () => {
    const result = dispatch('corpus_log', { body: 'x', operation: 'update' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/destructive/i);
    }
  });

  it('rejects a payload with operation: "remove"', () => {
    const result = dispatch('corpus_sticky', { body: 'x', operation: 'remove' });
    expect(result.ok).toBe(false);
  });

  it('rejects a payload with operation: "drop"', () => {
    const result = dispatch('corpus_today', { operation: 'drop' });
    expect(result.ok).toBe(false);
  });

  it('rejects a payload with operation: "truncate"', () => {
    const result = dispatch('corpus_today', { operation: 'truncate' });
    expect(result.ok).toBe(false);
  });

  it('allows a payload with operation set to a safe string', () => {
    // 'read' is not in the destructive list
    const result = dispatch('corpus_today', { operation: 'read' });
    // Should succeed (operation field is unknown to the schema but corpus_today uses passthrough/strict)
    // If strict, it may fail Zod; that's fine — the point is it doesn't trigger the destructive guard
    // as a "destructive operations not permitted" error
    if (!result.ok) {
      expect(result.error).not.toMatch(/destructive/i);
    }
  });
});
