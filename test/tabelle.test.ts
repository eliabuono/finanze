import * as fs from "node:fs";
import JSZip from "jszip";
import { applicaMappatura, decodifica, firmaColonne, leggiCsv, leggiXlsx, proponiMappatura, trovaIntestazione, bancaDaTabella } from "../src/core/tabelle";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const prova = (nome: string, righe: any[][]) => {
  const h = trovaIntestazione(righe);
  const m = proponiMappatura(righe[h], righe.slice(h + 1));
  const e = applicaMappatura(righe, h, m, bancaDaTabella(nome, righe) ?? "?", nome);
  return { h, m, e };
};
(async () => {
  // Intesa .xlsx
  const [fi] = await leggiXlsx(new Uint8Array(fs.readFileSync("test/tabelle/intesa.xlsx")), JSZip);
  const a = prova("intesa.xlsx", fi);
  console.log(a.m, a.e.movimenti);
  check("intesa: intestazione", String(fi[a.h][0]) === "Data");
  check("intesa: divisa riconosciuta, non data valuta", a.m.valuta === 6 && a.m.data === 0 && a.m.importo === 7);
  check("intesa: non contabilizzato importato come in sospeso", a.e.movimenti.length === 4 && a.e.movimenti.filter((x) => x.provvisorio).map((x) => x.importo).join() === "-23.4");
  check("intesa: date e ordine", a.e.movimenti.map((x) => x.data).join() === "2026-09-26,2026-09-28,2026-09-29,2026-09-30");
  check("intesa: descrizione e categoria", a.e.movimenti[2].descrizione === "Stipendio O Pensione | Stipendio" && a.e.movimenti[2].categoria === "Stipendi e pensioni");
  check("intesa: conto dal nome del file", a.e.movimenti[0].conto === "Intesa Sanpaolo");
  // Fineco .xlsx con entrate/uscite
  const [ff] = await leggiXlsx(new Uint8Array(fs.readFileSync("test/tabelle/fineco.xlsx")), JSZip);
  const b = prova("fineco.xlsx", ff);
  console.log(b.m, b.e.movimenti.map((x) => [x.data, x.importo, x.descrizione]));
  check("fineco: entrate e uscite", b.m.entrate === 2 && b.m.uscite === 3 && b.m.importo === null);
  check("fineco: importi", b.e.movimenti.map((x) => x.importo).join() === "-3.95,2000,-1500");
  // UniCredit CSV in Windows-1252, «Valuta» = data valuta, punto e virgola dentro le virgolette
  const c = prova("unicredit.csv", leggiCsv(decodifica(new Uint8Array(fs.readFileSync("test/tabelle/unicredit.csv")))));
  console.log(c.m, c.e.movimenti.map((x) => [x.data, x.importo, x.descrizione]));
  check("unicredit: valuta come data valuta", c.m.valuta === null && c.m.data === 0 && c.m.importo === 3);
  check("unicredit: importi italiani", c.e.movimenti.map((x) => x.importo).join() === "-1.5,1250,-45.2");
  check("unicredit: virgolette", c.e.movimenti[1].descrizione === "BONIFICO A VOSTRO FAVORE; DA ROSSI MARIO");
  check("unicredit: conto", c.e.movimenti[0].conto === "UniCredit");
  // Revolut CSV: stato, commissione, divisa, saldo
  const d = prova("account-statement revolut.csv", leggiCsv(fs.readFileSync("test/tabelle/revolut.csv", "utf8")));
  console.log(d.m, d.e.movimenti.map((x) => [x.data, x.importo, x.valuta, x.saldo, x.tipo, x.descrizione]), d.e.controllo);
  check("revolut: data completata", d.m.data === 3);
  check("revolut: in sospeso importato come provvisorio", d.e.movimenti.length === 5 && d.e.movimenti.filter((x) => x.provvisorio).length === 1);
  check("revolut: commissione sottratta", d.e.movimenti.find((x) => x.descrizione === "Exchanged to USD")?.importo === -1.01);
  check("revolut: divisa estera", d.e.movimenti.find((x) => x.descrizione === "Delta Air Lines")?.valuta === "USD");
  check("revolut: tipo separato dalla descrizione", d.e.movimenti[1].tipo === "CARD_PAYMENT" && d.e.movimenti[1].descrizione === "Amazon");
  check("revolut: un conto per valuta", d.e.movimenti[0].conto === "Revolut EUR" && d.e.movimenti.find((x) => x.descrizione === "Delta Air Lines")?.conto === "Revolut USD", d.e.movimenti.map((x) => x.conto));
  check("revolut: saldo controllato per valuta", d.e.controlli.affidabile === true, d.e.controllo);
  check("intesa: un solo conto, niente valuta nel nome", a.e.movimenti.every((x) => x.conto === "Intesa Sanpaolo"));
  check("firma", firmaColonne(fi[a.h]).startsWith("data|operazione|dettagli"));
  console.log(errori ? `${errori} ERRORI` : "TUTTO OK");
})();
