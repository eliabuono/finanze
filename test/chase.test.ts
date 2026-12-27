import * as fs from "node:fs";
import { pagineDaCampione } from "../src/core/anonimizza";
import { leggi, riconosci } from "../src/core/parsers";
import { Registro } from "../src/core/registro";
import { copia, CONFIG_DEFAULT, normalizza } from "../src/core/config";
import { categorizza } from "../src/core/categorie";
import { nomeConto, raggruppaConti } from "../src/core/conti";
import { applicaMappatura, leggiCsv, proponiMappatura, trovaIntestazione } from "../src/core/tabelle";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const carica = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
/** cambia una parola del campione (trovata per posizione) */
function metti(c: any, top: number, x0: number, testo: string) {
  let n = 0;
  for (const pg of c.pagine) for (const l of [pg.p, pg.p3]) for (const w of l) if (Math.abs(w[3] - top) < 1 && Math.abs(w[1] - x0) < 1.5) { w[0] = testo; n++; }
  if (!n) throw new Error(`parola non trovata ${top} ${x0}`);
}
const cfg = copia(CONFIG_DEFAULT);
const cambi = { USD: { "2025-11-20": 1.25, "2025-12-01": 1.1 } };

// ---------------------------------------------------------------- carta di credito
const cc = carica("test/campioni/chase_carta.json");
metti(cc, 16.4, 296, "Chase");                   // «Printed from Chase Personal Online»
check("campione anonimo senza «Chase»: non riconosciuto", riconosci(pagineDaCampione(carica("test/campioni/chase_carta.json"), { cifre: true })) === "sconosciuto");
metti(cc, 70.8, 121, "Current");                 // «Current balance»
metti(cc, 52.2, 121, "$45.67");                  // saldo della carta (debito)
// giorni diversi per ogni gruppo di date (dal più recente)
[[195.9, "20,"], [247.5, "19,"], [299.1, "18,"], [316.4, "17,"], [333.6, "16,"], [350.8, "9,"], [385.2, "8,"], [436.9, "7,"], [454.1, "6,"],
  [488.5, "5,"], [505.7, "28,"], [540.1, "27,"]].forEach(([t, g]) => metti(cc, t as number, 20, g as string));
const pc = pagineDaCampione(cc, { cifre: true });
check("riconosciuto Chase (carta)", riconosci(pc) === "chase", riconosci(pc));
const lc = leggi(pc, "chase_carta.pdf");
console.log(lc.movimenti.slice(0, 4), lc.controlli);
check("21 movimenti della carta", lc.movimenti.length === 21, lc.movimenti.length);
check("tutti in dollari sul conto della carta", lc.movimenti.every((m) => m.valuta === "USD" && m.conto === "Chase Xxxxxxx Xxxx"), [...new Set(lc.movimenti.map((m) => m.conto))]);
const pag = lc.movimenti.find((m) => m.descrizione.startsWith("Xxxxxxx Xxxxx Xxx"))!;
check("il pagamento della carta è un'entrata", pag && pag.importo === 111.11 && pag.tipo === "Pagamento carta", pag);
check("le spese sono uscite, il rimborso un'entrata", lc.movimenti.filter((m) => m.importo < 0).length === 19
  && lc.movimenti.filter((m) => m.importo > 0 && m !== pag).length === 1, lc.movimenti.map((m) => m.importo));
check("dal più vecchio", lc.movimenti[0].data <= lc.movimenti[lc.movimenti.length - 1].data && lc.movimenti[0].data.slice(5, 7) === "11");
check("data ereditata dalle righe senza data", lc.movimenti.filter((m) => m.data === "2025-12-20").length === 3
  && lc.movimenti.filter((m) => m.data === "2025-12-09").length === 2 && lc.movimenti[0].data === "2025-11-27", lc.movimenti.map((m) => m.data));
check("saldo della carta = - debito", lc.controlli.sezioni?.[0].saldo_finale_dichiarato === -45.67, lc.controlli.sezioni);
check("categoria della banca", lc.movimenti.some((m) => m.categoria === "Xxxx & xxxxx") && pag.categoria === "", lc.movimenti.map((m) => m.categoria));
check("categorie Chase tradotte", categorizza({ descrizione: "WHOLEFDS TUS 10234", conto: "Chase Freedom", importo: -20, categoria: "Groceries" }, cfg) === "Supermercato"
  && categorizza({ descrizione: "SOMETHING", conto: "Chase Freedom", importo: -20, categoria: "Shopping" }, cfg) === "Altre uscite");
check("pagamento carta = trasferimento interno", categorizza({ descrizione: "Payment Thank You - Web", conto: "Chase Freedom", importo: 300 }, cfg) === "Trasferimento interno"
  && categorizza({ descrizione: "Payment to Chase card ending in 1234 12/26", conto: "Chase Total Checking", importo: -300 }, cfg) === "Trasferimento interno");

// ---------------------------------------------------------------- conto corrente, con saldi coerenti
const co = carica("test/campioni/chase_conto.json");
metti(co, 16.4, 296, "Chase");
const righe: [number, string, string, string, string][] = [ // top, data (giorno), mese, importo, saldo
  [216.5, "20,", "Dec", "−$250.00", "$3,450.00"], [233.8, "15,", "Dec", "$2,000.00", "$3,700.00"],
  [251.0, "5,", "Dec", "$1,200.00", "$1,700.00"], [268.2, "28,", "Nov", "$500.00", "$500.00"]];
for (const [top, g, , imp, sal] of righe) {
  const ws = co.pagine[0].p.filter((w: any) => Math.abs(w[3] - top) < 1);
  metti(co, top, 20, g);
  metti(co, top, ws.find((w: any) => /\$/.test(w[0]) && w[1] < 540)[1], imp);
  metti(co, top, ws.find((w: any) => /\$/.test(w[0]) && w[1] > 540)[1], sal);
}
const po = pagineDaCampione(co, { cifre: true });
check("riconosciuto Chase (conto)", riconosci(po) === "chase");
const lo = leggi(po, "chase_conto.pdf");
console.log(lo.movimenti, lo.controlli);
check("4 movimenti del conto", lo.movimenti.length === 4 && lo.movimenti.every((m) => m.conto === "Chase Total Xxxxxxxx"), lo.movimenti.map((m) => m.conto));
check("segni del conto", JSON.stringify(lo.movimenti.map((m) => m.importo)) === "[500,1200,2000,-250]", lo.movimenti.map((m) => m.importo));
check("tipo dalla colonna Type", lo.movimenti[3].tipo === "Xxxx xxxxxxx", lo.movimenti[3].tipo);
check("il saldo torna", lo.controlli.sezioni?.[0].saldo_finale_dichiarato === 3450 && lo.controlli.sezioni?.[0].saldo_finale_calcolato === 3450, lo.controlli.sezioni);

// ---------------------------------------------------------------- import: dollari in euro, saldi noti
const r = new Registro();
const e1 = r.importa(po, "chase_conto.pdf", 1, cfg, cambi);
const e2 = r.importa(pc, "chase_carta.pdf", 2, cfg, cambi);
console.log(e1, e2.sezioni, r.saldi);
const dep = r.mov.find((m) => m.conto === "Chase Total Xxxxxxxx" && m.importo > 1500)!;
check("dollari convertiti al cambio del giorno", dep.importo === Math.round(2000 / 1.1 * 100) / 100 && dep.descrizione.endsWith("| 2000,00 USD"), dep);
const sc = r.saldi.find((s) => s.conto === "Chase Total Xxxxxxxx");
check("saldo noto del conto in euro", sc?.data === "2025-12-20" && sc.saldo === Math.round(3450 / 1.1 * 100) / 100, r.saldi);
const sk = r.saldi.find((s) => s.conto === "Chase Xxxxxxx Xxxx");
check("saldo noto della carta in euro", sk?.saldo === Math.round(-45.67 / 1.1 * 100) / 100, sk);
check("raggruppati sotto Chase", raggruppaConti([...new Set(r.mov.map((m) => m.conto))]).length === 1 && nomeConto("Chase Total Checking") === "Chase · Total Checking");

// ---------------------------------------------------------------- CSV della carta: date all'americana
const csv = leggiCsv(fs.readFileSync("test/tabelle/chase_carta.csv", "utf8"));
const hi = trovaIntestazione(csv);
const mp = proponiMappatura(csv[hi], csv.slice(hi + 1));
const et = applicaMappatura(csv, hi, mp, "Chase Freedom", "chase.csv");
check("CSV Chase: mese/giorno", mp.dateUsa === true && et.movimenti.map((m) => m.data).join() === "2026-12-10,2026-12-18,2026-12-20,2026-12-22", et.movimenti.map((m) => m.data));
check("CSV Chase: categoria e tipo", mp.categoria === 3 && mp.tipo === 4 && et.movimenti[0].categoria === "Shopping", mp);
const ambiguo = [["Date", "Description", "Amount"], ["03/04/2026", "x", "-1"], ["05/06/2026", "y", "-2"]];
check("date ambigue: europee, salvo banca americana", !proponiMappatura(ambiguo[0], ambiguo.slice(1)).dateUsa && proponiMappatura(ambiguo[0], ambiguo.slice(1), true).dateUsa === true);
check("Details DEBIT/CREDIT = tipo", proponiMappatura(["Details", "Posting Date", "Description", "Amount", "Type", "Balance"], [["DEBIT", "12/22/2026", "AMAZON", "-5", "ACH_DEBIT", "10"]]).tipo === 0);

// ---------------------------------------------------------------- migrazione delle regole
const vecchia = copia(CONFIG_DEFAULT) as any;
vecchia.versione = 6;
vecchia.regole_categorie = vecchia.regole_categorie.map(([c, p]: [string, string[]]) => [c, p.filter((x) => !["PAYMENT THANK YOU", "ZELLE", "INTERACTIVE BROKERS"].includes(x))]);
const { cfg: nuova } = normalizza(vecchia);
const tr = nuova.regole_categorie.find((x) => x[0] === "Trasferimento interno")![1];
check("migrazione v7", nuova.versione === 7 && tr.includes("PAYMENT THANK YOU") && tr.includes("INTERACTIVE BROKERS")
  && nuova.regole_categorie.find((x) => x[0] === "Amici e persone")![1].includes("ZELLE"));

console.log(errori ? `\n${errori} KO` : "\ntutto ok");
process.exit(errori ? 1 : 0);
