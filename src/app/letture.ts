/**
 * Come si legge un file importato:
 *  1. PDF di una banca conosciuta: il suo lettore. Se il saldo non torna (la banca ha cambiato formato?) si prova il
 *     lettore generico e, se con quello torna, si usa quello.
 *  2. PDF di una banca sconosciuta: il lettore generico, con conferma (nome del conto, anteprima) la prima volta.
 *  3. CSV o Excel: colonne riconosciute da sole, con conferma la prima volta; poi la scelta viene ricordata.
 *     L'Activity Statement di Interactive Brokers in CSV ha il suo lettore.
 */
import { valuteEstere } from "../core/cambi";
import { eIbkrCsv, eStoricoIbkr, leggiIbkrCsv } from "../core/ibkr";
import { conValutaConto } from "../core/registro";
import { leggiGenerico, type EsitoGenerico } from "../core/generico";
import { leggi, riconosci } from "../core/parsers";
import type { Pagina } from "../core/pdftext";
import type { EsitoImport } from "../core/registro";
import { applicaMappatura, bancaDaTabella, decodifica, firmaColonne, leggiCsv, leggiXlsx, proponiMappatura, trovaIntestazione,
  type Cella, type Mappatura } from "../core/tabelle";
import type { Controlli, MovimentoLetto } from "../core/tipi";
import { scaricaCambi } from "./cambi";
import { paginePdf } from "./pdf";
import { modifica, stato } from "./stato";

export type Proposta =
  | { tipo: "pdf"; file: File; esito: EsitoGenerico; conto: string; valuta: string }
  | { tipo: "tabella"; file: File; righe: Cella[][]; intest: number; mappa: Mappatura; conto: string; firma: string; valuta: string };

export type Lettura = { esito: EsitoImport } | { proposta: Proposta } | { errore: string; nonLetto?: boolean };

const eTabella = (f: File) => /\.(csv|txt|xlsx|xls)$/i.test(f.name) || /csv|spreadsheet|excel/.test(f.type);

/** Importa movimenti letti, con i cambi per quelli in valuta estera. */
export async function importaMovimenti(letto: { formato: string; movimenti: MovimentoLetto[]; controlli: Controlli }, file: File, extra: Partial<EsitoImport> = {}): Promise<EsitoImport> {
  letto = { ...letto, movimenti: conValutaConto(letto.movimenti, stato.cfg) };
  const { valute, dal } = valuteEstere(letto.movimenti);
  const cambi = await scaricaCambi(valute, dal);
  let e!: EsitoImport;
  modifica(["mov", "saldi", "imp", "cfg"], () => { e = stato.reg.importaLetti(letto, file.name, file.size, stato.cfg, cambi); });
  return { ...e, ...extra };
}

export async function leggiFile(f: File): Promise<Lettura> {
  if (eTabella(f)) return leggiTabella(f);
  const pagine = await paginePdf(f);
  return leggiPdfFile(f, pagine);
}

async function leggiPdfFile(f: File, pagine: Pagina[]): Promise<Lettura> {
  const formato = riconosci(pagine);
  if (formato !== "sconosciuto") {
    const letto = leggi(pagine, f.name);
    const c = letto.controlli;
    const nonTorna = !c.sezioni && c.saldo_finale_dichiarato != null && c.saldo_finale_calcolato != null
      && Math.abs(c.saldo_finale_dichiarato - c.saldo_finale_calcolato) > 0.01;
    if (nonTorna || !letto.movimenti.length) {
      // il lettore della banca non torna: forse la banca ha cambiato formato. Si prova il lettore generico.
      const conto = letto.movimenti[0]?.conto;
      const g = leggiGenerico(pagine, f.name, conto);
      if (g.affidabile && g.movimenti.length) {
        return { esito: await importaMovimenti({ formato: "generico", movimenti: g.movimenti, controlli: { ...g.controlli, affidabile: true } }, f,
          { nota: "Il formato del PDF sembra cambiato: letto con il lettore generico (il saldo torna).", controllo: g.controllo }) };
      }
    }
    return { esito: await importaMovimenti(letto, f) };
  }
  if (eStoricoIbkr(pagine)) return { errore: ERRORE_STORICO_IBKR };
  const g = leggiGenerico(pagine, f.name);
  if (!g.movimenti.length) return { errore: "Banca o tipo di documento non ancora supportato.", nonLetto: true };
  const salvato = stato.cfg.conti_generici?.[chiavePdf(g)];
  if (g.affidabile && salvato) {
    return { esito: await importaMovimenti(contoPdf(g, salvato), f, { controllo: g.controllo }) };
  }
  const conto = salvato ?? g.banca ?? "";
  return { proposta: { tipo: "pdf", file: f, esito: g, conto, valuta: valutaProposta(conto, pagine.map((p) => p.testo).join(" ")) } };
}

const ERRORE_STORICO_IBKR = "Questa è la «Transaction History» di Interactive Brokers, che non ha gli ISIN né i saldi. Scarica invece "
  + "l'Activity Statement (PDF o CSV): Performance & Reports › Statements › Activity › Custom Date Range.";

/** Valuta proposta per un conto nuovo: quella già scelta, altrimenti dollari se il documento è in dollari. */
function valutaProposta(conto: string, testo: string): string {
  const scelta = stato.cfg.valute_conti?.[conto];
  if (scelta) return scelta;
  if (/^chase\b/i.test(conto)) return "USD";
  const dollari = (testo.match(/\$\s?\d/g) ?? []).length, euro = (testo.match(/€|\bEUR\b/g) ?? []).length;
  return dollari > 3 && dollari > euro * 2 ? "USD" : "EUR";
}

/** Per ricordare il conto: la banca riconosciuta, altrimenti le intestazioni delle colonne del PDF. */
export const chiavePdf = (g: EsitoGenerico) => g.banca ?? "colonne:" + g.colonne.join("|");

/** Movimenti del lettore generico sul conto scelto. */
export function contoPdf(g: EsitoGenerico, conto: string) {
  return { formato: "generico", movimenti: g.movimenti.map((m) => ({ ...m, conto })), controlli: { ...g.controlli, affidabile: g.affidabile } };
}

async function leggiTabella(f: File): Promise<Lettura> {
  const dati = new Uint8Array(await f.arrayBuffer());
  if (!(dati[0] === 0x50 && dati[1] === 0x4b)) {
    const testo = decodifica(dati);
    if (eIbkrCsv(testo)) {
      const l = leggiIbkrCsv(testo, f.name);
      if (!l.movimenti.length) return { errore: "Nessun movimento nell'Activity Statement (controlla il periodo scelto)." };
      return { esito: await importaMovimenti({ formato: "ibkr", movimenti: l.movimenti, controlli: l.controlli }, f,
        l.ignorate.length ? { nota: `Sezioni non importate (da sistemare a mano se servono): ${l.ignorate.join(", ")}.` } : {}) };
    }
  }
  let fogli: Cella[][][];
  if (/\.xls$/i.test(f.name) && !(dati[0] === 0x50 && dati[1] === 0x4b)) {
    // .xls vecchio (binario): non si legge, ma spesso le banche lo chiamano .xls anche quando è HTML o testo
    const t = decodifica(dati);
    if (/<table/i.test(t)) fogli = [tabellaHtml(t)];
    else if (/[;\t,]/.test(t.slice(0, 2000)) && !/[\u0000-\u0008]/.test(t.slice(0, 2000))) fogli = [leggiCsv(t)];
    else return { errore: "File Excel vecchio (.xls): aprilo con Excel, Numbers o LibreOffice e salvalo come .xlsx o .csv." };
  } else if (dati[0] === 0x50 && dati[1] === 0x4b) {
    const JSZip = (await import("jszip")).default;
    fogli = await leggiXlsx(dati, JSZip);
  } else fogli = [leggiCsv(decodifica(dati))];
  const foglio = fogli.find((r) => trovaIntestazione(r) >= 0);
  if (!foglio) return { errore: "Non trovo la riga con le intestazioni delle colonne (Data, Importo…)." };
  const intest = trovaIntestazione(foglio);
  const firma = firmaColonne(foglio[intest]);
  const modello = stato.cfg.modelli_tabelle?.[firma];
  if (modello) {
    const e = applicaMappatura(foglio, intest, modello.mappa, modello.conto, f.name);
    if (!e.movimenti.length) return { errore: "Nessun movimento leggibile nel file." };
    return { esito: await importaMovimenti({ formato: "tabella", movimenti: e.movimenti, controlli: e.controlli }, f, { controllo: e.controllo }) };
  }
  const conto = bancaDaTabella(f.name, foglio) ?? "";
  const testo = foglio.slice(intest + 1, intest + 40).map((r) => r.map((c) => (c === null ? "" : String(c))).join(" ")).join(" ");
  const valuta = valutaProposta(conto, testo);
  return { proposta: { tipo: "tabella", file: f, righe: foglio, intest, mappa: proponiMappatura(foglio[intest], foglio.slice(intest + 1), valuta === "USD"),
    conto, firma, valuta } };
}

/** Alcune banche esportano «Excel» che in realtà è una pagina HTML con una tabella. */
function tabellaHtml(html: string): Cella[][] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("th,td")].map((c) => (c.textContent ?? "").trim()));
}

/** Conferma di una proposta (dal pannello): importa e, se richiesto, ricorda la scelta. */
export async function confermaProposta(p: Proposta, conto: string, ricorda: boolean, mappa?: Mappatura, valuta = "EUR"): Promise<EsitoImport> {
  // la valuta è del conto: vale anche per i prossimi file dello stesso conto
  modifica(["cfg"], () => {
    const vc = { ...(stato.cfg.valute_conti ?? {}) };
    if (valuta && valuta !== "EUR") vc[conto] = valuta; else delete vc[conto];
    stato.cfg.valute_conti = vc;
  });
  if (p.tipo === "pdf") {
    if (ricorda) modifica(["cfg"], () => { stato.cfg.conti_generici = { ...(stato.cfg.conti_generici ?? {}), [chiavePdf(p.esito)]: conto }; });
    return importaMovimenti(contoPdf(p.esito, conto), p.file, { controllo: p.esito.controllo });
  }
  const m = mappa ?? p.mappa;
  const e = applicaMappatura(p.righe, p.intest, m, conto, p.file.name);
  if (ricorda) modifica(["cfg"], () => { stato.cfg.modelli_tabelle = { ...(stato.cfg.modelli_tabelle ?? {}), [p.firma]: { mappa: m, conto } }; });
  return importaMovimenti({ formato: "tabella", movimenti: e.movimenti, controlli: e.controlli }, p.file, { controllo: e.controllo });
}
