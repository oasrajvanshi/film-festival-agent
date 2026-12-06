// npm run eval            → offline (no model)
// npm run eval -- --llm   → uses Groq or Ollama if GROQ_API_KEY or OLLAMA_API_KEY is set
import { runAll } from '../src/eval/scenarios';
import { evalRandomFestivals } from '../src/eval/fuzz';
import { evalSundanceSheet } from '../src/eval/sundance';
import { llmFromEnv } from '../src/llm';

const useLlm = process.argv.includes('--llm');
const llm = useLlm ? llmFromEnv() : null;
if (useLlm && !llm) console.log('No GROQ_API_KEY or OLLAMA_API_KEY set; running offline.\n');

const sheet = await evalSundanceSheet();
const suites = [...await runAll(llm), evalRandomFestivals(50), sheet];
let allPass = true;
for (const s of suites) {
  const ok = s.passed === s.total;
  allPass &&= ok;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${s.suite}: ${s.passed}/${s.total}  (pass mark: ${s.passMark})`);
  for (const c of s.cases) console.log(`   ${c.passed ? '✓' : '✗'} ${c.name} — ${c.detail}`);
  console.log();
}
const k = sheet.score;
console.log(`Sundance sheet score: problems found ${k.found}/${k.planted} · repeat flags ${k.extra} · false alarms ${k.falseAlarms} · people told right ${k.right} · missed ${k.missed} · wrong person ${k.wrong} · flags left open after a fix ${k.stillOpen}`);
process.exit(allPass ? 0 : 1);
