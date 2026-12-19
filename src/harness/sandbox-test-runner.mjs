import { pathToFileURL } from 'node:url';
import path from 'node:path';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('No test files were provided.');
  process.exit(1);
}

for (const file of files) {
  const absolute = path.resolve(process.cwd(), file);
  await import(pathToFileURL(absolute).href);
}
