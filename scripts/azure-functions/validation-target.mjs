import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./assert-validation-runtime.ps1', import.meta.url));

// Fail closed before loading a database client or sending fixture mutations.
// The Azure hostname is reused on promotion, so local isolated URLs are insufficient.
export async function assertValidationRuntime(subscriptionId, execute = execFile) {
  if (typeof subscriptionId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(subscriptionId)) {
    throw new Error('An explicit Azure subscription UUID is required for isolated validation.');
  }
  const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  await new Promise((resolve, reject) => {
    execute(shell, ['-NoProfile', '-NonInteractive', '-File', script, '-SubscriptionId', subscriptionId],
      { timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
        if (error || stdout.trim() !== 'ISOLATED_RUNTIME_VERIFIED') {
          reject(new Error('Remote isolated Azure runtime verification failed; diagnostics suppressed. Do not run validation against production.'));
        } else resolve();
      });
  });
}
