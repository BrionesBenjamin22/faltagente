import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// Verified against Azure/login's annotated v2.2.0 tag and its action.yml.
// https://github.com/Azure/login/releases/tag/v2.2.0
const azureLoginCommit = 'a65d910e8af852a8061c627c456678983e180302';
const workflowsDirectory = new URL('../../.github/workflows/', import.meta.url);

test('every Azure Login invocation uses the verified v2.2.0 commit', () => {
  const references = [];
  for (const filename of readdirSync(workflowsDirectory)) {
    if (!/\.ya?ml$/.test(filename)) continue;
    const source = readFileSync(new URL(filename, workflowsDirectory), 'utf8');
    for (const match of source.matchAll(/uses:\s*azure\/login@([^\s]+)([^\r\n]*)/gi)) {
      references.push({ filename, commit: match[1], comment: match[2] });
    }
  }
  assert.ok(references.length > 0, 'Azure Login invocations must be checked');
  for (const reference of references) {
    assert.equal(reference.commit, azureLoginCommit, `${reference.filename} must use the verified Azure Login commit`);
    assert.match(reference.comment, /#\s*v2\.2\.0\s*$/);
  }
});
