import fs from 'node:fs';
const file = 'server/tests/doubts.mjs';
let text = fs.readFileSync(file, 'utf8');
const crlf = text.includes('\r\n');
text = text.replace(/\r\n/g, '\n');
const fresh = fs.readFileSync('r11.txt', 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
const s = text.indexOf("await check('rules', 'R11',");
const e = text.indexOf('// =====================================================================\n// GROUP 3');
if (s < 0 || e < 0 || e < s) { console.log('STOP  could not find the R11 test in ' + file + '. Send me this message.'); process.exit(1); }
text = text.slice(0, s) + fresh + '\n\n' + text.slice(e);
fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
console.log('ok    ' + file);
