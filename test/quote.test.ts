// Vendite di titoli lette con le quote positive (Trade Republic): le quote devono uscire dal portafoglio
import { Registro, sistemaQuote } from "../src/core/registro";
import { copia, CONFIG_DEFAULT } from "../src/core/config";
import { investimenti } from "../src/core/analisi";
import type { Movimento } from "../src/core/tipi";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const cfg = copia(CONFIG_DEFAULT);
const base = { conto: "Trade Republic", categoria: "Investimenti", fonte: "s.pdf", manuale: false };
const mov: Movimento[] = [
  { ...base, id: "a", data: "2025-05-12", tipo: "Acquisto titoli", descrizione: "Buy trade LU2233156582 Euro Gov Bond, quantity: 544.5111", importo: -12000, isin: "LU2233156582", quote: 544.5111 },
  { ...base, id: "b", data: "2026-12-18", tipo: "Commercio", descrizione: "Esecuzione ordine LU2233156582 Euro Gov Bond, quantity: 544.5111", importo: 12113, isin: "LU2233156582", quote: 544.5111 },
  { ...base, id: "c", data: "2026-06-01", tipo: "Dividendo", descrizione: "Dividend for ISIN IE00B4ND3602, quantity: 10", importo: 5, isin: "IE00B4ND3602", quote: 10 },
];
const r = new Registro(copia(mov));
const note = r.ripara(cfg);
console.log(note);
const v = r.mov.find((m) => m.id === "b")!;
check("vendita corretta all'avvio", v.quote === -544.5111 && v.tipo === "Vendita titoli" && note.some((x) => x.includes("Corrette le quote di 1")), v);
check("dividendo non toccato", r.mov.find((m) => m.id === "c")!.quote === 10);
check("acquisto non toccato", r.mov.find((m) => m.id === "a")!.quote === 544.5111);
const inv = investimenti(r.mov.filter((m) => m.isin === "LU2233156582"), {}, (_i, g) => [g.map(() => 21.92), "p"], "2026-12-27")!;
check("posizione chiusa: niente quote, guadagno = incasso - versato", Math.abs(inv.righe[0].quote) < 1e-9 && Math.round(inv.righe[0].guadagno) === 113, inv.righe[0]);
check("seconda riparazione: niente da fare", !r.ripara(cfg).some((x) => x.includes("quote")));
const x = { isin: "X", quote: -3, importo: -10, descrizione: "Buy", tipo: "Acquisto titoli" };
check("acquisto con quote negative: girate", sistemaQuote(x) && x.quote === 3);
// all'import
const r2 = new Registro();
r2.importaLetti({ formato: "trade_republic", controlli: {}, movimenti: [{ data: "2026-12-18", conto: "Trade Republic", tipo: "Commercio",
  descrizione: "Esecuzione ordine LU2233156582, quantity: 5", importo: 100, categoria: "", isin: "LU2233156582", quote: 5, saldo: null, fonte: "x" }] }, "x", 1, cfg);
check("all'import", r2.mov[0].quote === -5, r2.mov[0]);
console.log(errori ? `\n${errori} KO` : "\ntutto ok");
process.exit(errori ? 1 : 0);
