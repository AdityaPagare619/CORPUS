// @corpus/contracts — Zod schemas + inferred types for the CORPUS lakehouse.
// Zero runtime dependencies beyond zod; all entity types are inferred.
export * from './normalized-item.ts';
export * from './event.ts';
export * from './artifact.ts';
export * from './concept.ts';
export * from './state.ts';
export * from './sticky.ts';
export * from './mindmap.ts';
export * from './mcp.ts';

export const CONTRACTS_VERSION = '0.0.0' as const;
