/* IceStudy live classrooms — independent server-backed classroom layer. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const storeKey = 'icestudy_live_classrooms_v1';
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch {}
  let active = null, ws = null, poller = null, localStream = null, peers = new Map(), memberId = '', teacherAuthorized = false;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const save = () => { try { localStorage.setItem(storeKey,JSON.stringify(saved)); } catch {} };
  const token = () => active?.token || '';
  const api = async (path, options={}) => {
    const response = await fetch('/api/classrooms'+path,{...options,headers:{'content-type':'application/json',...(token()?{authorization:'Bearer '+token()}:{}),...(options.headers||{})}});
    const value = await response.json().catch(()=>({error:'The server returned an unreadable response.'}));
    if(!response.ok) throw new Error(value.error || 'Classroom request failed ('+response.status+').');
    return value;
  };
  const say = text => { const el=$('liveClassStatus'); if(el)el.textContent=text; };
  function ensureUI() {
    const host=$('view-classes'); if(!host || $('liveClassroomPanel')) return;
    const panel=document.createElement('section'); panel.id='liveClassroomPanel'; panel.className='panel'; panel.style.marginTop='18px';
    panel.innerHTML='<div class="eyebrow">CONNECTED CLASSROOMS</div><h2>Live classes across devices</h2><p class="subtle">These rooms use the IceStudy server and Render PostgreSQL. They are separate from the older browser-only demo rooms above.</p><div class="grid"><div class="col5"><details id="liveTeacherAccess"><summary>Teacher access</summary><div style="padding-top:12px"><h3>Create a live class</h3><label class="field"><span>Teacher access code</span><input id="liveTeacherAccessCode" type="password" autocomplete="off" placeholder="Enter the private teacher code"></label><label class="field"><span>Class name</span><input id="liveClassName" maxlength="80" placeholder="e.g. Period 2 Biology"></label><label class="field"><span>Your teacher display name</span><input id="liveTeacherName" maxlength="32" placeholder="Your name"></label><button id="liveVerifyTeacher" class="secondary">Verify teacher access</button><button id="liveCreate" hidden disabled>Create live class</button></div></details></div><div class="col7"><h3>Join with an invite code</h3><div class="row"><input id="liveInviteCode" maxlength="12" placeholder="Invite code"><input id="liveStudentName" maxlength="32" placeholder="Your display name"><button id="liveJoin" class="auto">Join</button></div><div class="divider"></div><h3>Your live classes</h3><div id="liveClassList" class="list"></div></div></div><div id="liveWorkspace" class="hidden" style="margin-top:18px"></div><p id="liveClassStatus" class="subtle" role="status">Connecting to classroom service…</p>';
    host.appendChild(panel);
    const teacherAccess=$('liveTeacherAccess'); if(teacherAccess)teacherAccess.hidden=window.iceStudyRole!=='teacher';
    $('liveVerifyTeacher').addEventListener('click',verifyTeacherAccess);
    $('liveCreate').addEventListener('click',createClass);
    $('liveJoin').addEventListener('click',joinClass);
    renderList(); checkService();
  }
  async function checkService(){
    try { const r=await fetch('/api/classrooms/status',{cache:'no-store'}); const v=await r.json(); say(v.enabled?'Live classroom server is connected.':'Database not connected yet. Add Render PostgreSQL and DATABASE_URL.'); }
    catch { say('Live classroom service is not available.'); }
  }
  function renderList(){
    const el=$('liveClassList'); if(!el)return;
    const list=Object.values(saved);
    el.innerHTML=list.length?list.map(c=>'<div class="list-item"><div><h4>'+escapeHtml(c.name)+'</h4><p>'+escapeHtml(c.role)+' · '+escapeHtml(c.displayName)+'</p></div><button class="secondary sm auto" data-open="'+escapeHtml(c.id)+'">Open</button></div>').join(''):'<div class="empty">No live classes saved on this device yet.</div>';
    el.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',()=>openClass(saved[b.dataset.open])));
  }
  async function verifyTeacherAccess(){
    const teacherAccessCode=$('liveTeacherAccessCode')?.value || '';
    if(!teacherAccessCode)return say('Enter the private teacher access code.');
    try {
      const response=await fetch('/api/classrooms/teacher/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({teacherAccessCode})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||'Teacher verification failed.');
      teacherAuthorized=true;$('liveCreate').hidden=false;$('liveCreate').disabled=false;
      say('Teacher access verified on this device.');
    } catch(e) { teacherAuthorized=false;$('liveCreate').hidden=true;$('liveCreate').disabled=true;say(e.message); }
  }
  async function createClass(){
    if(!teacherAuthorized)return say('Verify teacher access before creating a class.');
    const name=$('liveClassName').value.trim(),displayName=$('liveTeacherName').value.trim(),teacherAccessCode=$('liveTeacherAccessCode').value;
    if(!name||!displayName)return say('Enter a class name and teacher display name.');
    try { const c=await api('',{method:'POST',body:JSON.stringify({name,displayName,teacherAccessCode})}); saved[c.id]=c;save();renderList();await openClass(c);say('Class created. Share invite code '+c.inviteCode+' with students.'); }
    catch(e){say(e.message);}
  }
  async function joinClass(){
    const inviteCode=$('liveInviteCode').value.trim(),displayName=$('liveStudentName').value.trim();
    if(!inviteCode||!displayName)return say('Enter an invite code and your display name.');
    try { const c=await api('/join',{method:'POST',body:JSON.stringify({inviteCode,displayName})}); saved[c.id]=c;save();renderList();await openClass(c);say('You joined '+c.name+'.'); }
    catch(e){say(e.message);}
  }
  async function openClass(c){
    if(!c?.token)return;
    active=c;
    const teacherAccess=$('liveTeacherAccess'); if(teacherAccess)teacherAccess.hidden=active.role!=='teacher';
    try { const detail=await api('/'+encodeURIComponent(c.id)); Object.assign(active,detail); saved[c.id]=active;save(); }
    catch(e){say(e.message);return;}
    renderWorkspace(); connectSocket(); refresh();
  }
  function renderWorkspace(){
    const host=$('liveWorkspace');if(!host||!active)return;
    const teacher=active.role==='teacher';
    host.classList.remove('hidden');
    host.innerHTML='<div class="panel" style="background:#f6fbff;box-shadow:none"><div class="row"><div><div class="eyebrow">LIVE CLASSROOM</div><h2>'+escapeHtml(active.name)+'</h2><p class="subtle">Teacher: '+escapeHtml(active.ownerName||active.displayName)+' · Invite code: <b>'+escapeHtml(active.inviteCode||'hidden')+'</b></p></div><button id="liveClose" class="ghost sm auto">Close</button></div>'+(active.announcement?'<div class="callout"><b>Announcement:</b> '+escapeHtml(active.announcement)+'</div>':'')+'<div class="grid" style="margin-top:12px"><div class="col5"><h3>Classmates</h3><div id="liveMembers" class="list"></div>'+(teacher?'<div class="field"><label>Class announcement</label><input id="liveAnnouncement" maxlength="500" placeholder="Post an update"></div><button id="livePostAnnouncement" class="secondary sm">Post announcement</button><div class="divider"></div><h3>Screen sharing</h3><p class="subtle">Teacher starts a screen share. Students must accept the browser share permission on the teacher’s device; viewers see the shared tab/window/screen.</p><button id="liveStartShare">Share my screen</button><button id="liveStopShare" class="ghost sm">Stop sharing</button>':'<div class="divider"></div><h3>Screen share</h3><p class="subtle">The teacher’s shared screen will appear here when available.</p>')+'</div><div class="col7"><h3>Class chat</h3><div id="liveMessages" class="chat-messages" style="min-height:220px;max-height:360px;overflow:auto"></div><div class="row"><input id="liveMessage" maxlength="1000" placeholder="Write a message…"><button id="liveSend" class="auto">Send</button></div><div class="divider"></div><h3>Shared screen</h3><div id="liveScreens" class="grid"></div></div></div></div>';
    $('liveClose').onclick=()=>{ $('liveWorkspace').classList.add('hidden'); active=null; const teacherAccess=$('liveTeacherAccess');if(teacherAccess)teacherAccess.hidden=false; disconnectSocket(); };
    $('liveSend').onclick=sendMessage; $('liveMessage').onkeydown=e=>{if(e.key==='Enter')sendMessage();};
    if(teacher){$('livePostAnnouncement').onclick=postAnnouncement;$('liveStartShare').onclick=startShare;$('liveStopShare').onclick=stopShare;}
    renderMembers();renderMessages();
  }
  function renderMembers(){
    const el=$('liveMembers');if(!el||!active)return;
    el.innerHTML=(active.members||[]).map(m=>'<div class="list-item"><div><h4>'+escapeHtml(m.displayName)+'</h4><p>'+escapeHtml(m.role)+'</p></div><span class="pill">'+(m.role==='teacher'?'Teacher':'Student')+'</span></div>').join('');
  }
  function renderMessages(){
    const el=$('liveMessages');if(!el||!active)return;
    el.innerHTML=(active.messages||[]).map(m=>'<div class="chat-bubble '+(m.displayName===active.displayName?'mine':'')+'"><b>'+escapeHtml(m.displayName)+'</b><div>'+escapeHtml(m.message)+'</div><small>'+new Date(m.createdAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'</small></div>').join('')||'<p class="subtle" style="text-align:center">No messages yet.</p>';
    el.scrollTop=el.scrollHeight;
  }
  async function refresh(){
    if(!active)return;
    try { const d=await api('/'+encodeURIComponent(active.id));Object.assign(active,d);saved[active.id]=active;save();renderMembers();renderMessages(); }
    catch(e){say(e.message);}
  }
  async function sendMessage(){
    const input=$('liveMessage'),message=input?.value.trim();if(!message||!active)return;
    try { const m=await api('/'+encodeURIComponent(active.id)+'/messages',{method:'POST',body:JSON.stringify({message})});active.messages=[...(active.messages||[]),m].slice(-100);input.value='';renderMessages(); }
    catch(e){say(e.message);}
  }
  async function postAnnouncement(){
    const announcement=$('liveAnnouncement').value.trim();if(!announcement)return;
    try { const d=await api('/'+encodeURIComponent(active.id)+'/announcement',{method:'POST',body:JSON.stringify({announcement})});active.announcement=d.announcement;renderWorkspace();connectSocket(); }
    catch(e){say(e.message);}
  }
  function connectSocket(){
    disconnectSocket();if(!active)return;
    const scheme=location.protocol==='https:'?'wss:':'ws:';
    ws=new WebSocket(scheme+'//'+location.host+'/classroom-ws?classId='+encodeURIComponent(active.id)+'&token='+encodeURIComponent(active.token));
    ws.onopen=()=>{say('Live connection active.');poller=setInterval(refresh,12000);};
    ws.onmessage=async event=>{
      let m;try{m=JSON.parse(event.data);}catch{return;}
      if(m.type==='ready'){memberId=m.memberId;return;}
      if(m.type==='message'){active.messages=[...(active.messages||[]),m.message].slice(-100);renderMessages();}
      if(m.type==='announcement'){active.announcement=m.announcement;renderWorkspace();connectSocket();}
      if(m.type==='presence'||m.type==='hand'){
        if(m.type==='presence'&&m.action==='joined'&&active?.role==='teacher'&&localStream&&m.memberId!==memberId){createOffer(m.memberId,m.displayName).catch(e=>say('Could not connect the new student to screen sharing: '+e.message));}
        refresh();
      }
      if(m.type==='screen-offer')await receiveOffer(m);
      if(m.type==='screen-answer')await receiveAnswer(m);
      if(m.type==='ice-candidate')await receiveCandidate(m);
      if(m.type==='screen-stop')removePeer(m.from);
    };
    ws.onclose=()=>{if(active)say('Live connection disconnected. Reopen the class to reconnect.');};
  }
  function disconnectSocket(){
    if(poller)clearInterval(poller);poller=null;
    if(ws){ws.close();ws=null;}
    peers.forEach(pc=>pc.close());peers.clear();
    if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null;}
  }
  function sendSignal(type,payload){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type,payload}));}
  async function startShare(){
    if(!active||active.role!=='teacher')return;
    if(!navigator.mediaDevices?.getDisplayMedia)return say('Screen sharing is not supported by this browser or requires HTTPS.');
    try {
      localStream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      localStream.getVideoTracks()[0].addEventListener('ended',stopShare);
      for(const m of active.members||[]){if(m.id!==memberId)await createOffer(m.id,m.displayName);}
      say('Screen share is active. Use Stop sharing when finished.');
    } catch(e){say(e.name==='NotAllowedError'?'Screen sharing was cancelled.':e.message);}
  }
  async function createOffer(peerId,displayName){
    const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    peers.set(peerId,pc);localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));
    pc.onicecandidate=e=>{if(e.candidate)sendSignal('ice-candidate',{target:peerId,candidate:e.candidate});};
    pc.onconnectionstatechange=()=>{if(['failed','disconnected','closed'].includes(pc.connectionState))removePeer(peerId);};
    pc.ontrack=e=>showRemote(peerId,displayName,e.streams[0]);
    const offer=await pc.createOffer();await pc.setLocalDescription(offer);
    sendSignal('screen-offer',{target:peerId,offer});
  }
  async function receiveOffer(m){
    if(active?.role==='teacher'||(m.payload?.target&&m.payload.target!==memberId))return;
    const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    peers.set(m.from,pc);pc.onicecandidate=e=>{if(e.candidate)sendSignal('ice-candidate',{target:m.from,candidate:e.candidate});};
    pc.ontrack=e=>showRemote(m.from,m.displayName,e.streams[0]);
    await pc.setRemoteDescription(m.payload.offer);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);
    sendSignal('screen-answer',{target:m.from,answer});
  }
  async function receiveAnswer(m){
    if(m.payload?.target!==memberId)return;
    const pc=peers.get(m.from);if(pc)await pc.setRemoteDescription(m.payload.answer);
  }
  async function receiveCandidate(m){
    const target=m.payload?.target;
    if(target&&target!==memberId)return;
    const pc=peers.get(m.from);if(pc&&m.payload.candidate)try{await pc.addIceCandidate(m.payload.candidate);}catch{}
  }
  function showRemote(id,name,stream){
    const host=$('liveScreens');if(!host)return;
    let card=document.getElementById('live-screen-'+id);
    if(!card){card=document.createElement('div');card.id='live-screen-'+id;card.className='panel col12';card.innerHTML='<b>'+escapeHtml(name)+' shared screen</b><video autoplay playsinline controls style="width:100%;max-height:480px;background:#142638;border-radius:12px;margin-top:8px"></video>';host.appendChild(card);}
    const video=card.querySelector('video');video.muted=true;video.autoplay=true;video.playsInline=true;video.srcObject=stream;video.play().catch(()=>{});
  }
  function removePeer(id){const pc=peers.get(id);if(pc)pc.close();peers.delete(id);document.getElementById('live-screen-'+id)?.remove();}
  function stopShare(){
    if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null;}
    sendSignal('screen-stop',{});
    peers.forEach(pc=>pc.close());peers.clear();
    const host=$('liveScreens');if(host)host.innerHTML='';
    say('Screen sharing stopped.');
  }
  function removeIceBoxAppsShortcut(){
    const scan=()=>{for(const el of document.querySelectorAll('button,a,[role=button]')){const label=(el.innerText||el.getAttribute('aria-label')||'').trim().toLowerCase();if(label==='iceboxbrowser apps'||label==='icebox apps')el.remove();}};
    scan();new MutationObserver(scan).observe(document.documentElement,{childList:true,subtree:true});
  }
  document.addEventListener('DOMContentLoaded',()=>{ensureUI();removeIceBoxAppsShortcut();});
  if(document.readyState!=='loading'){ensureUI();removeIceBoxAppsShortcut();}
  window.addEventListener('beforeunload',disconnectSocket);
})();
