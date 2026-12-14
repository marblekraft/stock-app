import fs from 'node:fs';

const file = 'server/tests/doubts.mjs';
let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');

const jpegRe = /const JPEG = [^\n]*\n/;
const gen = "const JPEG = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#9a948c' } }).jpeg({ quality: 80 }).toBuffer();\n";

if (!jpegRe.test(text) || !text.includes("import pg from 'pg';")) {
  console.log('STOP  could not find the test picture line or the import lines.\nNothing was changed. Send me this message.');
  process.exit(1);
}
if (!text.includes("import sharp from 'sharp';")) {
  text = text.replace("import pg from 'pg';", () => "import pg from 'pg';\nimport sharp from 'sharp';");
}
text = text.replace(jpegRe, () => gen);
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file + '\n\nAll edits applied.');
