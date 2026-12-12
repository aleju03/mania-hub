/* One line of score data pasted on the Add plays form, in the order
 * SCORE_LINE_FIELDS lists, comma separated. An empty field is left as it is
 * on the form. */

export const SCORE_LINE_FIELDS = ["date", "acc", "MAX", "300", "200", "100", "50", "miss", "combo", "score"] as const;

export interface ScoreLine {
  date?: string;
  accuracy?: string;
  judgements: Partial<Record<"count_geki" | "count_300" | "count_katu" | "count_100" | "count_50" | "count_miss", string>>;
  combo?: string;
  score?: string;
}

const JUDGEMENT_KEYS = ["count_geki", "count_300", "count_katu", "count_100", "count_50", "count_miss"] as const;

export function parseScoreLine(text: string): ScoreLine | string {
  const fields = text.trim().split(",").map((field) => field.trim());
  if (fields.length !== SCORE_LINE_FIELDS.length) {
    return `Expected ${SCORE_LINE_FIELDS.length} values (${SCORE_LINE_FIELDS.join(", ")}), got ${fields.length}.`;
  }
  const [date, accuracy, ...rest] = fields;
  const line: ScoreLine = { judgements: {} };

  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return `"${date}" is not a date like 2026-12-10.`;
    line.date = date;
  }
  if (accuracy) {
    const value = accuracy.replace(/%$/, "").trim();
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0 || number > 100) return `"${accuracy}" is not an accuracy.`;
    line.accuracy = value;
  }
  const counts: string[] = [];
  for (const [index, field] of rest.entries()) {
    const value = field.replace(/x$/i, "").trim();
    if (value && !/^\d+$/.test(value)) return `"${field}" is not a whole number (${SCORE_LINE_FIELDS[index + 2]}).`;
    counts.push(value);
  }
  JUDGEMENT_KEYS.forEach((key, index) => {
    if (counts[index]) line.judgements[key] = counts[index];
  });
  if (counts[6]) line.combo = counts[6];
  if (counts[7]) line.score = counts[7];
  return line;
}

/* The accuracy a client's results screen shows for these counts, in percent:
 * stable weighs MAX like a 300, lazer (and stable with Score V2) weighs it
 * 305. Null until every count is filled. */
export function accuracyFromCounts(
  judgements: Partial<Record<(typeof JUDGEMENT_KEYS)[number], string>>,
  formula: "stable" | "v2",
): number | null {
  const counts = JUDGEMENT_KEYS.map((key) => {
    const text = (judgements[key] ?? "").replace(/,/g, "").trim();
    return /^\d+$/.test(text) ? Number(text) : null;
  });
  if (counts.some((count) => count == null)) return null;
  const [max, great, good, ok, meh, miss] = counts as number[];
  const total = max + great + good + ok + meh + miss;
  if (total === 0) return null;
  const top = formula === "v2" ? 305 : 300;
  return (100 * (max * top + great * 300 + good * 200 + ok * 100 + meh * 50)) / (total * top);
}
