import fs from 'node:fs';

const file = 'server/tests/doubts.mjs';
let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');

const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAA//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ALgASv/Z';
const re = /const JPEG = Buffer\.from\('[^']*', 'base64'\);/;
const pairs = [
  ["  let last = null;\n  for (const field of ['photos',", "  let last = null;\n  const tried = [];\n  for (const field of ['photos',"],
  ["    last = x.r;\n  }", "    tried.push(field + ' -> ' + x.r.status + ' ' + x.r.text.slice(0, 120));\n    last = x.r;\n  }"],
  [
    "unsure(`Could not create a test model with a photo (${last.status} ${last.text.slice(0, 160)}). Send me the exact form field names your POST /api/models expects.`);",
    "unsure('Could not create a test model with a photo. Every try failed:\\n           ' + tried.join('\\n           '));",
  ],
];

let failed = false;
if (!re.test(text)) { console.log('STOP  could not find the test picture line'); failed = true; }
for (const [from, to] of pairs) {
  if (text.includes(to)) { console.log('skip  (already done)'); continue; }
  const n = text.split(from).length - 1;
  if (n !== 1) { console.log('STOP  expected to find this once, found ' + n + ' times:\n      ' + from.slice(0, 80)); failed = true; continue; }
  text = text.replace(from, () => to);
}
if (failed) { console.log('\nNothing was changed. Send me the STOP lines above.'); process.exit(1); }
text = text.replace(re, () => "const JPEG = Buffer.from('" + jpeg + "', 'base64');");
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file + '\n\nAll edits applied.');
