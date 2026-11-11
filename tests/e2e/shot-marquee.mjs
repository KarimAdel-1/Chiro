import { chromium } from "@playwright/test";
const out = process.argv[2];
const b = await chromium.launch({ channel: "msedge" });
for (const width of [1920, 2560]) {
  const p = await b.newPage({ viewport: { width, height: 900 } });
  await p.goto("http://localhost:3000/");
  await p.waitForTimeout(1200);
  await p.evaluate(() =>
    document.querySelector("#works-anywhere").scrollIntoView({ block: "center" }),
  );
  for (const t of [1500, 9000]) {
    await p.waitForTimeout(t);
    await p.screenshot({
      path: `${out}/marquee-${width}-${t}.png`,
      clip: { x: 0, y: 330, width, height: 240 },
    });
  }
  await p.close();
}
await b.close();
console.log("ok");
