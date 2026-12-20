"use strict";

const { Plugin, ItemView, Menu, Modal, Notice, Platform, Setting, PluginSettingTab, TFile, TFolder, getAllTags, resolveSubpath, setIcon, stripHeadingForLink } = require("obsidian");
const { ROOT,COLLECTIONS,compare,tagKey,fold,escapeText,markdownLink,groupEntries,tagTree,indexFolders,
  validTag,tagEdit,rewriteSpans,unlinkIndexEntries,greekQuery,parseBdagLocator,findBdagEntries,findBdagPages,
  cleanTitle,renderCollection,readCollection,replaceCollection } = require("./core");

const {TagGraph}=require("./graph");
const office=require("./office");
const documentPath=path=>office.hasOfficePath(path)||/\.pdf$/i.test(path);
const officeKey="painel-do-cofre:office-v1";
const stamp=({stat})=>stat.mtime+":"+stat.size;
const VIEW = "painel-do-cofre-view";
const MARKER = "<!-- painel-gerado -->";
const END = "<!-- /painel-gerado -->";
const INDEXES = { tags: ROOT + "/Tags.md", links: ROOT + "/Ligações.md" };
const PDF_TAG_CATALOG = "Sistema/Marcações de PDF/Tags dos PDFs.json";
const SUBJECT_HOME = "Índices/Painel do Cofre.md";
const isThemesIndex = path => path.startsWith("Índices/") && path.endsWith(".md");
const runsInside = (path, folder) => path === folder || path.startsWith(folder + "/");
const isPdf = file => file?.extension?.toLowerCase()==="pdf";
const titleOf = path => path.split("/").at(-1).replace(/\.md$/i, "");
const comparePaths = (a,b) => compare(titleOf(a),titleOf(b)) || compare(a,b);
const optionsByTitle = options => options.sort((a,b)=>compare(a[1],b[1]));
const tagValues = value=>Array.isArray(value)?value:typeof value==="string"?value.split(/[\s,]+/u).filter(Boolean):[];
const insertIndexContent = (text,offset,payload) =>
  text.slice(0,offset).trimEnd()+"\n\n"+payload.trim()+"\n\n"+text.slice(offset);
const refSpan = (ref,replacement) => ({
  start:ref.position.start.offset,end:ref.position.end.offset,expected:ref.original,replacement
});

function el(parent, tag, text, cls) {
  const node = parent.ownerDocument.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}
function button(parent, label, action, options = {}) {
  const node = el(parent, "button", options.icon ? "" : label, options.cls);
  node.type = "button";
  if (options.icon) {
    setIcon(node, options.icon);
    node.title = label;
    node.setAttribute("aria-label", label);
  }
  node.onclick = action;
  return node;
}
function selectField(parent, label, options, value, change) {
  const field = el(parent, "label", label, "pdc-select");
  const select = el(field, "select");
  for (const [key,text] of options) el(select,"option",text).value = key;
  select.value = value;
  select.onchange = () => change(select.value);
  return select;
}
function inputField(parent,label,value = "") {
  const field = el(parent,"label",label,"pdc-field");
  const input = el(field,"input");
  input.type = "text";
  input.value = value;
  return input;
}

class EditorModal extends Modal {
  constructor(app, title, build, submit, confirm = "Salvar") {
    super(app);
    Object.assign(this,{ title,build,submit,confirm });
  }
  onOpen() {
    this.modalEl?.classList.add("pdc-modal");
    this.titleEl.textContent = this.title;
    const form = el(this.contentEl,"form",null,"pdc-form");
    const read = this.build(form);
    const status = el(form,"p",null,"pdc-error");
    status.setAttribute("role","alert");
    const progress = el(form,"p",null,"pdc-progress");
    progress.setAttribute("role","status");
    progress.setAttribute("aria-atomic","true");
    const actions = el(form,"div",null,"pdc-controls pdc-form-actions");
    button(actions,"Cancelar",()=>this.close());
    const save = el(actions,"button",this.confirm,/^(Excluir|Remover)/.test(this.confirm)?"mod-warning":"mod-cta");
    save.type = "submit";
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      try {
        save.disabled = true;
        status.textContent = "";
        await this.submit(read(),(done,total)=>{
          progress.textContent=done+" de "+total+" arquivos processados.";
        });
        this.close();
      } catch (error) {
        status.textContent = error.message;
        progress.textContent = "";
        save.disabled = false;
      }
    };
  }
  onClose() { this.contentEl.replaceChildren(); }
}

function fileTagsModal(plugin,file,tags,external,initial){
  const known=plugin.inventory().canonical;
  const keys=new Map(tags.map(value=>[tagKey(value),value]));
  const old=new Map(keys);
  const path=file.path;
  new EditorModal(plugin.app,"Tags do arquivo",form=>{
    el(form,"div",path,"pdc-tag-path");
    if(external)el(form,"p","PDF protegido. As tags serão salvas no catálogo existente do Painel.","pdc-muted");
    const chips=el(form,"div",null,"pdc-tag-chips");
    const input=inputField(form,"Adicionar tags");
    input.placeholder="Digite uma tag e pressione Enter";
    input.autocomplete="off";
    const suggestions=el(form,"div",null,"pdc-suggestions");
    const draw=()=>{
      chips.replaceChildren();
      for(const [key,value] of keys){
        const chip=el(chips,"span",null,"pdc-tag-chip");
        el(chip,"span","#"+value);
        button(chip,"Remover #"+value,()=>{keys.delete(key);draw();input.focus();},{icon:"x"});
      }
    };
    const add=value=>{
      const list=value.split(/[,;\s]+/u).filter(Boolean).map(validTag);
      for(const tag of list){
        const key=tagKey(tag);
        keys.set(key,known.get(key)||tag);
      }
      input.setCustomValidity("");
      input.value="";
      suggestions.replaceChildren();
      draw();
    };
    if(initial&&!keys.has(tagKey(initial)))add(initial);
    else draw();
    input.oninput=()=>{
      input.setCustomValidity("");
      suggestions.replaceChildren();
      const terms=input.value.split(/[,;\s]+/u);
      const q=fold(terms.pop().replace(/^#/,""));
      if(!q)return;
      for(const [key,name] of known){
        if(keys.has(key)||!fold(name).includes(q))continue;
        button(suggestions,"#"+name,()=>{
          try{add([...terms,name].join(" "));input.focus();}
          catch(e){input.setCustomValidity(e.message);input.reportValidity();}
        });
        if(suggestions.childElementCount===7)break;
      }
    };
    input.onkeydown=e=>{
      if(e.isComposing||!["Enter",",",";"].includes(e.key)||!input.value.trim())return;
      e.preventDefault();
      try{add(input.value);}catch(error){input.setCustomValidity(error.message);input.reportValidity();}
    };
    el(form,"small","Separe várias tags por espaço ou vírgula. Use × para retirar uma tag antes de salvar.","pdc-muted");
    return ()=>{
      if(input.value.trim())add(input.value);
      const edits=[];
      for(const [key,from] of old)if(!keys.has(key))edits.push({from,to:null});
      for(const [key,to] of keys)if(!old.has(key))edits.push({from:null,to});
      return edits;
    };
  },async edits=>{
    if(!edits.length)return;
    const storage=await plugin.enqueue(async()=>{
      if(plugin.stopped||file.path!==path||plugin.app.vault.getAbstractFileByPath(path)!==file)
        throw Error("O documento mudou. Reabra as tags.");
      if(office.hasOfficePath(path))return plugin.writeOffice(file,edits);
      const result=await plugin.writePdfTagEdits(path,edits,file);
      await plugin.loadPdfTags();
      return result;
    });
    new Notice(storage==="catalog"?"Tags atualizadas no catálogo do Painel.":"Tags salvas no arquivo.");
  }).open();
}

class BdagModal extends Modal {
  constructor(app,plugin) { super(app); this.plugin=plugin; }
  onOpen() {
    this.modalEl?.classList.add("pdc-modal","pdc-bdag-modal");
    this.titleEl.textContent = "Buscar no BDAG";
    const form = el(this.contentEl,"form",null,"pdc-form");
    const input = inputField(form,"Lema grego");
    input.placeholder = "Ex.: λόγος";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize","none");
    const status = el(form,"p","Digite uma palavra grega para procurar verbetes.","pdc-muted");
    status.setAttribute("role","status");
    const list = el(form,"div",null,"pdc-bdag-results");
    const actions = el(form,"div",null,"pdc-controls");
    let request=0;
    const fallback = button(actions,"Buscar nas transcrições",()=>search(true));
    fallback.disabled=true;

    const search = async body=>{
      const sequence=++request;
      const query=input.value.trim();
      list.replaceChildren();
      fallback.disabled=!greekQuery(query)||body;
      if (!query || !greekQuery(query)) {
        status.textContent=query?"Digite um lema usando letras gregas, como λόγος.":"Digite uma palavra grega para procurar verbetes.";
        return;
      }
      status.textContent=body?"Procurando no texto das páginas…":"Consultando o localizador…";
      try {
        const result=body?await this.plugin.searchBdagText(query):findBdagEntries(await this.plugin.bdagEntries(),query);
        if (this.closed || sequence!==request) return;
        const { matches,total }=result;
        status.textContent=total
          ? (matches.length<total?matches.length+" de "+total:String(total))+(body?(total===1?" página encontrada":" páginas encontradas"):(total===1?" candidato a verbete":" candidatos a verbete"))
          : body?"A palavra não apareceu nas transcrições disponíveis.":"Nenhum verbete encontrado no localizador. Você pode buscar no texto das páginas.";
        const pdf=!!this.plugin.bdagPdf();
        for (const entry of matches) {
          const row=el(list,"div",null,"pdc-bdag-result");
          const text=el(row,"div",null,"pdc-bdag-label");
          el(text,"strong",entry.heading);
          el(text,"small",(body?"Ocorrência no texto · ":"")+"Página "+entry.page+" do PDF","pdc-muted");
          button(row,pdf?"Abrir PDF":"Abrir transcrição",async()=>{
            try { await this.plugin.openBdagPage(entry,pdf); this.close(); }
            catch(error) { status.textContent=error.message; }
          },{cls:"mod-cta"});
          if (pdf) button(row,"Abrir transcrição",async()=>{
            try { await this.plugin.openBdagPage(entry,false); this.close(); }
            catch(error) { status.textContent=error.message; }
          },{icon:"file-text"});
        }
      } catch(error) {
        if (!this.closed && sequence===request) status.textContent=error.message;
      } finally {
        if (!this.closed && sequence===request) fallback.disabled=false;
      }
    };
    input.oninput = event=>{if (!event.isComposing) void search(false);};
    input.oncompositionend = ()=>void search(false);
    form.onsubmit = event=>{event.preventDefault();void search(false);};
    input.focus();
  }
  onClose() { this.closed=true; this.contentEl.replaceChildren(); }
}

// Some Android WebViews never dispatch contextmenu on a long press.
function holdMenu(target,show) {
  let blockedUntil=0, stop;
  const win=target.ownerDocument.defaultView;
  const consume=e=>{e.preventDefault();e.stopPropagation();};
  target.classList.add("pdc-context-target");
  target.oncontextmenu=e=>{
    consume(e);
    const touch=!!stop || e.pointerType==="touch";
    stop?.();
    if (Date.now()<blockedUntil) return;
    show(e);
    if(touch) blockedUntil=Date.now()+1000;
  };
  target.addEventListener("click",e=>{
    if (e.detail && Date.now()<blockedUntil) consume(e);
  },true);
  target.addEventListener("pointerdown",e=>{
    if(e.pointerType!=="touch" || !e.isPrimary || e.button!==0 || e.target.closest("input,textarea,select")) return;
    stop?.();
    blockedUntil=0;
    const controller=new win.AbortController();
    const opts={capture:true,signal:controller.signal};
    const timer=win.setTimeout(()=>{
      stop?.();
      if(!target.isConnected) return;
      blockedUntil=Date.now()+1000;
      show(e);
    },480);
    stop=()=>{win.clearTimeout(timer);controller.abort();stop=null;};
    win.addEventListener("blur",stop,{signal:controller.signal});
    for(const name of ["pointerdown","pointerup","pointercancel","scroll"])
      win.addEventListener(name,stop,opts);
    win.addEventListener("pointermove",p=>{
      if(p.pointerId===e.pointerId && Math.hypot(p.clientX-e.clientX,p.clientY-e.clientY)>9) stop?.();
    },opts);
    target.addEventListener("dragstart",consume,{...opts,once:true});
  });
}

class PanelPlugin extends Plugin {
  async onload() {
    this.settings = { openAtStartup:false, refreshAtStartup:false, subjectLayout:"folders", tagLayout:"list",
      tagGrouping:"name", indexGrouping:"index", ...await this.loadData() };
    this.queue = Promise.resolve();
    this.pendingSources = new Set();
    this.dirty = true;
    this.views = new Set();
    this.officeFiles=new Map();
    this.officeActions=new Map();
    this.registerView(VIEW, leaf => new PanelView(leaf,this));
    this.addRibbonIcon("layout-dashboard","Painel do Cofre",()=>this.report(this.open()));
    this.addCommand({id:"abrir",name:"Abrir painel",callback:()=>this.report(this.open())});
    this.addCommand({id:"buscar-bdag",name:"Buscar verbete no BDAG",checkCallback:checking=>{
      if(!this.hasBdag())return false;
      if(!checking)this.openBdag();
      return true;
    }});
    this.addCommand({id:"atualizar",name:"Atualizar índices de tags e ligações",callback:()=>this.report(this.refreshIndexes(true))});
    this.addSettingTab(new PanelSettings(this.app,this));
    const vault = this.app.vault;
    this.registerEvent(this.app.workspace.on("file-menu",(menu,file,source)=>{
      if(source==="painel-do-cofre"||!(file instanceof TFile)||!documentPath(file.path))return;
      menu.addItem(item=>item.setTitle("Gerenciar tags do arquivo").setIcon("tags")
        .onClick(()=>this.report(this.documentTags(file))));
    }));
    for(const event of ["file-open","layout-change","active-leaf-change"])
      this.registerEvent(this.app.workspace.on(event,()=>this.attachOfficeButtons()));
    this.registerEvent(this.app.workspace.on("active-leaf-change",leaf=>{
      const view=leaf?.view;
      if (view instanceof PanelView && view.needsRefresh) view.update();
    }));
    for (const event of ["create","delete","rename","modify"]) {
      this.registerEvent(vault.on(event, (file,oldPath)=>{
        if(this.started&&(office.hasOfficePath(file.path)||office.hasOfficePath(oldPath)||file instanceof TFolder&&event==="rename")){
          window.clearTimeout(this.officeTimer);
          this.officeTimer=window.setTimeout(()=>this.report(this.scanOffice()),450);
        }
        if (file.path===PDF_TAG_CATALOG || oldPath===PDF_TAG_CATALOG) {
          this.report(this.loadPdfTags());
          return;
        }
        if (runsInside(file.path,ROOT) && !runsInside(file.path,COLLECTIONS)
            && (!oldPath || runsInside(oldPath,ROOT)&&!runsInside(oldPath,COLLECTIONS))) return;
        if (event!=="modify") {this.fileListing=null;this.bdagFiles=null;}
        this.invalidate(false, runsInside(file.path,COLLECTIONS) || !!oldPath && runsInside(oldPath,COLLECTIONS),
          event==="modify"?file.path:null);
      }));
    }
    this.registerEvent(this.app.metadataCache.on("changed",file=>{
      if (!runsInside(file.path,ROOT)) this.invalidate(this.pendingSources.delete(file.path),false,file.path);
    }));
    this.registerEvent(this.app.metadataCache.on("resolved",()=>{
      this.metadataReady=true;
      if (this.waitingForFirstScan) {
        this.waitingForFirstScan = false;
        this.report(this.initialScan());
      }
      if (this.started) this.invalidate(false,false,"");
    }));
    this.app.workspace.onLayoutReady(()=>{
      if (this.stopped) return;
      this.fileListing=null;this.bdagFiles=null;
      this.dirty=true;
      this.started = true;
      if (this.settings.openAtStartup) this.report(this.open(true));
      this.attachOfficeButtons();
      const cached=this.app.loadLocalStorage?.(officeKey);
      if(Array.isArray(cached)) for(const [path,entry] of cached){
        const file=vault.getAbstractFileByPath(path);
        if(file instanceof TFile&&stamp(file)===entry?.stamp&&Array.isArray(entry.tags))
          this.officeFiles.set(path,entry);
      }
      this.officeTimer=window.setTimeout(()=>this.report(this.scanOffice()),1200);
      const first = !vault.getAbstractFileByPath(INDEXES.tags) || !vault.getAbstractFileByPath(INDEXES.links);
      this.report(this.startIndexes(first || this.settings.refreshAtStartup));
    });
  }
  async startIndexes(refresh) {
    await this.loadPdfTags();
    if (!refresh || this.stopped) return;
    await this.scanOffice();
    // On a cold vault a partial cache would overwrite the existing indexes.
    if (!this.metadataReady && this.app.vault.getMarkdownFiles().some(file=>!this.app.metadataCache.getFileCache(file))) {
      this.waitingForFirstScan=true;
      return;
    }
    await this.initialScan();
  }
  async initialScan() {
    if(this.panelOpening)await this.panelOpening;
    if(this.stopped)return;
    this.scanTimer=window.setTimeout(()=>{
      if(!this.stopped)this.report(this.refreshIndexes(false));
    },100);
  }
  onunload() {
    this.stopped = true;
    window.clearTimeout(this.officeTimer);
    for(const button of this.officeActions.values())button.remove();
    this.officeActions.clear();
    for (const view of this.views) view.graph?.destroy();
    window.clearTimeout(this.changeTimer);
    window.clearTimeout(this.scanTimer);
  }

  attachOfficeButtons(){
    const active=new Set();
    this.app.workspace.iterateAllLeaves(leaf=>{
      const view=leaf.view;
      if(!office.hasOfficePath(view.file?.path)||!view.addAction)return;
      active.add(view);
      if(this.officeActions.get(view)?.isConnected)return;
      const action=view.addAction("tags","Gerenciar tags do arquivo",()=>this.report(this.documentTags(view.file)));
      action.classList.add("pdc-office-action");
      this.officeActions.set(view,action);
    });
    for(const [view,action] of this.officeActions)if(!active.has(view)){
      action.remove();this.officeActions.delete(view);
    }
  }
  async scanOffice(){
    if(!this.officeFiles||this.stopped)return;
    if(this.scanningOffice){this.rescan=true;return this.scanningOffice;}
    this.scanningOffice=(async()=>{
      do{
        this.rescan=false;
        const vault=this.app.vault,seen=new Set();
        let changed=false;
        for(const file of vault.getFiles()){
          const path=file.path;
          if(!office.hasOfficePath(path))continue;
          seen.add(path);
          const version=stamp(file);
          if(this.officeFiles.get(path)?.stamp===version)continue;
          if(this.stopped)return;
          try{
            const tags=await office.read(await vault.readBinary(file),validTag);
            if(file.path!==path||stamp(file)!==version||vault.getAbstractFileByPath(path)!==file)continue;
            this.officeFiles.set(path,{stamp:version,tags});
            changed=true;
          }catch(error){
            console.warn("Painel · leitura de tags do Office",file.name,error.message);
          }
        }
        for(const path of this.officeFiles.keys())if(!seen.has(path)){this.officeFiles.delete(path);changed=true;}
        if(changed&&!this.stopped){
          this.cacheOffice();
          this.invalidate(false,false,officeKey);
        }
      }while(this.rescan&&!this.stopped);
    })().finally(()=>{this.scanningOffice=null;});
    return this.scanningOffice;
  }
  cacheOffice(){
    try{this.app.saveLocalStorage?.(officeKey,[...this.officeFiles]);}catch{ /* Local cache is optional. */ }
  }
  async writeOffice(file,edits){
    const {workspace,vault}=this.app,path=file.path;
    const check=()=>{
      if(this.stopped||file.path!==path||vault.getAbstractFileByPath(path)!==file)throw Error("O arquivo mudou. Abra as tags novamente.");
      let recent=false;
      workspace.iterateAllLeaves(leaf=>{
        const v=leaf.view;
        if(v.file!==file||leaf.isDeferred)return;
        if(v.autosave?.dirty||v.autosave?.writing||v.pendingCommit)throw Error("Aguarde o Doc Works salvar o documento e tente novamente.");
        if(v.autosave?.wroteRecently?.())recent=true;
      });
      return recent;
    };
    // Doc Works ignores external changes for two seconds after saving.
    if(check())await new Promise(resolve=>setTimeout(resolve,2100));
    if(check())throw Error("O Doc Works ainda está salvando. Tente novamente.");
    const before=await vault.adapter.stat(path);
    const result=await office.edit(await vault.readBinary(file),edits,{validTag,tagKey});
    const now=await vault.adapter.stat(path);
    if(!now||!before||stamp({stat:now})!==stamp({stat:before})||check())throw Error("O documento mudou. Reabra as tags.");
    if(result.data)await vault.modifyBinary(file,result.data);
    this.officeFiles.set(path,{tags:result.tags,stamp:stamp(file)});
    this.cacheOffice();
    this.invalidate(false,false,path);
    return "office";
  }
  report(promise) { promise.catch(error => new Notice("Painel do Cofre · " + error.message,6000)); }
  loadPdfTags() {
    const file=this.app.vault.getAbstractFileByPath(PDF_TAG_CATALOG);
    const pending=Promise.resolve(file?this.app.vault.read(file):"").then(text=>{
      if (this.readingPdfTags!==pending) return this.readingPdfTags;
      if (!this.stopped) this.applyPdfTags(text);
    });
    return this.readingPdfTags=pending;
  }
  applyPdfTags(text) {
    const catalog=text?JSON.parse(text):null;
    if (catalog && (catalog.schema!==1 || !catalog.pdfs || Array.isArray(catalog.pdfs)))
      throw Error("O catálogo de tags dos PDFs está inválido.");
    this.embeddedTags=new Map(Object.entries(catalog?.pdfs || {}).filter(([,tags])=>Array.isArray(tags)));
    this.referenceTags=new Map(Object.entries(catalog?.references || {}).filter(([,tags])=>Array.isArray(tags)));
    this.invalidate(false,false,PDF_TAG_CATALOG);
  }
  pdfFileTags(path) {
    return this.referenceTags?.get(path) ?? this.embeddedTags?.get(path) ?? [];
  }
  async documentTags(file,initial=""){
    if(!file||!documentPath(file.path))throw Error("Selecione um arquivo do Office ou PDF.");
    const path=file.path,version=stamp(file);
    let tags,external=false;
    if(isPdf(file)){
      const plugin=this.app.plugins?.plugins?.["pdf-marcacoes"];
      if(!plugin?.pdfTags?.editorState)throw Error("Ative o PDF Marcações para editar as tags.");
      await plugin.chain;
      ({tags,external}=await plugin.pdfTags.editorState(file));
    }else{
      tags=await office.read(await this.app.vault.readBinary(file),validTag);
    }
    if(this.stopped)return;
    if(file.path!==path||stamp(file)!==version)throw Error("O documento mudou. Abra o editor de tags novamente.");
    fileTagsModal(this,file,tags,external,initial);
  }
  async writePdfTagEdits(path,edits,file) {
    const writer=this.app.plugins?.plugins?.["pdf-marcacoes"];
    if (typeof writer?.editPdfTags!=="function")
      throw Error("Ative ou recarregue o PDF Marcações para editar tags de PDFs.");
    return writer.editPdfTags(path,edits,file);
  }
  async writePdfTagBatch(entries,onProgress) {
    if (!entries.length) return [];
    const writer=this.app.plugins?.plugins?.["pdf-marcacoes"];
    if (typeof writer?.editPdfTagsBatch==="function") {
      try { return await writer.editPdfTagsBatch(entries,onProgress); }
      catch (error) { return entries.map(({path})=>({path,error:error.message})); }
    }
    const results=[];
    for (const {path,edits} of entries) {
      try { results.push({path,storage:await this.writePdfTagEdits(path,edits)}); }
      catch (error) { results.push({path,error:error.message}); }
      onProgress(results.length);
    }
    return results;
  }
  editPdfTag(path,edit) {
    return this.enqueue(async()=>{
      const storage=await this.writePdfTagEdits(path,[edit]);
      await this.loadPdfTags();
      return storage;
    });
  }
  enqueue(action) {
    const job = this.queue.then(action);
    this.queue = job.catch(()=>{});
    return job;
  }
  invalidate(writeIndexes = false, collections = false, source = null) {
    this.dirty = true;
    // The subject index only depends on its own Markdown and the links shown.
    // Changes elsewhere still invalidate the next Tags/Graph inventory.
    if (!writeIndexes && !collections && source!==null &&
        ![...this.views].some(view=>view.dependsOn(source))) return;
    this.writePending ||= writeIndexes;
    this.collectionsPending ||= collections;
    window.clearTimeout(this.changeTimer);
    this.changeTimer = window.setTimeout(()=>{
      const write = this.writePending;
      const reload = this.collectionsPending;
      this.writePending = this.collectionsPending = false;
      this.report((async()=>{
        if (reload) await this.loadCollections();
        if (write) await this.refreshIndexes(false,false);
        else this.updateViews();
      })());
    },350);
  }
  updateViews() {
    for (const view of this.views) {
      if (view.contentEl.getClientRects().length) {
        if (view.graph && view.graph.matches(this.inventory().tags)) continue;
        view.update();
      }
      else view.needsRefresh=true;
    }
  }
  open(atStartup = false) {
    this.startupRequested ||= atStartup;
    this.panelOpening ||= this.revealPanel().finally(()=>{
      this.panelOpening=null;
      this.startupRequested=false;
    });
    return this.panelOpening;
  }
  async revealPanel() {
    const workspace = this.app.workspace;
    const panels = workspace.getLeavesOfType(VIEW);
    const recent = workspace.getMostRecentLeaf();
    let leaf = panels.includes(recent)?recent:panels[0];
    if (!leaf) {
      leaf=workspace.getLeaf("tab");
      await leaf.setViewState({ type:VIEW,active:true });
    }
    await workspace.revealLeaf(leaf);
    if (this.startupRequested && leaf.view instanceof PanelView) {
      for (const panel of panels) if (panel!==leaf) panel.detach();
      if (leaf.view.tab!=="subjects" || !leaf.view.subjectOpened) leaf.view.changeTab("subjects",false);
    }
  }
  async openPath(path,leaf) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw Error("O arquivo não foi encontrado no cofre.");
    // Route directly to the registered editor. An intermediate Markdown view
    // can miss the file-open event when the same file is already in another tab.
    const grafo=this.app.plugins?.plugins?.grafo;
    if(file.extension==="md" && typeof grafo?.openBook==="function" && grafo.isBook?.(file))
      return grafo.openBook(file,leaf);
    await (leaf||this.app.workspace.getLeaf("tab")).openFile(file);
  }
  openBdag() { new BdagModal(this.app,this).open(); }
  localLexicon(){
    if(this.bdagFiles)return this.bdagFiles;
    const files=this.app.vault.getFiles();
    const locator=files.find(f=>/(?:^|\/)BDAG[^/]*\/Localizador de verbetes\.md$/iu.test(f.path));
    const folder=locator?.path.slice(0,locator.path.lastIndexOf("/")+1);
    const root=folder?.split("/").slice(0,-2).join("/");
    const local=files.filter(f=>!root||f.path.startsWith(root+"/"));
    const pdf=local.find(f=>/(?:^|\/)BDAG(?:[ ._-][^/]*)?\.pdf$/i.test(f.path));
    const parts=local.filter(f=>/(?:^|\/)BDAG[^/]* - Parte \d+\.md$/i.test(f.path));
    return this.bdagFiles={locator,folder,pdf,parts};
  }
  hasBdag(){
    const {locator,parts}=this.localLexicon();
    return !!locator||parts.length>0;
  }
  bdagPdf() {
    const file=this.localLexicon().pdf;
    return file instanceof TFile?file:null;
  }
  async bdagEntries() {
    const { vault }=this.app;
    const {locator}=this.localLexicon();
    if (!(locator instanceof TFile)) throw Error("O Localizador de verbetes do BDAG não foi encontrado. Você ainda pode buscar nas transcrições disponíveis.");
    if (this.bdagCache?.path===locator.path && this.bdagCache.mtime===locator.stat.mtime && this.bdagCache.size===locator.stat.size) return this.bdagCache.entries;
    const entries=parseBdagLocator(await vault.cachedRead(locator));
    if (!entries.length) throw Error("O Localizador de verbetes não tem entradas reconhecíveis.");
    this.bdagCache={path:locator.path,mtime:locator.stat.mtime,size:locator.stat.size,entries};
    return entries;
  }
  async searchBdagText(query) {
    const { vault }=this.app;
    const {parts}=this.localLexicon();
    if (!parts.length) throw Error("As partes da transcrição do BDAG não estão disponíveis neste cofre.");
    const results=new Map();
    for (const part of parts) {
      for (const page of findBdagPages(await vault.cachedRead(part),query)) {
        if (!results.has(page)) results.set(page,{page,heading:query,part:part.path});
      }
    }
    const matches=[...results.values()].sort((a,b)=>a.page-b.page).slice(0,40);
    return { matches,total:results.size };
  }
  async openBdagPage(entry,preferPdf) {
    const pdf=preferPdf?this.bdagPdf():null;
    if (pdf) {
      await this.app.workspace.openLinkText(pdf.path+"#page="+entry.page,"","tab");
      return;
    }
    const note=entry.note || "Fonte - P"+String(entry.page).padStart(4,"0");
    const {folder}=this.localLexicon();
    const path=folder+"Fontes por página/"+note+".md";
    if (folder&&this.app.vault.getAbstractFileByPath(path) instanceof TFile) await this.openPath(path);
    else if (entry.part) await this.app.workspace.openLinkText(entry.part+"#Página "+entry.page,"","tab");
    else throw Error("A transcrição desta página não está disponível neste aparelho.");
  }
  isSubjectIndex(file) {
    if (file?.extension!=="md") return false;
    if (isThemesIndex(file.path)) return true;
    const cache = this.app.metadataCache.getFileCache(file);
    return !!cache && (getAllTags(cache)||[]).some(tag=>tagKey(tag)==="tipo/indice");
  }

  inventory() {
    if (this.snapshot && !this.dirty) return this.snapshot;
    const { vault } = this.app;
    if (!this.fileListing) {
      const indexed=vault.getFiles().filter(file=>!runsInside(file.path,ROOT) && file.path!==PDF_TAG_CATALOG)
        .map(file=>({ file,title:titleOf(file.path) }));
      indexed.sort((a,b)=>compare(a.title,b.title) || compare(a.file.path,b.file.path));
      const files=indexed.map(entry=>entry.file);
      this.fileListing={files,byPath:new Map(files.map(file=>[file.path,file]))};
    }
    const { files,byPath }=this.fileListing;
    const markdown = files.filter(file=>file.extension==="md");
    const readTags = ()=>tagData ??= this.inventoryTags(markdown,byPath);
    const readLinks = ()=>linkData ??= this.inventoryLinks(markdown,byPath);
    let tagData,linkData,folders;
    this.snapshot = {
      files,byPath,
      get tags(){return readTags().tags;},
      get canonical(){return readTags().canonical;},
      get tagsByFile(){return readTags().tagsByFile;},
      get tree(){return readTags().tree;},
      get edges(){return readLinks();},
      get folders(){
        return folders ??= [...new Set(files.map(file=>file.parent?.path).filter(path=>path && path!=="/"))].sort(compare);
      }
    };
    this.dirty = false;
    return this.snapshot;
  }
  inventoryTags(files,byPath) {
    const { metadataCache }=this.app;
    const tags = new Map(), canonical = new Map(), tagsByFile = new Map(), keys = new Map();
    const add = (path,values)=>{
      const own = tagsByFile.get(path) || new Set();
      for (const tag of values) {
        if (typeof tag!=="string" || !tag) continue;
        let key=keys.get(tag);
        if (key===undefined) keys.set(tag,key=tagKey(tag));
        const name = canonical.get(key) || tag.replace(/^#/,"").normalize("NFC");
        canonical.set(key,name);
        if (!tags.has(name)) tags.set(name,new Set());
        tags.get(name).add(path);
        own.add(key);
      }
      tagsByFile.set(path,own);
    };
    for (const file of files) {
      if (isThemesIndex(file.path)) continue;
      const cache = metadataCache.getFileCache(file);
      if (cache) add(file.path,getAllTags(cache) || []);
    }
    for (const [path,values] of this.embeddedTags || []) {
      if (!this.referenceTags?.has(path) && isPdf(byPath.get(path)) && values.length) add(path,values);
    }
    for (const [path,values] of this.referenceTags || []) {
      if (isPdf(byPath.get(path)) && values.length) add(path,values);
    }
    for(const [path,entry] of this.officeFiles||[])if(byPath.has(path)&&entry.tags.length)add(path,entry.tags);
    const sortedTags = new Map([...tags].sort(([a],[b])=>compare(a,b)));
    let tree;
    return { tags:sortedTags,canonical,tagsByFile,get tree(){return tree ??= tagTree(sortedTags);} };
  }
  inventoryLinks(files,byPath) {
    const { metadataCache }=this.app;
    const edges = new Map();
    for (const file of files) {
      const cache = metadataCache.getFileCache(file);
      if (!cache) continue;
      const links = new Set();
      for (const ref of cache.links || []) {
        const linkPath = ref.link.split("#",1)[0];
        if (!linkPath) continue;
        const target = metadataCache.getFirstLinkpathDest(linkPath,file.path);
        if (target && target.path !== file.path && byPath.has(target.path)) links.add(target.path);
      }
      if (links.size) edges.set(file.path,[...links]);
    }
    return edges;
  }
  async ensureFolder(path) {
    const { vault } = this.app;
    const found = vault.getAbstractFileByPath(path);
    if (found instanceof TFolder) return;
    if (found) throw Error("Há um arquivo no caminho " + path);
    if (path.includes("/")) await this.ensureFolder(path.slice(0,path.lastIndexOf("/")));
    await vault.createFolder(path);
  }
  async writeIndex(path,heading,rows) {
    const block = [MARKER,"","# " + heading,"",...rows,END,""].join("\n");
    const { vault } = this.app;
    const file = vault.getAbstractFileByPath(path);
    if (!file) return vault.create(path,block);
    if (!(file instanceof TFile)) throw Error("Já existe uma pasta em " + path);
    const replace = text => {
      const start = text.indexOf(MARKER), stop = text.indexOf(END);
      if (start<0 || stop<start || start!==text.lastIndexOf(MARKER) || stop!==text.lastIndexOf(END))
        throw Error("O bloco do índice foi alterado em " + path);
      const tail = text.slice(stop+END.length).replace(/^\r?\n/,"");
      return text.slice(0,start)+block+tail;
    };
    const existing = await vault.cachedRead(file);
    if (replace(existing) !== existing) await vault.process(file,replace);
  }
  refreshIndexes(announce,includeLinks=true) {
    return this.enqueue(async()=>{
      if(announce)await this.scanOffice();
      this.dirty = true;
      const inventory = this.inventory();
      const {tags} = inventory;
      await this.ensureFolder(ROOT);
      const tagRows = [];
      for (const [tag,paths] of tags) {
        tagRows.push("## " + escapeText("#"+tag),"");
        for (const path of paths) tagRows.push("- " + markdownLink(path));
        tagRows.push("");
      }
      await this.writeIndex(INDEXES.tags,"Índice de tags",tagRows);
      if (includeLinks) {
        const linkRows = [];
        for (const [source,targets] of inventory.edges) {
          linkRows.push("- "+markdownLink(source));
          for (const target of targets) linkRows.push("  - "+markdownLink(target));
        }
        await this.writeIndex(INDEXES.links,"Índice de ligações",linkRows);
      }
      this.updateViews();
      if (announce) new Notice("Índices de tags e ligações atualizados.");
    });
  }

  async changeTag(paths,value) {
    const raw = validTag(value);
    const key = tagKey(raw);
    const { canonical,tagsByFile,byPath } = this.inventory();
    const tag = canonical.get(key) || raw;
    const files = paths.map(path=>byPath.get(path));
    if (files.some(file=>file?.extension!=="md")) throw Error("Selecione notas Markdown para editar tags.");
    const changed = [];
    await this.enqueue(async()=>{
      for (const file of files) {
        if (tagsByFile.get(file.path)?.has(key)) continue;
        this.pendingSources.add(file.path);
        let edited = false;
        try {
          await this.app.fileManager.processFrontMatter(file, frontmatter=>{
            const tags = tagValues(frontmatter.tags);
            const has = tags.some(t=>typeof t==="string" && tagKey(t)===key);
            if (has) return;
            frontmatter.tags = [...tags,tag];
            edited = true;
          });
          if (edited) changed.push(file.path);
        } finally {
          if (!edited) this.pendingSources.delete(file.path);
        }
      }
    });
    return changed.length;
  }
  filesWithTag(tag,descendants = false) {
    const key=tagKey(tag);
    const result=new Set();
    const { tags } = this.inventory();
    for (const [name,paths] of tags) {
      const candidate=tagKey(name);
      if (candidate===key || descendants && candidate.startsWith(key+"/"))
        for (const path of paths) result.add(path);
    }
    return result;
  }
  rewriteTag(paths,tag,replacement,descendants = false,onProgress = ()=>{}) {
    const rename=replacement===null?null:validTag(replacement);
    if (rename!==null && descendants && tagKey(rename).startsWith(tagKey(tag)+"/"))
      throw Error("Escolha um nome fora da própria hierarquia da tag.");
    const rewrite=tagEdit(tag,rename,descendants);
    return this.enqueue(async()=>{
      const { vault,metadataCache,fileManager }=this.app;
      const files=[...new Set(paths || this.filesWithTag(tag,descendants))]
        .map(path=>vault.getAbstractFileByPath(path)).filter(file=>documentPath(file?.path)||file?.extension==="md");
      const pdfs=[], notes=[], documents=[];
      for (const file of files) {
        if (office.hasOfficePath(file.path)) {
          const edits=(this.officeFiles.get(file.path)?.tags||[]).map(from=>({from,to:rewrite(from)})).filter(e=>e.from!==e.to);
          if(edits.length)documents.push({file,edits});
        } else if (isPdf(file)) {
          const edits=this.pdfFileTags(file.path).map(from=>({from,to:rewrite(from)})).filter(({from,to})=>from!==to);
          if (edits.length) pdfs.push({path:file.path,edits});
        } else notes.push(file);
      }
      const total=notes.length+pdfs.length+documents.length;
      if (total) onProgress(0,total);
      let changed=0;
      const failures=[];
      const pdfResults=await this.writePdfTagBatch(pdfs,done=>onProgress(done,total));
      for (const result of pdfResults) {
        if (result.error) failures.push(result);
        else changed++;
      }
      if (pdfs.length) await this.loadPdfTags();
      let done=pdfs.length;
      if (done) onProgress(done,total);
      for(const {file,edits} of documents){
        try{await this.writeOffice(file,edits);changed++;}
        catch(error){failures.push({path:file.path,error:error.message});}
        onProgress(++done,total);
      }
      for (const file of notes) {
        const {path}=file;
        const cache=metadataCache.getFileCache(file);
        const inline=(cache?.tags||[]).map(item=>({item,next:rewrite(item.tag)})).filter(({item,next})=>next!==item.tag);
        const fields=["tags","tag"].filter(key=>tagValues(cache?.frontmatter?.[key]).some(value=>
          typeof value==="string" && rewrite(value)!==value));
        try {
          if (!inline.length && !fields.length) continue;
          this.pendingSources.add(path);
          if (inline.length) await vault.process(file,text=>{
            const updated=rewriteSpans(text,inline.map(({item,next})=>({
              start:item.position.start.offset,end:item.position.end.offset,expected:item.tag,replacement:next||""
            })));
            if(cache.frontmatter?.grafo_tipo!=="fluxo" || !text.includes("<!-- grafo-tags -->")) return updated;
            const grafo=this.app.plugins?.plugins?.grafo;
            if(!grafo?.rewriteBlockTags) throw Error("Ative o Grafô atualizado para editar as tags dos blocos.");
            return grafo.rewriteBlockTags(updated,rewrite);
          });
          if (fields.length) await fileManager.processFrontMatter(file,frontmatter=>{
            for (const key of fields) {
              const seen=new Set();
              const values=tagValues(frontmatter[key]).map(value=>typeof value==="string"?rewrite(value):value)
                .filter(value=>{
                  if (value===null) return false;
                  const id=typeof value==="string"?tagKey(value):value;
                  if (seen.has(id)) return false;
                  seen.add(id);return true;
                });
              if (values.length) frontmatter[key]=values;
              else delete frontmatter[key];
            }
          });
          changed++;
        } catch(error) {
          this.pendingSources.delete(path);
          failures.push({path,error:error.message});
        } finally {
          onProgress(++done,total);
        }
      }
      this.invalidate(true);
      return { changed,failures,tag:rename };
    });
  }
  removeFromIndex(path,references,label) {
    return this.enqueue(async()=>{
      const file=this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || !this.isSubjectIndex(file)) throw Error("O índice foi removido.");
      await this.app.vault.process(file,text=>unlinkIndexEntries(text,references,label));
    });
  }
  indexSection(path,id) {
    const { vault,metadataCache } = this.app;
    const file = vault.getAbstractFileByPath(path);
    const cache = file && metadataCache.getFileCache(file);
    if (!cache || !this.isSubjectIndex(file)) throw Error("O índice ainda não está disponível.");
    const headings = cache.headings || [];
    const { sections } = indexFolders(headings,cache.links || []);
    const node = sections.get(id);
    if (!node) throw Error("A pasta mudou. Abra o menu novamente.");
    const start = id==="" ? (headings[0]?.level===1?1:0) : Number(id)+1;
    return { file,headings,node,after:headings[start]?.position.start.offset,links:cache.links || [],cache };
  }

  indexTarget(source,ref) {
    const split = ref.link.indexOf("#");
    const path = split===-1?ref.link:ref.link.slice(0,split);
    const file = path?this.app.metadataCache.getFirstLinkpathDest(path,source.path):source;
    return file && {file,subpath:split===-1?"":ref.link.slice(split)};
  }

  indexRefText(ref,target,source,alias = ref.displayText) {
    return (ref.original.startsWith("!")?"!":"")+
      this.app.fileManager.generateMarkdownLink(target.file,source.path,target.subpath,alias);
  }

  indexContains(start,destination,excluded) {
    const pending = [start];
    while (pending.length) {
      const path = pending.pop();
      if (path===destination) return true;
      if (excluded.has(path)) continue;
      excluded.add(path);
      const {file,node} = this.indexSection(path,"");
      const sections = [node];
      while (sections.length) {
        const section = sections.pop();
        if (fold(section.title)==="relacoes de estudo") continue;
        sections.push(...section.children);
        for (const ref of section.links) {
          const target = this.indexTarget(file,ref);
          if (target && !target.subpath && this.isSubjectIndex(target.file)) pending.push(target.file.path);
        }
      }
    }
    return false;
  }

  editIndexEntry(parent,item,{title,destination}) {
    return this.enqueue(async()=>{
      const { vault } = this.app;
      const origin = this.indexSection(parent.path,parent.section);
      const ref = item.references[0];
      const target = this.indexTarget(origin.file,ref);
      if (!target) throw Error("O arquivo de destino não está no cofre.");
      const before = await vault.cachedRead(origin.file);
      if (!destination) {
        const spans = item.references.map(entry=>refSpan(entry,this.indexRefText(entry,target,origin.file,cleanTitle(title))));
        await this.commitIndexChanges([{file:origin.file,before,after:rewriteSpans(before,spans)}]);
        return;
      }
      if (parent.path===destination.path && parent.section===destination.section) return;
      const dest = this.indexSection(destination.path,destination.section);
      if (item.folder && parent.path!==dest.file.path && this.indexContains(target.file.path,dest.file.path,new Set([parent.path,SUBJECT_HOME])))
        throw Error("Escolha um destino fora desta pasta e de suas subpastas.");
      if (target.file===dest.file && (!target.subpath || item.folder)) throw Error("Escolha outro destino.");
      const same = dest.file===origin.file;
      const previous = same?before:await vault.cachedRead(dest.file);
      const offset = dest.after ?? previous.length;
      if (offset!==previous.length && previous[offset]!=="#") throw Error("O assunto de destino mudou.");
      const removed = unlinkIndexEntries(before,item.references,item.title);
      const duplicate = dest.node.links.some(entry=>{
        const other = this.indexTarget(dest.file,entry);
        return other?.file===target.file && other.subpath===target.subpath;
      });
      let after = same?removed:previous;
      if (!duplicate) {
        const insertion = same
          ? unlinkIndexEntries(before.slice(0,offset),item.references.filter(r=>r.position.end.offset<=offset),item.title).length
          : offset;
        after = insertIndexContent(after,insertion,"- "+this.indexRefText(ref,target,dest.file,item.title));
      }
      await this.commitIndexChanges(same?[{file:origin.file,before,after}]
        : [{file:dest.file,before:previous,after},{file:origin.file,before,after:removed}]);
    });
  }

  editIndexSection(parent,item,{title,destination}) {
    return this.enqueue(async()=>{
      const { vault,metadataCache } = this.app;
      const origin = this.indexSection(parent.path,item.section);
      const heading = origin.headings[Number(item.section)];
      if (heading.heading!==item.title) throw Error("A pasta mudou. Abra o menu novamente.");
      const before = await vault.cachedRead(origin.file);
      const start = heading.position.start.offset;
      const following = origin.headings.slice(Number(item.section)+1).find(h=>h.level<=heading.level);
      const end = following?.position.start.offset ?? before.length;
      const branch = origin.headings.filter(h=>h.position.start.offset>=start && h.position.start.offset<end);
      const dest = destination && this.indexSection(destination.path,destination.section);
      const file = dest?.file || origin.file;
      const same = file===origin.file;
      const previous = same?before:await vault.cachedRead(file);
      const destHeading = dest && dest.headings[Number(destination.section || -1)];
      const destStart = destHeading?.position.start.offset;
      if (dest && same && destStart>=start && destStart<end) throw Error("Escolha um destino fora desta pasta.");
      if (dest && same && parent.section===destination.section) return;
      const delta = dest?(destHeading?.level || 1)+1-heading.level:0;
      const name = title===undefined?heading.heading:cleanTitle(title);
      const renamed = name!==heading.heading;
      if (!dest && !renamed) return;
      const names = new Map(branch.map(h=>[h.position.start.offset,h===heading?name:h.heading]));
      const existing = dest?.headings || origin.headings;
      const collisions = new Set(existing.filter(h=>!same || !branch.includes(h)).map(h=>fold(stripHeadingForLink(h.heading))));
      const check = dest?[...names.values()]:[name];
      if (check.some(n=>collisions.has(fold(stripHeadingForLink(n)))))
        throw Error("Há um título igual nesse índice. Use um nome distinto para manter os links de seção.");
      const changes = [];
      const internal = [], external = [];
      const backlinkSources = Object.entries(metadataCache.resolvedLinks || {})
        .filter(([path,targets])=>path!==origin.file.path && targets[origin.file.path]).map(([path])=>path);
      const refsFor = cache=>[...cache?.links || [],...cache?.embeds || []];
      const retarget = (source,ref)=>{
        const linked = this.indexTarget(source,ref);
        if (!linked || linked.file!==origin.file || !linked.subpath) return null;
        const resolved = resolveSubpath(origin.cache,linked.subpath);
        if (!resolved) return null;
        const position = resolved.type==="heading"?resolved.current.position.start.offset:resolved.start.offset;
        if (position<start || position>=end) return null;
        if (!dest && resolved.type!=="heading") return null;
        const anchor = resolved.type==="heading"
          ? "#"+stripHeadingForLink(names.get(position))
          : linked.subpath;
        return {file,subpath:anchor};
      };
      for (const ref of refsFor(origin.cache)) {
        const inBranch = ref.position.start.offset>=start && ref.position.end.offset<=end;
        const updated = retarget(origin.file,ref);
        if (inBranch && dest) {
          const linked = updated || (!same && this.indexTarget(origin.file,ref));
          if (linked) internal.push(refSpan(ref,this.indexRefText(ref,linked,file)));
        } else if (updated) external.push(refSpan(ref,this.indexRefText(ref,updated,origin.file)));
      }
      for (const path of backlinkSources) {
        const source = vault.getAbstractFileByPath(path);
        if (!(source instanceof TFile)) continue;
        const spans = refsFor(metadataCache.getFileCache(source)).flatMap(ref=>{
          const target = retarget(source,ref);
          return target?[refSpan(ref,this.indexRefText(ref,target,source))]:[];
        });
        if (!spans.length) continue;
        const text = await vault.cachedRead(source);
        const update = rewriteSpans(text,spans);
        changes.push({file:source,before:text,after:update});
      }
      for (const h of dest?branch:[heading]) {
        const level = h.level+delta;
        if (level>6) throw Error("Essa pasta ficaria abaixo do sexto nível. Escolha uma pasta mais acima.");
        const start = h.position.start.offset, end = h.position.end.offset;
        const expected = before.slice(start,end);
        const prefix = expected.match(/^#+(?=[ \t])/u);
        if (!prefix) throw Error("A seção mudou. Reabra o menu.");
        if (h===heading && renamed) {
          const unmatched = external.filter(span=>span.start<start || span.end>end);
          external.length = 0;
          external.push(...unmatched,{start,end,expected,replacement:"#".repeat(level)+" "+escapeText(name)});
        } else if (level!==h.level) {
          internal.push({start,end:start+prefix[0].length,expected:prefix[0],replacement:"#".repeat(level)});
        }
      }
      if (!dest) {
        changes.push({file:origin.file,before,after:rewriteSpans(before,external)});
      } else {
        const offset = dest.after ?? previous.length;
        if (offset!==previous.length && previous[offset]!=="#") throw Error("O assunto de destino mudou.");
        const block = rewriteSpans(before.slice(start,end),internal.map(span=>({...span,start:span.start-start,end:span.end-start})));
        const remove = {start,end,expected:before.slice(start,end),replacement:""};
        const spans = [...external,remove];
        if (same) {
          const adjusted = offset+spans.filter(span=>span.end<=offset)
            .reduce((delta,span)=>delta+span.replacement.length-span.expected.length,0);
          const base = rewriteSpans(before,spans);
          changes.push({file:origin.file,before,after:insertIndexContent(base,adjusted,block)});
        } else {
          changes.push({file,before:previous,after:insertIndexContent(previous,offset,block)});
          changes.push({file:origin.file,before,after:rewriteSpans(before,spans)});
        }
      }
      await this.commitIndexChanges(changes);
    });
  }

  indexFolderContents(parent,folder) {
    const section = folder.section!==undefined;
    const context = this.indexSection(folder.path,folder.section ?? "");
    if (section && context.node.title!==folder.title) throw Error("A pasta mudou. Abra o menu novamente.");
    const entries = new Map();
    const resolve = ref=>{
      const name = ref.link.split("#",1)[0];
      const file = name && this.app.metadataCache.getFirstLinkpathDest(name,folder.path);
      return file?.path!==undefined && {file,subpath:ref.link.slice(name.length),label:ref.displayText};
    };
    const visit = node=>{
      if (!section && /^relações de estudo$/iu.test(node.title)) return;
      for (const ref of node.links) {
        const item = resolve(ref);
        if (!item || item.file.path===folder.path || item.file.path===parent.path || item.file.path===SUBJECT_HOME) continue;
        entries.set(item.file.path+"\n"+item.subpath,item);
      }
      for (const child of node.children) visit(child);
    };
    visit(context.node);
    return { ...context,entries:[...entries.values()],resolve };
  }

  async commitIndexChanges(changes) {
    const vault = this.app.vault;
    const applied = [];
    try {
      for (const {file,before,after} of changes) {
        if (before===after) continue;
        await vault.process(file,text=>{
          if (text!==before) throw Error("Um índice mudou. Abra o menu novamente.");
          return after;
        });
        applied.push({file,before,after});
      }
    } catch(error) {
      for (const {file,before,after} of applied.reverse())
        await vault.process(file,text=>text===after?before:text);
      throw error;
    }
  }

  removeIndexFolder(parent,folder,destination) {
    return this.enqueue(async()=>{
      const { vault,fileManager } = this.app;
      const contents = this.indexFolderContents(parent,folder);
      if (folder.section===undefined && folder.path===destination.path) throw Error("Escolha outro índice como destino.");
      const origin = this.indexSection(parent.path,parent.section);
      const target = this.indexSection(destination.path,destination.section);
      const before = await vault.cachedRead(origin.file);
      const sameIndex = origin.file===target.file;
      const previous = sameIndex?before:await vault.cachedRead(target.file);
      const offset = target.after ?? previous.length;
      const toLink = ({file,subpath,label})=>fileManager.generateMarkdownLink(file,target.file.path,subpath,label);
      if (offset!==previous.length && previous[offset]!=="#") throw Error("O índice de destino mudou.");
      let removed, payload, insertion;
      if (folder.section!==undefined) {
        const begin = Number(folder.section);
        const first = contents.headings[begin];
        const after = contents.headings.slice(begin+1).find(h=>h.level<=first.level);
        const start = first.position.start.offset;
        const body = first.position.end.offset;
        const end = after?.position.start.offset ?? before.length;
        if (before[start]!=="#" || after && before[end]!=="#") throw Error("A seção mudou.");
        const destinationHeading = target.headings[destination.section===""?-1:Number(destination.section)]?.position.start.offset;
        if (sameIndex && destinationHeading>=start && destinationHeading<end)
          throw Error("Escolha um destino fora desta pasta.");
        const spans = contents.headings.slice(begin+1).filter(h=>h.position.start.offset<end).map(h=>({
          start:h.position.start.offset-body,end:h.position.end.offset-body,
          expected:before.slice(h.position.start.offset,h.position.end.offset),replacement:"**"+escapeText(h.heading)+"**"
        }));
        if (!sameIndex) for (const ref of contents.links) {
          const item = ref.position.start.offset>=body && ref.position.end.offset<=end && contents.resolve(ref);
          if (item) spans.push({
            start:ref.position.start.offset-body,end:ref.position.end.offset-body,
            expected:ref.original,replacement:toLink(item)
          });
        }
        payload = rewriteSpans(before.slice(body,end),spans).trim();
        removed = before.slice(0,start)+before.slice(end);
        insertion = sameIndex && offset>=end?offset-(end-start):offset;
      } else {
        const existing = new Set(target.node.links.filter(ref=>!folder.references.includes(ref)).map(ref=>{
          const name = ref.link.split("#",1)[0];
          const file = name && this.app.metadataCache.getFirstLinkpathDest(name,target.file.path);
          return file?.path+"\n"+ref.link.slice(name.length);
        }));
        payload = contents.entries.filter(item=>item.file!==target.file && !existing.has(item.file.path+"\n"+item.subpath))
          .map(item=>"- "+toLink(item)).join("\n");
        removed = unlinkIndexEntries(before,folder.references,folder.title);
        const prefix = before.slice(0,offset);
        insertion = sameIndex ? unlinkIndexEntries(prefix,folder.references.filter(ref=>ref.position.end.offset<=offset),folder.title).length : offset;
      }
      const base = sameIndex?removed:previous;
      const updated = payload ? base.slice(0,insertion).trimEnd()+"\n\n"+payload+"\n\n"+base.slice(insertion).trimStart() : base;
      const changes = sameIndex ? [{file:origin.file,before,after:updated}]
        : [{file:target.file,before:previous,after:updated},{file:origin.file,before,after:removed}];
      await this.commitIndexChanges(changes);
    });
  }
  addToExistingIndex(path,heading,paths) {
    return this.enqueue(async()=>{
      const { vault, metadataCache } = this.app;
      const index = vault.getAbstractFileByPath(path);
      if (!(index instanceof TFile) || !this.isSubjectIndex(index)) throw Error("O índice foi removido.");
      const cache = metadataCache.getFileCache(index);
      const headings = cache?.headings || [];
      const selected = heading===""?null:headings[Number(heading)];
      if (heading!=="" && !selected) throw Error("O título do índice mudou.");
      const end = selected?headings.find(entry=>entry.position.start.offset>selected.position.start.offset && entry.level<=selected.level):null;
      const startOffset = selected?.position.end.offset || 0;
      const endOffset = end?.position.start.offset ?? Infinity;
      const linked = new Set((cache?.links || []).filter(link=>link.position.start.offset>=startOffset && link.position.start.offset<endOffset)
        .map(link=>metadataCache.getFirstLinkpathDest(link.link.split("#",1)[0],path)?.path));
      const rows = [];
      for (const targetPath of new Set(paths)) {
        const target = vault.getAbstractFileByPath(targetPath);
        if (target instanceof TFile && !linked.has(targetPath) && target!==index)
          rows.push("- " + this.app.fileManager.generateMarkdownLink(target,path));
      }
      if (!rows.length) return;
      const before = await vault.cachedRead(index);
      await vault.process(index, text=>{
        if (text!==before) throw Error("O índice foi editado durante a operação. Tente novamente.");
        if (end && !text.slice(endOffset).startsWith("#")) throw Error("Os títulos do índice mudaram. Reabra a lista.");
        const pos = end?endOffset:text.length;
        return text.slice(0,pos).trimEnd()+"\n\n"+rows.join("\n")+"\n"+(end?"\n"+text.slice(pos):"");
      });
    });
  }

  loadCollections() {
    const { vault } = this.app;
    const stack=[vault.getAbstractFileByPath(COLLECTIONS)],files=[];
    while(stack.length) {
      const entry=stack.pop();
      if(entry instanceof TFolder)stack.push(...entry.children);
      else if(entry?.extension==="md")files.push(entry);
    }
    const pending=Promise.all(files.map(async file=>readCollection(await vault.cachedRead(file),file.path)))
      .then(records=>{
        if(this.collectionRead!==pending)return this.collectionRead;
        this.collections=new Map(records.filter(Boolean).map(record=>[record.id,record]));
        return this.collections;
      });
    return this.collectionRead=pending;
  }
  async writeCollection(record) {
    const children = [...this.collections.values()].filter(child=>child.parent===record.id)
      .sort((a,b)=>compare(a.title,b.title));
    const { vault } = this.app;
    const file = vault.getAbstractFileByPath(record.path);
    if (!file) await vault.create(record.path,renderCollection(record,children));
    else await vault.process(file,text=>replaceCollection(text,record,children));
    this.collections.set(record.id,record);
  }
  async ensureCollection(title,parent,entries = []) {
    const name = cleanTitle(title);
    const existing = [...this.collections.values()].find(item=>item.parent===parent && fold(item.title)===fold(name));
    if (existing) {
      if (entries.some(path=>!existing.entries.includes(path)))
        await this.writeCollection({...existing,entries:[...new Set([...existing.entries,...entries])]});
      return existing.id;
    }
    const id = crypto.randomUUID();
    const slug = name.replace(/[<>:"/\\|?*#^[\]%]/g,"-").replace(/[. ]+$/g,"").slice(0,70);
    const path = COLLECTIONS + "/" + (slug || "Coleção") + " - " + id.slice(0,8) + ".md";
    await this.writeCollection({ id,parent,title:name,path,grouping:"name",entries });
    return id;
  }
  createCollection(title,parent = null) {
    return this.enqueue(async()=>{
      await this.loadCollections();
      await this.ensureFolder(COLLECTIONS);
      if (parent && !this.collections.has(parent)) throw Error("A coleção superior foi removida.");
      const id = await this.ensureCollection(title,parent);
      if (parent) await this.writeCollection(this.collections.get(parent));
      this.updateViews();
      return id;
    });
  }
  changeCollections(ids,transform) {
    return this.enqueue(async()=>{
      await this.loadCollections();
      for (const id of ids) {
        const current = this.collections.get(id);
        if (!current) throw Error("Uma das coleções foi removida.");
        await this.writeCollection(transform(current));
      }
      this.updateViews();
    });
  }
  editCollection(id,title,parent) {
    return this.enqueue(async()=>{
      const records = await this.loadCollections();
      const record = records.get(id);
      if (record) {
        if (title===undefined) title=record.title;
        if (parent===undefined) parent=record.parent;
      }
      if (!record || parent && !records.has(parent)) throw Error("A coleção foi removida.");
      const seen = new Set([id]);
      let ancestor = records.get(parent);
      while (ancestor) {
        if (seen.has(ancestor.id)) throw Error("Escolha uma coleção fora deste ramo.");
        seen.add(ancestor.id);
        ancestor=records.get(ancestor.parent);
      }
      if ([...records.values()].some(other=>other.id!==id && other.parent===parent && fold(other.title)===fold(title)))
        throw Error("Já existe uma coleção com esse nome neste nível.");
      await this.writeCollection({...record,title,parent});
      for (const id of new Set([record.parent,parent])) if (records.has(id)) await this.writeCollection(records.get(id));
      this.updateViews();
    });
  }
  removeCollection(id,destination) {
    return this.enqueue(async()=>{
      const { vault } = this.app;
      const records = await this.loadCollections();
      const record = records.get(id);
      if (!record) throw Error("A coleção já foi removida.");
      const targetId = destination ?? record.parent;
      if (targetId && !records.has(targetId)) throw Error("O destino foi removido.");
      const seen = new Set([id]);
      for (let cursor=records.get(targetId);cursor;cursor=records.get(cursor.parent)) {
        if (seen.has(cursor.id)) throw Error("Escolha um destino fora desta pasta.");
        seen.add(cursor.id);
      }
      const changed = new Set([record.parent,targetId].filter(key=>records.has(key)));
      for (const child of records.values()) if (child.parent===id) {
        if ([...records.values()].some(other=>other.id!==id && other.id!==child.id && other.parent===targetId && fold(other.title)===fold(child.title)))
          throw Error("Já existe uma subcoleção chamada “"+child.title+"” no destino.");
        records.set(child.id,{...child,parent:targetId});
        changed.add(child.id);
      }
      const target = records.get(targetId);
      if (target) records.set(targetId,{
        ...target,entries:[...new Set([...target.entries,...record.entries])],labels:{...record.labels,...target.labels}
      });
      records.delete(id);
      const updates = [];
      for (const key of changed) {
        const next = records.get(key), file = vault.getAbstractFileByPath(next.path);
        const children = [...records.values()].filter(child=>child.parent===key).sort((a,b)=>compare(a.title,b.title));
        const before = await vault.cachedRead(file);
        updates.push({file,before,after:replaceCollection(before,next,children)});
      }
      const file = vault.getAbstractFileByPath(record.path);
      const before = await vault.cachedRead(file);
      updates.push({file,before,after:before.replace("<!-- painel-colecao:","<!-- painel-colecao-arquivada:")});
      try { await this.commitIndexChanges(updates); }
      finally { await this.loadCollections(); }
      this.updateViews();
    });
  }
  editCollectionEntry(sourceId,path,{title,destination}) {
    return this.enqueue(async()=>{
      const { vault } = this.app;
      const records = await this.loadCollections();
      const source = records.get(sourceId);
      if (sourceId && !source?.entries.includes(path)) throw Error("O arquivo já saiu desta coleção.");
      const dest = records.get(destination);
      if (destination && !dest) throw Error("A coleção de destino foi removida.");
      if (destination && sourceId===destination) return;
      const changes = [];
      const plan = async record=>{
        const file = vault.getAbstractFileByPath(record.path);
        const children = [...records.values()].filter(child=>child.parent===record.id).sort((a,b)=>compare(a.title,b.title));
        const before = await vault.cachedRead(file);
        changes.push({file,before,after:replaceCollection(before,record,children)});
      };
      if (dest) {
        const label = dest.labels?.[path] || source?.labels?.[path];
        await plan({...dest,entries:[...new Set([...dest.entries,path])],
          labels:label?{...dest.labels,[path]:label}:dest.labels});
      }
      if (source) {
        const labels = {...source.labels};
        if (dest) delete labels[path];
        else labels[path] = cleanTitle(title);
        await plan({...source,labels,entries:dest?source.entries.filter(entry=>entry!==path):source.entries});
      }
      await this.commitIndexChanges(changes);
      await this.loadCollections();
      this.updateViews();
    });
  }
  seedCollections(mode,title) {
    return this.enqueue(async()=>{
      const current = await this.loadCollections();
      await this.ensureFolder(COLLECTIONS);
      const root = await this.ensureCollection(title,null);
      if (mode==="blank") { this.updateViews(); return root; }
      const { files } = this.inventory();
      const branches = new Map();
      if (mode==="folder") {
        const stack = [...this.app.vault.getRoot().children];
        while (stack.length) {
          const entry = stack.pop();
          if (!(entry instanceof TFolder) || runsInside(entry.path,ROOT)) continue;
          branches.set(entry.path,[]);
          stack.push(...entry.children);
        }
        for (const file of files) {
          const dir = file.parent?.path;
          if (!dir || dir==="/") continue;
          branches.get(dir)?.push(file.path);
        }
      } else if (mode==="tag") {
        for (const [tag,paths] of this.inventory().tags) branches.set(tag,[...paths]);
      }
      const ids = new Map([["",root]]);
      async function assign(path,plugin) {
        if (ids.has(path)) return ids.get(path);
        const words = path.split("/");
        const label = words.pop();
        const parent = await assign(words.join("/"),plugin);
        const id = await plugin.ensureCollection(label,parent,branches.get(path)||[]);
        ids.set(path,id);
        return id;
      }
      for (const path of [...branches.keys()].sort(compare)) await assign(path,this);
      if (mode==="folder") {
        const top = current.get(root);
        const entries = files.filter(file=>file.parent?.path==="/").map(file=>file.path);
        if (entries.length) current.set(root,{...top,entries:[...new Set([...top.entries,...entries])]});
      }
      const parents = new Set([...ids.values()].map(id=>current.get(id)?.parent).filter(Boolean));
      parents.add(root);
      for (const id of parents) await this.writeCollection(current.get(id));
      this.updateViews();
      return root;
    });
  }
}

class PanelSettings extends PluginSettingTab {
  constructor(app,plugin) { super(app,plugin); this.plugin = plugin; }
  display() {
    this.containerEl.replaceChildren();
    new Setting(this.containerEl).setName("Abrir Painel do Cofre ao iniciar")
      .setDesc("Abre uma aba do painel na seção Assuntos quando você entra no cofre.")
      .addToggle(toggle=>toggle.setValue(this.plugin.settings.openAtStartup).onChange(async value=>{
        this.plugin.settings.openAtStartup=value;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(this.containerEl).setName("Atualizar índices ao abrir o Obsidian")
      .setDesc("Lê as tags e ligações atuais e atualiza as listas Markdown do painel.")
      .addToggle(toggle=>toggle.setValue(this.plugin.settings.refreshAtStartup).onChange(async value=>{
        this.plugin.settings.refreshAtStartup=value;
        await this.plugin.saveData(this.plugin.settings);
      }));
  }
}

// Keep Obsidian's own back/forward and menu buttons. Only reserve the space
// they actually occupy, including actions added by the theme or other plugins.
function joinViewBar(root,bar) {
  const leaf=root.parentElement;
  const header=leaf?.matches?.(".workspace-leaf-content")&&leaf.querySelector(":scope > .view-header");
  const left=header&&header.querySelector(":scope > .view-header-left, :scope > .view-header-nav-buttons");
  const right=header&&header.querySelector(":scope > .view-actions");
  const win=root.ownerDocument?.defaultView;
  const wheel=e=>{
    if(!e.deltaY||e.deltaX||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest?.("select,input[type=number]"))return;
    if(bar.scrollWidth<=bar.clientWidth+1)return;
    bar.scrollLeft+=e.deltaY*(e.deltaMode===1?18:1);
    e.preventDefault();
  };
  bar.addEventListener("wheel",wheel,{passive:false});
  let ro;
  const reset=()=>{
    if(!header)return;
    header.classList.remove("pdc-inline-header");
    header.style.removeProperty("--pdc-height");
    bar.classList.remove("pdc-inline-bar");
    bar.style.removeProperty("--pdc-left");
    bar.style.removeProperty("--pdc-right");
  };
  if((left||right)&&win?.ResizeObserver) {
    const fit=()=>{
      const box=header.getBoundingClientRect(),h=bar.getBoundingClientRect().height;
      if(!box.width||!box.height||!h||!bar.isConnected){reset();return;}
      const start=left?.getBoundingClientRect(),end=right?.getBoundingClientRect();
      const a=start?.width?Math.max(0,start.right-box.left)+5:0;
      const b=end?.width?Math.max(0,box.right-end.left)+5:0;
      if(a+b>box.width-82){reset();return;}
      header.classList.add("pdc-inline-header");
      bar.classList.add("pdc-inline-bar");
      header.style.setProperty("--pdc-height",h+"px");
      bar.style.setProperty("--pdc-left",Math.ceil(a)+"px");
      bar.style.setProperty("--pdc-right",Math.ceil(b)+"px");
    };
    ro=new win.ResizeObserver(fit);
    for(const el of [header,left,right,bar])if(el)ro.observe(el);
  }
  return ()=>{ro?.disconnect();bar.removeEventListener("wheel",wheel);reset();};
}

class PanelView extends ItemView {
  constructor(leaf,plugin) {
    super(leaf);
    this.plugin = plugin;
    this.navigation = true;
    this.tab = plugin.settings.openAtStartup?"subjects":"tags";
    this.collection = "";
    this.activeTag = "";
    this.tagRoutes = [];
    this.legacyTrail = [];
    this.legacySection = "";
    this.expanded = new Set();
    this.selection = new Set();
    this.page = 0;
  }
  getViewType() { return VIEW; }
  getDisplayText() { return "Painel do Cofre"; }
  getIcon() { return "layout-dashboard"; }
  dependsOn(path) {
    if(this.tab!=="subjects"||!this.legacy)return true;
    if(path==="")return !!this.waitingForIndex;
    if(path===PDF_TAG_CATALOG)return !!this.indexHasPdf;
    return path===this.legacy||this.indexTargets?.has(path);
  }
  async onOpen() {
    this.plugin.views.add(this);
    if (Platform?.isWin && !Platform.isMobile) {
      this.registerDomEvent(this.contentEl,"wheel",event=>this.navigateWithTouchpad(event),{passive:false});
    }
    // The folder home can be painted immediately, before any collection I/O.
    const home=this.tab==="subjects"&&this.usesFolderLayout()&&this.app.vault.getAbstractFileByPath(SUBJECT_HOME);
    if(home)this.changeTab(this.tab,false);
    if(!this.plugin.collections)await this.plugin.loadCollections();
    if(!home&&this.plugin.views.has(this))this.changeTab(this.tab,false);
  }
  async onClose() {
    this.detachBar?.();
    this.detachBar=null;
    this.contentEl.classList.remove("pdc-view");
    this.graph?.destroy();
    this.graph=null;
    this.plugin.views.delete(this);
  }
  getState() {
    return {
      tab:this.tab,activeTag:this.activeTag,collection:this.collection,
      graphDirect:!!this.graphDirect,graphKind:this.graphKind||"all",graphFocus:this.graphFocus||"",
      legacy:this.legacy || null,legacySection:this.legacySection,legacyLabel:this.legacyLabel || "",
      legacyTrail:this.legacyTrail,subjectOpened:!!this.subjectOpened,tagRouteVersion:this.tagRoutes.length
    };
  }
  setState(state,result) {
    if (state.tab==="links") state={...state,tab:"graph"};
    if (!["tags","graph","subjects"].includes(state.tab)) return;
    // Startup lands in Assuntos. Do not build a saved graph just to discard it.
    const starting=!state.panelNavigation&&this.plugin.settings.openAtStartup&&
      (this.plugin.startupRequested||!this.plugin.started);
    if (starting && state.tab!=="subjects") state={...state,tab:"subjects"};
    const previous = this.getState();
    this.tab = state.tab;
    this.graphDirect=!!state.graphDirect;
    this.graphKind=["md","pdf","office"].includes(state.graphKind)?state.graphKind:"all";
    this.graphFocus=state.graphFocus||"";
    this.activeTag = state.activeTag || "";
    for (const remap of this.tagRoutes.slice(state.tagRouteVersion || 0)) this.activeTag=remap(this.activeTag) || "";
    this.collection = this.plugin.collections?.has(state.collection)?state.collection:"";
    this.subjectOpened = !!state.subjectOpened;
    this.legacy = state.legacy || null;
    this.legacySection = state.legacySection || "";
    this.legacyLabel = state.legacyLabel || "";
    this.legacyTrail = state.legacyTrail || [];
    if (this.tab==="subjects" && !this.subjectOpened) {
      this.subjectOpened = true;
      if (this.app.vault.getAbstractFileByPath(SUBJECT_HOME)) this.legacy=SUBJECT_HOME;
    }
    for (let item=this.plugin.collections?.get(this.collection);item && !this.expanded.has("collection:"+item.id);item=this.plugin.collections.get(item.parent))
      this.expanded.add("collection:"+item.id);
    if (starting && this.results && !this.needsRefresh && !this.query && !state.query &&
        this.tab==="subjects" && this.legacy && JSON.stringify(previous)===JSON.stringify(this.getState())) return;
    this.selection.clear();
    this.page = 0;
    this.query = state.query || "";
    if (result && state.panelNavigation && JSON.stringify(previous)!==JSON.stringify(this.getState())) result.history = true;
    this.update();
    if (this.results) this.results.scrollTop=0;
  }
  navigate(patch,remember = true,query = "") {
    const state = {...this.getState(),...patch,query,panelNavigation:remember,tagRouteVersion:this.tagRoutes.length};
    if (!remember) return this.setState(state);
    const job = this.leaf.setViewState({...this.leaf.getViewState(),type:VIEW,state});
    this.plugin.report(job);
    return job;
  }
  changeTab(tab,remember = true) {
    return this.navigate({tab},remember);
  }
  navigateWithTouchpad(event) {
    if (this.tab==="graph" || event.defaultPrevented || event.deltaMode!==0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    if (this.app.workspace.getMostRecentLeaf()!==this.leaf || event.target.closest("input, select, textarea, [contenteditable=true]")) return;
    const panel = event.target.closest(".pdc-results, .pdc-sidebar");
    if (!panel || panel.scrollWidth>panel.clientWidth+1) return;
    const { deltaX:x,deltaY:y,timeStamp:now } = event;
    if (!this.swipe || now-this.swipe.last>180) this.swipe={last:now,axis:"",distance:0,used:false};
    const swipe = this.swipe;
    swipe.last = now;
    if (!swipe.axis && Math.max(Math.abs(x),Math.abs(y))>=2)
      swipe.axis=Math.abs(x)>Math.abs(y)*1.5?"horizontal":"vertical";
    if (swipe.axis!=="horizontal") return;
    if (swipe.used) { event.preventDefault(); return; }
    swipe.distance += x;
    const arrows = this.containerEl.querySelectorAll(".view-header-nav-buttons .clickable-icon");
    const action = arrows[swipe.distance<0?0:1];
    if (!action || action.getAttribute("aria-disabled")==="true") return;
    event.preventDefault();
    if (Math.abs(swipe.distance)<85) return;
    swipe.used = true;
    action.click();
  }
  update() {
    const root = this.contentEl;
    if (!root || !this.plugin.views.has(this)) return;
    this.graph?.destroy();
    this.graph=null;
    this.needsRefresh=false;
    const focused = root.ownerDocument.activeElement;
    const searchFocused = root.contains(focused) && focused?.classList.contains("pdc-search");
    const cursor = searchFocused ? focused.selectionStart : null;
    const scroll = root.querySelector(".pdc-results")?.scrollTop || 0;
    const sideScroll = root.querySelector(".pdc-sidebar")?.scrollTop || 0;
    root.classList.add("pdc-view");
    const toolbarX=root.querySelector(".pdc-header")?.scrollLeft||0;
    this.detachBar?.();
    root.replaceChildren();
    const header = el(root,"header",null,"pdc-header");
    el(header,"h2","Painel do Cofre");
    const nav = el(header,"nav",null,"pdc-tabs");
    nav.setAttribute("aria-label","Formas de organização");
    for (const [tab,name,icon] of [["tags","Tags","tag"],["graph","Grafo","network"],["subjects","Assuntos","folder"]]) {
      const tabButton = button(nav,name,()=>this.changeTab(tab),{icon});
      el(tabButton,"span",name);
      tabButton.setAttribute("aria-pressed",String(tab===this.tab));
    }
    const actions = el(header,"div",null,"pdc-controls pdc-actions");
    const toolbar = el(header,"div",null,"pdc-controls pdc-toolbar");
    if(this.plugin.hasBdag()){
      const bdag = button(toolbar,"Buscar verbete no BDAG",()=>this.plugin.openBdag(),{icon:"book-open",cls:"pdc-bdag-launch"});
      el(bdag,"span","BDAG");
    }
    button(toolbar,"Atualizar índices",()=>this.plugin.report(this.plugin.refreshIndexes(true)),{icon:"refresh-cw"});
    const layout = el(root,"div",null,"pdc-layout");
    this.sidebar = el(layout,"aside",null,"pdc-sidebar");
    const main = el(layout,"main",null,"pdc-main");
    const details = el(main,"div",null,"pdc-results");
    const inventory = this.tab==="subjects"&&this.legacy ? null : this.plugin.inventory();
    const search = el(actions,"input",null,"pdc-search");
    search.type = "search";
    search.placeholder = this.tab==="graph" ? "Buscar arquivo ou #tag" : "Buscar arquivo";
    search.setAttribute("aria-label",search.placeholder);
    search.value = this.query || "";
    this.results = details;
    const render = () => {
      details.replaceChildren();
      this.renderResults(inventory);
    };
    search.oninput = () => { this.query=search.value; this.page=0; if (this.graph) this.graph.search(); else render(); };
    if (this.tab==="tags") {
      button(actions,"Adicionar tag",()=>this.editTag(),{icon:"plus"});
      this.addSortButton(actions,"tagGrouping");
      this.sidebar.hidden = this.usesFolderLayout();
      if (!this.sidebar.hidden) this.renderTags(this.sidebar,inventory);
      button(toolbar,"Abrir índice de tags",()=>this.revealFile(INDEXES.tags),{icon:"file-text"});
    } else if (this.tab==="graph") {
      this.sidebar.hidden = true;
    } else {
      const folders = this.usesFolderLayout();
      this.sidebar.hidden = folders;
      if (!folders) this.renderCollections(this.sidebar);
      const current = this.plugin.collections?.get(this.collection);
      if (this.legacy) {
        search.placeholder = "Buscar nesta pasta";
        search.setAttribute("aria-label",search.placeholder);
        this.addSortButton(actions,"indexGrouping");
      } else if (current) {
        const grouping = selectField(actions,"Organizar por",[["name","Nome"],["type","Tipo de arquivo"]],
          current.grouping || "name", value=>this.plugin.report(this.plugin.changeCollections([current.id],record=>({...record,grouping:value}))));
        grouping.setAttribute("aria-label","Organizar por");
      } else {
        if (folders) {
          this.collectionActions(actions);
        }
        this.filters(actions,inventory,render);
      }
      this.tools = el(main,"div",null,"pdc-selection");
      main.insertBefore(this.tools,details);
    }
    if (this.tab==="tags" || this.tab==="subjects") this.addLayoutToggle(actions);
    render();
    this.detachBar=joinViewBar(root,header);
    if(toolbarX)header.scrollLeft=toolbarX;
    if(scroll)details.scrollTop=scroll;
    if(sideScroll)this.sidebar.scrollTop=sideScroll;
    if (searchFocused) {
      search.focus({ preventScroll:true });
      if (cursor!==null) search.setSelectionRange(cursor,cursor);
    }
  }
  revealFile(path) { this.plugin.report(this.plugin.openPath(path)); }
  openGraphFile(path,newTab=false) {
    if (newTab || this.leaf.getViewState().pinned || !this.leaf.openFile) return this.revealFile(path);
    this.plugin.report(this.plugin.openPath(path,this.leaf));
  }
  graphMenu(event,node) {
    const menu=new Menu();
    const add=(name,icon,fn)=>menu.addItem(item=>item.setTitle(name).setIcon(icon).onClick(fn));
    if(node.type==="tag"){
      add("Ver arquivos desta tag","focus",()=>this.graph?.selectTag(node.name));
      add("Abrir na aba Tags","tag",()=>this.navigate({tab:"tags",activeTag:node.name}));
    } else {
      const file=this.plugin.inventory().byPath.get(node.name);
      if(!file)return;
      add("Abrir","file",()=>this.openGraphFile(node.name));
      add("Abrir em nova aba","plus",()=>this.openGraphFile(node.name,true));
      if(documentPath(node.name))for(const args of this.documentActions(node.name))add(...args);
      else add("Adicionar tag","tag",()=>this.editTag([node.name]));
      this.app.workspace.trigger?.("file-menu",menu,file,"painel-do-cofre",this.leaf);
    }
    menu.showAtMouseEvent(event);
  }
  addSortButton(actions,key) {
    const choices = [["name","Nome"],["type","Tipo de arquivo"]];
    if (key==="indexGrouping") choices.unshift(["index","Ordem do índice"]);
    button(actions,"Organizar por",event=>{
      const menu = new Menu();
      for (const [value,title] of choices) menu.addItem(item=>item.setTitle(title)
        .setChecked((this.plugin.settings[key] || choices[0][0])===value).onClick(()=>{
          this.plugin.settings[key]=value;
          this.page=0;
          this.update();
          this.plugin.report(this.plugin.saveData(this.plugin.settings));
        }));
      const { left,bottom }=event.currentTarget.getBoundingClientRect();
      menu.showAtPosition({x:left,y:bottom});
    },{icon:"arrow-down-up"});
  }
  layoutSetting() { return this.tab==="tags" ? "tagLayout" : "subjectLayout"; }
  usesFolderLayout() { return this.plugin.settings[this.layoutSetting()]==="folders"; }
  addLayoutToggle(actions) {
    const folders = this.usesFolderLayout();
    const toggle = button(actions,folders?"Ver como lista":"Ver como pastas",()=>{
      this.plugin.settings[this.layoutSetting()]=folders?"list":"folders";
      this.page=0;
      this.update();
      this.results.scrollTop=0;
      this.contentEl.querySelector(".pdc-layout-toggle")?.focus({preventScroll:true});
      this.plugin.report(this.plugin.saveData(this.plugin.settings));
    },{ icon:folders?"list":"layout-grid", cls:"pdc-layout-toggle" });
    el(toggle,"span",folders?"Lista":"Pastas");
  }
  treeDetails(parent,key,label,fill) {
    const tree = el(parent,"details",null,"pdc-tree");
    el(tree,"summary",label);
    const children = el(tree,"div",null,"pdc-children");
    const populate = () => {
      if (tree.open) {
        this.expanded.add(key);
        if (!children.childNodes.length) fill(children);
      } else {
        this.expanded.delete(key);
      }
    };
    tree.ontoggle = populate;
    if (this.expanded.has(key)) { tree.open = true; populate(); }
    return tree;
  }
  itemMenu(target,actions,touchHost) {
    const open = (event,anchor) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = new Menu();
      for (const [label,icon,action] of actions)
        menu.addItem(item=>item.setTitle(label).setIcon(icon).onClick(action));
      if (event.type==="contextmenu" && (event.clientX || event.clientY)) {
        menu.showAtMouseEvent(event);
      } else {
        const { right,bottom } = anchor.getBoundingClientRect();
        menu.showAtPosition({x:right,y:bottom});
      }
    };
    holdMenu(target,event=>open(event,target));
    target.onkeydown = event=>{
      if (event.key==="ContextMenu" || event.shiftKey && event.key==="F10")
        open(event,event.target);
    };
    if (touchHost && touchHost.ownerDocument.body.classList.contains("is-mobile")) {
      button(touchHost,"Ações",event=>open(event,event.currentTarget),
        {icon:"ellipsis",cls:"pdc-touch-menu"});
    }
  }
  tagMenu(target,tag,touchHost) {
    this.itemMenu(target,[
      ["Renomear","pencil",()=>this.manageTag("rename",null,tag)],
      ["Excluir","trash-2",()=>this.manageTag("delete",null,tag)]
    ],touchHost);
  }
  goToTag(tag,resetQuery = false,remember = true) {
    return this.navigate({activeTag:tag},remember,resetQuery?"":this.query);
  }
  renderTags(sidebar,inventory) {
    el(sidebar,"h3","Tags do cofre");
    const go = tag=>this.goToTag(tag);
    const all = button(sidebar,"Todas as notas",()=>go(""),{cls:"pdc-nav-row"});
    all.setAttribute("aria-pressed",String(!this.activeTag));
    const visit = (parent,nodes) => {
      for (const item of nodes.values()) {
        if (item.children.size) {
          const tree = this.treeDetails(parent,"tag:"+item.tag,item.name,children=>{
            const row = el(children,"div",null,"pdc-menu-row");
            button(row,"Ver #"+item.tag,()=>go(item.tag),{cls:"pdc-nav-row"});
            this.tagMenu(row,item.tag,row);
            visit(children,item.children);
          });
          this.tagMenu(tree.firstElementChild,item.tag,tree.firstElementChild);
          if (item.tag===this.activeTag) tree.classList.add("pdc-current");
        } else {
          const row = el(parent,"div",null,"pdc-menu-row");
          const tag = button(row,item.name,()=>go(item.tag),{cls:"pdc-nav-row"});
          tag.setAttribute("aria-pressed",String(item.tag===this.activeTag));
          this.tagMenu(row,item.tag,row);
        }
      }
    };
    visit(sidebar,inventory.tree.children);
  }
  renderTagFolders(inventory,tag) {
    const trail = [];
    let node = inventory.tree;
    for (const part of tag.split("/").filter(Boolean)) {
      const child = node.children.get(part);
      if (!child) break;
      node = child;
      trail.push(child);
    }
    const crumbs = el(this.results,"nav",null,"pdc-breadcrumbs");
    crumbs.setAttribute("aria-label","Caminho das tags");
    button(crumbs,"Tags do cofre",()=>this.goToTag("",true));
    for (const item of trail) {
      el(crumbs,"span","›");
      this.tagMenu(button(crumbs,item.name,()=>this.goToTag(item.tag,true)),item.tag);
    }
    this.collectionFolders(this.results,[...node.children.values()].map(item=>({
      title:item.name,activate:()=>this.goToTag(item.tag,true),tag:item.tag
    })));
    return node;
  }
  collectionActions(parent) {
    button(parent,"Nova coleção",()=>this.newCollection(),{icon:"folder-plus"});
    button(parent,"Montar a partir do cofre",()=>this.seed(),{icon:"layers"});
  }
  renderCollections(sidebar) {
    const map = this.plugin.collections || new Map();
    const head = el(sidebar,"div",null,"pdc-controls");
    el(head,"h3","Coleções");
    this.collectionActions(head);
    const go = id=>this.chooseCollection(id);
    if (this.app.vault.getAbstractFileByPath(SUBJECT_HOME)) {
      const home = button(sidebar,"Início dos assuntos",()=>this.showExistingIndex(SUBJECT_HOME),{cls:"pdc-nav-row"});
      home.setAttribute("aria-pressed",String(this.legacy===SUBJECT_HOME));
    }
    const all = button(sidebar,"Todos os arquivos",()=>go(""),{cls:"pdc-nav-row"});
    all.setAttribute("aria-pressed",String(!this.collection&&!this.legacy));
    const grouped = new Map();
    for (const collection of map.values()) {
      const parent = map.has(collection.parent)?collection.parent:null;
      if (!grouped.has(parent)) grouped.set(parent,[]);
      grouped.get(parent).push(collection);
    }
    for (const items of grouped.values()) items.sort((a,b)=>compare(a.title,b.title));
    const visit = (parent,branch,ancestors) => {
      for (const record of grouped.get(branch)||[]) {
        if (ancestors.has(record.id)) continue;
        const show = dest=>{
          const row = el(dest,"div",null,"pdc-menu-row");
          const entry = button(row,record.title,()=>go(record.id),{cls:"pdc-nav-row"});
          entry.setAttribute("aria-pressed",String(record.id===this.collection));
          this.itemMenu(row,this.collectionMenuActions(record),row);
        };
        if (grouped.has(record.id)) {
          const tree = this.treeDetails(parent,"collection:"+record.id,record.title,children=>{
            show(children);
            visit(children,record.id,new Set([...ancestors,record.id]));
          });
          const summary = tree.firstElementChild;
          this.itemMenu(summary,this.collectionMenuActions(record),summary);
        } else show(parent);
      }
    };
    visit(sidebar,null,new Set());
  }
  showExistingIndex(path,navigation = "direct",section = "",label = "",trail = this.legacyTrail) {
    if (navigation==="linked" && this.legacy && (this.legacy!==path || this.legacySection!==section)) {
      trail = [...trail,{path:this.legacy,section:this.legacySection,label:this.legacyLabel}];
    }
    return this.navigate({collection:"",legacy:path,legacySection:section,legacyLabel:label,
      legacyTrail:navigation==="direct"?[]:trail});
  }
  breadcrumbs(wrap,record) {
    const map = this.plugin.collections;
    const trail = [];
    const seen = new Set();
    while (record && !seen.has(record.id)) {
      trail.unshift(record);
      seen.add(record.id);
      record = map.get(record.parent);
    }
    const crumbs = el(wrap,"div",null,"pdc-breadcrumbs");
    crumbs.setAttribute("aria-label","Caminho das coleções");
    if (this.app.vault.getAbstractFileByPath(SUBJECT_HOME)) {
      button(crumbs,"Assuntos",()=>this.showExistingIndex(SUBJECT_HOME));
      el(crumbs,"span","›");
    }
    button(crumbs,"Coleções e arquivos",()=>this.chooseCollection(""));
    for (const item of trail) {
      el(crumbs,"span","›");
      const crumb = el(crumbs,"span",null,"pdc-crumb-menu");
      button(crumb,item.title,()=>this.chooseCollection(item.id));
      this.itemMenu(crumb,this.collectionMenuActions(item),item.id===trail.at(-1).id?crumb:null);
    }
  }
  collectionMenuActions(record) {
    return [
      ["Nova subcoleção","folder-plus",()=>this.newCollection(record.id)],
      ["Mover","arrow-right",()=>this.moveCollection(record)],
      ["Renomear","pencil",()=>this.renameSubject(record.title,title=>this.plugin.editCollection(record.id,title))],
      ["Abrir índice","file-text",()=>this.revealFile(record.path)],
      ["Excluir pasta","trash-2",()=>this.confirmCollectionRemoval(record)]
    ];
  }
  indexMenuActions(path,section = "") {
    return [
      ["Abrir nota do índice","file-text",()=>this.revealFile(path)],
      ["Adicionar arquivos a este índice","file-plus",()=>this.pickExistingIndexFiles(path,section)]
    ];
  }
  collectionFolders(parent,records) {
    if (!records.length) return;
    const grid = el(parent,"div",null,"pdc-folder-grid");
    for (const record of records) {
      const menu = record.actions || (record.id?this.collectionMenuActions(record):null);
      const item = el(grid,"div",null,menu || record.tag?"pdc-folder-item pdc-folder-with-menu":"pdc-folder-item");
      const folder = button(item,"",()=>record.activate ? record.activate() : this.chooseCollection(record.id),{cls:"pdc-folder-card"});
      const icon = el(folder,"span",null,"pdc-folder-icon");
      icon.setAttribute("aria-hidden","true");
      setIcon(icon,"folder");
      el(folder,"span",record.title,"pdc-folder-name");
      if (record.tag) this.tagMenu(item,record.tag,item);
      else if (menu) this.itemMenu(item,menu,item);
    }
  }
  filters(parent,{folders,canonical},render) {
    selectField(parent,"Pasta",[["","Todas"],...folders.map(path=>[path,path])],this.folder || "",value=>{
      this.folder=value;this.page=0;render();
    });
    selectField(parent,"Tag",[["","Todas"],...[...canonical.values()].sort(compare).map(tag=>[tagKey(tag),"#"+tag])],
      this.subjectTag || "",value=>{this.subjectTag=value;this.page=0;render();});
    selectField(parent,"Organizar por",[["name","Nome"],["type","Tipo de arquivo"]],this.allGrouping || "name",
      value=>{this.allGrouping=value;this.page=0;render();});
  }
  renderResults(inventory) {
    if (this.tab==="subjects"&&this.legacy) {
      this.subjectTools(null);
      this.renderExistingIndex();
      return;
    }
    const { byPath } = inventory;
    const query = fold(this.query?.trim()||"");
    const matches = path=>!query || fold(path).includes(query);
    if (this.tab==="graph") {
      this.graph=new TagGraph(this,inventory,el,button);
      return;
    }
    if (this.tab==="tags") {
      const { tags,tagsByFile,canonical }=inventory;
      const tag = tagKey(this.activeTag);
      const selected = new Set();
      if (tag) {
        for (const [key,name] of canonical) {
          if (key===tag || key.startsWith(tag+"/")) for (const path of tags.get(name)) selected.add(path);
        }
      }
      let paths = tag ? [...selected] : [...new Set([...tagsByFile.keys(),...inventory.files.filter(file=>documentPath(file.path)).map(file=>file.path)])];
      if (this.usesFolderLayout()) {
        const node = this.renderTagFolders(inventory,tag);
        const header = el(this.results,"div",null,"pdc-file-section pdc-controls");
        const all = tag ? this.includeSubtags : this.showAllTagNotes;
        el(header,"h3",tag ? (all?"Arquivos desta tag e subtags":"Arquivos desta tag") : (all?"Todos os arquivos etiquetáveis":"Arquivos sem tag"));
        if (!all) paths = tag ? [...node.files] : paths.filter(path=>!tagsByFile.get(path)?.size);
        if (node.children.size) {
          const option = tag ? (all?"Mostrar só esta tag":"Incluir subtags") : (all?"Ver arquivos sem tag":"Ver todos os arquivos");
          button(header,option,()=>{
            if (tag) this.includeSubtags=!this.includeSubtags;
            else this.showAllTagNotes=!this.showAllTagNotes;
            this.page=0;this.selection.clear();this.update();
          });
        }
      } else {
        const heading = el(this.results,"h3",tag ? "#"+this.activeTag : "Arquivos");
        if (tag) this.tagMenu(heading,this.activeTag,heading);
      }
      if (tag && selected.size) {
        const counts=new Map();
        for(const path of selected) for(const key of tagsByFile.get(path)||[]) {
          if(key===tag||key.startsWith(tag+"/"))continue;
          const name=canonical.get(key);
          counts.set(name,(counts.get(name)||0)+1);
        }
        const related=[...counts].sort(([a,x],[b,y])=>y-x || compare(a,b)).slice(0,6);
        if (related.length) {
          const bar = el(this.results,"div",null,"pdc-related pdc-controls");
          el(bar,"span","Tags relacionadas","pdc-muted");
          for (const [name,count] of related)
            this.tagMenu(button(bar,"#"+name+" · "+count,()=>this.goToTag(name)),name);
        }
      }
      const byType=this.plugin.settings.tagGrouping==="type";
      this.paginateGroups(groupEntries(paths.filter(matches).sort(comparePaths),byType),byType,
        (root,path)=>this.fileRow(root,path,"tag"));
      return;
    }
    const collections = this.plugin.collections || new Map();
    const collection = collections.get(this.collection);
    const folders = this.usesFolderLayout();
    if (collection) {
      this.breadcrumbs(this.results,collection);
      if (folders) {
        const children = [...collections.values()].filter(item=>item.parent===collection.id)
          .sort((a,b)=>compare(a.title,b.title));
        this.collectionFolders(this.results,children);
        el(this.results,"h3","Arquivos desta coleção");
      }
    } else if (folders) {
      this.breadcrumbs(this.results,null);
      const roots = [...collections.values()].filter(item=>!collections.has(item.parent))
        .sort((a,b)=>compare(a.title,b.title));
      if (roots.length) {
        el(this.results,"h3","Coleções");
        this.collectionFolders(this.results,roots);
      }
      const header = el(this.results,"div",null,"pdc-file-section pdc-controls");
      el(header,"h3",this.showAllInFolders?"Todos os arquivos":"Arquivos sem coleção");
      if (roots.length || this.showAllInFolders) {
        button(header,this.showAllInFolders?"Ver arquivos sem coleção":"Ver todos os arquivos",()=>{
          this.showAllInFolders=!this.showAllInFolders;this.page=0;this.update();
        });
      }
    }
    const assigned = folders && !collection && !this.showAllInFolders
      ? new Set([...collections.values()].flatMap(item=>item.entries)) : null;
    const paths = collection?.entries || [...byPath.keys()].filter(path=>{
      const inFolder = !this.folder || path.startsWith(this.folder+"/");
      const tag = this.subjectTag;
      return (!assigned || !assigned.has(path) && !isThemesIndex(path)) && inFolder
        && (!tag || [...(inventory.tagsByFile.get(path)||[])].some(key=>key===tag||key.startsWith(tag+"/")));
    });
    const byType = (collection?.grouping || this.allGrouping)==="type";
    const displayName=path=>collection?.labels?.[path] || titleOf(path);
    const grouped = groupEntries(paths.filter(path=>matches(path)||matches(displayName(path)))
      .sort((a,b)=>compare(displayName(a),displayName(b))||comparePaths(a,b)),byType);
    this.subjectTools(collection);
    this.paginateGroups(grouped,byType,(root,path)=>this.fileRow(root,path,"subject"));
  }
  renderExistingIndex() {
    const path = this.legacy;
    const file = this.app.vault.getAbstractFileByPath(path);
    this.indexTargets=new Set();
    this.indexHasPdf=false;
    this.waitingForIndex=true;
    if (!file) { el(this.results,"p","Este índice não está mais no cofre.","pdc-muted"); return; }
    const { metadataCache,workspace } = this.app;
    const cache = metadataCache.getFileCache(file);
    if (!cache) { el(this.results,"p","O Obsidian ainda está lendo este índice.","pdc-muted"); return; }
    this.waitingForIndex=false;
    const { root,sections } = indexFolders(cache.headings||[],cache.links||[]);
    const current = sections.get(this.legacySection) || root;
    const label = current.title || this.legacyLabel || (path===SUBJECT_HOME?"Assuntos":titleOf(path));
    const folderLayout = this.usesFolderLayout();
    const menu = this.indexMenuActions(path,this.legacySection);
    if (folderLayout || this.legacyTrail.length) {
      const trail = el(this.results,"nav",null,"pdc-breadcrumbs");
      trail.setAttribute("aria-label","Caminho dos assuntos");
      if (path!==SUBJECT_HOME && !this.legacyTrail.some(entry=>entry.path===SUBJECT_HOME))
        button(trail,"Assuntos",()=>this.showExistingIndex(SUBJECT_HOME));
      for (const [position,entry] of this.legacyTrail.entries()) {
        const caption = entry.label || (entry.path===SUBJECT_HOME?"Assuntos":titleOf(entry.path));
        if (trail.childElementCount) el(trail,"span","›");
        button(trail,caption,()=>this.showExistingIndex(entry.path,"back",entry.section,entry.label,this.legacyTrail.slice(0,position)));
      }
      if (trail.childElementCount) el(trail,"span","›");
      const crumb = el(trail,"span",label,"pdc-crumb-menu");
      crumb.tabIndex = 0;
      this.itemMenu(crumb,menu,crumb);
    } else {
      const heading = el(this.results,"h3",label);
      heading.tabIndex = 0;
      this.itemMenu(heading,menu,heading);
    }
    const query=fold(this.query?.trim()||"");
    const matches = text=>!query || fold(text).includes(query);
    const parent = {path,section:current.id,title:label};
    const folders = current.children.filter(section=>matches(section.title)).map(section=>{
      const folder = {path,section:section.id,title:section.title,folder:true};
      return {
        title:section.title,activate:()=>this.showExistingIndex(path,"linked",section.id,section.title),
        actions:[...this.indexMenuActions(path,section.id),...this.indexEditActions(parent,folder),
          ["Excluir pasta","trash-2",()=>this.confirmIndexFolderRemoval(parent,folder)]]
      };
    });
    const files = [];
    const ancestors = new Set([SUBJECT_HOME,path,...this.legacyTrail.map(entry=>entry.path)]);
    const seen = new Map();
    for (const link of current.links) {
      const ref = link.link;
      const source = ref.split("#",1)[0];
      const target = source?metadataCache.getFirstLinkpathDest(source,path):null;
      if(target){
        this.indexTargets.add(target.path);
        if(isPdf(target))this.indexHasPdf=true;
      }else if(source)this.waitingForIndex=true;
      if (target && ancestors.has(target.path) && !ref.includes("#")) continue;
      const name = link.displayText || (target?titleOf(target.path):ref);
      if (!matches(name) && !matches(target?.path || ref)) continue;
      const id = (target?.path || source)+ref.slice(source.length);
      if (seen.has(id)) { seen.get(id).push(link); continue; }
      const references=[link];
      seen.set(id,references);
      const remove=["Retirar do assunto","unlink",()=>this.removeIndexMembership(path,references,name)];
      if (target && !ref.includes("#") && this.plugin.isSubjectIndex(target)) {
        const folder = {path:target.path,references,title:name,folder:true};
        const actions = [...this.indexMenuActions(target.path),...this.indexEditActions(parent,folder),
          ["Retirar do assunto","unlink",()=>this.confirmIndexFolderRemoval(parent,folder)]];
        folders.push({ title:name,activate:()=>this.showExistingIndex(target.path,"linked","",name),actions });
      } else {
        files.push({ name,path:target?.path,ref,references,remove });
      }
    }
    if (folderLayout && path===SUBJECT_HOME && !this.legacySection && matches("Coleções e arquivos")) {
      folders.push({title:"Coleções e arquivos",activate:()=>this.chooseCollection("")});
    }
    if (folderLayout) this.collectionFolders(this.results,folders);
    else for (const folder of folders) {
      const parent=folder.actions?el(this.results,"div",null,"pdc-menu-row"):this.results;
      button(parent,folder.title,folder.activate,{cls:"pdc-nav-row"});
      if (folder.actions) this.itemMenu(parent,folder.actions,parent);
    }
    if (files.length) {
      el(this.results,"h4","Arquivos","pdc-group-heading");
      const grouping=this.plugin.settings.indexGrouping;
      const byType=grouping==="type";
      if (grouping==="name" || byType) files.sort((a,b)=>compare(a.name,b.name));
      const groups=groupEntries(files,byType,item=>item.path || item.ref.split("#",1)[0] || path);
      this.paginateGroups(groups,byType,(parent,item)=>{
        const row = el(parent,"div",null,"pdc-row");
        if (item.path || item.ref.startsWith("#")) {
          button(row,item.name,()=>this.plugin.report(workspace.openLinkText(item.ref,path,"tab")),{cls:"pdc-file"});
          if (item.path) el(row,"span",item.path,"pdc-path");
        } else {
          row.tabIndex = 0;
          el(row,"span",item.name);
          el(row,"span","Arquivo não localizado","pdc-path");
        }
        const actions = item.path?[["Salvar em assuntos","folder-plus",()=>this.saveTo([item.path])]]:[];
        if (item.path || item.ref.startsWith("#"))
          actions.push(...this.indexEditActions({path,section:current.id,title:label},{...item,title:item.name}));
        if (documentPath(item.path)) actions.push(...this.documentActions(item.path));
        actions.push(item.remove);
        if(item.path) this.noteTrashAction(actions,item.path);
        this.itemMenu(row,actions,row);
      });
    } else if (!folders.length) {
      el(this.results,"p","Nenhuma pasta ou arquivo nesta lista.","pdc-muted");
    }
  }
  paginateGroups(groups,showHeadings,show) {
    let last;
    const rows=groups.flatMap(([heading,entries])=>entries.map(entry=>({heading,entry})));
    this.paginated(rows,(root,{heading,entry})=>{
      if(showHeadings && last!==heading) {
        el(root,"h3",heading,"pdc-group-heading");
        last=heading;
      }
      show(root,entry);
    });
  }
  paginated(items,show) {
    const size = this.contentEl.ownerDocument.body.classList.contains("is-mobile")?40:60;
    const max = Math.max(0,Math.ceil(items.length/size)-1);
    this.page = Math.min(this.page,max);
    if (!items.length) el(this.results,"p","Nenhum item nesta lista.","pdc-muted");
    for(const item of items.slice(this.page*size,(this.page+1)*size)) show(this.results,item);
    if (max>0) {
      const nav = el(this.results,"div",null,"pdc-controls pdc-pager");
      button(nav,"Anterior",()=>{this.page--;this.update();}).disabled = this.page===0;
      el(nav,"span",(this.page+1)+" de "+(max+1));
      button(nav,"Próxima",()=>{this.page++;this.update();}).disabled = this.page===max;
    }
  }
  noteTrashAction(actions,path) {
    if(!/\.(md|mmd|mermaid)$/i.test(path) || isThemesIndex(path)) return;
    const {vault,metadataCache}=this.app;
    const file=vault.getAbstractFileByPath(path);
    if(!file || file.children) return;
    const meta=metadataCache.getFileCache(file)?.frontmatter;
    const kind=meta?.grafo_tipo;
    const label=kind==="fluxo"?"fluxograma":kind==="kanban"?"kanban":meta?.grafo?"caderno":"arquivo";
    actions.push(["Excluir "+label+" do cofre","trash-2",()=>{
      const grafo=this.app.plugins?.plugins?.grafo;
      if(meta?.grafo && grafo?.confirmTrash) {
        grafo.confirmTrash(file,()=>this.plugin.invalidate(true));
        return;
      }
      const modified=file.stat.mtime;
      new EditorModal(this.app,"Excluir arquivo do cofre?",form=>{
        el(form,"strong",path);
        el(form,"p","O arquivo inteiro será excluído conforme a configuração de exclusão do Obsidian. Os links para ele poderão ficar sem destino.");
        return ()=>file;
      },async()=>{
        if(vault.getAbstractFileByPath(path)!==file || file.stat.mtime!==modified)
          throw Error("O arquivo mudou. Confira e tente novamente.");
        await this.app.fileManager.trashFile(file);
        this.plugin.invalidate(true);
      },"Excluir do cofre").open();
    }]);
  }
  fileRow(parent,path,mode) {
    const row = el(parent,"div",null,"pdc-row");
    if (mode==="tag" && documentPath(path)) {
      button(row,titleOf(path),()=>this.revealFile(path),{cls:"pdc-file"});
      el(row,"span",path,"pdc-path");
      this.itemMenu(row,[[office.hasOfficePath(path)?"Abrir documento":"Abrir PDF","file-text",()=>this.revealFile(path)],...this.documentActions(path)],row);
      return;
    }
    const collection = mode==="subject"?this.plugin.collections?.get(this.collection):null;
    const name = collection?.labels?.[path] || titleOf(path);
    const check = el(row,"input");
    check.type = "checkbox";
    check.checked = this.selection.has(path);
    check.setAttribute("aria-label","Selecionar "+name);
    check.onchange = () => {
      if (check.checked) this.selection.add(path); else this.selection.delete(path);
      if (mode==="subject") this.subjectTools(this.plugin.collections?.get(this.collection));
    };
    button(row,name,()=>this.revealFile(path),{cls:"pdc-file"});
    el(row,"span",path,"pdc-path");
    if (mode==="subject") {
      const actions = [["Mover","arrow-right",()=>this.moveCollectionEntry(collection,path,name)],
        ["Salvar em assuntos","folder-plus",()=>this.saveTo([path])]];
      if (collection) actions.push(
        ["Renomear","pencil",()=>this.renameSubject(name,title=>this.plugin.editCollectionEntry(collection.id,path,{title}))],
        ["Retirar do assunto","unlink",()=>this.removeMembership(collection,[path])]
      );
      if (documentPath(path)) actions.push(...this.documentActions(path));
      this.noteTrashAction(actions,path);
      this.itemMenu(row,actions,row);
    } else {
      const actions = [["Adicionar tag","plus",()=>this.editTag([path])]];
      if (this.plugin.inventory().tagsByFile.get(path)?.size) {
        actions.push(["Mover","arrow-right",()=>this.manageTag("rename",[path])],
          ["Excluir tag desta nota","tag",()=>this.manageTag("delete",[path])]);
      }
      this.noteTrashAction(actions,path);
      this.itemMenu(row,actions,row);
    }
  }
  subjectTools(collection) {
    this.tools.replaceChildren();
    this.tools.hidden = !this.selection.size;
    if (!this.selection.size) return;
    el(this.tools,"span",this.selection.size+" selecionado(s)");
    button(this.tools,"Salvar em assuntos",()=>this.saveTo([...this.selection]),{cls:"mod-cta"});
    if (collection) {
      button(this.tools,"Retirar do assunto",()=>this.removeMembership(collection,[...this.selection]));
    }
  }
  suggestTags(form,input,known) {
    const suggestions = el(form,"div",null,"pdc-suggestions");
    input.oninput = () => {
      suggestions.replaceChildren();
      const query = fold(input.value.trim().replace(/^#/,""));
      if (!query) return;
      for (const tag of [...known.values()].filter(t=>fold(t).includes(query)).slice(0,7))
        button(suggestions,"#"+tag,()=>{input.value="#"+tag;input.focus();suggestions.replaceChildren();});
    };
  }
  documentActions(path) {
    if(office.hasOfficePath(path))return [["Gerenciar tags do arquivo","tags",()=>this.openDocumentTags(path)]];
    const actions=[["Adicionar tag","plus",()=>this.managePdfTag(path,"add")]];
    if (this.plugin.pdfFileTags(path).length) actions.push(
      ["Editar tag","pencil",()=>this.managePdfTag(path,"rename")],
      ["Remover tag","trash-2",()=>this.managePdfTag(path,"delete")]
    );
    return actions;
  }
  managePdfTag(path,mode) {
    const adding=mode==="add", removing=mode==="delete";
    const label=adding?"Adicionar tag":removing?"Remover tag":"Editar tag";
    const known=this.plugin.inventory().canonical;
    const options=optionsByTitle(this.plugin.pdfFileTags(path).map(tag=>[tag,"#"+tag]));
    const initial=options.find(([tag])=>tagKey(tag)===tagKey(this.activeTag || ""))?.[0] ?? options[0]?.[0];
    if (!adding && !initial) return;
    new EditorModal(this.app,label,form=>{
      el(form,"p",titleOf(path),"pdc-muted");
      const select=adding?null:selectField(form,"Tag do PDF",options,initial,value=>{
        if (input) input.value=value;
      });
      const input=removing?null:inputField(form,adding?"Tag":"Nova tag",adding?"":initial);
      if (input) {
        input.required=true;
        this.suggestTags(form,input,known);
      }
      return ()=>({from:select?.value || null,to:input?validTag(input.value):null});
    },async edit=>{
      if (edit.from===edit.to) return;
      const storage=await this.plugin.editPdfTag(path,edit);
      this.update();
      new Notice(storage==="catalog"?"Tags do PDF atualizadas no catálogo.":"Tags gravadas no PDF.");
    },label).open();
  }
  openDocumentTags(path,initial=""){
    this.plugin.report(this.plugin.documentTags(this.app.vault.getAbstractFileByPath(path),initial));
  }
  pickTagTarget(){
    const modal=new Modal(this.app);
    modal.onClose=()=>modal.contentEl.replaceChildren();
    const paths=this.plugin.inventory().files.filter(f=>documentPath(f.path)||f.extension==="md"&&!isThemesIndex(f.path))
      .map(f=>({path:f.path,title:titleOf(f.path),query:fold(f.path),type:f.extension.toUpperCase()}));
    modal.onOpen=()=>{
      modal.modalEl?.classList.add("pdc-modal");
      modal.titleEl.textContent="Adicionar tags";
      const form=el(modal.contentEl,"div",null,"pdc-form");
      const input=inputField(form,"Buscar arquivo");
      input.placeholder="Nome, pasta ou extensão";
      const filters=el(form,"div",null,"pdc-suggestions");
      const list=el(form,"div",null,"pdc-document-list");
      let type="";
      const show=()=>{
        const words=fold(input.value.trim()).split(/\s+/);
        list.replaceChildren();
        for(const entry of paths){
          if(type&&entry.type!==type||!words.every(w=>entry.query.includes(w)))continue;
          const item=button(list,entry.title,()=>{
            modal.close();
            if(documentPath(entry.path))this.openDocumentTags(entry.path,this.activeTag);
            else this.editTag([entry.path]);
          },{cls:"pdc-target"});
          el(item,"small",entry.path);
          if(list.childElementCount>=40)break;
        }
        if(!list.childElementCount)el(list,"p","Nenhum arquivo encontrado.","pdc-muted");
      };
      for(const [id,name] of [["","Todos"],["DOCX","Word"],["PPTX","PowerPoint"],["XLSX","Excel"],["PDF","PDF"],["MD","Notas"]]){
        const choice=button(filters,name,()=>{
          type=id;
          for(const b of filters.children)b.setAttribute("aria-pressed",String(b===choice));
          show();input.focus();
        });
        choice.setAttribute("aria-pressed",String(type===id));
      }
      input.oninput=show;
      input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)list.querySelector("button")?.click();};
      show();input.focus();
    };
    modal.open();
  }
  editTag(paths = [...this.selection]) {
    if (!paths.length)return this.pickTagTarget();
    const known = this.plugin.inventory().canonical;
    new EditorModal(this.app,"Adicionar tag",form=>{
      el(form,"p",paths.length+" nota(s) selecionada(s).","pdc-muted");
      const input = inputField(form,"Tag",this.activeTag ? "#"+this.activeTag : "");
      input.required = true;
      this.suggestTags(form,input,known);
      return ()=>input.value;
    },async value=>{
      const count = await this.plugin.changeTag(paths,value);
      this.selection.clear();
      this.update();
      new Notice(count ? "Tags atualizadas em "+count+" nota(s)." : "As notas já estão nesse estado.");
    }).open();
  }
  manageTag(mode,paths = null,tag = this.activeTag) {
    const rename=mode==="rename";
    const move=rename && !!paths;
    const title=move?"Mover nota para outra tag":rename?"Renomear tag no cofre":paths?"Excluir tag desta nota":"Excluir tag do cofre";
    const {canonical,tagsByFile,tags}=this.plugin.inventory();
    const current=canonical.get(tagKey(tag))||tag;
    const noteTags=paths && tagsByFile.get(paths[0]);
    if (paths && !noteTags?.size) { new Notice("Esta nota não tem tags."); return; }
    new EditorModal(this.app,title,form=>{
      if (paths) el(form,"p",titleOf(paths[0]),"pdc-muted");
      const options=paths?optionsByTitle([...noteTags].map(key=>[canonical.get(key)||key,"#"+(canonical.get(key)||key)])):[];
      const initial=options.find(([key])=>key===current) || options.find(([key])=>current && tagKey(key).startsWith(tagKey(current)+"/")) || options[0];
      const select=paths?selectField(form,move?"Tag de origem":"Tag da nota",options,initial[0],()=>{}):null;
      if (!select) el(form,"p","#"+current);
      const hasSubtags=!paths && [...tags.keys()].some(tag=>tagKey(tag).startsWith(tagKey(current)+"/"));
      const input=rename?inputField(form,move?"Tag de destino":"Novo caminho da tag",move?"":current):null;
      if (input) {
        input.required=true;
        if (move) this.suggestTags(form,input,canonical);
      }
      let include;
      if (hasSubtags && !rename) {
        const field=el(form,"label",null,"pdc-check-row");
        include=el(field,"input");
        include.type="checkbox";
        include.checked=true;
        include.disabled=!this.plugin.filesWithTag(current).size;
        el(field,"span","Excluir também as subtags");
      }
      const all=!!(rename && hasSubtags);
      const summary=el(form,"p",null,"pdc-muted");
      const updateSummary=()=>{
        if (paths) summary.textContent=move?"A tag de origem será substituída nesta nota. As outras tags e o caminho do arquivo serão preservados."
          :"A alteração vale apenas para esta nota, nas propriedades e no texto.";
        else {
          const count=this.plugin.filesWithTag(current,all||include?.checked).size;
          const scope=count===1?"1 arquivo":count+" arquivos";
          summary.textContent=(rename?"Renomeia em ":"Remove de ")+scope+"."+(all?" As subtags acompanham o novo caminho.":"");
        }
      };
      if (include) include.onchange=updateSummary;
      updateSummary();
      return ()=>[select?.value || current,input?.value ?? null,all || !!include?.checked];
    },async ([from,to,descendants],progress)=>{
      if (move && tagKey(from)===tagKey(validTag(to))) throw Error("Escolha uma tag de destino diferente da tag de origem.");
      const result=await this.plugin.rewriteTag(paths,from,to,descendants,progress);
      this.selection.clear();
      if (!paths && result.changed && !result.failures.length) {
        const keepFolder=!rename && !descendants && this.plugin.filesWithTag(from,true).size>0;
        const remap=keepFolder?value=>value:tagEdit(from,result.tag,descendants);
        const redirect=tag=>remap(tag) ?? from.split("/").slice(0,-1).join("/");
        this.tagRoutes.push(redirect);
        const active=redirect(this.activeTag);
        this.goToTag(active,false,false);
      } else this.update();
      if (result.failures.length) {
        const first=result.failures[0];
        new Notice(result.changed+" arquivo(s) atualizados. "+result.failures.length+" com erro. "+titleOf(first.path)+" · "+first.error,8500);
      } else new Notice(result.changed?result.changed+" arquivo(s) atualizados.":"Nenhuma ocorrência para alterar.");
    },move?"Mover":rename?"Renomear tag":"Excluir tag").open();
  }
  removeMembership(collection,paths) {
    const entries=new Set(paths);
    this.confirmRemoval("Retirar do assunto",
      entries.size+" arquivo(s) serão retirados de “"+collection.title+"”.",async()=>{
        await this.plugin.changeCollections([collection.id],record=>({...record,entries:record.entries.filter(path=>!entries.has(path))}));
        this.selection.clear();
        this.update();
      });
  }
  removeIndexMembership(path,references,name) {
    this.confirmRemoval("Retirar do assunto","Retirar “"+name+"” desta lista de assuntos?",()=>this.plugin.removeFromIndex(path,references,name));
  }
  renameSubject(name,apply) {
    new EditorModal(this.app,"Renomear",form=>{
      const input = inputField(form,"Nome em Assuntos",name);
      input.required = true;
      return ()=>cleanTitle(input.value);
    },async title=>{
      await apply(title);
      this.update();
    },"Renomear").open();
  }
  indexEditActions(parent,item) {
    const update = change=>item.section!==undefined
      ? this.plugin.editIndexSection(parent,item,change)
      : this.plugin.editIndexEntry(parent,item,change);
    return [
      ["Mover","arrow-right",()=>new EditorModal(this.app,"Mover em Assuntos",form=>{
        el(form,"p",item.title,"pdc-muted");
        return this.indexDestination(form,parent,item);
      },async destination=>{
        await update({destination});
        if (item.section!==undefined) this.showExistingIndex(destination.path);
        else this.update();
      },"Mover").open()],
      ["Renomear","pencil",()=>this.renameSubject(item.title,title=>update({title}))]
    ];
  }
  indexDestination(form,parent,item) {
    const linkedFolder = item.folder && item.section===undefined;
    const paths=[...this.plugin.inventory().byPath.keys()].filter(path=>isThemesIndex(path) || path===parent.path)
      .filter(path=>!linkedFolder || path!==item.path);
    const excluded=new Set();
    const visit=node=>{excluded.add(node.id);for(const child of node.children) visit(child);};
    if (item.section!==undefined) visit(this.plugin.indexSection(item.path,item.section).node);
    const choices=optionsByTitle(paths.map(path=>[path,titleOf(path)]));
    const indexes=selectField(form,"Assunto de destino",[["","Escolha um índice"],...choices],"",()=>updateSections());
    const sections=selectField(form,"Pasta no índice",[],"",()=>{});
    sections.disabled = true;
    const updateSections=()=>{
      sections.replaceChildren();
      sections.disabled = true;
      sections.setCustomValidity("");
      if (!indexes.value) return;
      try {
        const { node }=this.plugin.indexSection(indexes.value,"");
        const append=(branch,trail=[])=>{
          if (indexes.value===item.path && excluded.has(branch.id)) return;
          if (indexes.value!==parent.path || branch.id!==parent.section)
            el(sections,"option",trail.join(" › ")||"Raiz do índice").value=branch.id;
          for(const child of branch.children) append(child,[...trail,child.title]);
        };
        append(node);
        sections.disabled = !sections.options.length;
      } catch {
        sections.disabled = true;
      }
    };
    return ()=>{
      if (!indexes.value || sections.disabled) throw Error("Escolha um índice e uma pasta de destino disponíveis.");
      return {path:indexes.value,section:sections.value};
    };
  }
  folderRemovalDialog(title,count,parent,build,apply,detail = "") {
    new EditorModal(this.app,"Excluir pasta",form=>{
      el(form,"p","“"+title+"” contém "+count+(count===1?" arquivo ou referência.":" arquivos ou referências."));
      if (detail) el(form,"p",detail,"pdc-muted");
      const options=[["parent","Deixar na pasta mãe · "+parent],["move","Mover para outro assunto"]];
      const mode=selectField(form,"Destino dos arquivos",options,"parent",value=>{destination.hidden=value!=="move";});
      const destination=el(form,"div",null,"pdc-folder-destination");
      const read=build(destination);
      destination.hidden=true;
      return ()=>mode.value==="move"?read():null;
    },apply,"Excluir pasta").open();
  }
  confirmCollectionRemoval(record) {
    const collections=this.plugin.collections;
    const parent=collections.get(record.parent);
    const choices=this.collectionDestinations(record.id,parent?.id);
    this.folderRemovalDialog(record.title,record.entries.length,parent?.title || "Coleções e arquivos",form=>{
      const select=selectField(form,"Assunto de destino",[["","Escolha uma coleção"],...choices],"",()=>{});
      return ()=>{
        if (!select.value) throw Error("Escolha uma coleção de destino.");
        return select.value;
      };
    },async destination=>{
      await this.plugin.removeCollection(record.id,destination);
      this.chooseCollection(record.parent || "");
    },"As subcoleções vão para o mesmo destino. Os arquivos permanecem nas suas pastas do cofre.");
  }
  confirmIndexFolderRemoval(parent,folder) {
    let contents;
    try { contents=this.plugin.indexFolderContents(parent,folder); }
    catch (error) { new Notice(error.message); return; }
    this.folderRemovalDialog(folder.title,contents.entries.length,parent.title,
      form=>this.indexDestination(form,parent,folder),async destination=>{
      await this.plugin.removeIndexFolder(parent,folder,destination || parent);
      this.page=0;
      this.update();
    },"A exclusão altera os índices. Os arquivos permanecem nas suas pastas do cofre.");
  }
  confirmRemoval(title,message,remove) {
    new EditorModal(this.app,title,form=>{
      el(form,"p",message);
      return ()=>null;
    },remove,title).open();
  }
  picker(form,label,paths,initial = "") {
    const input = inputField(form,label);
    input.placeholder = "Filtrar por nome ou caminho";
    let value = initial;
    const chosen = el(form,"p",initial || "Selecione um arquivo.","pdc-muted");
    const list = el(form,"div",null,"pdc-picker");
    const show = ()=>{
      list.replaceChildren();
      const query = fold(input.value.trim());
      for (const path of paths.filter(p=>!query || fold(p).includes(query)).slice(0,30)) {
        const option = button(list,path,()=>{value=path;chosen.textContent=path;show();},{cls:"pdc-nav-row"});
        option.setAttribute("aria-pressed",String(path===value));
      }
    };
    input.oninput = show;
    show();
    return ()=>value;
  }
  chooseCollection(id) {
    return this.navigate({legacy:null,legacySection:"",legacyLabel:"",legacyTrail:[],collection:id});
  }
  pickExistingIndexFiles(path,section) {
    const file = this.plugin.inventory().byPath.get(path);
    if (!file) return;
    const headings = this.app.metadataCache.getFileCache(file)?.headings || [];
    new EditorModal(this.app,"Adicionar a "+titleOf(path),form=>{
      const options = [["","No fim do índice"],...headings.map((heading,i)=>[String(i),heading.heading])];
      const heading = selectField(form,"Título de destino",options,section,()=>{});
      const result = this.picker(form,"Arquivo",[...this.plugin.inventory().byPath.keys()].filter(target=>target!==path));
      return ()=>[heading.value,result()];
    },async ([heading,target])=>{
      if (!target) throw Error("Escolha um arquivo.");
      await this.plugin.addToExistingIndex(path,heading,[target]);
      this.update();
    },"Adicionar").open();
  }
  newCollection(parent = null) {
    new EditorModal(this.app,parent?"Nova subcoleção":"Nova coleção",form=>{
      const input = inputField(form,"Nome");
      input.required = true;
      return ()=>input.value;
    },async name=>this.chooseCollection(await this.plugin.createCollection(name,parent)),"Criar").open();
  }
  collectionDestinations(branch,exclude) {
    const map = this.plugin.collections;
    return optionsByTitle([...map.values()].filter(record=>{
        if (record.id===exclude) return false;
        const seen = new Set();
        while (record && !seen.has(record.id)) {
          if (record.id===branch) return false;
          seen.add(record.id);
          record=map.get(record.parent);
        }
        return true;
      }).map(record=>[record.id,this.collectionName(record)]));
  }
  moveCollection(collection) {
    new EditorModal(this.app,"Mover pasta",form=>{
      el(form,"p",collection.title,"pdc-muted");
      const choices=this.collectionDestinations(collection.id,collection.parent);
      if (collection.parent) choices.unshift(["","Coleções e arquivos"]);
      const select = selectField(form,"Coleção superior",[["choose","Escolha um destino"],...choices],"choose",()=>{});
      return ()=>{
        if (select.value==="choose") throw Error("Escolha um destino para a pasta.");
        return select.value || null;
      };
    },async parent=>{
      await this.plugin.editCollection(collection.id,undefined,parent);
      this.chooseCollection(collection.id);
    },"Mover").open();
  }
  moveCollectionEntry(collection,path,name) {
    new EditorModal(this.app,"Mover arquivo em Assuntos",form=>{
      el(form,"p",name,"pdc-muted");
      const choices=this.collectionDestinations(null,collection?.id);
      const select=selectField(form,"Coleção de destino",[["","Escolha um destino"],...choices],"",()=>{});
      return ()=>{
        if (!select.value) throw Error("Escolha uma coleção de destino.");
        return select.value;
      };
    },async destination=>{
      await this.plugin.editCollectionEntry(collection?.id,path,{destination});
      this.selection.delete(path);
      this.update();
    },"Mover").open();
  }
  collectionName(record) {
    const labels = [];
    const seen = new Set();
    while (record && !seen.has(record.id)) {
      seen.add(record.id);
      labels.unshift(record.title);
      record=this.plugin.collections.get(record.parent);
    }
    return labels.join(" › ");
  }
  seed() {
    new EditorModal(this.app,"Começar uma organização",form=>{
      const modes = [["folder","Estrutura das pastas"],["tag","Estrutura das tags"],["blank","Do zero"]];
      const mode = selectField(form,"Base",modes,"folder",()=>{});
      const title = inputField(form,"Nome da coleção principal");
      title.required = true;
      el(form,"p","Uma estrutura de pastas ou tags cria coleções virtuais com os arquivos atuais.","pdc-muted");
      return ()=>[mode.value,cleanTitle(title.value)];
    },async ([mode,title])=>this.chooseCollection(await this.plugin.seedCollections(mode,title)),"Criar estrutura").open();
  }
  saveTo(paths) {
    const options = optionsByTitle([...this.plugin.collections.values()].map(record=>[record.id,this.collectionName(record)]));
    if (!options.length) { new Notice("Crie uma coleção em Assuntos para guardar arquivos nela."); return; }
    new EditorModal(this.app,"Salvar em assuntos",form=>{
      el(form,"p",paths.length+" arquivo(s). Escolha uma ou mais coleções.");
      const selected = new Set();
      if (this.collection) selected.add(this.collection);
      const input = inputField(form,"Buscar coleção");
      const list = el(form,"div",null,"pdc-picker");
      const render = ()=>{
        list.replaceChildren();
        const query = fold(input.value.trim());
        for (const [id,name] of options.filter(([,label])=>!query || fold(label).includes(query)).slice(0,100)) {
          const row = el(list,"label",null,"pdc-check-row");
          const check = el(row,"input");
          check.type = "checkbox";
          check.checked = selected.has(id);
          check.onchange = ()=>check.checked?selected.add(id):selected.delete(id);
          el(row,"span",name);
        }
      };
      input.oninput = render;
      render();
      return ()=>[...selected];
    },async ids=>{
      if (!ids.length) throw Error("Escolha pelo menos uma coleção.");
      await this.plugin.changeCollections(ids,record=>({...record,entries:[...new Set([...record.entries,...paths])]}));
      this.selection.clear();
      this.update();
    }).open();
  }
}

module.exports = PanelPlugin;
module.exports.PanelView = PanelView;
