// Runs every "test:*" script in package.json one after another and fails if any fails (used by CI and `npm test`).
import { readFileSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const scripts = Object.keys(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts).filter(s => s.startsWith('test:') && s !== 'test:all');
const failed = [];
for (const s of scripts) {
  const t = Date.now();
  const r = spawnSync('npm', ['run', '-s', s], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', shell: process.platform === 'win32' });
  const ok = r.status === 0;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${s} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  if (!ok) {
    failed.push(s);
    const lines = (r.stdout + r.stderr).split('\n').filter(l => l.trim());
    // The failing tests and their messages first (node:test prints "not ok"), then the end of the output.
    const key = lines.flatMap((l, i) => /^\s*not ok\b/.test(l) ? lines.slice(i, i + 8) : []).filter(l => !/^\s+(duration_ms|type|location|failureType|code):/.test(l));
    const tail = [...key.slice(0, 60), ...(key.length ? ['…'] : []), ...lines.slice(-15)].join('\n');
    console.log(tail);
    // On GitHub, show the failing group and its last lines as an annotation on the run page
    // (visible without opening the log) and in the run summary.
    if (process.env.GITHUB_ACTIONS) {
      const esc = (t) => t.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
      console.log(`::error title=Test group failed: ${s}::${esc(tail.slice(0, 3000))}`);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${s} failed\n\n\`\`\`\n${tail}\n\`\`\`\n\n`);
    }
  }
}
console.log(failed.length ? `\n${failed.length} of ${scripts.length} test groups failed: ${failed.join(', ')}` : `\nAll ${scripts.length} test groups passed.`);
process.exit(failed.length ? 1 : 0);
