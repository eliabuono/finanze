import { useRef, useState } from "react";
import { formatoIt } from "../../core/date";
import type { EsitoImport } from "../../core/registro";
import { calcolaBuchi, stato, useVersione } from "../stato";
import { Avviso, Intestazione, Pannello, Sezione } from "../ui";
import { InviaCampione } from "../campione";
import { nomeConto } from "../../core/conti";
import { confermaProposta, leggiFile, type Proposta } from "../letture";
import { ConfermaLettura } from "../conferma";

const NOMI_FORMATO: Record<string, string> = {
  trade_republic: "Trade Republic", satispay: "Satispay", intesa_estratto: "Intesa, estratto conto",
  intesa_lista: "Intesa, lista movimenti", revolut: "Revolut", fineco: "Fineco", unicredit: "UniCredit", chase: "Chase",
  ibkr: "Interactive Brokers",
  generico: "Lettore generico", tabella: "CSV / Excel", errore: "Non letto", annullato: "Non importato",
};

export default function Importa() {
  useVersione();
  const input = useRef<HTMLInputElement>(null);
  const [esiti, setEsiti] = useState<EsitoImport[]>([]);
  const [avanz, setAvanz] = useState<{ i: number; n: number; nome: string } | null>(null);
  const [sopra, setSopra] = useState(false);
  const [reimporta, setReimporta] = useState(false);
  const [nonLetti, setNonLetti] = useState<Record<string, File>>({});
  const [campione, setCampione] = useState<File | null>(null);
  const inputCampione = useRef<HTMLInputElement>(null);

  const [coda, setCoda] = useState<Proposta[]>([]);

  const importa = async (files: File[]) => {
    const scelti = files.filter((f) => /\.(pdf|csv|txt|xlsx|xls)$/i.test(f.name) || /pdf|csv|spreadsheet|excel/.test(f.type));
    if (!scelti.length) return;
    const out: EsitoImport[] = [];
    const daConfermare: Proposta[] = [];
    for (let i = 0; i < scelti.length; i++) {
      const f = scelti[i];
      setAvanz({ i, n: scelti.length, nome: f.name });
      if (!reimporta && stato.reg.giaImportato(f.name, f.size)) {
        out.push({ file: f.name, formato: "già importato", letti: 0, aggiunti: 0 });
        continue;
      }
      try {
        const r = await leggiFile(f);
        if ("esito" in r) out.push(r.esito);
        else if ("proposta" in r) daConfermare.push(r.proposta);
        else {
          if (r.nonLetto) setNonLetti((p) => ({ ...p, [f.name]: f }));
          out.push({ file: f.name, formato: "errore", letti: 0, aggiunti: 0, errore: r.errore });
        }
      } catch (err: any) {
        out.push({ file: f.name, formato: "errore", letti: 0, aggiunti: 0, errore: String(err?.message ?? err) });
      }
      setEsiti([...out]);
    }
    setEsiti(out);
    setAvanz(null);
    setCoda(daConfermare);
    if (input.current) input.current.value = "";
  };
  // conferme una alla volta
  const prossima = (e: EsitoImport) => { setEsiti((x) => [...x, e]); setCoda((c) => c.slice(1)); };
  const corrente = coda[0];

  const mov = stato.reg.mov;
  const copertura = new Map<string, { n: number; dal: string; al: string }>();
  for (const m of mov) {
    const x = copertura.get(m.conto) ?? { n: 0, dal: m.data, al: m.data };
    x.n++; if (m.data < x.dal) x.dal = m.data; if (m.data > x.al) x.al = m.data;
    copertura.set(m.conto, x);
  }
  const buchi = calcolaBuchi();
  const aggiunti = esiti.reduce((a, e) => a + e.aggiunti, 0);

  return (
    <div className="pagina">
      <Intestazione titolo="Importa estratti conto" />
      <div className={"zona-file" + (sopra ? " sopra" : "")}
        onDragOver={(e) => { e.preventDefault(); setSopra(true); }} onDragLeave={() => setSopra(false)}
        onDrop={(e) => { e.preventDefault(); setSopra(false); importa([...e.dataTransfer.files]); }}>
        <p><strong>Scegli gli estratti conto in PDF</strong> (anche molti insieme) <strong>o i file dei movimenti in CSV/Excel</strong>. L'app riconosce da sola banca e formato.</p>
        <ul className="formati">
          <li>Intesa Sanpaolo: estratto conto trimestrale e «Lista movimenti» esportata dall'app o dal sito</li>
          <li>Trade Republic: estratto conto (statement.pdf, con acquisti di ETF, quote e ISIN)</li>
          <li>Satispay: «Esporta report» (lista transazioni)</li>
          <li>Revolut: estratto conto in PDF (in italiano o in inglese, anche con più valute)</li>
          <li>Fineco: estratto conto (conto corrente e dossier titoli)</li>
          <li>UniCredit: estratto conto</li>
          <li>Chase: la pagina dei movimenti del conto o della carta stampata in PDF dal sito («Print» › «Salva come PDF»), oppure il CSV (in dollari, convertiti in euro)</li>
          <li>Interactive Brokers: Activity Statement in PDF o CSV (Statements › Activity › Custom Date Range), con ISIN e quote</li>
          <li>Altre banche: il lettore generico prova a leggere l'estratto conto in PDF e controlla che i saldi tornino; la prima volta chiede il nome del conto</li>
          <li>Qualsiasi banca: il file dei movimenti in CSV o Excel (.xlsx); la prima volta si controllano le colonne, poi si importa da solo</li>
        </ul>
        <input ref={input} type="file" accept="application/pdf,.pdf,.csv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" multiple hidden onChange={(e) => importa([...(e.target.files ?? [])])} />
        <button className="primario" disabled={!!avanz} onClick={() => input.current?.click()}>{avanz ? "Lettura in corso…" : "Scegli i file"}</button>
        <label className="spunta"><input type="checkbox" checked={reimporta} onChange={(e) => setReimporta(e.target.checked)} /> Rileggi anche i file già importati (non crea doppioni)</label>
        <p className="nota">I file vengono letti su questo dispositivo e non vengono inviati da nessuna parte. Reimportare lo stesso file non crea doppioni.</p>
      </div>
      {avanz && (
        <div className="avanzamento" role="status">
          <progress max={avanz.n} value={avanz.i} />
          <span>Leggo {avanz.nome} ({avanz.i + 1} di {avanz.n})</span>
        </div>
      )}
      {esiti.length > 0 && !avanz && (esiti.every((e) => e.formato === "errore" || e.formato === "annullato")
        ? <Avviso tipo="attenzione">Nessun file letto. Se la banca non è ancora supportata puoi inviare un esempio anonimo con il pulsante qui sotto.</Avviso>
        : <Avviso tipo="ok">Aggiunti {aggiunti.toLocaleString("it-IT")} movimenti. I doppioni vengono scartati.</Avviso>)}
      {!avanz && esiti.some((e) => e.senzaCambio?.length) && (
        <Avviso tipo="attenzione">Non ho importato i movimenti in {[...new Set(esiti.flatMap((e) => e.senzaCambio ?? []))].join(", ")}: per convertirli in euro serve il cambio, che si scarica da internet. Riprova quando sei connesso (il file non risulta importato).</Avviso>)}
      {!avanz && esiti.some((e) => e.collette?.length) && (
        <Avviso>Riconosciute come collette Satispay: {[...new Set(esiti.flatMap((e) => e.collette ?? []))].join(", ")}. Puoi controllarle in Impostazioni › Salvadanai e collette Satispay.</Avviso>)}
      {esiti.length > 0 && (
        <div className="tabella-scorre">
          <table className="tabella">
            <thead><tr><th>File</th><th>Formato</th><th className="n">Letti</th><th className="n">Aggiunti</th><th>Controllo saldo</th></tr></thead>
            <tbody>{esiti.map((e) => {
              const verifica = (a: number | null | undefined, b: number | null | undefined) =>
                a == null || b == null ? "–" : Math.abs(a - b) < 0.01 ? "✅ torna" : `⚠️ ${a.toLocaleString("it-IT")} dichiarato, ${b.toLocaleString("it-IT")} calcolato`;
              const ctrl = e.sezioni && (e.sezioni.length > 1 || e.sezioni[0]?.valuta !== "EUR") && (e.affidabile || (e.formato !== "generico" && e.formato !== "tabella"))
                ? e.sezioni.map((z) => <div key={z.conto + z.valuta}>{z.valuta}: {z.saldo_finale_calcolato == null && z.saldo_finale_dichiarato != null
                    ? `saldo ${z.saldo_finale_dichiarato.toLocaleString("it-IT")} (non controllabile)` : verifica(z.saldo_finale_dichiarato, z.saldo_finale_calcolato)}</div>)
                : e.formato === "generico" || e.formato === "tabella" ? (e.affidabile ? `✅ ${e.controllo ?? "torna"}` : /^nessun saldo/.test(e.controllo ?? "") ? `– ${e.controllo}` : `⚠️ ${e.controllo ?? "non controllato"}`)
                : verifica(e.saldo_finale_dichiarato, e.saldo_finale_calcolato);
              return (
                <tr key={e.file}><td className="taglia">{e.file}{e.errore && <div className="neg piccolo-testo">{e.errore}</div>}
                  {e.nota && <div className="piccolo-testo tenue">{e.nota}</div>}
                  {nonLetti[e.file] && <button className="piccolo" onClick={() => setCampione(nonLetti[e.file])}>Invia un esempio anonimo per aggiungerla</button>}</td>
                  <td>{NOMI_FORMATO[e.formato] ?? e.formato}</td><td className="n num">{e.letti}</td><td className="n num">{e.aggiunti}</td><td>{ctrl}</td></tr>
              );
            })}</tbody>
          </table>
        </div>
      )}

      <Sezione titolo="La tua banca non c'è?" nota="Invia un estratto conto di esempio: sul dispositivo ne viene creata una versione anonima (tutte le cifre diventano * e le lettere x), che vedi in anteprima prima di inviarla. Serve per insegnare all'app a leggere quella banca.">
        <input ref={inputCampione} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCampione(f); e.target.value = ""; }} />
        <div className="pulsanti"><button onClick={() => inputCampione.current?.click()}>Scegli un estratto conto da inviare</button></div>
      </Sezione>
      <Pannello aperto={!!corrente && !campione} chiudi={() => corrente && prossima({ file: corrente.file.name, formato: "annullato", letti: 0, aggiunti: 0 })}
        titolo={corrente?.tipo === "tabella" ? "Colonne del file" : "Banca nuova"}>
        {corrente && <ConfermaLettura key={corrente.file.name} proposta={corrente}
          conferma={async (conto, ricorda, mappa, valuta) => { try { prossima(await confermaProposta(corrente, conto, ricorda, mappa, valuta)); } catch (err: any) { prossima({ file: corrente.file.name, formato: "errore", letti: 0, aggiunti: 0, errore: String(err?.message ?? err) }); } }}
          annulla={() => prossima({ file: corrente.file.name, formato: "annullato", letti: 0, aggiunti: 0 })}
          inviaCampione={(f) => setCampione(f)} />}
      </Pannello>
      <Pannello aperto={!!campione} chiudi={() => setCampione(null)} titolo="Aggiungi una banca">
        {campione && <InviaCampione file={campione} chiudi={() => setCampione(null)} />}
      </Pannello>

      <Sezione titolo="Copertura per conto">
        {!mov.length ? <p className="nota">Nessun movimento ancora: importa i PDF.</p> : (
          <div className="tabella-scorre"><table className="tabella">
            <thead><tr><th>Conto</th><th className="n">Movimenti</th><th>Dal</th><th>Al</th></tr></thead>
            <tbody>{[...copertura.entries()].sort().map(([c, x]) => (
              <tr key={c}><td>{nomeConto(c)}</td><td className="n num">{x.n.toLocaleString("it-IT")}</td><td>{formatoIt(x.dal)}</td><td>{formatoIt(x.al)}</td></tr>
            ))}</tbody></table></div>
        )}
        {buchi.length > 0 && <>
          <p className="nota">Periodi senza movimenti, probabilmente estratti conto mancanti:</p>
          <div className="tabella-scorre"><table className="tabella">
            <thead><tr><th>Conto</th><th>Dal</th><th>Al</th><th className="n">Giorni</th></tr></thead>
            <tbody>{buchi.map((b) => <tr key={b.conto + b.dal}><td>{nomeConto(b.conto)}</td><td>{formatoIt(b.dal)}</td><td>{formatoIt(b.al)}</td><td className="n num">{b.giorni}</td></tr>)}</tbody>
          </table></div>
        </>}
      </Sezione>
      <details className="dettagli">
        <summary>File già importati ({stato.reg.importati.length})</summary>
        <div className="tabella-scorre"><table className="tabella">
          <thead><tr><th>File</th><th>Formato</th><th className="n">Nuovi</th><th>Periodo</th><th>Importato il</th></tr></thead>
          <tbody>{[...stato.reg.importati].sort((a, b) => (a.importato_il < b.importato_il ? 1 : -1)).map((r) => (
            <tr key={r.file}><td className="taglia">{r.file}</td><td>{NOMI_FORMATO[r.formato] ?? r.formato}</td><td className="n num">{r.movimenti_nuovi}</td>
              <td>{r.dal ? `${formatoIt(r.dal)} – ${formatoIt(r.al)}` : "–"}</td><td>{r.importato_il}</td></tr>
          ))}</tbody></table></div>
      </details>
    </div>
  );
}
