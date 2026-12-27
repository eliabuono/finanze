/**
 * Interactive Brokers: «Activity Statement» in CSV o in PDF (Performance & Reports › Statements › Activity).
 *
 * Il file è fatto di sezioni, ogni riga comincia con il nome della sezione e con Header/Data/Total:
 *   Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,...,Proceeds,Comm/Fee,...
 *   Trades,Data,Order,Stocks,USD,VOO,"2026-11-05, 10:12:01",2,500.1,...,-1000.2,-1,...
 * Si leggono le sezioni che muovono la liquidità (compravendite, cambi, versamenti, dividendi, ritenute,
 * commissioni, interessi): un conto per valuta («IBKR EUR», «IBKR USD»), come Revolut. Gli ISIN e i nomi
 * degli strumenti vengono da «Financial Instrument Information». Il controllo: per ogni valuta, liquidità
 * iniziale + movimenti = liquidità finale del «Cash Report».
 * Il PDF ha le stesse sezioni, come tabelle: si ricostruiscono le stesse righe del CSV e si leggono allo stesso modo.
 */
import { righe, type Pagina, type Parola } from "./pdftext";
import type { Controlli, MovimentoLetto } from "./tipi";

export const contoIbkr = (valuta: string) => `IBKR ${valuta.toUpperCase()}`;

const r2 = (x: number) => Math.round(x * 100) / 100;

function righeCsv(testo: string): string[][] {
  const out: string[][] = [];
  let riga: string[] = [], cur = "", virg = false;
  const t = testo.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (virg) {
      if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') virg = false;
      else cur += c;
    } else if (c === '"') virg = true;
    else if (c === ",") { riga.push(cur.trim()); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      riga.push(cur.trim()); cur = "";
      if (riga.some((x) => x)) out.push(riga);
      riga = [];
    } else cur += c;
  }
  riga.push(cur.trim());
  if (riga.some((x) => x)) out.push(riga);
  return out;
}

/** È un Activity Statement di Interactive Brokers in CSV? */
export function eIbkrCsv(testo: string): boolean {
  const prima = testo.replace(/^\uFEFF/, "").split(/\r?\n/).find((r) => r.trim()) ?? "";
  return /^"?Statement"?,"?(Header|Data)"?,/.test(prima) && /Interactive Brokers|Activity Statement|Cash Report|Trades,/i.test(testo.slice(0, 20000));
}

/** «Transaction History» in PDF (portale IBKR): senza ISIN e senza saldi, si chiede l'Activity Statement. */
export function eStoricoIbkr(pagine: Pagina[]): boolean {
  const t = pagine.slice(0, 2).map((p) => p.testo).join("\n");
  return /Transaction History/i.test(t) && /Net Amount/i.test(t) && /Transaction Type/i.test(t) && /Commission/i.test(t);
}

const num = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const t = s.replace(/[,\s]/g, "");
  if (!t || t === "--" || t === "-") return null;
  const v = parseFloat(t);
  return Number.isFinite(v) ? v : null;
};

const MESI: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9,
  october: 10, november: 11, december: 12 };
const iso = (a: number, m: number, g: number) => `${a}-${String(m).padStart(2, "0")}-${String(g).padStart(2, "0")}`;

/** «2026-11-05», «2026-11-05, 10:12:01», «20261105», «11/05/2026», «November 30, 2026» */
function data(s: string | undefined): string | null {
  if (!s) return null;
  let m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return iso(+m[3], +m[1], +m[2]);
  if ((m = s.match(/([A-Za-z]+) (\d{1,2}), (\d{4})/)) && MESI[m[1].toLowerCase()]) return iso(+m[3], MESI[m[1].toLowerCase()], +m[2]);
  return null;
}

/** Simbolo di Yahoo Finance dalla borsa di quotazione di IBKR (vuoto: lo si cerca per ISIN). */
const SUFFISSI: Record<string, string> = {
  NASDAQ: "", NYSE: "", ARCA: "", AMEX: "", BATS: "", IEX: "", NYSEARCA: "", NYSENAT: "",
  IBIS: ".DE", IBIS2: ".DE", XETRA: ".DE", FWB: ".F", FWB2: ".F", SWB: ".SG", SBF: ".PA", AEB: ".AS", ENEXT: ".PA",
  "ENEXT.BE": ".BR", BVME: ".MI", "BVME.ETF": ".MI", LSE: ".L", LSEETF: ".L", EBS: ".SW", VSE: ".VI", BM: ".MC",
  TSE: ".TO", ASX: ".AX", SEHK: ".HK",
};
function tickerYahoo(simbolo: string, borsa: string, isin: string): string {
  const b = borsa.toUpperCase();
  if (!(b in SUFFISSI)) return "";
  if (SUFFISSI[b] === "" && !/^US/.test(isin) && isin) return ""; // ETF europeo quotato negli USA? meglio cercarlo
  return simbolo.replace(/\s+/g, "-") + SUFFISSI[b];
}

/** Sezioni che muovono la liquidità, oltre alle compravendite: tipo, categoria proposta. */
const SEZIONI_CASSA: Record<string, [string, string]> = {
  "Deposits & Withdrawals": ["", "Trasferimento interno"],
  "Dividends": ["Dividendo", "Interessi e premi"],
  "Payment In Lieu Of Dividends": ["Dividendo", "Interessi e premi"],
  "Withholding Tax": ["Ritenuta", "Tasse e imposte"],
  "871(m) Withholding": ["Ritenuta", "Tasse e imposte"],
  "Fees": ["Commissioni", "Commissioni banca"],
  "Other Fees": ["Commissioni", "Commissioni banca"],
  "Transaction Fees": ["Commissioni", "Commissioni banca"],
  "Commission Adjustments": ["Commissioni", "Commissioni banca"],
  "Advisor Fees": ["Commissioni", "Commissioni banca"],
  "Interest": ["Interessi", "Interessi e premi"],
  "Broker Interest Paid": ["Interessi", "Commissioni banca"],
  "Broker Interest Received": ["Interessi", "Interessi e premi"],
  "Bond Interest Paid": ["Interessi", "Interessi e premi"],
  "Bond Interest Received": ["Interessi", "Interessi e premi"],
};

export interface EsitoIbkr { movimenti: MovimentoLetto[]; controlli: Controlli; ignorate: string[] }

/** Una riga di una sezione: nomi delle colonne e valori (dal CSV o dalle tabelle del PDF). */
type Dato = { sez: string; h: string[]; r: string[] };

export function leggiIbkrCsv(testo: string, fonte: string): EsitoIbkr {
  const intest = new Map<string, string[]>();
  const dati: Dato[] = [];
  for (const r of righeCsv(testo)) {
    const [sez, tipo] = r;
    if (tipo === "Header") intest.set(sez, r.slice(2));
    else if (tipo === "Data" && intest.has(sez)) dati.push({ sez, h: intest.get(sez)!, r: r.slice(2) });
  }
  return elabora(dati, fonte);
}

function elabora(dati: Dato[], fonte: string): EsitoIbkr {
  const campo = (d: { h: string[]; r: string[] }, ...nomi: (string | RegExp)[]) => {
    for (const n of nomi) {
      const i = d.h.findIndex((x) => (typeof n === "string" ? x.toLowerCase() === n.toLowerCase() : n.test(x)));
      if (i >= 0) return d.r[i] ?? "";
    }
    return undefined;
  };
  // intestazione: periodo e valuta di base
  let dal: string | null = null, al: string | null = null, base = "EUR";
  for (const d of dati) {
    const nome = campo(d, "Field Name"), val = campo(d, "Field Value") ?? "";
    if (d.sez === "Statement" && nome === "Period") {
      const p = val.split(/\s+-\s+/);
      dal = data(p[0]); al = data(p[p.length - 1]);
    }
    if (d.sez === "Account Information" && nome === "Base Currency" && /^[A-Z]{3}$/.test(val)) base = val;
  }
  // strumenti: simbolo -> ISIN, nome, borsa
  const strumenti = new Map<string, { isin: string; nome: string; borsa: string }>();
  for (const d of dati) {
    if (d.sez !== "Financial Instrument Information") continue;
    const sim = campo(d, "Symbol") ?? "";
    const isin = (campo(d, "Security ID") ?? "").toUpperCase();
    for (const s of sim.split(/,\s*/)) if (s) strumenti.set(s, { isin: /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) ? isin : "", nome: campo(d, "Description") ?? s, borsa: campo(d, "Listing Exch") ?? "" });
  }
  const movimenti: MovimentoLetto[] = [];
  const aggiungi = (p: Partial<MovimentoLetto> & { data: string; valuta: string; importo: number; tipo: string; descrizione: string }) => {
    if (!p.importo && !p.quote) return;
    movimenti.push({ conto: contoIbkr(p.valuta), categoria: "", isin: "", quote: null, saldo: null, fonte, ...p,
      valuta: p.valuta === "EUR" ? undefined : p.valuta, importo: r2(p.importo), descrizione: p.descrizione.replace(/\s+/g, " ").trim() });
  };
  const ignorate = new Set<string>();

  // compravendite e cambi: si prendono gli ordini (con i dettagli visibili ci sono anche le singole esecuzioni e i lotti)
  const trades = dati.filter((d) => d.sez === "Trades");
  const conOrdini = trades.some((d) => campo(d, "DataDiscriminator") === "Order");
  for (const d of trades) {
    const disc = campo(d, "DataDiscriminator") ?? "Order";
    if (conOrdini ? disc !== "Order" : disc !== "Trade" && disc !== "Order") continue;
    const cat = campo(d, "Asset Category") ?? "";
    const valuta = (campo(d, "Currency") ?? base).toUpperCase();
    const sim = campo(d, "Symbol") ?? "";
    const giorno = data(campo(d, "Date/Time", "TradeDate", "Date"));
    const q = num(campo(d, "Quantity")) ?? 0;
    const prezzo = num(campo(d, "T. Price", "TradePrice", "Price"));
    const incasso = num(campo(d, "Proceeds")) ?? 0;
    const hComm = d.h.find((x) => /^Comm/i.test(x)) ?? "";
    const comm = num(campo(d, hComm)) ?? 0;
    const valComm = (hComm.match(/^Comm in ([A-Z]{3})$/i)?.[1] ?? valuta).toUpperCase();
    if (!giorno) continue;
    if (/forex/i.test(cat)) {
      // EUR.USD con quantità +1000: compri 1000 EUR, paghi in USD (Proceeds, negativo)
      const [v1, v2] = sim.split(".");
      if (!v1 || !v2) continue;
      const desc = `Cambio valuta ${sim}${prezzo ? ` @ ${prezzo}` : ""}`;
      aggiungi({ data: giorno, valuta: v1.toUpperCase(), importo: q, tipo: "Cambio valuta", descrizione: desc, categoria: "Trasferimento interno" });
      aggiungi({ data: giorno, valuta: (v2 || valuta).toUpperCase(), importo: incasso, tipo: "Cambio valuta", descrizione: desc, categoria: "Trasferimento interno" });
      if (comm) aggiungi({ data: giorno, valuta: valComm, importo: comm, tipo: "Commissioni", descrizione: `Commissione cambio ${sim}`, categoria: "Commissioni banca" });
      continue;
    }
    const info = strumenti.get(sim);
    const titolo = /stock|fund|etf|bond|warrant|certificate/i.test(cat);
    const isin = titolo ? info?.isin || sim : "";
    const compra = q > 0;
    const nome = info?.nome ?? sim;
    const desc = `${compra ? "Acquisto titoli" : "Vendita titoli"} ${isin || sim} ${nome}, quantità ${Math.abs(q)}${prezzo !== null ? ` @ ${prezzo} ${valuta}` : ""}`;
    const insieme = valComm === valuta;
    aggiungi({ data: giorno, valuta, importo: incasso + (insieme ? comm : 0), tipo: compra ? "Acquisto titoli" : "Vendita titoli", descrizione: desc,
      isin, quote: isin ? q : null, ...(isin && info ? { strumento: { nome: info.nome, ticker: tickerYahoo(sim, info.borsa, info.isin) } } : {}) });
    if (!insieme && comm) aggiungi({ data: giorno, valuta: valComm, importo: comm, tipo: "Commissioni", descrizione: `Commissione ${sim}`, categoria: "Commissioni banca" });
  }

  // le altre sezioni con la liquidità
  for (const d of dati) {
    if (d.sez === "Trades") continue;
    const s = SEZIONI_CASSA[d.sez];
    if (!s) continue;
    const valuta = (campo(d, "Currency") ?? "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(valuta)) continue; // righe «Total», «Total in EUR»...
    const giorno = data(campo(d, "Settle Date", "Date", "Date/Time", "Report Date"));
    const imp = num(campo(d, "Amount"));
    if (!giorno || imp === null) continue;
    const desc = campo(d, "Description") ?? d.sez;
    const tipo = s[0] || (imp >= 0 ? "Versamento" : "Prelievo");
    aggiungi({ data: giorno, valuta, importo: imp, tipo, descrizione: `${tipo} | ${desc}`, categoria: s[1] });
  }
  for (const d of dati) if (/^(Corporate Actions|Transfers|Option Exercises|Grant Activity)/i.test(d.sez)) ignorate.add(d.sez);

  movimenti.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));

  // controllo: per ogni valuta liquidità iniziale + movimenti = liquidità finale (Cash Report)
  const cassa = new Map<string, { inizio: number | null; fine: number | null }>();
  for (const d of dati) {
    if (d.sez !== "Cash Report") continue;
    const voce = campo(d, "Currency Summary") ?? "";
    const valuta = (campo(d, "Currency") ?? "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(valuta)) continue;
    const tot = num(campo(d, "Total"));
    const c = cassa.get(valuta) ?? { inizio: null, fine: null };
    if (/^Starting Cash$/i.test(voce)) c.inizio = tot;
    if (/^Ending Cash$/i.test(voce)) c.fine = tot;
    cassa.set(valuta, c);
  }
  const sezioni: NonNullable<Controlli["sezioni"]> = [];
  const valute = new Set([...cassa.keys(), ...movimenti.map((m) => m.valuta ?? "EUR")]);
  for (const v of [...valute].sort((a, b) => (a === base ? -1 : b === base ? 1 : a.localeCompare(b)))) {
    const c = cassa.get(v);
    const somma = movimenti.filter((m) => (m.valuta ?? "EUR") === v).reduce((x, m) => x + m.importo, 0);
    if (!c && !somma) continue;
    if (c && !c.inizio && !c.fine && !movimenti.some((m) => (m.valuta ?? "EUR") === v)) continue; // valuta mai usata
    sezioni.push({ conto: contoIbkr(v), valuta: v, saldo_finale_dichiarato: c?.fine ?? null,
      saldo_finale_calcolato: c?.inizio != null ? r2(c.inizio + somma) : null });
  }
  const date = movimenti.map((m) => m.data);
  const controlli: Controlli = {
    data_inizio: dal ?? date[0] ?? null, data_fine: al ?? date[date.length - 1] ?? null,
    somma_importi: r2(movimenti.reduce((x, m) => x + m.importo, 0)), sezioni,
  };
  return { movimenti, controlli, ignorate: [...ignorate] };
}

// ------------------------------------------------------------------ Activity Statement in PDF

export function eAttivitaIbkrPdf(pagine: Pagina[]): boolean {
  const t = (pagine[0]?.testo ?? "") + "\n" + (pagine[1]?.testo ?? "");
  return /Activity Statement/i.test(t) && /Interactive Brokers|Base Currency|Cash Report/i.test(t);
}

type Pezzo = { testo: string; x0: number; x1: number };
const RE_NUM = /^\(?[-+]?[\d,]*\.?\d+\)?%?$|^--$/;
const RE_TITOLO_NOTA = /^\d+\.$/;

/** Parole di una riga unite in frasi (celle): spazio normale tra le parole, spazio largo tra le colonne. */
function celle(riga: Parola[]): Pezzo[] {
  const out: Pezzo[] = [];
  for (const w of [...riga].sort((a, b) => a.x0 - b.x0)) {
    const u = out[out.length - 1];
    const numero = RE_NUM.test(w.text);
    const data = /^\d{4}-\d{2}-\d{2}/.test(w.text); // la data comincia sempre una cella
    if (u && w.x0 - u.x1 < 2.6 && !data && !(numero && RE_NUM.test(u.testo.split(" ").pop()!))) { u.testo += " " + w.text; u.x1 = Math.max(u.x1, w.x1); }
    else out.push({ testo: w.text, x0: w.x0, x1: w.x1 });
  }
  return out;
}

const centro = (p: { x0: number; x1: number }) => (p.x0 + p.x1) / 2;
const SEZIONI_TABELLA = new Set(["Trades", "Financial Instrument Information", ...Object.keys(SEZIONI_CASSA)]);

export function leggiIbkrPdf(pagine: Pagina[], fonte: string): EsitoIbkr {
  const dati: Dato[] = [];
  const t1 = pagine[0]?.testo ?? "";
  const per = t1.match(/([A-Z][a-z]+ \d{1,2}, \d{4})\s*-\s*([A-Z][a-z]+ \d{1,2}, \d{4})/);
  if (per) dati.push({ sez: "Statement", h: ["Field Name", "Field Value"], r: ["Period", `${per[1]} - ${per[2]}`] });
  let sez = "";
  let colonne: Pezzo[] = [];
  let intest = "";
  let valuta = "", categoria = "";
  for (const pag of pagine) {
    for (const riga of righe(pag.parole, 2.5)) {
      const cs = celle(riga);
      if (!cs.length) continue;
      const testo = cs.map((c) => c.testo).join(" ");
      // titolo di una sezione: a sinistra, rientrato rispetto alle tabelle
      if (riga[0].x0 >= 66 && riga[0].x0 <= 73 && !RE_TITOLO_NOTA.test(riga[0].text) && !/^\d/.test(riga[0].text)) {
        sez = testo.split(" | ")[0].trim(); colonne = []; intest = ""; valuta = ""; categoria = "";
        continue;
      }
      if (/^Total\b/.test(testo)) continue;
      if (sez === "Account Information" && cs.length >= 2) {
        dati.push({ sez, h: ["Field Name", "Field Value"], r: [cs[0].testo, cs.slice(1).map((c) => c.testo).join(" ")] });
        continue;
      }
      if (sez === "Cash Report") {
        if (cs.length === 1) { valuta = /^[A-Z]{3}$/.test(cs[0].testo) ? cs[0].testo : /Base Currency/i.test(cs[0].testo) ? "Base Currency Summary" : valuta; continue; }
        const n = cs.find((c) => RE_NUM.test(c.testo) && c !== cs[0]);
        if (n && valuta) dati.push({ sez, h: ["Currency Summary", "Currency", "Total"], r: [cs[0].testo, valuta, n.testo] });
        continue;
      }
      if (!SEZIONI_TABELLA.has(sez)) continue;
      const numeri = cs.filter((c) => RE_NUM.test(c.testo)).length;
      // intestazione delle colonne (anche ripetuta in cima alla pagina dopo)
      if (!numeri && cs.length >= 3 && /\b(Symbol|Date|Description|Amount)\b/.test(testo)) {
        if (testo !== intest) { colonne = cs; intest = testo; }
        continue;
      }
      if (!colonne.length) continue;
      if (cs.length === 1 && !numeri) {
        // sottotitoli: la valuta (USD) o la categoria (Stocks, Forex, Other Fees)
        if (/^[A-Z]{3}$/.test(cs[0].testo)) valuta = cs[0].testo; else categoria = cs[0].testo;
        continue;
      }
      if (!numeri && sez !== "Financial Instrument Information") continue;
      // ogni cella nella colonna con il centro più vicino
      const r: string[] = colonne.map(() => "");
      for (const c of cs) {
        let best = 0;
        colonne.forEach((h, i) => { if (Math.abs(centro(h) - centro(c)) < Math.abs(centro(colonne[best]) - centro(c))) best = i; });
        r[best] = r[best] ? r[best] + " " + c.testo : c.testo;
      }
      const h = colonne.map((c) => c.testo);
      if (sez === "Trades") dati.push({ sez, h: ["DataDiscriminator", "Asset Category", "Currency", ...h], r: ["Order", categoria, valuta, ...r] });
      else if (sez === "Financial Instrument Information") dati.push({ sez, h: ["Asset Category", ...h], r: [categoria, ...r] });
      else dati.push({ sez, h: ["Currency", ...h], r: [valuta, ...r] });
    }
  }
  return elabora(dati, fonte);
}
