import test from 'node:test';
import assert from 'node:assert/strict';
import { assertValidationRuntime } from './validation-target.mjs';

const subscription = '11111111-1111-1111-1111-111111111111';

test('remote isolation check requires an explicit subscription before starting a process', async () => {
  let called = false;
  await assert.rejects(assertValidationRuntime(undefined, () => { called = true; }), /subscription/);
  await assert.rejects(assertValidationRuntime('not-a-uuid', () => { called = true; }), /subscription/);
  assert.equal(called, false);
});

test('remote isolation check runs only the readonly guard with bounded execution', async () => {
  await assertValidationRuntime(subscription, (shell, args, options, callback) => {
    assert.ok(['powershell.exe', 'pwsh'].includes(shell));
    assert.ok(args.includes('-NonInteractive'));
    assert.match(args[args.indexOf('-File') + 1], /assert-validation-runtime\.ps1$/);
    assert.equal(args[args.indexOf('-SubscriptionId') + 1], subscription);
    assert.equal(options.timeout, 60_000);
    assert.equal(options.windowsHide, true);
    callback(null, 'ISOLATED_RUNTIME_VERIFIED\r\n', '');
  });
});

test('guard failures and malformed output fail closed without provider output', async () => {
  for (const [error, stdout] of [[new Error('password=sensitive'), 'sensitive'], [null, ''], [null, 'sensitive']]) {
    await assert.rejects(assertValidationRuntime(subscription, (_shell, _args, _options, callback) => callback(error, stdout)),
      error => /verification failed/.test(error.message) && !error.message.includes('sensitive'));
  }
});
