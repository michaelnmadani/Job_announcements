/* Renders scene.html to an mp4.   node video/render.js stills 3 12 20 …   |   node video/render.js film out.mp4 [workers] */
const { chromium } = require('playwright'), { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const FPS = 30, page = 'file://' + path.join(__dirname, 'scene.html'), [mode, ...args] = process.argv.slice(2);
const open = async b => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on('pageerror', e => { console.error(e.message); process.exitCode = 1; }); await p.goto(page); await p.evaluate(() => Promise.all([...document.fonts].map(f => f.load()).concat([...document.images].map(i => i.decode().catch(() => { }))))); await p.waitForTimeout(400); return p; };
(async () => {
  const b = await chromium.launch(), first = await open(b), total = await first.evaluate(() => TOTAL); console.log('length', total, 's');
  if (mode === 'stills') { const dir = process.env.OUT || '.'; for (const t of args) { await first.evaluate(x => seek(x), +t); await first.screenshot({ path: `${dir}/t${t}.jpg`, type: 'jpeg', quality: 80 }); } await b.close(); return; }
  const out = path.resolve(args[0]), W = +args[1] || 3, N = Math.round(total * FPS), per = Math.ceil(N / W), parts = [];
  await Promise.all([...Array(W).keys()].map(async w => {
    const p = w ? await open(b) : first, file = `${out}.${w}.mp4`; parts[w] = file;
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', FPS, '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-threads', '1', file], { stdio: ['pipe', 'inherit', 'inherit'] }), end = new Promise(r => ff.on('close', r));
    for (let f = w * per; f < Math.min(N, (w + 1) * per); f++) { await p.evaluate(x => seek(x), f / FPS); if (!ff.stdin.write(await p.screenshot({ type: 'jpeg', quality: 95 }))) await new Promise(r => ff.stdin.once('drain', r)); }
    ff.stdin.end(); await end;
  }));
  await b.close(); fs.writeFileSync(out + '.txt', parts.map(f => `file '${f}'`).join('\n'));
  await new Promise(r => spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', out + '.txt', '-c', 'copy', '-movflags', '+faststart', out], { stdio: 'inherit' }).on('close', r));
  parts.concat(out + '.txt').forEach(f => fs.unlinkSync(f)); console.log('wrote', out, N, 'frames');
})();
