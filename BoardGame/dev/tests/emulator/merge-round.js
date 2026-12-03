// BoardGame/dev/tests/emulator/merge-round.js
// Combines the results of several partial (--only=) emulator runs that were
// spread over port slots into one reports/round-NN.md, as if they had been a
// single full run. Usage (from BoardGame/):
//   node dev/tests/emulator/merge-round.js --from=../reports/latest-slot1.json,../reports/latest-slot2.json [--label="text"]
// Scenarios are ordered as in suite-inner.js; a scenario present in two files
// is an error (the same scenario must not run in two slots at once).
const path = require('path');
const fs = require('fs');
const { writeRoundFile, renderRoundReport, SCENARIOS } = require('./suite-inner');

const REPORTS_DIR = path.resolve(__dirname, '..', '..', '..', '..', 'reports');

function mergeResults(fileContents) {
  const byName = new Map();
  for (const text of fileContents) {
    const { results } = JSON.parse(text);
    for (const r of results) {
      if (byName.has(r.name)) throw new Error(`scenario ${r.name} appears twice`);
      byName.set(r.name, r);
    }
  }
  const order = SCENARIOS.map(s => s.name);
  return [...byName.values()].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

function main() {
  const args = Object.fromEntries(process.argv.slice(2).map(a => { const m = /^--([^=]+)=(.*)$/.exec(a); return m ? [m[1], m[2]] : [a, true]; }));
  if (!args.from) { console.error('usage: merge-round.js --from=a.json,b.json [--label=text]'); process.exit(2); }
  const files = String(args.from).split(',').map(f => path.resolve(process.cwd(), f));
  const results = mergeResults(files.map(f => fs.readFileSync(f, 'utf8')));
  const missing = SCENARIOS.filter(s => !s.optional && !results.find(r => r.name === s.name)).map(s => s.name);
  const label = [args.label, missing.length ? `missing: ${missing.join(', ')}` : ''].filter(Boolean).join('; ');
  const w = writeRoundFile(REPORTS_DIR, n => renderRoundReport(n, new Date(), results, label));
  console.log(`[merge] wrote ${w.file} (${results.length} scenarios${missing.length ? ', missing ' + missing.join(', ') : ''})`);
}

if (require.main === module) main();
module.exports = { mergeResults };
