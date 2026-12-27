/* Takes the pictures of the real pages that the film shows: node video/shots.js http://localhost:8137/roster/ <story id> "<question>" */
const { chromium } = require('playwright'), path = require('path'), fs = require('fs'), [base, id, q] = process.argv.slice(2);
const pages = [['front', '#/', 820, 1, 2600], ['ask', '#/ask/' + encodeURIComponent(q), 1100, 1500 / 1100, 1500], ['story', '#/story/' + id, 1100, 1500 / 1100, 1500]];
(async () => {
  const b = await chromium.launch(); fs.mkdirSync(path.join(__dirname, 'shots'), { recursive: true });
  for (const [name, hash, width, scale, height] of pages) {
    const p = await b.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: scale }); await p.goto(base + hash);
    if (name === 'ask') await p.waitForFunction(() => { const t = document.querySelector('.trail'); return t && !/Waiting/.test(t.textContent); }, null, { timeout: 40000 });
    await p.evaluate(async () => { for (let y = 0; y < 3000; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } scrollTo(0, 0); }); await p.waitForTimeout(700);
    await p.screenshot({ path: path.join(__dirname, 'shots', name + '.png'), clip: { x: 0, y: 0, width, height }, fullPage: true }); await p.close();
  }
  await b.close();
})();
