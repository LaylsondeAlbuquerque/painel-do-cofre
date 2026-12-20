"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path").posix;
const core = require("./core");
const {tagNetwork,layoutGraph,stepGraph,fileEdges}=require("./graph");
class Folder { constructor(path) { this.path=path;this.children=[]; } }
class File { constructor(path,parent) { this.path=path;this.extension=path.split(".").at(-1);this.parent=parent; } }
const original = Module._load;
Module._load = (id,...args) => id==="obsidian" ?
  {Plugin:class{},ItemView:class{},Modal:class{},PluginSettingTab:class{},TFile:File,TFolder:Folder,
    stripHeadingForLink:heading=>heading,
    resolveSubpath:(cache,subpath)=>{
      const heading=cache.headings?.find(h=>h.heading===subpath.split("#").at(-1));
      return heading && {type:"heading",current:heading,start:heading.position.start};
    },
    getAllTags:cache=>[...(cache.tags||[]).map(tag=>typeof tag==="string"?tag:tag.tag),...(cache.frontmatter?.tags||[])]} :
  original(id,...args);
const Plugin = require("./dist/main.js");
Module._load = original;

test("cadernos e projetos abrem direto no Grafô, preservando a aba solicitada e a abertura nativa dos demais arquivos",async()=>{
  const plugin=new Plugin();
  const files=["Caderno.md","Fluxograma.md","Quadro.md","Nota.md","Livro.pdf"].map(name=>new File(name));
  const opened=[];
  const leaf={openFile:async f=>opened.push(["native",f.path])};
  const grafo={isBook:f=>files.indexOf(f)<3,openBook:async (f,target)=>opened.push(["grafo",f.path,target])};
  plugin.app={vault:{getAbstractFileByPath:p=>files.find(f=>f.path===p)},workspace:{getLeaf:()=>leaf},plugins:{plugins:{grafo}}};
  for(const file of files)await plugin.openPath(file.path);
  await plugin.openPath(files[0].path,leaf);
  delete plugin.app.plugins.plugins.grafo;
  await plugin.openPath(files[0].path);
  assert.deepEqual(opened,[["grafo","Caderno.md",undefined],["grafo","Fluxograma.md",undefined],
    ["grafo","Quadro.md",undefined],["native","Nota.md"],["native","Livro.pdf"],["grafo","Caderno.md",leaf],["native","Caderno.md"]]);
});

test("busca do BDAG prioriza o lema e reconhece acentos e sigma final",()=>{
  const entries=core.parseBdagLocator([
    "- [[Fonte - P0117|αἰσχρολόγος, ου, ὁ — p. 117]]",
    "- [[Fonte - P0621|λόγος, ου, ὁ — p. 621]]",
    "- [[Fonte - P0621|λόγος, ου, ὁ — p. 621]]",
    "- [[Fonte - P0092|Ἀβραάμ, ὁ — p. 93]]",
    "- [[Fonte - P0092|Ἀβραάμ, ὁ — p. 92]]"
  ].join("\r\n"));
  assert.equal(entries.length,3);
  assert.deepEqual(core.findBdagEntries(entries,"ΛΟΓΟΣ").matches.map(hit=>hit.page),[621,117]);
  assert.equal(core.findBdagEntries(entries,"αβρααμ").matches[0].page,92);
  assert.equal(core.findBdagEntries(entries,"").total,0);
  assert.equal(core.greekQuery("\u0301"),false);
});

test("busca alternativa retorna ocorrências inteiras com o número da página",()=>{
  const text="## Página 620\r\r\nθεολόγος\r\n## Página 621\r\nλόγος, ου\r\n## Página 622\r\nἈβραάμ";
  assert.deepEqual(core.findBdagPages(text,"ΛΟΓΟΣ"),[621]);
  assert.deepEqual(core.findBdagPages(text,"αβρααμ"),[622]);
  assert.deepEqual(core.findBdagPages(text,".*"),[]);
});

test("abertura simultânea pelo atalho e pelo início reutiliza a aba",async()=>{
  const plugin=new Plugin();
  plugin.settings={openAtStartup:true};
  const view=new Plugin.PanelView({},plugin);
  const selected=[];
  view.changeTab=tab=>selected.push(tab);
  const leaves=[];
  let created=0,removed=0;
  const leaf={view,setViewState:async()=>{leaves.push(leaf);}};
  plugin.app={workspace:{
    getLeavesOfType:()=>[...leaves],
    getMostRecentLeaf:()=>leaf,
    getLeaf:()=>{created++;return leaf;},
    revealLeaf:async()=>{}
  }};
  await Promise.all([plugin.open(),plugin.open(true)]);
  assert.equal(created,1);
  assert.deepEqual(selected,["subjects"]);
  leaves.push({detach:()=>{removed++;}});
  await plugin.open(true);
  assert.equal(created,1);
  assert.equal(removed,1);
});

test("abrir Assuntos lê os arquivos antes de calcular tags e ligações",async()=>{
  const {plugin,vault,metadata}=setup();
  await vault.create("A.md","A");
  await vault.create("B.md","B");
  metadata.set("A.md",{tags:["#assunto"],links:[{link:"B.md"}]});
  let reads=0,resolutions=0;
  const cache=plugin.app.metadataCache;
  const {getFileCache,getFirstLinkpathDest}=cache;
  cache.getFileCache=file=>{reads++;return getFileCache(file);};
  cache.getFirstLinkpathDest=path=>{resolutions++;return getFirstLinkpathDest(path);};
  const snapshot=plugin.inventory();
  assert.equal(snapshot.files.length,2);
  assert.equal(reads,0);
  assert.equal(snapshot.tags.get("assunto").size,1);
  assert.equal(reads,2);
  assert.equal(resolutions,0);
  assert.equal(snapshot.tags.get("assunto").size,1);
  assert.equal(reads,2);
  assert.deepEqual(snapshot.edges.get("A.md"),["B.md"]);
  assert.equal(resolutions,1);
});

function setup() {
  const files=new Map([["/",new Folder("/")]]), text=new Map(), metadata=new Map();
  const plugin=new Plugin();
  const parentOf=key=>files.get(path.dirname(key)==="."?"/":path.dirname(key));
  const vault={
    getFiles:()=>[...files.values()].filter(file=>file instanceof File),
    getMarkdownFiles:()=>vault.getFiles().filter(file=>file.extension==="md"),
    getAbstractFileByPath:key=>files.get(key),
    getRoot:()=>files.get("/"),
    createFolder:async key=>{
      const folder=new Folder(key);
      files.set(key,folder);parentOf(key).children.push(folder);
    },
    create:async(key,value)=>{
      const file=new File(key,parentOf(key));
      files.set(key,file);text.set(key,value);file.parent.children.push(file);
      return file;
    },
    cachedRead:async file=>text.get(file.path),
    process:async(file,fn)=>text.set(file.path,fn(text.get(file.path)))
  };
  plugin.app={
    vault,
    metadataCache:{getFileCache:file=>metadata.get(file.path),getFirstLinkpathDest:ref=>files.get(ref)},
    fileManager:{
      processFrontMatter:async(file,fn)=>{
        const meta=metadata.get(file.path)||{};
        fn(meta.frontmatter || meta);
        metadata.set(file.path,meta);
      },
      generateMarkdownLink:(file,_source,subpath="",alias="")=>subpath
        ? "[["+file.path+subpath+(alias?"|"+alias:"")+"]]" : core.markdownLink(file.path,alias)
    }
  };
  Object.assign(plugin,{queue:Promise.resolve(),views:new Set(),pendingSources:new Set(),dirty:true});
  return {plugin,vault,text,metadata};
}

test("a abertura de Assuntos lê só a árvore de coleções e mantém a leitura mais nova do Sync",async()=>{
  const {plugin,vault}=setup();
  vault.getMarkdownFiles=vault.getFiles=()=>assert.fail("varredura geral");
  assert.equal((await plugin.loadCollections()).size,0);
  await plugin.ensureFolder(core.COLLECTIONS+"/Aulas");
  await vault.create(core.COLLECTIONS+"/Aulas/Notas.md","");
  const pending=[];
  vault.cachedRead=()=>new Promise(resolve=>pending.push(resolve));
  const first=plugin.loadCollections(),second=plugin.loadCollections();
  const data=title=>core.renderCollection({id:"id",parent:null,title,entries:[]},[]);
  pending[0](data("Antigo"));
  await new Promise(resolve=>setImmediate(resolve));
  pending[1](data("Atual"));
  assert.equal((await first).get("id").title,"Atual");
  assert.equal(await second,plugin.collections);
});

test("o índice de abertura aguarda o catálogo de PDFs e ignora leituras desatualizadas",async()=>{
  const {plugin,vault}=setup();
  await plugin.ensureFolder("Sistema/Marcações de PDF");
  await vault.create("Sistema/Marcações de PDF/Tags dos PDFs.json","");
  await vault.create("Livro.pdf","");
  const pending=[],scans=[];
  vault.read=()=>new Promise(resolve=>pending.push(resolve));
  plugin.initialScan=async()=>scans.push([...plugin.inventory().tags.keys()]);
  const start=plugin.startIndexes(true),sync=plugin.loadPdfTags();
  const data=tag=>JSON.stringify({schema:1,pdfs:{"Livro.pdf":[tag]}});
  pending[0](data("antiga"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(scans,[]);
  pending[1](data("atual"));
  await Promise.all([start,sync]);
  assert.deepEqual(scans,[["atual"]]);
});

test("a criação inicial espera o cache e não varre notas quando a atualização está desativada",async()=>{
  const {plugin,vault}=setup();
  await vault.create("A.md","");
  plugin.initialScan=()=>assert.fail("índice incompleto");
  await plugin.startIndexes(true);
  assert.equal(plugin.waitingForFirstScan,true);
  vault.getMarkdownFiles=()=>assert.fail("leitura não solicitada");
  await plugin.startIndexes(false);
});

test("Word, Excel e PowerPoint participam do grafo de tags sem virar notas ou PDFs",async()=>{
  const {plugin,vault,metadata}=setup();
  plugin.officeFiles=new Map();
  for(const path of ["Estudo.docx","Aula.pptx","Quadro.XLSX"]){
    await vault.create(path,"");
    plugin.officeFiles.set(path,{tags:["grego","Grego","tema/sub"]});
  }
  await vault.create("Estudo.md","");
  metadata.set("Estudo.md",{tags:["#grego"]});
  await vault.create("Leitura.pdf","");
  plugin.embeddedTags=new Map([["Leitura.pdf",["grego"]]]);
  const {tags}=plugin.inventory();
  assert.equal(tags.get("grego").size,5);
  assert.equal(tagNetwork(tags,"","office").files.size,3);
  assert.equal(tagNetwork(tags,"","md").files.size,1);
  assert.equal(tagNetwork(tags,"","pdf").files.size,1);
  assert.equal(plugin.filesWithTag("tema",true).size,3);
  assert.equal(vault.getMarkdownFiles().length,1);
});

test("coleções têm profundidade livre e o mesmo arquivo pode constar em vários índices",async()=>{
  const {plugin,vault,text}=setup();
  await vault.create("Trecho.md","Uma nota.");
  await vault.create("Leitura.pdf","PDF simulado");
  let parent=null, first;
  for (let i=0;i<15;i++) {
    parent=await plugin.createCollection("Nível "+i,parent);
    first ||= parent;
  }
  const leaf=parent;
  await plugin.changeCollections([first,leaf],record=>({...record,grouping:"type",entries:["Trecho.md","Leitura.pdf"]}));
  const records=await plugin.loadCollections();
  assert.equal(records.size,15);
  let depth=0;
  let cursor=records.get(leaf);
  while (cursor) { depth++; cursor=records.get(cursor.parent); }
  assert.equal(depth,15);
  const firstText=text.get(records.get(first).path);
  const leafText=text.get(records.get(leaf).path);
  assert.match(firstText,/## Subcoleções/u);
  assert.match(leafText,/## PDF\n\n- \[\[Leitura.pdf\]\]/);
  assert.match(leafText,/## Markdown\n\n- \[\[Trecho.md\]\]/);
  assert.deepEqual(records.get(leaf).entries,records.get(first).entries);
  assert.equal(text.get("Leitura.pdf"),"PDF simulado");
  await assert.rejects(plugin.editCollection(first,"Ciclo",leaf),/fora deste ramo/);
  await plugin.changeCollections([leaf],record=>({...record,entries:["Leitura.pdf"]}));
  assert.ok((await plugin.loadCollections()).get(first).entries.includes("Trecho.md"));
});

test("estrutura de pastas inclui pastas vazias e arquivos da raiz sem mover os originais",async()=>{
  const {plugin,vault}=setup();
  await vault.createFolder("Cursos");
  await vault.createFolder("Cursos/Notas");
  await vault.create("Cursos/Lista.pdf","pdf");
  await vault.create("Início.md","texto");
  const root=await plugin.seedCollections("folder","Da pasta");
  const collections=[...(await plugin.loadCollections()).values()];
  const cursos=collections.find(item=>item.title==="Cursos");
  assert.equal(cursos.parent,root);
  assert.deepEqual(cursos.entries,["Cursos/Lista.pdf"]);
  assert.ok(collections.some(item=>item.title==="Notas"&&item.parent===cursos.id));
  assert.deepEqual(collections.find(item=>item.id===root).entries,["Início.md"]);
  assert.ok(vault.getAbstractFileByPath("Cursos/Lista.pdf"));
});

test("excluir coleção transfere os arquivos e preserva subcoleções e Markdown original",async()=>{
  const {plugin,vault,text}=setup();
  await vault.create("Leitura.pdf","original");
  const parent=await plugin.createCollection("Mãe");
  const removed=await plugin.createCollection("Remover",parent);
  const child=await plugin.createCollection("Filha",removed);
  await plugin.changeCollections([removed],record=>({...record,entries:["Leitura.pdf"]}));
  const indexPath=plugin.collections.get(removed).path;
  text.set(indexPath,text.get(indexPath)+"\nComentário pessoal.\n");
  await plugin.removeCollection(removed);
  assert.equal(plugin.collections.has(removed),false);
  assert.equal(plugin.collections.get(child).parent,parent);
  assert.deepEqual(plugin.collections.get(parent).entries,["Leitura.pdf"]);
  assert.match(text.get(indexPath),/Comentário pessoal/u);
  assert.equal(text.get("Leitura.pdf"),"original");
  const target=await plugin.createCollection("Outro destino");
  await plugin.changeCollections([child],record=>({...record,entries:["Leitura.pdf"]}));
  await plugin.removeCollection(child,target);
  assert.deepEqual(plugin.collections.get(target).entries,["Leitura.pdf"]);
});

test("mover e renomear itens de coleção altera apenas as listas Markdown",async()=>{
  const {plugin,vault,text}=setup();
  await vault.create("Leitura.pdf","PDF original");
  const source=await plugin.createCollection("Origem");
  const dest=await plugin.createCollection("Destino");
  await plugin.changeCollections([source,dest],record=>({...record,entries:["Leitura.pdf"]}));
  await plugin.editCollectionEntry(source,"Leitura.pdf",{title:"Aulas [2026] | versão de estudo"});
  assert.equal(plugin.collections.get(source).labels["Leitura.pdf"],"Aulas [2026] | versão de estudo");
  assert.equal(plugin.collections.get(dest).labels["Leitura.pdf"],undefined);
  await plugin.editCollectionEntry(source,"Leitura.pdf",{destination:dest});
  assert.deepEqual(plugin.collections.get(source).entries,[]);
  assert.deepEqual(plugin.collections.get(dest).entries,["Leitura.pdf"]);
  assert.equal(plugin.collections.get(dest).labels["Leitura.pdf"],"Aulas [2026] | versão de estudo");
  assert.equal(text.get("Leitura.pdf"),"PDF original");
});

test("mover a referência de um arquivo conserva seu trecho e o texto que a acompanhava",async()=>{
  const {plugin,vault,text,metadata}=setup();
  await vault.createFolder("Índices");
  await vault.create("Leitura.md","## Verso\n\nTexto original.");
  const source="Índices/Origem.md", dest="Índices/Destino.md";
  const original="# Origem\n\n- Veja [[Leitura.md#Verso|Citação]] no estudo.\n";
  const next="# Destino\n\n## Outros\n\nTexto de outros.";
  const link="[[Leitura.md#Verso|Citação]]";
  await vault.create(source,original);
  await vault.create(dest,next);
  const span=(start,end)=>({start:{offset:start},end:{offset:end}});
  const ref={link:"Leitura.md#Verso",displayText:"Citação",original:link,
    position:span(original.indexOf(link),original.indexOf(link)+link.length)};
  metadata.set(source,{headings:[{heading:"Origem",level:1,position:span(0,8)}],links:[ref]});
  metadata.set(dest,{headings:[
    {heading:"Destino",level:1,position:span(0,9)},
    {heading:"Outros",level:2,position:span(next.indexOf("##"),next.indexOf("##")+9)}
  ]});
  await plugin.editIndexEntry({path:source,section:""},{references:[ref],title:"Citação"},{destination:{path:dest,section:""}});
  assert.match(text.get(source),/Veja Citação no estudo/u);
  assert.match(text.get(dest),/\[\[Leitura.md#Verso\|Citação\]\]\n\n## Outros/u);
  assert.equal(text.get("Leitura.md"),"## Verso\n\nTexto original.");
});

test("mover e renomear seções preserva subpastas, referências e observações",async()=>{
  const {plugin,vault,text,metadata}=setup();
  await vault.createFolder("Índices");
  const source="Índices/Origem.md", dest="Índices/Destino.md", reader="Consulta.md";
  const makeCache=(name)=>{
    const textValue=text.get(name);
    const span=(i,n)=>({start:{offset:i},end:{offset:i+n}});
    return {
      headings:[...textValue.matchAll(/^(#+) (.*)$/gm)].map(m=>({heading:m[2],level:m[1].length,position:span(m.index,m[0].length)})),
      links:[...textValue.matchAll(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g)].map(m=>({
        link:m[1],displayText:m[2],original:m[0],position:span(m.index,m[0].length)
      }))
    };
  };
  await vault.create(source,"# Origem\n\n## Pasta\n\n### Filha\n\nTexto pessoal.\n\n## Vizinha\n\nOutra pasta.");
  await vault.create(dest,"# Destino\n\n## Anfitriã\n\nMaterial.\n");
  await vault.create(reader,"[[Índices/Origem.md#Pasta|Índice]] e [[Índices/Origem.md#Filha|Detalhe]].");
  plugin.app.metadataCache.resolvedLinks={[reader]:{[source]:2}};
  for (const path of [source,dest,reader]) metadata.set(path,makeCache(path));
  const folder={section:"1",title:"Pasta"};
  await plugin.editIndexSection({path:source,section:""},folder,{title:"Nova pasta"});
  assert.match(text.get(reader),/Origem\.md#Nova pasta\|Índice/u);
  assert.match(text.get(source),/## Nova pasta\n\n### Filha/u);
  metadata.set(source,makeCache(source));
  metadata.set(reader,makeCache(reader));
  await plugin.editIndexSection({path:source,section:""},{...folder,title:"Nova pasta"},{destination:{path:dest,section:"1"}});
  assert.match(text.get(dest),/### Nova pasta\n\n#### Filha\n\nTexto pessoal/u);
  assert.match(text.get(source),/## Vizinha/u);
  assert.doesNotMatch(text.get(source),/Texto pessoal/u);
  assert.equal(text.get(reader),"[[Índices/Destino.md#Nova pasta|Índice]] e [[Índices/Destino.md#Filha|Detalhe]].");
});

test("excluir pasta de um índice reinsere os arquivos no nível pai e preserva as demais seções",async()=>{
  const {plugin,vault,text,metadata}=setup();
  await vault.createFolder("Índices");
  await vault.create("Leitura.pdf","original");
  const path="Índices/Mãe.md";
  const original="# Mãe\n\n## Seção pai\n\n### Excluir esta pasta\n\n- [[Leitura.pdf]]\n\n### Outra pasta\n\nTexto da outra pasta.\n";
  await vault.create(path,original);
  const span=(a,b)=>({ start:{offset:a},end:{offset:b} });
  metadata.set(path,{
    headings:[...original.matchAll(/^(#+) (.*)$/gm)].map(([line,marks,heading],i)=>({
      heading,level:marks.length,position:span(original.indexOf(line),original.indexOf(line)+line.length)
    })),
    links:[{link:"Leitura.pdf",displayText:"Leitura",original:"[[Leitura.pdf]]",position:span(original.indexOf("[["),original.indexOf("]]")+2)}]
  });
  const parent={path,section:"1"};
  await plugin.removeIndexFolder(parent,{path,section:"2",title:"Excluir esta pasta"},parent);
  assert.match(text.get(path),/## Seção pai\n\n- \[\[Leitura.pdf\]\]\n\n### Outra pasta/u);
  assert.doesNotMatch(text.get(path),/Excluir esta pasta/u);
  assert.equal(text.get("Leitura.pdf"),"original");
});

test("gera índices em Markdown com tags aninhadas, links na ordem do texto e ciclos",async()=>{
  const {plugin,vault,text,metadata}=setup();
  for (const name of ["A","B","C","X","Y"]) await vault.create(name+".md","Texto");
  metadata.set("A.md",{tags:["#Assunto/Romanos","#assunto/romanos"],links:[{link:"C.md#A seção"},{link:"B.md"}]});
  metadata.set("C.md",{tags:["#assunto/romanos/febe"],links:[{link:"B.md"}]});
  metadata.set("X.md",{links:[{link:"Y.md"}]});
  metadata.set("Y.md",{links:[{link:"X.md"}]});
  await plugin.refreshIndexes(false);
  assert.deepEqual(plugin.inventory().edges.get("A.md"),["C.md","B.md"]);
  assert.match(text.get(core.ROOT+"/Ligações.md"),/\[\[A.md\]\]\n  - \[\[C.md\]\]\n  - \[\[B.md\]\]/);
  assert.match(text.get(core.ROOT+"/Tags.md"),/Romanos\n\n- \[\[A.md\]\]/);
  const root=await plugin.seedCollections("tag","Pelas tags");
  const collection=[...(await plugin.loadCollections()).values()];
  const assunto=collection.find(item=>item.title.toLowerCase()==="assunto");
  const romanos=collection.find(item=>item.title.toLowerCase()==="romanos");
  assert.equal(assunto.parent,root);
  assert.equal(romanos.parent,assunto.id);
  assert.deepEqual(collection.find(item=>item.title==="febe").entries,["C.md"]);
});

test("reúne notas e PDFs pela mesma tag e respeita a lista do catálogo para PDFs protegidos",async()=>{
  const {plugin,vault,metadata}=setup();
  await vault.create("Nota.md","Texto");
  await vault.create("Artigo.PDF","PDF");
  await vault.create("Léxico.pdf","PDF protegido");
  metadata.set("Nota.md",{tags:["#Assunto/Ética"]});
  plugin.embeddedTags=new Map([["Artigo.PDF",["assunto/ética","bioética"]],["Léxico.pdf",["desatualizada"]],["Outro.pdf",["ausente"]]]);
  plugin.referenceTags=new Map([["Léxico.pdf",["lexicografia"]]]);
  const snapshot=plugin.inventory();
  assert.deepEqual(new Set(snapshot.tags.get("Assunto/Ética")),new Set(["Nota.md","Artigo.PDF"]));
  assert.deepEqual([...snapshot.tags.get("bioética")],["Artigo.PDF"]);
  assert.deepEqual([...snapshot.tagsByFile.get("Artigo.PDF")],["assunto/ética","bioética"]);
  assert.deepEqual([...snapshot.tags.get("lexicografia")],["Léxico.pdf"]);
  const graph=tagNetwork(snapshot.tags);
  assert.equal(graph.files.size,3);
  assert.equal(graph.edges.length,4);
  assert.equal(graph.files.get("Léxico.pdf").links[0].name,"lexicografia");
  assert.equal(snapshot.tags.has("ausente"),false);
  assert.equal(snapshot.tags.has("desatualizada"),false);
  assert.deepEqual([...plugin.filesWithTag("assunto/ética")],["Nota.md","Artigo.PDF"]);
  assert.deepEqual(core.groupEntries([...snapshot.tags.get("Assunto/Ética")],true),
    [["Markdown",["Nota.md"]],["PDF",["Artigo.PDF"]]]);
});

test("renomear e excluir pastas compostas só de PDFs inclui subtags e PDFs protegidos",async()=>{
  const {plugin,vault}=setup();
  plugin.invalidate=()=>{plugin.dirty=true;};
  await vault.create("Livro.pdf","PDF");
  await vault.create("Léxico.pdf","PDF protegido");
  const records=new Map([["Livro.pdf",["grego/gramática","grego/sintaxe","referência"]],["Léxico.pdf",["grego/léxicos"]]]);
  plugin.loadPdfTags=async()=>{
    plugin.embeddedTags=new Map([["Livro.pdf",records.get("Livro.pdf")]]);
    plugin.referenceTags=new Map([["Léxico.pdf",records.get("Léxico.pdf")]]);
    plugin.dirty=true;
  };
  plugin.app.plugins={plugins:{"pdf-marcacoes":{editPdfTags:async(path,edits)=>{
    const changed=new Map(edits.map(({from,to})=>[from,to]));
    records.set(path,records.get(path).map(tag=>changed.has(tag)?changed.get(tag):tag).filter(Boolean));
  }}}};
  await plugin.loadPdfTags();
  const renamed=await plugin.rewriteTag(null,"grego","bíblia/grego",true);
  assert.deepEqual(renamed,{changed:2,failures:[],tag:"bíblia/grego"});
  assert.deepEqual(records.get("Livro.pdf"),["bíblia/grego/gramática","bíblia/grego/sintaxe","referência"]);
  assert.deepEqual([...plugin.inventory().tags.get("bíblia/grego/léxicos")],["Léxico.pdf"]);
  assert.equal((await plugin.rewriteTag(null,"bíblia/grego",null,true)).changed,2);
  assert.deepEqual(records.get("Livro.pdf"),["referência"]);
  assert.deepEqual(records.get("Léxico.pdf"),[]);
});

test("links de nomes especiais e Markdown pessoal sobrevivem a alterações nas coleções",()=>{
  const record={id:"teste",parent:null,title:"Hebraico",grouping:"name",entries:["A/#1].pdf","Outra.md"]};
  const markdown=core.renderCollection(record)+"\nMinha observação\n";
  const modified=core.replaceCollection(markdown,{...record,grouping:"type"},[]);
  assert.deepEqual(new Set(core.readCollection(modified,"Destino.md").entries),new Set(record.entries));
  assert.match(modified,/Minha observação/);
  assert.match(modified,/## PDF/);
});

test("renomear uma pasta de tags move também as subtags e preserva texto vizinho",async()=>{
  const {plugin,vault,text,metadata}=setup();
  plugin.invalidate=()=>{plugin.dirty=true;};
  const body="Frase #angular e #angular/injeção. Código: \u0060#angular\u0060.";
  await vault.create("A.md",body);
  const span=(tag,index=0)=>{
    const start=body.indexOf(tag,index);
    return {tag,position:{start:{offset:start},end:{offset:start+tag.length}}};
  };
  metadata.set("A.md",{tags:[span("#angular"),span("#angular/injeção")],frontmatter:{tags:["angular","geral"],title:"Meu título"}});
  const tagsBefore=metadata.get("A.md").tags;
  const getTags=require("./core").tagEdit("angular","projetos/angular",true);
  assert.equal(getTags("#angular/injeção"),"#projetos/angular/injeção");
  assert.equal(getTags("#angular2"),"#angular2");
  const added=await plugin.rewriteTag(["A.md"],"angular","projetos/angular",true);
  assert.equal(added.changed,1);
  assert.deepEqual(added.failures,[]);
  assert.equal(text.get("A.md"),"Frase #projetos/angular e #projetos/angular/injeção. Código: \u0060#angular\u0060.");
  assert.deepEqual(metadata.get("A.md").frontmatter.tags,["projetos/angular","geral"]);
  assert.equal(metadata.get("A.md").frontmatter.title,"Meu título");
  assert.equal(metadata.get("A.md").tags,tagsBefore);
});

test("excluir vínculo de um índice preserva observações e o mesmo arquivo em outro assunto",async()=>{
  const {plugin,vault,text}=setup();
  await vault.createFolder("Índices");
  await vault.create("Material.md","Conteúdo a preservar");
  const raw="## Primeiro\n- [[Material|Leitura]] — observação\n- [[Material]]\n## Segundo\n- [[Material]]\n";
  await vault.create("Índices/Temas.md",raw);
  const refs=[["[[Material|Leitura]]","Leitura"],["[[Material]]",null]].map(([original,displayText])=>{
    const start=raw.indexOf(original);
    return {original,displayText,position:{start:{offset:start},end:{offset:start+original.length}}};
  });
  await plugin.removeFromIndex("Índices/Temas.md",refs,"Material");
  assert.equal(text.get("Índices/Temas.md"),"## Primeiro\n- Leitura — observação\n## Segundo\n- [[Material]]\n");
  assert.equal(text.get("Material.md"),"Conteúdo a preservar");
  await assert.rejects(plugin.removeFromIndex("Índices/Temas.md",refs,"Material"),/mudou/);
});

test("edição de tags grava na nota, sem alterar o destino",async()=>{
  const {plugin,vault,text,metadata}=setup();
  await vault.create("Origem.md","Frase existente.\n");
  await vault.create("Destino.md","Texto original.\n");
  metadata.set("Destino.md",{tags:["#Assunto/Romanos"]});
  await plugin.changeTag(["Origem.md"],"#assunto/romanos");
  assert.deepEqual(metadata.get("Origem.md").tags,["Assunto/Romanos"]);
  assert.equal(text.get("Origem.md"),"Frase existente.\n");
  assert.equal(text.get("Destino.md"),"Texto original.\n");
});

test("grafo une ocorrências de um arquivo sem criar arestas para tags ancestrais",()=>{
  const tags=new Map([["estudo/grego",new Set(["A.md","B.PDF"])],["léxico",new Set(["B.PDF","C.md"])]]);
  const graph=layoutGraph(tagNetwork(tags));
  assert.deepEqual([graph.files.size,graph.groups.length,graph.edges.length],[3,2,4]);
  assert.deepEqual(graph.files.get("B.PDF").links.map(t=>t.name),["estudo/grego","léxico"]);
  assert.equal(graph.groups.some(t=>t.name==="estudo"),false);
  assert.ok(graph.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)));
  assert.deepEqual([...tagNetwork(tags,"#lexico","pdf").files.keys()],["B.PDF"]);
  assert.deepEqual([...tagNetwork(tags,"","all","estudo/grego").files.keys()],["A.md","B.PDF"]);
  assert.equal(tagNetwork(tags,"inexistente").nodes.length,0);
  assert.equal(tagNetwork(tags,"A.md","pdf").nodes.length,0);
});

test("uma mudança de tag não regrava o índice de ligações nem incorpora notas de índice",async()=>{
  const {plugin,vault,text,metadata}=setup();
  await plugin.ensureFolder("Índices");
  await plugin.ensureFolder(core.ROOT);
  for(const path of ["Nota.md","Índices/Sumário.md",core.ROOT+"/Ligações.md"]){
    await vault.create(path,"Preservar");
    metadata.set(path,{tags:["#teste"]});
  }
  await plugin.refreshIndexes(false,false);
  assert.equal(text.get(core.ROOT+"/Ligações.md"),"Preservar");
  assert.deepEqual([...plugin.inventory().tags.get("teste")],["Nota.md"]);
});

test("um arquivo compartilhado liga os grupos sem inventar ligações entre assuntos independentes",()=>{
  const graph=layoutGraph(tagNetwork(new Map([
    ["romanos",new Set(["a.md","b.pdf"])],["febe",new Set(["a.md","b.pdf","c.md"])],
    ["léxico",new Set(["d.md","e.md"])]
  ])));
  const edges=fileEdges(graph.groups).map(([a,b])=>[a.name,b.name].sort().join("|")).sort();
  assert.deepEqual(edges,["a.md|b.pdf","a.md|c.md","b.pdf|c.md","d.md|e.md"]);
  const point=graph.files.get("b.pdf");
  point.x=430;point.y=120;
  for(let t=0;t<60;t++)stepGraph(graph,1-t/60,point);
  assert.deepEqual([point.x,point.y],[430,120]);
  assert.ok(graph.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)));
  stepGraph(graph,.6);
  assert.notEqual(point.x,430);
});

test("uma tag grande desenha todos os pares e mantém uma mola por arquivo",()=>{
  const graph=layoutGraph(tagNetwork(new Map([["morfologia",new Set(Array.from({length:260},(_,i)=>i+".md"))]])));
  assert.equal(graph.edges.length,260);
  assert.equal(graph.groups[0].links.length,260);
  assert.equal(fileEdges(graph.groups).length,33670);
});

test("o filtro de índices respeita caminhos, acentos, caixa e arquivos com outras tags",()=>{
  const tags=new Map([
    ["tipo/ÍNDICE",new Set(["Livro.pdf","Sumário.md"])],
    ["materiais/INDICE/geral",new Set(["A.md"])],
    ["meu-InDeX",new Set(["B.pdf"])],
    ["i\u0301ndices",new Set(["C.md"])],
    ["grego",new Set(["Livro.pdf","Índice.md"])]
  ]);
  const hidden=tagNetwork(tags,"","all","tipo/ÍNDICE","hide");
  assert.deepEqual([...hidden.files.keys()],["Livro.pdf","Índice.md"]);
  assert.deepEqual(hidden.groups.map(t=>t.name),["grego"]);
  assert.equal(hidden.edges.length,2);
  assert.equal(tagNetwork(tags,"","all","","only").groups.length,4);
  assert.deepEqual([...tagNetwork(tags,"","pdf","","only").files.keys()],["Livro.pdf","B.pdf"]);
  assert.equal(tagNetwork(tags,"#index","all","","hide").nodes.length,0);
  assert.equal(tagNetwork(tags).files.size,6);
});

test("atalho do léxico só aparece com os recursos locais e funciona fora de uma pasta fixa",()=>{
  const p=new Plugin(),files=[new File("Outros/Localizador de verbetes.md")];
  p.app={vault:{getFiles:()=>files}};
  assert.equal(p.hasBdag(),false);
  files.push(new File("Livros/BDAG - estudo/Localizador de verbetes.md"),new File("Livros/BDAG.pdf"));
  p.bdagFiles=null;
  assert.equal(p.hasBdag(),true);
  assert.equal(p.bdagPdf(),files[2]);
});
