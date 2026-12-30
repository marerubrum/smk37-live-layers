// SPDX-License-Identifier: GPL-3.0-only
// Replace legacy sample placeholders with new FM6 variations of their existing FM sources.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const file = (p) => path.join(root, p);
const catalog = JSON.parse(fs.readFileSync(file('catalog/catalog.json'), 'utf8'));
const trims = JSON.parse(fs.readFileSync(file('catalog/trims.json'), 'utf8'));
const mock = catalog.patches.filter((p) => p.name.startsWith('FM Mock '));
if (mock.length !== 33) throw Error('Expected 33 original mock entries');
const engineText = fs.readFileSync(file('firmware/src/lgs_eng_fm6.h'), 'utf8');
const engineRows = [...engineText.slice(engineText.indexOf('FM6_PRESETS[] = {'), engineText.indexOf('/* FAMOUS END */')).matchAll(/^\s*\{"[^"]+", \{([^}]+)\}/gm)].map((m) => m[1].split(',').map(Number));
const names = { 2: 'Piano', 3: 'EP', 5: 'Strings', 6: 'Wind', 7: 'Choir', 8: 'Brass', 9: 'Guitar', 10: 'Bass', 11: 'Pad', 12: 'Lead', 13: 'FX', 14: 'Texture' };
const counts = {}, rows = [], recipes = [];
for (let i = 0; i < mock.length; i++) {
  const p = mock[i], kind = names[p.cat] || 'Tone', count = (counts[kind] = (counts[kind] || 0) + 1);
  const name = `FM ${kind} ${count}`;
  const voice = engineRows[p.factory]?.[7];
  if (!Number.isInteger(voice) || voice < 0 || voice > 135 || name.length > 16) throw Error('Invalid source voice');
  const e = [0, 0, i % 2 ? 12 : -12, 0, i % 3 === 0 ? 10 : -5, 0, i % 2 ? 4 : 12, voice];
  const env = [0, 64, 127, 100], fx = [0, 20, 12, 24];
  recipes.push(`    (${JSON.stringify(name)}, [${e.join(', ')}], [${env.join(', ')}], (${fx.join(', ')})),`);
  rows.push(`    {"${name}", {${e.join(', ')}}, {${env.join(', ')}}, 0, 0, FX(${fx.join(', ')})},`);
  trims[name] = trims[p.name] ?? 64; delete trims[p.name]; p.name = name; p.factory = 147 + i;
}
const defsPath = file('tools/famous_defs.py'), enginePath = file('firmware/src/lgs_eng_fm6.h');
let defs = fs.readFileSync(defsPath, 'utf8');
const marker = '# ---- reed and brass solos';
if (!defs.includes(marker)) throw Error('Missing definitions marker');
defs = defs.replace(marker, `# New FM6 variations, appended after all DX factory rows.\nFM6 += [\n${recipes.join('\n')}\n]\n\n\n${marker}`);
let engine = fs.readFileSync(enginePath, 'utf8');
if (!engine.includes('    /* FAMOUS END */')) throw Error('Missing engine marker');
engine = engine.replace('    /* FAMOUS END */', `${rows.join('\n')}\n    /* FAMOUS END */`);
const headerPath = file('firmware/src/lgs_catalog_data.h');
let header = fs.readFileSync(headerPath, 'utf8');
for (const p of mock) {
  const pattern = new RegExp(`^    \\{${p.id}, ${p.cat}, 6, [0-9]+, [0-9]+, "FM Mock [^"]+"\\},$`, 'm');
  if (!pattern.test(header)) throw Error(`Missing generated catalog row ${p.id}`);
  header = header.replace(pattern, `    {${p.id}, ${p.cat}, 6, ${p.factory}, ${trims[p.name]}, "${p.name}"},`);
}
fs.writeFileSync(file('catalog/catalog.json'), JSON.stringify(catalog, null, 1) + '\n');
fs.writeFileSync(file('catalog/trims.json'), JSON.stringify(trims, null, 1) + '\n');
fs.writeFileSync(defsPath, defs); fs.writeFileSync(enginePath, engine);
fs.writeFileSync(headerPath, header);
console.log(`Replaced ${mock.length} entries with FM6 variations.`);
