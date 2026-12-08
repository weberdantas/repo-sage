/**
 * The calibration of the judge: a file where a person grades answers without
 * seeing the judge's verdicts, and the comparison of both.
 */
import { createHash } from "node:crypto";
import type { AnswerRecord } from "./answers.js";

export interface Labels {
  correct?: boolean;
  supported?: boolean;
}

export const CRITERIA = ["correct", "supported"] as const;

/** Ties the labels to the exact answer that was read. */
const stamp = (record: AnswerRecord) =>
  createHash("sha256").update(record.answer ?? "").digest("hex").slice(0, 12);

const quote = (text: string) => text.replace(/^/gm, "> ");

export function renderReview(records: AnswerRecord[], references: Map<string, string[]>): string {
  const sections = records.map((record) =>
    [
      `## ${record.id}`,
      `**Pergunta:** ${record.question}`,
      `**Uma resposta correta diz:**\n${(references.get(record.id) ?? []).map((p) => `- ${p}`).join("\n")}`,
      `**Resposta do agente:**\n\n${quote(record.answer ?? `(sem resposta: ${record.failure})`)}`,
      `**Linhas citadas:**\n\n${record.cited.map((c) => `~~~~\n${c}\n~~~~`).join("\n\n") || "(nenhuma)"}`,
      `<!-- verdict ${record.id} ${stamp(record)} -->\ncorrect: \nsupported: `,
    ].join("\n\n"),
  );
  return [
    "# Avaliação das respostas",
    "Escreva `s` ou `n` depois de `correct:` e `supported:` no fim de cada pergunta. Deixe em branco o que não quiser julgar.",
    "- **correct:** a resposta diz o que a pergunta pede e não contradiz o esperado.",
    "- **supported:** as linhas citadas mostram, em código, configuração ou teste, cada afirmação que responde à pergunta. Comentário de código e documentação que descreve o código não valem; documentação só vale para o que ela mesma diz (como instalar ou usar). Marque `n` também se uma linha citada contradisser qualquer detalhe, ou se houver afirmações sobre o código sem nenhuma citação. Detalhe secundário sem citação não reprova, e dizer que algo não existe não precisa de citação.",
    ...sections,
  ].join("\n\n");
}

function label(value: string, id: string): boolean | undefined {
  const word = value.trim().toLowerCase();
  if (word === "") return undefined;
  if (["s", "sim", "y", "yes"].includes(word)) return true;
  if (["n", "não", "nao", "no"].includes(word)) return false;
  throw new Error(`${id}: write s or n, not "${value.trim()}"`);
}

/** The labels filled in a review file, for the answers they were written about. */
export function parseReview(review: string, records: AnswerRecord[]): Map<string, Labels> {
  const labels = new Map<string, Labels>();
  const block = /^<!-- verdict (\S+) (\S+) -->\r?\ncorrect:(.*?)\r?\nsupported:(.*?)\r?$/gm;
  for (const [, id = "", hash, correct = "", supported = ""] of review.matchAll(block)) {
    const verdict = { correct: label(correct, id), supported: label(supported, id) };
    if (verdict.correct === undefined && verdict.supported === undefined) continue;
    const record = records.find((r) => r.id === id);
    if (!record || stamp(record) !== hash) {
      throw new Error(`${id}: the answer changed after the review file was written`);
    }
    labels.set(id, verdict);
  }
  return labels;
}

/**
 * How often the judge says what the person said. Rejections are counted apart:
 * a judge that approves everything agrees a lot when most answers are good.
 */
export function agreement(pairs: { human: Labels; judge: Required<Labels> }[]) {
  return CRITERIA.map((criterion) => {
    const labeled = pairs.filter(({ human }) => human[criterion] !== undefined);
    const rejected = labeled.filter(({ human }) => human[criterion] === false);
    const same = (list: typeof pairs) => list.filter((p) => p.human[criterion] === p.judge[criterion]).length;
    return {
      criterion,
      labeled: labeled.length,
      agreed: same(labeled),
      rejected: rejected.length,
      rejectedToo: same(rejected),
    };
  });
}
