"use strict";

const ROOT = "Sistema/Painel do Cofre";
const COLLECTIONS = ROOT + "/Assuntos";
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const compare = (a, b) => collator.compare(a, b);
const tagKey = tag => tag.replace(/^#/, "").normalize("NFC").toLocaleLowerCase("pt-BR");
const fold = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const escapeText = value => value.replace(/[\\[\]<>*_#;]/g, "\\$&");

function validTag(value) {
  const tag = value.trim().replace(/^#/,"").normalize("NFC");
  if (!/^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(tag) || /^\p{N}+$/u.test(tag))
    throw Error("Informe uma tag válida, por exemplo assunto/romanos.");
  return tag;
}

function tagEdit(from,to,descendants = false) {
  const key = tagKey(from);
  return value=>{
    const raw = value.replace(/^#/,"").normalize("NFC");
    const lower = tagKey(raw);
    if (lower!==key && !(descendants && lower.startsWith(key+"/"))) return value;
    if (to===null) return null;
    const tail = raw.split("/").slice(from.split("/").length);
    return (value.startsWith("#")?"#":"")+[to,...tail].join("/");
  };
}

function rewriteSpans(text,spans) {
  let result=text, next=text.length;
  for (const {start,end,expected,replacement} of [...spans].sort((a,b)=>b.start-a.start)) {
    if (end>next || start<0 || start>=end || text.slice(start,end)!==expected)
      throw Error("O arquivo mudou. Abra a lista novamente antes de editar.");
    result=result.slice(0,start)+replacement+result.slice(end);
    next=start;
  }
  return result;
}

function unlinkIndexEntries(text,references,label) {
  const spans=references.map(ref=>{
    const {start,end}=ref.position;
    const a=start.offset, b=end.offset;
    if (text.slice(a,b)!==ref.original) throw Error("O índice mudou. Abra a pasta novamente.");
    const line=text.lastIndexOf("\n",a-1)+1;
    const newline=text.indexOf("\n",b);
    const after=newline<0?text.length:newline+1;
    if (/^[ \t]*(?:>[ \t]*)*[-+*][ \t]+$/u.test(text.slice(line,a)) && !text.slice(b,after).trim()) {
      return {start:line,end:after,expected:text.slice(line,after),replacement:""};
    }
    return {start:a,end:b,expected:ref.original,replacement:escapeText(ref.displayText || label)};
  });
  return rewriteSpans(text,spans);
}

function markdownLink(path, label = "") {
  if (/[\[\]|#^%\\\r\n]/u.test(path) || /[\[\]|\\\r\n]/u.test(label)) {
    const url = path.split("/").map(encodeURIComponent).join("/");
    return "[" + escapeText(label || path.split("/").at(-1)) + "](<" + url + ">)";
  }
  return "[[" + path + (label ? "|" + label.replace(/[\[\]|\\\r\n]/g, " ") : "") + "]]";
}

const typeLabels = new Map(Object.entries({md:"Markdown",pdf:"PDF",doc:"Word",docx:"Word",ppt:"PowerPoint",pptx:"PowerPoint",
  xls:"Excel",xlsx:"Excel",png:"Imagens",jpg:"Imagens",jpeg:"Imagens",gif:"Imagens",
  webp:"Imagens",svg:"Imagens",avif:"Imagens",mp3:"Áudio",wav:"Áudio",m4a:"Áudio",
  ogg:"Áudio",mp4:"Vídeo",mov:"Vídeo",webm:"Vídeo",canvas:"Canvas",base:"Bases"}));
function extensionGroup(path) {
  const name = path.split("/").at(-1);
  const dot = name.lastIndexOf(".");
  const type = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return typeLabels.get(type) || (type ? type.toUpperCase() : "Sem extensão");
}

function groupEntries(entries, byType, pathOf = entry=>entry) {
  if (!byType) return [["Arquivos", entries]];
  const groups = new Map();
  for (const entry of entries) {
    const name = extensionGroup(pathOf(entry));
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  return [...groups].sort(([a], [b]) => compare(a,b));
}

function tagTree(tags) {
  const root = { children: new Map(), files: new Set() };
  for (const [name, paths] of tags) {
    let current = root;
    const parts = name.split("/");
    for (const [i, part] of parts.entries()) {
      const key = tagKey(part);
      if (!current.children.has(key)) {
        current.children.set(key, { name: part, tag: parts.slice(0, i+1).join("/"), files: new Set(), children: new Map() });
      }
      current = current.children.get(key);
    }
    for (const path of paths) current.files.add(path);
  }
  return root;
}

function indexFolders(headings,links) {
  const root = { id:"",title:"",children:[],links:[] };
  const sections = new Map([["",root]]);
  const stack = [{ level:0,node:root }];
  const boundaries = [];
  for (const [index,heading] of headings.entries()) {
    if (index===0 && heading.level===1) continue;
    while (stack.at(-1).level>=heading.level) stack.pop();
    const node = { id:String(index),title:heading.heading,children:[],links:[] };
    stack.at(-1).node.children.push(node);
    sections.set(node.id,node);
    stack.push({ level:heading.level,node });
    boundaries.push({ offset:heading.position.start.offset,node });
  }
  let i = 0;
  let current = root;
  for (const link of [...links].sort((a,b)=>a.position.start.offset-b.position.start.offset)) {
    while (i<boundaries.length && boundaries[i].offset<link.position.start.offset) current=boundaries[i++].node;
    current.links.push(link);
  }
  return { root,sections };
}

const greekKey = text=>fold(text).replace(/ς/g,"σ").trim();
const greekQuery = text=>/^\p{Script=Greek}[\p{Script=Greek}\p{M}]*$/u.test(text.normalize("NFD").trim());

function parseBdagLocator(text) {
  const entries = [];
  const seen = new Set();
  for (const row of text.matchAll(/^- \[\[(Fonte - P(\d{4}))\|(.+?) — p\. (\d+)\]\][ \t]*\r?$/gmu)) {
    const [,note,number,heading,label] = row;
    const page = Number(number);
    if (!page || page!==Number(label)) continue;
    const headword = heading.split(",",1)[0].trim();
    const key = greekKey(headword);
    const id = headword+"\n"+page;
    if (!key || seen.has(id)) continue;
    seen.add(id);
    entries.push({page,note,heading,key});
  }
  return entries;
}

function findBdagEntries(entries,query,limit = 40) {
  const key = greekKey(query);
  if (!key) return { matches:[],total:0 };
  const exact = [], starts = [], other = [];
  for (const entry of entries) {
    if (entry.key===key) exact.push(entry);
    else if (entry.key.startsWith(key)) starts.push(entry);
    else if (entry.key.includes(key)) other.push(entry);
  }
  return { matches:[...exact,...starts,...other].slice(0,limit),total:exact.length+starts.length+other.length };
}

function findBdagPages(text,query) {
  if (!greekQuery(query)) return [];
  const pattern = new RegExp("(?<![\\p{L}\\p{M}])"+greekKey(query)+"(?![\\p{L}\\p{M}])","u");
  const pages = text.split(/^##[ \t]+Página[ \t]+(\d+)[^\r\n]*[\r\n]+/gmu);
  const matches = [];
  for (let i=1;i<pages.length;i+=2) if (pattern.test(greekKey(pages[i+1]))) matches.push(Number(pages[i]));
  return matches;
}

function cleanTitle(value) {
  const title = value.trim().replace(/\s+/gu, " ");
  if (!title || title.length > 150) throw Error("Informe um nome de 1 a 150 caracteres.");
  return title;
}

function renderCollection(collection, children = []) {
  const { id, parent, title, grouping, entries, labels } = collection;
  // The marker stores identity and layout. The actual membership is the visible Markdown list.
  const meta = encodeURIComponent(JSON.stringify({ id,parent,title,grouping }));
  const lines = ["<!-- painel-colecao:" + meta + " -->", "", "# " + escapeText(title), ""];
  lines.push("<!-- painel-filhos -->");
  if (children.length) {
    lines.push("", "## Subcoleções", "");
    for (const child of children) lines.push("- " + markdownLink(child.path, child.title));
    lines.push("");
  }
  lines.push("<!-- /painel-filhos -->", "");
  lines.push("<!-- painel-arquivos -->");
  for (const [heading, files] of groupEntries(entries, grouping === "type")) {
    if (!files.length) continue;
    lines.push("", "## " + escapeText(heading), "");
    for (const path of files) lines.push("- " + markdownLink(path,labels?.[path]));
  }
  lines.push("", "<!-- /painel-arquivos -->");
  return lines.join("\n") + "\n";
}

const collectionHeader = /^<!-- painel-colecao:(\S+) -->\r?$/m;
const entriesBlock = /^<!-- painel-arquivos -->\r?\n([\s\S]*?)^<!-- \/painel-arquivos -->\r?$/m;
const childrenBlock = /^<!-- painel-filhos -->\r?\n[\s\S]*?^<!-- \/painel-filhos -->\r?$/m;
function readCollection(text, path) {
  const metadata = text.match(collectionHeader);
  const block = text.match(entriesBlock);
  if (!metadata || !block) return null;
  const { id, parent, title, grouping } = JSON.parse(decodeURIComponent(metadata[1]));
  if (!id || typeof title !== "string") throw Error("Coleção inválida em " + path);
  const entries = [];
  const labels = Object.create(null);
  for (const line of block[1].split(/\r?\n/)) {
    const wiki = line.match(/^- \[\[([^|\]]+)(?:\|([^\]]+))?\]\]\s*$/);
    const link = line.match(/^- \[((?:\\.|[^\]])*)\]\(<([^>]+)>\)\s*$/);
    if (!wiki && !link) continue;
    const target = wiki ? wiki[1] : decodeURIComponent(link[2]);
    entries.push(target);
    if (wiki?.[2]) labels[target] = wiki[2];
    else if (link) {
      const label = link[1].replace(/\\([\\[\]<>*_#;])/gu,"$1");
      if (label!==target.split("/").at(-1)) labels[target] = label;
    }
  }
  return { id,parent,title,grouping,entries:[...new Set(entries)],labels,path };
}

function replaceCollection(text, next, children) {
  const replacement = renderCollection(next,children);
  if (![collectionHeader,childrenBlock,entriesBlock].every(pattern=>pattern.test(text)))
    throw Error("A estrutura Markdown da coleção mudou.");
  return text
    .replace(collectionHeader, () => replacement.match(collectionHeader)[0])
    .replace(/^# .+$/m, () => "# " + escapeText(next.title))
    .replace(childrenBlock, () => replacement.match(childrenBlock)[0])
    .replace(entriesBlock, () => replacement.match(entriesBlock)[0]);
}

module.exports = { ROOT,COLLECTIONS,compare,tagKey,fold,escapeText,markdownLink,groupEntries,tagTree,indexFolders,
  validTag,tagEdit,rewriteSpans,unlinkIndexEntries,greekQuery,parseBdagLocator,findBdagEntries,findBdagPages,
  cleanTitle,renderCollection,readCollection,replaceCollection };
