const {chromium}=require("playwright");
const {pathToFileURL}=require("url");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 try {
  for(const width of [1360,390]){
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<500});
    const errors=[];page.on("pageerror",error=>errors.push(error.message));
    await page.goto(pathToFileURL(__dirname+"/interface-test.html").href);
    await page.waitForFunction(()=>document.querySelector("#result")?.textContent!=="RUNNING",null,{timeout:6000});
    const result=await page.textContent("#result");
    if(result!=="PASS"||errors.length)throw Error([width,result,...errors].join(" "));
    console.log(width,result);
    await page.close();
  }
 } finally {await browser.close();}
})().catch(e=>{console.log(e.message);process.exitCode=1});
