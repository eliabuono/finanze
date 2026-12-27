/**
 * Import dei movimenti da CSV ed Excel (.xlsx), che quasi tutte le banche permettono di scaricare.
 * Si trova la riga di intestazione, si propone a quali colonne corrispondono data, descrizione e importo
 * (o entrate e uscite, saldo, categoria...), e la scelta si può salvare: i file successivi con le stesse colonne
 * si importano da soli.
 */
import { controllaColonnaSaldo, dataInizio, eImporto, numero } from "./generico";
import type { Pagina, Parola } from "./pdftext";
import type { Controlli, MovimentoLetto } from "./tipi";

export type Cella = string | number | null;

// ------------------------------------------------------------------ CSV
/** Testo di un file: UTF-8 se valido, altrimenti Windows-1252 (molte banche esportano così). */
export function decodifica(dati: Uint8Array): string {
  let t: string;
  try { t = new TextDecoder("utf-8", { fatal: true }).decode(dati); } catch { t = new TextDecoder("windows-1252").decode(dati); }
  return t.replace(/^﻿/, "");
}

export function leggiCsv(testo: string): string[][] {
  const righe = testo.split(/\r?\n/).filter((r) => r.trim());
  // separatore: quello presente più spesso e più costante nelle prime righe
  const campione = righe.slice(0, 30);
  let sep = ";", migliore = -1;
  for (const s of [";", ",", "\t", "|"]) {
    const conte = campione.map((r) => dividi(r, s).length);
    const moda = conte.sort((a, b) => conte.filter((x) => x === b).length - conte.filter((x) => x === a).length)[0] ?? 1;
    const punti = moda > 1 ? moda * campione.filter((r) => dividi(r, s).length === moda).length : 0;
    if (punti > migliore) { migliore = punti; sep = s; }
  }
  // campi tra virgolette che vanno a capo
  const out: string[][] = [];
  let acc = "";
  for (const r of testo.replace(/^﻿/, "").split(/\r?\n/)) {
    acc = acc ? acc + "\n" + r : r;
    if ((acc.match(/"/g) ?? []).length % 2 === 1) continue;
    if (acc.trim()) out.push(dividi(acc, sep));
    acc = "";
  }
  return out;
}

function dividi(riga: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", virg = false;
  for (let i = 0; i < riga.length; i++) {
    const c = riga[i];
    if (virg) {
      if (c === '"' && riga[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') virg = false;
      else cur += c;
    } else if (c === '"') virg = true;
    else if (c === sep) { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

// ------------------------------------------------------------------ Excel (.xlsx)
const entita = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, "&");

function colonna(rif: string): number {
  const l = rif.match(/^[A-Z]+/)![0];
  let n = 0;
  for (const c of l) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** Fogli di un file .xlsx (righe di celle). jszip viene passato da fuori, come pdf.js. */
export async function leggiXlsx(dati: Uint8Array, JSZip: any): Promise<Cella[][][]> {
  const zip = await JSZip.loadAsync(dati);
  const testo = async (p: string): Promise<string> => (zip.file(p) ? await zip.file(p).async("string") : "");
  const condivise: string[] = [];
  const ss = await testo("xl/sharedStrings.xml");
  for (const si of ss.match(/<si\b[\s\S]*?<\/si>/g) ?? []) {
    condivise.push(entita((si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
  }
  // celle con formato data (per riconoscere i numeri seriali di Excel)
  const stili = await testo("xl/styles.xml");
  const formatiData = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);
  for (const nf of stili.match(/<numFmt\b[^>]*>/g) ?? []) {
    const id = +(nf.match(/numFmtId="(\d+)"/)?.[1] ?? -1), code = entita(nf.match(/formatCode="([^"]*)"/)?.[1] ?? "");
    if (/[dmy]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, "")) && !/0\.0|#/.test(code)) formatiData.add(id);
  }
  const xfs = (stili.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0].match(/<xf\b[^>]*>/g) ?? []).map((x) => +(x.match(/numFmtId="(\d+)"/)?.[1] ?? 0));
  const fogli: Cella[][][] = [];
  const nomi = Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
    .sort((a, b) => +a.match(/(\d+)\.xml$/)![1] - +b.match(/(\d+)\.xml$/)![1]);
  for (const f of nomi) {
    const xml = await testo(f);
    const righe: Cella[][] = [];
    for (const r of xml.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
      const riga: Cella[] = [];
      for (const c of r.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
        const rif = c.match(/\br="([A-Z]+)\d+"/)?.[1];
        const t = c.match(/\bt="(\w+)"/)?.[1];
        const s = +(c.match(/\bs="(\d+)"/)?.[1] ?? 0);
        const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val: Cella = null;
        if (t === "s" && v !== undefined) val = condivise[+v] ?? "";
        else if (t === "inlineStr") val = entita((c.match(/<t\b[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? ""));
        else if (t === "str" || t === "b" || t === "e") val = v !== undefined ? entita(v) : null;
        else if (v !== undefined) {
          const n = parseFloat(v);
          val = formatiData.has(xfs[s] ?? -1) && n > 20000 && n < 80000 ? serialeInData(n) : n;
        }
        riga[rif ? colonna(rif) : riga.length] = val;
      }
      righe.push(Array.from(riga, (x) => (x === undefined ? null : x)));
    }
    fogli.push(righe);
  }
  return fogli;
}

/** Numero seriale di Excel -> AAAA-MM-GG. */
export function serialeInData(n: number): string {
  return new Date(Math.round((n - 25569) * 864e5)).toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ colonne
export type Ruolo = "data" | "descrizione" | "importo" | "entrate" | "uscite" | "saldo" | "categoria" | "commissione" | "stato" | "valuta" | "tipo";
export interface Mappatura {
  data: number;
  descrizione: number[];
  importo: number | null;
  entrate: number | null;
  uscite: number | null;
  saldo: number | null;
  categoria: number | null;
  commissione: number | null;
  stato: number | null;
  valuta: number | null; // valuta dell'importo (EUR, USD...)
  tipo: number | null;
  /** altra colonna data, usata quando la principale è vuota (es. operazioni in sospeso senza data contabile) */
  dataRiserva?: number | null;
  /** date all'americana, mese/giorno/anno (Chase e le banche USA) */
  dateUsa?: boolean;
}

const RUOLI: [Ruolo | "data_valuta", RegExp][] = [
  ["data_valuta", /\bvaluta\b.*\bdata\b|\bdata\b.*\bvaluta\b|value date/i],
  ["data", /^(data|date|giorno)\b|\bdata (contabile|operazione|registrazione|movimento)|booking date|transaction date|completed date|started date|posting date|post date/i],
  ["entrate", /entrat|accredit|^avere|\bcredit\b|money in|in entrata|incass|versament/i],
  ["uscite", /uscit|addebit|^dare|\bdebit\b|money out|in uscita|prelev|pagament[io] ?$/i],
  ["commissione", /^(commission[ei]|fee|fees|spese)$/i],
  ["importo", /importo|amount|ammontare|betrag|^eur$|^euro$|controvalore/i],
  ["saldo", /saldo|balance|disponibilit/i],
  ["categoria", /categoria|category/i],
  ["stato", /^(stato|state|status|esito|contabilizza\w*)$/i],
  ["valuta", /^(divisa|currency|valuta)$/i],
  ["tipo", /^(tipo|type|tipologia|tipo operazione)$/i],
  ["descrizione", /descrizione|causale|descr|description|dettagl|details|beneficiari|ordinante|controparte|operazione|merchant|esercente|payee|counterparty|reference|riferimento|nome|name|note|memo/i],
];

const testoCella = (c: Cella) => (c === null || c === undefined ? "" : String(c)).trim();

/** Riga di intestazione: la prima (nelle prime 40) con almeno una data e un importo riconoscibili. */
export function trovaIntestazione(righe: Cella[][]): number {
  for (let i = 0; i < Math.min(40, righe.length); i++) {
    const r = righe[i].map(testoCella);
    const ruoli = r.map(ruoloDi);
    if (ruoli.includes("data") && (ruoli.includes("importo") || ruoli.includes("entrate") || ruoli.includes("uscite"))) return i;
  }
  return -1;
}

function ruoloDi(h0: string): Ruolo | "data_valuta" | null {
  const h = h0.replace(/[_.]+/g, " ").trim();
  if (!h) return null;
  for (const [r, re] of RUOLI) if (re.test(h)) return r;
  return null;
}

export function proponiMappatura(intest: Cella[], dati: Cella[][] = [], probabileUsa = false): Mappatura {
  const h = intest.map(testoCella);
  const m: Mappatura = { data: -1, descrizione: [], importo: null, entrate: null, uscite: null, saldo: null, categoria: null, commissione: null, stato: null, valuta: null, tipo: null };
  h.forEach((x, i) => {
    let r = ruoloDi(x);
    // «Valuta» può essere la data valuta (UniCredit) o la divisa EUR/USD (Intesa): si guarda il contenuto
    if (r === "valuta") {
      const v = dati.slice(0, 20).map((d) => testoCella(d[i] ?? null)).filter(Boolean);
      r = v.length && v.filter((y) => /^[A-Z]{3}$/.test(y)).length >= v.length * 0.8 ? "valuta" : "data_valuta";
    }
    // Chase: «Details» dice solo DEBIT/CREDIT, è il tipo e non la descrizione
    if (r === "descrizione" && /^details$/i.test(x.trim())) {
      const v = dati.slice(0, 20).map((d) => testoCella(d[i] ?? null)).filter(Boolean);
      if (v.length && v.every((y) => /^(DEBIT|CREDIT|DSLIP|CHECK)$/i.test(y))) r = "tipo";
    }
    if (r === "data") { if (m.data < 0 || /contabile|operazione|completed|booking/i.test(x)) m.data = i; }
    else if (r === "descrizione") m.descrizione.push(i);
    else if (r && r !== "data_valuta" && (m as any)[r] === null) (m as any)[r] = i;
  });
  if (m.data < 0) m.data = h.findIndex((x) => ruoloDi(x) === "data_valuta");
  const altra = h.findIndex((x, i) => i !== m.data && (ruoloDi(x) === "data" || ruoloDi(x) === "data_valuta"));
  m.dataRiserva = altra >= 0 ? altra : null;
  // 12/22/2026: mese prima del giorno (se c'è un «giorno» oltre il 12 nella seconda posizione e mai nella prima)
  const dmy = dati.slice(0, 200).map((d) => testoCella(d[m.data] ?? null).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/)).filter((x) => x);
  if ((probabileUsa || dmy.some((x) => +x![2] > 12)) && dmy.length && !dmy.some((x) => +x![1] > 12)) m.dateUsa = true;
  // con entrate e uscite separate non serve l'importo (e viceversa)
  if (m.entrate !== null && m.uscite !== null) m.importo = null;
  return m;
}

/** Firma delle colonne, per riconoscere i file successivi dello stesso tipo. */
export const firmaColonne = (intest: Cella[]) => intest.map((c) => testoCella(c).toLowerCase().replace(/\s+/g, " ")).join("|");

// ------------------------------------------------------------------ righe -> movimenti
function dataCella(c: Cella, usa = false): string | null {
  if (c === null) return null;
  if (typeof c === "number") return c > 20000 && c < 80000 ? serialeInData(c) : null;
  const t = c.trim();
  const us = usa ? t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/) : null;
  if (us) return `${us[3].length === 2 ? "20" + us[3] : us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parole = t.split(/\s+/).map((text) => ({ text } as Parola));
  return dataInizio(parole)?.data ?? null;
}

function importoCella(c: Cella): number | null {
  if (c === null || c === "") return null;
  if (typeof c === "number") return c;
  const t = c.replace(/\s/g, "").replace(/^\((.*)\)$/, "-$1");
  if (/^[-+]?[€$£]?\d+$/.test(t)) return parseFloat(t.replace(/[€$£]/g, ""));
  if (/^[-+]?[€$£]?\d+[.,]\d{1,2}[€$£]?-?$/.test(t)) return numero(t.replace(/[.,](\d)$/, ",$10"));
  return eImporto(t) ? numero(t) : null;
}

/** operazioni non andate a buon fine: si scartano */
const RE_NON_ESEGUITA = /\b(rifiutat[oa]|annullat[oa]|non (riuscit|eseguit)[oa]|fallit[oa]|stornat[oa]|declined|reverted|failed|cancell?ed)\b/i;
/** operazioni ancora da contabilizzare: si importano come provvisorie */
const RE_IN_SOSPESO = /\bnon contabilizzat[oa]\b|\bda contabilizzare\b|\bpending\b|\bin sospeso\b|\bin attesa\b|^no$/i;

export interface EsitoTabella {
  movimenti: MovimentoLetto[];
  controlli: Controlli & { affidabile?: boolean };
  scartate: number; // righe senza data o importo leggibili
  controllo: string;
}

export function applicaMappatura(righe: Cella[][], intest: number, m: Mappatura, conto: string, fonte: string): EsitoTabella {
  const movimenti: MovimentoLetto[] = [];
  let scartate = 0;
  for (const r of righe.slice(intest + 1)) {
    if (!r.some((c) => testoCella(c))) continue;
    const data = dataCella(r[m.data] ?? null, !!m.dateUsa) ?? (m.dataRiserva != null ? dataCella(r[m.dataRiserva] ?? null, !!m.dateUsa) : null);
    let imp: number | null = null;
    if (m.importo !== null) imp = importoCella(r[m.importo] ?? null);
    if (m.entrate !== null || m.uscite !== null) {
      const e = m.entrate !== null ? importoCella(r[m.entrate] ?? null) : null;
      const u = m.uscite !== null ? importoCella(r[m.uscite] ?? null) : null;
      if (e !== null || u !== null) imp = (imp ?? 0) + Math.abs(e ?? 0) - Math.abs(u ?? 0);
    }
    if (!data || imp === null) { scartate++; continue; }
    const stato = m.stato !== null ? testoCella(r[m.stato] ?? null) : "";
    if (RE_NON_ESEGUITA.test(stato)) continue;
    if (m.commissione !== null) imp -= Math.abs(importoCella(r[m.commissione] ?? null) ?? 0);
    const desc = m.descrizione.map((i) => testoCella(r[i] ?? null)).filter(Boolean).join(" | ") || "Movimento";
    const valuta = m.valuta !== null ? testoCella(r[m.valuta] ?? null).toUpperCase() : "";
    const tipo = m.tipo !== null ? testoCella(r[m.tipo] ?? null) : "";
    movimenti.push({
      data, conto, tipo: (tipo || desc.split(" | ")[0]).slice(0, 40), descrizione: desc.replace(/\s+/g, " "), importo: Math.round(imp * 100) / 100,
      categoria: m.categoria !== null ? testoCella(r[m.categoria] ?? null) : "", isin: "", quote: null,
      saldo: m.saldo !== null ? importoCella(r[m.saldo] ?? null) : null, fonte,
      ...(valuta && valuta !== "EUR" && /^[A-Z]{3}$/.test(valuta) ? { valuta } : {}),
      ...(RE_IN_SOSPESO.test(stato) ? { provvisorio: true } : {}),
    });
  }
  // più valute nello stesso file (Revolut): un conto per valuta, come per gli estratti conto in PDF («Revolut USD»)
  const valute = new Set(movimenti.map((x) => x.valuta ?? "EUR"));
  if (m.valuta !== null && (valute.size > 1 || !valute.has("EUR") || /^revolut$/i.test(conto)))
    for (const x of movimenti) x.conto = `${conto} ${x.valuta ?? "EUR"}`;
  // dal più vecchio al più recente (molte banche esportano dal più recente)
  const decrescente = movimenti.length > 1 && movimenti[0].data > movimenti[movimenti.length - 1].data;
  const ord = (decrescente ? [...movimenti].reverse() : movimenti).map((v, i) => ({ v, i }))
    .sort((a, b) => (a.v.data < b.v.data ? -1 : a.v.data > b.v.data ? 1 : a.i - b.i)).map((x) => x.v);
  const conSaldo = ord.filter((x) => x.saldo !== null);
  let affidabile = false, controllo = "nessun saldo nel file da controllare";
  let finale: number | null = null;
  if (conSaldo.length >= 2) {
    const c = { ok: 0, giorni: 0 };
    for (const k of new Set(ord.map((x) => x.conto))) {
      const r = controllaColonnaSaldo(ord.filter((x) => x.conto === k));
      c.ok += r.ok; c.giorni += r.giorni;
    }
    affidabile = c.giorni > 0 && c.ok / c.giorni >= 0.95;
    controllo = affidabile ? `il saldo riga per riga torna (${c.ok} giorni su ${c.giorni})` : `il saldo torna solo ${c.ok} giorni su ${c.giorni}`;
    // saldo finale solo con un conto (con più valute i saldi sono in valute diverse)
    if (affidabile && new Set(ord.map((x) => x.conto)).size === 1) finale = conSaldo[conSaldo.length - 1].saldo;
  }
  return { movimenti: ord, scartate, controllo,
    controlli: { saldo_finale_dichiarato: finale, saldo_finale_calcolato: finale, somma_importi: Math.round(ord.reduce((a, x) => a + x.importo, 0) * 100) / 100, affidabile } };
}

/** Banca dal nome del file o dalle prime righe (per proporre il nome del conto). */
export function bancaDaTabella(nome: string, righe: Cella[][]): string | null {
  const testo = nome + " " + righe.slice(0, 15).map((r) => r.map(testoCella).join(" ")).join(" ");
  const banche: [RegExp, string][] = [[/intesa|xme/i, "Intesa Sanpaolo"], [/unicredit/i, "UniCredit"], [/fineco/i, "Fineco"],
    [/revolut/i, "Revolut"], [/satispay/i, "Satispay"], [/trade ?republic/i, "Trade Republic"], [/\bbnl\b/i, "BNL"], [/bper/i, "BPER"],
    [/banco ?bpm|webank/i, "Banco BPM"], [/\bing\b/i, "ING"], [/n26/i, "N26"], [/hype/i, "Hype"], [/poste|bancoposta|postepay/i, "BancoPosta"],
    [/mediolanum/i, "Mediolanum"], [/widiba/i, "Widiba"], [/credem/i, "Credem"], [/sella/i, "Banca Sella"], [/paschi|\bmps\b/i, "Monte dei Paschi"],
    [/agricole/i, "Crédit Agricole"], [/deutsche/i, "Deutsche Bank"], [/chebanca/i, "CheBanca"], [/illimity/i, "Illimity"], [/wise/i, "Wise"],
    [/bunq/i, "Bunq"], [/isybank/i, "Isybank"], [/flowe/i, "Flowe"], [/chase/i, "Chase"]];
  for (const [re, b] of banche) if (re.test(testo)) return b;
  return null;
}

export type { Pagina };
