#!/usr/bin/env node
// corpus CLI entry. Runs the esbuild bundle; `npm run build` produces dist/corpus.mjs.
import { runCli } from '../dist/corpus.mjs';

const code = await runCli(process.argv.slice(2));
process.exitCode = code;
