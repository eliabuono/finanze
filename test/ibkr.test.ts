import * as fs from "node:fs";
import { eIbkrCsv, leggiIbkrCsv, eStoricoIbkr } from "../src/core/ibkr";
import { Registro } from "../src/core/registro";
import { copia, CONFIG_DEFAULT } from "../src/core/config";
import { categorizza } from "../src/core/categorie";
import { investimenti } from "../src/core/analisi";
import { nomeConto } from "../src/core/conti";
import { leggiPdf } from "../src/core/pdftext";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const testo = fs.readFileSync("test/tabelle/ibkr_activity.csv", "utf8");
check("riconosciuto", eIbkrCsv(testo) && !eIbkrCsv("Data,Descrizione,Importo\n2026-01-01,x,1"));
const l = leggiIbkrCsv(testo, "ibkr.csv");
console.log(l.movimenti, JSON.stringify(l.controlli.sezioni));
check("8 movimenti", l.movimenti.length === 8, l.movimenti.length);
const acq = l.movimenti.find((m) => m.tipo === "Acquisto titoli")!;
check("acquisto con ISIN e quote", acq.isin === "US9229083632" && acq.quote === 4 && acq.importo === -2001 && acq.valuta === "USD" && acq.conto === "IBKR USD", acq);
check("ticker per Yahoo", acq.strumento?.ticker === "VOO" && acq.strumento?.nome === "VANGUARD S&P 500 ETF", acq.strumento);
const cambio = l.movimenti.filter((m) => m.tipo === "Cambio valuta");
check("cambio EUR.USD su due conti", cambio.length === 2 && cambio.find((m) => m.conto === "IBKR EUR")?.importo === -3000
  && cambio.find((m) => m.conto === "IBKR USD")?.importo === 3240, cambio);
check("commissione del cambio in EUR", l.movimenti.some((m) => m.conto === "IBKR EUR" && m.importo === -1.7 && m.tipo === "Commissioni"));
check("solo gli ordini (non le esecuzioni)", l.movimenti.filter((m) => m.isin).length === 1);
check("righe Total saltate", !l.movimenti.some((m) => m.importo === 2.6 || m.importo === 6000 && m.conto !== "IBKR EUR"));
check("periodo", l.controlli.data_inizio === "2026-11-01" && l.controlli.data_fine === "2026-12-26", l.controlli);
const sz = l.controlli.sezioni!;
check("la liquidità torna per valuta", sz.length === 2 && sz.every((z) => z.saldo_finale_dichiarato === z.saldo_finale_calcolato)
  && sz[0].valuta === "EUR" && sz[0].saldo_finale_dichiarato === 2998.3 && sz[1].saldo_finale_dichiarato === 1241.54, sz);
const cfg = copia(CONFIG_DEFAULT);
check("categorie", categorizza(l.movimenti.find((m) => m.tipo === "Versamento")!, cfg) === "Trasferimento interno"
  && categorizza(l.movimenti.find((m) => m.tipo === "Dividendo")!, cfg) === "Interessi e premi"
  && categorizza(l.movimenti.find((m) => m.tipo === "Ritenuta")!, cfg) === "Tasse e imposte"
  && categorizza(cambio[0], cfg) === "Trasferimento interno" && categorizza(acq, cfg) === "Investimenti",
  l.movimenti.map((m) => [m.tipo, categorizza(m, cfg)]));

// import nel registro
const cambi = { USD: { "2026-11-02": 1.08, "2026-12-01": 1.1, "2026-12-24": 1.15 } };
const r = new Registro();
const e = r.importaLetti({ formato: "ibkr", movimenti: l.movimenti, controlli: l.controlli }, "ibkr.csv", 1, cfg, cambi);
console.log(e, r.saldi, cfg.strumenti);
const a = r.mov.find((m) => m.isin === "US9229083632")!;
check("acquisto in euro", a.importo === Math.round(-2001 / 1.08 * 100) / 100 && a.quote === 4 && a.categoria === "Investimenti", a);
check("strumento con nome e ticker", cfg.strumenti["US9229083632"]?.ticker === "VOO" && cfg.strumenti["US9229083632"].nome === "VANGUARD S&P 500 ETF");
check("saldi noti per valuta", r.saldi.find((s) => s.conto === "IBKR EUR")?.saldo === 2998.3 && r.saldi.find((s) => s.conto === "IBKR USD")?.saldo === Math.round(1241.54 / 1.15 * 100) / 100
  && r.saldi.every((s) => s.data === "2026-12-26"), r.saldi);
check("nome mostrato", nomeConto("IBKR USD") === "Interactive Brokers · USD");
const inv = investimenti(r.mov, cfg.strumenti, (_i, giorni) => [giorni.map(() => 600), "prova"], "2026-12-26");
console.log(inv.righe ?? inv);
check("in Investimenti", JSON.stringify(inv).includes("VANGUARD S&P 500 ETF"));
// reimportare lo stesso file non crea doppioni
const e2 = r.importaLetti({ formato: "ibkr", movimenti: leggiIbkrCsv(testo, "ibkr.csv").movimenti, controlli: leggiIbkrCsv(testo, "ibkr.csv").controlli }, "ibkr.csv", 1, cfg, cambi);
check("nessun doppione", e2.aggiunti === 0, e2);

// Transaction History in PDF (pagina ruotata): riconosciuto, per chiedere l'Activity Statement
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const pag = await leggiPdf(pdfjs as any, new Uint8Array(fs.readFileSync("test/tabelle/ibkr_transaction_history.pdf")));
check("pagina ruotata letta per righe", pag[0].testo.includes("Date Account Description Transaction Type Symbol Quantity Price Gross Amount Commission Net Amount"), pag[0].testo);
check("Transaction History riconosciuta", eStoricoIbkr(pag));

console.log(errori ? `\n${errori} KO` : "\ntutto ok");
process.exit(errori ? 1 : 0);
