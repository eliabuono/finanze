/**
 * Lettore generico degli estratti conto in PDF, per le banche che l'app non conosce (o che hanno cambiato formato).
 *
 * Cerca la tabella dei movimenti dalla riga di intestazione (Data, Descrizione, Uscite/Entrate o Importo, Saldo...),
 * ricava le colonne dalla posizione delle intestazioni e legge, riga per riga, data, importo e descrizione.
 * La descrizione può stare sotto la data (Intesa, Revolut, Fineco) o tutto intorno (UniCredit, lista Intesa).
 * Alla fine controlla i conti: saldo iniziale + movimenti = saldo finale, oppure la colonna del saldo riga per riga.
 * Solo se il controllo torna il risultato si considera affidabile.
 */
import { righe, type Pagina, type Parola } from "./pdftext";
import type { Controlli, MovimentoLetto } from "./tipi";

// ------------------------------------------------------------------ riconoscimento di date e importi
const MESI: Record<string, number> = {
  gen: 1, feb: 2, mar: 3, apr: 4, mag: 5, giu: 6, lug: 7, ago: 8, set: 9, ott: 10, nov: 11, dic: 12,
  gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10,
  novembre: 11, dicembre: 12, jan: 1, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const iso = (a: number, m: number, g: number) => `${a}-${String(m).padStart(2, "0")}-${String(g).padStart(2, "0")}`;
const valida = (a: number, m: number, g: number) => a >= 1990 && a <= 2100 && m >= 1 && m <= 12 && g >= 1 && g <= 31;

/** Data all'inizio di una riga: «01.10.2024», «01/10/24», «2024-10-01», «1 ott 2024». Restituisce anche quante parole usa. */
export function dataInizio(ws: Parola[]): { data: string; n: number } | null {
  const t = ws[0]?.text ?? "";
  let m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/);
  if (m) {
    const a = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return valida(a, +m[2], +m[1]) ? { data: iso(a, +m[2], +m[1]), n: 1 } : null;
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return valida(+m[1], +m[2], +m[3]) ? { data: iso(+m[1], +m[2], +m[3]), n: 1 } : null;
  if (/^\d{1,2}$/.test(t) && ws.length >= 3) {
    const mese = MESI[ws[1].text.toLowerCase().replace(/\.$/, "")];
    const a = ws[2].text;
    if (mese && /^\d{4}$/.test(a) && valida(+a, mese, +t)) return { data: iso(+a, mese, +t), n: 3 };
  }
  return null;
}

const RE_IMPORTO = /^[-+]?[€$£]?\s?(\d{1,3}([.'’ ]\d{3})+|\d+)([,.]\d{2})[€$£]?-?$/;
export const eImporto = (t: string) => RE_IMPORTO.test(t.trim());

/** «1.234,56», «-1,234.56», «12,30€», «45,00-» (meno in fondo) -> numero con segno. */
export function numero(t: string): number {
  let s = t.trim().replace(/[€$£\s'’]/g, "");
  let neg = false;
  if (s.endsWith("-")) { neg = true; s = s.slice(0, -1); }
  if (s.startsWith("-")) { neg = true; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  const dec = s.length - 3;
  const intero = s.slice(0, dec).replace(/[.,]/g, "");
  const v = parseFloat(intero + "." + s.slice(dec + 1));
  return neg ? -v : v;
}

/** Righe di testo, con gli importi spezzati in più parole rimessi insieme («3,» «37» -> «3,37»). */
function lineeTesto(ws: Parola[]): Parola[][] {
  return righe(ws, 2).map((l) => {
    const out: Parola[] = [];
    for (const w0 of l) {
      // alcuni PDF usano caratteri di controllo come separatore delle migliaia
      const w = { ...w0, text: w0.text.replace(/[\u0000-\u001f]/g, "") };
      if (!w.text) continue;
      const p = out[out.length - 1];
      // «1.» «387,» «77» -> «1.387,77»: pezzi di numero attaccati, il primo finisce con un separatore
      // (o «1» «387,» con le migliaia separate da uno spazio)
      if (p && w.x0 - p.x1 < 3 && /^\d[\d.,]*([€$£]|-)?$/.test(w.text)
        && (/^[-+]?[€$£]?(\d[\d.,]*)?\d[,.]$/.test(p.text) || (/^[-+]?[€$£]?\d{1,3}$/.test(p.text) && /^\d{3}[,.]/.test(w.text)))) {
        out[out.length - 1] = { ...p, text: p.text + w.text, x1: w.x1 };
      } else out.push(w);
    }
    return out;
  });
}

// ------------------------------------------------------------------ colonne
type Tipo = "data" | "valuta" | "desc" | "uscite" | "entrate" | "importo" | "saldo" | "categoria" | "tipo" | "altro";
interface Colonna { tipo: Tipo; x0: number; x1: number; testo: string; }

const PAROLE: [Tipo, RegExp][] = [
  ["data", /^(data|date|datum|fecha)$/i],
  ["valuta", /^(valuta|val\.?)$/i],
  ["uscite", /^(uscite|uscita|addebiti|addebito|dare|debit|debits|debito|prelievi|pagamenti|withdrawals)$/i],
  ["entrate", /^(entrate|entrata|accrediti|accredito|avere|credit|credits|versamenti|incassi|deposits)$/i],
  ["importo", /^(importo|importi|amount|betrag|ammontare)$/i],
  ["saldo", /^(saldo|balance|disponibilità|disponibilita)$/i],
  ["desc", /^(descrizione|description|causale|dettaglio|dettagli|details|transazione|beneficiario|movimento|operazione|controparte)$/i],
  ["categoria", /^(categoria|category)$/i],
  ["tipo", /^(tipo|type|tipologia)$/i],
];
const tipoParola = (t: string): Tipo | null => {
  const p = t.replace(/[():.,]+$/, "").replace(/^\(/, "");
  for (const [k, re] of PAROLE) if (re.test(p)) return k;
  return null;
};

/**
 * Riga di intestazione: deve avere una colonna data e almeno una colonna di importi. Le parole sulla stessa riga
 * vicine tra loro formano una frase («Denaro in uscita»), le parole su righe vicine alla stessa altezza orizzontale
 * formano una colonna («DATA» sopra «CONTABILE»).
 */
function intestazione(linee: Parola[][], i: number): { colonne: Colonna[]; fine: number } | null {
  const centro = linee[i];
  const tipiCentro = centro.map((w) => tipoParola(w.text));
  if (!tipiCentro.some((t) => t === "uscite" || t === "entrate" || t === "importo" || t === "saldo" || t === "data")) return null;
  // righe vicine (intestazioni su più righe), senza importi né date
  const vicine = linee.filter((l) => Math.abs(l[0].top - centro[0].top) <= 10
    && !l.some((w) => eImporto(w.text) || /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(w.text)));
  if (!vicine.includes(centro)) return null;
  // frasi sulla stessa riga
  const frasi: { parole: Parola[] }[] = [];
  for (const l of vicine) {
    let cur: Parola[] = [];
    for (const w of l) {
      if (cur.length && w.x0 - cur[cur.length - 1].x1 > 6) { frasi.push({ parole: cur }); cur = []; }
      cur.push(w);
    }
    if (cur.length) frasi.push({ parole: cur });
  }
  // frasi su righe diverse che si sovrappongono in orizzontale -> stessa colonna
  const gruppi: Parola[][] = [];
  for (const f of frasi.sort((a, b) => a.parole[0].x0 - b.parole[0].x0)) {
    const x0 = f.parole[0].x0, x1 = f.parole[f.parole.length - 1].x1;
    const g = gruppi.find((g) => { const gx0 = Math.min(...g.map((w) => w.x0)), gx1 = Math.max(...g.map((w) => w.x1)); return x0 < gx1 - 2 && x1 > gx0 + 2 && !g.some((w) => Math.abs(w.top - f.parole[0].top) < 2); });
    if (g) g.push(...f.parole); else gruppi.push([...f.parole]);
  }
  const ordine: Tipo[] = ["data", "valuta", "uscite", "entrate", "importo", "saldo", "categoria", "tipo", "desc"];
  const colonne: Colonna[] = gruppi.map((g) => {
    const tipi = g.map((w) => tipoParola(w.text)).filter(Boolean) as Tipo[];
    let tipo: Tipo = "altro";
    for (const t of ordine) if (tipi.includes(t)) { tipo = t; break; }
    // «Money in» / «Money out» (Revolut in inglese)
    const frase = g.map((w) => w.text).join(" ");
    if (/\bmoney\s+out\b/i.test(frase)) tipo = "uscite";
    else if (/\bmoney\s+in\b/i.test(frase)) tipo = "entrate";
    return { tipo, x0: Math.min(...g.map((w) => w.x0)), x1: Math.max(...g.map((w) => w.x1)), testo: g.sort((a, b) => a.top - b.top || a.x0 - b.x0).map((w) => w.text).join(" ") };
  }).sort((a, b) => a.x0 - b.x0);
  // la prima colonna data è la data dell'operazione, le altre (e «valuta») la data valuta
  let primaData = true;
  for (const c of colonne) if (c.tipo === "data" || c.tipo === "valuta") { c.tipo = primaData ? "data" : "valuta"; primaData = false; }
  // «operazione» da sola è la descrizione solo se non è sotto la data
  const haData = colonne.some((c) => c.tipo === "data");
  const haImporti = colonne.some((c) => c.tipo === "uscite" || c.tipo === "entrate" || c.tipo === "importo");
  if (!haData || !haImporti) return null;
  if (!colonne.some((c) => c.tipo === "desc")) {
    // senza intestazione della descrizione: la colonna di testo più larga dopo la data
    const dopo = colonne.filter((c) => c.tipo === "altro" && c.x0 > colonne.find((x) => x.tipo === "data")!.x0);
    if (!dopo.length) return null;
    dopo[0].tipo = "desc";
  }
  const fine = Math.max(...vicine.map((l) => Math.max(...l.map((w) => w.bottom))));
  return { colonne, fine };
}

const eColImporto = (t: Tipo) => t === "uscite" || t === "entrate" || t === "importo" || t === "saldo";

/** Colonna (di importi) a cui appartiene un importo: quella con cui è allineato a sinistra o a destra. */
function colonnaImporto(w: Parola, colonne: Colonna[]): Colonna | null {
  let best: Colonna | null = null, d = Infinity;
  for (const c of colonne) {
    if (!eColImporto(c.tipo)) continue;
    const dist = Math.min(Math.abs(w.x0 - c.x0), Math.abs(w.x1 - c.x1), Math.abs((w.x0 + w.x1) / 2 - (c.x0 + c.x1) / 2));
    if (dist < d) { d = dist; best = c; }
  }
  return d <= 45 ? best : null;
}

/** Colonna di testo che contiene una parola: da dove inizia la sua intestazione fino all'inizio della successiva. */
function colonnaTesto(w: Parola, colonne: Colonna[]): Colonna | null {
  let c: Colonna | null = null;
  for (const x of colonne) if (w.x0 >= x.x0 - 6) c = x;
  return c;
}

// ------------------------------------------------------------------ saldi dichiarati
const RE_INIZ = /saldo\s+(iniziale|di apertura|precedente|contabile iniziale)|opening balance|saldo inizio/i;
const RE_FIN = /saldo\s+(finale|di chiusura|contabile finale|al termine)|closing balance|saldo fine/i;
const RE_CHIUS_PAROLA = /^(finale|chiusura|closing)$/i;

function segnoSaldo(testo: string, v: number) { return /\bDEBITO\b|\bA DEBITO\b|\bDR\b/i.test(testo) && v > 0 ? -v : v; }

interface Saldi { iniziale: number | null; finale: number | null; dataFine: string | null; }

function cercaSaldi(linee: Parola[][], s: Saldi) {
  linee.forEach((l, i) => {
    const t = l.map((w) => w.text).join(" ");
    const imp = l.filter((w) => eImporto(w.text));
    const ini = RE_INIZ.test(t), fin = RE_FIN.test(t);
    const df = t.match(/(?:saldo finale|saldo di chiusura|closing balance)\s+al:?\s+(\d{1,2})[./-](\d{1,2})[./-](\d{4})/i);
    if (df) s.dataFine = iso(+df[3], +df[2], +df[1]);
    if (!ini && !fin && !/^saldo$/i.test(l[0].text)) return;
    if (imp.length && !(ini && fin)) {
      // saldo sulla stessa riga («Saldo iniziale al 30.09.2024 +557,43», «+12,34 Saldo finale in euro»)
      const v = segnoSaldo(t, numero(imp[imp.length - 1].text));
      // vale il primo saldo trovato: dopo possono esserci altri conti (per esempio il salvadanaio)
      if (ini && s.iniziale === null) s.iniziale = v;
      if (fin && s.finale === null) s.finale = v;
      return;
    }
    if (imp.length) return;
    // riepilogo: intestazione con «Saldo iniziale ... Saldo finale» e importi nella riga sotto, allineati
    const ancoraIni = ini ? l.find((w, k) => /^iniziale$/i.test(w.text) || (/^saldo$/i.test(w.text) && /^iniziale/i.test(l[k + 1]?.text ?? ""))) : null;
    let ancoraFin: Parola | null = null;
    for (const v of linee.filter((x) => Math.abs(x[0].top - l[0].top) <= 10)) {
      for (const w of v) if (RE_CHIUS_PAROLA.test(w.text)) { const k = v.indexOf(w); ancoraFin = k > 0 && /^(saldo|di)$/i.test(v[k - 1].text) ? (/^di$/i.test(v[k - 1].text) && k > 1 ? v[k - 2] : v[k - 1]) : w; }
    }
    const sotto = linee.slice(i + 1, i + 4).find((x) => x[0].top - l[0].top < 30 && x.filter((w) => eImporto(w.text)).length >= 2);
    if (!sotto) return;
    const importi = sotto.filter((w) => eImporto(w.text));
    const vicino = (a: Parola | null) => {
      if (!a) return null;
      let b: Parola | null = null, d = Infinity;
      for (const w of importi) { const x = Math.min(Math.abs(w.x0 - a.x0), Math.abs(w.x1 - a.x1)); if (x < d) { d = x; b = w; } }
      return d < 60 ? b : null;
    };
    const wi = vicino(ancoraIni ?? null), wf = vicino(ancoraFin);
    const ts = sotto.map((w) => w.text).join(" ");
    if (wi && s.iniziale === null) s.iniziale = segnoSaldo(ts, numero(wi.text));
    if (wf && s.finale === null) s.finale = segnoSaldo(ts, numero(wf.text));
  });
}

// ------------------------------------------------------------------ banca
const BANCHE = ["Intesa Sanpaolo", "UniCredit", "Fineco", "Revolut", "Satispay", "Trade Republic", "BNL", "BPER", "Banco BPM",
  "ING", "N26", "Hype", "BancoPosta", "Poste Italiane", "Postepay", "Mediolanum", "Widiba", "Credem", "Banca Sella", "Monte dei Paschi",
  "MPS", "Crédit Agricole", "Credit Agricole", "Deutsche Bank", "CheBanca", "Illimity", "Banca Ifis", "Buddybank", "Webank",
  "Banca Generali", "Allianz Bank", "Bunq", "Wise", "Isybank", "Flowe", "BCC", "Banca Popolare di Sondrio", "Banca Popolare",
  "Banca Profilo", "Banca Patrimoni Sella", "Unipol", "Banca di Credito Cooperativo", "Volksbank", "Sparkasse", "Cassa di Risparmio",
  "Banca Mediolanum", "Tinaba", "Vivid", "Qonto", "FinecoBank", "Intesa San Paolo", "XME"];
/** nomi diversi della stessa banca */
const ALIAS: Record<string, string> = { FinecoBank: "Fineco", "Intesa San Paolo": "Intesa Sanpaolo", XME: "Intesa Sanpaolo",
  "Banca Mediolanum": "Mediolanum", "Credit Agricole": "Crédit Agricole", "Poste Italiane": "BancoPosta", Postepay: "BancoPosta",
  MPS: "Monte dei Paschi", "Banca di Credito Cooperativo": "BCC" };

/** Banca citata nel documento: contano di più intestazione e piè di pagina (nei movimenti compaiono altre banche). */
export function bancaDalTesto(pagine: Pagina[]): string | null {
  const punti = new Map<string, number>();
  for (const p of pagine.slice(0, 2)) {
    for (const l of righe(p.parole, 2)) {
      const t = l.map((w) => w.text).join(" ");
      const peso = l[0].top < p.height * 0.2 || l[0].top > p.height * 0.85 ? 5 : 1;
      for (const b of BANCHE) {
        const re = new RegExp(`(?<![A-Za-z])${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z])`, b.length <= 4 ? "g" : "gi");
        const k = (t.match(re) ?? []).length;
        const nome = ALIAS[b] ?? b;
        if (k) punti.set(nome, (punti.get(nome) ?? 0) + k * peso);
      }
    }
  }
  let best: string | null = null, n = 0;
  for (const [b, k] of punti) if (k > n) { n = k; best = b; }
  return best;
}

// ------------------------------------------------------------------ lettura
export interface EsitoGenerico {
  movimenti: MovimentoLetto[];
  controlli: Controlli;
  /** il controllo dei saldi torna */
  affidabile: boolean;
  /** come si è controllato (o perché non si è potuto) */
  controllo: string;
  banca: string | null;
  colonne: string[];
}

type Riga = { top: number; data: string; importo: number; saldo: number | null; testo: string[]; conTesto: boolean; categoria: string; tipo: string; scartata?: boolean };
/** operazioni non andate a buon fine (riportate in alcuni estratti, come Satispay, ma senza effetto sul saldo) */
const RE_SCARTATA = /\b(rifiutat[oa]|annullat[oa]|non riuscit[oa]|fallit[oa]|stornat[oa]|declined|reverted|failed|cancell?ed)\b/i;

export function leggiGenerico(pagine: Pagina[], fonte: string, conto?: string): EsitoGenerico {
  const banca = bancaDalTesto(pagine);
  const nomeConto = conto || banca || "Altro conto";
  const saldi: Saldi = { iniziale: null, finale: null, dataFine: null };
  const tutte: Riga[] = [];
  const perPagina: Pagina2[] = [];
  let colonne: Colonna[] | null = null;
  let finito = false;
  let fineTabella: number | null = null;
  for (const pag of pagine) {
    const linee = lineeTesto(pag.parole);
    cercaSaldi(linee, saldi);
    if (finito) continue;
    let inizio = 0;
    for (let i = 0; i < linee.length; i++) {
      const h = intestazione(linee, i);
      if (h) { colonne = h.colonne; inizio = linee.findIndex((l) => l[0].top > h.fine + 1); break; }
    }
    if (!colonne || inizio < 0) continue;
    const C = colonne;
    const colDesc = C.find((c) => c.tipo === "desc")!;
    const primaNonData = C.find((c) => c.tipo !== "data" && c.tipo !== "valuta" && c.x0 > C.find((x) => x.tipo === "data")!.x0)!;
    const righePag: Riga[] = [];
    const descr: { top: number; testo: string; data: boolean }[] = [];
    for (const l of linee.slice(inizio)) {
      const t = l.map((w) => w.text).join(" ");
      if (intestazione([l], 0) && l.some((w) => tipoParola(w.text) === "desc")) continue; // intestazione ripetuta
      if (RE_FIN.test(t) && l.some((w) => eImporto(w.text))) { // fine della tabella: questo è il saldo finale del conto
        const imp = l.filter((w) => eImporto(w.text));
        fineTabella = segnoSaldo(t, numero(imp[imp.length - 1].text));
        finito = true; break;
      }
      if (RE_INIZ.test(t)) continue;
      const d = l[0].x0 < primaNonData.x0 - 2 ? dataInizio(l) : null;
      const resto = d ? l.slice(d.n) : l;
      // importi per colonna (se più importi cadono nella stessa colonna vince quello meglio allineato)
      const perCol = new Map<Colonna, Parola>();
      const testoW: Parola[] = [];
      const categoria: Parola[] = [], tipo: Parola[] = [];
      for (const w of resto) {
        if (eImporto(w.text)) {
          const c = colonnaImporto(w, C);
          if (c) { const p = perCol.get(c); if (!p || Math.abs(w.x1 - c.x1) < Math.abs(p.x1 - c.x1)) perCol.set(c, w); continue; }
        }
        const c = colonnaTesto(w, C);
        if (!c || /^[€$£]$/.test(w.text)) continue;
        if (c === colDesc) testoW.push(w);
        else if (c.tipo === "categoria") categoria.push(w);
        else if (c.tipo === "tipo") tipo.push(w);
      }
      const testo = testoW.map((w) => w.text).join(" ");
      const altroTesto = resto.filter((w) => !testoW.includes(w)).map((w) => w.text).join(" ");
      if (!d && righePag.length && RE_SCARTATA.test(altroTesto)) {
        const vicina = righePag.reduce((a, r) => (Math.abs(r.top - l[0].top) < Math.abs(a.top - l[0].top) ? r : a), righePag[0]);
        if (Math.abs(vicina.top - l[0].top) < 14) vicina.scartata = true;
      }
      if (d) {
        let importo: number | null = null, saldo: number | null = null;
        for (const [c, w] of perCol) {
          const v = numero(w.text);
          if (c.tipo === "uscite") importo = -Math.abs(v);
          else if (c.tipo === "entrate") importo = Math.abs(v);
          else if (c.tipo === "importo") importo = v;
          else if (c.tipo === "saldo") saldo = v; // con più colonne saldo vince l'ultima (più a destra)
        }
        if (importo === null) continue;
        righePag.push({ top: l[0].top, data: d.data, importo, saldo, testo: [], conTesto: !!testo, scartata: RE_SCARTATA.test(altroTesto),
          categoria: categoria.map((w) => w.text).join(" "), tipo: tipo.map((w) => w.text).join(" ") });
      } else if (righePag.length) {
        // righe successive: categoria e tipo su più righe vanno alla riga più vicina
        const vicina = righePag.reduce((a, r) => (Math.abs(r.top - l[0].top) < Math.abs(a.top - l[0].top) ? r : a), righePag[0]);
        if (categoria.length && Math.abs(vicina.top - l[0].top) < 12) vicina.categoria = (vicina.categoria + " " + categoria.map((w) => w.text).join(" ")).trim();
      }
      if (testo) descr.push({ top: l[0].top, testo, data: !!d });
    }
    perPagina.push({ movs: righePag, descr });
    tutte.push(...righePag);
  }

  assegnaDescrizioni(perPagina);
  const movimenti: MovimentoLetto[] = tutte.filter((r) => !r.scartata).map((r) => {
    const desc = r.testo.join(" | ") || r.tipo || "Movimento";
    return {
      data: r.data, conto: nomeConto, tipo: (r.tipo || desc.split(" | ")[0]).slice(0, 40), descrizione: desc.replace(/\s+/g, " ").trim(),
      importo: Math.round(r.importo * 100) / 100, categoria: r.categoria, isin: "", quote: null, saldo: r.saldo, fonte,
    };
  });

  if (fineTabella !== null) saldi.finale = fineTabella;
  // controllo: colonna del saldo riga per riga, oppure saldo iniziale + movimenti = saldo finale
  let affidabile = false, controllo = "";
  const somma = movimenti.reduce((a, m) => a + m.importo, 0);
  const conSaldo = movimenti.filter((m) => m.saldo !== null);
  if (!movimenti.length) controllo = "nessun movimento trovato";
  else if (conSaldo.length >= Math.max(2, movimenti.length * 0.6)) {
    const r = controllaColonnaSaldo(movimenti);
    affidabile = r.giorni > 0 && r.ok / r.giorni >= 0.95;
    controllo = affidabile ? `il saldo riga per riga torna (${r.ok} giorni su ${r.giorni})` : `il saldo riga per riga torna solo ${r.ok} giorni su ${r.giorni}`;
  }
  if (!affidabile && saldi.iniziale !== null && saldi.finale !== null && movimenti.length) {
    const calc = saldi.iniziale + somma;
    affidabile = Math.abs(calc - saldi.finale) < 0.015;
    controllo = affidabile ? "saldo iniziale + movimenti = saldo finale" : `saldo finale ${saldi.finale.toFixed(2)}, dai movimenti ${calc.toFixed(2)}`;
  } else if (!controllo) controllo = "nessun saldo nell'estratto da controllare";
  // saldo finale: quello dichiarato, oppure l'ultimo della colonna saldo (in ordine di data)
  let finale = saldi.finale;
  if (finale === null && conSaldo.length) {
    const ultimo = [...conSaldo].map((m, i) => ({ m, i })).sort((a, b) => (a.m.data < b.m.data ? -1 : a.m.data > b.m.data ? 1 : 0)).pop();
    // a parità di data l'ordine del documento può essere al contrario: si usa il controllo fatto sopra
    finale = ultimo ? (ultimo.m.saldo as number) : null;
  }
  const controlli: Controlli = {
    saldo_iniziale_dichiarato: saldi.iniziale,
    saldo_finale_dichiarato: finale,
    saldo_finale_calcolato: saldi.iniziale !== null ? Math.round((saldi.iniziale + somma) * 100) / 100 : affidabile ? finale : null,
    somma_importi: Math.round(somma * 100) / 100,
    data_fine: saldi.dataFine,
  };
  return { movimenti: ordina(movimenti), controlli, affidabile, controllo, banca,
    colonne: (colonne ?? []).map((c) => `${c.testo} (${c.tipo})`) };
}

/**
 * Controllo con la colonna del saldo, giorno per giorno (dentro lo stesso giorno l'ordine delle righe nel PDF non è
 * sempre quello vero): il saldo a fine giornata deve essere quello della giornata prima più i movimenti del giorno.
 */
export function controllaColonnaSaldo(m: MovimentoLetto[]): { ok: number; giorni: number } {
  const perGiorno = new Map<string, MovimentoLetto[]>();
  for (const x of m) if (x.saldo !== null) { const g = perGiorno.get(x.data); if (g) g.push(x); else perGiorno.set(x.data, [x]); }
  const giorni = [...perGiorno.keys()].sort();
  const vicino = (a: number, b: number) => Math.abs(a - b) < 0.015;
  let prima: number | null = null, ok = 0, controllati = 0;
  for (const g of giorni) {
    const r = perGiorno.get(g)!;
    const somma = r.reduce((a, x) => a + x.importo, 0);
    const saldi = r.map((x) => x.saldo as number);
    let fine: number | null = null;
    if (prima !== null) {
      controllati++;
      const atteso: number = prima + somma;
      if (saldi.some((s) => vicino(s, atteso))) { ok++; fine = atteso; }
    }
    if (fine === null) {
      // ripartenza: fine giornata = il saldo per cui esiste un inizio giornata coerente (saldo - importo di una riga)
      const inizi = r.map((x) => (x.saldo as number) - x.importo);
      fine = saldi.find((s) => inizi.some((i) => vicino(s - somma, i))) ?? null;
    }
    prima = fine;
  }
  return { ok, giorni: controllati };
}

/** In ordine di data, mantenendo l'ordine del documento a parità di data (rovesciato se il documento va dal più recente). */
function ordina(m: MovimentoLetto[]): MovimentoLetto[] {
  const decrescente = m.length > 1 && m[0].data > m[m.length - 1].data;
  const x = decrescente ? [...m].reverse() : [...m];
  return x.map((v, i) => ({ v, i })).sort((a, b) => (a.v.data < b.v.data ? -1 : a.v.data > b.v.data ? 1 : a.i - b.i)).map((y) => y.v);
}

type Descr = { top: number; testo: string; data: boolean };
type Pagina2 = { movs: Riga[]; descr: Descr[] };
const mediana = (v: number[], d = 12) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : d);

/**
 * Attacca le righe di descrizione ai movimenti. Due impaginazioni (decise sull'intero documento):
 *  - «sotto»: la data è sulla prima riga e la descrizione continua sotto (Intesa, Revolut, Fineco), anche nella
 *    pagina dopo;
 *  - «intorno»: la riga con data e importo sta a metà del blocco di descrizione (UniCredit, lista Intesa).
 * Si riconosce la seconda perché molte righe con la data non hanno testo e hanno righe di descrizione appena sopra.
 */
function assegnaDescrizioni(pagine: Pagina2[]) {
  const movs = pagine.flatMap((p) => p.movs);
  if (!movs.length) return;
  const senzaTesto: { r: Riga; p: Pagina2 }[] = pagine.flatMap((p) => p.movs.filter((r) => !r.conTesto).map((r) => ({ r, p })));
  const intorno = senzaTesto.length >= Math.max(1, movs.length * 0.15)
    && senzaTesto.filter(({ r, p }) => p.descr.some((d) => d.top < r.top && r.top - d.top < 12)).length >= senzaTesto.length * 0.5;
  const gaps = pagine.flatMap((p) => p.descr.slice(1).map((d, i) => d.top - p.descr[i].top).filter((g) => g > 0));
  const med = mediana(gaps);
  if (!intorno) {
    let ultimo: Riga | null = null;
    for (const p of pagine) {
      let ultimoTop = -Infinity;
      for (const d of p.descr) {
        if (d.data) { const r = p.movs.find((x) => Math.abs(x.top - d.top) < 1); if (r) { r.testo.push(d.testo); ultimo = r; } ultimoTop = d.top; continue; }
        const prima = p.movs.filter((r) => r.top < d.top).pop();
        if (prima) {
          if (d.top - ultimoTop > Math.max(2.2 * med, 16)) continue; // troppo lontano: note o piè di pagina
          prima.testo.push(d.testo); ultimo = prima; ultimoTop = d.top;
        } else if (ultimo && ultimoTop === -Infinity && !p.movs.some((r) => r.top < d.top)) {
          // in cima alla pagina, prima della prima data: continua il movimento della pagina prima
          ultimo.testo.push(d.testo); ultimoTop = d.top;
        }
      }
      if (p.movs.length) ultimo = p.movs[p.movs.length - 1];
    }
    return;
  }
  // «intorno»: spazio tra le righe dello stesso movimento = quello che scavalca le righe con la data senza testo
  const scavalca: number[] = [];
  for (const { r, p } of senzaTesto) {
    const su = p.descr.filter((d) => d.top < r.top).pop(), giu = p.descr.find((d) => d.top > r.top);
    if (su && giu) scavalca.push(giu.top - su.top);
  }
  const dentro = mediana(scavalca, med);
  const piuGrandi = gaps.filter((g) => g > dentro * 1.08).sort((a, b) => a - b);
  const maxDentro = Math.max(dentro, ...gaps.filter((g) => g <= dentro * 1.08));
  const soglia = piuGrandi.length ? (maxDentro + piuGrandi[0]) / 2 : dentro * 1.25;
  for (const p of pagine) {
    const blocchi: Descr[][] = [];
    for (const d of p.descr) {
      const b = blocchi[blocchi.length - 1];
      if (b && d.top - b[b.length - 1].top <= soglia) b.push(d); else blocchi.push([d]);
    }
    for (const b of blocchi) {
      const dentroB = p.movs.filter((r) => r.top >= b[0].top - 2 && r.top <= b[b.length - 1].top + 2);
      if (!dentroB.length) continue;
      for (const d of b) {
        const r = dentroB.reduce((a, x) => (Math.abs(x.top - d.top) < Math.abs(a.top - d.top) ? x : a), dentroB[0]);
        r.testo.push(d.testo);
      }
    }
  }
}
