import { Registro } from "../src/core/registro";
import { copia, CONFIG_DEFAULT } from "../src/core/config";
import { movimentiATesto, movimentiDaTesto } from "../src/core/formato";
import type { MovimentoLetto } from "../src/core/tipi";

let errori = 0;
const check = (n: string, ok: boolean, info: any = "") => { if (!ok) { errori++; console.log("KO", n, info); } else console.log("ok", n); };
const cfg = copia(CONFIG_DEFAULT);
const mv = (data: string, descrizione: string, importo: number, provvisorio = false, fonte = "lista1.pdf"): MovimentoLetto =>
  ({ data, conto: "Intesa Sanpaolo", tipo: descrizione, descrizione, importo, categoria: "", isin: "", quote: null, saldo: null, fonte, ...(provvisorio ? { provvisorio } : {}) });
const reg = new Registro();
const lista = (nome: string, m: MovimentoLetto[]) => reg.importaLetti({ formato: "intesa_lista", movimenti: m, controlli: {} }, nome, 1, cfg);

// prima lista: due spese in sospeso
lista("lista1.pdf", [mv("2026-11-10", "STIPENDIO", 1600), mv("2026-11-14", "Pagamento carta CONAD", -23.4, true), mv("2026-11-15", "Pagamento carta AMAZON", -59.99, true)]);
check("in sospeso importati", reg.mov.filter((m) => m.provvisorio).length === 2);
// la categoria scelta a mano deve passare al movimento definitivo
const conad = reg.mov.find((m) => m.descrizione.includes("CONAD"))!;
conad.categoria = "Supermercato"; conad.manuale = true;
// salvataggio e rilettura conservano lo stato
const riletti = movimentiDaTesto(movimentiATesto(reg.mov));
check("salvataggio", riletti.filter((m) => m.provvisorio).length === 2);

// seconda lista (dal 16 al 18): CONAD contabilizzato il 17 con la data contabile; AMAZON ancora in sospeso fuori periodo
lista("lista2.pdf", [mv("2026-11-16", "Pagamento CONAD TORINO", -23.4, false, "lista2.pdf"), mv("2026-11-18", "BAR", -3, true, "lista2.pdf")]);
const c = reg.mov.filter((m) => Math.abs(m.importo + 23.4) < 0.001);
check("CONAD non doppio", c.length === 1 && !c[0].provvisorio, c);
check("categoria passata al definitivo", c[0].categoria === "Supermercato" && c[0].manuale);
check("AMAZON fuori periodo resta in sospeso", reg.mov.some((m) => m.importo === -59.99 && m.provvisorio));

// terza lista che copre il 15-18: AMAZON non c'è più (annullato), BAR contabilizzato
lista("lista3.pdf", [mv("2026-11-15", "STORNO? no", 0.01, false, "lista3.pdf"), mv("2026-11-19", "Pagamento BAR", -3, false, "lista3.pdf")]);
check("annullato tolto", !reg.mov.some((m) => m.importo === -59.99));
check("BAR una volta sola", reg.mov.filter((m) => m.importo === -3).length === 1 && !reg.mov.find((m) => m.importo === -3)!.provvisorio);
check("altri movimenti intatti", reg.mov.some((m) => m.importo === 1600));
console.log(errori ? `${errori} ERRORI` : "TUTTO OK");
