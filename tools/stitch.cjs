const sharp = require('sharp');
const dir = '/tmp/claude-tool-results/8ddb207b-f30b-5061-9161-d6788c989b57/';
const [out, ...ids] = process.argv.slice(2);
(async () => {
  const fs = require('fs');
  const all = fs.readdirSync(dir);
  const tiles = [];
  for (const id of ids) {
    const f = all.find((n) => n.includes('-' + id + '-'));
    const m = await sharp(dir + f).metadata();
    if (m.width !== 750 || m.height !== 330) throw new Error('unexpected size ' + f + ' ' + m.width + 'x' + m.height);
    tiles.push(await sharp(dir + f).extract({ left: 10, top: 15, width: 720, height: 300 }).png().toBuffer());
  }
  await sharp({ create: { width: 1440, height: 900, channels: 3, background: '#000' } })
    .composite(tiles.map((b, i) => ({ input: b, left: (i % 2) * 720, top: Math.floor(i / 2) * 300 })))
    .png({ compressionLevel: 9 }).toFile(out);
  console.log(out, (await sharp(out).metadata()).width, 'x', (await sharp(out).metadata()).height);
})();
