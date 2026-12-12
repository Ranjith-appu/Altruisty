/**
 * Batch code format: ALT260701
 *   ALT     — fixed prefix
 *   26      — 2-digit year
 *   07      — 2-digit month
 *   01      — 2-digit sequence number for that year/month
 *
 * Interns starting in the same month still land in the same batch (the
 * sequence number is decided once, the first time that month is seen, then
 * reused) — this just changes what the resulting code looks like.
 */
function batchPrefix(startDateStr) {
  const d = new Date(startDateStr + 'T00:00:00');
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `ALT${yy}${mm}`;
}

function batchCodeFromSequence(startDateStr, sequenceNumber) {
  const nn = String(sequenceNumber).padStart(2, '0');
  return `${batchPrefix(startDateStr)}${nn}`;
}

module.exports = { batchPrefix, batchCodeFromSequence };
