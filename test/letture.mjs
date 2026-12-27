import { chromium } from "playwright";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const DIST = path.resolve("dist");
const tipi = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  const f = path.join(DIST, p); if (!fs.existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { "Content-Type": tipi[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(5184);
const U = "http://localhost:5184/";
const browser = await chromium.launch(); const errori = [];
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
await ctx.route("https://finanze.elia-buono.workers.dev/**", (r) => r.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": "*" }, body: "{}" }));
const page = await ctx.newPage(); page.on("pageerror", (e) => errori.push(e.message)); page.on("dialog", (d) => d.accept());
await page.goto(U + "#impostazioni"); await page.waitForSelector("h1");
await page.setInputFiles('input[accept*=".zip"]', fs.readdirSync("ref/dati").map((f) => path.join("ref/dati", f)));
await page.waitForSelector(".avviso.ok");
await page.goto(U + "#importa"); await page.waitForSelector("h1");
const input = 'input[type=file][multiple]';
const righe = async () => (await page.locator("table.tabella").first().locator("tbody tr").allInnerTexts()).map((t) => t.replace(/\s+/g, " "));
// 1. CSV UniCredit: prima volta chiede le colonne
await page.setInputFiles(input, ["test/tabelle/unicredit.csv"]);
await page.waitForSelector("dialog[open] h2:has-text('Colonne del file')");
console.log("nome proposto:", await page.inputValue("dialog[open] input[list=conti-esistenti]"));
await page.locator("dialog[open]").screenshot({ path: "test/shot/letture-colonne.png" });
await page.click("dialog[open] button:has-text('Importa')");
await page.waitForTimeout(500);
console.log("dopo csv:", await righe());
// 2. stesso tipo di file: si importa da solo
await page.setInputFiles(input, ["test/tabelle/unicredit_ottobre.csv"]);
await page.waitForTimeout(1200);
console.log("pannello aperto?", await page.locator("dialog[open]").count(), await righe());
// 3. PDF di una banca sconosciuta
await page.setInputFiles(input, ["test/tabelle/banca_esempio.pdf"]);
await page.waitForSelector("dialog[open] h2:has-text('Banca nuova')", { timeout: 60000 });
await page.fill("dialog[open] input[list=conti-esistenti]", "Banca Esempio");
await page.locator("dialog[open]").screenshot({ path: "test/shot/letture-banca-nuova.png" });
await page.click("dialog[open] button:has-text('Importa')");
await page.waitForTimeout(800);
console.log("dopo pdf:", await righe());
// 4. Excel Intesa e Fineco insieme: due conferme una dopo l'altra
await page.setInputFiles(input, ["test/tabelle/intesa.xlsx", "test/tabelle/fineco.xlsx"]);
await page.waitForSelector("dialog[open] h2:has-text('Colonne del file')");
console.log("primo:", await page.inputValue("dialog[open] input[list=conti-esistenti]"));
await page.click("dialog[open] button:has-text('Importa')"); await page.waitForTimeout(600);
console.log("secondo:", await page.inputValue("dialog[open] input[list=conti-esistenti]"));
await page.click("dialog[open] button:has-text('Non importare')"); await page.waitForTimeout(600);
console.log("dopo excel:", await righe());
await page.goto(U + "#saldi"); await page.waitForTimeout(800);
console.log("saldi:", (await page.locator(".elenco-conti li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ")));
console.log("errori:", errori.join("\n") || "nessuno");
await browser.close(); srv.close();
