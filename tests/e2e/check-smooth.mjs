import { chromium } from "@playwright/test";
const url = process.argv[2] ?? "http://localhost:3000/";
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
await p.goto(url);
await p.waitForTimeout(2500);
const htmlClass = await p.evaluate(() => document.documentElement.className);
await p.mouse.move(700, 450);
await p.mouse.wheel(0, 400);
const samples = await p.evaluate(async () => {
  const out = [];
  for (let i = 0; i < 40; i++) {
    out.push(Math.round(window.scrollY));
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
});
const distinct = new Set(samples).size;
console.log(
  JSON.stringify({
    url,
    htmlClass,
    samples: samples.filter((_, i) => i % 3 === 0),
    distinctPositions: distinct,
    smooth: distinct > 6,
  }),
);
await b.close();
