import { initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch,
  connectAuthEmulator, connectFirestoreEmulator } from "./vendor/firebase.js";
import { firebaseConfig as liveConfig } from "./firebase-config.js";

// Local testing only: on this computer with ?emulator in the address, talk to the Firebase emulator instead of the real database.
const emu=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)&&new URLSearchParams(location.search).has("emulator");
const firebaseConfig=emu?{apiKey:"demo-key",projectId:"demo-reel-lilies",authDomain:"localhost"}:liveConfig;

/* ---- kinds of things ---- */
const DEF_RCATS=[
  {k:"cap",label:"Talking – needs captions",c:"#f2789a"},
  {k:"edit",label:"Needs editing",c:"#f2b632"},
  {k:"post",label:"Regular post",c:"#5aa7e6"},
  {k:"dance",label:"Dance / audio (informal)",c:"#8f5fe8"},
  {k:"other",label:"Other",c:"#9a91ad"}
];
const DEF_ETYPES=[
  {k:"lecture",label:"Lecture",c:"#4f8fda"},
  {k:"seminar",label:"Seminar",c:"#1fa392"},
  {k:"work",label:"Work",c:"#e0823d"},
  {k:"social",label:"Social",c:"#e3559a"},
  {k:"personal",label:"Personal",c:"#62a43a"},
  {k:"other",label:"Other",c:"#9a91ad"}
];
const DEF_MCATS=[
  {k:"uni",label:"Uni",c:"#4f8fda"},
  {k:"admin",label:"Admin",c:"#8a6d5a"},
  {k:"errands",label:"Errands",c:"#1fa392"},
  {k:"money",label:"Money",c:"#62a43a"},
  {k:"health",label:"Health",c:"#e3559a"},
  {k:"other",label:"Other",c:"#9a91ad"}
];
// How urgent a reminder is: none, !, !!, !!!
const URG=[{m:"",label:"Not urgent",c:""},{m:"!",label:"A bit urgent",c:"#e3a51b"},{m:"!!",label:"Urgent",c:"#e0823d"},{m:"!!!",label:"Very urgent",c:"#d9534f"}];
const PALETTE=["#f2789a","#e3559a","#d9534f","#e0823d","#f2b632","#62a43a","#1fa392","#4fb3d9","#4f8fda","#5a6fd8","#8f5fe8","#b07cc6","#8a6d5a","#9a91ad"];
const DEF_TITLE="Reel Lilies";
const REPEATS=[["none","Doesn't repeat"],["daily","Every day"],["weekdays","Every weekday (Mon–Fri)"],["weekly","Every week"],["biweekly","Every 2 weeks"],["monthly","Every month"]];
const DOW=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const STEPS=["To do","Editing","Ready","Posted"];
const FIELDS=["title","recorded","category","status","uploadDate","uploadTime","notes","created"];
const LISTS={etypes:{name:"Event types",one:"event type",def:DEF_ETYPES,thing:"event",none:"No type"},
  mcats:{name:"Reminder categories",one:"reminder category",def:DEF_MCATS,thing:"reminder",none:"No category"},
  rcats:{name:"Reel categories",one:"reel category",def:DEF_RCATS,thing:"reel",none:"No category"}};
const okColor=c=>/^#[0-9a-f]{6}$/i.test(c||"");
function cleanTypes(list,def){if(!Array.isArray(list))return def.map(x=>({...x}));const seen=new Set();
  return list.filter(x=>x&&typeof x.k==="string"&&x.k&&!seen.has(x.k)&&seen.add(x.k)).slice(0,40).map(x=>({k:x.k.slice(0,40),label:String(x.label||"").slice(0,40)||"Untitled",c:okColor(x.c)?x.c:"#9a91ad"}))}
function cleanPrefs(o){o=o&&typeof o==="object"?o:{};const t=String(o.title||"").trim().slice(0,40);
  return{title:t||DEF_TITLE,etypes:cleanTypes(o.etypes,DEF_ETYPES),mcats:cleanTypes(o.mcats,DEF_MCATS),rcats:cleanTypes(o.rcats,DEF_RCATS)}}
let prefs=cleanPrefs((()=>{try{return JSON.parse(localStorage.getItem("prefs")||"null")}catch(_){return null}})());
const NOCAT={k:"",label:"No category",c:"#9a91ad"};
const catOf=k=>prefs.rcats.find(c=>c.k===k)||NOCAT;
const ecat=e=>prefs.etypes.find(c=>c.k===e.category)||{...NOCAT,label:"No type"};
const mcat=m=>prefs.mcats.find(c=>c.k===m.category)||NOCAT;
const defMcat=()=>(prefs.mcats.find(c=>c.k==="other")||prefs.mcats[0]||{}).k||"";
const opts=(list,cur,none)=>(list.some(o=>o.k===cur)?"":`<option value="${esc(cur)}" selected>${esc(none)}</option>`)+list.map(o=>`<option value="${esc(o.k)}" ${o.k===cur?"selected":""}>${esc(o.label)}</option>`).join("");

/* ---- little helpers ---- */
const esc=s=>String(s??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const pad=n=>String(n).padStart(2,"0");
const iso=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const todayISO=()=>iso(new Date());
const parse=s=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||"");return m?new Date(+m[1],m[2]-1,+m[3]):null};
const addDays=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return iso(d)};
const fmt=s=>{const d=parse(s);return d?d.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"}):""};
const fmtDay=s=>{const d=parse(s);return d?d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}):""};
const ago=s=>{const d=parse(s);if(!d)return"";const n=Math.round((parse(todayISO())-d)/864e5);
  if(n<0)return"in the future";if(n===0)return"today";if(n===1)return"yesterday";if(n<14)return n+" days ago";if(n<60)return Math.floor(n/7)+" weeks ago";return Math.floor(n/30)+" months ago"};
const mins=t=>{const m=/^(\d\d):(\d\d)$/.exec(t||"");return m?(+m[1])*60+(+m[2]):0};
const hm=m=>m>=1440?"23:59":pad(Math.floor(m/60))+":"+pad(m%60);
const plusHour=t=>hm(Math.min(mins(t||"09:00")+60,1439));
const weekStart=d=>{const x=new Date(d);x.setDate(x.getDate()-x.getDay());return x};
const ICON={"To do":"lily-bud","Editing":"lily-half","Ready":"lily","Posted":"lily-frog"};
const icon=r=>ICON[r.status]||"lily-bud";
const calm=()=>{try{return matchMedia("(prefers-reduced-motion: reduce)").matches}catch(_){return false}};
const newId=()=>(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2)).replace(/-/g,"").slice(0,20);
const store={get:k=>{try{return localStorage.getItem(k)}catch(_){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(_){}}};
const urgMark=n=>n?`<b class="urg u${n}" title="${URG[n].label}">${URG[n].m}</b>`:"";
// "Pay rent !!" or "!! Pay rent" -> urgency 2
function bang(t){let m=/\s*(!{1,3})\s*$/.exec(t);if(m&&t.slice(0,m.index).trim())return{title:t.slice(0,m.index).trim(),urgency:m[1].length};
  m=/^(!{1,3})\s*/.exec(t);if(m&&t.slice(m[0].length).trim())return{title:t.slice(m[0].length).trim(),urgency:m[1].length};return{title:t,urgency:0}}
let bloomId=null;

let reels=[],events=[],reminders=[];let mode="month";let sort="old";let show="all";let loaded=false;
let cursor=new Date();let openId=null,openOcc="",quickDay="",quickTime="",quickKind="ev",settingsOpen=false,colorFor="";
const confirmDel={};let pending=false;
const main=document.getElementById("main"),note=document.getElementById("note"),scrim=document.getElementById("scrim"),sheet=document.getElementById("sheet");

function clean(o){const r={id:String(o.id||newId())};
  for(const f of FIELDS)r[f]=o[f]==null?"":String(o[f]);
  if(!r.title.trim())r.title="Untitled reel";
  if(!STEPS.includes(r.status))r.status="To do";if(!/^\d\d:\d\d$/.test(r.uploadTime))r.uploadTime="20:00";
  if(r.uploadDate&&!parse(r.uploadDate))r.uploadDate="";if(!r.created)r.created=new Date().toISOString();
  return r}
function cleanEv(o){const s=k=>o[k]==null?"":String(o[k]);const t=k=>/^\d\d:\d\d$/.test(s(k))?s(k):"";
  return{id:String(o.id||newId()),title:s("title").trim()?s("title"):"Untitled event",date:parse(s("date"))?s("date"):"",allDay:!!o.allDay,
    start:t("start")||"09:00",end:t("end"),location:s("location"),bring:s("bring"),notes:s("notes"),
    category:s("category"),repeat:REPEATS.some(r=>r[0]===o.repeat)?o.repeat:"none",
    days:Array.isArray(o.days)?[...new Set(o.days.map(Number).filter(n=>n>=0&&n<7))]:[],until:parse(s("until"))?s("until"):"",
    skip:Array.isArray(o.skip)?o.skip.filter(x=>parse(x)):[],seriesId:s("seriesId"),created:s("created")||new Date().toISOString()}}
function cleanRem(o){const s=k=>o[k]==null?"":String(o[k]);const u=Math.round(Number(o.urgency));const date=parse(s("date"))?s("date"):"";
  return{id:String(o.id||newId()),title:s("title").trim()?s("title"):"Untitled reminder",done:!!o.done,doneAt:s("doneAt"),
    date,time:date&&/^\d\d:\d\d$/.test(s("time"))?s("time"):"",urgency:u>=0&&u<=3?u:0,category:s("category"),notes:s("notes"),created:s("created")||new Date().toISOString()}}
// Old versions let events sit in the pond without a date. Those are reminders now.
function remFromEv(e){const lbl=ecat(e).label.toLowerCase();const c=prefs.mcats.find(x=>x.label.toLowerCase()===lbl);
  return cleanRem({id:e.id,title:e.title,notes:[e.location&&"Where: "+e.location,e.bring&&"Before: "+e.bring,e.notes].filter(Boolean).join("\n"),
    category:c?c.k:defMcat(),urgency:0,created:e.created})}

/* ---- repeating events ---- */
function occursOn(e,k){
  if(!e.date)return false;
  if(e.repeat==="none")return e.date===k;
  if(k<e.date||(e.until&&k>e.until)||e.skip.includes(k))return false;
  const d=parse(k),s=parse(e.date);
  switch(e.repeat){
    case"daily":return true;
    case"weekdays":return d.getDay()>0&&d.getDay()<6;
    case"weekly":case"biweekly":{const days=e.days.length?e.days:[s.getDay()];if(!days.includes(d.getDay()))return false;
      if(e.repeat==="weekly")return true;return Math.round((weekStart(d)-weekStart(s))/(7*864e5))%2===0}
    case"monthly":return d.getDate()===s.getDate();
  }return false}
const repLabel=e=>{if(e.repeat==="weekly"||e.repeat==="biweekly"){const days=(e.days.length?e.days:[parse(e.date)?.getDay()??1]).slice().sort((a,b)=>((a+6)%7)-((b+6)%7));
    return (e.repeat==="weekly"?"Every ":"Every other ")+days.map(d=>DOW[d]).join(", ")}
  return (REPEATS.find(r=>r[0]===e.repeat)||REPEATS[0])[1]};
const evTime=e=>e.allDay?"All day":e.start+(e.end?"–"+e.end:"");
const evDur=e=>{if(e.allDay)return 60;const d=mins(e.end)-mins(e.start);return d>0?d:60};

/* ---- sync (Firebase: saved on this device first, synced when online) ---- */
const configured=!!(firebaseConfig&&firebaseConfig.apiKey&&!/PASTE/i.test(firebaseConfig.apiKey));
let fb=null,auth=null,db=null,user=null,unsubs=[];
const ref=(col,id)=>doc(db,"users",user.uid,col,id);
function locate(id){let r=reels.find(x=>x.id===id);if(r)return{r,col:"reels"};r=events.find(x=>x.id===id);if(r)return{r,col:"events"};
  r=reminders.find(x=>x.id===id);return r?{r,col:"reminders"}:null}
const dirty={},timers={};
function failed(e){note.textContent=e&&e.code==="permission-denied"?"Couldn't save: you're signed out or the database rules are blocking this. Try signing in again.":"Couldn't save that change. It'll retry when you're back online."}
function push(id){delete timers[id];const f=locate(id);delete dirty[id];if(!f||!user)return;
  const {id:_,...body}=f.r;setDoc(ref(f.col,id),body).catch(failed)}
function save(id,patch,delay=0){const f=locate(id);if(!f)return;Object.assign(f.r,patch);dirty[id]={...dirty[id],...patch};
  clearTimeout(timers[id]);if(delay)timers[id]=setTimeout(()=>push(id),delay);else push(id)}
// Save only if something actually changes. Returns true if it did.
function change(id,patch){const f=locate(id);if(!f||Object.keys(patch).every(k=>f.r[k]===patch[k]))return false;save(id,patch);return true}
function remove(id){const f=locate(id);if(!f)return;
  if(f.col==="reels")reels=reels.filter(x=>x!==f.r);else if(f.col==="events")events=events.filter(x=>x!==f.r);else reminders=reminders.filter(x=>x!==f.r);
  clearTimeout(timers[id]);delete timers[id];delete dirty[id];if(openId===id)openId=null;if(user)deleteDoc(ref(f.col,id)).catch(failed)}
function addEvent(e){e=cleanEv(e);events.push(e);push(e.id);return e}
function addRem(m){m=cleanRem(m);reminders.push(m);push(m.id);return m}
function addReel(o){const r=clean({id:newId(),recorded:todayISO(),category:(prefs.rcats[0]||{}).k||"",status:"To do",uploadDate:"",uploadTime:"20:00",created:new Date().toISOString(),...o});reels.push(r);push(r.id);return r}
addEventListener("pagehide",()=>Object.keys(timers).forEach(id=>{clearTimeout(timers[id]);push(id)}));
function toggleDone(id,x,y){const f=locate(id);if(!f||f.col!=="reminders")return;const d=!f.r.done;
  save(id,{done:d,doneAt:d?new Date().toISOString():""});if(d){bloom(id);flyAway(x,y,mcat(f.r).c)}render()}
// Tick boxes work everywhere (pond, calendar, cards, Upcoming) and never start a drag.
document.addEventListener("click",e=>{const c=e.target.closest&&e.target.closest("[data-check]");if(!c)return;e.preventDefault();e.stopPropagation();
  const b=c.getBoundingClientRect();toggleDone(c.dataset.check,b.left+b.width/2,b.top+b.height/2)},true);

/* ---- the add form ---- */
const dock=document.getElementById("dock");let dockKind=["ev","rem","reel"].includes(store.get("dockKind"))?store.get("dockKind"):"ev";
const $=id=>document.getElementById(id);
function fillSelects(){for(const[id,list]of[["nCat",prefs.rcats],["nECat",prefs.etypes],["nMCat",prefs.mcats]]){const el=$(id);const cur=el.value;
  el.innerHTML=list.map(c=>`<option value="${esc(c.k)}">${esc(c.label)}</option>`).join("");if(list.some(c=>c.k===cur))el.value=cur}}
function applyTitle(){document.querySelectorAll(".appName").forEach(el=>el.textContent=prefs.title);document.title=prefs.title}
fillSelects();applyTitle();
$("nRec").value=todayISO();$("nDate").value=todayISO();
const KIND={ev:{lbl:"New event",ph:"e.g. Economics lecture",btn:"Add event"},rem:{lbl:"New reminder",ph:"e.g. Email tutor about the essay",btn:"Add reminder"},reel:{lbl:"New reel",ph:"e.g. Talking about my morning routine",btn:"Add lily"}};
function setKind(k){dockKind=k;store.set("dockKind",k);dock.className="dock "+k;
  document.querySelectorAll("#dockKind button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.kind===k));
  dock.querySelectorAll("[data-for]").forEach(f=>{const on=f.dataset.for===k&&!(f.id==="dmore"&&!moreOpen());f.hidden=!on;f.querySelectorAll("input,select,textarea").forEach(i=>i.disabled=!on)});
  if(k==="ev")syncDockRepeat();
  $("nTitleLbl").textContent=KIND[k].lbl;$("nTitle").placeholder=KIND[k].ph;$("nBtn").textContent=KIND[k].btn}
// All the event details right in the add bar (folds away with "Fewer details").
const moreOpen=()=>store.get("dockMore")!=="0";
$("nRep").innerHTML=REPEATS.map(([k,l])=>`<option value="${k}">${esc(l)}</option>`).join("");
let dockDays=[];
const dockDow=()=>(parse($("nDate").value)||new Date()).getDay();
function syncDockRepeat(){const r=$("nRep").value,wk=r==="weekly"||r==="biweekly",on=moreOpen()&&dockKind==="ev";
  $("nUntilL").hidden=!on||r==="none";$("nDays").hidden=!on||!wk;
  const days=dockDays.length?dockDays:[dockDow()];
  $("nDays").innerHTML=[1,2,3,4,5,6,0].map(d=>`<button type="button" data-ddow="${d}" aria-pressed="${days.includes(d)}">${DOW[d]}</button>`).join("");
  $("moreBtn").textContent=moreOpen()?"Fewer details ▴":"More details: place, repeats, what to bring ▾";$("moreBtn").setAttribute("aria-expanded",moreOpen())}
$("nRep").addEventListener("change",syncDockRepeat);
$("nDate").addEventListener("change",()=>{if(!dockDays.length)syncDockRepeat()});
$("nDays").addEventListener("click",e=>{const b=e.target.closest("[data-ddow]");if(!b)return;const d=+b.dataset.ddow;const cur=dockDays.length?dockDays:[dockDow()];
  const next=cur.includes(d)?cur.filter(x=>x!==d):[...cur,d];if(next.length){dockDays=next;syncDockRepeat()}});
$("nTime").addEventListener("change",()=>{const st=$("nTime").value,en=$("nEnd").value;if(st&&(!en||en<=st))$("nEnd").value=plusHour(st);if(!st)$("nEnd").value=""});
$("moreBtn").addEventListener("click",()=>{store.set("dockMore",moreOpen()?"0":"1");setKind(dockKind)});
setKind(dockKind);
$("dockKind").addEventListener("click",e=>{const b=e.target.closest("[data-kind]");if(b)setKind(b.dataset.kind)});
dock.addEventListener("submit",e=>{
  e.preventDefault();if(!user){showAuth();return}
  const t=$("nTitle");if(!t.value.trim())return;let id;
  if(dockKind==="ev"){const tm=$("nTime").value,en=$("nEnd").value;const date=$("nDate").value||todayISO();const rep=$("nRep").value;
    const ev=addEvent({title:t.value.trim(),date,allDay:!tm,start:tm||"09:00",end:tm?(en&&en>tm?en:plusHour(tm)):"",category:$("nECat").value,
      location:$("nLoc").value.trim(),bring:$("nBring").value,notes:$("nNotes").value,repeat:rep,
      days:rep==="weekly"||rep==="biweekly"?(dockDays.length?dockDays:[parse(date).getDay()]):[],until:rep!=="none"&&$("nUntil").value>=date?$("nUntil").value:""});id=ev.id;
    for(const x of ["nTime","nEnd","nLoc","nBring","nNotes","nUntil"])$(x).value="";$("nRep").value="none";dockDays=[];syncDockRepeat();
    note.textContent=`Added on ${fmtDay(date)}${rep!=="none"?", repeating "+repLabel(ev).replace(/^E/,"e"):""}. Tap it on the calendar to change anything.`}
  else if(dockKind==="rem"){const b=bang(t.value.trim());const date=$("nRDate").value;const urg=+$("nUrg").value||b.urgency;
    id=addRem({title:b.title,date,time:date?$("nRTime").value:"",urgency:urg,category:$("nMCat").value}).id;
    $("nRTime").value="";$("nUrg").value="0";note.textContent=date?`Reminder added on ${fmtDay(date)}.`:"Reminder added to the pond. Tick it off when it's done, or drag it onto a day."}
  else{id=addReel({title:t.value.trim(),recorded:$("nRec").value||todayISO(),category:$("nCat").value}).id;note.textContent="Added to the pond. Drag it onto a day to schedule it."}
  t.value="";bloom(id);render();
});

/* ---- what's shown ---- */
const showing=k=>show==="all"||show===k;
const byRec=(a,b)=>((a.recorded||"9")+(a.created||"")).localeCompare((b.recorded||"9")+(b.created||""));
const byUrg=(a,b)=>(a.done-b.done)||(b.urgency-a.urgency)||a.created.localeCompare(b.created);
function itemsByDay(a,b){const m={};const add=(k,it)=>(m[k]=m[k]||[]).push(it);
  if(showing("reels"))for(const r of reels)if(r.uploadDate&&r.uploadDate>=a&&r.uploadDate<=b)add(r.uploadDate,{type:"reel",r,occ:r.uploadDate,time:r.uploadTime||"20:00"});
  if(showing("rems"))for(const r of reminders)if(r.date&&r.date>=a&&r.date<=b)add(r.date,{type:"rem",r,occ:r.date,time:r.time});
  if(showing("events"))for(let k=a;k<=b;k=addDays(k,1))for(const e of events)if(occursOn(e,k))add(k,{type:"ev",r:e,occ:k,time:e.allDay?"":e.start});
  const rank=it=>it.type==="rem"&&!it.time?(it.r.done?"0":"!"+(9-it.r.urgency)):"";
  for(const k in m)m[k].sort((x,y)=>x.time.localeCompare(y.time)||rank(x).localeCompare(rank(y)));return m}
const colorOf=it=>it.type==="ev"?ecat(it.r).c:it.type==="rem"?mcat(it.r).c:catOf(it.r.category).c;
const ck=(m,big)=>`<button type="button" class="ck${big?" big":""}" data-check="${esc(m.id)}" aria-pressed="${m.done}" aria-label="${m.done?"Mark not done":"Mark done"}: ${esc(m.title)}"><svg class="df" aria-hidden="true"><use href="#dfly"/></svg></button>`;

/* ---- reel card ---- */
function card(r){
  const c=catOf(r.category);const st=r.status||"To do";
  const when=!r.uploadDate?`<span style="color:var(--muted)">Drag onto the calendar or pick an upload date.</span>`
    :`<span class="ok">Posting ${esc(fmtDay(r.uploadDate))}, ${esc(r.uploadTime||"20:00")}</span><button type="button" class="link" data-act="unplan">Back to the pond</button>`;
  return `<article class="isle${st==="Posted"?" done":""}" data-id="${esc(r.id)}" style="--c:${c.c}">
    <div class="top"><svg aria-hidden="true" class="${bloomId===r.id?"pop":""}"><use href="#${icon(r)}"/></svg>
      <select data-f="category" aria-label="Category">${opts(prefs.rcats,r.category,"No category")}</select></div>
    <input class="title" data-f="title" value="${esc(r.title)}" aria-label="Reel name" maxlength="140">
    <div class="rec">Recorded <input type="date" data-f="recorded" value="${esc(r.recorded)}" aria-label="Date recorded"><span>${esc(ago(r.recorded))}</span></div>
    <div class="steps" role="group" aria-label="Status">${STEPS.map(s=>`<button type="button" data-status="${s}" class="${s===st?"on":""}" aria-pressed="${s===st}">${s}</button>`).join("")}</div>
    <div class="when"><label class="f">Upload on<input type="date" data-f="uploadDate" value="${esc(r.uploadDate)}"></label>
      <label class="f">at<input type="time" data-f="uploadTime" value="${esc(r.uploadTime||"20:00")}"></label></div>
    <div class="calrow">${when}</div>
    <details ${r.notes?"open":""}><summary>Notes</summary><textarea data-f="notes" aria-label="Notes" placeholder="Caption ideas, audio, hashtags…">${esc(r.notes)}</textarea></details>
    <div class="foot">${delFoot(r.id,"Delete this reel?","Delete","Delete reel")}</div>
  </article>`;
}
const delFoot=(id,q,yes,ask)=>confirmDel[id]?`<span>${q}</span><button type="button" class="btn small" data-act="delete">${yes}</button><button type="button" class="link" data-act="keep">Keep</button>`:`<button type="button" class="link" data-act="askdel">${ask}</button>`;

/* ---- event card ---- */
function evCard(e,occ){
  const c=ecat(e);const rep=e.repeat!=="none";const wk=e.repeat==="weekly"||e.repeat==="biweekly";
  const days=e.days.length?e.days:[parse(e.date)?.getDay()??1];
  const foot=(rep&&occ&&!confirmDel[e.id]?`<button type="button" class="btn small light" data-act="skip">Skip just ${esc(fmtDay(occ))}</button>`:"")+
    delFoot(e.id,rep?"Delete every repeat of this event?":"Delete this event?",rep?"Delete all":"Delete",rep?"Delete all repeats":"Delete event");
  return `<article class="isle evcard" data-id="${esc(e.id)}" data-occ="${esc(occ||"")}" style="--c:${c.c}">
    <div class="top"><svg aria-hidden="true" class="${bloomId===e.id?"pop":""}"><use href="#padtop"/></svg>
      <select data-f="category" aria-label="Type">${opts(prefs.etypes,e.category,"No type")}</select></div>
    <input class="title" data-f="title" value="${esc(e.title)}" aria-label="Event name" maxlength="140">
    ${rep&&occ?`<p class="occ">${esc(fmtDay(occ))} · ${esc(repLabel(e))}</p>`:""}
    <div class="when"><label class="f">${rep?"First date":"Date"}<input type="date" data-f="date" value="${esc(e.date)}" required></label>
      <label class="f chk"><input type="checkbox" data-f="allDay" ${e.allDay?"checked":""}> All day</label></div>
    ${e.allDay?"":`<div class="when"><label class="f">From<input type="time" data-f="start" value="${esc(e.start)}"></label><label class="f">To<input type="time" data-f="end" value="${esc(e.end)}"></label></div>`}
    <label class="f">Location<input data-f="location" value="${esc(e.location)}" placeholder="e.g. Bush House, room 2.01" maxlength="200"></label>
    ${e.location.trim()?`<a class="maplink" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.location)}" target="_blank" rel="noopener">Open in Maps ↗</a>`:""}
    <label class="f">Repeats<select data-f="repeat">${REPEATS.map(([k,l])=>`<option value="${k}" ${k===e.repeat?"selected":""}>${esc(l)}</option>`).join("")}</select></label>
    ${wk?`<div class="days" role="group" aria-label="On these days">${[1,2,3,4,5,6,0].map(d=>`<button type="button" data-dow="${d}" aria-pressed="${days.includes(d)}">${DOW[d]}</button>`).join("")}</div>`:""}
    ${rep?`<label class="f">Until (empty = keeps going)<input type="date" data-f="until" value="${esc(e.until)}"></label>`:""}
    ${rep&&e.skip.length?`<p class="hint">Skipped: ${e.skip.slice().sort().map(k=>esc(fmtDay(k))).join(", ")} <button type="button" class="link" data-act="unskip">Bring back</button></p>`:""}
    <label class="f">Before you go<textarea data-f="bring" placeholder="What to bring, what to do beforehand…">${esc(e.bring)}</textarea></label>
    <details ${e.notes?"open":""}><summary>Notes</summary><textarea data-f="notes" aria-label="Notes" placeholder="Anything else…">${esc(e.notes)}</textarea></details>
    <div class="foot">${foot}</div>
  </article>`;
}

/* ---- reminder card ---- */
function remCard(m){const c=mcat(m);const late=!m.done&&m.date&&m.date<todayISO();
  return `<article class="isle remcard${m.done?" done":""}" data-id="${esc(m.id)}" style="--c:${c.c}">
    <div class="top">${ck(m,true)}<span class="donelbl">${m.done?"Done":"To do"}</span>
      <select data-f="category" aria-label="Category">${opts(prefs.mcats,m.category,"No category")}</select></div>
    <input class="title" data-f="title" value="${esc(m.title)}" aria-label="Reminder" maxlength="140">
    <div class="urgs" role="group" aria-label="How urgent">${URG.map((u,i)=>`<button type="button" data-urg="${i}" class="u${i}" aria-pressed="${m.urgency===i}" title="${u.label}">${u.m||"Not urgent"}</button>`).join("")}</div>
    <div class="when"><label class="f">Due<input type="date" data-f="date" value="${esc(m.date)}"></label>
      <label class="f">Time (optional)<input type="time" data-f="time" value="${esc(m.time)}"></label></div>
    <div class="calrow">${m.date?`<span class="${late?"late":"ok"}">${late?"Overdue: was due ":"Due "}${esc(fmtDay(m.date))}${m.time?", "+esc(m.time):""}</span><button type="button" class="link" data-act="unplan">Back to the pond</button>`
      :`<span style="color:var(--muted)">No date: it's waiting in the Reminders pond.</span>`}</div>
    <details ${m.notes?"open":""}><summary>Notes</summary><textarea data-f="notes" aria-label="Notes" placeholder="Links, details, who to ask…">${esc(m.notes)}</textarea></details>
    <div class="foot">${delFoot(m.id,"Delete this reminder?","Delete","Delete reminder")}</div>
  </article>`}

/* ---- quick add (tap a day or a time) ---- */
const urgOpts=()=>URG.map((u,i)=>`<option value="${i}">${u.m?u.m+" ":""}${u.label}</option>`).join("");
function quickCard(k,t){const ev=quickKind==="ev";
  return `<form class="isle qadd" id="qadd">
    <div class="seg dockseg" role="group" aria-label="What are you adding?">${[["ev","Event"],["rem","Reminder"]].map(([x,l])=>`<button type="button" data-qkind="${x}" aria-pressed="${quickKind===x}">${l}</button>`).join("")}</div>
    <h3>${esc(fmtDay(k))}${t?" · "+esc(t):""}</h3>
    <label class="f">What<input id="qTitle" required maxlength="140" placeholder="e.g. Seminar, dinner, dentist"></label>
    <div class="row2"><label class="f"><span data-for="ev" ${ev?"":"hidden"}>From</span><span data-for="rem" ${ev?"hidden":""}>Time (optional)</span><input id="qStart" type="time" value="${esc(t)}"></label>
      <label class="f" data-for="ev" ${ev?"":"hidden"}>To<input id="qEnd" type="time" value="${t?esc(plusHour(t)):""}"></label>
      <label class="f" data-for="rem" ${ev?"hidden":""}>How urgent<select id="qUrg">${urgOpts()}</select></label></div>
    <label class="f" data-for="ev" ${ev?"":"hidden"}>Type<select id="qCat">${prefs.etypes.map(o=>`<option value="${esc(o.k)}">${esc(o.label)}</option>`).join("")}</select></label>
    <label class="f" data-for="rem" ${ev?"hidden":""}>Category<select id="qMCat">${prefs.mcats.map(o=>`<option value="${esc(o.k)}" ${o.k===defMcat()?"selected":""}>${esc(o.label)}</option>`).join("")}</select></label>
    <p class="hint" data-for="ev" ${ev?"":"hidden"}>Leave the times empty for an all-day event. You can add a location, repeats and what to bring next.</p>
    <button class="btn" type="submit">${ev?"Add event":"Add reminder"}</button>
  </form>`}
function setQKind(k){quickKind=k;const f=$("qadd");if(!f)return;
  f.querySelectorAll("[data-qkind]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.qkind===k));
  f.querySelectorAll("[data-for]").forEach(el=>el.hidden=el.dataset.for!==k);
  f.querySelector("button[type=submit]").textContent=k==="ev"?"Add event":"Add reminder";
  $("qTitle").placeholder=k==="ev"?"e.g. Seminar, dinner, dentist":"e.g. Hand in essay, call the bank"}
sheet.addEventListener("click",e=>{const b=e.target.closest("[data-qkind]");if(b){setQKind(b.dataset.qkind);$("qTitle").focus()}});
sheet.addEventListener("submit",e=>{if(e.target.id!=="qadd")return;e.preventDefault();if(!user){showAuth();return}
  const t=$("qTitle").value.trim();if(!t)return;const st=$("qStart").value,en=$("qEnd").value;
  if(quickKind==="rem"){const b=bang(t);const m=addRem({title:b.title,date:quickDay,time:st,urgency:+$("qUrg").value||b.urgency,category:$("qMCat").value});
    note.textContent=`Reminder added on ${fmtDay(quickDay)}.`;quickDay="";bloom(m.id);document.activeElement&&document.activeElement.blur();render();return}
  const ev=addEvent({title:t,date:quickDay,allDay:!st,start:st||"09:00",end:st?(en&&en>st?en:plusHour(st)):"",category:$("qCat").value});
  quickDay="";bloom(ev.id);openId=ev.id;openOcc=ev.date;document.activeElement&&document.activeElement.blur();render()});

/* ---- the two ponds ---- */
const POND={rem:{title:"Reminders",hint:"Things to sort out. Tap a dragonfly when it's done and it flies off, or drag one onto the calendar once you know when. End one with !, !! or !!! to mark how urgent.",ph:"Add a reminder…",empty:"No dragonflies buzzing. Nothing to sort out."},
  reel:{title:"Reels to post",hint:"Everything you've filmed that isn't scheduled yet, oldest first. Drag one onto the day you'll post it.",ph:"Add a reel you've filmed…",empty:"Every reel has a day. Nice."}};
const pondShut=k=>{const v=store.get("pondShut-"+k);return v===null?(k==="reel"&&innerWidth<900):v==="1"};
function pondBox(k){const P=POND[k];const items=k==="rem"?reminders.filter(m=>!m.date).sort(byUrg):reels.filter(r=>!r.uploadDate&&r.status!=="Posted").sort(byRec);
  const open=k==="rem"?items.filter(m=>!m.done).length:items.length;const done=items.length-open;const shut=pondShut(k);
  return `<section class="harbour pond-${k}${shut?" shut":""}" data-tray="${k}">
    <button type="button" class="pondhead" data-pond="${k}" aria-expanded="${!shut}"><h3>${P.title} · ${open}</h3><span aria-hidden="true">${shut?"▸":"▾"}</span></button>
    ${shut?"":`<p>${P.hint}</p><form class="pondadd" data-kind="${k}"><input aria-label="${P.ph}" placeholder="${P.ph}" maxlength="140"><button class="btn small" type="submit" aria-label="Add">+</button></form>
    <div class="list">${items.map(x=>k==="rem"?remPill(x):pill(x)).join("")||`<p>${P.empty}</p>`}</div>
    ${done?`<button type="button" class="link cleardone" data-cleardone>Clear ${done} done</button>`:""}`}</section>`}
main.addEventListener("submit",e=>{const f=e.target.closest(".pondadd");if(!f)return;e.preventDefault();if(!user){showAuth();return}
  const inp=f.querySelector("input");const t=inp.value.trim();if(!t)return;let id;
  if(f.dataset.kind==="rem"){const b=bang(t);id=addRem({title:b.title,urgency:b.urgency,category:defMcat()}).id}
  else id=addReel({title:t}).id;
  inp.value="";inp.blur();pending=false;bloom(id);render();const again=main.querySelector(`.pondadd[data-kind="${f.dataset.kind}"] input`);again&&again.focus()});

/* ---- customise: name, event types, reminder categories, reel categories ---- */
let prefsTimer=0;
function savePrefs(delay=0){store.set("prefs",JSON.stringify(prefs));fillSelects();applyTitle();clearTimeout(prefsTimer);
  const go=()=>{prefsTimer=0;if(user)setDoc(doc(db,"users",user.uid,"settings","prefs"),prefs).catch(failed)};
  if(delay)prefsTimer=setTimeout(go,delay);else go()}
function typeRows(list){return prefs[list].map(t=>`<div class="trow" data-list="${list}" data-k="${esc(t.k)}" style="--c:${t.c}">
    <button type="button" class="sw" data-act="pick" aria-label="Colour for ${esc(t.label)}" aria-expanded="${colorFor===list+":"+t.k}"></button>
    <input class="tname" value="${esc(t.label)}" maxlength="40" aria-label="Name">
    <button type="button" class="link" data-act="deltype">Remove</button>
    ${colorFor===list+":"+t.k?`<div class="palette">${PALETTE.map(c=>`<button type="button" class="sw${c===t.c?" on":""}" style="--c:${c}" data-color="${c}" aria-label="Colour ${c}"></button>`).join("")}</div>`:""}
  </div>`).join("")}
function settingsCard(){return `<div class="isle settings" id="settingsCard">
    <h3>Customise</h3>
    <label class="f">Calendar name<input id="sTitle" value="${esc(prefs.title)}" maxlength="40"></label>
    ${Object.entries(LISTS).map(([k,L])=>`<h4>${L.name}</h4><div class="tlist">${typeRows(k)}</div>
    <button type="button" class="btn small light" data-act="addtype" data-list="${k}">+ Add ${L.one}</button>`).join("")}
    <p class="hint">Tap a colour dot to change it. Changes sync to all your devices.</p></div>`}
function openSettings(){if(!user){showAuth();return}openId=null;quickDay="";settingsOpen=true;render()}
$("customBtn").addEventListener("click",openSettings);
$("renameBtn").addEventListener("click",()=>{openSettings();setTimeout(()=>{const t=$("sTitle");t&&(t.focus(),t.select())},0)});
sheet.addEventListener("input",e=>{if(!settingsOpen)return;const el=e.target;
  if(el.id==="sTitle"){prefs.title=el.value.trim().slice(0,40)||DEF_TITLE;savePrefs(700);return}
  if(el.classList.contains("tname")){const row=el.closest(".trow");const t=prefs[row.dataset.list].find(x=>x.k===row.dataset.k);if(t){t.label=el.value.slice(0,40)||"Untitled";savePrefs(700)}}});
sheet.addEventListener("click",e=>{if(!settingsOpen)return;
  const add=e.target.closest("[data-act=addtype]");if(add){const list=add.dataset.list;const n=prefs[list].length;
    prefs[list].push({k:"t"+newId().slice(0,10),label:list==="etypes"?"New type":"New category",c:PALETTE[(n*5)%PALETTE.length]});savePrefs();render();
    const ins=sheet.querySelectorAll(`.trow[data-list="${list}"] .tname`);const last=ins[ins.length-1];last&&(last.focus(),last.select());return}
  const row=e.target.closest(".trow");if(!row)return;const list=row.dataset.list;const t=prefs[list].find(x=>x.k===row.dataset.k);if(!t)return;
  const col=e.target.closest("[data-color]");if(col){t.c=col.dataset.color;colorFor="";savePrefs();render();return}
  const a=e.target.closest("[data-act]");if(!a)return;
  if(a.dataset.act==="pick"){colorFor=colorFor===list+":"+t.k?"":list+":"+t.k;render()}
  else if(a.dataset.act==="deltype"){const L=LISTS[list];
    if(prefs[list].length<=1){note.textContent="Keep at least one.";return}
    const used=(list==="etypes"?events:list==="mcats"?reminders:reels).filter(x=>x.category===t.k).length;
    if(used&&!confirm(`${used} ${L.thing}${used>1?"s use":" uses"} "${t.label}". Remove it anyway? ${used>1?"They":"It"}'ll show as "${L.none}" until you pick another.`))return;
    prefs[list]=prefs[list].filter(x=>x!==t);savePrefs();render()}});

/* ---- calendar pieces ---- */
const pill=r=>{const c=catOf(r.category);return `<div class="pill" data-kind="reel" data-drag="${esc(r.id)}" data-occ="" tabindex="0" role="button" aria-label="${esc(r.title)}, drag onto a day" style="--c:${c.c}"><svg aria-hidden="true" class="${bloomId===r.id?"pop":""}"><use href="#${icon(r)}"/></svg><div><span class="t">${esc(r.title)}</span><small>Reel · filmed ${esc(fmt(r.recorded))} · ${esc(ago(r.recorded))}</small></div></div>`};
const remPill=m=>`<div class="pill remp${m.done?" done":""}${bloomId===m.id?" pop":""}" data-kind="rem" data-drag="${esc(m.id)}" data-occ="" tabindex="0" role="button" aria-label="${esc(m.title)}, drag onto a day" style="--c:${mcat(m).c}">${ck(m,true)}<div><span class="t">${esc(m.title)}${urgMark(m.urgency)}</span><small>${esc(mcat(m).label)}${m.notes?" · "+esc(m.notes.split("\n")[0]):""}</small></div></div>`;
function mini(it){const r=it.r;
  if(it.type==="ev")return `<div class="mini evm" data-drag="${esc(r.id)}" data-occ="${it.occ}" tabindex="0" role="button" title="${esc(r.title)}" style="--c:${ecat(r).c}"><svg class="mi${bloomId===r.id?" pop":""}" aria-hidden="true"><use href="#padtop"/></svg><span class="t">${esc(r.title)}</span><time>${esc(evTime(r))}${r.repeat!=="none"?" ↻":""}</time>${r.location?`<span class="loc">${esc(r.location)}</span>`:""}</div>`;
  if(it.type==="rem")return `<div class="mini remm${r.done?" done":""}${!r.done&&r.date<todayISO()?" late":""}" data-drag="${esc(r.id)}" data-occ="" tabindex="0" role="button" title="${esc(r.title)}" style="--c:${mcat(r).c}">${ck(r)}<span class="t">${esc(r.title)}</span>${urgMark(r.urgency)}<time>${r.time?esc(r.time):"Reminder"}</time></div>`;
  return `<div class="mini${r.status==="Posted"?" posted":""}" data-drag="${esc(r.id)}" data-occ="" tabindex="0" role="button" title="${esc(r.title)}" style="--c:${catOf(r.category).c}"><svg class="mi${bloomId===r.id?" pop":""}" aria-hidden="true"><use href="#${icon(r)}"/></svg><span class="t">${esc(r.title)}</span><time>${esc(r.uploadTime||"20:00")}</time></div>`}
function dayCell(d,inMonth,items){
  const k=iso(d),t=todayISO();items=items||[];
  const we=d.getDay()===0||d.getDay()===6;const tint=items.length?`--t:${colorOf(items[0])}`:"";
  const count=items.length>1?`<span class="cnt">${items.length} ${items.every(i=>i.type==="reel")?"lilies":"things"}</span>`:"";
  const water=!items.length&&inMonth&&k>=t?'<svg class="wm" aria-hidden="true"><use href="#padsym"/></svg>':"";
  return `<div class="day${inMonth?"":" out"}${k===t?" today":""}${k<t?" past":""}${we?" we":""}${items.length?" has":""}" data-day="${k}" style="${tint}"><div class="num"><button type="button" class="dnum" data-goday="${k}" aria-label="Open ${esc(fmtDay(k))} in Day view">${d.getDate()}</button>${k===t?'<svg class="frog" aria-label="Today"><use href="#frogsym"/></svg>':count}</div>${items.map(mini).join("")}${water}</div>`;
}
const showSeg=()=>`<div class="seg show" role="group" aria-label="Show">${[["all","Everything"],["events","Events"],["rems","Reminders"],["reels","Reels"]].map(([k,l])=>`<button type="button" data-show="${k}" aria-pressed="${show===k}">${l}</button>`).join("")}</div>`;

/* ---- week and day: a timeline of the whole day ---- */
const H=44; // pixels per hour
let tgTop=null; // remembered scroll position of the timeline
// Lay out timed things in a day so clashes sit side by side.
function layout(items){
  const L=items.map(it=>{const s=mins(it.time);const e=it.type==="ev"?Math.min(s+evDur(it.r),1440):Math.min(s+30,1440);return{it,s,e,ve:Math.max(e,s+30),col:0,n:1}})
    .sort((a,b)=>a.s-b.s||b.e-a.e);
  const out=[];let cl=[],end=-1;
  const flush=()=>{const cols=[];for(const x of cl){let c=cols.findIndex(v=>v<=x.s);if(c<0){c=cols.length;cols.push(0)}cols[c]=x.ve;x.col=c}for(const x of cl)x.n=cols.length;out.push(...cl);cl=[]};
  for(const x of L){if(cl.length&&x.s>=end){flush();end=-1}cl.push(x);end=Math.max(end,x.ve)}flush();return out}
function blk(x){const it=x.it,r=it.r,top=x.s*H/60,h=Math.max(x.ve-x.s,30)*H/60-2;const sh=h<40?" short":"";
  const pos=`top:${top}px;height:${h}px;left:calc(${x.col} * 100% / ${x.n} + 2px);width:calc(100% / ${x.n} - 4px);--c:${colorOf(it)}`;
  const a=`data-drag="${esc(r.id)}" data-occ="${it.type==="ev"?it.occ:""}" data-dur="${x.e-x.s}" tabindex="0" role="button" title="${esc(r.title)}"`;
  if(it.type==="ev")return `<div class="blk ev${sh}" ${a} style="${pos}"><span class="t">${esc(r.title)}${r.repeat!=="none"?" ↻":""}</span><time>${esc(evTime(r))}</time>${r.location?`<span class="loc">${esc(r.location)}</span>`:""}${r.bring?`<span class="loc">Bring: ${esc(r.bring.split("\n")[0])}</span>`:""}</div>`;
  if(it.type==="rem")return `<div class="blk rem${sh}${r.done?" done":""}" ${a} style="${pos}">${ck(r)}<span class="t">${esc(r.title)}${urgMark(r.urgency)}</span><time>${esc(r.time)}</time></div>`;
  return `<div class="blk reel${sh}${r.status==="Posted"?" posted":""}" ${a} style="${pos}"><svg aria-hidden="true"><use href="#${icon(r)}"/></svg><span class="t">${esc(r.title)}</span><time>Post ${esc(r.uploadTime)}</time></div>`}
const nowTop=()=>{const d=new Date();return(d.getHours()*60+d.getMinutes())*H/60};
function timeGrid(days,isDay){
  const ks=days.map(iso),t=todayISO();const m=itemsByDay(ks[0],ks[ks.length-1]);
  const head=days.map((d,i)=>`<button type="button" class="tgday${ks[i]===t?" today":""}" data-goday="${ks[i]}"><small>${d.toLocaleDateString("en-GB",{weekday:isDay?"long":"short"})}</small><b>${d.getDate()}</b></button>`).join("");
  const all=ks.map(k=>`<div class="alld" data-day="${k}" data-allday="1">${(m[k]||[]).filter(it=>!it.time).map(mini).join("")}</div>`).join("");
  const hours=Array.from({length:23},(_,i)=>`<span style="top:${(i+1)*H}px">${pad(i+1)}:00</span>`).join("");
  const cols=days.map((d,i)=>{const k=ks[i];const we=d.getDay()===0||d.getDay()===6;
    return `<div class="tcol${we?" we":""}${k===t?" today":""}${k<t?" past":""}" data-day="${k}" data-tcol="1">${layout((m[k]||[]).filter(it=>it.time)).map(blk).join("")}${k===t?`<div class="now" style="top:${nowTop()}px"></div>`:""}</div>`}).join("");
  return `<div class="tg${isDay?" one":""}" style="--cols:${days.length};--H:${H}px">
    <div class="tgrow tghead"><div class="gut"></div>${head}</div>
    <div class="tgrow tgall"><div class="gut">all day</div>${all}</div>
    <div class="tgscroll"><div class="tgrow tgbody"><div class="gut">${hours}</div>${cols}</div></div></div>`}
setInterval(()=>{const n=main.querySelector(".now");if(n)n.style.top=nowTop()+"px"},60000);
main.addEventListener("scroll",e=>{if(e.target.classList&&e.target.classList.contains("tgscroll"))tgTop=e.target.scrollTop},true);

function calendar(){
  let title,body;
  if(mode==="month"){
    const first=new Date(cursor.getFullYear(),cursor.getMonth(),1);const start=weekStart(first);
    title=first.toLocaleDateString("en-GB",{month:"long",year:"numeric"});
    const days=[];for(let i=0;i<42;i++){const d=new Date(start);d.setDate(start.getDate()+i);if(i===35&&d.getMonth()!==first.getMonth())break;days.push(d)}
    const m=itemsByDay(iso(days[0]),iso(days[days.length-1]));
    body=`<div class="dow">${DOW.map(x=>`<span>${x}</span>`).join("")}</div><div class="month">${days.map(d=>dayCell(d,d.getMonth()===first.getMonth(),m[iso(d)])).join("")}</div>`;
  }else if(mode==="week"){
    const s=weekStart(cursor);const days=Array.from({length:7},(_,i)=>{const d=new Date(s);d.setDate(s.getDate()+i);return d});
    title=s.toLocaleDateString("en-GB",{day:"numeric",month:"short"})+" – "+days[6].toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
    body=timeGrid(days,false);
  }else{
    const d=new Date(cursor.getFullYear(),cursor.getMonth(),cursor.getDate());
    title=d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"long",year:"numeric"});
    body=timeGrid([d],true);
  }
  const ponds=(showing("rems")?pondBox("rem"):"")+(showing("reels")?pondBox("reel"):"");
  return `<div class="bar"><div class="nav"><button type="button" class="iconb" data-nav="-1" aria-label="Previous">‹</button><button type="button" class="iconb" data-nav="1" aria-label="Next">›</button><h2><svg class="mlogo" aria-hidden="true" style="color:${["#f2789a","#8f5fe8","#5aa7e6","#f2b632"][cursor.getMonth()%4]}"><use href="#lily"/></svg>${esc(title)}</h2><button type="button" class="btn small light" data-nav="0">Today</button></div>${showSeg()}</div>
  <div class="board${ponds?"":" nopond"}">${ponds?`<aside class="ponds">${ponds}</aside>`:""}
    <section class="cal" aria-label="Calendar"><svg class="cal-deco" viewBox="0 0 150 56" aria-hidden="true"><use href="#lily" x="0" y="10" width="56" height="46" style="color:#f7a8c4"/><use href="#lily" x="44" y="0" width="66" height="55" style="color:#ffffff"/><use href="#lily" x="98" y="14" width="50" height="42" style="color:#e3d0ff"/></svg>${body}</section></div>`;
}
function arow(it,tm){const r=it.r,ty=it.type;
  const sub=ty==="ev"?[r.location,r.bring&&("Bring: "+r.bring.split("\n")[0])].filter(Boolean).join(" · ")||ecat(r).label
    :ty==="rem"?["Reminder · "+mcat(r).label,r.notes&&r.notes.split("\n")[0]].filter(Boolean).join(" · "):"Reel · "+catOf(r.category).label+" · "+r.status;
  const lead=ty==="rem"?ck(r,true):`<svg aria-hidden="true"><use href="#${ty==="ev"?"padtop":icon(r)}"/></svg>`;
  tm=tm??(ty==="ev"?(r.allDay?"All day":r.start):ty==="rem"?(r.time||""):r.uploadTime);
  return `<div class="arow ${ty}${(ty==="reel"&&r.status==="Posted")||(ty==="rem"&&r.done)?" done":""}" role="button" tabindex="0" data-open="${esc(r.id)}" data-occ="${it.occ}" style="--c:${colorOf(it)}">${lead}<span class="tm">${esc(tm)}</span><span class="ab"><b>${esc(r.title)}${ty==="ev"&&r.repeat!=="none"?" ↻":""}${ty==="rem"?urgMark(r.urgency):""}</b><small>${esc(sub)}</small></span></div>`}
function agenda(){
  const a=todayISO(),b=addDays(a,59);const m=itemsByDay(a,b);const keys=Object.keys(m).sort();
  const head=`<div class="bar"><div class="nav"><h2>Coming up</h2></div>${showSeg()}</div>`;
  const R=showing("rems");
  const late=R?reminders.filter(x=>!x.done&&x.date&&x.date<a).sort((x,y)=>(y.urgency-x.urgency)||x.date.localeCompare(y.date)):[];
  const urgent=R?reminders.filter(x=>!x.done&&!x.date&&x.urgency>0).sort(byUrg):[];
  let out="";
  if(late.length)out+=`<section class="aday late"><h3>Overdue</h3>${late.map(r=>arow({type:"rem",r,occ:r.date},fmtDay(r.date).replace(/^\w+ /,""))).join("")}</section>`;
  if(urgent.length)out+=`<section class="aday urgent"><h3>Urgent, no date yet</h3>${urgent.map(r=>arow({type:"rem",r,occ:""},"")).join("")}</section>`;
  out+=keys.map(k=>`<section class="aday"><h3>${k===a?"Today":k===addDays(a,1)?"Tomorrow":esc(fmtDay(k))}</h3>${m[k].map(it=>arow(it)).join("")}</section>`).join("");
  if(!out)return head+`<div class="empty"><p><b>Nothing in the next two months.</b> Add something above, or tap a day on the Month view.</p></div>`;
  return head+`<div class="agenda">${out}</div>`;
}
function islands(){
  const list=reels;if(!reels.length)return `<div class="empty"><p><b>No lilies yet.</b> Switch the form above to Reel to add one, or restore a backup.</p></div>`;
  const seg=`<div class="bar"><div class="seg" role="group" aria-label="Arrange">${[["old","Oldest first"],["new","Newest first"],["cat","By category"]].map(([k,l])=>`<button type="button" data-sort="${k}" aria-pressed="${sort===k}">${l}</button>`).join("")}</div></div>`;
  const ord=l=>{const s=l.slice().sort(byRec);return sort==="new"?s.reverse():s};
  if(sort==="cat")return seg+[...prefs.rcats,NOCAT].map(c=>{const g=ord(list.filter(r=>c.k?r.category===c.k:!prefs.rcats.some(x=>x.k===r.category)));return g.length?`<section class="group" style="--c:${c.c}"><h2><i></i>${esc(c.label)}</h2><div class="grid">${g.map(card).join("")}</div></section>`:""}).join("");
  return seg+`<div class="grid">${ord(list).map(card).join("")}</div>`;
}
function render(){
  const ae=document.activeElement;
  if(ae&&(main.contains(ae)||sheet.contains(ae))&&ae.matches("input,textarea,select")){pending=true;return}
  pending=false;
  if(!loaded){main.innerHTML="";scrim.hidden=true;return}
  main.innerHTML=mode==="isles"?islands():mode==="agenda"?agenda():calendar();
  const sc=main.querySelector(".tgscroll");if(sc)sc.scrollTop=tgTop??(7*H-14);
  const f=openId&&locate(openId);const X=`<button type="button" class="close" data-close aria-label="Close">×</button>`;
  if(settingsOpen){sheet.innerHTML=X+settingsCard();scrim.hidden=false}
  else if(quickDay){if(!sheet.querySelector("#qadd"))sheet.innerHTML=X+quickCard(quickDay,quickTime);scrim.hidden=false}
  else if(f){sheet.innerHTML=X+(f.col==="reels"?card(f.r):f.col==="events"?evCard(f.r,openOcc):remCard(f.r));scrim.hidden=false}
  else{scrim.hidden=true;sheet.innerHTML="";openId=null}
}
document.addEventListener("focusout",()=>setTimeout(()=>{if(pending)render()},0));

/* ---- pond background ---- */
{const host=document.getElementById("pondbg");let seed=11;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
  const LOT=["#f7a8c4","#fbd3e2","#ffffff","#e3d0ff","#f2789a","#ffe08a"];
  const padP=(x,y,r)=>{const a=rnd()*360,n=(a+38)%360,toXY=t=>[x+r*Math.cos(t*Math.PI/180),y+r*Math.sin(t*Math.PI/180)];const[p1,p2]=[toXY(a),toXY(n)];
    return `<path class="pd" style="--d:${30+rnd()*40}s;--x:${(rnd()-.5)*80}px;--y:${(rnd()-.5)*50}px;--r:${(rnd()-.5)*40}deg;animation-delay:${-rnd()*40}s" d="M${x} ${y}L${p1[0].toFixed(1)} ${p1[1].toFixed(1)}A${r} ${r} 0 1 0 ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}Z"/>`};
  const lotus=(x,y,w,cls)=>`<g class="${cls}" style="--d:${5+rnd()*4}s;animation-delay:${-rnd()*6}s"><use href="#lily" x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(0)}" height="${(w*.833).toFixed(0)}" style="color:${LOT[Math.floor(rnd()*LOT.length)]}"/></g>`;
  const free=(x,y)=>y>560&&(x<330||x>1470);
  let out="";
  for(let i=0;i<22;i++){const x=(i*16807%997)/997*1700-50+rnd()*60,y=60+((i*7919)%613)/613*920;out+=`<path class="sh" style="--d:${14+rnd()*12}s;animation-delay:${-rnd()*20}s" d="M${x.toFixed(0)} ${y.toFixed(0)}q14 -7 28 0t28 0t28 0"/>`}
  for(let i=0;i<12;i++){out+=padP(rnd()*1600,rnd()*1000,24+rnd()*55)}
  for(let i=0;i<6;i++){out+=`<circle class="rp" cx="${(rnd()*1600).toFixed(0)}" cy="${(250+rnd()*750).toFixed(0)}" r="${30+rnd()*30}" style="animation-delay:${-rnd()*9}s"/>`}
  let placed=0;for(let k=0;k<200&&placed<6;k++){const x=rnd()*1560,y=rnd()*940;if(!free(x,y))continue;out+=lotus(x,y,50+rnd()*70,"lt");placed++}
  out+=lotus(-40,800,230,"lt big")+lotus(120,870,170,"lt big")+lotus(-20,905,120,"lt big");
  out+=lotus(1380,820,210,"lt big")+lotus(1500,900,140,"lt big")+lotus(1470,690,120,"lt big");
  for(let i=0;i<10;i++){out+=`<ellipse class="pt" cx="${(rnd()*1600).toFixed(0)}" cy="${(rnd()*900).toFixed(0)}" rx="5" ry="9" fill="${LOT[i%LOT.length]}" style="--d:${18+rnd()*16}s;animation-delay:${-rnd()*30}s"/>`}
  out+=`<g class="dfb" style="--d:26s"><use href="#dfly" x="380" y="160" width="46" height="46" style="color:#4fb3d9"/></g><g class="dfb b" style="--d:34s;animation-delay:-12s"><use href="#dfly" x="1180" y="420" width="38" height="38" style="color:#8f5fe8"/></g>`;
  host.innerHTML=`<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">${out}</svg>`}

/* ---- little joys ---- */
function ripple(x,y){if(calm())return;["","b"].forEach(k=>{const d=document.createElement("span");d.className="ripple "+k;d.style.left=x+"px";d.style.top=y+"px";document.body.appendChild(d);setTimeout(()=>d.remove(),1200)})}
function petals(x,y){if(calm()||!document.body.animate)return;const cols=["#c9b7e6","#f6d04d","#f2789a","#ffffff","#8f5fe8"];
  for(let i=0;i<22;i++){const p=document.createElement("span");p.className="petal";p.style.background=cols[i%cols.length];document.body.appendChild(p);
    const a=Math.random()*Math.PI*2,v=60+Math.random()*110,dx=Math.cos(a)*v,up=-(70+Math.random()*120),r0=Math.random()*360;
    p.animate([{transform:`translate(${x}px,${y}px) rotate(${r0}deg) scale(.6)`,opacity:1},{transform:`translate(${x+dx*.7}px,${y+up}px) rotate(${r0+200}deg) scale(1)`,opacity:1,offset:.45},{transform:`translate(${x+dx}px,${y+up+160}px) rotate(${r0+420}deg) scale(.9)`,opacity:0}],{duration:1300+Math.random()*500,easing:"cubic-bezier(.2,.6,.4,1)"}).onfinish=()=>p.remove()}}
// A ticked-off reminder's dragonfly flies away.
function flyAway(x,y,c){if(calm()||!document.body.animate){ripple(x,y);return}
  const f=document.createElement("span");f.className="flyaway";f.style.color=c;f.innerHTML='<svg aria-hidden="true"><use href="#dfly"/></svg>';document.body.appendChild(f);
  const dx=(Math.random()<.5?-1:1)*(120+Math.random()*120),up=-(220+Math.random()*120),r=dx>0?35:-35;
  f.animate([{transform:`translate(${x-17}px,${y-17}px) rotate(0) scale(1)`,opacity:1},
    {transform:`translate(${x-17+dx*.25}px,${y-17-50}px) rotate(${-r/2}deg) scale(1.15)`,opacity:1,offset:.3},
    {transform:`translate(${x-17+dx*.6}px,${y-17+up*.6}px) rotate(${r}deg) scale(1)`,opacity:1,offset:.7},
    {transform:`translate(${x-17+dx}px,${y-17+up}px) rotate(${r*1.4}deg) scale(.7)`,opacity:0}],{duration:1500,easing:"cubic-bezier(.3,.2,.4,1)"}).onfinish=()=>f.remove()}
function bloom(id){bloomId=id;setTimeout(()=>{if(bloomId===id)bloomId=null},800)}

/* ---- drag and drop (mouse and touch) ---- */
let drag=null,justDragged=0;
const TRAY={reels:"reel",reminders:"rem"};
function dropTarget(x,y){const el=document.elementFromPoint(x,y);const t=el&&el.closest("[data-day],[data-tray]");
  if(t&&t.dataset.tray&&drag){const f=locate(drag.id);if(!f||t.dataset.tray!==TRAY[f.col])return null}return t}
// Which time a drop on a timeline column means, snapped to 15 minutes.
function slotAt(col,y){const rc=col.getBoundingClientRect();const m=Math.round(((y-(drag&&drag.blk?drag.gy:0))-rc.top)/H*60/15)*15;const len=drag?Math.ceil(Math.min(Math.max(dragLen(drag),15),1440)/15)*15:15;return Math.max(0,Math.min(1440-len,m))}
function dragLen(d){const f=locate(d.id);if(!f)return 30;if(d.dur)return d.dur;return f.col==="events"?evDur(f.r):30}
function overAt(x,y){const t=dropTarget(x,y);
  if(t!==drag.over){drag.over&&drag.over.classList.remove("over");t&&t.classList.add("over");drag.over=t}
  if(t&&t.dataset.tcol){const m=slotAt(t,y);let h=drag.hint;if(!h){h=drag.hint=document.createElement("div");h.className="slot"}
    if(h.parentNode!==t)t.appendChild(h);h.style.top=m*H/60+"px";h.style.height=Math.min(Math.max(dragLen(drag),15),1440-m)*H/60+"px";h.textContent=hm(m)}
  else if(drag.hint){drag.hint.remove()}}
document.addEventListener("pointerdown",e=>{
  if(e.target.closest("[data-check]"))return;
  const src=e.target.closest("[data-drag]");if(!src||e.button>0)return;const rc=src.getBoundingClientRect();
  drag={id:src.dataset.drag,occ:src.dataset.occ||"",src,x:e.clientX,y:e.clientY,moved:false,ghost:null,over:null,hint:null,
    blk:src.classList.contains("blk"),gx:e.clientX-rc.left,gy:e.clientY-rc.top,w:rc.width,h:rc.height,dur:+src.dataset.dur||0};
  src.setPointerCapture&&src.setPointerCapture(e.pointerId);
});
document.addEventListener("pointermove",e=>{
  if(!drag)return;
  if(!drag.moved){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return;
    drag.moved=true;const g=drag.src.cloneNode(true);g.classList.add("ghost");g.removeAttribute("data-drag");
    if(drag.blk){g.style.width=drag.w+"px";g.style.height=drag.h+"px";g.style.transform=`translate(${-drag.gx}px,${-drag.gy}px)`}
    document.body.appendChild(g);drag.ghost=g;document.body.classList.add("dragging");drag.src.style.opacity=".35"}
  e.preventDefault();drag.ghost.style.left=e.clientX+"px";drag.ghost.style.top=e.clientY+"px";drag.cx=e.clientX;drag.cy=e.clientY;autoScroll();
  overAt(e.clientX,e.clientY);
},{passive:false});
function autoScroll(){
  if(!drag||!drag.moved||drag.raf)return;
  const step=()=>{if(!drag)return;drag.raf=0;const x=drag.cx,y=drag.cy;let moved=false;
    // scroll the timeline when holding near its top or bottom edge
    const sc=main.querySelector(".tgscroll");
    if(sc){const rc=sc.getBoundingClientRect();if(x>rc.left&&x<rc.right&&y>rc.top-30&&y<rc.bottom+30){let d=0;
      if(y<rc.top+40)d=-Math.ceil((rc.top+40-y)/3);else if(y>rc.bottom-40)d=Math.ceil((y-(rc.bottom-40))/3);
      if(d){const b=sc.scrollTop;sc.scrollTop+=d;moved=sc.scrollTop!==b}}}
    if(!moved){const h=innerHeight;let dy=0;if(y<70)dy=-Math.ceil((70-y)/4);else if(y>h-70)dy=Math.ceil((y-(h-70))/4);
      if(dy){const b=scrollY;scrollBy(0,dy);moved=scrollY!==b}}
    if(moved){overAt(x,y);drag.raf=requestAnimationFrame(step)}};
  drag.raf=requestAnimationFrame(step);
}
// Move an event (or just one date of a repeating one) to another day and/or time.
function moveEvent(e,occ,to,patch){
  const same=(e.repeat!=="none"&&occ?occ:e.date)===to&&Object.keys(patch).every(k=>e[k]===patch[k]);if(same)return null;
  if(e.repeat!=="none"&&occ){
    // Move just this one: skip it in the series and make a one-off copy on the new day.
    save(e.id,{skip:[...e.skip,occ]});
    const {id,...rest}=e;return addEvent({...rest,...patch,repeat:"none",days:[],until:"",skip:[],date:to,seriesId:e.id})}
  save(e.id,{date:to,...patch});return e}
function endDrag(ev,cancel){
  if(!drag)return;const d=drag;d.raf&&cancelAnimationFrame(d.raf);
  d.ghost&&d.ghost.remove();d.hint&&d.hint.remove();d.over&&d.over.classList.remove("over");document.body.classList.remove("dragging");d.src.style.opacity="";
  if(!d.moved){drag=null;if(!cancel){justDragged=Date.now();openCard(d.id,d.occ)}return}
  justDragged=Date.now();
  if(cancel){drag=null;return}const t=dropTarget(ev.clientX,ev.clientY);const m=t&&t.dataset.tcol?slotAt(t,ev.clientY):-1;drag=null;
  const f=locate(d.id);if(!t||!f)return;const r=f.r,to=t.dataset.day||"",allRow=!!t.dataset.allday;let moved=null;
  if(f.col==="events"){if(!to)return;
    const patch=m>=0?{allDay:false,start:hm(m),end:hm(Math.min(m+evDur(r),1439))}:allRow?{allDay:true}:{};
    moved=moveEvent(r,d.occ,to,patch);moved=moved&&moved.id}
  else if(f.col==="reels"){const patch=to?(m>=0?{uploadDate:to,uploadTime:hm(m)}:{uploadDate:to}):{uploadDate:""};if(change(r.id,patch))moved=r.id}
  else{const patch=to?(m>=0?{date:to,time:hm(m)}:allRow?{date:to,time:""}:{date:to}):{date:"",time:""};if(change(r.id,patch))moved=r.id}
  if(moved){bloom(moved);render();if(to)ripple(ev.clientX,ev.clientY)}
}
document.addEventListener("pointerup",e=>endDrag(e,false));
document.addEventListener("pointercancel",e=>endDrag(e,true));
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!scrim.hidden){openId=null;quickDay="";settingsOpen=false;colorFor="";render();return}
  if(e.key!=="Enter"&&e.key!==" ")return;if(e.target.matches&&e.target.matches("button,input,select,textarea,a"))return;
  const src=e.target.closest&&e.target.closest("[data-drag],[data-open]");if(src){e.preventDefault();openCard(src.dataset.drag||src.dataset.open,src.dataset.occ||"")}
});
function openCard(id,occ){openId=id;openOcc=occ||"";quickDay="";settingsOpen=false;render();const f=sheet.querySelector(".close");f&&f.focus()}
function openQuick(k,t=""){if(!user){showAuth();return}openId=null;settingsOpen=false;quickDay=k;quickTime=t;sheet.innerHTML="";render();setTimeout(()=>{const x=$("qTitle");x&&x.focus()},0)}
scrim.addEventListener("click",e=>{if(e.target===scrim||e.target.closest("[data-close]")){openId=null;quickDay="";settingsOpen=false;colorFor="";render()}});

/* ---- other controls ---- */
function setMode(m){mode=m;document.querySelectorAll("#modes button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.mode===m));store.set("reelMode",m);render()}
document.getElementById("modes").addEventListener("click",e=>{const b=e.target.closest("[data-mode]");if(b)setMode(b.dataset.mode)});
main.addEventListener("click",e=>{
  const n=e.target.closest("[data-nav]");if(n){const v=+n.dataset.nav;if(v===0)cursor=new Date();else if(mode==="month")cursor=new Date(cursor.getFullYear(),cursor.getMonth()+v,1);else{cursor=new Date(cursor);cursor.setDate(cursor.getDate()+(mode==="day"?1:7)*v)}render();return}
  const g=e.target.closest("[data-goday]");if(g){cursor=parse(g.dataset.goday);setMode("day");scrollTo({top:0,behavior:calm()?"auto":"smooth"});return}
  const s=e.target.closest("[data-sort]");if(s){sort=s.dataset.sort;render();return}
  const pd=e.target.closest("[data-pond]");if(pd){const k=pd.dataset.pond;store.set("pondShut-"+k,pondShut(k)?"0":"1");render();return}
  const sh=e.target.closest("[data-show]");if(sh){show=sh.dataset.show;store.set("show",show);render();return}
  if(e.target.closest("[data-cleardone]")){const gone=reminders.filter(m=>m.done&&!m.date);
    if(gone.length&&confirm(`Clear ${gone.length} done reminder${gone.length>1?"s":""} from the pond?`)){gone.forEach(m=>remove(m.id));render()}return}
  const o=e.target.closest("[data-open]");if(o){openCard(o.dataset.open,o.dataset.occ);return}
  if(e.target.closest("[data-drag]")||Date.now()-justDragged<400)return;
  const tc=e.target.closest("[data-tcol]");if(tc){const rc=tc.getBoundingClientRect();const m=Math.floor((e.clientY-rc.top)/H*2)*30;openQuick(tc.dataset.day,hm(Math.max(0,Math.min(m,1410))));return}
  const day=e.target.closest("[data-day]");if(day)openQuick(day.dataset.day);
});
[main,sheet].forEach(root=>{
  root.addEventListener("change",e=>{const el=e.target;const isle=el.closest(".isle");if(!isle||!el.dataset.f)return;const f=locate(isle.dataset.id);if(!f)return;
    const k=el.dataset.f;let v=el.type==="checkbox"?el.checked:el.value;const r=f.r;
    if(k==="title"&&!String(v).trim())v=f.col==="reels"?"Untitled reel":f.col==="events"?"Untitled event":"Untitled reminder";
    if(f.col==="events"&&k==="date"&&!v){el.value=r.date;note.textContent="Events need a date. To keep something without a date, add it as a reminder.";return}
    const patch={[k]:v};
    if(f.col==="events"){
      if(k==="start"&&v&&(!r.end||r.end<=v))patch.end=plusHour(v);
      if(k==="allDay"&&!v&&!r.start)patch.start="09:00";
      if(k==="repeat"&&(v==="weekly"||v==="biweekly")&&!r.days.length&&parse(r.date))patch.days=[parse(r.date).getDay()];
      if(k==="repeat"&&v==="none")openOcc=r.date;
      if(k==="date"&&r.repeat==="none")openOcc=v}
    if(f.col==="reminders"){if(k==="date"&&!v)patch.time="";if(k==="time"&&v&&!r.date)patch.date=todayISO()}
    save(r.id,patch);
    if(el.matches("select,input[type=date],input[type=time],input[type=checkbox]")){pending=true;if(document.activeElement===el)el.blur();else setTimeout(render,0)}});
  root.addEventListener("input",e=>{const el=e.target;const isle=el.closest(".isle");if(!isle||!el.matches("textarea,.title,input[data-f=location]"))return;save(isle.dataset.id,{[el.dataset.f]:el.value},600)});
  root.addEventListener("click",e=>{const isle=e.target.closest(".isle");if(!isle||!isle.dataset.id)return;const f=locate(isle.dataset.id);if(!f)return;const r=f.r;
    const s=e.target.closest("[data-status]");if(s){const prev=r.status||"To do",nx=s.dataset.status;if(prev===nx)return;const b=s.getBoundingClientRect();save(r.id,{status:nx});bloom(r.id);render();if(nx==="Posted")petals(b.left+b.width/2,b.top+b.height/2);return}
    const u=e.target.closest("[data-urg]");if(u){save(r.id,{urgency:+u.dataset.urg});render();return}
    const dw=e.target.closest("[data-dow]");if(dw){const d=+dw.dataset.dow;const cur=r.days.length?r.days:[parse(r.date)?.getDay()??1];
      const next=cur.includes(d)?cur.filter(x=>x!==d):[...cur,d];if(!next.length)return;save(r.id,{days:next});render();return}
    const a=e.target.closest("[data-act]");if(!a)return;const act=a.dataset.act;
    if(act==="unplan"){save(r.id,f.col==="reels"?{uploadDate:""}:{date:"",time:""});render()}
    else if(act==="skip"){const occ=isle.dataset.occ;if(occ){save(r.id,{skip:[...r.skip,occ]});openId=null;render();note.textContent=`Skipped "${r.title}" on ${fmtDay(occ)}. Open another date of it to bring it back.`}}
    else if(act==="unskip"){save(r.id,{skip:[]});render()}
    else if(act==="askdel"){confirmDel[r.id]=true;render()}else if(act==="keep"){delete confirmDel[r.id];render()}
    else if(act==="delete"){delete confirmDel[r.id];remove(r.id);render()}
  });
});

/* ---- backup and restore ---- */
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
$("exportBtn").addEventListener("click",()=>{
  if(!reels.length&&!events.length&&!reminders.length){note.textContent="Nothing to back up yet.";return}
  download("reel-lilies-backup-"+todayISO()+".json",JSON.stringify({app:"reel-lilies",version:4,exported:new Date().toISOString(),reels,events,reminders,prefs},null,2),"application/json");
  note.textContent="Backup downloaded.";
});
const fileIn=$("importFile");
$("importBtn").addEventListener("click",()=>{if(!user){showAuth();return}fileIn.click()});
const unwrap=raw=>raw&&typeof raw==="object"?(raw.data&&typeof raw.data==="object"?{id:raw.id,...raw.data}:raw):null;
function parseBackup(data){
  if(Array.isArray(data))return{reels:data,events:[],reminders:[]};
  const A=k=>Array.isArray(data&&data[k])?data[k]:[];
  if(data&&["reels","events","reminders"].some(k=>Array.isArray(data[k])))return{reels:A("reels"),events:A("events"),reminders:A("reminders")};return null}
function importAll(b){
  const have=new Set([...reels,...events,...reminders].map(r=>r.id));let added=0,updated=0;const items=[];const put=(col,r)=>{have.has(r.id)?updated++:added++;items.push([col,r])};
  for(const raw of b.reels){const o=unwrap(raw);if(o)put("reels",clean(o))}
  for(const raw of b.events){const o=unwrap(raw);if(!o)continue;const e=cleanEv(o);e.date?put("events",e):put("reminders",remFromEv(e))}
  for(const raw of b.reminders){const o=unwrap(raw);if(o)put("reminders",cleanRem(o))}
  for(let i=0;i<items.length;i+=400){const batch=writeBatch(db);for(const[col,r]of items.slice(i,i+400)){const {id,...body}=r;batch.set(ref(col,id),body)}batch.commit().catch(failed)}
  note.textContent=`Imported: ${added} new${updated?`, ${updated} updated`:""}.`;
}
fileIn.addEventListener("change",async()=>{
  const f=fileIn.files&&fileIn.files[0];fileIn.value="";if(!f||!user)return;
  try{const b=parseBackup(JSON.parse(await f.text()));if(!b)throw new Error("format");importAll(b)}
  catch(_){note.textContent="That file isn't a Reel Lilies backup."}
});
/* Import link: data packed into the part of the address after "#", which browsers never send to the website. */
async function importFromLink(){
  const m=/^#import=([A-Za-z0-9_-]+)$/.exec(location.hash);if(!m||!user)return;
  history.replaceState(null,"",location.pathname+location.search);
  try{const b64=m[1].replace(/-/g,"+").replace(/_/g,"/");const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
    const text=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    const b=parseBackup(JSON.parse(text));if(!b)throw new Error("format");const n=b.reels.length+b.events.length+b.reminders.length;
    if(!confirm(`Bring ${n} ${b.reels.length===n?"reels":"items"} into your ${prefs.title} account?`))return;importAll(b);
  }catch(_){note.textContent="That import link didn't work. Use Restore / import with the backup file instead."}
}
addEventListener("hashchange",()=>{if(loaded)importFromLink()});

/* ---- sign in ---- */
const authScrim=$("authScrim"),authForm=$("authForm"),authMsg=$("authMsg");
const accountBtn=$("signOutBtn");
function showAuth(){authScrim.hidden=false;setTimeout(()=>$("aEmail").focus(),0)}
function hideAuth(){authScrim.hidden=true;authMsg.textContent=""}
const authErr=e=>{const c=e&&e.code||"";
  if(/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c))return"That email and password don't match. Try again, or create an account if you haven't yet.";
  if(/email-already-in-use/.test(c))return"There's already an account with that email: press Sign in instead.";
  if(/weak-password/.test(c))return"Pick a password with at least 6 characters.";
  if(/invalid-email/.test(c))return"That doesn't look like an email address.";
  if(/network-request-failed/.test(c))return"You're offline. Sign in once while connected; after that the app works offline.";
  if(/operation-not-allowed|admin-restricted/.test(c))return"New accounts are switched off for this app.";
  if(/too-many-requests/.test(c))return"Too many tries. Wait a minute and try again.";
  return"Something went wrong: "+(c||"unknown error")};
authForm.addEventListener("submit",async e=>{e.preventDefault();if(!auth)return;
  const create=e.submitter&&e.submitter.dataset.create==="1";const em=$("aEmail").value.trim(),pw=$("aPass").value;
  authMsg.textContent=create?"Creating your account…":"Signing in…";
  try{create?await createUserWithEmailAndPassword(auth,em,pw):await signInWithEmailAndPassword(auth,em,pw)}catch(err){authMsg.textContent=authErr(err)}});
$("forgotBtn").addEventListener("click",async()=>{const em=$("aEmail").value.trim();
  if(!em){authMsg.textContent="Type your email above first.";return}
  try{await sendPasswordResetEmail(auth,em);authMsg.textContent="Check your email for a link to reset your password."}catch(err){authMsg.textContent=authErr(err)}});
accountBtn.addEventListener("click",async()=>{if(!confirm("Sign out of "+prefs.title+" on this device?"))return;await signOut(auth)});

/* ---- online / offline ---- */
function setNote(){
  if(!user)return;
  note.textContent=navigator.onLine?"Tap a day or a time to add something, tick off reminders, or drag things around. Changes sync to all your devices.":"You're offline. Changes are saved on this device and will sync when you're back online.";
}
addEventListener("online",setNote);addEventListener("offline",setNote);

/* ---- install as an app ---- */
let installEvt=null;const installBtn=$("installBtn");
addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;installBtn.hidden=false});
installBtn.addEventListener("click",async()=>{if(!installEvt)return;installEvt.prompt();try{await installEvt.userChoice}catch(_){}installEvt=null;installBtn.hidden=true});
addEventListener("appinstalled",()=>{installBtn.hidden=true});
if("serviceWorker" in navigator&&/^https?:$/.test(location.protocol))addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));

/* ---- boot ---- */
// Events that used to wait in the pond without a date become reminders (same id, so two devices doing this at once is harmless).
const migrated=new Set();
function migrateUndated(){if(!user||!db)return;const old=events.filter(e=>!e.date&&!migrated.has(e.id)&&!dirty[e.id]);if(!old.length)return;
  const b=writeBatch(db);for(const e of old){migrated.add(e.id);const {id,...body}=remFromEv(e);b.set(ref("reminders",id),body);b.delete(ref("events",id))}
  b.commit().catch(failed);events=events.filter(e=>e.date)}
{const m=store.get("reelMode");if(["month","week","day","agenda","isles"].includes(m)){mode=m;document.querySelectorAll("#modes button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.mode===m))}
 const s=store.get("show");if(["all","events","rems","reels"].includes(s))show=s}
render();
if(!configured){note.textContent="Almost ready: this app isn't connected to its database yet.";}
else{
  fb=initializeApp(firebaseConfig);auth=getAuth(fb);
  db=initializeFirestore(fb,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
  if(emu){connectAuthEmulator(auth,"http://127.0.0.1:9099",{disableWarnings:true});connectFirestoreEmulator(db,"127.0.0.1",8080)}
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];user=u;reels=[];events=[];reminders=[];loaded=false;openId=null;quickDay="";
    accountBtn.hidden=!u;
    if(!u){note.textContent="Sign in to see your calendar.";render();showAuth();return}
    hideAuth();accountBtn.title="Signed in as "+(u.email||"");note.textContent="Loading…";render();
    const onErr=err=>{loaded=true;note.textContent=err&&err.code==="permission-denied"?"The database refused access. Check the Firestore rules step in the setup guide.":"Couldn't load your calendar. Reload to try again.";render()};
    unsubs.push(onSnapshot(collection(db,"users",u.uid,"reels"),snap=>{
      const first=!loaded;reels=snap.docs.map(d=>clean({id:d.id,...d.data(),...(dirty[d.id]||{})}));loaded=true;
      if(first){setNote();importFromLink()}
      if(!drag)render();
    },onErr));
    unsubs.push(onSnapshot(doc(db,"users",u.uid,"settings","prefs"),snap=>{
      if(!snap.exists()||prefsTimer)return;prefs=cleanPrefs(snap.data());store.set("prefs",JSON.stringify(prefs));fillSelects();applyTitle();if(loaded&&!drag)render();
    },()=>{}));
    unsubs.push(onSnapshot(collection(db,"users",u.uid,"events"),snap=>{
      events=snap.docs.map(d=>cleanEv({id:d.id,...d.data(),...(dirty[d.id]||{})}));migrateUndated();if(loaded&&!drag)render();
    },onErr));
    unsubs.push(onSnapshot(collection(db,"users",u.uid,"reminders"),snap=>{
      reminders=snap.docs.map(d=>cleanRem({id:d.id,...d.data(),...(dirty[d.id]||{})}));if(loaded&&!drag)render();
    },onErr));
  });
}
