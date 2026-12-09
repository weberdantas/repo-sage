# Evals

Measurements that say whether a change made repo-sage better or worse. They cover **retrieval**, checked on every pull request, and the **answers**, run by hand.

## The dataset

[`evals/questions.json`](../evals/questions.json) holds 30 questions about this project, in English and Portuguese:

| Category | Questions | What it asks for |
|---|---|---|
| `exact` | 5 | Something named in the question |
| `concept` | 14 | A behavior described in other words |
| `multi` | 4 | Several pieces that live in different places |
| `docs` | 3 | Something written in the documentation or configuration |
| `unanswerable` | 4 | Something the project doesn't do (not used for retrieval) |

- The questions are about a **frozen copy**: the files of tag `v0.3.0`. Expected lines stay valid while the code changes, and the dataset with the answers is never part of what gets searched.
- Evidence is written as `path :: text on that line`. Each entry is something the answer needs; any of its places provides it. A place counts if reading it answers that part, whether it is code, a comment or documentation.
- 10 questions are marked `holdout`. Their individual results are not looked at while tuning retrieval, to catch changes that only fit the other 20.

## Retrieval

```bash
npm run eval:retrieval
```

It needs no API key. It indexes a fresh copy of the corpus and runs each question through the same search the agent uses, taking the top 5 passages. It needs the git tag (`git fetch --tags`) and the embedding model (`npm run index -- .` downloads it); `--text-only` runs without the model. A search that falls back to another mode stops the run instead of being scored.

| Metric | Meaning |
|---|---|
| recall@5 | Share of the needed evidence found in the 5 passages |
| files | The same, counting any passage of the right file |
| MRR | 1 / position of the first useful passage, averaged |

### In CI

Every pull request runs the eval and fails if search got worse than [`evals/baseline.json`](../evals/baseline.json):

```bash
npm run eval:retrieval -- --check
```

- Any drop in recall@5 fails, in either search. MRR may drop by up to 0.02, about one passage moving down one position in the top 5.
- A change that makes the numbers worse on purpose, or better, records the new ones with `npm run eval:retrieval -- --update-baseline`. The diff of that file is where the review sees it.
- The comparison is of totals, holdout included, so no individual holdout result is shown.
- CI downloads the embedding model once and caches it.

### Baseline (corpus v0.3.0)

26 questions with evidence:

| Search | recall@5 | files | MRR |
|---|---|---|---|
| By words only | 64.7% | 71.8% | 0.529 |
| Hybrid (words + meaning) | **86.5%** | 96.2% | 0.644 |

| Hybrid, by category | recall@5 | files |
|---|---|---|
| `exact` | 100% | 100% |
| `docs` | 100% | 100% |
| `multi` | 62.5% | 100% |
| `concept` | 85.7% | 92.9% |

Reading it:

- Questions that need **several places** are now the weak point.
- Part of the misses find the right file but another passage, often the comment at the top of it.
- With 26 questions, one question is worth about 4 points: small differences mean little.

The dataset was written with an AI assistant from the code itself, so it is likely easier than questions from someone who doesn't know the project. After a first run, the evidence of all questions was widened to accept documentation and header comments that also answer them.

### Ranking changes

**Leaving out words that say nothing** ("the", "how", "como", "os") from the search by words. The questions are often in Portuguese and the code is in English, so a Portuguese article is rare in the index and BM25 took it for an important word. It matched unrelated test fixtures, and the fusion then pushed down what the search by meaning had found first.

| Hybrid search | Development (17) | Holdout (9) | All (26) |
|---|---|---|---|
| recall@5 before | 67.6% | 77.8% | 71.2% |
| recall@5 after | **83.3%** | **92.6%** | **86.5%** |
| MRR before | 0.575 | 0.578 | 0.576 |
| MRR after | 0.697 | 0.544 | 0.644 |

The change was chosen on the development questions and the holdout was run once, afterwards. The gain in recall holds there; the first useful passage comes slightly later in the holdout, by less than one question's worth.

It is not free: one development question that needs three places lost one of them, and by words only the development recall went from 55.9% to 52.0% (MRR rose from 0.355 to 0.475).

Tried and **not** kept, because each added about 2 points of recall on the development questions, less than one question: weighting the ranking by meaning above the one by words, and ranking test files lower. The result is also sensitive to the list itself: without "os", the development recall is 77.5% instead of 83.3%.

## Answers

The agent answers the same questions about the same frozen copy, and each answer is checked twice:

- **By code:** whether the cited files and lines exist.
- **By a judge model** (Claude Opus 5.5): `correct`, whether the answer agrees with the reference points of the dataset, and `supported`, whether the cited lines back what it claims.

`supported` is strict about what counts as evidence:

- Each claim that answers the question (the reference points say which) must be shown by the cited lines, in code, configuration or a test.
- A code comment or documentation that describes the code is not evidence of what it does. Documentation counts for what it says itself, such as how to install the project.
- A side detail without a citation doesn't matter; a cited line that contradicts any detail does.
- Saying that something doesn't exist needs no citation.

These commands call the API and cost money, so they run by hand and not in CI. They need `ANTHROPIC_API_KEY` in `.env` and the embedding model.

```bash
npm run eval:answers -- ask --only "exact-secret-check,concept-start-server,multi-run-limits"
npm run eval:answers -- ask --all      # the questions not answered yet
npm run eval:answers -- review         # writes the file a person grades
npm run eval:answers -- calibrate      # compares the judge with those grades
npm run eval:answers -- judge          # grades every answer
```

- `ask` saves each answer as it arrives and doesn't ask it twice. It stops starting questions after about US$1 (`--max-usd`), and each question has the agent's own limit of US$0.50.
- A search that fails or falls back to words stops the run, so a broken setup is not scored as a bad answer.
- `--agent langgraph` asks, reviews or judges [the LangGraph agent](langgraph.md) instead (it needs [uv](https://docs.astral.sh/uv/)). Both agents go through the same checks and the same judge.
- `--run <name>` keeps a round apart, in `.data/evals/<name>/`, so that earlier answers are not reused.
- `judge` also reports what the round took: cost, turns, time per question and tokens.

### Trusting the judge

A judge is only useful if it says what a person would. `review` writes the 20 development answers to `.data/evals/review.md`, without any verdict; a person writes `s` or `n` for each criterion, and `calibrate` grades the same answers and reports the agreement, counting separately the answers the person rejected. The target is 90%; below it, the judge's instructions or model change. The result is kept in `evals/calibration.json`.

Most answers are good, so a judge that approves everything would agree often. `calibrate` therefore also grades the answers of [`evals/controls.json`](../evals/controls.json), broken on purpose: some carry the lines cited by another answer, others have one claim rewritten to be false. The judge has to reject them. The changes are written against the saved answers, so new answers need new controls.

### Calibration

19 development answers graded by a person, and the 9 broken ones:

| Judge | `correct` agreement | `supported` agreement | Broken rejected (`correct`) | Broken rejected (`supported`) | Cost per calibration |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | 19/19 | 18/19 | 4/5 | 9/9 | about US$0.01 |
| **Claude Opus 5.5** | **19/19** | **18/19** | **5/5** | **9/9** | about US$0.38 |

Opus is the judge. Haiku accepted as correct an answer that contradicted itself about the very thing asked. `evals/calibration.json` holds the Opus run.

How much to trust these numbers:

- **They are optimistic.** The instructions were changed several times while looking at these same answers. The first round, with Haiku and no written rule for `supported`, agreed on 17/18 `correct` and 10/18 `supported`; the strict rule was then written and the person graded `supported` again.
- **The person rejected none of the 19 answers** under that rule, so agreement only shows the judge doesn't reject good ones. Whether it catches bad ones rests on the broken answers, which are few and written by the same author as the instructions.
- Each result is a single run, and a judge's verdicts can differ between runs.

### Results (corpus v0.3.0)

30 questions answered by Claude Sonnet 5.5 and graded by Claude Opus 5.5:

| Questions | `correct` | `supported` |
|---|---|---|
| All | **30/30** | **26/30** |
| Development | 20/20 | 18/20 |
| Holdout | 10/10 | 8/10 |

| By category | `correct` | `supported` |
|---|---|---|
| `exact` | 5/5 | 4/5 |
| `concept` | 14/14 | 11/14 |
| `multi` | 4/4 | 4/4 |
| `docs` | 3/3 | 3/3 |
| `unanswerable` | 4/4 | 4/4 |

None of the 229 citations points to a file or line that doesn't exist. Answering cost about US$0.60 (US$0.02 per question) and judging about US$0.42.

Reading it:

- **`correct` has no room left to measure improvement.** The questions are too easy for this agent, or the reference points too lenient: it can tell that a change broke the answers, not that one made them better.
- The answers are all correct although, when they were produced, one search with the question found 71% of the evidence (recall@5): the agent writes its own queries, searches again and reads files. A better ranking would more likely show up in turns and cost than in `correct`. Asked again after the ranking change, the same agent took 3.6 turns and US$0.59, against 3.7 and US$0.60: no difference that single runs can show.
- The two development answers rejected as unsupported: one gave the line limit of `read_snippet` from the tool's own description, without looking at the code or citing anything; the other explained an option with only a code comment as evidence.
