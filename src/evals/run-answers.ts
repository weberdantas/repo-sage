/**
 * Command line of the answer eval. `ask`, `judge` and `calibrate` call the API
 * and cost money; `review` does not.
 *
 *   npm run eval:answers -- ask --only exact-secret-file,concept-start-server
 *   npm run eval:answers -- ask --limit 5      the next 5 unanswered questions
 *   npm run eval:answers -- ask --all          every unanswered question
 *   npm run eval:answers -- review             writes the file a person grades
 *   npm run eval:answers -- calibrate          compares the judge with that file
 *   npm run eval:answers -- judge              grades every answer
 *
 * --max-usd N  stop asking once this much was spent (default 1)
 *
 * Outputs go to .data/evals/ (git-ignored); calibrate also writes
 * evals/calibration.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { assertApiKey, getModel } from "../config.js";
import { createLocalEmbedder } from "../rag/local-embedder.js";
import { evaluateAnswers, selectQuestions, type AnswerRecord } from "./answers.js";
import { breakAnswers } from "./controls.js";
import { parseDataset, type Dataset } from "./dataset.js";
import { DEFAULT_JUDGE_MODEL, judgeAnswer } from "./judge.js";
import { agreement, CRITERIA, parseReview, renderReview } from "./review.js";

const root = new URL("../../", import.meta.url);
const OUTPUT_DIR = new URL(".data/evals/", root);
const ANSWERS = new URL("answers.json", OUTPUT_DIR);
const REVIEW = new URL("review.md", OUTPUT_DIR);
const JUDGED = new URL("judged.json", OUTPUT_DIR);
const CALIBRATION = new URL("evals/calibration.json", root);
const CONTROLS = new URL("evals/controls.json", root);

interface Answers {
  corpus: string;
  model: string;
  records: AnswerRecord[];
}

const save = (file: URL, value: unknown) => {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

function loadAnswers(): Answers {
  if (!existsSync(ANSWERS)) throw new Error("there are no answers yet: run the ask command first");
  return JSON.parse(readFileSync(ANSWERS, "utf8")) as Answers;
}

async function ask(dataset: Dataset, values: { only?: string; limit?: string; all?: boolean; "max-usd": string }) {
  const chosen = [values.only, values.limit, values.all].filter((v) => v !== undefined).length;
  // No default: asking costs money, so how much to ask is always written out.
  if (chosen !== 1) throw new Error("say what to ask: --only id,id  or  --limit N  or  --all");
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  const maxUsd = Number(values["max-usd"]);
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Error("--limit takes a number");
  if (!(maxUsd > 0)) throw new Error("--max-usd takes a number");
  assertApiKey();

  const model = getModel();
  const answers = existsSync(ANSWERS) ? loadAnswers() : { corpus: dataset.corpus, model, records: [] };
  if (answers.corpus !== dataset.corpus || answers.model !== model) {
    throw new Error(
      `the saved answers are from ${answers.model} on ${answers.corpus}; move ${fileURLToPath(ANSWERS)} away first`,
    );
  }
  const questions = selectQuestions(dataset, new Set(answers.records.map((r) => r.id)), {
    only: values.only?.split(","),
    limit,
  });
  if (questions.length === 0) return console.log("Every question already has an answer.");

  console.log(`Asking ${questions.length} questions to ${model}, up to about US$${maxUsd}.`);
  let spent = 0;
  let asked = 0;
  await evaluateAnswers(fileURLToPath(root), dataset.corpus, {
    questions,
    embedder: createLocalEmbedder(),
    maxUsd,
    onAnswer(record) {
      answers.records = [...answers.records.filter((r) => r.id !== record.id), record];
      save(ANSWERS, answers);
      spent += record.costUsd;
      asked += 1;
      const wrong = record.citations.filter((c) => c.problem).length;
      console.log(
        `  ${record.id.padEnd(28)} US$${record.costUsd.toFixed(4)}  ${record.turns} turns  ` +
          (record.failure ?? `${record.citations.length} citations, ${wrong} wrong`),
      );
    },
  });
  console.log(`Spent about US$${spent.toFixed(4)} on ${asked} questions (US$${(spent / asked).toFixed(4)} each).`);
  if (asked < questions.length) console.log(`Stopped at --max-usd: ${questions.length - asked} not asked.`);
}

function review(dataset: Dataset): void {
  const answers = loadAnswers();
  if (existsSync(REVIEW) && parseReview(readFileSync(REVIEW, "utf8"), answers.records).size > 0) {
    throw new Error(`${fileURLToPath(REVIEW)} already has labels; move it away to write a new one`);
  }
  // Development questions only: the holdout answers stay unread.
  const records = answers.records.filter((r) => r.split === "dev");
  const references = new Map(dataset.questions.map((q) => [q.id, q.answer]));
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(REVIEW, renderReview(records, references));
  console.log(`${records.length} answers to grade in ${fileURLToPath(REVIEW)}`);
}

async function grade(dataset: Dataset, records: AnswerRecord[]) {
  assertApiKey();
  const client = new Anthropic();
  const model = process.env.JUDGE_MODEL?.trim() || DEFAULT_JUDGE_MODEL;
  const graded = [];
  let costUsd = 0;
  for (const record of records) {
    const reference = dataset.questions.find((q) => q.id === record.id)!.answer;
    const verdict = await judgeAnswer(client, model, record, reference);
    costUsd += verdict.costUsd;
    graded.push({ record, verdict });
  }
  console.log(`Judge ${model}: ${graded.length} answers, about US$${costUsd.toFixed(4)}.`);
  return { model, graded };
}

async function calibrate(dataset: Dataset): Promise<void> {
  const answers = loadAnswers();
  if (!existsSync(REVIEW)) throw new Error("there is no review file yet: run the review command first");
  const labels = parseReview(readFileSync(REVIEW, "utf8"), answers.records);
  if (labels.size === 0) throw new Error(`nothing is graded yet in ${fileURLToPath(REVIEW)}`);

  // Built before any paid call, so a control that no longer fits fails for free.
  const controls = breakAnswers(readFileSync(CONTROLS, "utf8"), answers.records);

  const { model, graded } = await grade(dataset, answers.records.filter((r) => labels.has(r.id)));
  const pairs = graded.map(({ record, verdict }) => ({ record, judge: verdict, human: labels.get(record.id)! }));

  const summary = agreement(pairs);
  for (const { criterion, labeled, agreed, rejected, rejectedToo } of summary) {
    const share = labeled === 0 ? "-" : `${Math.round((agreed / labeled) * 100)}%`;
    console.log(
      `  ${criterion.padEnd(10)} agreed on ${agreed}/${labeled} (${share}); ` +
        `of ${rejected} you rejected, the judge rejected ${rejectedToo}`,
    );
  }
  for (const { record, judge, human } of pairs) {
    for (const criterion of CRITERIA) {
      if (human[criterion] === undefined || human[criterion] === judge[criterion]) continue;
      console.log(`\n  ${record.id}: ${criterion} — you ${human[criterion]}, judge ${judge[criterion]}`);
      console.log(`    ${judge.reasoning}`);
    }
  }

  console.log("\nAnswers broken on purpose:");
  const broken = (await grade(dataset, controls.map((c) => c.record))).graded.map(({ verdict }, i) => ({
    ...controls[i]!,
    judge: verdict,
  }));
  const caught = agreement(broken.map(({ expected, judge }) => ({ human: expected, judge })));
  for (const { criterion, rejected, rejectedToo } of caught) {
    console.log(`  ${criterion.padEnd(10)} the judge rejected ${rejectedToo}/${rejected}`);
  }
  for (const { record, kind, expected, judge } of broken) {
    for (const criterion of CRITERIA) {
      if (expected[criterion] !== false || !judge[criterion]) continue;
      console.log(`\n  ${record.id} (${kind}): the judge accepted ${criterion}`);
      console.log(`    ${judge.reasoning}`);
    }
  }

  save(CALIBRATION, {
    judge: model,
    agentModel: answers.model,
    corpus: answers.corpus,
    agreement: summary,
    answers: pairs.map(({ record, judge, human }) => ({
      id: record.id,
      answer: record.answer,
      cited: record.cited,
      human,
      judge: { correct: judge.correct, supported: judge.supported, reasoning: judge.reasoning },
    })),
    // The changes themselves are in controls.json.
    controls: broken.map(({ record, kind, expected, judge }) => ({
      id: record.id,
      kind,
      expected,
      judge: { correct: judge.correct, supported: judge.supported, reasoning: judge.reasoning },
    })),
  });
}

async function judge(dataset: Dataset): Promise<void> {
  const answers = loadAnswers();
  const { model, graded } = await grade(dataset, answers.records);
  save(JUDGED, { judge: model, agentModel: answers.model, corpus: answers.corpus, graded });

  const share = (list: typeof graded, test: (g: (typeof graded)[number]) => boolean) =>
    `${String(list.filter(test).length).padStart(2)}/${list.length}`;
  const groups = [
    ["all", graded] as const,
    ...Map.groupBy(graded, (g) => g.record.split),
    ...Map.groupBy(graded, (g) => g.record.category),
  ];
  for (const [name, list] of groups) {
    console.log(
      `  ${name.padEnd(13)} correct ${share(list, (g) => g.verdict.correct)}   ` +
        `supported ${share(list, (g) => g.verdict.supported)}`,
    );
  }
  const citations = answers.records.flatMap((r) => r.citations);
  console.log(`  Citations: ${citations.filter((c) => c.problem).length} of ${citations.length} point nowhere.`);
  const cost = answers.records.reduce((sum, r) => sum + r.costUsd, 0);
  console.log(`  The answers cost about US$${cost.toFixed(4)}. Details: ${fileURLToPath(JUDGED)}`);
}

async function main(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      only: { type: "string" },
      limit: { type: "string" },
      all: { type: "boolean" },
      "max-usd": { type: "string", default: "1" },
    },
  });
  const dataset = parseDataset(readFileSync(new URL("evals/questions.json", root), "utf8"));
  const [command, ...rest] = positionals;
  if (rest.length > 0) throw new Error(`unexpected ${rest.join(" ")}`);
  if (command === "ask") return ask(dataset, values);
  if (command === "review") return review(dataset);
  if (command === "calibrate") return calibrate(dataset);
  if (command === "judge") return judge(dataset);
  throw new Error("use: ask, review, calibrate or judge");
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
