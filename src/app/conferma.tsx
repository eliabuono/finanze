/** Pannelli di conferma per le letture automatiche: PDF di una banca nuova e colonne di un CSV/Excel. */
import { useMemo, useState } from "react";
import { formatoIt } from "../core/date";
import { applicaMappatura, type Cella, type Mappatura } from "../core/tabelle";
import type { MovimentoLetto } from "../core/tipi";
import type { Proposta } from "./letture";
import { contiNoti } from "./stato";
import { Avviso, eur, segnoCls } from "./ui";

function Anteprima({ movimenti }: { movimenti: MovimentoLetto[] }) {
  const prime = movimenti.slice(0, 8);
  return (
    <div className="tabella-scorre"><table className="tabella anteprima-mov">
      <thead><tr><th>Data</th><th>Descrizione</th><th className="n">Importo</th></tr></thead>
      <tbody>{prime.map((m, i) => (
        <tr key={i}><td>{formatoIt(m.data)}</td><td className="taglia">{m.descrizione}{m.valuta ? ` (${m.valuta})` : ""}</td>
          <td className={"n num " + segnoCls(m.importo)}>{m.valuta ? m.importo.toLocaleString("it-IT", { minimumFractionDigits: 2 }) : eur(m.importo, 2)}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

function periodo(m: MovimentoLetto[]) {
  if (!m.length) return "";
  const d = m.map((x) => x.data).sort();
  return `dal ${formatoIt(d[0])} al ${formatoIt(d[d.length - 1])}`;
}

function NomeConto({ valore, cambia }: { valore: string; cambia: (v: string) => void }) {
  return (
    <label className="campo largo"><span>Nome del conto</span>
      <input list="conti-esistenti" value={valore} onChange={(e) => cambia(e.target.value)} placeholder="es. BNL, Conto cointestato…" required />
      <datalist id="conti-esistenti">{contiNoti().map((c) => <option key={c} value={c} />)}</datalist>
    </label>
  );
}

const VALUTE = ["EUR", "USD", "GBP", "CHF", "CAD", "AUD", "JPY", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "BRL", "MXN", "INR", "CNY"];

function ValutaConto({ valore, cambia }: { valore: string; cambia: (v: string) => void }) {
  return (
    <label className="campo"><span>Valuta del conto</span>
      <select value={valore} onChange={(e) => cambia(e.target.value)}>
        {(VALUTE.includes(valore) ? VALUTE : [valore, ...VALUTE]).map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
    </label>
  );
}

export function ConfermaLettura({ proposta, conferma, annulla, inviaCampione }: {
  proposta: Proposta; conferma: (conto: string, ricorda: boolean, mappa?: Mappatura, valuta?: string) => void; annulla: () => void; inviaCampione: (f: File) => void;
}) {
  const [conto, setConto] = useState(proposta.conto);
  const [valuta, setValuta] = useState(proposta.valuta || "EUR");
  const [ricorda, setRicorda] = useState(true);
  const [mappa, setMappa] = useState<Mappatura | null>(proposta.tipo === "tabella" ? proposta.mappa : null);
  const anteprima = useMemo(() => {
    const inValuta = (mv: MovimentoLetto[]) => (valuta === "EUR" ? mv : mv.map((m) => (m.valuta ? m : { ...m, valuta })));
    if (proposta.tipo === "pdf") return { movimenti: inValuta(proposta.esito.movimenti), controllo: proposta.esito.controllo, affidabile: proposta.esito.affidabile, scartate: 0 };
    const e = applicaMappatura(proposta.righe, proposta.intest, mappa!, conto || "Conto", proposta.file.name);
    return { movimenti: inValuta(e.movimenti), controllo: e.controllo, affidabile: !!e.controlli.affidabile, scartate: e.scartate };
  }, [proposta, mappa, conto, valuta]);
  const colonnaValuta = proposta.tipo === "tabella" && mappa?.valuta !== null;
  const ok = conto.trim() && anteprima.movimenti.length > 0;
  return (
    <form className="modulo" onSubmit={(e) => { e.preventDefault(); if (ok) conferma(conto.trim(), ricorda, mappa ?? undefined, colonnaValuta ? "EUR" : valuta); }}>
      <p className="nota"><strong>{proposta.file.name}</strong>: {proposta.tipo === "pdf"
        ? `banca non ancora conosciuta dall'app${proposta.esito.banca ? ` (sembra ${proposta.esito.banca})` : ""}, letta con il lettore generico.`
        : "file di movimenti: controlla che le colonne siano quelle giuste."}</p>
      <div className="riga-campi">
        <NomeConto valore={conto} cambia={setConto} />
        {!colonnaValuta && <ValutaConto valore={valuta} cambia={setValuta} />}
      </div>
      {valuta !== "EUR" && !colonnaValuta && <p className="nota">Conto in {valuta}: ogni movimento viene convertito in euro al cambio del suo giorno (l'importo in {valuta} resta nella descrizione).</p>}
      {proposta.tipo === "tabella" && mappa && <Colonne intest={proposta.righe[proposta.intest]} mappa={mappa} cambia={setMappa} />}
      <p className="nota">{anteprima.movimenti.length} movimenti {periodo(anteprima.movimenti)}{anteprima.scartate ? `, ${anteprima.scartate} righe senza data o importo saltate` : ""}.</p>
      {anteprima.affidabile
        ? <Avviso tipo="ok">Controllo: {anteprima.controllo}.</Avviso>
        : <Avviso tipo="attenzione">Controllo: {anteprima.controllo}. Guarda l'anteprima prima di importare.</Avviso>}
      <Anteprima movimenti={anteprima.movimenti} />
      <label className="spunta"><input type="checkbox" checked={ricorda} onChange={(e) => setRicorda(e.target.checked)} />
        {proposta.tipo === "pdf" ? " Ricorda il nome del conto per i prossimi estratti di questa banca" : " Ricorda queste colonne: i prossimi file uguali si importano da soli"}</label>
      <div className="pulsanti">
        <button type="submit" className="primario" disabled={!ok}>Importa</button>
        <button type="button" onClick={annulla}>Non importare</button>
        {proposta.tipo === "pdf" && !anteprima.affidabile && <button type="button" className="testo" onClick={() => inviaCampione(proposta.file)}>Invia un esempio anonimo</button>}
      </div>
    </form>
  );
}

const PRINCIPALI: { k: keyof Mappatura; t: string }[] = [
  { k: "data", t: "Data" }, { k: "descrizione", t: "Descrizione" }, { k: "importo", t: "Importo (con segno)" },
  { k: "entrate", t: "Entrate" }, { k: "uscite", t: "Uscite" }, { k: "saldo", t: "Saldo" },
];
const ALTRE: { k: keyof Mappatura; t: string }[] = [
  { k: "categoria", t: "Categoria" }, { k: "tipo", t: "Tipo" }, { k: "stato", t: "Stato (scarta i non eseguiti)" },
  { k: "commissione", t: "Commissione" }, { k: "valuta", t: "Divisa (EUR, USD…)" },
];

function Colonne({ intest, mappa, cambia }: { intest: Cella[]; mappa: Mappatura; cambia: (m: Mappatura) => void }) {
  const nomi = intest.map((c, i) => `${i + 1}. ${c === null || c === "" ? "(senza nome)" : String(c)}`);
  const sel = (k: keyof Mappatura, valore: number | null, onChange: (v: number | null) => void, obbligo = false) => (
    <select value={valore ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : +e.target.value)}>
      {!obbligo && <option value="">—</option>}
      {nomi.map((n, i) => <option key={i} value={i}>{n}</option>)}
    </select>
  );
  const campo = ({ k, t }: { k: keyof Mappatura; t: string }) => (
    <label key={k} className="campo"><span>{t}</span>
      {k === "descrizione"
        ? <div className="due-sel">
            {sel(k, mappa.descrizione[0] ?? null, (v) => cambia({ ...mappa, descrizione: [v, ...mappa.descrizione.slice(1)].filter((x): x is number => x !== null) }))}
            {sel(k, mappa.descrizione[1] ?? null, (v) => cambia({ ...mappa, descrizione: [mappa.descrizione[0], v, ...mappa.descrizione.slice(2)].filter((x): x is number => x !== null && x !== undefined) }))}
          </div>
        : k === "data" ? sel(k, mappa.data, (v) => cambia({ ...mappa, data: v ?? 0 }), true)
        : sel(k, mappa[k] as number | null, (v) => cambia({ ...mappa, [k]: v }))}
    </label>
  );
  const altreUsate = ALTRE.some(({ k }) => mappa[k] !== null);
  return (
    <div>
      <div className="griglia-colonne">{PRINCIPALI.map(campo)}</div>
      <details className="dettagli" open={altreUsate}>
        <summary>Altre colonne{altreUsate ? "" : " (facoltative)"}</summary>
        <div className="griglia-colonne">{ALTRE.map(campo)}</div>
      </details>
      <p className="nota">Importo con segno, oppure Entrate e Uscite in due colonne. La descrizione può unire due colonne.</p>
    </div>
  );
}
