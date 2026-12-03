import { initializeApp, getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch,
  connectAuthEmulator, connectFirestoreEmulator } from "./vendor/firebase.js";
import { firebaseConfig as liveConfig } from "./firebase-config.js";

// Local testing only: on this computer with ?emulator in the address, talk to the Firebase emulator instead of the real database.
const emu=/^(localhost|127\.0\.0\.1)$/.test(location.hostname)&&new URLSearchParams(location.search).has("emulator");
const firebaseConfig=emu?{apiKey:"demo-key",projectId:"demo-reel-lilies",authDomain:"localhost"}:liveConfig;

/* ---- kinds of things ---- */
const CATS=[
  {k:"cap",label:"Talking – needs captions",short:"To caption",c:"var(--cap)"},
  {k:"edit",label:"Needs editing",short:"To edit",c:"var(--edit)"},
  {k:"post",label:"Regular post",short:"Posts",c:"var(--post)"},
  {k:"dance",label:"Dance / audio (informal)",short:"Dance / audio",c:"var(--dance)"},
  {k:"other",label:"Other",short:"Other",c:"var(--other)"}
];
const ECATS=[
  {k:"lecture",label:"Lecture",c:"#4f8fda"},
  {k:"seminar",label:"Seminar",c:"#1fa392"},
  {k:"work",label:"Work",c:"#e0823d"},
  {k:"social",label:"Social",c:"#e3559a"},
  {k:"personal",label:"Personal",c:"#62a43a"},
  {k:"other",label:"Other",c:"#9a91ad"}
];
const REPEATS=[["none","Doesn't repeat"],["daily","Every day"],["weekdays","Every weekday (Mon–Fri)"],["weekly","Every week"],["biweekly","Every 2 weeks"],["monthly","Every month"]];
const DOW=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const STEPS=["To do","Editing","Ready","Posted"];
const FIELDS=["title","recorded","category","status","uploadDate","uploadTime","notes","created"];
const catOf=k=>CATS.find(c=>c.k===k)||CATS[4];
const ecat=e=>ECATS.find(c=>c.k===e.category)||ECATS[5];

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
const plusHour=t=>{const[h,m]=(t||"09:00").split(":").map(Number);return pad(Math.min(h+1,23))+":"+pad(h+1>23?59:m)};
const weekStart=d=>{const x=new Date(d);x.setDate(x.getDate()-x.getDay());return x};
const ICON={"To do":"lily-bud","Editing":"lily-half","Ready":"lily","Posted":"lily-frog"};
const icon=r=>ICON[r.status]||"lily-bud";
const calm=()=>{try{return matchMedia("(prefers-reduced-motion: reduce)").matches}catch(_){return false}};
const newId=()=>(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2)).replace(/-/g,"").slice(0,20);
const store={get:k=>{try{return localStorage.getItem(k)}catch(_){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(_){}}};
let bloomId=null;

let reels=[],events=[];let mode="month";let sort="old";let filter=null;let show="all";let loaded=false;
let cursor=new Date();let openId=null,openOcc="",quickDay="";
const confirmDel={};let pending=false;
const main=document.getElementById("main"),note=document.getElementById("note"),scrim=document.getElementById("scrim"),sheet=document.getElementById("sheet");

function clean(o){const r={id:String(o.id||newId())};
  for(const f of FIELDS)r[f]=o[f]==null?"":String(o[f]);
  if(!r.title.trim())r.title="Untitled reel";if(!CATS.some(c=>c.k===r.category))r.category="other";
  if(!STEPS.includes(r.status))r.status="To do";if(!/^\d\d:\d\d$/.test(r.uploadTime))r.uploadTime="20:00";
  if(r.uploadDate&&!parse(r.uploadDate))r.uploadDate="";if(!r.created)r.created=new Date().toISOString();
  return r}
function cleanEv(o){const s=k=>o[k]==null?"":String(o[k]);const t=k=>/^\d\d:\d\d$/.test(s(k))?s(k):"";
  return{id:String(o.id||newId()),title:s("title").trim()?s("title"):"Untitled event",date:parse(s("date"))?s("date"):"",allDay:!!o.allDay,
    start:t("start")||"09:00",end:t("end"),location:s("location"),bring:s("bring"),notes:s("notes"),
    category:ECATS.some(c=>c.k===o.category)?o.category:"other",repeat:REPEATS.some(r=>r[0]===o.repeat)?o.repeat:"none",
    days:Array.isArray(o.days)?[...new Set(o.days.map(Number).filter(n=>n>=0&&n<7))]:[],until:parse(s("until"))?s("until"):"",
    skip:Array.isArray(o.skip)?o.skip.filter(x=>parse(x)):[],seriesId:s("seriesId"),created:s("created")||new Date().toISOString()}}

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

/* ---- sync (Firebase: saved on this device first, synced when online) ---- */
const configured=!!(firebaseConfig&&firebaseConfig.apiKey&&!/PASTE/i.test(firebaseConfig.apiKey));
let fb=null,auth=null,db=null,user=null,unsubs=[];
const ref=(col,id)=>doc(db,"users",user.uid,col,id);
function locate(id){let r=reels.find(x=>x.id===id);if(r)return{r,col:"reels"};r=events.find(x=>x.id===id);return r?{r,col:"events"}:null}
const dirty={},timers={};
function failed(e){note.textContent=e&&e.code==="permission-denied"?"Couldn't save: you're signed out or the database rules are blocking this. Try signing in again.":"Couldn't save that change. It'll retry when you're back online."}
function push(id){delete timers[id];const f=locate(id);delete dirty[id];if(!f||!user)return;
  const {id:_,...body}=f.r;setDoc(ref(f.col,id),body).catch(failed)}
function save(id,patch,delay=0){const f=locate(id);if(!f)return;Object.assign(f.r,patch);dirty[id]={...dirty[id],...patch};
  clearTimeout(timers[id]);if(delay)timers[id]=setTimeout(()=>push(id),delay);else push(id)}
function remove(id){const f=locate(id);if(!f)return;if(f.col==="reels")reels=reels.filter(x=>x!==f.r);else events=events.filter(x=>x!==f.r);
  clearTimeout(timers[id]);delete timers[id];delete dirty[id];if(openId===id)openId=null;if(user)deleteDoc(ref(f.col,id)).catch(failed)}
function addEvent(e){e=cleanEv(e);events.push(e);push(e.id);return e}
addEventListener("pagehide",()=>Object.keys(timers).forEach(id=>{clearTimeout(timers[id]);push(id)}));

/* ---- the add form ---- */
const dock=document.getElementById("dock");let dockKind=store.get("dockKind")==="reel"?"reel":"ev";
document.getElementById("nCat").innerHTML=CATS.map(c=>`<option value="${c.k}">${esc(c.label)}</option>`).join("");
document.getElementById("nECat").innerHTML=ECATS.map(c=>`<option value="${c.k}">${esc(c.label)}</option>`).join("");
document.getElementById("nRec").value=todayISO();document.getElementById("nDate").value=todayISO();
function setKind(k){dockKind=k;store.set("dockKind",k);dock.className="dock "+k;
  document.querySelectorAll("#dockKind button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.kind===k));
  dock.querySelectorAll(".fs").forEach(f=>{const on=f.dataset.for===k;f.hidden=!on;f.querySelectorAll("input,select").forEach(i=>i.disabled=!on)});
  document.getElementById("nTitleLbl").textContent=k==="ev"?"New event":"New reel";
  document.getElementById("nTitle").placeholder=k==="ev"?"e.g. Economics lecture":"e.g. Talking about my morning routine";
  document.getElementById("nBtn").textContent=k==="ev"?"Add event":"Add lily"}
setKind(dockKind);
document.getElementById("dockKind").addEventListener("click",e=>{const b=e.target.closest("[data-kind]");if(b)setKind(b.dataset.kind)});
dock.addEventListener("submit",e=>{
  e.preventDefault();if(!user){showAuth();return}
  const t=document.getElementById("nTitle");if(!t.value.trim())return;let id;
  if(dockKind==="ev"){const tm=document.getElementById("nTime").value;
    id=addEvent({title:t.value.trim(),date:document.getElementById("nDate").value,allDay:!tm,start:tm||"09:00",end:tm?plusHour(tm):"",category:document.getElementById("nECat").value}).id;
    document.getElementById("nTime").value=""}
  else{const r=clean({id:newId(),title:t.value.trim(),recorded:document.getElementById("nRec").value||todayISO(),category:document.getElementById("nCat").value,status:"To do",uploadDate:"",uploadTime:"20:00",created:new Date().toISOString()});
    reels.push(r);push(r.id);id=r.id}
  t.value="";bloom(id);render();
  note.textContent=dockKind==="ev"?"Added. Tap it on the calendar to add a location, repeats or what to bring.":"Added to the pond. Drag it onto a day to schedule it.";
});

/* ---- what's shown ---- */
const visibleReels=()=>{let l=reels;if(filter==="posted")return l.filter(r=>r.status==="Posted");if(filter)return l.filter(r=>(r.category||"other")===filter);return l};
const byRec=(a,b)=>((a.recorded||"9")+(a.created||"")).localeCompare((b.recorded||"9")+(b.created||""));
function itemsByDay(a,b){const m={};const add=(k,it)=>(m[k]=m[k]||[]).push(it);
  if(show!=="events")for(const r of visibleReels())if(r.uploadDate&&r.uploadDate>=a&&r.uploadDate<=b)add(r.uploadDate,{type:"reel",r,occ:r.uploadDate,time:r.uploadTime||"20:00"});
  if(show!=="reels")for(let k=a;k<=b;k=addDays(k,1))for(const e of events)if(occursOn(e,k))add(k,{type:"ev",r:e,occ:k,time:e.allDay?"":e.start});
  for(const k in m)m[k].sort((x,y)=>x.time.localeCompare(y.time));return m}
const colorOf=it=>it.type==="ev"?ecat(it.r).c:catOf(it.r.category).c;

function counts(){
  const live=reels.filter(r=>r.status!=="Posted");
  document.getElementById("counts").innerHTML=show==="events"?"":CATS.map(c=>{const n=live.filter(r=>(r.category||"other")===c.k).length;if(!n&&c.k==="other")return"";
    return `<button type="button" class="chip" data-filter="${c.k}" style="--c:${c.c}" aria-pressed="${filter===c.k}"><i></i>${esc(c.short)} <b>${n}</b></button>`}).join("")+
    `<button type="button" class="chip" data-filter="posted" aria-pressed="${filter==="posted"}" style="--c:var(--foam)">Posted <b>${reels.length-live.length}</b></button>`;
}

/* ---- reel card ---- */
function card(r){
  const c=catOf(r.category);const st=r.status||"To do";
  const when=!r.uploadDate?`<span style="color:var(--muted)">Drag onto the calendar or pick an upload date.</span>`
    :`<span class="ok">Posting ${esc(fmtDay(r.uploadDate))}, ${esc(r.uploadTime||"20:00")}</span><button type="button" class="link" data-act="unplan">Back to the pond</button>`;
  return `<article class="isle${st==="Posted"?" done":""}" data-id="${esc(r.id)}" style="--c:${c.c}">
    <div class="top"><svg aria-hidden="true" class="${bloomId===r.id?"pop":""}"><use href="#${icon(r)}"/></svg>
      <select data-f="category" aria-label="Category">${CATS.map(o=>`<option value="${o.k}" ${o.k===c.k?"selected":""}>${esc(o.label)}</option>`).join("")}</select></div>
    <input class="title" data-f="title" value="${esc(r.title)}" aria-label="Reel name" maxlength="140">
    <div class="rec">Recorded <input type="date" data-f="recorded" value="${esc(r.recorded)}" aria-label="Date recorded"><span>${esc(ago(r.recorded))}</span></div>
    <div class="steps" role="group" aria-label="Status">${STEPS.map(s=>`<button type="button" data-status="${s}" class="${s===st?"on":""}" aria-pressed="${s===st}">${s}</button>`).join("")}</div>
    <div class="when"><label class="f">Upload on<input type="date" data-f="uploadDate" value="${esc(r.uploadDate)}"></label>
      <label class="f">at<input type="time" data-f="uploadTime" value="${esc(r.uploadTime||"20:00")}"></label></div>
    <div class="calrow">${when}</div>
    <details ${r.notes?"open":""}><summary>Notes</summary><textarea data-f="notes" aria-label="Notes" placeholder="Caption ideas, audio, hashtags…">${esc(r.notes)}</textarea></details>
    <div class="foot">${confirmDel[r.id]?`<span>Delete this reel?</span><button type="button" class="btn small" data-act="delete">Delete</button><button type="button" class="link" data-act="keep">Keep</button>`:`<button type="button" class="link" data-act="askdel">Delete reel</button>`}</div>
  </article>`;
}

/* ---- event card ---- */
function evCard(e,occ){
  const c=ecat(e);const rep=e.repeat!=="none";const wk=e.repeat==="weekly"||e.repeat==="biweekly";
  const days=e.days.length?e.days:[parse(e.date)?.getDay()??1];
  const foot=confirmDel[e.id]
    ?`<span>${rep?"Delete every repeat of this event?":"Delete this event?"}</span><button type="button" class="btn small" data-act="delete">Delete${rep?" all":""}</button><button type="button" class="link" data-act="keep">Keep</button>`
    :(rep&&occ?`<button type="button" class="btn small light" data-act="skip">Skip just ${esc(fmtDay(occ))}</button>`:"")+`<button type="button" class="link" data-act="askdel">${rep?"Delete all repeats":"Delete event"}</button>`;
  return `<article class="isle evcard" data-id="${esc(e.id)}" data-occ="${esc(occ||"")}" style="--c:${c.c}">
    <div class="top"><svg aria-hidden="true" class="${bloomId===e.id?"pop":""}"><use href="#padtop"/></svg>
      <select data-f="category" aria-label="Type">${ECATS.map(o=>`<option value="${o.k}" ${o.k===c.k?"selected":""}>${esc(o.label)}</option>`).join("")}</select></div>
    <input class="title" data-f="title" value="${esc(e.title)}" aria-label="Event name" maxlength="140">
    ${rep&&occ?`<p class="occ">${esc(fmtDay(occ))} · ${esc(repLabel(e))}</p>`:""}
    <div class="when"><label class="f">${rep?"First date":"Date"}<input type="date" data-f="date" value="${esc(e.date)}"></label>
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

/* ---- quick add (tap a day) ---- */
function quickCard(k){
  return `<form class="isle qadd" id="qadd" style="--c:${ECATS[0].c}">
    <h3>New event · ${esc(fmtDay(k))}</h3>
    <label class="f">What<input id="qTitle" required maxlength="140" placeholder="e.g. Seminar, dinner, dentist"></label>
    <div class="row2"><label class="f">From<input id="qStart" type="time"></label><label class="f">To<input id="qEnd" type="time"></label></div>
    <label class="f">Type<select id="qCat">${ECATS.map(o=>`<option value="${o.k}">${esc(o.label)}</option>`).join("")}</select></label>
    <p class="hint">Leave the times empty for an all-day event. You can add a location, repeats and what to bring next.</p>
    <button class="btn" type="submit">Add event</button>
  </form>`}
sheet.addEventListener("submit",e=>{if(e.target.id!=="qadd")return;e.preventDefault();if(!user){showAuth();return}
  const t=document.getElementById("qTitle").value.trim();if(!t)return;const st=document.getElementById("qStart").value,en=document.getElementById("qEnd").value;
  const ev=addEvent({title:t,date:quickDay,allDay:!st,start:st||"09:00",end:st?(en||plusHour(st)):"",category:document.getElementById("qCat").value});
  quickDay="";bloom(ev.id);openId=ev.id;openOcc=ev.date;document.activeElement&&document.activeElement.blur();render()});

/* ---- calendar pieces ---- */
const pill=r=>{const c=catOf(r.category);return `<div class="pill" data-drag="${esc(r.id)}" data-occ="" tabindex="0" role="button" aria-label="${esc(r.title)}, drag onto a day" style="--c:${c.c}"><svg aria-hidden="true" class="${bloomId===r.id?"pop":""}"><use href="#${icon(r)}"/></svg><div><span class="t">${esc(r.title)}</span><small>Reel · filmed ${esc(fmt(r.recorded))} · ${esc(ago(r.recorded))}</small></div></div>`};
const evPill=e=>`<div class="pill evp" data-drag="${esc(e.id)}" data-occ="" tabindex="0" role="button" aria-label="${esc(e.title)}, drag onto a day" style="--c:${ecat(e).c}"><svg aria-hidden="true" class="${bloomId===e.id?"pop":""}"><use href="#padtop"/></svg><div><span class="t">${esc(e.title)}</span><small>${esc(ecat(e).label)}${e.location?" · "+esc(e.location):""}</small></div></div>`;
function mini(it){const r=it.r;
  if(it.type==="ev")return `<div class="mini evm" data-drag="${esc(r.id)}" data-occ="${it.occ}" tabindex="0" role="button" title="${esc(r.title)}" style="--c:${ecat(r).c}"><svg class="mi${bloomId===r.id?" pop":""}" aria-hidden="true"><use href="#padtop"/></svg><span class="t">${esc(r.title)}</span><time>${esc(evTime(r))}${r.repeat!=="none"?" ↻":""}</time>${r.location?`<span class="loc">${esc(r.location)}</span>`:""}</div>`;
  return `<div class="mini${r.status==="Posted"?" posted":""}" data-drag="${esc(r.id)}" data-occ="" tabindex="0" role="button" title="${esc(r.title)}" style="--c:${catOf(r.category).c}"><svg class="mi${bloomId===r.id?" pop":""}" aria-hidden="true"><use href="#${icon(r)}"/></svg><span class="t">${esc(r.title)}</span><time>${esc(r.uploadTime||"20:00")}</time></div>`}
function dayCell(d,inMonth,items,week){
  const k=iso(d),t=todayISO();items=items||[];
  const label=week?`<span class="head">${esc(d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric"}))}</span>`:`<b>${d.getDate()}</b>`;
  const we=d.getDay()===0||d.getDay()===6;const tint=items.length?`--t:${colorOf(items[0])}`:"";
  const count=items.length>1?`<span class="cnt">${items.length} ${items.every(i=>i.type==="reel")?"lilies":"things"}</span>`:"";
  const water=!items.length&&inMonth&&k>=t?'<svg class="wm" aria-hidden="true"><use href="#padsym"/></svg>':"";
  return `<div class="day${inMonth?"":" out"}${k===t?" today":""}${k<t?" past":""}${we?" we":""}${items.length?" has":""}" data-day="${k}" style="${tint}"><div class="num">${label}${k===t?'<svg class="frog" aria-label="Today"><use href="#frogsym"/></svg>':count}</div>${items.map(mini).join("")}${water}</div>`;
}
const showSeg=()=>`<div class="seg show" role="group" aria-label="Show">${[["all","Everything"],["events","Events"],["reels","Reels"]].map(([k,l])=>`<button type="button" data-show="${k}" aria-pressed="${show===k}">${l}</button>`).join("")}</div>`;
function calendar(){
  const unsched=[...(show!=="reels"?events.filter(e=>!e.date).map(e=>({e})):[]),...(show!=="events"?visibleReels().filter(r=>!r.uploadDate&&r.status!=="Posted").sort(byRec).map(r=>({r})):[])];
  let title,body;
  if(mode==="month"){
    const first=new Date(cursor.getFullYear(),cursor.getMonth(),1);const start=weekStart(first);
    title=first.toLocaleDateString("en-GB",{month:"long",year:"numeric"});
    const days=[];for(let i=0;i<42;i++){const d=new Date(start);d.setDate(start.getDate()+i);if(i===35&&d.getMonth()!==first.getMonth())break;days.push(d)}
    const m=itemsByDay(iso(days[0]),iso(days[days.length-1]));
    body=`<div class="dow">${DOW.map(x=>`<span>${x}</span>`).join("")}</div><div class="month">${days.map(d=>dayCell(d,d.getMonth()===first.getMonth(),m[iso(d)],false)).join("")}</div>`;
  }else{
    const s=weekStart(cursor);const e=new Date(s);e.setDate(s.getDate()+6);
    title=s.toLocaleDateString("en-GB",{day:"numeric",month:"short"})+" – "+e.toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
    const m=itemsByDay(iso(s),iso(e));
    let cells=[];for(let i=0;i<7;i++){const d=new Date(s);d.setDate(s.getDate()+i);cells.push(dayCell(d,true,m[iso(d)],true))}
    body=`<div class="week">${cells.join("")}</div>`;
  }
  return `<div class="bar"><div class="nav"><button type="button" class="iconb" data-nav="-1" aria-label="Previous">‹</button><button type="button" class="iconb" data-nav="1" aria-label="Next">›</button><h2><svg class="mlogo" aria-hidden="true" style="color:${["#f2789a","#8f5fe8","#5aa7e6","#f2b632"][cursor.getMonth()%4]}"><use href="#lily"/></svg>${esc(title)}</h2><button type="button" class="btn small light" data-nav="0">Today</button></div>${showSeg()}</div>
  <div class="board"><aside class="harbour" data-tray="1"><h3>Pond · ${unsched.length}</h3><p>Not on a day yet. Drag onto the calendar to schedule; drag back here to unschedule.</p>
    <div class="list">${unsched.map(x=>x.e?evPill(x.e):pill(x.r)).join("")||`<p>Nothing waiting. Nice.</p>`}</div></aside>
    <section class="cal" aria-label="Calendar"><svg class="cal-deco" viewBox="0 0 150 56" aria-hidden="true"><use href="#lily" x="0" y="10" width="56" height="46" style="color:#f7a8c4"/><use href="#lily" x="44" y="0" width="66" height="55" style="color:#ffffff"/><use href="#lily" x="98" y="14" width="50" height="42" style="color:#e3d0ff"/></svg>${body}</section></div>`;
}
function agenda(){
  const a=todayISO(),b=addDays(a,59);const m=itemsByDay(a,b);const keys=Object.keys(m).sort();
  const head=`<div class="bar"><div class="nav"><h2>Coming up</h2></div>${showSeg()}</div>`;
  if(!keys.length)return head+`<div class="empty"><p><b>Nothing in the next two months.</b> Add an event above, or tap a day on the Month view.</p></div>`;
  const row=it=>{const r=it.r,ev=it.type==="ev";
    const sub=ev?[r.location,r.bring&&("Bring: "+r.bring.split("\n")[0])].filter(Boolean).join(" · ")||ecat(r).label:"Reel · "+catOf(r.category).short+" · "+r.status;
    return `<button type="button" class="arow${!ev&&r.status==="Posted"?" done":""}" data-open="${esc(r.id)}" data-occ="${it.occ}" style="--c:${colorOf(it)}"><svg aria-hidden="true"><use href="#${ev?"padtop":icon(r)}"/></svg><span class="tm">${ev?(r.allDay?"All day":esc(r.start)):esc(r.uploadTime)}</span><span class="ab"><b>${esc(r.title)}${ev&&r.repeat!=="none"?" ↻":""}</b><small>${esc(sub)}</small></span></button>`};
  return head+`<div class="agenda">${keys.map(k=>`<section class="aday"><h3>${k===a?"Today":k===addDays(a,1)?"Tomorrow":esc(fmtDay(k))}</h3>${m[k].map(row).join("")}</section>`).join("")}</div>`;
}
function islands(){
  const list=visibleReels();if(!reels.length)return `<div class="empty"><p><b>No lilies yet.</b> Switch the form above to Reel to add one, or restore a backup.</p></div>`;
  const seg=`<div class="bar"><div class="seg" role="group" aria-label="Arrange">${[["old","Oldest first"],["new","Newest first"],["cat","By category"]].map(([k,l])=>`<button type="button" data-sort="${k}" aria-pressed="${sort===k}">${l}</button>`).join("")}</div></div>`;
  const ord=l=>{const s=l.slice().sort(byRec);return sort==="new"?s.reverse():s};
  if(sort==="cat")return seg+CATS.map(c=>{const g=ord(list.filter(r=>(r.category||"other")===c.k));return g.length?`<section class="group" style="--c:${c.c}"><h2><i></i>${esc(c.label)}</h2><div class="grid">${g.map(card).join("")}</div></section>`:""}).join("");
  return seg+`<div class="grid">${ord(list).map(card).join("")}</div>`;
}
function render(){
  const ae=document.activeElement;
  if(ae&&(main.contains(ae)||sheet.contains(ae))&&ae.matches("input,textarea,select")){pending=true;return}
  pending=false;counts();
  if(!loaded){main.innerHTML="";scrim.hidden=true;return}
  main.innerHTML=mode==="isles"?islands():mode==="agenda"?agenda():calendar();
  const f=openId&&locate(openId);
  if(quickDay){if(!sheet.querySelector("#qadd"))sheet.innerHTML=`<button type="button" class="close" data-close aria-label="Close">×</button>`+quickCard(quickDay);scrim.hidden=false}
  else if(f){sheet.innerHTML=`<button type="button" class="close" data-close aria-label="Close">×</button>`+(f.col==="reels"?card(f.r):evCard(f.r,openOcc));scrim.hidden=false}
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
  host.innerHTML=`<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">${out}</svg>`}

/* ---- little joys ---- */
function ripple(x,y){if(calm())return;["","b"].forEach(k=>{const d=document.createElement("span");d.className="ripple "+k;d.style.left=x+"px";d.style.top=y+"px";document.body.appendChild(d);setTimeout(()=>d.remove(),1200)})}
function petals(x,y){if(calm()||!document.body.animate)return;const cols=["#c9b7e6","#f6d04d","#f2789a","#ffffff","#8f5fe8"];
  for(let i=0;i<22;i++){const p=document.createElement("span");p.className="petal";p.style.background=cols[i%cols.length];document.body.appendChild(p);
    const a=Math.random()*Math.PI*2,v=60+Math.random()*110,dx=Math.cos(a)*v,up=-(70+Math.random()*120),r0=Math.random()*360;
    p.animate([{transform:`translate(${x}px,${y}px) rotate(${r0}deg) scale(.6)`,opacity:1},{transform:`translate(${x+dx*.7}px,${y+up}px) rotate(${r0+200}deg) scale(1)`,opacity:1,offset:.45},{transform:`translate(${x+dx}px,${y+up+160}px) rotate(${r0+420}deg) scale(.9)`,opacity:0}],{duration:1300+Math.random()*500,easing:"cubic-bezier(.2,.6,.4,1)"}).onfinish=()=>p.remove()}}
function bloom(id){bloomId=id;setTimeout(()=>{if(bloomId===id)bloomId=null},800)}

/* ---- drag and drop (mouse and touch) ---- */
let drag=null,justDragged=0;
function dropTarget(x,y){const el=document.elementFromPoint(x,y);return el&&el.closest("[data-day],[data-tray]")}
document.addEventListener("pointerdown",e=>{
  const src=e.target.closest("[data-drag]");if(!src||e.button>0)return;
  drag={id:src.dataset.drag,occ:src.dataset.occ||"",src,x:e.clientX,y:e.clientY,moved:false,ghost:null,over:null};
  src.setPointerCapture&&src.setPointerCapture(e.pointerId);
});
document.addEventListener("pointermove",e=>{
  if(!drag)return;
  if(!drag.moved){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return;
    drag.moved=true;const g=drag.src.cloneNode(true);g.classList.add("ghost");g.removeAttribute("data-drag");document.body.appendChild(g);drag.ghost=g;document.body.classList.add("dragging");drag.src.style.opacity=".35"}
  e.preventDefault();drag.ghost.style.left=e.clientX+"px";drag.ghost.style.top=e.clientY+"px";drag.cx=e.clientX;drag.cy=e.clientY;autoScroll();
  const t=dropTarget(e.clientX,e.clientY);if(t!==drag.over){drag.over&&drag.over.classList.remove("over");t&&t.classList.add("over");drag.over=t}
},{passive:false});
function autoScroll(){
  if(!drag||!drag.moved||drag.raf)return;
  const step=()=>{if(!drag){return}drag.raf=0;const y=drag.cy,h=innerHeight;let dy=0;if(y<70)dy=-Math.ceil((70-y)/4);else if(y>h-70)dy=Math.ceil((y-(h-70))/4);
    if(dy){scrollBy(0,dy);const t=dropTarget(drag.cx,drag.cy);if(t!==drag.over){drag.over&&drag.over.classList.remove("over");t&&t.classList.add("over");drag.over=t}drag.raf=requestAnimationFrame(step)}};
  drag.raf=requestAnimationFrame(step);
}
function moveEvent(e,occ,to){
  if(e.repeat!=="none"&&occ){
    // Move just this one: skip it in the series and make a one-off copy on the new day.
    if(occ===to)return null;
    save(e.id,{skip:[...e.skip,occ]});
    const {id,...rest}=e;return addEvent({...rest,repeat:"none",days:[],until:"",skip:[],date:to,seriesId:e.id})}
  if(e.date===to)return null;save(e.id,{date:to});return e}
function endDrag(ev,cancel){
  if(!drag)return;const d=drag;drag=null;d.raf&&cancelAnimationFrame(d.raf);
  d.ghost&&d.ghost.remove();d.over&&d.over.classList.remove("over");document.body.classList.remove("dragging");d.src.style.opacity="";
  if(!d.moved){if(!cancel){justDragged=Date.now();openCard(d.id,d.occ)}return}
  justDragged=Date.now();
  if(cancel)return;const t=dropTarget(ev.clientX,ev.clientY);const f=locate(d.id);if(!t||!f)return;const r=f.r;
  if(f.col==="events"){
    const to=t.dataset.day||"";if(!to&&!r.date)return;
    const moved=moveEvent(r,d.occ,to);if(moved){bloom(moved.id);render();if(to)ripple(ev.clientX,ev.clientY)}return}
  if(t.dataset.day){if(r.uploadDate===t.dataset.day)return;save(r.id,{uploadDate:t.dataset.day});bloom(r.id);render();ripple(ev.clientX,ev.clientY)}
  else if(t.dataset.tray){if(!r.uploadDate)return;save(r.id,{uploadDate:""});render()}
}
document.addEventListener("pointerup",e=>endDrag(e,false));
document.addEventListener("pointercancel",e=>endDrag(e,true));
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!scrim.hidden){openId=null;quickDay="";render();return}
  const src=e.target.closest&&e.target.closest("[data-drag]");if(src&&(e.key==="Enter"||e.key===" ")){e.preventDefault();openCard(src.dataset.drag,src.dataset.occ||"")}
});
function openCard(id,occ){openId=id;openOcc=occ||"";quickDay="";render();const f=sheet.querySelector(".close");f&&f.focus()}
function openQuick(k){if(!user){showAuth();return}openId=null;quickDay=k;render();setTimeout(()=>{const t=document.getElementById("qTitle");t&&t.focus()},0)}
scrim.addEventListener("click",e=>{if(e.target===scrim||e.target.closest("[data-close]")){openId=null;quickDay="";render()}});

/* ---- other controls ---- */
document.getElementById("modes").addEventListener("click",e=>{const b=e.target.closest("[data-mode]");if(!b)return;mode=b.dataset.mode;
  document.querySelectorAll("#modes button").forEach(x=>x.setAttribute("aria-pressed",x===b));store.set("reelMode",mode);render()});
document.getElementById("counts").addEventListener("click",e=>{const b=e.target.closest("[data-filter]");if(!b)return;filter=filter===b.dataset.filter?null:b.dataset.filter;render()});
main.addEventListener("click",e=>{
  const n=e.target.closest("[data-nav]");if(n){const v=+n.dataset.nav;if(v===0)cursor=new Date();else if(mode==="month")cursor=new Date(cursor.getFullYear(),cursor.getMonth()+v,1);else{cursor=new Date(cursor);cursor.setDate(cursor.getDate()+7*v)}render();return}
  const s=e.target.closest("[data-sort]");if(s){sort=s.dataset.sort;render();return}
  const sh=e.target.closest("[data-show]");if(sh){show=sh.dataset.show;store.set("show",show);render();return}
  const o=e.target.closest("[data-open]");if(o){openCard(o.dataset.open,o.dataset.occ);return}
  const day=e.target.closest("[data-day]");if(day&&!e.target.closest("[data-drag]")&&Date.now()-justDragged>400)openQuick(day.dataset.day);
});
[main,sheet].forEach(root=>{
  root.addEventListener("change",e=>{const el=e.target;const isle=el.closest(".isle");if(!isle||!el.dataset.f)return;const f=locate(isle.dataset.id);if(!f)return;
    const k=el.dataset.f;let v=el.type==="checkbox"?el.checked:el.value;
    if(k==="title"&&!String(v).trim())v=f.col==="reels"?"Untitled reel":"Untitled event";
    const patch={[k]:v};
    if(f.col==="events"){const r=f.r;
      if(k==="start"&&v&&(!r.end||r.end<=v))patch.end=plusHour(v);
      if(k==="allDay"&&!v&&!r.start)patch.start="09:00";
      if(k==="repeat"&&(v==="weekly"||v==="biweekly")&&!r.days.length&&parse(r.date))patch.days=[parse(r.date).getDay()];
      if(k==="repeat"&&v==="none")openOcc=r.date;
      if(k==="date"&&r.repeat==="none")openOcc=v}
    save(f.r.id,patch);
    if(el.matches("select,input[type=date],input[type=time],input[type=checkbox]")){pending=true;if(document.activeElement===el)el.blur();else setTimeout(render,0)}});
  root.addEventListener("input",e=>{const el=e.target;const isle=el.closest(".isle");if(!isle||!el.matches("textarea,.title,input[data-f=location]"))return;save(isle.dataset.id,{[el.dataset.f]:el.value},600)});
  root.addEventListener("click",e=>{const isle=e.target.closest(".isle");if(!isle||!isle.dataset.id)return;const f=locate(isle.dataset.id);if(!f)return;const r=f.r;
    const s=e.target.closest("[data-status]");if(s){const prev=r.status||"To do",nx=s.dataset.status;if(prev===nx)return;const b=s.getBoundingClientRect();save(r.id,{status:nx});bloom(r.id);render();if(nx==="Posted")petals(b.left+b.width/2,b.top+b.height/2);return}
    const dw=e.target.closest("[data-dow]");if(dw){const d=+dw.dataset.dow;const cur=r.days.length?r.days:[parse(r.date)?.getDay()??1];
      const next=cur.includes(d)?cur.filter(x=>x!==d):[...cur,d];if(!next.length)return;save(r.id,{days:next});render();return}
    const a=e.target.closest("[data-act]");if(!a)return;const act=a.dataset.act;
    if(act==="unplan"){save(r.id,{uploadDate:""});render()}
    else if(act==="skip"){const occ=isle.dataset.occ;if(occ){save(r.id,{skip:[...r.skip,occ]});openId=null;render();note.textContent=`Skipped "${r.title}" on ${fmtDay(occ)}. Open another date of it to bring it back.`}}
    else if(act==="unskip"){save(r.id,{skip:[]});render()}
    else if(act==="askdel"){confirmDel[r.id]=true;render()}else if(act==="keep"){delete confirmDel[r.id];render()}
    else if(act==="delete"){delete confirmDel[r.id];remove(r.id);render()}
  });
});

/* ---- backup and restore ---- */
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement("a");a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
document.getElementById("exportBtn").addEventListener("click",()=>{
  if(!reels.length&&!events.length){note.textContent="Nothing to back up yet.";return}
  download("reel-lilies-backup-"+todayISO()+".json",JSON.stringify({app:"reel-lilies",version:3,exported:new Date().toISOString(),reels,events},null,2),"application/json");
  note.textContent="Backup downloaded.";
});
const fileIn=document.getElementById("importFile");
document.getElementById("importBtn").addEventListener("click",()=>{if(!user){showAuth();return}fileIn.click()});
const unwrap=raw=>raw&&typeof raw==="object"?(raw.data&&typeof raw.data==="object"?{id:raw.id,...raw.data}:raw):null;
function parseBackup(data){
  if(Array.isArray(data))return{reels:data,events:[]};
  if(data&&(Array.isArray(data.reels)||Array.isArray(data.events)))return{reels:data.reels||[],events:data.events||[]};return null}
function importAll(b){
  const have=new Set([...reels,...events].map(r=>r.id));let added=0,updated=0;const items=[];
  for(const raw of b.reels){const o=unwrap(raw);if(!o)continue;const r=clean(o);have.has(r.id)?updated++:added++;items.push(["reels",r])}
  for(const raw of b.events){const o=unwrap(raw);if(!o)continue;const r=cleanEv(o);have.has(r.id)?updated++:added++;items.push(["events",r])}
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
    const b=parseBackup(JSON.parse(text));if(!b)throw new Error("format");const n=b.reels.length+b.events.length;
    if(!confirm(`Bring ${n} ${b.events.length?"items":"reels"} into your Reel Lilies account?`))return;importAll(b);
  }catch(_){note.textContent="That import link didn't work. Use Restore / import with the backup file instead."}
}

addEventListener("hashchange",()=>{if(loaded)importFromLink()});

/* ---- sign in ---- */
const authScrim=document.getElementById("authScrim"),authForm=document.getElementById("authForm"),authMsg=document.getElementById("authMsg");
const accountBtn=document.getElementById("signOutBtn");
function showAuth(){authScrim.hidden=false;setTimeout(()=>document.getElementById("aEmail").focus(),0)}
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
  const create=e.submitter&&e.submitter.dataset.create==="1";const em=document.getElementById("aEmail").value.trim(),pw=document.getElementById("aPass").value;
  authMsg.textContent=create?"Creating your account…":"Signing in…";
  try{create?await createUserWithEmailAndPassword(auth,em,pw):await signInWithEmailAndPassword(auth,em,pw)}catch(err){authMsg.textContent=authErr(err)}});
document.getElementById("forgotBtn").addEventListener("click",async()=>{const em=document.getElementById("aEmail").value.trim();
  if(!em){authMsg.textContent="Type your email above first.";return}
  try{await sendPasswordResetEmail(auth,em);authMsg.textContent="Check your email for a link to reset your password."}catch(err){authMsg.textContent=authErr(err)}});
accountBtn.addEventListener("click",async()=>{if(!confirm("Sign out of Reel Lilies on this device?"))return;await signOut(auth)});

/* ---- online / offline ---- */
function setNote(){
  if(!user)return;
  note.textContent=navigator.onLine?"Tap a day to add an event, tap anything to edit it, or drag things between days. Changes sync to all your devices.":"You're offline. Changes are saved on this device and will sync when you're back online.";
}
addEventListener("online",setNote);addEventListener("offline",setNote);

/* ---- install as an app ---- */
let installEvt=null;const installBtn=document.getElementById("installBtn");
addEventListener("beforeinstallprompt",e=>{e.preventDefault();installEvt=e;installBtn.hidden=false});
installBtn.addEventListener("click",async()=>{if(!installEvt)return;installEvt.prompt();try{await installEvt.userChoice}catch(_){}installEvt=null;installBtn.hidden=true});
addEventListener("appinstalled",()=>{installBtn.hidden=true});
if("serviceWorker" in navigator&&/^https?:$/.test(location.protocol))addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));

/* ---- boot ---- */
{const m=store.get("reelMode");if(["month","week","agenda","isles"].includes(m)){mode=m;document.querySelectorAll("#modes button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.mode===m))}
 const s=store.get("show");if(["all","events","reels"].includes(s))show=s}
render();
if(!configured){note.textContent="Almost ready: this app isn't connected to its database yet.";}
else{
  fb=initializeApp(firebaseConfig);auth=getAuth(fb);
  db=initializeFirestore(fb,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
  if(emu){connectAuthEmulator(auth,"http://127.0.0.1:9099",{disableWarnings:true});connectFirestoreEmulator(db,"127.0.0.1",8080)}
  onAuthStateChanged(auth,u=>{
    unsubs.forEach(f=>f());unsubs=[];user=u;reels=[];events=[];loaded=false;openId=null;quickDay="";
    accountBtn.hidden=!u;
    if(!u){note.textContent="Sign in to see your calendar.";render();showAuth();return}
    hideAuth();accountBtn.title="Signed in as "+(u.email||"");note.textContent="Loading…";render();
    const onErr=err=>{loaded=true;note.textContent=err&&err.code==="permission-denied"?"The database refused access. Check the Firestore rules step in the setup guide.":"Couldn't load your calendar. Reload to try again.";render()};
    unsubs.push(onSnapshot(collection(db,"users",u.uid,"reels"),snap=>{
      const first=!loaded;reels=snap.docs.map(d=>clean({id:d.id,...d.data(),...(dirty[d.id]||{})}));loaded=true;
      if(first){setNote();importFromLink()}
      if(!drag)render();
    },onErr));
    unsubs.push(onSnapshot(collection(db,"users",u.uid,"events"),snap=>{
      events=snap.docs.map(d=>cleanEv({id:d.id,...d.data(),...(dirty[d.id]||{})}));if(loaded&&!drag)render();
    },onErr));
  });
}
