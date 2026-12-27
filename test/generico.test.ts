/**
 * Il lettore generico deve rileggere da solo gli estratti delle banche che hanno già un lettore specifico:
 * stessi movimenti (data e importo) e stesso totale, e il controllo dei saldi deve tornare.
 */
import * as fs from "node:fs";
import * as path from "node:path";
// @ts-ignore
import * as pdfjs from "/opt/npm-tools/node_modules/pdfjs-dist/legacy/build/pdf.mjs";
import { leggiPdf } from "../src/core/pdftext";
import { leggi } from "../src/core/parsers";
import { leggiGenerico } from "../src/core/generico";
import { pagineDaCampione } from "../src/core/anonimizza";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const R = "/mnt/user-data/uploads/finanze";
const somma = (m: { importo: number }[]) => Math.round(m.reduce((a, x) => a + x.importo, 0) * 100) / 100;
const chiavi = (m: { data: string; importo: number }[]) => m.map((x) => x.data + "|" + x.importo.toFixed(2)).sort().join(",");

(async () => {
  const pdf = [
    ...fs.readdirSync(path.join(R, "Intesa San Paolo")).filter((f) => f.includes("Estratto") && !f.startsWith("30-09-2017")).map((f) => path.join(R, "Intesa San Paolo", f)),
    ...["Esporta_report_2023_09_01_2024_09_30.pdf", "Esporta_report_2024_09_01_2025_09_30.pdf", "Esporta_report_2025_09_01_2026_09_30.pdf"].map((f) => path.join(R, "Satispay", f)),
    "/mnt/user-data/attachments/6894ff28-618d-5173-9fef-38bf82a9fb19/f7a85272-account-statement_2024-01-01_2024-12-31_it-it_a9e337.pdf",
  ].filter((f) => fs.existsSync(f));
  for (const f of pdf) {
    const p = await leggiPdf(pdfjs as any, new Uint8Array(fs.readFileSync(f)));
    const a = leggi(p, "x").movimenti, g = leggiGenerico(p, "x");
    check(`${path.basename(f)}: ${g.movimenti.length} movimenti, saldi ok`, chiavi(a) === chiavi(g.movimenti) && somma(a) === somma(g.movimenti) && g.affidabile,
      { specifico: a.length, generico: g.movimenti.length, controllo: g.controllo });
  }
  // lista Intesa: stessi movimenti (non ha saldi da controllare)
  const lista = path.join(R, "Intesa San Paolo/lista_completa_21102026.pdf");
  if (fs.existsSync(lista)) {
    const p = await leggiPdf(pdfjs as any, new Uint8Array(fs.readFileSync(lista)));
    check("lista Intesa: stessi movimenti", chiavi(leggi(p, "x").movimenti) === chiavi(leggiGenerico(p, "x").movimenti));
  }
  // campioni anonimi (le cifre sono tutte 1: i saldi non possono tornare, si confrontano i movimenti)
  for (const c of ["unicredit", "fineco"]) {
    const j = JSON.parse(fs.readFileSync(`test/campioni/${c}.json`, "utf8"));
    for (const pg of j.pagine) for (const k of ["p", "p3"]) for (const w of pg[k]) if (w[0] === "XxxxxxXxxx") w[0] = "FinecoBank";
    const p = pagineDaCampione(j, { cifre: true });
    const a = leggi(p, "x").movimenti, g = leggiGenerico(p, "x").movimenti;
    check(`campione ${c}: stessi movimenti`, chiavi(a) === chiavi(g), [a.length, g.length]);
    const descr = (s: string) => s.replace(/[|\s]+/g, " ").trim();
    if (c === "unicredit") check("campione unicredit: descrizioni intorno alla data", a.every((x, i) => descr(x.descrizione) === descr(g[i].descrizione)));
  }
  // banca inventata, impaginazione mai vista
  const p = await leggiPdf(pdfjs as any, new Uint8Array(fs.readFileSync("test/tabelle/banca_esempio.pdf")));
  const g = leggiGenerico(p, "x");
  check("banca nuova: 40 movimenti e saldi ok", g.movimenti.length === 40 && g.affidabile && g.controlli.saldo_finale_dichiarato === 13582.45, g.controllo);
  check("banca nuova: descrizione su più righe", g.movimenti.some((m) => m.descrizione === "BONIFICO IN ENTRATA | DA ROSSI MARIO | AFFITTO LUGLIO"));
  console.log(errori ? `${errori} ERRORI` : "TUTTO OK");
})();
