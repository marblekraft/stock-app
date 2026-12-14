import fs from 'node:fs';

const file = 'server/tests/doubts.mjs';
let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');

const jpeg = '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAA//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ALgASv/Z';
const jpegRe = /const JPEG = Buffer\.from\('[^']*', 'base64'\);/;
const fnRe = /async function makeModel\([\s\S]*?\n(?=const getModel)/;

if (!jpegRe.test(text) || !fnRe.test(text)) {
  console.log('STOP  could not find ' + (!jpegRe.test(text) ? 'the test picture line' : 'the makeModel function') + '.\nNothing was changed. Send me this message.');
  process.exit(1);
}

const fn = [
  "async function makeModel(over = {}) {",
  "  const fields = FIELD ? [FIELD] : ['photos', 'photo', 'files', 'images'];",
  "  const tried = [];",
  "  for (const field of fields) {",
  "    const x = await postModel(ownerTok, over, field);",
  "    if (x.r.status < 300) { FIELD = field; return { id: idOf(x.r.data), name: x.name }; }",
  "    tried.push(field + ' -> ' + x.r.status + ' ' + x.r.text.slice(0, 120));",
  "  }",
  "  unsure('Could not create a test model with a photo. Every try failed:\\n           ' + tried.join('\\n           '));",
  "}",
  "",
].join('\n');

text = text.replace(fnRe, () => fn).replace(jpegRe, () => "const JPEG = Buffer.from('" + jpeg + "', 'base64');");
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file + '\n\nAll edits applied.');
