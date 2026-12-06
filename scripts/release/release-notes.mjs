import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const groups = new Map([
  ['feat', 'Nuevas funcionalidades'],
  ['fix', 'Correcciones'],
  ['perf', 'Rendimiento'],
  ['security', 'Seguridad'],
  ['docs', 'Documentación'],
  ['test', 'Pruebas'],
  ['chore', 'Mantenimiento'],
]);

export function groupReleaseNotes(messages) {
  const grouped = new Map();
  for (const message of messages) {
    const subject = message.split(/\r?\n/, 1)[0].trim();
    const match = /^(feat|fix|perf|security|docs|test|chore)(?:\(([^)]+)\))?!?:\s*(.+)$/.exec(subject);
    const type = match?.[1] ?? 'other';
    const scope = match?.[2];
    const title = match?.[3] ?? subject;
    const category = groups.get(type) ?? 'Otros cambios';
    const entries = grouped.get(category) ?? [];
    entries.push(`- ${title}${scope ? ` (${scope})` : ''}`);
    grouped.set(category, entries);
  }
  return [...grouped].map(([category, entries]) => `### ${category}\n${entries.join('\n')}`).join('\n\n');
}

export function notesSinceTag(baseRef, targetRef = 'HEAD', cwd = process.cwd()) {
  const output = execFileSync('git', ['log', '--no-merges', '--format=%B%x00', `${baseRef}..${targetRef}`], { cwd, encoding: 'utf8' });
  return groupReleaseNotes(output.split('\0').map((message) => message.trim()).filter(Boolean));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(notesSinceTag(process.argv[2], process.argv[3] ?? 'HEAD')); }
  catch { console.error('Release notes could not be generated from the requested commit range.'); process.exitCode = 1; }
}
