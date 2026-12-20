"use strict";
const fs = require("node:fs");
const path = require("node:path");
const dist = path.join(__dirname, "dist");
fs.mkdirSync(dist, { recursive: true });
const load = name => fs.readFileSync(path.join(__dirname, name), "utf8").replace(/\r\n/g,"\n");
const main = load("panel.js").replace(/require\("\.\/(core|graph|office)"\)/g, (_,name) => {
  const code=load(name+".js").replace('require("./jszip.min")',()=>
    "(()=>{const module={exports:{}},exports=module.exports;\n/*"+
    load("LICENSE-jszip.txt").split("GPL version 3")[0]+
    "*/\n"+load("jszip.min.js")+"\nreturn module.exports;})()");
  return "(() => { const module = { exports: {} };\n" + code + "\nreturn module.exports; })()";
});
fs.writeFileSync(path.join(dist, "main.js"), main);
for (const name of ["manifest.json", "styles.css"]) fs.copyFileSync(path.join(__dirname, name), path.join(dist, name));
