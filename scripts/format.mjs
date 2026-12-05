import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { formatFiles } from '../eslint.format.config.mjs';

const [mode, ...rest] = process.argv.slice(2);
if (rest.length > 0 || (mode !== '--fix' && mode !== '--check')) {
  throw new Error('Use npm run format or npm run format:check.');
}
const fix = mode === '--fix';
const eslint = new ESLint({
  overrideConfigFile: fileURLToPath(new URL('../eslint.format.config.mjs', import.meta.url)),
  errorOnUnmatchedPattern: false,
  fix,
});
const results = await eslint.lintFiles(formatFiles);
if (fix) await ESLint.outputFixes(results);
const formatter = await eslint.loadFormatter('stylish');
const report = await formatter.format(results);
if (report) process.stderr.write(report);
if (results.some(({ errorCount, warningCount }) => errorCount || warningCount)) process.exitCode = 1;
