// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
/** Shared placeholder catalog. No arbitrary expressions or object-property access. */
export const financeMotionFields = [
 {key:"title",label:"Kartentitel",field:"",example:"Kulturveranstaltung"},
 {key:"number",label:"Antragsnummer",field:"number",example:"AN-2026-0042"},
 {key:"requested_amount",label:"Beantragter Betrag",field:"requested_amount",example:"1.234,56 €"},
 {key:"applicant",label:"Antragsteller",field:"applicant",example:"Alex Beispiel"},
 {key:"account",label:"Konto",field:"account",example:"Veranstaltungen"},
 {key:"budget_title",label:"Haushaltstitel",field:"budget_title",example:"1001"},
 {key:"planned_budget",label:"Eingeplante Beträge mit Haushaltstiteln",field:"planned_budget",example:"100,00 € aus Titel 1200 und 250,00 € aus Titel 1300"},
 {key:"planned_budget_total",label:"Eingeplanter Gesamtbetrag",field:"planned_budget",example:"350,00 €"},
 {key:"planned_budget_titles",label:"Eingeplante Haushaltstitel",field:"planned_budget",example:"1200, 1300"},
 {key:"approved_amount",label:"Genehmigter Betrag",field:"approved_amount",example:"1.000,00 €"},
 {key:"actual_amount",label:"Tatsächliche Ausgaben",field:"actual_amount",example:"950,00 €"},
 {key:"decision_ref",label:"Beschlussreferenz",field:"decision_ref",example:"Beschluss 12/2026"},
 {key:"deadline",label:"Frist",field:"deadline",example:"11.11.2026"},
 {key:"meeting",label:"Geplant für Sitzung",field:"meeting",example:"11.11.2026"},
 {key:"instruction_date",label:"Anweisungsdatum",field:"instruction_date",example:"12.11.2026"},
 {key:"transfer_date",label:"Überweisungsdatum",field:"transfer_date",example:"13.11.2026"},
 {key:"notes",label:"Interne Notizen",field:"notes",example:"Beispielnotiz"},
 {key:"applicant_note",label:"Hinweis für Antragsteller",field:"applicant_note",example:"Belege nachreichen"},
] as const;
export function renderFinanceMotion(template:string,values:Record<string,string>){
 return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g,(_match,key:string)=>Object.hasOwn(values,key)?values[key]:"Nicht freigegeben").slice(0,10000);
}
export function financeMotionPlaceholders(template:string):string[]|null{
 if(template.length>10000||/[{}]{2}/.test(template.replace(/\{\{[^]*?\}\}/g,"")))return null;
 const keys:string[]=[];
 for(const match of template.matchAll(/\{\{([^]*?)\}\}/g)){
  if(/[{}]/.test(match[1]))return null;
  keys.push(match[1].trim());
 }
 return keys;
}
export function validFinanceMotion(template:string,visible:ReadonlySet<string>){
 const keys=financeMotionPlaceholders(template);
 return keys!==null&&keys.every(key=>financeMotionFields.some(f=>f.key===key&&(!f.field||visible.has(f.field))));
}
/**
 * Validates a motion edit on a planned finance TOP: existing placeholders from the stored
 * motion may be kept or removed without board access, while newly added placeholders require
 * live read access to the referenced card's board and visibility of the referenced field.
 */
export function validFinanceMotionEdit(nextMotion:string,previousMotion:string,visible:ReadonlySet<string>|null){
 const nextKeys=financeMotionPlaceholders(nextMotion);
 if(nextKeys===null)return false;
 const prevKeys=new Set(financeMotionPlaceholders(previousMotion)??[]);
 const added=nextKeys.filter(key=>!prevKeys.has(key));
 if(!added.length)return true;
 if(!visible)return false;
 return added.every(key=>financeMotionFields.some(f=>f.key===key&&(!f.field||visible.has(f.field))));
}
