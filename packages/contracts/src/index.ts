// @corpus/contracts — Zod schemas + inferred types for the CORPUS lakehouse.
// Zero runtime dependencies beyond zod; all entity types are inferred.
export * from './normalized-item';
export * from './event';
export * from './artifact';
export * from './concept';
export * from './state';
export * from './sticky';
export * from './mindmap';
export * from './mcp';

export const CONTRACTS_VERSION = '0.0.0' as const;
