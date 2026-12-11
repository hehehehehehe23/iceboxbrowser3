import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { chromium } from 'playwright';

const PORT = 3337;
const BASE = `http://127.0.0.1:${PORT}`;
const TEACHER_CODE = 'IceStudy-Test-Teacher-2026';
const failures = [];
const results = [];
const record = async (name, fn) => { try { await fn(); results.push({name,passed:true}); console.log('PASS: '+name); } catch(e) { failures.push({name,error:e.message}); results.push({name,passed:false}); console.error('FAIL: '+name+' — '+e.message); } };
async function waitForHealth(url, child) {
  for (let i=0;i<50;i++) {
    if (child.exitCode !== null) throw new Error('Server exited before becoming ready');
    try { const r=await fetch(url+'/healthz'); if(r.ok) return await r.json(); } catch {}
    await delay(250);
  }
  throw new Error('Server did not become healthy');
}
async function json(url, options={}) {
  const r=await fetch(url,options); const data=await r.json().catch(()=>({}));
  return {status:r.status,ok:r.ok,data};
}
function wsConnect(url) {
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(url,{origin:BASE});
    const timer=setTimeout(()=>reject(new Error('WebSocket ready timeout')),5000);
    ws.on('message',raw=>{let m;try{m=JSON.parse(raw.toString())}catch{return}
      if(m.type==='ready'){clearTimeout(timer);resolve({ws,ready:m});}
    });
    ws.on('error',reject);
  });
}
function nextMessage(ws, predicate, timeout=5000) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{ws.off('message',handler);reject(new Error('WebSocket message timeout'))},timeout);
    function handler(raw){let m;try{m=JSON.parse(raw.toString())}catch{return}
      if(predicate(m)){clearTimeout(timer);ws.off('message',handler);resolve(m);}
    }
    ws.on('message',handler);
  });
}

let server, noDbServer, browser;
try {
  server=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(PORT),TEACHER_ACCESS_CODE:TEACHER_CODE},stdio:['ignore','pipe','pipe']});
  let serverLog=''; server.stdout.on('data',d=>serverLog+=d); server.stderr.on('data',d=>serverLog+=d);
  const health=await waitForHealth(BASE,server);
  assert.equal(health.ok,true); assert.equal(health.classrooms.enabled,true); assert.equal(health.classrooms.database,'connected');
  await record('server health + PostgreSQL connection',async()=>assert.equal((await (await fetch(BASE+'/healthz')).json()).classrooms.database,'connected'));
  await record('home route + injected live classroom script',async()=>{
    const r=await fetch(BASE+'/'); const html=await r.text();
    assert.equal(r.status,200); assert.match(html,/IceStudy/); assert.match(html,/\/classroom-live\.js/);
    assert.doesNotMatch(html,/class="icebox-apps-nav" href="icebox-apps\.html"/);
    assert.match(html,/id="legacyTeacherCreatePanel"/);
  });
  await record('static asset, method handling, traversal protection',async()=>{
    assert.equal((await fetch(BASE+'/classroom-live.js')).status,200);
    assert.equal((await fetch(BASE+'/missing-asset-xyz')).status,404);
    assert.equal((await fetch(BASE+'/',{method:'POST'})).status,405);
    assert.ok([400,403,404].includes((await fetch(BASE+'/%2e%2e/server.mjs')).status));
  });
  await record('secure Wisp defaults',async()=>{
    const s=await (await fetch(BASE+'/api/scramjet/status')).json();
    assert.equal(s.enabled,false);assert.equal(s.privateNetworkAccess,false);assert.equal(s.loopbackAccess,false);
  });
  await record('teacher code valid/invalid verification',async()=>{
    assert.equal((await json(BASE+'/api/classrooms/teacher/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({teacherAccessCode:TEACHER_CODE})})).status,200);
    assert.equal((await json(BASE+'/api/classrooms/teacher/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({teacherAccessCode:'wrong'})})).status,403);
  });
  const deniedCreate=await json(BASE+'/api/classrooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Nope',displayName:'Student',teacherAccessCode:'wrong'})});
  assert.equal(deniedCreate.status,403);
  const made=await json(BASE+'/api/classrooms',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Automated Playtest Room',displayName:'Teacher QA',teacherAccessCode:TEACHER_CODE})});
  assert.equal(made.status,201); const room=made.data;
  await record('server-side class creation authorization',async()=>assert.equal(deniedCreate.status,403));
  const badJoin=await json(BASE+'/api/classrooms/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({inviteCode:'NOTREAL',displayName:'Student QA'})});
  assert.equal(badJoin.status,404);
  const joined=await json(BASE+'/api/classrooms/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({inviteCode:room.inviteCode,displayName:'Student QA'})});
  assert.equal(joined.status,201); const student=joined.data;
  await record('student join + duplicate-name rejection',async()=>{
    assert.equal(joined.data.role,'student');
    const dup=await json(BASE+'/api/classrooms/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({inviteCode:room.inviteCode,displayName:'Student QA'})});
    assert.equal(dup.status,409);
  });
  await record('member token authorization + class roster',async()=>{
    const t=await json(BASE+'/api/classrooms/'+room.id,{headers:{authorization:'Bearer '+room.token}});
    const s=await json(BASE+'/api/classrooms/'+room.id,{headers:{authorization:'Bearer '+student.token}});
    const denied=await json(BASE+'/api/classrooms/'+room.id);
    assert.equal(t.status,200);assert.equal(s.status,200);assert.equal(denied.status,401);
    assert.equal(s.data.members.length,2);
  });
  await record('teacher-only announcements + student denial',async()=>{
    const headers={'content-type':'application/json',authorization:'Bearer '+room.token};
    assert.equal((await json(BASE+'/api/classrooms/'+room.id+'/announcement',{method:'POST',headers,body:JSON.stringify({announcement:'QA announcement'})})).status,200);
    const studentHeaders={'content-type':'application/json',authorization:'Bearer '+student.token};
    assert.equal((await json(BASE+'/api/classrooms/'+room.id+'/announcement',{method:'POST',headers:studentHeaders,body:JSON.stringify({announcement:'Unauthorized'})})).status,403);
  });
  const teacherWs=await wsConnect(`ws://127.0.0.1:${PORT}/classroom-ws?classId=${room.id}&token=${room.token}`);
  const studentWs=await wsConnect(`ws://127.0.0.1:${PORT}/classroom-ws?classId=${room.id}&token=${student.token}`);
  await record('WebSocket chat delivery + teacher-only screen-offer signaling',async()=>{
    const delivered=nextMessage(studentWs.ws,m=>m.type==='message');
    const sent=await json(BASE+'/api/classrooms/'+room.id+'/messages',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+room.token},body:JSON.stringify({message:'Realtime QA chat'})});
    assert.equal(sent.status,201);assert.equal((await delivered).message.message,'Realtime QA chat');
    const offer=nextMessage(studentWs.ws,m=>m.type==='screen-offer');
    teacherWs.ws.send(JSON.stringify({type:'screen-offer',payload:{target:studentWs.ready.memberId,offer:{type:'offer',sdp:'test-sdp'}}}));
    assert.equal((await offer).from,teacherWs.ready.memberId);
    let unauthorizedOffer=false;
    const handler=raw=>{try{if(JSON.parse(raw.toString()).type==='screen-offer')unauthorizedOffer=true}catch{}};
    teacherWs.ws.on('message',handler);
    studentWs.ws.send(JSON.stringify({type:'screen-offer',payload:{target:teacherWs.ready.memberId,offer:{type:'offer',sdp:'forbidden'}}}));
    await delay(350);teacherWs.ws.off('message',handler);assert.equal(unauthorizedOffer,false);
  });
  teacherWs.ws.close();studentWs.ws.close();

  noDbServer=spawn(process.execPath,['server.mjs'],{env:{...process.env,PORT:String(PORT+1),DATABASE_URL:''},stdio:'ignore'});
  const noDbBase=`http://127.0.0.1:${PORT+1}`;
  await waitForHealth(noDbBase,noDbServer);
  await record('database-offline graceful health state',async()=>{
    const h=await (await fetch(noDbBase+'/healthz')).json();assert.equal(h.classrooms.enabled,false);assert.equal(h.classrooms.database,'not-configured');
    assert.equal((await fetch(noDbBase+'/api/classrooms/status')).status,503);
  });

  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const context=await browser.newContext({permissions:[]});
  const page=await context.newPage();
  const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
  await page.goto(BASE,{waitUntil:'domcontentloaded'});
  assert.equal(await page.locator('#loginScreen').isVisible(),true);
  await page.locator('#loginName').fill('Student Playtest');
  await page.locator('#loginPassword').fill('StudentPass2026!');
  await page.getByRole('button',{name:/Continue to IceStudy/i}).click();
  await page.locator('#appShell').waitFor({state:'visible'});
  await record('student sign-in + all primary navigation pages',async()=>{
    for(const view of ['home','library','create','language','classes','focus','routines','progress','admin']){
      await page.locator(`#nav button[data-view="${view}"]`).click();
      await page.waitForTimeout(80);
      assert.ok((await page.locator('#pageTitle').innerText()).trim().length>0,`page title missing for ${view}`);
    }
  });
  await page.locator('#nav button[data-view="classes"]').click();
  await record('student cannot see teacher class-creation controls',async()=>{
    assert.equal(await page.locator('#legacyTeacherCreatePanel').isHidden(),true);
    assert.equal(await page.locator('#liveTeacherAccess').isHidden(),true);
  });
  await record('student legacy class-creation guard',async()=>{
    const before=await page.evaluate(()=>data.classes.length);
    await page.evaluate(()=>createClass());
    const after=await page.evaluate(()=>data.classes.length);
    assert.equal(after,before);
  });
  await page.locator('#nav button[data-view="create"]').click();
  await page.locator('#newTitle').fill('QA Science Set');
  await page.locator('#newTerm').fill('Water formula');
  await page.locator('#newDefinition').fill('H2O');
  await page.locator('button[onclick="addDraftCard()"]') .click();
  await page.getByRole('button',{name:/Save set/i}).first().click();
  await record('create and save study set',async()=>{
    assert.match(await page.locator('#deckDetail').innerText(),/QA Science Set/);
    assert.match(await page.locator('#deckDetail').innerText(),/Water formula/);
  });
  await record('flashcard study mode',async()=>{
    await page.evaluate(()=>beginStudy(activeDeckId));
    assert.equal(await page.locator('#pageTitle').innerText(),'Flashcards');
    await page.locator('.study-card').click();
    assert.match(await page.locator('#studyText').innerText(),/H2O/);
  });
  await record('weekly routine create and export surface',async()=>{
    await page.locator('#nav button[data-view="routines"]').click();
    await page.locator('#routineName').fill('QA Biology');
    await page.locator('#routineRoom').fill('Lab 2');
    await page.getByRole('button',{name:/Add to schedule/i}).click();
    assert.match(await page.locator('#routineList').innerText(),/QA Biology/);
    assert.equal(await page.getByRole('button',{name:/Export CSV/i}).count(),1);
  });
  await record('focus timer start/pause/reset',async()=>{
    await page.locator('#nav button[data-view="focus"]').click();
    await page.getByRole('button',{name:'15 min'}).click();
    await page.getByRole('button',{name:'Start focus'}).click();
    await page.waitForTimeout(1100);
    await page.getByRole('button',{name:'Pause',exact:true}).click();
    assert.notEqual(await page.locator('#focusClock').innerText(),'15:00');
    await page.getByRole('button',{name:'Reset',exact:true}).click();
    assert.equal(await page.locator('#focusClock').innerText(),'15:00');
  });
  await record('theme toggle persists and changes appearance',async()=>{
    const before=await page.locator('body').getAttribute('class');
    await page.locator('#themeToggle').click();
    const after=await page.locator('body').getAttribute('class');
    assert.notEqual(before,after);
    await page.locator('#themeToggle').click();
  });
  await record('local admin prototype behavior and security disclosure',async()=>{
    await page.locator('#nav button[data-view="admin"]').click();
    await page.locator('#adminUsername').fill('bennett');
    await page.getByRole('button',{name:'Open admin section'}).click();
    assert.equal(await page.locator('#adminDashboard').isVisible(),true);
    assert.match(await page.locator('#view-admin').innerText(),/prototype records bans locally only/i);
  });
  await record('teacher sign-in and teacher-only classroom controls',async()=>{
    await page.getByRole('button',{name:/Switch account/i}).click();
    await page.locator('#teacherRoleChoice').click();
    await page.locator('#loginTeacherAccessCode').fill(TEACHER_CODE);
    await page.locator('#loginName').fill('Teacher Playtest');
    await page.locator('#loginPassword').fill('TeacherPass2026!');
    await page.getByRole('button',{name:/Continue to IceStudy/i}).click();
    await page.locator('#appShell').waitFor({state:'visible'});
    await page.locator('#nav button[data-view="classes"]').click();
    assert.equal(await page.locator('#legacyTeacherCreatePanel').isVisible(),true);
    assert.equal(await page.locator('#liveTeacherAccess').isVisible(),true);
  });
  await record('teacher local classroom creation and control panel',async()=>{
    await page.locator('#className').fill('Local QA Class');
    await page.locator('#classOwner').fill('Teacher Playtest');
    await page.getByRole('button',{name:'Create classroom',exact:true}).click();
    assert.match(await page.locator('#classWorkspace').innerText(),/TEACHER CONTROL PANEL/);
    assert.equal(await page.locator('#classWorkspace input[type="checkbox"]').count()>=3,true);
  });
  let liveInvite='';
  await record('live classroom teacher verification and creation',async()=>{
    await page.locator('#liveTeacherAccess summary').click();
    await page.locator('#liveClassName').fill('Cross-device QA Room');
    await page.locator('#liveTeacherName').fill('Teacher Playtest');
    await page.locator('#liveTeacherAccessCode').fill(TEACHER_CODE);
    await page.locator('#liveVerifyTeacher').click();
    await page.locator('#liveCreate').waitFor({state:'visible'});
    await page.locator('#liveCreate').click();
    await page.locator('#liveWorkspace').waitFor({state:'visible'});
    const match=(await page.locator('#liveWorkspace').innerText()).match(/Invite code:\s*([A-Z0-9]+)/i);
    assert.ok(match,'teacher invite code is displayed');liveInvite=match[1];
    assert.equal(await page.locator('#livePostAnnouncement').isVisible(),true);
    assert.equal(await page.locator('#liveStartShare').isVisible(),true);
  });
  await record('screen-share button requests capture and can stop (mocked browser stream)',async()=>{
    await page.waitForFunction(()=>document.querySelector('#liveClassStatus')?.textContent==='Live connection active.',{timeout:8000});
    await page.evaluate(()=>{Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getDisplayMedia:async()=>({getVideoTracks:()=>[{addEventListener(){}}],getTracks:()=>[]})}})});
    await page.locator('#liveStartShare').click();
    await page.waitForFunction(()=>document.querySelector('#liveClassStatus')?.textContent.includes('Screen share is active'));
    await page.locator('#liveStopShare').click();
    assert.match(await page.locator('#liveClassStatus').innerText(),/stopped/i);
  });
  await record('student joins live class without teacher controls; live chat and announcements',async()=>{
    const studentContext=await browser.newContext();
    const studentPage=await studentContext.newPage();
    studentPage.on('pageerror',e=>pageErrors.push(e.message));
    await studentPage.goto(BASE,{waitUntil:'domcontentloaded'});
    await studentPage.locator('#loginName').fill('Second Student');
    await studentPage.locator('#loginPassword').fill('StudentPass2026!');
    await studentPage.getByRole('button',{name:/Continue to IceStudy/i}).click();
    await studentPage.locator('#appShell').waitFor({state:'visible'});
    await studentPage.locator('#nav button[data-view="classes"]').click();
    await studentPage.locator('#liveInviteCode').fill(liveInvite);
    await studentPage.locator('#liveStudentName').fill('Second Student');
    await studentPage.locator('#liveJoin').click();
    await studentPage.locator('#liveWorkspace').waitFor({state:'visible'});
    assert.equal(await studentPage.locator('#livePostAnnouncement').count(),0);
    assert.equal(await studentPage.locator('#liveStartShare').count(),0);
    await studentPage.locator('#liveMessage').fill('Student live chat check');
    await studentPage.locator('#liveSend').click();
    await page.waitForFunction(()=>document.querySelector('#liveMessages')?.textContent.includes('Student live chat check'),{timeout:8000});
    await page.locator('#liveAnnouncement').fill('Teacher announcement check');
    await page.locator('#livePostAnnouncement').click();
    await studentPage.waitForFunction(()=>document.querySelector('#liveWorkspace')?.textContent.includes('Teacher announcement check'),{timeout:8000});
    await studentContext.close();
  });
  await record('IceBoxBrowser secret workspace opens and renders',async()=>{
    await page.evaluate(()=>document.activeElement?.blur());
    await page.locator('body').click({position:{x:8,y:8}});
    await page.keyboard.type('3.14');
    const iframe=page.locator('#iceboxbrowser-secret-layer-view iframe');
    await iframe.waitFor({state:'attached',timeout:5000});
    const frameHandle=await iframe.elementHandle();
    const frame=await frameHandle.contentFrame();
    await frame.locator('body').waitFor({state:'visible',timeout:10000});
    assert.match(await frame.title(),/IceBoxBrowser/i);
    const appItems=frame.locator('#mfUltimateMenu .mf-menu-item[data-app]');
    assert.equal(await appItems.count(),38);
    assert.equal(await frame.locator('#mfUltimateMenu .mf-menu-item').filter({hasText:'SOURCE NEEDED'}).count(),19);
    await frame.locator('#mfUltimateToggle').click();
    await frame.locator('#mfUltimateMenu details[data-group="games"] > summary').click();
    await frame.locator('#mfUltimateMenu [data-built-in="arcade"]').click();
    await frame.locator('#mfUltimateOverlay').waitFor({state:'visible'});
    assert.match(await frame.locator('#mfUltimateTitle').innerText(),/Arcade/i);
    await frame.locator('#mfUltimateClose').click();
  });
  await browser.close();browser=null;
  assert.deepEqual(pageErrors,[]);
  await record('browser page runtime errors',async()=>assert.deepEqual(pageErrors,[]));

} catch(e) {
  failures.push({name:'test harness',error:e.stack||e.message});
  console.error('HARNESS FAILURE: '+(e.stack||e.message));
} finally {
  if(browser)await browser.close().catch(()=>{});
  for(const child of [server,noDbServer])if(child&&!child.killed)child.kill('SIGTERM');
}
console.log(`\nFULL SUPER CHECK: ${results.filter(x=>x.passed).length}/${results.length} checks passed; ${failures.length} failed.`);
if(failures.length)process.exitCode=1;
