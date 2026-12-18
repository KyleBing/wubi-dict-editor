const fs = require('fs');
const path = require('path');

const tag = (process.argv[2] || '').trim();
const outPath = process.argv[3] || '';

const rootDir = path.resolve(__dirname, '..');
const changelogPath = path.join(rootDir, 'CHANGELOG.md');
const baseNotesPath = path.join(rootDir, 'docs/release-notes.md');

function extractChangelogSection(changelog, versionTag) {
  if (!changelog || !versionTag) return '';
  const normalized = versionTag.replace(/^v/i, '');
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^##\\s+v?${escaped}(?:\\s|\`|$)`, 'i');
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (start === -1) {
      if (headingRe.test(lines[i])) {
        start = i + 1;
      }
    } else if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (start === -1) return '';
  return lines.slice(start, end).join('\n').trim();
}

const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
const baseNotes = fs.existsSync(baseNotesPath) ? fs.readFileSync(baseNotesPath, 'utf8').trim() : '';
const section = extractChangelogSection(changelog, tag);

const parts = [];
if (section) {
  parts.push(`## 本次更新\n\n${section}`);
}
if (baseNotes) {
  parts.push(baseNotes);
}

const output = parts.join('\n\n') + '\n';
if (outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, output, 'utf8');
} else {
  process.stdout.write(output);
}
