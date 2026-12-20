const {chromium}=require("playwright");
const {pathToFileURL}=require("node:url");
const assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 try {
  for (const width of [1360,390]) {
    const mobile=width<500;
    const page=await browser.newPage({viewport:{width,height:830},hasTouch:mobile});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(pathToFileURL(__dirname+"/interface-test.html").href+"?gestures");
    await page.waitForFunction(()=>document.querySelector("#result").textContent==="READY");
    const get=()=>page.evaluate(()=>{
      const g=sample.view.graph,b=g.canvas.getBoundingClientRect();
      const p=n=>({x:n.px+b.x,y:n.py+b.y});
      return {a:p(g.graph.files.get("A.md")),tag:p(g.graph.groups[0]),x:g.x,y:g.y,bx:b.x,by:b.y,z:g.z,opened:sample.opened.length,heat:g.heat};
    });
    await page.evaluate(()=>{const g=sample.view.graph;g.heat=0;g.fit();});
    const before=await get();
    const {x,y}=before.a;
    const move=x>width/2?-54:54;
    const session=await page.context().newCDPSession(page);
    const touch=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
    if(mobile) {
      const pressState=()=>page.evaluate(()=>{
        const g=sample.view.graph;
        return [g.spotlight?.name||null,Number(g.lineLayer.el.style.opacity),sample.opened.length,g.focus];
      });
      const normal=await pressState();
      await touch("touchStart",[{x,y}]);
      await page.waitForTimeout(160);
      assert.deepEqual(await pressState(),normal,"short touch must not dim");
      await page.waitForTimeout(420);
      const lit=await pressState();
      assert.equal(lit[0],"A.md");
      assert.ok(lit[1]<normal[1]);
      await page.evaluate(({x,y})=>sample.view.graph.canvas.dispatchEvent(new PointerEvent("contextmenu",
        {pointerType:"touch",clientX:x,clientY:y,cancelable:true,bubbles:true})),{x,y});
      assert.equal(await page.locator(".mock-menu").count(),0);
      await touch("touchEnd",[]);
      await page.waitForTimeout(80);
      assert.deepEqual(await pressState(),normal,"hold must end without opening the file");
      await touch("touchStart",[before.tag]);
      await page.waitForTimeout(550);
      assert.equal((await pressState())[0],"leitura");
      await touch("touchEnd",[]);
      await page.waitForTimeout(60);
      assert.deepEqual(await pressState(),normal,"hold on tag must not apply a filter");
      await touch("touchStart",[{x,y}]);
      await touch("touchCancel",[]);
      await page.waitForTimeout(530);
      assert.deepEqual(await pressState(),normal,"cancelled press must not start a highlight");
      await touch("touchStart",[{x,y}]);
      await touch("touchMove",[{x:x+move,y:y+26}]);
      await page.waitForTimeout(510);
      assert.deepEqual(await pressState(),normal,"drag must cancel the long press");
    }else{
      await page.mouse.move(x,y);
      await page.waitForTimeout(70);
      assert.ok(await page.locator(".pdc-net-label").isVisible());
      const spotlight=()=>page.evaluate(()=>{
        const g=sample.view.graph;
        return [g.spotlight?.name||null,Number(g.lineLayer.el.style.opacity)];
      });
      const normal=await spotlight();
      assert.equal(normal[0],null,"hover should not dim");
      assert.ok(normal[1]>.2,"edges should remain visible");
      await page.keyboard.down("Control");
      await page.waitForTimeout(60);
      const highlighted=await spotlight();
      assert.equal(highlighted[0],"A.md");
      assert.ok(highlighted[1]<normal[1],"Ctrl must dim the other connections");
      await page.keyboard.up("Control");
      await page.waitForTimeout(60);
      assert.deepEqual(await spotlight(),normal,"releasing Ctrl with pointer still must clear dimming");
      await page.mouse.move(before.bx+12,before.by+12);
      await page.keyboard.down("Control");
      await page.mouse.move(x,y);
      await page.waitForTimeout(60);
      assert.deepEqual(await spotlight(),highlighted,"holding Ctrl before entering must work");
      await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
      await page.waitForTimeout(60);
      assert.deepEqual(await spotlight(),normal,"focus loss must clear dimming");
      await page.keyboard.up("Control");
      await page.mouse.down();await page.mouse.move(x+move,y+26,{steps:6});
    }
    await page.waitForTimeout(190);
    const dragging=await get();
    assert.ok(Math.abs(dragging.a.x-x-move)<3,"grabbed node does not track pointer");
    assert.equal(before.x,dragging.x,"should not pan on node drag");
    assert.ok(Math.abs(dragging.tag.x-before.tag.x)>.2,"neighbor did not respond");
    if (mobile) await touch("touchEnd",[]);else await page.mouse.up();
    assert.equal((await get()).opened,0,"drag opened a file");
    const px=before.bx+28,py=before.by+28;
    if(mobile){
      const points=[{x:px+60,y:py+70,id:1},{x:px+110,y:py+70,id:2}];
      await touch("touchStart",points);
      await touch("touchMove",[points[0],{...points[1],x:px+145}]);await touch("touchEnd",[]);
    }else{
      await page.mouse.move(px,py);await page.mouse.down();await page.mouse.move(px+30,py+24);await page.mouse.up();
      assert.ok(Math.abs((await get()).x-before.x-30)<2,"background drag failed");
      const prior=await get();
      await page.mouse.wheel(45,-112);
      await page.waitForTimeout(100);
      const moved=await get();
      assert.equal(moved.z,prior.z);
      assert.ok(Math.abs(moved.x-prior.x+45)<1 && Math.abs(moved.y-prior.y-112)<1,"touchpad pan failed");
      await page.evaluate(({px,py})=>sample.view.graph.canvas.dispatchEvent(new WheelEvent("wheel",
        {clientX:px,clientY:py,ctrlKey:true,deltaY:-20,bubbles:true,cancelable:true})),{px,py});
    }
    await page.waitForTimeout(220);
    assert.ok((await get()).z>before.z,"zoom failed");
    assert.equal((await get()).opened,0);
    await page.getByRole("button",{name:"Linhas diretas entre arquivos"}).click();
    assert.ok(await page.evaluate(()=>sample.view.graph.shown.every(n=>n.type!=="tag")));
    await page.evaluate(()=>{const g=sample.view.graph;g.heat=0;g.fit();});
    const a=(await get()).a;
    if(mobile) await page.touchscreen.tap(a.x,a.y);
    else {
      await page.mouse.click(a.x,a.y,{button:"right"});
      assert.ok(await page.locator(".mock-menu").isVisible());
      await page.evaluate(()=>document.querySelector('.mock-menu').remove());
      await page.mouse.click(a.x,a.y);
    }
    assert.deepEqual(await page.evaluate(()=>sample.opened),["A.md"]);
    assert.deepEqual(errors,[]);
    console.log(width,"gestures PASS");
    await page.close();
  }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
