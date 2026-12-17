// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { zip, unzipOffice } from "@/lib/zip";
import { agendaSections, agendaSectionLabels, type AgendaSettings, type AgendaSection } from "./agenda";
import { wordStyleRoles, type MeetingWordConfiguration, type WordStyleMapping, type WordTemplateInfo } from "./word-template-types";

const WORD_NS="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOCX_TYPE="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const DOTX_TYPE="application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const meta=XMLParser.getMetaDataSymbol() as symbol;
type Node=Record<string,unknown>;
type Part={xml:string;nodes:Node[];positions:number[]};
type Patch={start:number;end:number;text:string};
const local=(name:string)=>name.replace(/^.*:/,"");
const tag=(node:Node)=>Object.keys(node).find(key=>key!==":@"&&!key.startsWith("#"))??"";
const children=(node:Node):Node[]=>Array.isArray(node[tag(node)])?node[tag(node)] as Node[]:[];
const find=(node:Node,name:string)=>children(node).find(child=>local(tag(child))===name);
const attr=(node:Node|undefined,name:string):string=>node?String(Object.entries((node[":@"]??{}) as Record<string,unknown>).find(([key])=>local(key.replace(/^@_/,""))===name)?.[1]??""):"";
function descendants(node:Node,name:string):Node[]{return children(node).flatMap(child=>[...(local(tag(child))===name?[child]:[]),...descendants(child,name)]);}
const text=(node:Node):string=>local(tag(node))==="t"?children(node).map(child=>String(child["#text"]??"")).join(""):descendants(node,"t").map(text).join("");
export const wordXmlEscape=(value:string)=>value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
/** Probe once: does the installed parser report offsets relative to CRLF-normalized text? */
const PARSER_NORMALIZES_CRLF=(()=>{
  const probe=new XMLParser({preserveOrder:true,captureMetaData:true,trimValues:false}).parse("<a>\r\n<b/></a>") as Node[];
  const inner=children(probe[0]).find(node=>tag(node)==="b") as unknown as Record<symbol,{startIndex:number}>|undefined;
  return inner?.[meta]?.startIndex===4;
})();
/** Only the five predefined XML entities and character references exist without a DTD; Word rejects anything else. */
const UNDECLARED_ENTITY=/&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/;
const withoutLiteralSections=(xml:string)=>xml.replace(/<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>/g,"");
function parse(xml:string):Part{
  if(xml.length>8*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(xml)||UNDECLARED_ENTITY.test(withoutLiteralSections(xml))||XMLValidator.validate(xml)!==true)throw new Error("Ungültige Word-XML-Struktur.");
  // Older parser versions report offsets in CRLF-normalized text; newer ones in the source.
  // Translate only when needed so element splices always hit the unmodified source.
  const positions:number[]=[];
  if(PARSER_NORMALIZES_CRLF){let normalized=0;for(let i=0;i<xml.length;i++){positions[normalized++]=i;if(xml[i]==="\r"&&xml[i+1]==="\n")i++;}positions[normalized]=xml.length;}
  else for(let i=0;i<=xml.length;i++)positions[i]=i;
  const nodes=new XMLParser({preserveOrder:true,ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,trimValues:false,captureMetaData:true,processEntities:true,maxNestedTags:100,
    // Decode character references (&#69; / &#x45;) exactly as Word does (XML 1.0 §4.1); otherwise every
    // attribute/text check below would compare against the undecoded reference. Named HTML entities
    // are excluded above, so this adds only numeric references.
    htmlEntities:true}).parse(xml) as Node[];
  rejectAmbiguousAttributes(nodes);
  return {xml,nodes,positions};
}
/**
 * Every check reads attributes by local name. Two attributes with the same local name in different
 * namespaces (e.g. an ignorable decoy before the real `w:instr`, `Type` or `ContentType`) would let a
 * check inspect the decoy while Word uses the other one: such elements are rejected outright.
 */
function rejectAmbiguousAttributes(nodes:Node[]){
  const stack=[...nodes];
  while(stack.length){
    const node=stack.pop()!;
    const names=Object.keys((node[":@"]??{}) as Record<string,unknown>).map(key=>key.replace(/^@_/,"")).filter(key=>key!=="xmlns"&&!key.startsWith("xmlns:")).map(local);
    if(new Set(names).size!==names.length)throw new Error("Ungültige Word-XML-Struktur.");
    stack.push(...children(node));
  }
}
function bounds(part:Part,node:Node){const data=(node as unknown as Record<symbol,{startIndex:number;endIndex:number}>)[meta];if(!data)throw new Error("Word-Element nicht lesbar.");return {start:part.positions[data.startIndex],end:part.positions[data.endIndex]};}
function raw(part:Part,node:Node){const {start,end}=bounds(part,node);return part.xml.slice(start,end);}
function filledText(part:Part,node:Node,value:string){
  const original=raw(part,node),escaped=wordXmlEscape(value);
  return original.endsWith("/>")?original.slice(0,-2)+`>${escaped}</${tag(node)}>`:original.replace(/>[^]*<\//,()=>`>${escaped}</`);
}
function patch(part:Part,patches:Patch[]):string{
  let result=part.xml,last=part.xml.length;
  for(const change of patches.sort((a,b)=>b.start-a.start)){if(change.end>last||change.start>change.end)throw new Error("Überlappende Word-Ersetzungsbereiche.");result=result.slice(0,change.start)+change.text+result.slice(change.end);last=change.start;}
  return result;
}
const root=(part:Part,name:string)=>part.nodes.find(node=>local(tag(node))===name);
function mainBody(part:Part){const document=root(part,"document"),body=document&&find(document,"body");if(!body)throw new Error("Die Vorlage enthält keinen Word-Dokumentkörper.");return body;}
function paragraphStyle(node:Node){const props=find(node,"pPr");return attr(props&&find(props,"pStyle"),"val");}
/** OPC part names are case-insensitive and may be percent-encoded; compare only canonical keys. */
function partKey(name:string){let value=name.trim().replace(/^\/+/,"");try{value=decodeURIComponent(value);}catch{/* keep the undecodable raw name */}return value.toLowerCase();}
const named=<T extends {name:string}>(files:T[],name:string)=>files.find(file=>partKey(file.name)===name);
function partText(files:{name:string;data:Buffer}[],name:string){const file=named(files,name);if(!file)throw new Error(`Vorlagenbestandteil fehlt: ${name}`);return file.data.toString("utf8");}
/** Resolve a relationship target against its source part (OPC: relative to the source's folder). */
function relationshipTarget(source:string,target:string){
  const parts=target.trim().startsWith("/")?[]:source.split("/").slice(0,-1);
  for(const segment of target.trim().replace(/^\/+/,"").split("/")){if(segment==="..")parts.pop();else if(segment&&segment!==".")parts.push(segment);}
  return partKey(parts.join("/"));
}
/**
 * Any part Word could parse as XML: UTF-8 (optional BOM) or UTF-16/32 byte patterns, after any
 * amount of leading whitespace (and the NUL bytes of wide encodings). Binary images never start like this.
 */
function looksXml(data:Buffer){
  const [a,b]=data;
  if((a===0xfe&&b===0xff)||(a===0xff&&b===0xfe))return true;
  let i=data[0]===0xef&&data[1]===0xbb&&data[2]===0xbf?3:0;
  while(i<data.length&&(data[i]===0x00||data[i]===0x09||data[i]===0x0a||data[i]===0x0d||data[i]===0x20))i++;
  return data[i]===0x3c;
}
/** Media type without parameters (`…+xml; charset=utf-8` is still XML). */
const plainType=(value:string)=>value.split(";")[0].trim().toLowerCase();
/**
 * The only non-XML parts a template may contain: embedded raster/vector images, fonts and printer
 * settings. Every other part must parse as passive XML, otherwise the upload is rejected.
 */
const BINARY_TYPES=new Set(["image/png","image/jpeg","image/jpg","image/gif","image/bmp","image/tiff","image/x-emf","image/emf","image/x-wmf","image/wmf","image/vnd.ms-photo","image/webp","image/x-icon","image/x-pict",
  "application/vnd.openxmlformats-officedocument.obfuscatedfont","application/x-font-ttf","application/x-fontdata","application/vnd.ms-opentype","font/ttf","font/otf","font/sfnt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.printersettings","application/vnd.openxmlformats-officedocument.spreadsheetml.printersettings"]);
const CUSTOM_XML_TYPE=/\/customxml$/i;
const HYPERLINK_TYPE="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const RELATIONSHIP_NS=new Set(["http://schemas.openxmlformats.org/officeDocument/2006/relationships","http://purl.oclc.org/ooxml/officeDocument/relationships"]);
/** External hyperlinks are only followed on click from these content parts; elsewhere (settings, root, styles …) they can feed auto-loading references. */
const HYPERLINK_SOURCES=/^word\/(?:glossary\/)?_rels\/(?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml\.rels$/;
const MC_NS="http://schemas.openxmlformats.org/markup-compatibility/2006";
const SVG_NS="http://www.w3.org/2000/svg";
const WPS_NS=new Set(["http://schemas.microsoft.com/office/word/2010/wordprocessingShape","http://purl.oclc.org/ooxml/drawingml/wordprocessingShape"]);
const DRAWING_NS=new Set(["http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing","http://schemas.openxmlformats.org/drawingml/2006/main","http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing","http://purl.oclc.org/ooxml/drawingml/main"]);
const FIELD_MARKUP=new Set(["fldChar","fldSimple","instrText","delInstrText"]);
/** Top-level OOXML story containers (each owns an independent Word field stack). */
const STORY_ROOTS=new Set(["body","hdr","ftr","footnote","endnote","comment","docPartBody"]);
/** Transparent WordprocessingML flow containers permitted as ancestors of field markup. */
const FLOW_CONTAINERS=new Set(["p","r","hyperlink","smartTag","sdt","sdtContent","tbl","tr","tc","fldSimple","customXml","ins","del","moveFrom","moveTo"]);
/** WordprocessingML break and block-boundary elements that separate field instruction tokens in Word. */
const FIELD_BREAK_ELEMENTS=new Set(["tab","br","cr","ptab","noBreakHyphen","softHyphen","sym","p","tc","tr","tbl"]);
/** Containers that open a nested story or non-linear rendering scope and must never appear inside an open complex field. */
const NESTED_STORY_CONTAINERS=new Set(["txbxContent","pict","drawing","ruby"]);
/** Any complex/simple field marker or instruction at or below this element. */
const containsFieldMarkup=(node:Node):boolean=>FIELD_MARKUP.has(local(tag(node)))||children(node).some(containsFieldMarkup);
/** Elements that load or run external/embedded content (templates, subdocuments, frames, ActiveX/OLE, HTML imports, mail-merge queries). */
const ACTIVE_ELEMENTS=new Set(["altChunk","attachedTemplate","subDoc","frameset","frame","sourceFileName","control","object","OLEObject","mailMerge","webVideoPr","saveThroughXslt","attachedSchema"]);
/** Package metadata (content types, relationships): OPC defines only unqualified attributes. */
const OPC_ELEMENTS=new Set(["Types","Default","Override","Relationships","Relationship"]);
const OPC_PART=/^\[content_types\]\.xml$|(?:^|\/)_rels\/[^/]*\.rels$/;
/** Passive field allowlist; everything else (DDE, INCLUDETEXT, LINK, IMPORT, RD, DATA, MACROBUTTON, EMBED, PRINT, nested-built keywords …) is rejected. */
const PASSIVE_FIELDS=new Set(["=","ADVANCE","AUTHOR","AUTONUM","AUTONUMLGL","AUTONUMOUT","BIBLIOGRAPHY","CITATION","COMMENTS","CREATEDATE","DATE","DOCPROPERTY","DOCVARIABLE","EDITTIME","EQ","FILENAME","FILESIZE","FORMCHECKBOX","FORMDROPDOWN","FORMTEXT","GOTOBUTTON","HYPERLINK","IF","INDEX","INFO","KEYWORDS","LASTSAVEDBY","LISTNUM","NOTEREF","NUMCHARS","NUMPAGES","NUMWORDS","PAGE","PAGEREF","PRINTDATE","QUOTE","REF","REVNUM","SAVEDATE","SECTION","SECTIONPAGES","SEQ","SET","STYLEREF","SUBJECT","SYMBOL","TA","TC","TEMPLATE","TIME","TITLE","TOA","TOC","USERADDRESS","USERINITIALS","USERNAME","XE"]);
const VML_NS=new Set(["urn:schemas-microsoft-com:vml","urn:schemas-microsoft-com:office:office"]);
/** WordprocessingML main namespaces (transitional and strict OOXML). */
const WORD_MAIN_NS=new Set([WORD_NS,"http://purl.oclc.org/ooxml/wordprocessingml/main"]);
/** Word vocabulary: checked even inside parts that are otherwise treated as opaque custom XML data. */
const WORD_VOCABULARY_NS=new Set([...WORD_MAIN_NS,...VML_NS,...RELATIONSHIP_NS]);
/** Namespaces permitted on the ancestor chain of a Word textbox story (`w:txbxContent`). */
const TEXTBOX_ANCESTOR_NS=new Set([...WORD_MAIN_NS,...VML_NS,...WPS_NS,...DRAWING_NS]);
/** Elements that may reference an external hyperlink relationship (followed only on click). */
const HYPERLINK_ELEMENTS=new Set(["hyperlink","hlinkClick","hlinkHover"]);
const webLink=(target:string)=>{try{const url=new URL(target);return ["http:","https:"].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}};
const safeLinkTarget=(target:string)=>{try{const url=new URL(target);return ["http:","https:","mailto:","tel:"].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}};
/** Split a field instruction into Word tokens: quoted arguments keep their content, backslash pairs are unescaped. Returns null on unbalanced quotes. */
function fieldTokens(instruction:string){
  const tokens:{value:string;quoted:boolean}[]=[];
  const remainder=instruction.replace(/"((?:[^"\\]|\\.)*)"/g,"");
  if(remainder.includes('"'))return null;
  for(const match of instruction.matchAll(/"((?:[^"\\]|\\.)*)"|([^\s"]+)/g))tokens.push(match[1]!==undefined?{value:match[1].replace(/\\(.)/g,"$1"),quoted:true}:{value:match[2],quoted:false});
  return tokens;
}
/** HYPERLINK fields: the target must be a plain web/mail/phone link (no file, UNC or credentials); local anchors need no target. */
function safeHyperlinkField(instruction:string){
  if(!/^HYPERLINK(?:\s|(?="))/i.test(instruction))return false;
  const tokens=fieldTokens(instruction.slice("HYPERLINK".length));
  if(!tokens)return false;
  let hasTarget=false,hasBookmark=false;
  for(let i=0;i<tokens.length;i++){
    const token=tokens[i];
    if(!token.quoted&&token.value.startsWith("\\")){
      if(/^\\[lot]$/i.test(token.value)){
        if(i+1>=tokens.length)return false;
        const arg=tokens[i+1];
        if(!arg.quoted&&arg.value.startsWith("\\"))return false;
        if(/^\\l$/i.test(token.value))hasBookmark=true;
        i++;
      }else if(!/^\\[mn]$/i.test(token.value))return false;
      continue;
    }
    if(hasTarget||!safeLinkTarget(token.value))return false;
    hasTarget=true;
  }
  return hasTarget||hasBookmark;
}
/**
 * Exports must not make Word fetch remote templates/resources or execute active fields.
 * `customData`: a custom XML item only reached through customXml relationships. Its element names
 * are not Word vocabulary, but Word, VML, Office and relationship namespaces are still checked.
 */
function validatePassivePart(part:Part,key:string,externalIds:ReadonlySet<string>=new Set(),customData=false){
  function unsafe(): never { throw new Error("Bitte eine Wordvorlage ohne aktive Inhalte, eingebettete Objekte oder externe Ressourcen verwenden. Bilder müssen eingebettet sein; normale Weblinks sind erlaubt."); }
  // text: instruction after accepting tracked changes; base: after rejecting them; all: with both
  // insertions and deletions (markup view). Every variant must be a passive field.
  // leadingNested: a nested field appeared before the keyword was complete, so Word would build the
  // keyword (or its first characters) from a field result the literal text check never sees.
  type Field={text:string;base:string;all:string;sepText:string;sepBase:string;sepAll:string;nested:boolean;separated:boolean;leadingNested:boolean;hasBreak:boolean};
  const check=(raw:string,nested:boolean,hasBreak:boolean)=>{
    const instruction=raw.trim();
    if(!instruction){if(nested)unsafe();return;}
    const keyword=instruction.startsWith("=")?"=":instruction.match(/^[^\s\\"]+/)?.[0].toUpperCase();
    // Fail closed: no recognizable keyword (quoted/escaped start) or a keyword outside the passive allowlist.
    if(!keyword||!PASSIVE_FIELDS.has(keyword))unsafe();
    // A link target built from nested field results or split across break/layout elements cannot be trusted.
    if(keyword==="HYPERLINK"&&(nested||hasBreak||!safeHyperlinkField(instruction)))unsafe();
  };
  const field=(entry:Field)=>{
    if(entry.leadingNested)unsafe();
    check(entry.text,entry.nested,entry.hasBreak);
    check(entry.base,entry.nested,entry.hasBreak);
    check(entry.all,entry.nested,entry.hasBreak);
    check(entry.sepText,entry.nested,entry.hasBreak);
    check(entry.sepBase,entry.nested,entry.hasBreak);
    check(entry.sepAll,entry.nested,entry.hasBreak);
  };
  const markBreak=(entry:Field|undefined,inserted:boolean,deleted:boolean)=>{
    if(!entry||entry.separated)return;
    entry.hasBreak=true;
    if(!deleted)entry.sepText+=" ";
    if(!inserted)entry.sepBase+=" ";
    entry.sepAll+=" ";
  };
  // The literal keyword is complete only once whitespace follows it (or for a "=" formula).
  const keywordComplete=(literal:string)=>/^\s*(?:=|[^\s\\"]+\s)/.test(literal);
  // A field inside the instruction of an unseparated complex field builds part of that instruction.
  const nestInParent=(fields:Field[])=>{
    const parent=fields.at(-1);
    if(!parent||parent.separated)return;
    parent.nested=true;
    if(![parent.text,parent.base,parent.all,parent.sepText,parent.sepBase,parent.sepAll].every(keywordComplete))parent.leadingNested=true;
  };
  // mc:Ignorable namespaces: Word skips such elements (with their content) unless it understands them.
  const ignorable=new Set<string>();
  function visit(node:Node,scope:Map<string,string>,inserted:boolean,deleted:boolean,fields:Field[],inFlow:boolean,inIgnorable:boolean,inUnknownNs:boolean,parentNs:string,parentName:string){
    const qualified=tag(node);
    if(!qualified)return;
    const name=local(qualified),attributes=Object.entries((node[":@"]??{}) as Record<string,unknown>).map(([key,value])=>[key.replace(/^@_/,""),String(value)] as const);
    let namespaces=scope;
    for(const [key,value] of attributes)if(key==="xmlns"||key.startsWith("xmlns:")){if(namespaces===scope)namespaces=new Map(scope);namespaces.set(key==="xmlns"?"":key.slice(6),value);}
    const elementNs=namespaces.get(qualified.includes(":")?qualified.slice(0,qualified.indexOf(":")):"")??"";
    const content=!customData||WORD_VOCABULARY_NS.has(elementNs);
    // Reject embedded SVG anywhere (scripts, foreignObject, xlink:href / CSS @import external fetches).
    if(elementNs===SVG_NS||(!customData&&name.toLowerCase()==="svg"))unsafe();
    if(content&&ACTIVE_ELEMENTS.has(name))unsafe();
    // Smart tag recognizer downloads: only plain web links (no file, UNC or other schemes).
    if(content&&name==="smartTagType"&&attr(node,"url").trim()&&!webLink(attr(node,"url").trim()))unsafe();
    if(OPC_PART.test(key)&&OPC_ELEMENTS.has(name)&&attributes.some(([attribute])=>attribute.includes(":")&&!attribute.startsWith("xmlns:")))unsafe();
    for(const [key,value] of attributes)if(local(key)==="Ignorable"&&namespaces.get(key.includes(":")?key.slice(0,key.indexOf(":")):"")===MC_NS)for(const prefix of value.trim().split(/\s+/))if(namespaces.has(prefix))ignorable.add(namespaces.get(prefix)!);
    const ignorableHere=inIgnorable||(ignorable.has(elementNs)&&!WORD_VOCABULARY_NS.has(elementNs));
    const unknownNsHere=inUnknownNs||!TEXTBOX_ANCESTOR_NS.has(elementNs);
    // Field markup Word might skip (ignorable, foreign namespace, non-flow container or tracked change) would desynchronize the field stack.
    if(ignorableHere&&containsFieldMarkup(node))unsafe();
    if(fields.length>0&&(!WORD_MAIN_NS.has(elementNs)||NESTED_STORY_CONTAINERS.has(name)))unsafe();
    if(content&&FIELD_MARKUP.has(name)&&(!WORD_MAIN_NS.has(elementNs)||!inFlow||ignorableHere||inserted||deleted))unsafe();
    for(const [key,value] of attributes){
      const colon=key.indexOf(":"),prefix=colon>0?key.slice(0,colon):"",attribute=colon>0?key.slice(colon+1):key;
      if(prefix==="xmlns"||key==="xmlns")continue;
      const attributeNs=prefix!==""?namespaces.get(prefix)??"":"";
      const relationship=RELATIONSHIP_NS.has(attributeNs);
      // r:link (linked DrawingML pictures) and r:href (linked VML images) load external resources.
      if(relationship&&["link","href"].includes(attribute))unsafe();
      // External (hyperlink) relationships may only be referenced by click-only hyperlink elements, never by
      // images/objects — also not through VML/Office attributes such as o:relid on v:imagedata.
      if((relationship||VML_NS.has(attributeNs)||VML_NS.has(elementNs))&&externalIds.has(value.trim().toLowerCase())&&!(relationship&&HYPERLINK_ELEMENTS.has(name)&&attribute==="id"))unsafe();
      // Office VML o:gfxdata embeds a Base64-encoded nested OPC ZIP archive (drs/e2oDoc.xml, _rels, ...)
      // that bypasses outer package inspection; reject any gfxdata attribute regardless of prefix/namespace.
      if(attribute.toLowerCase()==="gfxdata")unsafe();
      // VML/Office VML src, href and althref (any prefix) load or link external resources.
      if(VML_NS.has(elementNs)&&["src","href","althref"].includes(attribute))unsafe();
    }
    const wordAttr=(target:string):string|undefined=>{
      let found:string|undefined;
      for(const [key,value] of attributes){
        if(key==="xmlns"||key.startsWith("xmlns:"))continue;
        const colon=key.indexOf(":"),prefix=colon>0?key.slice(0,colon):"",attribute=colon>0?key.slice(colon+1):key;
        if(attribute!==target)continue;
        const attributeNs=prefix!==""?namespaces.get(prefix)??"":"";
        if(!WORD_MAIN_NS.has(attributeNs))unsafe();
        found=value;
      }
      return found;
    };
    if(content&&WORD_MAIN_NS.has(elementNs)){
      if(FIELD_BREAK_ELEMENTS.has(name))markBreak(fields.at(-1),inserted,deleted);
      if(name==="fldSimple"){nestInParent(fields);const instr=wordAttr("instr")??"";field({text:instr,base:instr,all:instr,sepText:instr,sepBase:instr,sepAll:instr,nested:false,separated:true,leadingNested:false,hasBreak:false});}
      if(name==="fldChar"){
        const type=wordAttr("fldCharType");
        if(type==="begin"){nestInParent(fields);fields.push({text:"",base:"",all:"",sepText:"",sepBase:"",sepAll:"",nested:false,separated:false,leadingNested:false,hasBreak:false});}
        else if(type==="separate"){const current=fields.at(-1);if(!current||current.separated)unsafe();current.separated=true;field(current);}
        else if(type==="end"){if(!fields.length)unsafe();field(fields.pop()!);}
        else unsafe();
      }
      const value=()=>children(node).map(child=>String(child["#text"]??"")).join("");
      if(name==="instrText"){const current=fields.at(-1);if(!current||current.separated)unsafe();const v=value();if(!deleted){current.text+=v;current.sepText+=v;}if(!inserted){current.base+=v;current.sepBase+=v;}current.all+=v;current.sepAll+=v;}
      // Deleted instructions reappear when tracked changes are rejected.
      if(name==="delInstrText"){const current=fields.at(-1);if(!current||current.separated)unsafe();const v=value();current.base+=v;current.sepBase+=v;current.all+=v;current.sepAll+=v;}
    }
    if(!customData&&name==="Relationship"){
      const type=attr(node,"Type").trim(),target=attr(node,"Target").trim();
      // Embedded objects/macros and Office web add-ins (task panes load remote code when the document opens).
      // Also RibbonX (ui/extensibility), toolbars, key maps and VBA data/signatures, which customize or hijack Word commands.
      if(/\/(?:oleObject|package|control|activeXControlBinary|aFChunk|vbaProject|vbaData|wordVbaData|vbaProjectSignature\w*|attachedToolbars|keyMapCustomizations|extensibility|userCustomization|transform|webextension|webextensiontaskpanes)$/i.test(type))unsafe();
      if(attr(node,"TargetMode").trim().toLowerCase()==="external"||/^[a-z][a-z0-9+.-]*:|^[\\/]{2}/i.test(target)){
        if(type!==HYPERLINK_TYPE||!HYPERLINK_SOURCES.test(key)||!safeLinkTarget(target))unsafe();
      }
    }
    const insertedChildren=inserted||name==="ins"||name==="moveTo",deletedChildren=deleted||name==="del"||name==="moveFrom";
    if(name==="AlternateContent"&&elementNs===MC_NS){
      // Word evaluates at most one branch (first understood mc:Choice, else mc:Fallback, else skips
      // the element completely). Reject field markup inside AlternateContent or invalid/ambiguous
      // branches so no branch can diverge from Word's field stack.
      if(containsFieldMarkup(node))unsafe();
      const branches=children(node).filter(child=>tag(child)!=="");
      let hasFallback=false;
      for(const branch of branches){
        const branchTag=tag(branch),branchName=local(branchTag);
        let branchNsMap=namespaces;
        for(const [k,v] of Object.entries((branch[":@"]??{}) as Record<string,unknown>)){
          const ak=k.replace(/^@_/,"");
          if(ak==="xmlns"||ak.startsWith("xmlns:")){if(branchNsMap===namespaces)branchNsMap=new Map(namespaces);branchNsMap.set(ak==="xmlns"?"":ak.slice(6),String(v));}
        }
        const branchNs=branchNsMap.get(branchTag.includes(":")?branchTag.slice(0,branchTag.indexOf(":")):"")??"";
        if(branchNs!==MC_NS||(branchName!=="Choice"&&branchName!=="Fallback"))unsafe();
        if(branchName==="Fallback"){if(hasFallback)unsafe();hasFallback=true;}
      }
      const before=JSON.stringify(fields);
      let after:string|undefined=hasFallback?undefined:before;
      for(const branch of branches){
        const branchFields=JSON.parse(before) as Field[];
        visit(branch,namespaces,insertedChildren,deletedChildren,branchFields,false,ignorableHere,true,elementNs,name);
        const state=JSON.stringify(branchFields);
        if(after!==undefined&&state!==after)unsafe();
        after=state;
      }
      if(!hasFallback)fields.splice(0,fields.length,...(JSON.parse(before) as Field[]));
      return;
    }
    // Isolate Word field stacks per OOXML story root (document body, headers, footers, notes, comments, textboxes).
    if(WORD_MAIN_NS.has(elementNs)&&STORY_ROOTS.has(name)){
      if(fields.length>0||ignorableHere||inUnknownNs||(parentNs!==""&&!WORD_MAIN_NS.has(parentNs)))unsafe();
      const storyFields:Field[]=[];
      for(const child of children(node))visit(child,namespaces,insertedChildren,deletedChildren,storyFields,true,false,false,elementNs,name);
      if(storyFields.length)unsafe();
      return;
    }
    if(WORD_MAIN_NS.has(elementNs)&&name==="txbxContent"){
      const validTextboxParent=(VML_NS.has(parentNs)&&parentName==="textbox")||(WPS_NS.has(parentNs)&&parentName==="txbx");
      if(!validTextboxParent||fields.length>0||ignorableHere||inUnknownNs)unsafe();
      const storyFields:Field[]=[];
      for(const child of children(node))visit(child,namespaces,insertedChildren,deletedChildren,storyFields,true,false,false,elementNs,name);
      if(storyFields.length)unsafe();
      return;
    }
    const childInFlow=inFlow&&WORD_MAIN_NS.has(elementNs)&&FLOW_CONTAINERS.has(name);
    for(const child of children(node))visit(child,namespaces,insertedChildren,deletedChildren,fields,childInFlow,ignorableHere,unknownNsHere,elementNs,name);
    if(content&&WORD_MAIN_NS.has(elementNs)&&FIELD_BREAK_ELEMENTS.has(name))markBreak(fields.at(-1),inserted,deleted);
  }
  const rootFields:Field[]=[];
  for(const node of part.nodes)visit(node,new Map(),false,false,rootFields,false,false,false,"","");
  if(rootFields.length)unsafe();
}
/** External relationship IDs per source part (`dir/_rels/name.rels` belongs to `dir/name`). */
function externalRelationshipIds(files:{name:string;data:Buffer}[]){
  const result=new Map<string,Set<string>>();
  for(const file of files){
    const key=partKey(file.name),match=key.match(/^(.*?)(?:^|\/)_rels\/([^/]+)\.rels$/);
    if(!match)continue;
    const source=(match[1]?match[1]+"/":"")+match[2],ids=new Set<string>();
    for(const node of children(root(parse(file.data.toString("utf8")),"Relationships")??{}))if(local(tag(node))==="Relationship"&&(attr(node,"TargetMode").trim().toLowerCase()==="external"||/^[a-z][a-z0-9+.-]*:|^[\\/]{2}/i.test(attr(node,"Target").trim())))ids.add(attr(node,"Id").trim().toLowerCase());
    if(ids.size)result.set(source,ids);
  }
  return result;
}
/** Relationship types pointing at each internal part (from every `.rels` part). */
function incomingRelationshipTypes(files:{name:string;data:Buffer}[]){
  const result=new Map<string,string[]>();
  for(const file of files){
    const key=partKey(file.name),match=key.match(/^(.*?)(?:^|\/)_rels\/([^/]+)\.rels$/);
    if(!match&&key!=="_rels/.rels")continue;
    // `_rels/.rels` belongs to the package root; `dir/_rels/name.rels` to `dir/name`.
    const source=match?(match[1]?match[1]+"/":"")+match[2]:"";
    for(const node of children(root(parse(file.data.toString("utf8")),"Relationships")??{})){
      if(local(tag(node))!=="Relationship"||attr(node,"TargetMode").trim().toLowerCase()==="external")continue;
      const target=relationshipTarget(source,attr(node,"Target"));
      result.set(target,[...(result.get(target)??[]),attr(node,"Type").trim()]);
    }
  }
  return result;
}
function load(buffer:Buffer){
  const files=unzipOffice(buffer);
  if(new Set(files.map(file=>partKey(file.name))).size!==files.length)throw new Error("Invalid or unsupported Office ZIP.");
  if(files.some(file=>/vbaProject|vbaData|_xmlsignatures\//i.test(partKey(file.name))))throw new Error("Bitte eine unsignierte Wordvorlage ohne Makros verwenden.");
  const types=partText(files,"[content_types].xml"),typePart=parse(types),contentTypes=children(root(typePart,"Types")??{});
  const override=(key:string)=>contentTypes.filter(node=>local(tag(node))==="Override"&&partKey(attr(node,"PartName"))===key);
  const mainTypes=override("word/document.xml");
  if(files.some(file=>/^word\/(?:activex|embeddings)\/|(?:^|\/)(?:webextensions|customui)\/|attachedtoolbars/.test(partKey(file.name)))||contentTypes.some(node=>/macroEnabled|vbaProject|vbaData|activeX|oleObject|webextension|attachedToolbars|keyMapCustomizations|customUI/i.test(attr(node,"ContentType"))))throw new Error("Bitte eine Wordvorlage ohne Makros, ActiveX, Add-ins oder eingebettete Objekte verwenden.");
  if(mainTypes.length!==1||![DOCX_TYPE,DOTX_TYPE].includes(attr(mainTypes[0],"ContentType").trim()))throw new Error("Bitte eine DOCX- oder DOTX-Vorlage verwenden.");
  // Word opens the parts the relationships name, not fixed paths: the processed parts must be the ones Word uses.
  const relationships=(source:string,rels:string,type:string)=>{const file=named(files,rels);return file?children(root(parse(file.data.toString("utf8")),"Relationships")??{}).filter(node=>local(tag(node))==="Relationship"&&attr(node,"Type").trim().endsWith("/"+type)).map(node=>relationshipTarget(source,attr(node,"Target"))):[];};
  const main=relationships("","_rels/.rels","officeDocument"),settingsTargets=relationships("word/document.xml","word/_rels/document.xml.rels","settings");
  if(main.length!==1||main[0]!=="word/document.xml"||settingsTargets.some(target=>target!=="word/settings.xml"))throw new Error("Bitte eine DOCX- oder DOTX-Vorlage verwenden.");
  const document=parse(partText(files,"word/document.xml")),styles=parse(partText(files,"word/styles.xml"));
  if(!document.xml.includes(WORD_NS))throw new Error("Dieses Word-Format wird nicht unterstützt. Bitte als DOCX oder DOTX speichern.");
  if(!styleNodes(styles).some(node=>attr(node,"type")==="paragraph"))throw new Error("Die Vorlage enthält keine zuordenbaren Absatzformatvorlagen.");
  // Office XML parts can have arbitrary extensions; the package content type is
  // authoritative, and anything Word could parse as XML is checked as well.
  // Never fetch external entities or relationships.
  const externals=externalRelationshipIds(files),incoming=incomingRelationshipTypes(files);
  // One content type per part and extension: a second, conflicting entry must not decide the check.
  const overrideKeys=contentTypes.filter(node=>local(tag(node))==="Override").map(node=>partKey(attr(node,"PartName")));
  const defaultKeys=contentTypes.filter(node=>local(tag(node))==="Default").map(node=>attr(node,"Extension").trim().toLowerCase());
  if(new Set(overrideKeys).size!==overrideKeys.length||new Set(defaultKeys).size!==defaultKeys.length)throw new Error("Invalid or unsupported Office ZIP.");
  for(const file of files){
    const key=partKey(file.name),type=override(key)[0]??contentTypes.find(node=>local(tag(node))==="Default"&&attr(node,"Extension").trim().toLowerCase()===key.split(".").at(-1));
    const mediaType=plainType(attr(type,"ContentType"));
    // Embedded SVG parts can carry scripts, foreignObject or external URLs and are rejected outright.
    if(mediaType==="image/svg+xml"||/\.svgz?$/i.test(key))throw new Error("Bitte eine Wordvorlage ohne aktive Inhalte, eingebettete Objekte oder externe Ressourcen verwenden. Bilder müssen eingebettet sein; normale Weblinks sind erlaubt.");
    // Fail closed: only allowlisted binary media skip the XML check; anything else must be passive XML.
    if(BINARY_TYPES.has(mediaType)&&!looksXml(file.data))continue;
    // Custom XML data items: plain XML under customXml/, reached only through customXml relationships.
    const sources=incoming.get(key)??[];
    const customData=/^customxml\/[^/]+$/.test(key)&&["application/xml","text/xml"].includes(mediaType)&&sources.length>0&&sources.every(source=>CUSTOM_XML_TYPE.test(source));
    validatePassivePart(parse(file.data.toString("utf8")),key,externals.get(key),customData);
  }
  return {files,types,document,styles};
}
function styleNodes(part:Part){return children(root(part,"styles")??{}).filter(node=>local(tag(node))==="style");}
function chooseStyles(styles:Part):WordStyleMapping{
  const nodes=styleNodes(styles).filter(node=>attr(node,"type")==="paragraph");
  const pick=(candidates:string[],fallback:string)=>candidates.map(candidate=>nodes.find(node=>attr(node,"styleId")===candidate||attr(find(node,"name"),"val")===candidate)).find(Boolean)??nodes.find(node=>attr(node,"styleId")===fallback)??nodes[0];
  const body=attr(nodes.find(node=>attr(node,"default")==="1")??pick(["Standard","Normal"],""),"styleId");
  return {
    body,section:attr(pick(["Bereich","Heading1","berschrift1","heading 1"],body),"styleId"),
    publicTopic:attr(pick(["TOP1","TOP 1","Heading1","berschrift1","heading 1"],body),"styleId"),
    publicSubtopic:attr(pick(["TOP2","TOP 2","Heading2","berschrift2","heading 2"],body),"styleId"),
    nonPublicTopic:attr(pick(["NTOP1","NÖ TOP 1","TOP1","TOP 1","Heading1","berschrift1"],body),"styleId"),
    nonPublicSubtopic:attr(pick(["NTOP2","NÖ TOP 2","TOP2","TOP 2","Heading2","berschrift2"],body),"styleId"),
  };
}
type LoadedTemplate=ReturnType<typeof load>;
export function inspectWordTemplate(buffer:Buffer):WordTemplateInfo{return inspectLoaded(load(buffer));}
/** Each package is unzipped and parsed once per request; the parse is synchronous and expensive. */
function inspectLoaded(source:LoadedTemplate):WordTemplateInfo{
  const body=children(mainBody(source.document)).filter(node=>tag(node)),styles=chooseStyles(source.styles);
  const topicStyles=new Set([styles.publicTopic,styles.publicSubtopic,styles.nonPublicTopic,styles.nonPublicSubtopic].filter(id=>id!==styles.body));
  const first=body.findIndex(node=>local(tag(node))==="p"&&topicStyles.has(paragraphStyle(node)));
  let last=first;
  for(let i=first;i>=0&&i<body.length;i++)if(topicStyles.has(paragraphStyle(body[i])))last=i;
  let end=Math.max(0,last+1);
  while(end<body.length&&local(tag(body[end]))==="p"&&!descendants(body[end],"bookmarkStart").some(node=>["Ende","ORLINA_AGENDA_END"].includes(attr(node,"name"))))end++;
  const start=first>0&&paragraphStyle(body[first-1])===styles.section?first-1:first;
  const hasPlaceholder=body.some(node=>local(tag(node))==="p"&&text(node).trim()==="{{TAGESORDNUNG}}");
  return {styles:styleNodes(source.styles).filter(node=>attr(node,"type")==="paragraph").map(node=>({id:attr(node,"styleId"),name:attr(find(node,"name"),"val")||attr(node,"styleId")})),
    blocks:body.filter(node=>local(tag(node))!=="sectPr").map(node=>({index:body.indexOf(node),label:`${body.indexOf(node)+1}: ${local(tag(node))==="tbl"?"Tabelle – ":""}${text(node).trim().slice(0,110)||"Leerer Absatz / Abschnittswechsel"}`})),hasPlaceholder,
    configuration:{styles,insertion:hasPlaceholder?"placeholder":first>=0?"replace":"append",start:Math.max(0,start),end},};
}
function validateReplacementBoundary(blocks:Node[],start:number,end:number){
  let depth=0;const depths=[0],markers=new Map<string,{start?:number;end?:number}>();
  for(const [index,block] of blocks.entries()){
    for(const field of descendants(block,"fldChar")){
      const type=attr(field,"fldCharType");if(type==="begin")depth++;else if(type==="end")depth--;
      if(depth<0)throw new Error("Die Vorlage enthält ein unvollständiges Wordfeld.");
    }
    depths.push(depth);
    for(const kind of ["bookmark","commentRange"]){
      for(const suffix of ["Start","End"]){
        for(const node of descendants(block,kind+suffix)){const key=`${kind}:${attr(node,"id")}`,entry=markers.get(key)??{};entry[suffix==="Start"?"start":"end"]=index;markers.set(key,entry);}
      }
    }
  }
  const inside=(index:number)=>index>=start&&index<end;
  if(depth!==0||depths[start]!==0||depths[end]!==0||[...markers.values()].some(marker=>marker.start!==undefined&&marker.end!==undefined&&inside(marker.start)!==inside(marker.end)))throw new Error("Der Musterbereich darf Textmarken, Kommentare oder Wordfelder nicht zerschneiden. Bitte den Bereich erweitern oder einen eigenen Platzhalter verwenden.");
}
export function validateWordConfiguration(buffer:Buffer,configuration:MeetingWordConfiguration){return validateLoaded(load(buffer),configuration);}
function validateLoaded(source:LoadedTemplate,configuration:MeetingWordConfiguration){
  const info=inspectLoaded(source);
  if(!configuration||!configuration.styles||Object.keys(wordStyleRoles).some(role=>!info.styles.some(style=>style.id===configuration.styles[role as keyof WordStyleMapping])))throw new Error("Bitte jeder Rolle eine vorhandene Absatzformatvorlage zuordnen.");
  if(!["replace","placeholder","append"].includes(configuration.insertion))throw new Error("Bitte eine gültige Einfügeposition wählen.");
  if(configuration.insertion==="placeholder"&&!info.hasPlaceholder)throw new Error("Der Platzhalter {{TAGESORDNUNG}} muss allein in einem Absatz stehen.");
  if(configuration.insertion==="replace"&&(!Number.isInteger(configuration.start)||!Number.isInteger(configuration.end)||configuration.start<0||configuration.end<=configuration.start||configuration.end>info.blocks.length))throw new Error("Bitte einen gültigen Musterbereich wählen (Ende ist das erste zu erhaltende Element).");
  const blocks=children(mainBody(source.document)).filter(node=>tag(node));
  if(configuration.insertion==="replace")validateReplacementBoundary(blocks,configuration.start,configuration.end);
  if(configuration.insertion==="placeholder"){
    const indexes=blocks.flatMap((node,index)=>local(tag(node))==="p"&&text(node).trim()==="{{TAGESORDNUNG}}"?[index]:[]);
    if(indexes.length!==1||descendants(blocks[indexes[0]],"sdt").length||descendants(blocks[indexes[0]],"sectPr").length)throw new Error("Bitte genau einen einfachen Platzhalterabsatz ohne Inhaltssteuerelement oder Abschnittswechsel verwenden.");
    validateReplacementBoundary(blocks,indexes[0],indexes[0]+1);
  }
  return configuration;
}

export type WordExportLine=string|{text:string;href?:string;bold?:boolean};
export type WordExportTopic={id:number;parentId:number|null;section:AgendaSection;number:string;title:string;lines:WordExportLine[]};
export type WordExportContent={topics:WordExportTopic[];settings:AgendaSettings;values:Record<string,string>};
function ensureWordPrefix(xml:string,element:string){
  return xml.replace(new RegExp(`<([\\w]+:)?${element}\\b[^>]*>`),opening=>{
    const name=opening.match(/^<([^\s/>]+)/)![1];
    if(!/xmlns:w=/.test(opening))opening=opening.replace(/\/?>$/,ending=>` xmlns:w="${WORD_NS}"${ending}`);
    return opening.endsWith("/>")?opening.slice(0,-2)+`></${name}>`:opening;
  });
}
function paragraph(style:string,value:string,props="",bookmark?:{id:number;name:string},link?:{id:string;style:string},bold=false){
  const run=`<w:r>${link||bold?`<w:rPr>${link?(link.style?`<w:rStyle w:val="${wordXmlEscape(link.style)}"/>`:'<w:u w:val="single"/>'):""}${bold?'<w:b w:val="1"/><w:bCs w:val="1"/>':""}</w:rPr>`:""}<w:t xml:space="preserve">${wordXmlEscape(value)}</w:t></w:r>`;
  const content=link?`<w:hyperlink r:id="${link.id}" w:history="1">${run}</w:hyperlink>`:run;
  return `<w:p><w:pPr><w:pStyle w:val="${wordXmlEscape(style)}"/>${props}</w:pPr>${bookmark?`<w:bookmarkStart w:id="${bookmark.id}" w:name="${bookmark.name}"/>`:""}${content}${bookmark?`<w:bookmarkEnd w:id="${bookmark.id}"/>`:""}</w:p>`;
}
/** Derive numbering geometry from the actual mapped styles; never modify their definitions. */
function numbering(source:ReturnType<typeof load>,mapping:WordStyleMapping,settings:AgendaSettings){
  let xml=named(source.files,"word/numbering.xml")?.data.toString("utf8")??`<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${WORD_NS}"></w:numbering>`;
  xml=ensureWordPrefix(xml,"numbering");const part=parse(xml),nodes=children(root(part,"numbering")??{}),styles=styleNodes(source.styles);
  const effective=(id:string,seen=new Set<string>()):{numId:string;level:number}|null=>{
    if(seen.has(id))return null;seen.add(id);const node=styles.find(s=>attr(s,"styleId")===id);if(!node)return null;
    const props=find(node,"pPr"),num=props&&find(props,"numPr"),numId=num&&attr(find(num,"numId"),"val");
    if(numId&&numId!=="0")return {numId,level:Number(attr(find(num!,"ilvl"),"val")||0)};
    const parent=attr(find(node,"basedOn"),"val");return parent?effective(parent,seen):null;
  };
  const level=(style:string,seen=new Set<string>()):Node|undefined=>{
    if(seen.has(style))return;seen.add(style);const info=effective(style);if(!info)return;
    const instance=nodes.find(node=>local(tag(node))==="num"&&attr(node,"numId")===info.numId),aid=instance&&attr(find(instance,"abstractNumId"),"val");
    const abstract=nodes.find(node=>local(tag(node))==="abstractNum"&&attr(node,"abstractNumId")===aid);
    if(!abstract)return;const direct=children(abstract).find(node=>local(tag(node))==="lvl"&&Number(attr(node,"ilvl"))===info.level);
    if(direct)return direct;const link=attr(find(abstract,"numStyleLink"),"val");return link?level(link,seen):undefined;
  };
  let abstractId=Math.max(0,...nodes.filter(n=>local(tag(n))==="abstractNum").map(n=>Number(attr(n,"abstractNumId"))))+1;
  let numId=Math.max(0,...nodes.filter(n=>local(tag(n))==="num").map(n=>Number(attr(n,"numId"))))+1;
  const ids={} as Record<AgendaSection,number>,abstracts:string[]=[],instances:string[]=[];
  for(const section of agendaSections(settings).filter(section=>section!=="opening")){
    const roles=section==="public"?[mapping.publicTopic,mapping.publicSubtopic]:[mapping.nonPublicTopic,mapping.nonPublicSubtopic];
    const format=(section==="public"?settings.publicNumbering??"arabic":settings.nonPublicNumbering??"roman")==="roman"?"upperRoman":"decimal";
    const levels=roles.map((style,index)=>{
      const original=level(style),props=original&&find(original,"pPr"),run=original&&find(original,"rPr");
      // Preserve list indents/tabs/fonts, while the configured numbering controls labels.
      return `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${index===0?format:"decimal"}"/><w:pStyle w:val="${wordXmlEscape(style)}"/><w:lvlText w:val="${index===0?"%1":"%1.%2"}"/><w:lvlJc w:val="left"/>${props?raw(part,props):""}${run?raw(part,run):""}</w:lvl>`;
    }).join("");
    abstracts.push(`<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="multilevel"/>${levels}</w:abstractNum>`);
    instances.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/></w:num>`);ids[section]=numId++;abstractId++;
  }
  const firstNum=nodes.find(node=>local(tag(node))==="num"),closing=xml.lastIndexOf("</");
  xml=patch(part,firstNum?[{start:bounds(part,firstNum).start,end:bounds(part,firstNum).start,text:abstracts.join("")},{start:closing,end:closing,text:instances.join("")}]:[{start:closing,end:closing,text:abstracts.join("")+instances.join("")}]);
  ids.opening=ids.public;
  return {xml,ids};
}
function fillMetadata(xml:string,values:Record<string,string>){
  const part=parse(xml),patches:Patch[]=[];const document=root(part,"document");if(!document)return xml;
  const aliases:Record<string,string>={Ort:"ORT",Datum:"DATUM",Beginn:"BEGINN",Sitzungsleitung:"SITZUNGSLEITUNG",Sitzungstitel:"SITZUNGSTITEL",Gremium:"GREMIUM"};
  const filled=new Set<Node>();
  for(const control of descendants(document,"sdt")){
    const props=find(control,"sdtPr"),content=find(control,"sdtContent"),alias=props&&attr(find(props,"alias"),"val");
    const key=alias&&aliases[alias],value=key?values[key]:undefined;
    if(!props||!content||value===undefined||find(props,"dataBinding")||(!find(props,"text")&&!find(props,"date")))continue;
    const texts=descendants(content,"t");if(!texts.length)continue;
    for(const [index,node] of texts.entries()){filled.add(node);patches.push({...bounds(part,node),text:filledText(part,node,index===0?value:"")});}
    const showing=find(props,"showingPlcHdr");if(showing){
      patches.push({...bounds(part,showing),text:""});
      for(const style of descendants(content,"rStyle"))if(/placeholder|platzhalter/i.test(attr(style,"val")))patches.push({...bounds(part,style),text:""});
    }
    const date=find(props,"date");if(date&&values.ISO_DATUM!==undefined){const dateXml=raw(part,date).replace(/\s+(?:\w+:)?fullDate\s*=\s*(?:"[^"]*"|'[^']*')/,"");const updated=values.ISO_DATUM?dateXml.replace(/<[^\s/>]+/,first=>first+` w:fullDate="${wordXmlEscape(values.ISO_DATUM)}"`):dateXml;patches.push({...bounds(part,date),text:updated});}
  }
  for(const node of descendants(document,"p")){
    const texts=descendants(node,"t").filter(t=>!filled.has(t));if(!texts.length)continue;
    const joined=texts.map(text).join("");
    if(!/\{\{(?:SITZUNGSTITEL|GREMIUM|DATUM|BEGINN|ORT|SITZUNGSLEITUNG)\}\}/.test(joined))continue;
    // Patch only text nodes; runs, formatting, controls and surrounding markup survive.
    const matches=[...joined.matchAll(/\{\{(SITZUNGSTITEL|GREMIUM|DATUM|BEGINN|ORT|SITZUNGSLEITUNG)\}\}/g)];
    let offset=0;const ranges=texts.map(t=>{const start=offset;offset+=text(t).length;return {node:t,start,end:offset,value:text(t)};});
    for(const match of matches.reverse()){
      const start=match.index!,end=start+match[0].length;
      for(const range of ranges){if(range.end<=start||range.start>=end)continue;range.value=range.value.slice(0,Math.max(0,start-range.start))+(range.start<=start?values[match[1]]??"":"")+range.value.slice(Math.min(range.value.length,end-range.start));}
    }
    for(const range of ranges)patches.push({...bounds(part,range.node),text:filledText(part,range.node,range.value)});
  }
  return patch(part,patches);
}
/** Resolve linked headers/footers before sections move, so their appearance cannot depend on the new predecessor. */
function sectionProperties(part:Part){
  const inherited=new Map<string,{kind:string;xml:string}>(),result=new Map<Node,string>();
  for(const section of descendants(root(part,"document")!,"sectPr")){
    const references=children(section).filter(node=>["headerReference","footerReference"].includes(local(tag(node))));
    for(const reference of references){const kind=local(tag(reference));inherited.set(`${kind}:${attr(reference,"type")}`,{kind,xml:raw(part,reference)});}
    const original=raw(part,section),base=bounds(part,section).start;
    let remaining=original;
    for(const reference of [...references].reverse()){const b=bounds(part,reference);remaining=remaining.slice(0,b.start-base)+remaining.slice(b.end-base);}
    if(remaining.endsWith("/>"))remaining=remaining.slice(0,-2)+`></${tag(section)}>`;
    const ordered=[...inherited.values()].sort((a,b)=>(a.kind==="headerReference"?0:1)-(b.kind==="headerReference"?0:1));
    const opening=remaining.indexOf(">")+1;
    result.set(section,remaining.slice(0,opening)+ordered.map(ref=>ref.xml).join("")+remaining.slice(opening));
  }
  return result;
}
/** Patch only the document body, numbering and field-refresh flag; opaque package parts stay byte-identical. */
export function buildWordFromTemplate(buffer:Buffer,configuration:MeetingWordConfiguration,content:WordExportContent):Buffer{
  const source=load(buffer);validateLoaded(source,configuration);const mapping=configuration.styles;
  source.document=parse(ensureWordPrefix(source.document.xml,"document"));
  const part=source.document,body=mainBody(part),blocks=children(body).filter(node=>tag(node)),patches:Patch[]=[],nums=numbering(source,mapping,content.settings);
  let bookmarkId=Math.max(0,...descendants(root(part,"document")!,"bookmarkStart").map(node=>Number(attr(node,"id"))||0))+1;
  const prefix=`Orlina${bookmarkId}_`,bookmarks=new Map<number,{id:number;name:string}>();
  for(const topic of content.topics)bookmarks.set(topic.id,{id:bookmarkId++,name:`${prefix}TOP${topic.id}`});
  const relPart=parse(partText(source.files,"word/_rels/document.xml.rels")),relRoot=root(relPart,"Relationships")!;
  const usedIds=new Set(children(relRoot).map(node=>attr(node,"Id"))),hyperlinks=new Map<string,string>();
  const hyperlinkStyle=attr(styleNodes(source.styles).find(node=>attr(node,"type")==="character"&&/^(hyperlink|internet link)$/i.test(attr(find(node,"name"),"val"))),"styleId");
  function cardLink(href:string){
    const url=new URL(href);if(!["http:","https:"].includes(url.protocol)||url.username||url.password)throw new Error("Ungültiger Kartenlink.");
    const target=url.href;let id=hyperlinks.get(target);
    if(!id){id=`orlinaCard${hyperlinks.size+1}`;while(usedIds.has(id))id+="x";usedIds.add(id);hyperlinks.set(target,id);}return id;
  }
  const sectionContent=(section:AgendaSection)=>{
    let xml=section==="opening"?"":paragraph(mapping.section,agendaSectionLabels[section],'<w:keepNext/><w:numPr><w:numId w:val="0"/></w:numPr><w:outlineLvl w:val="0"/>');
    const topics=content.topics.filter(topic=>topic.section===section);
    if(!topics.length&&section!=="opening")xml+=paragraph(mapping.body,"Keine TOPs in diesem Bereich eingeplant.");
    for(const topic of topics){
      const child=topic.parentId!=null,style=section!=="non_public"?(child?mapping.publicSubtopic:mapping.publicTopic):(child?mapping.nonPublicSubtopic:mapping.nonPublicTopic);
      xml+=paragraph(style,topic.title,`<w:keepNext/><w:numPr><w:ilvl w:val="${child?1:0}"/><w:numId w:val="${nums.ids[section]}"/></w:numPr><w:outlineLvl w:val="${child?1:0}"/>`,bookmarks.get(topic.id));
      for(const line of topic.lines){
        if(typeof line==="string")for(const paragraphText of line.split(/\r?\n/))xml+=paragraph(mapping.body,paragraphText);
        else for(const paragraphText of line.text.split(/\r?\n/))xml+=paragraph(mapping.body,paragraphText,"",undefined,line.href?{id:cardLink(line.href),style:hyperlinkStyle}:undefined,line.bold);
      }
    }
    return xml;
  };
  let start:number,end:number;
  if(configuration.insertion==="placeholder"){
    const placeholders=blocks.filter(node=>local(tag(node))==="p"&&text(node).trim()==="{{TAGESORDNUNG}}");
    if(placeholders.length!==1||descendants(placeholders[0],"sectPr").length)throw new Error("Bitte genau einen Platzhalterabsatz ohne Abschnittswechsel verwenden.");
    ({start,end}=bounds(part,placeholders[0]));patches.push({start,end,text:agendaSections(content.settings).map(sectionContent).join("")});
  }else if(configuration.insertion==="append"){
    const section=blocks.find(node=>local(tag(node))==="sectPr");const at=section?bounds(part,section).start:part.xml.lastIndexOf("</",bounds(part,body).end-1);start=at;end=at;patches.push({start,end,text:agendaSections(content.settings).map(sectionContent).join("")});
  }else{
    const selected=blocks.slice(configuration.start,configuration.end);start=bounds(part,selected[0]).start;end=bounds(part,selected.at(-1)!).end;
    const breaks=selected.flatMap(node=>descendants(node,"sectPr").map(section=>({node,section})));
    const terminal=blocks.find(node=>local(tag(node))==="sectPr");
    let replacement="";
    if(breaks.length===0){replacement+=agendaSections(content.settings).map(sectionContent).join("");}
    else{
      // Section properties belong to the preceding content. Retain front matter and
      // move the existing public/nonpublic page systems with their semantic section.
      if(breaks.length!==2||!terminal)throw new Error("Der Musterbereich enthält eine komplexe Abschnittsstruktur. Bitte einen einzelnen Platzhalterabsatz in einer vorbereiteten Vorlage verwenden.");
      const first=breaks[0],second=breaks[1];
      const between=blocks.slice(blocks.indexOf(first.node)+1,blocks.indexOf(second.node));
      const originals=new Set(between.map(text).map(value=>value.replace(/\s+/g," ").trim()).filter(value=>value===agendaSectionLabels.public||value===agendaSectionLabels.non_public));
      if(originals.size!==1)throw new Error("Die Seitenabschnitte können keinem Tagesordnungsbereich sicher zugeordnet werden. Bitte einen Platzhalter verwenden.");
      const middleIsNonPublic=originals.has(agendaSectionLabels.non_public);
      const resolved=sectionProperties(part);
      const sectionProps={public:resolved.get(middleIsNonPublic?terminal:second.section)!,non_public:resolved.get(middleIsNonPublic?second.section:terminal)!};
      const order=agendaSections(content.settings).filter(section=>section!=="opening");
      replacement=sectionContent("opening")+raw(part,first.node)+sectionContent(order[0])+`<w:p><w:pPr>${sectionProps[order[0]]}</w:pPr></w:p>`+sectionContent(order[1]);
      patches.push({...bounds(part,terminal),text:sectionProps[order[1]]});
    }
    patches.push({start,end,text:replacement});
  }
  // Replace cached TOC entries as well: never ship stale sample TOPs or page references.
  let fieldDepth=0,tocStart:Node|undefined;
  for(const node of blocks){
    const begin=bounds(part,node).start;
    if(begin>=start&&begin<end)continue;
    for(const field of descendants(node,"fldChar")){
      if(attr(field,"fldCharType")==="begin")fieldDepth++;
      else if(attr(field,"fldCharType")==="end")fieldDepth--;
    }
    if(descendants(node,"instrText").some(instruction=>children(instruction).some(t=>/^TOC\s/.test(String(t["#text"]??"").trim())&&!/\\[caf]\b/.test(String(t["#text"]??"")))))tocStart=node;
    if(tocStart&&fieldDepth===0){
      const field='<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-2" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>';
      const tocStyles=styleNodes(source.styles);
      const tocStyle=(level:number)=>attr(tocStyles.find(style=>attr(find(style,"name"),"val").toLowerCase()===`toc ${level}`),"styleId")||mapping.body;
      const entries=agendaSections(content.settings).flatMap(section=>[
        ...(section==="opening"?[]:[{value:agendaSectionLabels[section],level:1,anchor:""}]),
        ...content.topics.filter(topic=>topic.section===section).map(topic=>({value:`${topic.number} ${topic.title}`,level:topic.parentId==null?1:2,anchor:bookmarks.get(topic.id)!.name})),
      ]);
      const cache=entries.map((entry,index)=>`<w:p><w:pPr><w:pStyle w:val="${wordXmlEscape(tocStyle(entry.level))}"/></w:pPr>${index===0?field:""}${entry.anchor?`<w:hyperlink w:anchor="${entry.anchor}">`:""}<w:r><w:t>${wordXmlEscape(entry.value)}</w:t></w:r>${entry.anchor?"</w:hyperlink>":""}${index===entries.length-1?'<w:r><w:fldChar w:fldCharType="end"/></w:r>':""}</w:p>`).join("");
      patches.push({start:bounds(part,tocStart).start,end:bounds(part,node).end,text:cache});tocStart=undefined;
    }
  }
  let document=fillMetadata(patch(part,patches),content.values);
  if(hyperlinks.size)document=document.replace(/<([\w]+:)?document\b[^>]*>/,opening=>/xmlns:r=/.test(opening)?opening:opening.slice(0,-1)+' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
  parse(document);
  const files=source.files.map(file=>{
    const key=partKey(file.name);
    if(key==="word/document.xml")return {...file,data:Buffer.from(document)};
    if(key==="[content_types].xml"){
      const types=source.types.replace(DOTX_TYPE,DOCX_TYPE);
      return {...file,data:Buffer.from(types)};
    }
    if(key==="word/numbering.xml")return {...file,data:Buffer.from(nums.xml)};
    if(key==="word/settings.xml"){
      const settings=ensureWordPrefix(file.data.toString("utf8"),"settings"),settingsPart=parse(settings),settingsRoot=root(settingsPart,"settings")!;
      const clean=patch(settingsPart,descendants(settingsRoot,"updateFields").map(node=>({...bounds(settingsPart,node),text:""})));
      return {...file,data:Buffer.from(clean.replace(/<\/[^>]*settings>/,'<w:updateFields w:val="false"/>$&'))};
    }
    return file;
  });
  function ensurePart(name:string,data:Buffer,contentType:string,relationshipType:string){
    if(!named(files,name))files.push({name,data});
    const types=named(files,"[content_types].xml")!,typeXml=types.data.toString("utf8"),typePart=parse(typeXml),typeRoot=root(typePart,"Types")!;
    const typePrefix=tag(typeRoot).includes(":")?tag(typeRoot).split(":")[0]+":":"";
    if(!children(typeRoot).some(node=>local(tag(node))==="Override"&&partKey(attr(node,"PartName"))===name))types.data=Buffer.from(typeXml.replace(/<\/[^>]*Types>/,()=>`<${typePrefix}Override PartName="/${name}" ContentType="${contentType}"/>`+typeXml.match(/<\/[^>]*Types>/)![0]));
    const rel=named(files,"word/_rels/document.xml.rels");if(!rel)throw new Error("Word-Beziehungen fehlen.");
    const relXml=rel.data.toString("utf8"),relPart=parse(relXml),relRoot=root(relPart,"Relationships")!,rels=children(relRoot),relPrefix=tag(relRoot).includes(":")?tag(relRoot).split(":")[0]+":":"";
    if(!rels.some(node=>attr(node,"Type")===relationshipType)){
      const used=new Set(rels.map(node=>attr(node,"Id")));let id="orlina"+name.replace(/[^a-z]/gi,"");while(used.has(id))id+="x";
      rel.data=Buffer.from(relXml.replace(/<\/[^>]*Relationships>/,closing=>`<${relPrefix}Relationship Id="${id}" Type="${relationshipType}" Target="${name.slice(5)}"/>`+closing));
    }
  }
  ensurePart("word/numbering.xml",Buffer.from(nums.xml),"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml","http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering");
  ensurePart("word/settings.xml",Buffer.from(`<w:settings xmlns:w="${WORD_NS}"><w:updateFields w:val="false"/></w:settings>`),"application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml","http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings");
  if(hyperlinks.size){
    const rel=named(files,"word/_rels/document.xml.rels")!,prefix=tag(relRoot).includes(":")?tag(relRoot).split(":")[0]+":":"";
    const additions=[...hyperlinks].map(([target,id])=>`<${prefix}Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${wordXmlEscape(target)}" TargetMode="External"/>`).join("");
    rel.data=Buffer.from(rel.data.toString("utf8").replace(/<\/[^>]*Relationships>/,closing=>additions+closing));
  }
  // Verify the package we actually return, including every XML part and CRC.
  const output=zip(files);load(output);document="";return output;
}
