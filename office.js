"use strict";

// Only explicit #tags in the package's keyword field belong to the panel.
const cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties";
const coreType="application/vnd.openxmlformats-package.core-properties+xml";
const relType="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
const standard="docProps/core.xml";
const hasOfficePath=path=>/\.(docx|pptx|xlsx)$/i.test(path)&&!/(^|\/)~\$/.test(path);
let zipLib;
function library(){return zipLib??=require("./jszip.min");}
const xmlText=node=>new XMLSerializer().serializeToString(node);
function parse(text){
  if(/<!DOCTYPE/i.test(text))throw Error("XML do Office incompatível.");
  const doc=new DOMParser().parseFromString(text,"application/xml");
  if(doc.querySelector("parsererror"))throw Error("Metadados do Office inválidos.");
  return doc;
}
async function readXML(zip,name){
  const entry=zip.file(name);
  if(!entry||entry._data?.uncompressedSize>2097152)throw Error("Metadados do Office ausentes ou grandes demais.");
  const bytes=await entry.async("uint8array");
  const encoding=bytes[0]===255?"utf-16le":bytes[0]===254?"utf-16be":"utf-8";
  return parse(new TextDecoder(encoding,{fatal:true}).decode(bytes));
}
function writeXML(zip,name,doc){
  zip.file(name,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'+xmlText(doc.documentElement),{createFolders:false});
}
function child(doc,name,attrs){
  const root=doc.documentElement;
  const el=doc.createElementNS(root.namespaceURI,name);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  root.appendChild(el);
  return el;
}
async function metadata(bytes,writing){
  const zip=await library().loadAsync(bytes);
  const names=Object.keys(zip.files);
  if(!zip.file("[Content_Types].xml")||!names.some(name=>/^(word\/document|xl\/workbook|ppt\/presentation)\.xml$/.test(name)))
    throw Error("O arquivo não é um documento Office compatível.");
  if(writing && names.some(n=>/^_xmlsignatures\//i.test(n)||zip.files[n].unsafeOriginalName&&zip.files[n].unsafeOriginalName!==n))
    throw Error("Documento assinado ou pacote incompatível. O arquivo foi preservado.");
  const rels=await readXML(zip,"_rels/.rels");
  const links=[...rels.documentElement.children];
  const link=links.find(e=>e.getAttribute("Type")?.endsWith("/metadata/core-properties"));
  const name=link?link.getAttribute("Target")?.replace(/^\//,""):standard;
  if(!name||name.includes("..")||link?.getAttribute("TargetMode")==="External")throw Error("Referência de metadados inválida.");
  const core=zip.file(name)?await readXML(zip,name):parse('<cp:coreProperties xmlns:cp="'+cp+'"/>');
  if(core.documentElement.localName!=="coreProperties")throw Error("Parte de metadados do Office inválida.");
  const field=core.getElementsByTagNameNS("*","keywords")[0];
  const values=(field?.textContent||"").split(/[;,\r\n]+/).map(s=>s.trim()).filter(Boolean);
  if(writing){
    if(!link){
      let id="rIdPanel";
      while(links.some(e=>e.getAttribute("Id")===id))id+="1";
      child(rels,"Relationship",{Id:id,Type:relType,Target:name});
      writeXML(zip,"_rels/.rels",rels);
    }
    const types=await readXML(zip,"[Content_Types].xml");
    if(![...types.documentElement.children].some(e=>e.getAttribute("PartName")==="/"+name)){
      child(types,"Override",{PartName:"/"+name,ContentType:coreType});
      writeXML(zip,"[Content_Types].xml",types);
    }
  }
  return {zip,core,name,field,values};
}
function tagValue(value,valid){
  if(value.startsWith("#"))try{return valid(value);}catch{}
  return null;
}
async function read(bytes,valid){
  const {values}=await metadata(bytes,false);
  return values.map(v=>tagValue(v,valid)).filter(Boolean);
}
async function edit(bytes,edits,{validTag,tagKey}){
  const {zip,core,name,field,values}=await metadata(bytes,true);
  const other=[],tags=new Map();
  for(const v of values){
    const tag=tagValue(v,validTag);
    if(tag)tags.set(tagKey(tag),tag);
    else other.push(v);
  }
  const before=[...tags.values()];
  for(const {from} of edits)if(from&&!tags.delete(tagKey(from)))throw Error("As tags mudaram. Abra o editor de novo.");
  for(const {to} of edits)if(to){
    const tag=validTag(to);
    tags.set(tagKey(tag),tag);
  }
  const next=[...tags.values()];
  if(JSON.stringify(before)===JSON.stringify(next))return {tags:next};
  const keywords=field||core.createElementNS(core.documentElement.namespaceURI,"cp:keywords");
  if(!field)core.documentElement.appendChild(keywords);
  keywords.textContent=[...other,...next.map(tag=>"#"+tag)].join("; ");
  writeXML(zip,name,core);
  // Reuse compressed streams for unchanged Office parts, including media.
  const data=await zip.generateAsync({type:"arraybuffer",compression:"DEFLATE",compressionOptions:{level:6}});
  if(JSON.stringify(await read(data,validTag))!==JSON.stringify(next))throw Error("Não foi possível verificar os metadados.");
  return {tags:next,data};
}
module.exports={hasOfficePath,read,edit};
