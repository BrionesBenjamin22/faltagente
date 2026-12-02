const COMPLETED = new Set(['success', 'failure', 'cancelled', 'skipped']);

function outcome(value) {
  return COMPLETED.has(value) ? value : 'skipped';
}

export function classifyProductionFailure({ begin, api, promotion, pending, release, previousVersion }) {
  const begun = outcome(begin) === 'success';
  const apiOutcome = outcome(api);
  const promotionOutcome = outcome(promotion);
  const pendingOutcome = outcome(pending);
  const releaseOutcome = outcome(release);
  if (pendingOutcome === 'success') return { rollback: false, abort: false };
  const rollback = begun && Boolean(previousVersion) && releaseOutcome === 'skipped' &&
    (apiOutcome !== 'skipped' || promotionOutcome !== 'skipped');
  const abort = begun && apiOutcome === 'skipped' && !rollback;
  return { rollback, abort };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = classifyProductionFailure({
      begin: process.env.BEGIN_OUTCOME,
      api: process.env.API_OUTCOME,
      promotion: process.env.PROMOTION_OUTCOME,
      pending: process.env.PENDING_OUTCOME,
      release: process.env.RELEASE_OUTCOME,
      previousVersion: process.env.PREVIOUS_VERSION,
    });
    process.stdout.write(`rollback=${result.rollback}\nabort=${result.abort}\n`);
  } catch {
    process.exitCode = 1;
  }
}
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
