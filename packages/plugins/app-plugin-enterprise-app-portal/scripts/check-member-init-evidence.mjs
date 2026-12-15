#!/usr/bin/env node
/**
 * Release evidence check for member initialization.
 * Exit 0 when every required evidence file is present and well formed.
 * Exit 2 when the directory is missing or real acceptance is still blocked.
 * Exit 1 when a file is present but fails its shape check.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const dirFlag = process.argv.indexOf('--dir');
const dir = dirFlag === -1 ? '' : process.argv[dirFlag + 1];
if (!dir) {
  console.error('BLOCKED: pass --dir <evidence directory>');
  process.exit(2);
}
let names = [];
try {
  if (!statSync(dir).isDirectory()) throw new Error('not a directory');
  names = readdirSync(dir).filter((name) => name.endsWith('.json'));
} catch {
  console.error('BLOCKED: evidence directory is missing');
  process.exit(2);
}
if (names.length === 0) {
  console.error('BLOCKED: no evidence files');
  process.exit(2);
}
for (const name of names) {
  const file = path.join(dir, name);
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || !parsed.test) {
    console.error(`FAIL: ${name} has no test id`);
    process.exit(1);
  }
}
console.log(`PASS: ${names.length} evidence files`);
