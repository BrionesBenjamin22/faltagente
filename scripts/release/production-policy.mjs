import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function validateProductionPolicy(environment, policyResponse) {
  if (!environment?.deployment_branch_policy?.custom_branch_policies) {
    throw new Error('Production environment must restrict deployments to explicit branches.');
  }
  const policies = Array.isArray(policyResponse) ? policyResponse : policyResponse?.branch_policies;
  if (!Array.isArray(policies) || policies.length !== 1 || policies[0]?.name !== 'main') {
    throw new Error('Production environment must allow only the main branch.');
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    validateProductionPolicy(JSON.parse(process.argv[2] ?? ''), JSON.parse(process.argv[3] ?? ''));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
