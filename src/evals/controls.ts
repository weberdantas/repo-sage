/**
 * Answers broken on purpose, which a judge has to reject. Most real answers are
 * good, so agreeing with a person on them says little about catching bad ones.
 */
import { z } from "zod";
import type { AnswerRecord } from "./answers.js";
import type { Labels } from "./review.js";

const Break = z.union([
  /** The answer as it was, with the lines cited by another one. */
  z.strictObject({ id: z.string(), citedFrom: z.string() }),
  /** The answer with one of its claims rewritten to be false. */
  z.strictObject({ id: z.string(), find: z.string(), replace: z.string() }),
]);

export interface Control {
  kind: "swapped-citations" | "changed-claim";
  record: AnswerRecord;
  /** Only what is wrong by construction. */
  expected: Labels;
}

export function breakAnswers(json: string, records: AnswerRecord[]): Control[] {
  const get = (id: string) => {
    const record = records.find((r) => r.id === id);
    if (!record?.answer) throw new Error(`controls: there is no answer for ${id}`);
    return record;
  };

  return z.array(Break).parse(JSON.parse(json)).map((change) => {
    const record = get(change.id);
    if ("citedFrom" in change) {
      const { cited } = get(change.citedFrom);
      return { kind: "swapped-citations", record: { ...record, cited }, expected: { supported: false } };
    }
    const parts = record.answer!.split(change.find);
    if (parts.length !== 2) {
      throw new Error(`controls: ${change.id} must contain "${change.find}" exactly once`);
    }
    return {
      kind: "changed-claim",
      record: { ...record, answer: parts.join(change.replace) },
      expected: { correct: false, supported: false },
    };
  });
}
