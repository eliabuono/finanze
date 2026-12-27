// Activity Statement di Interactive Brokers in PDF: campione anonimo (con i titoli e le intestazioni rimessi in chiaro)
import * as fs from "node:fs";
import { pagineDaCampione } from "../src/core/anonimizza";
import { eAttivitaIbkrPdf, leggiIbkrPdf } from "../src/core/ibkr";
import { leggi, riconosci } from "../src/core/parsers";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const c = JSON.parse(fs.readFileSync("test/campioni/ibkr_activity.json", "utf8"));
/** [pagina, top, x0, testo]: parole di struttura che l'anonimizzazione ha cancellato */
const chiare: [number, number, number, string][] = [
  [0, 23.14, 533.44, "Activity"], [0, 89.01, 97.26, "Information"], [0, 166.84, 58.82, "Base"], [0, 166.84, 76.23, "Currency"],
  [1, 122.88, 69.52, "Cash"], [1, 122.88, 88.14, "Report"],
  ...[165.66, 277.95, 365.3].flatMap((t) => [[1, t, 58.82, "Starting"], [1, t, 84.64, "Cash"]] as [number, number, number, string][]),
  ...[240.52, 327.87, 415.21].flatMap((t) => [[1, t, 58.82, "Ending"], [1, t, 82.36, "Cash"]] as [number, number, number, string][]),
  [1, 455.02, 69.52, "Open"], [1, 455.02, 88.94, "Positions"], [1, 597.03, 69.52, "Trades"], [1, 624.95, 58.82, "Stocks"],
  ...[[1, 612.48], [2, 2.85]].flatMap(([p, t]) => [[p, t, 58.82, "Symbol"], [p, t, 94.44, "Date/Time"], [p, t, 182.26, "Quantity"], [p, t, 241.57, "T."],
    [p, t, 248.45, "Price"], [p, t, 276.13, "C."], [p, t, 284.43, "Price"], [p, t, 311, "Proceeds"], [p, t, 356.59, "Comm/Fee"], [p, t, 413.27, "Basis"],
    [p, t, 436.43, "Realized"], [p, t, 464.84, "P/L"], [p, t, 493.04, "MTM"], [p, t, 510.48, "P/L"], [p, t, 558.75, "Code"]] as [number, number, number, string][]),
  [2, 77.72, 58.82, "Symbol"], [2, 77.72, 94.44, "Date/Time"], [2, 77.72, 182.26, "Quantity"], [2, 77.72, 241.57, "T."], [2, 77.72, 248.45, "Price"],
  [2, 77.72, 311, "Proceeds"], [2, 77.72, 347.29, "Comm"], [2, 77.72, 481.46, "MTM"], [2, 77.72, 558.75, "Code"], [2, 90.2, 58.82, "Forex"],
  [2, 654.07, 69.52, "Deposits"], [2, 654.07, 105.98, "Withdrawals"],
  [3, 42.66, 69.52, "Financial"], [3, 42.66, 100.03, "Instrument"], [3, 42.66, 135.7, "Information"],
  [3, 58.11, 58.82, "Symbol"], [3, 58.11, 253.78, "Conid"], [3, 58.11, 307.99, "Security"], [3, 58.11, 335.01, "ID"], [3, 58.11, 378.99, "Underlying"],
  [3, 58.11, 429.19, "Listing"], [3, 58.11, 451.03, "Exch"], [3, 58.11, 482.77, "Multiplier"], [3, 58.11, 553.16, "Code"],
  [3, 163.28, 69.52, "Codes"], [4, 55.14, 69.52, "Notes/Legal"], [4, 55.14, 109.55, "Notes"],
];
for (const [p, t, x, testo] of chiare) {
  let n = 0;
  for (const l of [c.pagine[p].p, c.pagine[p].p3]) for (const w of l) if (Math.abs(w[3] - t) < 0.5 && Math.abs(w[1] - x) < 1) { w[0] = testo; n++; }
  if (!n) throw new Error(`non trovata ${p} ${t} ${x}`);
}
// coppia del cambio (simbolo cancellato dall'anonimizzazione)
for (const l of [c.pagine[2].p, c.pagine[2].p3]) for (const w of l) if (w[0] === "XXX.XXX" && w[1] < 60) w[0] = "EUR.USD";
const pag = pagineDaCampione(c, { cifre: true });
check("riconosciuto", eAttivitaIbkrPdf(pag) && riconosci(pag) === "ibkr", riconosci(pag));
const l = leggiIbkrPdf(pag, "ibkr.pdf");
const per: Record<string, number> = {};
for (const m of l.movimenti) per[`${m.conto} ${m.tipo}`] = (per[`${m.conto} ${m.tipo}`] ?? 0) + 1;
console.log(per, l.controlli, l.movimenti.filter((m) => m.isin).slice(0, 2));
check("10 acquisti di ETF in dollari con ISIN e quote", per["IBKR USD Acquisto titoli"] === 10
  && l.movimenti.filter((m) => m.isin).every((m) => /^XX1{10}$/.test(m.isin) && m.quote! > 0 && m.valuta === "USD" && m.importo < 0), per);
check("nome e borsa dello strumento", l.movimenti.find((m) => m.isin)?.strumento?.nome.startsWith("XXXXX"));
check("40 cambi EUR.USD (due movimenti ciascuno)", per["IBKR EUR Cambio valuta"] === 40 && per["IBKR USD Cambio valuta"] === 40, per);
check("commissioni dei cambi in USD", (per["IBKR USD Commissioni"] ?? 0) > 0 && !per["IBKR EUR Commissioni"], per);
check("6 versamenti in euro", per["IBKR EUR Versamento"] === 6, per);
check("periodo dell'estratto", l.controlli.data_inizio === "2025-01-01" && l.controlli.data_fine === "2025-12-11", l.controlli);
check("sezioni per valuta dal Cash Report", JSON.stringify(l.controlli.sezioni?.map((z) => [z.conto, z.saldo_finale_dichiarato])) === '[["IBKR USD",11.11],["IBKR EUR",1.11]]', l.controlli.sezioni);
const t = l.movimenti.find((m) => m.tipo === "Acquisto titoli")!;
check("data dell'operazione", t.data === "2025-11-11", t.data);
check("importo = incasso + commissione, quote", t.importo === -1112.22 && t.quote === 111 && t.descrizione.includes("@ 11.2025 USD"), t);
const fx = l.movimenti.filter((m) => m.tipo === "Cambio valuta");
check("primo cambio: euro venduti e dollari comprati", fx[0].conto === "IBKR EUR" && fx[0].importo === -11111 && fx[1].conto === "IBKR USD" && fx[1].importo === 11111.11, fx.slice(0, 2));
// attraverso il lettore dei PDF dell'app
const ll = leggi(pag, "ibkr.pdf");
check("leggi() -> formato ibkr", ll.formato === "ibkr" && ll.movimenti.length === l.movimenti.length);

// PDF con gli stessi dati del CSV di prova: stessi movimenti e la liquidità torna
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const { leggiPdf } = await import("../src/core/pdftext");
const { leggiIbkrCsv } = await import("../src/core/ibkr");
const pp = await leggiPdf(pdfjs as any, new Uint8Array(fs.readFileSync("test/tabelle/ibkr_activity.pdf")));
const dalPdf = leggiIbkrPdf(pp, "x"), dalCsv = leggiIbkrCsv(fs.readFileSync("test/tabelle/ibkr_activity.csv", "utf8"), "x");
const firma = (m: any) => JSON.stringify([m.data, m.conto, m.tipo, m.importo, m.isin, m.quote, m.strumento ?? null, m.categoria]);
console.log(dalPdf.movimenti.map(firma), dalPdf.controlli.sezioni);
check("PDF = CSV", JSON.stringify(dalPdf.movimenti.map(firma)) === JSON.stringify(dalCsv.movimenti.map(firma)), dalCsv.movimenti.map(firma));
check("PDF: la liquidità torna", JSON.stringify(dalPdf.controlli.sezioni) === JSON.stringify(dalCsv.controlli.sezioni)
  && dalPdf.controlli.sezioni!.every((z) => z.saldo_finale_dichiarato === z.saldo_finale_calcolato), dalPdf.controlli.sezioni);
check("PDF: periodo", dalPdf.controlli.data_inizio === "2026-11-01" && dalPdf.controlli.data_fine === "2026-12-26");

console.log(errori ? `\n${errori} KO` : "\ntutto ok");
process.exit(errori ? 1 : 0);
