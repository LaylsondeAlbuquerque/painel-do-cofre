"use strict";

// Uma aresta por atribuição. Não inferir relações de títulos, pastas ou tags ancestrais.
const normalize=value=>value.normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("pt-BR");
function acceptsTag(name,mode) {
  if (mode!=="hide" && mode!=="only") return true;
  const index=/indice|index/.test(normalize(name));
  return mode==="only"?index:!index;
}
function tagNetwork(tags,search="",kind="all",focus="",indexMode="all") {
  const query=normalize(search.trim());
  const nodes=[],edges=[],files=new Map(),groups=[];
  const onlyTags=query.startsWith("#");
  const selected=focus&&acceptsTag(focus,indexMode)?tags.get(focus):null;
  for (const [name,paths] of tags) {
    if(!acceptsTag(name,indexMode))continue;
    const tagQuery=normalize("#"+name).includes(query);
    let tag;
    for (const path of paths) {
      const type=/\.pdf$/i.test(path)?"pdf":/\.(docx|pptx|xlsx)$/i.test(path)?"office":"md";
      if (kind!=="all"&&type!==kind || selected&&!selected.has(path)) continue;
      if (!tagQuery && (onlyTags||!normalize(path).includes(query))) continue;
      if (!tag) {
        tag={name,label:"#"+name,type:"tag",links:[]};
        groups.push(tag);
      }
      let file=files.get(path);
      if (!file) {
        file={name:path,label:path.split("/").at(-1).replace(/\.md$/i,""),type,links:[],r:4};
        files.set(path,file);
      }
      tag.links.push(file);
      file.links.push(tag);
      edges.push([tag,file]);
    }
  }
  groups.sort((a,b)=>b.links.length-a.links.length);
  nodes.push(...groups,...files.values());
  return {nodes,groups,edges,files};
}

// A tag remains a spring junction even in file-only mode. A shared tag with
// 260 notes costs 260 springs, rather than 33,670 pairwise springs per step.
const angle=2.399963229728653;
function bounds(nodes) {
  if(!nodes.length) return {x1:-1,y1:-1,x2:1,y2:1};
  let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
  for(const n of nodes) {
    x1=Math.min(x1,n.x-n.r);y1=Math.min(y1,n.y-n.r);
    x2=Math.max(x2,n.x+n.r);y2=Math.max(y2,n.y+n.r);
  }
  return {x1,y1,x2,y2};
}
function layoutGraph(graph,focus="") {
  const {nodes,groups,files}=graph;
  const spread=Math.sqrt(nodes.length/Math.max(1,groups.length))*15;
  for(const [i,t] of groups.entries()){
    const r=t.name===focus?0:Math.sqrt(i+.35)*spread;
    t.r=5.5+Math.min(17,Math.sqrt(t.links.length)*1.2);
    t.x=Math.cos(i*angle)*r;
    t.y=Math.sin(i*angle)*r;
  }
  let i=0;
  for(const n of files.values()){
    let x=0,y=0,total=0;
    for(const t of n.links){
      const weight=t.name===focus?20:1/Math.sqrt(t.links.length);
      total+=weight;x+=t.x*weight;y+=t.y*weight;
    }
    const radius=27+Math.sqrt(n.links[0].links.length)*7*(.3+(i*.618034)%1);
    n.x=x/total+Math.cos(i*angle)*radius;
    n.y=y/total+Math.sin(i*angle)*radius;
    n.r=3.7+Math.min(6,Math.sqrt(n.links.length)*1.15);
    i++;
  }
  for(const [index,n] of nodes.entries()){
    n.index=index;
    n.fromX=n.x;n.fromY=n.y;
    n.vx=n.vy=0;
    n.weight=1/Math.max(1,n.links.length);
  }
  return graph;
}

// Barnes-Hut approximation. Only close neighbors need exact repulsion.
function tree(nodes,x,y,size,depth=0) {
  let sx=0,sy=0;
  const parts=[[],[],[],[]],half=size/2;
  const leaf=nodes.length<=5 || depth>=16;
  for(const p of nodes){
    sx+=p.x;sy+=p.y;
    if(!leaf) parts[(p.x>x+half?1:0)+(p.y>y+half?2:0)].push(p);
  }
  const box={x:sx/nodes.length,y:sy/nodes.length,count:nodes.length,
    size2:size*size,children:null,points:leaf?nodes:null};
  if(!leaf){
    box.children=[];
    for(let i=0;i<4;i++) if(parts[i].length)
      box.children.push(tree(parts[i],x+(i%2)*half,y+(i>>1)*half,half,depth+1));
  }
  return box;
}
function repel(p,box,charge) {
  const x=p.x-box.x,y=p.y-box.y,d2=x*x+y*y;
  if(d2>box.size2*1.7 && d2>1600){
    const k=charge*box.count/d2;
    p.vx+=x*k;p.vy+=y*k;
  } else if(box.children){
    for(const child of box.children) repel(p,child,charge);
  } else for(const b of box.points) {
    if(p===b)continue;
    let dx=p.x-b.x,dy=p.y-b.y;
    if(!dx&&!dy){dx=p.index<b.index?-.1:.1;dy=dx;}
    const dist2=dx*dx+dy*dy;
    let f=charge/(dist2+8);
    const gap=b.r+p.r+3.5;
    if(dist2<gap*gap) f+=.24*(gap/Math.sqrt(dist2)-1);
    p.vx+=dx*f;p.vy+=dy*f;
  }
}
function stepGraph(graph,heat,held=null) {
  const {nodes,edges}=graph;
  if(!nodes.length)return;
  const box=bounds(nodes);
  const root=tree(nodes,box.x1,box.y1,Math.max(box.x2-box.x1,box.y2-box.y1));
  const charge=heat*3.8;
  for(const n of nodes){
    repel(n,root,charge);
    n.vx-=n.x*.006*heat;n.vy-=n.y*.006*heat;
  }
  for(const [a,b] of edges) {
    const dx=b.x-a.x,dy=b.y-a.y,dist=Math.sqrt(dx*dx+dy*dy)||.01;
    const rest=40+6*Math.sqrt(a.links.length);
    const k=.105*heat*(dist-rest)/dist;
    const ka=k*a.weight,kb=k*b.weight;
    a.vx+=dx*ka;a.vy+=dy*ka;
    b.vx-=dx*kb;b.vy-=dy*kb;
  }
  for(const n of nodes){
    if(n===held){n.vx=n.vy=0;continue;}
    n.vx=Math.max(-22,Math.min(22,n.vx*.74));
    n.vy=Math.max(-22,Math.min(22,n.vy*.74));
    n.x+=n.vx;n.y+=n.vy;
  }
}

// Build every undirected pair once. Springs still use the compact tag graph.
function fileEdges(groups) {
  const edges=[],seen=new Set();
  let stride=1;
  for(const t of groups)for(const n of t.links)stride=Math.max(stride,n.index+1);
  for(const tag of groups){
    const members=tag.links;
    for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){
      const a=members[i],b=members[j];
      const key=Math.min(a.index,b.index)*stride+Math.max(a.index,b.index);
      if(seen.has(key))continue;
      seen.add(key);
      edges.push([a,b]);
    }
  }
  return edges;
}

// The same pair list is used with either renderer. With WebGL only the point
// positions change per frame, even if a tag connects thousands of pairs.
class LineLayer {
  constructor(canvas) {
    this.host=canvas;
    this.create();
  }
  create(){
    const canvas=this.el=this.host.ownerDocument.createElement("canvas");
    canvas.className="pdc-net-lines";
    canvas.setAttribute("aria-hidden","true");
    this.host.before(canvas);
  }
  initGPU(){
    if(this.tried)return;
    this.tried=true;
    if(this.ctx){
      this.el.remove();
      this.create();
      this.ctx=null;
    }
    const gl=this.el.getContext("webgl2",{alpha:true,antialias:true,depth:false,stencil:false,failIfMajorPerformanceCaveat:true});
    if(!gl)return;
    try{
      this.gl=gl;
      const program=gl.createProgram();
      for(const [type,source] of [
        [gl.VERTEX_SHADER,"#version 300 es\nlayout(location=0) in vec2 point;void main(){gl_Position=vec4(point,0.,1.);}"],
        [gl.FRAGMENT_SHADER,"#version 300 es\nprecision mediump float;uniform vec3 color;out vec4 lineColor;void main(){lineColor=vec4(color,1.);}"]
      ]){
        const shader=gl.createShader(type);
        gl.shaderSource(shader,source);
        gl.compileShader(shader);
        gl.attachShader(program,shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("WebGL");
      gl.useProgram(program);
      this.color=gl.getUniformLocation(program,"color");
      gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
      this.el.onwebglcontextlost=()=>{
        this.gl=null;
        this.el.remove();
        this.create();
        this.indexed=null;
        if(this.last)this.draw(this.last);
      };
    }catch{
      this.release();
      this.create();
    }
  }
  release(){
    this.el.onwebglcontextlost=null;
    this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
    this.el.remove();
    this.gl=this.ctx=this.indexed=this.last=null;
  }
  draw(view){
    const {canvas,width:w,height:h,lines,graph,shown}=view;
    if(lines.length>800)this.initGPU();
    const layer=this.el;
    if(layer.width!==canvas.width||layer.height!==canvas.height){
      layer.width=canvas.width;
      layer.height=canvas.height;
    }
    this.last=view;
    const dark=canvas.ownerDocument.body.classList.contains("theme-dark");
    const gl=this.gl;
    if(gl){
      if(this.indexed!==lines){
        const indices=new Uint32Array(lines.length*2);
        for(let i=0;i<lines.length;i++){
          indices[2*i]=lines[i][0].index;
          indices[2*i+1]=lines[i][1].index;
        }
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
        this.xy=new Float32Array(graph.nodes.length*2);
        this.indexed=lines;
      }
      for(const n of shown){
        this.xy[2*n.index]=n.px*2/w-1;
        this.xy[2*n.index+1]=1-n.py*2/h;
      }
      gl.viewport(0,0,layer.width,layer.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform3f(this.color,...(dark?[.81,.82,.91]:[.18,.22,.32]));
      gl.bufferData(gl.ARRAY_BUFFER,this.xy,gl.STREAM_DRAW);
      gl.drawElements(gl.LINES,2*lines.length,gl.UNSIGNED_INT,0);
    }else{
      const c=this.ctx??=layer.getContext("2d");
      c.setTransform(layer.width/w,0,0,layer.height/h,0,0);
      c.clearRect(0,0,w,h);
      c.strokeStyle=dark?"#cdd2e8":"#323a50";
      // Keep Canvas2D in the thin-line rasterizer even on high-DPI screens.
      c.lineWidth=Math.min(.95,w/layer.width);
      c.beginPath();
      for(let i=0;i<lines.length;i++){
        const a=lines[i][0],b=lines[i][1];
        if(a.px<0&&b.px<0||a.py<0&&b.py<0||a.px>w&&b.px>w||a.py>h&&b.py>h)continue;
        c.moveTo(a.px,a.py);c.lineTo(b.px,b.py);
      }
      c.stroke();
    }
  }
}

class TagGraph {
  constructor(view,inventory,el,button) {
    this.view=view;
    this.tags=inventory.tags;
    this.kind=view.graphKind||"all";
    this.indexMode=view.plugin.settings.graphIndexMode||"all";
    this.focus=this.tags.has(view.graphFocus)?view.graphFocus:"";
    this.points=new Map();
    const host=view.results;
    this.win=host.ownerDocument.defaultView;
    this.direct=!!view.graphDirect;
    this.reduceMotion=this.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    host.classList.add("pdc-network");
    const bar=el(host,"div",null,"pdc-netbar");
    this.filters=[];
    for (const [value,label] of [["all","Todos"],["md","Notas"],["pdf","PDFs"],["office","Office"]]) {
      const b=button(bar,label,()=>{
        this.kind=this.view.graphKind=value;
        this.rebuild();
      });
      this.filters.push([value,b]);
    }
    const indexes=el(bar,"select",null,"pdc-index-filter");
    indexes.setAttribute("aria-label","Filtrar tags de índice");
    indexes.title="Tags com índice, indice ou index";
    for(const [value,label] of [["all","Todas as tags"],["hide","Ocultar índices"],["only","Só índices"]])
      el(indexes,"option",label).value=value;
    indexes.value=this.indexMode;
    const highlightFilter=()=>indexes.classList.toggle("is-filtered",indexes.value!==""&&indexes.value!=="all");
    highlightFilter();
    indexes.onchange=()=>{
      highlightFilter();
      this.indexMode=view.plugin.settings.graphIndexMode=indexes.value;
      this.rebuild();
      view.plugin.report(view.plugin.saveData(view.plugin.settings));
    };
    this.count=el(bar,"span",null,"pdc-net-count");
    this.count.setAttribute("aria-live","polite");
    const stage=el(host,"div",null,"pdc-stage");
    this.canvas=el(stage,"canvas");
    this.canvas.tabIndex=0;
    this.canvas.setAttribute("aria-label","Grafo de tags");
    this.canvas.setAttribute("aria-description","Arraste um ponto ou o fundo. Segure o dedo sobre um ponto ou use Ctrl com o mouse para destacar conexões. Setas movem a vista. Mais e menos ajustam o zoom. Enter abre e Esc retorna.");
    this.ctx=this.canvas.getContext("2d");
    this.lineLayer=new LineLayer(this.canvas);
    this.hint=el(stage,"div",null,"pdc-net-label");
    this.hint.hidden=true;
    const nav=el(stage,"div",null,"pdc-net-tools");
    this.mode=button(nav,"Linhas diretas entre arquivos",()=>{
      this.clearHold();
      this.points.clear();
      this.start=null;
      this.direct=this.view.graphDirect=!this.direct;
      this.hover=this.drag=null;
      this.showMode();
      this.paint();
    },{icon:"waypoints"});
    button(nav,"Ampliar",()=>this.zoom(1.35),{icon:"plus"});
    button(nav,"Reduzir",()=>this.zoom(1/1.35),{icon:"minus"});
    button(nav,"Enquadrar grafo",()=>this.fit(),{icon:"maximize"});
    const foot=el(host,"div",null,"pdc-net-foot");
    this.legend={};
    for(const [type,name] of [["tag","Tag"],["md","Nota"],["pdf","PDF"],["office","Office"]])
      this.legend[type]=el(foot,"span",name,"pdc-net-"+type);
    this.focusBar=el(foot,"div",null,"pdc-net-focus");
    this.reset=button(this.focusBar,"Mostrar todas as tags",()=>this.selectTag(""),{icon:"arrow-left"});
    this.jump=button(this.focusBar,"Ir para a tag",()=>view.navigate({tab:"tags",activeTag:this.focus}));
    this.empty=el(stage,"div","Nenhum arquivo com essas tags.","pdc-net-empty");
    this.observe=new this.win.ResizeObserver(()=>{
      if(this.canvas.clientWidth!==this.width || this.canvas.clientHeight!==this.height) this.fit();
    });
    this.observe.observe(stage);
    this.events();
    this.rebuild();
  }
  matches(tags) {
    if (tags.size!==this.tags.size) return false;
    for (const [key,paths] of tags) {
      const old=this.tags.get(key);
      if (!old || old.size!==paths.size) return false;
      for(const path of paths) if(!old.has(path))return false;
    }
    return true;
  }
  destroy(){
    this.closed=true;
    this.clearHold();
    this.eventsAbort.abort();
    this.lineLayer.release();
    this.observe.disconnect();
    this.win.cancelAnimationFrame(this.frame);
    this.win.clearTimeout(this.timer);
    this.points.clear();
  }
  showMode(){
    this.dirtyLines=true;
    this.mode.setAttribute("aria-pressed",String(this.direct));
    this.mode.title=this.direct?"Mostrar os pontos das tags":"Linhas diretas entre arquivos";
    this.legend.tag.hidden=this.direct;
    this.shown=this.direct?[...this.graph.files.values()]:this.graph.nodes;
    if(this.direct && !this.graph.directEdges)this.graph.directEdges=fileEdges(this.graph.groups);
    this.lines=this.direct?this.graph.directEdges:this.graph.edges;
  }
  search() {
    this.focus=this.view.graphFocus="";
    this.win.clearTimeout(this.timer);
    this.timer=this.win.setTimeout(()=>this.rebuild(),100);
  }
  selectTag(tag) {
    this.focus=this.view.graphFocus=tag;
    this.view.query="";
    this.view.contentEl.querySelector(".pdc-search").value="";
    this.rebuild();
  }
  rebuild() {
    this.clearHold();
    this.win.clearTimeout(this.timer);
    this.hover=this.drag=this.start=this.target=null;
    this.hintNode=this.nearNode=this.near=null;
    this.clock=0;this.mix=1;this.lastFrame=0;
    this.points.clear();
    this.hint.hidden=true;
    if(!acceptsTag(this.focus,this.indexMode))this.focus=this.view.graphFocus="";
    this.graph=layoutGraph(tagNetwork(this.tags,this.view.query,this.kind,this.focus,this.indexMode),this.focus);
    this.showMode();
    this.heat=this.graph.nodes.length?1:0;
    const {files,groups}=this.graph;
    this.count.textContent=files.size+" arquivo"+(files.size===1?"":"s")+" · "+groups.length+" tag"+(groups.length===1?"":"s");
    this.empty.hidden=files.size>0;
    this.focusBar.hidden=!this.focus;
    this.jump.textContent="#"+this.focus;
    this.jump.title="Abrir #"+this.focus+" na aba Tags";
    for(const [value,b] of this.filters) b.setAttribute("aria-pressed",String(value===this.kind));
    this.fit();
  }
  fit(){
    if (this.closed||!this.graph) return;
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h) return;
    const dpr=Math.min(2,this.win.devicePixelRatio||1,Math.sqrt(6500000/(w*h)));
    this.width=w;this.height=h;
    this.dirtyLines=true;
    this.canvas.width=Math.round(w*dpr);
    this.canvas.height=Math.round(h*dpr);
    this.ctx.setTransform(dpr,0,0,dpr,0,0);
    this.target=null;
    this.auto=true;
    this.enclose(1);
    // A hidden Electron window can suspend animation frames after clearing the canvas.
    this.win.cancelAnimationFrame(this.frame);
    this.frame=0;
    this.paint();
    if(this.heat>0)this.request();
  }
  enclose(rate){
    const {width:w,height:h}=this;
    const {x1,x2,y1,y2}=bounds(this.shown);
    this.base=Math.max(.004,Math.min(2,(w-66)/Math.max(40,x2-x1),(h-54)/Math.max(40,y2-y1)));
    const cx=(w-(x1+x2)*this.base)/2,cy=(h-(y1+y2)*this.base)/2;
    this.z=this.base*rate+(this.z||0)*(1-rate);
    this.x=cx*rate+(this.x||0)*(1-rate);
    this.y=cy*rate+(this.y||0)*(1-rate);
  }
  zoom(factor,x=this.width/2,y=this.height/2){
    if (!this.z) return;
    this.auto=false;
    const z=Math.max(this.base*.3,Math.min(9,this.z*factor));
    this.x=x-(x-this.x)*z/this.z;
    this.y=y-(y-this.y)*z/this.z;
    this.z=z;
    this.request();
  }
  request() {
    if(this.frame || this.closed)return;
    this.frame=this.win.requestAnimationFrame(now=>{
      this.frame=0;
      if(this.closed||!this.canvas.clientWidth)return;
      const dt=Math.min(40,Math.max(1,now-(this.lastFrame||now-16.67)));
      this.lastFrame=now;
      const held=this.drag?.node;
      if(this.heat>0 && this.graph.nodes.length && (!this.start || held)){
        // Interpolate between solver steps so high-refresh screens don't
        // have to rebuild a complete quadtree on every display frame.
        const interval=this.graph.nodes.length>750?1000/40:1000/60;
        this.clock+=dt;
        if(this.clock>=interval){
          this.clock%=interval;
          for(const n of this.graph.nodes){n.fromX=n.x;n.fromY=n.y;}
          stepGraph(this.graph,this.heat,held);
          this.heat*=Math.pow(this.reduceMotion ? .91 : .96,interval/16.67);
          if(this.heat<.013)this.heat=0;
        }
        this.mix=this.heat?this.clock/interval:1;
        if(this.auto)this.enclose(this.heat?1-Math.exp(-dt/170):1);
        if(this.heat)this.request();
      }
      if(this.target){
        const {x,y,z}=this.target;
        const next=this.z+(z-this.z)*(1-Math.exp(-dt/52));
        const end=Math.abs(z-next)<.001;
        this.zoom((end?z:next)/this.z,x,y);
        if(end)this.target=null;
      }
      this.paint();
    });
  }
  clearHold(){
    this.win.clearTimeout(this.holdTimer);
    this.holdTimer=null;
    this.heldNode=null;
  }
  scheduleHold(start,id){
    this.holdTimer=this.win.setTimeout(()=>{
      this.holdTimer=null;
      if(this.closed||start!==this.start||this.points.size!==1||!this.points.has(id))return;
      this.heldNode=this.hover=start.node;
      this.request();
    },450);
  }
  get spotlight(){
    if(this.heldNode)return this.heldNode;
    return this.ctrl&&this.pointerOver&&!this.drag&&!this.points.size?this.hover:null;
  }
  paint(){
    const {ctx:c,width:w,height:h,shown:nodes,hover}=this;
    if(!w||!h)return;
    const selected=this.spotlight;
    const style=this.win.getComputedStyle(this.canvas);
    const colors={};
    for(const type in this.legend) colors[type]=this.win.getComputedStyle(this.legend[type]).getPropertyValue("--dot").trim();
    const ink=style.color;
    c.clearRect(0,0,w,h);
    const scale=Math.pow(this.z,.78);
    const mix=this.mix;
    for(const n of nodes) {
      n.px=(n.fromX+(n.x-n.fromX)*mix)*this.z+this.x;
      n.py=(n.fromY+(n.y-n.fromY)*mix)*this.z+this.y;
      n.size=Math.max(n.type==="tag"?3:1.45,Math.min(20,n.r*scale));
    }
    const layer=this.lineLayer;
    if(this.heat || this.drag || this.dirtyLines || layer.x!==this.x || layer.y!==this.y || layer.z!==this.z){
      layer.draw(this);
      layer.x=this.x;layer.y=this.y;layer.z=this.z;
      this.dirtyLines=!!this.heat;
    }
    const opacity=selected?".075":this.lines.length>10000?".24":".36";
    if(layer.opacity!==opacity || !layer.el.style.opacity)layer.el.style.opacity=layer.opacity=opacity;
    if(selected){
      c.strokeStyle=colors[selected.type];c.globalAlpha=.73;c.lineWidth=1.35;
      c.beginPath();
      const neighbors=this.direct?this.related(selected):selected.links;
      for(const b of neighbors){c.moveTo(selected.px,selected.py);c.lineTo(b.px,b.py);}
      c.stroke();
    }
    c.globalAlpha=selected ? .15 : 1;
    for(let i=nodes.length-1;i>=0;i--){
      const n=nodes[i],x=n.px,y=n.py;
      if(x< -24||y< -24||x>w+24||y>h+24)continue;
      c.fillStyle=colors[n.type];
      c.beginPath();c.arc(x,y,n.size,0,Math.PI*2);c.fill();
    }
    c.globalAlpha=1;
    if(selected){
      c.fillStyle=colors[selected.type];
      c.beginPath();c.arc(selected.px,selected.py,selected.size+2,0,Math.PI*2);c.fill();
    }
    const ring=selected||(!this.direct&&this.focus&&this.graph.groups.find(t=>t.name===this.focus));
    if(ring){
      c.strokeStyle=ink;c.lineWidth=1.5;c.beginPath();c.arc(ring.px,ring.py,ring.size+4,0,Math.PI*2);c.stroke();
    }
    const placed=[];
    c.font="500 12px "+style.fontFamily;
    c.fillStyle=ink;
    c.strokeStyle=this.win.getComputedStyle(this.canvas.parentElement).backgroundColor;
    c.lineWidth=4;c.lineJoin="round";c.textBaseline="middle";
    c.globalAlpha=selected?0:nodes.length<65?1:Math.max(0,Math.min(1,(this.z-.42)*1.6));
    const max=Math.min(120,Math.max(6,Math.round(w*h/13000)));
    if(c.globalAlpha>0)for(const n of nodes){
      if(placed.length>=max)break;
      const x=n.px+n.size+5,y=n.py;
      if(x<0||x>w-30||y<9||y>h-9)continue;
      n.short??=n.label.length>35?n.label.slice(0,33)+"…":n.label;
      const end=x+(n.labelWidth??=c.measureText(n.short).width);
      if(end>w-3 || placed.some(r=>Math.abs(y-r.y)<18&&x<r.end+8&&end+8>r.x))continue;
      placed.push({x,y,end});c.strokeText(n.short,x,y);c.fillText(n.short,x,y);
    }
    this.hint.hidden=!hover;
    if(hover){
      if(this.hintNode!==hover){
        this.hintNode=hover;
        const total=hover.type==="tag"?hover.links.length:this.related(hover).size;
        this.hint.textContent=hover.type==="tag"?hover.label+" · "+total+(total===1?" arquivo":" arquivos"):
          hover.name+" · "+total+(total===1?" relacionado":" relacionados")+"\n"+
          hover.links.slice(0,5).map(t=>t.label).join("  ")+(hover.links.length>5?" …":"");
        this.hintWidth=this.hint.offsetWidth;
        this.hintHeight=this.hint.offsetHeight;
      }
      const left=Math.max(5,Math.min(w-this.hintWidth-5,hover.px+12));
      const top=hover.py>this.hintHeight+22?hover.py-this.hintHeight-16:hover.py+18;
      this.hint.style.transform="translate("+left+"px,"+top+"px)";
    }
  }
  related(n) {
    if(this.nearNode!==n){
      this.nearNode=n;
      this.near=new Set();
      for(const tag of n.links)for(const file of tag.links)if(file!==n)this.near.add(file);
    }
    return this.near;
  }
  hit(x,y,touch) {
    let best,dist=Infinity;
    for(const n of this.shown) {
      const r=Math.hypot(x-n.px,y-n.py);
      if (r<=Math.max(n.size+3,touch?14:6)&&r<dist) {dist=r;best=n;}
    }
    return best;
  }
  activate(n,newTab=false) {
    if(!n)return;
    if(n.type==="tag")this.selectTag(this.focus===n.name?"":n.name);
    else this.view.openGraphFile(n.name,newTab);
  }
  events() {
    const c=this.canvas,points=this.points;
    this.eventsAbort=new this.win.AbortController();
    const options={signal:this.eventsAbort.signal,capture:true};
    const control=down=>{
      if(this.ctrl===down)return;
      this.ctrl=down;
      if(this.hover)this.request();
    };
    const cancel=()=>{
      this.clearHold();
      this.ctrl=this.pointerOver=false;
      points.clear();
      this.hover=this.drag=this.start=null;
      c.style.cursor="grab";
      this.request();
    };
    this.win.addEventListener("keydown",e=>{if(e.key==="Control")control(true);},options);
    this.win.addEventListener("keyup",e=>{if(e.key==="Control")control(false);},options);
    this.win.addEventListener("blur",cancel,options);
    c.ownerDocument.addEventListener("visibilitychange",()=>{if(c.ownerDocument.hidden)cancel();},options);
    const coord=e=>{const b=c.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top};};
    const resolve=e=>{const p=coord(e);return this.hit(p.x,p.y,e.pointerType==="touch");};
    c.onwheel=e=>{
      e.preventDefault();e.stopPropagation();
      if(points.size)return;
      if(!e.ctrlKey&&!e.metaKey){
        const unit=e.deltaMode===1?16:e.deltaMode===2?this.height:1;
        this.auto=false;
        this.target=this.hover=null;
        this.x-=e.deltaX*unit;this.y-=e.deltaY*unit;
        c.style.cursor="grab";
        this.request();
        return;
      }
      const {x,y}=coord(e);
      const factor=Math.exp(Math.max(-.4,Math.min(.4,-e.deltaY*(e.deltaMode ? .055 : .01))));
      if(this.reduceMotion)return this.zoom(factor,x,y);
      this.auto=false;
      this.target={x,y,z:Math.max(this.base*.3,Math.min(9,(this.target?.z||this.z)*factor))};
      this.request();
    };
    c.oncontextmenu=e=>{
      e.preventDefault();
      if(e.pointerType==="touch" || e.sourceCapabilities?.firesTouchEvents || this.holdTimer || this.heldNode ||
          (e.pointerType!=="mouse" && this.win.performance.now()<this.suppressMenuUntil)){
        e.stopPropagation();
        return;
      }
      const n=resolve(e);
      if(n){
        this.start=this.drag=null;
        this.hover=n;
        this.view.graphMenu(e,n);
        this.request();
      }
    };
    c.onpointerdown=e=>{
      if(e.button!==0 && e.button!==1)return;
      e.preventDefault();
      this.clearHold();
      this.pointerOver=e.pointerType!=="touch";
      if(!this.pointerOver)this.suppressMenuUntil=this.win.performance.now()+1100;
      c.focus({preventScroll:true});
      c.setPointerCapture(e.pointerId);
      this.target=null;
      const p=coord(e);
      points.set(e.pointerId,p);
      const node=resolve(e);
      this.start=points.size===1?{...p,node}:null;
      this.drag=null;
      this.hover=this.pointerOver?this.start?.node:null;
      if(!this.pointerOver&&this.start?.node)this.scheduleHold(this.start,e.pointerId);
      this.request();
    };
    c.onpointermove=e=>{
      this.pointerOver=e.pointerType!=="touch";
      control(!!e.ctrlKey);
      const p=coord(e),prev=points.get(e.pointerId);
      if(!prev) {
        if(points.size||e.pointerType==="touch")return;
        const hit=this.hit(p.x,p.y,false);
        if(this.hover!==hit){
          this.hover=hit;
          c.style.cursor=hit?"pointer":"grab";
          this.request();
        }
        return;
      }
      if(this.heldNode){
        points.set(e.pointerId,p);
        return;
      }
      if(this.start){
        if(Math.hypot(p.x-this.start.x,p.y-this.start.y)<(e.pointerType==="touch"?7:4))return;
        this.clearHold();
        this.drag=this.start;
        this.start=null;
      }
      this.auto=false;
      const other=[...points.values()].find(v=>v!==prev);
      if(other){
        const distance=Math.hypot(prev.x-other.x,prev.y-other.y);
        if(distance>6)this.zoom(Math.hypot(p.x-other.x,p.y-other.y)/distance,other.x,other.y);
      } else if(this.drag?.node) {
        const node=this.drag.node;
        node.fromX=node.x=(p.x-this.x)/this.z;
        node.fromY=node.y=(p.y-this.y)/this.z;
        node.vx=node.vy=0;
        this.heat=Math.max(this.heat,.68);
      } else {
        this.x+=p.x-prev.x;this.y+=p.y-prev.y;
      }
      c.style.cursor="grabbing";
      points.set(e.pointerId,p);
      this.request();
    };
    c.onpointerleave=()=>{this.pointerOver=false;if(!points.size){this.hover=null;this.request();}};
    c.onpointercancel=c.onlostpointercapture=e=>{
      if(points.delete(e.pointerId)){
        this.clearHold();
        this.hover=this.start=this.drag=null;
        c.style.cursor="grab";
        this.request();
      }
    };
    c.onpointerup=e=>{
      if(!points.delete(e.pointerId))return;
      const p=coord(e),start=this.heldNode?null:this.start;
      if(this.heldNode)this.suppressMenuUntil=this.win.performance.now()+650;
      this.clearHold();
      if(this.drag?.node)this.heat=Math.max(this.heat,.48);
      this.start=this.drag=null;
      this.hover=e.pointerType==="touch"?null:this.hit(p.x,p.y,false);
      c.style.cursor=this.hover?"pointer":"grab";
      this.request();
      if(start && Math.hypot(p.x-start.x,p.y-start.y)<8) this.activate(start.node,e.ctrlKey||e.metaKey||e.button===1);
    };
    c.onkeydown=e=>{
      const nodes=this.shown;
      if(e.key==="+"||e.key==="=")this.zoom(1.25);
      else if(e.key==="-")this.zoom(.8);
      else if(e.key==="0")this.fit();
      else if(e.key==="Escape")this.selectTag("");
      else if(e.key==="Enter")this.activate(this.hover,e.ctrlKey||e.metaKey);
      else if(e.key.startsWith("Arrow")){
        this.auto=false;
        const speed=e.shiftKey?120:35;
        if(e.key==="ArrowLeft") this.x+=speed;
        if(e.key==="ArrowRight") this.x-=speed;
        if(e.key==="ArrowUp") this.y+=speed;
        if(e.key==="ArrowDown") this.y-=speed;
        this.request();
      } else if((e.key==="["||e.key==="]")&&nodes.length){
        const step=e.key==="["?-1:1;
        this.auto=false;
        this.hover=nodes[this.hover?(nodes.indexOf(this.hover)+step+nodes.length)%nodes.length:0];
        this.x=this.width/2-this.hover.x*this.z;this.y=this.height/2-this.hover.y*this.z;
        this.request();
      } else return;
      e.preventDefault();e.stopPropagation();
    };
  }
}

module.exports={TagGraph,tagNetwork,layoutGraph,stepGraph,fileEdges};
