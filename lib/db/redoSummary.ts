/**
 * Has the AI cron write an event's summary (and the embedding made from it) again: for when text
 * it was written without arrives. The retry wait is dropped too, or a row that had failed could
 * sit without a summary for days.
 */
export const REDO_SUMMARY = {
  aiSummary: null,
  embedding: null,
  aiAttempts: 0,
  aiNextAttemptAt: null,
};
