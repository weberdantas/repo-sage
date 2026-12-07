# Evals

Measurements that say whether a change made repo-sage better or worse. So far they cover **retrieval**; judging the answers comes next.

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

## In CI

Every pull request runs the eval and fails if search got worse than [`evals/baseline.json`](../evals/baseline.json):

```bash
npm run eval:retrieval -- --check
```

- Any drop in recall@5 fails, in either search. MRR may drop by up to 0.02, about one passage moving down one position in the top 5.
- A change that makes the numbers worse on purpose, or better, records the new ones with `npm run eval:retrieval -- --update-baseline`. The diff of that file is where the review sees it.
- The comparison is of totals, holdout included, so no individual holdout result is shown.
- CI downloads the embedding model once and caches it.

## Baseline (v0.3.0)

26 questions with evidence:

| Search | recall@5 | files | MRR |
|---|---|---|---|
| By words only | 59.6% | 69.2% | 0.405 |
| Hybrid (words + meaning) | **71.2%** | 80.8% | 0.576 |

| Hybrid, by category | recall@5 | files |
|---|---|---|
| `exact` | 100% | 100% |
| `docs` | 100% | 100% |
| `multi` | 62.5% | 75.0% |
| `concept` | 57.1% | 71.4% |

Reading it:

- Questions that **describe** a behavior are the weak point.
- Part of the misses find the right file but another passage, often the comment at the top of it.
- With 26 questions, one question is worth about 4 points: small differences mean little.

The dataset was written with an AI assistant from the code itself, so it is likely easier than questions from someone who doesn't know the project. After a first run, the evidence of all questions was widened to accept documentation and header comments that also answer them.
