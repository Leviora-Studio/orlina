// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { receiptCopy } from "@/lib/receipt-copy";

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, PDFString } from "pdf-lib";
import { formatDateTime } from "@/lib/dates";
import QRCode from "qrcode";
import { renderPdf, withPdfFallback } from "@/lib/pdf-render/chromium";
import { esc, factsHtml, FOOTER_LIFT_MM, htmlDocument, PDF_COLORS, pdfRgb, pngDataUrl, safeHref } from "@/lib/pdf-render/document";
import { PDF_TEMPLATE_FONT_FACES } from "@/lib/pdf-render/fonts.generated";

/**
 * Macht freien Nutzertext für die WinAnsi-Standardschrift sicher: häufige
 * Typografie-Zeichen auf ASCII abbilden, alles außerhalb von Latin-1
 * (Emoji, nicht-lateinische Schriften) durch "?" ersetzen — sonst wirft
 * pdf-lib "WinAnsi cannot encode …" und der PDF-Abruf liefert 500.
 */
export function winAnsiSafe(s: string, opts: { keepNewlines?: boolean } = {}): string {
  const mapped = (s ?? "")
    .replace(/[‘’‚′´`]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/€/g, "EUR");
  let out = "";
  for (const ch of mapped) {
    const c = ch.codePointAt(0) ?? 0;
    // ACHTUNG: TAB (9), LF (10) und CR (13) sind für den WinAnsi-Encoder von
    // pdf-lib KEINE darstellbaren Zeichen — `drawText` wirft daran. Früher
    // ließ diese Funktion sie ausdrücklich durch und war damit die Ursache
    // dauerhafter 500er auf den Eingangsbestätigungen.
    //   TAB → Leerzeichen, CR → verworfen (Zeilenenden sind vorher auf \n
    //   normalisiert), LF nur, wenn der aufrufende Builder selbst umbricht.
    if (c === 9) {
      out += " ";
      continue;
    }
    if (c === 13) continue;
    if (c === 10) {
      out += opts.keepNewlines ? ch : " ";
      continue;
    }
    // druckbares ASCII (0x20–0x7E) und Latin-1 (0xA0–0xFF: ä ö ü ß …).
    const ok = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff);
    out += ok ? ch : "?";
  }
  return out;
}

/**
 * Bricht Text auf eine gegebene Breite um: primär an Wortgrenzen, überlange
 * „Wörter" (URLs, zusammengeschriebene Ketten) hart auf Zeichenebene. Liefert
 * immer mindestens eine Zeile.
 */
export function wrapText(
  s: string,
  f: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const out: string[] = [];
  let cur = "";
  const push = () => {
    if (cur) out.push(cur);
    cur = "";
  };
  for (const word of s.split(" ")) {
    let w = word;
    while (f.widthOfTextAtSize(w, size) > maxWidth) {
      let i = 1;
      while (i < w.length && f.widthOfTextAtSize(w.slice(0, i + 1), size) <= maxWidth) i++;
      if (cur) push();
      out.push(w.slice(0, i));
      w = w.slice(i);
    }
    const test = cur ? `${cur} ${w}` : w;
    if (cur && f.widthOfTextAtSize(test, size) > maxWidth) {
      push();
      cur = w;
    } else {
      cur = test;
    }
  }
  push();
  return out.length ? out : [""];
}

export type ReceiptBranding = { organization:string; logoPng?:string|null };
type ReceiptData={kind:"application"|"inventory"|"feedback";title:string;applicant:string;eingang:Date;statusLink:string;number?:string|null;feedbackText?:string;branding?:ReceiptBranding};
/** SVG-Pfad eines abgerundeten Rechtecks (Ursprung oben links, y nach unten) für `drawSvgPath`. */
function roundedRectPath(w:number,h:number,r:number):string{
  return `M ${r} 0 H ${w-r} Q ${w} 0 ${w} ${r} V ${h-r} Q ${w} ${h} ${w-r} ${h} H ${r} Q 0 ${h} 0 ${h-r} V ${r} Q 0 0 ${r} 0 Z`;
}
/** Shared letter layout for downloaded receipts and system-mail attachments. */
async function legacyBuildReceipt(data:ReceiptData):Promise<Uint8Array>{
  const doc=await PDFDocument.create();const regular=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const W=595.28,H=841.89,left=51,right=W-51,width=right-left,ink=rgb(...pdfRgb("ink")),secondary=rgb(...pdfRgb("secondary")),muted=rgb(...pdfRgb("muted")),rule=rgb(...pdfRgb("rule")),hairline=rgb(...pdfRgb("hairline")),brand=rgb(...pdfRgb("brand")),brandInk=rgb(...pdfRgb("brandInk"));
  const organization=winAnsiSafe(data.branding?.organization?.trim()||"Orlina");
  let logo:PDFImage|undefined;
  if(data.branding?.logoPng)logo=await doc.embedPng(Buffer.from(data.branding.logoPng,"base64"));
  let page=doc.addPage([W,H]),y=0;
  const header=(first:boolean)=>{
    const nameLines=wrapText(organization,bold,12,logo?width-125:width);
    let nameY=H-63;for(const line of nameLines){page.drawText(line,{x:left,y:nameY,size:12,font:bold,color:ink});nameY-=16;}
    if(logo){const size=logo.scaleToFit(105,52);page.drawImage(logo,{x:right-size.width,y:H-54-size.height,width:size.width,height:size.height});}
    const baseline=Math.min(H-119,nameY-17);page.drawLine({start:{x:left,y:baseline},end:{x:right,y:baseline},thickness:.7,color:rule});
    y=baseline-24;
    if(!first){page.drawText("Empfangsbestätigung - Fortsetzung",{x:left,y,size:9,font:regular,color:muted});y-=32;}
  };
  header(true);
  const text=(raw:string,opts:{size?:number;bold?:boolean;color?:ReturnType<typeof rgb>;after?:number;link?:string;indent?:number}={})=>{
    const size=opts.size??10.5,font=opts.bold?bold:regular,x=left+(opts.indent??0);
    for(const paragraph of winAnsiSafe(raw,{keepNewlines:true}).split("\n"))for(const line of wrapText(paragraph,font,size,width-2*(opts.indent??0))){
      if(y<82){page=doc.addPage([W,H]);header(false);}
      page.drawText(line,{x,y,size,font,color:opts.color??ink});
      if(opts.link&&line){const annotation=doc.context.obj({Type:"Annot",Subtype:"Link",Rect:[x,y-2,x+font.widthOfTextAtSize(line,size),y+size],Border:[0,0,0],A:{Type:"Action",S:"URI",URI:PDFString.of(opts.link)}});const ref=doc.context.register(annotation);page.node.addAnnot(ref);}
      y-=size*1.45;
    }
    y-=opts.after??9;
  };
  const field=(label:string,value:string)=>{if(y<120){page=doc.addPage([W,H]);header(false);}text(label,{size:8.5,bold:true,color:muted,after:2});text(value,{size:11,after:13});};
  text("EMPFANGSBESTÄTIGUNG",{size:9,bold:true,color:muted,after:22});
  field("Eingereicht von",data.applicant||"Ohne Namensangabe");
  const copy=receiptCopy(data.kind);
  text(copy.headline,{size:20,bold:true,after:13});
  if(data.number)text(`Vorgangsnummer: ${data.number}`,{size:10,bold:true,after:5});
  text(`Eingegangen am ${formatDateTime(data.eingang,"long")}`,{size:9.5,color:muted,after:22});
  text(copy.greeting,{after:12});
  text(copy.introduction,{after:18});
  field(data.kind==="inventory"?"Angefragte Gegenstände":data.kind==="feedback"?"Feedback-Bereich":"Antragsgegenstand",data.title);
  if(data.feedbackText){text("Eingereichtes Feedback",{size:9,bold:true,color:muted,after:6});text(data.feedbackText,{after:18});}
  // Keep the status section and closing together instead of orphaning a private URL.
  if(y<280){page=doc.addPage([W,H]);header(false);}
  // Status-Link-Box wie in der App: helle Akzentfläche, abgerundet, Inhalt eingerückt.
  const pad=13,lines=(raw:string,font:PDFFont,size:number)=>winAnsiSafe(raw,{keepNewlines:true}).split("\n").reduce((n,p)=>n+wrapText(p,font,size,width-2*pad).length,0);
  const advance=11*1.45+6+lines(copy.statusText,regular,10.5)*10.5*1.45+6+lines(data.statusLink,regular,9)*9*1.45+8+(lines(copy.privacyText,regular,9)-1)*9*1.45;
  const boxTop=y+4,boxHeight=2*pad+8.8+advance+3;
  page.drawSvgPath(roundedRectPath(width,boxHeight,6),{x:left,y:boxTop,color:rgb(...pdfRgb("brandWash")),borderColor:rgb(...pdfRgb("brandLight")),borderWidth:.6});
  y=boxTop-pad-8.8;
  text(copy.statusHeading,{size:11,bold:true,after:6,indent:pad});
  text(copy.statusText,{color:secondary,after:6,indent:pad});
  text(data.statusLink,{size:9,color:brand,after:8,link:data.statusLink,indent:pad});
  text(copy.privacyText,{size:9,color:brandInk,after:0,indent:pad});
  y=Math.min(y,boxTop-boxHeight)-24;
  text(copy.closing,{after:3});text(organization,{bold:true,after:20});
  if(y<82){page=doc.addPage([W,H]);header(false);}// Trennlinie nie allein am Seitenende lassen.
  page.drawLine({start:{x:left,y:y+14},end:{x:right,y:y+14},thickness:.5,color:hairline});text(copy.disclaimer,{size:8.5,color:muted,after:0});
  const pages=doc.getPages();for(let i=0;i<pages.length;i++){const p=pages[i];p.drawLine({start:{x:left,y:48},end:{x:right,y:48},thickness:.5,color:rule});p.drawText("Automatisch erstellte Empfangsbestätigung",{x:left,y:30,size:8,font:regular,color:muted});const label=`Seite ${i+1} von ${pages.length}`;p.drawText(label,{x:right-regular.widthOfTextAtSize(label,8),y:30,size:8,font:regular,color:muted});}
  doc.setTitle("Empfangsbestätigung");doc.setAuthor(organization);return doc.save();
}
/** Empfangsbestätigung: Chromium-Brieflayout, bei fehlendem Chromium pdf-lib. */
async function buildReceipt(data:ReceiptData):Promise<Uint8Array>{
  return withPdfFallback(()=>chromiumReceipt(data),()=>legacyBuildReceipt(data),"Empfangsbestätigung");
}

/** DESIGN.md §9.8: DIN-5008-orientierter Brief mit Infoblock, Status-Link-Box und QR-Code. */
async function chromiumReceipt(data:ReceiptData):Promise<Uint8Array>{
  const copy=receiptCopy(data.kind);
  const organization=data.branding?.organization?.trim()||"Orlina";
  const logo=pngDataUrl(data.branding?.logoPng);
  const href=safeHref(data.statusLink);
  // QR-Code als Vektor (SVG), enthält ausschließlich den ohnehin gedruckten Status-Link.
  const qr=await QRCode.toString(data.statusLink,{type:"svg",errorCorrectionLevel:"M",margin:0,color:{dark:PDF_COLORS.ink,light:"#ffffff"}});
  const kindLabel=data.kind==="inventory"?"Inventaranfrage":data.kind==="feedback"?"Feedback":"Antrag";
  const subjectLabel=data.kind==="inventory"?"Angefragte Gegenstände":data.kind==="feedback"?"Feedback-Bereich":"Antragsgegenstand";
  const css=`
    /* Briefkopf, Titelzeile und Infoblock aus BASE_CSS; die Dokumentart steht wie in den übrigen Dokumenten optisch über dem Titel (DOM-Reihenfolge unverändert). */
    .doc-top>div:first-child{display:flex;flex-direction:column-reverse;align-items:flex-start;gap:6pt}
    .body{margin-top:14pt;font-size:10pt;line-height:1.55;max-width:150mm}
    .body p+p{margin-top:8pt}
    .factcard{margin-top:16pt;padding:2pt 12pt}
    .factcard .facts{border-top:0}
    .factcard .facts>div:last-child dt,.factcard .facts>div:last-child dd{border-bottom:0}
    .feedback{margin-top:12pt;break-inside:auto;-webkit-box-decoration-break:clone;box-decoration-break:clone}
    .feedback p{margin-top:4pt;font-size:10pt;line-height:1.55;white-space:pre-wrap;orphans:2;widows:2}
    .statusbox{display:grid;grid-template-columns:1fr 28mm;gap:14pt;align-items:center;margin-top:18pt;padding:12pt 13pt;border:.5pt solid ${PDF_COLORS.brandLight};background:${PDF_COLORS.brandWash};border-radius:6pt;break-inside:avoid}
    .statusbox h2{font-size:10.5pt;color:${PDF_COLORS.ink}}
    .statusbox .text{margin-top:3pt;color:${PDF_COLORS.secondary}}
    .statusbox .link{display:block;margin-top:6pt;font-size:8.5pt;line-height:1.45;font-weight:500;word-break:break-all;color:${PDF_COLORS.brand}}
    .statusbox .privacy{margin-top:6pt;font-size:8pt;color:${PDF_COLORS.brandInk}}
    .qr{width:28mm;text-align:center}
    .qr svg{width:28mm;height:28mm;display:block;background:#fff;padding:2.5mm;border:.5pt solid ${PDF_COLORS.brandLight};border-radius:4pt}
    .qr span{display:block;margin-top:3pt;font-size:6.5pt;line-height:1.25;color:${PDF_COLORS.muted}}
    .closing{margin-top:20pt;font-size:10pt}
    .closing strong{display:block;margin-top:2pt;font-weight:700;letter-spacing:-.005em}
    .disclaimer{margin-top:22pt;padding-top:8pt;border-top:.5pt solid ${PDF_COLORS.hairline};font-size:8pt;color:${PDF_COLORS.muted}}`;
  const facts:[string,string][]=[[subjectLabel,data.title],["Eingereicht von",data.applicant||"Ohne Namensangabe"]];
  const body=`
    <div class="letterhead"><div class="org">${esc(organization)}</div>${logo?`<img src="${logo}" alt="">`:""}</div>
    <div class="doc-top">
      <div><h1>${esc(copy.headline)}</h1><p class="sub"><span class="chip info">Empfangsbestätigung</span></p></div>
      <dl class="infoblock card paper">
        ${data.number?`<dt>Vorgangsnummer</dt><dd class="mono">${esc(data.number)}</dd>`:""}
        <dt>Eingegangen am</dt><dd>${esc(formatDateTime(data.eingang,"long"))}</dd>
        <dt>Art</dt><dd><span class="chip">${esc(kindLabel)}</span></dd>
      </dl>
    </div>
    <div class="body"><p>${esc(copy.greeting)}</p><p>${esc(copy.introduction)}</p></div>
    <div class="card factcard">${factsHtml(facts)}</div>
    ${data.feedbackText?`<div class="card feedback"><div class="label">Eingereichtes Feedback</div><p>${esc(data.feedbackText)}</p></div>`:""}
    <div class="statusbox">
      <div>
        <h2>${esc(copy.statusHeading)}</h2>
        <p class="text">${esc(copy.statusText)}</p>
        ${href?`<a class="link" href="${esc(href)}">${esc(data.statusLink)}</a>`:`<span class="link">${esc(data.statusLink)}</span>`}
        <p class="privacy">${esc(copy.privacyText)}</p>
      </div>
      <div class="qr">${qr}<span>Status mit dem Handy öffnen</span></div>
    </div>
    <div class="closing">${esc(copy.closing)}<strong>${esc(organization)}</strong></div>
    <p class="disclaimer">${esc(copy.disclaimer)}</p>`;
  return renderPdf(htmlDocument({title:"Empfangsbestätigung",css,body}),{
    margin:{top:18,right:18,bottom:20,left:18},
    headerTemplate:"<span></span>",
    footerTemplate:`<style>${PDF_TEMPLATE_FONT_FACES}</style><div style="width:100%;margin:0 18mm ${FOOTER_LIFT_MM}mm;padding-top:2.5mm;border-top:0.5pt solid ${PDF_COLORS.rule};display:flex;justify-content:space-between;font-family:'IBM Plex Sans',Helvetica,Arial,sans-serif;font-size:7pt;color:${PDF_COLORS.muted}"><span>Automatisch erstellte Empfangsbestätigung</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`,
    metadata:{title:"Empfangsbestätigung",author:organization},
  });
}

export async function buildConfirmationPdf(data:{kind?:"application"|"inventory";title:string;applicant:string;eingang:Date;statusLink:string;number?:string|null;branding?:ReceiptBranding}):Promise<Uint8Array>{return buildReceipt({...data,kind:data.kind??"application"});}
export async function buildFeedbackConfirmationPdf(data:{areaName:string;submitterName:string;feedbackText:string;eingang:Date;statusLink:string;number?:string|null;branding?:ReceiptBranding}):Promise<Uint8Array>{return buildReceipt({...data,kind:"feedback",title:data.areaName,applicant:data.submitterName});}
