/**
 * The labelled synthetic transcript used by fake transcription (AI_FAKE=1 on the server, D12):
 * a fictional technical interview, one line per committed piece. Fictional people and events
 * only; never used against a provider.
 */
export const FIXTURE_LINES: readonly string[] = [
  "Thanks for joining. Could you start with the checkout service you worked on?",
  "Sure. I led the checkout service team for about two years, five engineers in total.",
  "What was the hardest outage you handled there?",
  "We had a payment provider time out during a sale. We added a circuit breaker and a queue.",
  "How did you know the fix worked?",
  "We load tested it at three times the peak and watched the error rate stay flat.",
];
