/**
 * Answers the user pasted or recorded, kept in memory for this visit only: the flows screen looks for a token or an ID
 * in them. They are never saved, not even redacted.
 */
import type { PastedAnswer } from "./flows";

const answers = new Map<string, PastedAnswer>();

export const rememberAnswer = (item: string, answer: PastedAnswer): void => {
  answers.set(item, answer);
};
export const answerOf = (item: string): PastedAnswer | undefined => answers.get(item);
export const forgetAnswers = (): void => answers.clear();
