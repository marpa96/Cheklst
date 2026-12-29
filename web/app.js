import {renderInline,webLinks} from './links.js';
import {inProgress,syncCompletion,parse,latest,newState,markdownOf,openChecklist,versionOf,tasks,current,complete,setItem,restart,closeRun,nextChecklist,sortChecklists,saveDraft,restore,deleteChecklist,copyChecklist,addCategory,renameCategory,deleteCategory,moveCategory,ensureCategory,validateState,persistable,automaticTarget,UNCATEGORIZED,noteKey,getNote,setNote,NOTE_LIMIT,reorder,reorderCategory,subsOf,addSub,renameSub,deleteSub,reorderSub} from './core.js';
import {sortable,GRIP} from './sortable.js';
import {runCalcs,substitute,format,CALC_TEMPLATE} from './calc.js';
import {applyLibrary,setOffline,downloadLibrary,repoName,DEFAULT_REPO} from './library.js';
import {ROW_TYPES,CALLOUTS,markdownToRows,rowsToMarkdown,newRow,moveRow} from './editor.js';
import {detectWidgets,clock,stepFor,stepValue} from './widgets.js';
import {startAmbient,phase,hueFor,palette,ambientEnabled,setAmbientEnabled} from './ambient.js';
import {pageTransition,viewTransition,flowHTML,animateFlows,setFlow,haptic,confetti,swipeable,reduced} from './motion.js';
import {toast} from './toast.js';
import {loadPhotos,photosFor,addPhoto,fullPhoto,removePhoto,restorePhoto,copyPhotos,exportPhotos,importPhotos,PHOTO_LIMIT} from './photos.js';
import {feature,setFeature} from './features.js';
import {startVoice} from './voice.js';
import {keepAwake,awakeEnabled,setAwakeEnabled,awakeSupported} from './awake.js';
import {currentTip,dismissTip,nextTip,learned,tipsEnabled,setTipsEnabled} from './tips.js';
import {finishTitle,subline,took,milestone,pop,spark,chime,fanfare,soundEnabled,setSoundEnabled} from './fun.js';
import {openSheet,closeSheet} from './sheet.js';
import {openCommand} from './command.js';
import {createSync,newCode,readCode,showCode,SYNC_URL} from './sync.js';
import {undoOnto} from './syncdoc.js';
import {runJS,runJSBlocks} from './jscalc.js';
import {JS_TEMPLATE} from './jsrunner.js';
import {dueInfo,dueList,lastDone,nextDue,relativeDay,describeSchedule,addInterval,dayKey,setSchedule,recordCompletion,UNITS} from './schedule.js';

export const BUILD='12';
const KEY='cheklst.state.v1',MODE_KEY='cheklst.runMode.v1';
const $=s=>document.querySelector(s), main=$('#main');
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(action,text,cls='',extra='')=>`<button type="button" data-action="${action}" class="${cls}" ${extra}>${text}</button>`;
const gripButton=what=>`<button type="button" class="grip" data-sort-handle aria-label="Move ${what}: drag, or press the up and down arrow keys" title="Drag to move">${GRIP}</button>`;
const isMac=/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent);

let backupPhotos=null;
let state, page='home', categoryId=null, editingCategory=null, backupCandidate=null, locked=false;
let session={};                     // library checklist text for this app session (not persisted unless saved offline)
let library={busy:false,message:''};
let scrollTimer;
let js={id:null,results:{},vars:{}},jsSeq=0;   // latest JavaScript calculation results for the open checklist
let runMode='list';try{runMode=localStorage.getItem(MODE_KEY)==='focus'?'focus':'list';}catch{}

// ---------- state ----------
function notice(message){if(message)toast(message,{type:'error'});}
let lastSaved=null,merges=0; // the exact text this window last saved, and how often other devices' changes came in
function save(next){const text=JSON.stringify(persistable(next));localStorage.setItem(KEY,text);lastSaved=text;syncSoon();}
function change(action,redraw=true){
  if(locked){notice('Saved data needs recovery first. Download it from the recovery screen.');return false;}
  try{const next=structuredClone(state);action(next);validateState(next);save(next);state=next;if(redraw)render();return true;}
  catch(e){notice(e.message);return false;}
}
// Do something right away and offer Undo, instead of asking "are you sure?" first.
function undoable(message,action,{redraw=true}={}){
  const before=structuredClone(state),beforePage=page,beforeCategory=categoryId;
  if(!change(action,redraw))return false;
  const afterwards=state,mergesThen=merges;
  toast(message,{type:'success',action:{label:'Undo',run:()=>{try{const back=merges===mergesThen?before:undoOnto(state,before,afterwards);validateState(back);save(back);state=back;categoryId=beforeCategory;go(beforePage);}catch(e){notice(e.message);}}}});
  return true;
}
const active=()=>state.checklists.find(c=>c.id===state.active);
const run=()=>state.runs[state.active];
const visible=()=>state.checklists.filter(c=>!c.retired);
const category=()=>state.categories.find(c=>c.id===categoryId);
const categoryNamed=name=>state.categories.find(c=>c.name===name);
const available=c=>markdownOf(c,session)!==null;
const progressOf=r=>{const t=tasks(r);return {total:t.length,done:t.filter(b=>r.states[b.line]==='done').length,pending:t.filter(b=>r.states[b.line]==='pending').length};};
function checklistsIn(name){return sortChecklists(visible().filter(c=>c.category===name));}

// ---------- navigation ----------
function go(where,{after}={}){
  savePosition();closeSheet();
  const from=page;
  pageTransition(from,where,()=>{page=where;editingCategory=null;render();main.scrollTop=0;after?.();});
}
function open(id){
  const c=state.checklists.find(c=>c.id===id);if(!c)return;
  if(!state.runs[id]&&!available(c)){notice(`“${c.title}” isn’t saved on this device. Connect to the internet, or turn on Save offline while connected.`);return;}
  savePosition();
  const prev=active(),prevRun=run();
  if(!change(s=>openChecklist(s,id,markdownOf(c,session)),false))return;
  go('run',{after:restorePosition});
  if(inProgress(state).length>1)learned('multi');
  // Switching mid-checklist is fine: say where the other one went.
  if(prev&&prev.id!==id&&prevRun&&state.runs[prev.id]&&!complete(prevRun)){const p=progressOf(prevRun);toast(`“${prev.title}” is saved at ${p.done} of ${p.total}. It’s under In progress on Home.`,{icon:'⏸'});}
}
function contextHue(){
  if(page==='category')return category()?hueFor(category().name):null;
  if(['run','history'].includes(page)&&active())return hueFor(active().category);
  if(page==='edit'&&state.draft)return hueFor(state.draft.category);
  return null;
}
function render(){
  if(!state)return;
  const views={home,category:categoryPage,all:allPage,run:runner,edit:editor,categories:categoriesPage,settings,history};
  if(page==='run'&&!active()||page==='category'&&!category())page='home';
  main.innerHTML=views[page]();
  main.dataset.page=page;
  const hue=contextHue(),root=document.documentElement;
  if(hue===null)root.style.removeProperty('--ctx');else root.style.setProperty('--ctx',hue);
  $('#resume').hidden=!active()||page==='run';
  document.querySelectorAll('.bottom [data-action]').forEach(b=>b.setAttribute('aria-current',b.dataset.action===page||(b.dataset.action==='home'&&['category','all'].includes(page))?'page':'false'));
  renderHeader();updateReturn();bindGestures();animateFlows(document);updateBadge();keepAwake(page==='run');
  if(page==='run')refreshJS();
  if(page==='edit')previewAllJS();
}

// ---------- shared pieces ----------
function categoryIcon(cat){return cat?.icon?escape(cat.icon):'☷';}
const hueStyle=name=>`style="--cat:${hueFor(name)}"`;
function offlineToggle(c){
  if(c.source==='device')return '<span class="chip" title="Created in the app; always stored on this device">On device</span>';
  const label=c.offline?'Saved offline':'Online only';
  return `<label class="switch" title="Save this checklist on this device so it works without internet"><input type="checkbox" data-offline="${escape(c.id)}" ${c.offline?'checked':''} aria-label="Save “${escape(c.title)}” offline"><span class="slider" aria-hidden="true"></span><span class="switch-label">${label}</span></label>`;
}
const dueChip=info=>`<span class="due-chip ${info.tone}">${escape(info.label)}</span>`;
function ring(fraction,content='',cls=''){return `<span class="ring ${cls}" style="--p:${Math.round(Math.max(0,Math.min(1,fraction))*100)}" aria-hidden="true"><span>${content}</span></span>`;}
function checklistRow(c,i=0){
  const r=state.runs[c.id],p=r?progressOf(r):null;
  const last=lastDone(c),due=dueInfo(c);
  const status=r?`In progress · ${p.done}/${p.total}`:last?`Done ${relativeDay(last)}`:c.source==='library'?'From GitHub':'Created in app';
  const unavailable=!r&&!available(c);
  return `<div class="procedure-row ${unavailable?'unavailable':''}" style="--i:${i}" data-search="${escape(c.title+' '+c.category+' '+(c.sub||''))}"><button type="button" class="procedure" data-action="open" data-id="${escape(c.id)}">${r?ring(p.total?p.done/p.total:0):'<span class="ring empty" aria-hidden="true"></span>'}<span class="copy"><strong>${escape(c.title)}</strong><small>${escape(status)}${c.schedule?` · ${escape(describeSchedule(c.schedule))}`:''}${unavailable?' · needs internet':''}</small>${due?dueChip(due):''}</span><span class="chevron">›</span></button>${offlineToggle(c)}</div>`;
}
function libraryLine(){
  const l=state.library;
  if(library.busy)return 'Syncing with GitHub…';
  if(library.message)return library.message;
  if(!l.repo)return 'No GitHub library set. Add one in Settings.';
  if(l.bundled)return 'Showing the starter library bundled with the app. Your GitHub library hasn’t been reached yet.';
  return l.syncedAt?`Synced ${new Date(l.syncedAt).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})}`:'Not synced with GitHub yet.';
}
const shortcut=isMac?'⌘K':'Ctrl K';
const MIC_ICON='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
const SEARCH_ICON='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';

// ---------- tips ----------
function tipHTML(tip){
  if(!tip)return '';
  return `<aside class="tip-card" aria-label="Tip"><div class="tip-head"><span class="tip-icon" aria-hidden="true">${tip.icon}</span><span class="eyebrow">Did you know?</span>${button('tip-done','✕','tip-close','aria-label="Hide tips for today"')}</div><h3>${escape(tip.title)}</h3><p>${escape(tip.text)}</p><div class="tip-actions">${tip.action?button('tip-go',`${escape(tip.cta)} →`,'tip-cta',`data-tip="${tip.id}" data-go="${tip.action}"`):''}${button('tip-done','Got it','tip-quiet')}${button('tip-next','Another tip','tip-quiet')}</div></aside>`;
}
function swapTip(tip){
  const slot=$('#tip-slot');if(!slot)return;
  const old=slot.querySelector('.tip-card');
  const put=()=>{slot.innerHTML=tipHTML(tip);};
  if(!old||reduced()){put();return;}
  old.classList.add('leaving');setTimeout(put,220);
}

// ---------- pages ----------
function home(){
  const p=phase();
  let html=`<header class="hero"><span class="eyebrow">${escape(new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'}))}</span><h1 class="greeting"><span class="grad">${p.greeting}</span> <span class="wave" aria-hidden="true">${p.icon}</span></h1><p class="hero-line">${escape(subline({phaseName:p.name,running:inProgress(state).length,due:dueList(visible().filter(c=>!state.runs[c.id]))}))}</p></header>`;
  html+=`<button type="button" class="search-pill" data-action="command">${SEARCH_ICON}<span>Search checklists, items, actions</span><kbd>${shortcut}</kbd></button>`;
  const running=inProgress(state);
  if(running.length){
    const [{c:first,run:r}]=running,pr=progressOf(r),next=tasks(r).find(b=>b.line===current(r));
    html+=`<button type="button" class="resume-card" data-action="open" data-id="${escape(first.id)}" ${hueStyle(first.category)}>${ring(pr.total?pr.done/pr.total:0,`${Math.round(pr.total?pr.done/pr.total*100:0)}%`,'big')}<span class="copy"><span class="eyebrow">CONTINUE · ${escape(first.category)}</span><strong>${escape(first.title)}</strong><small>${next?`Next: ${escape(substitute(next.text,runCalcs(parse(r.markdown),r.calc||{}).vars))}`:'All done'}</small>${(()=>{const d=dueInfo(first);return d&&d.tone!=='later'?dueChip(d):'';})()}</span><span class="go" aria-hidden="true">→</span></button>`;
    if(running.length>1){
      html+=`<div class="section-label">Also in progress</div><div class="mini-list">`;
      for(const {c,run:r} of running.slice(1)){const p=progressOf(r);html+=`<button type="button" class="mini-row" data-action="open" data-id="${escape(c.id)}" ${hueStyle(c.category)}>${ring(p.total?p.done/p.total:0)}<span class="copy"><strong>${escape(c.title)}</strong><small>${p.done} of ${p.total} · last touched ${escape(relativeDay(new Date(r.touched||r.started||Date.now())))}</small></span>${(()=>{const d=dueInfo(c);return d&&d.tone!=='later'?dueChip(d):'<span class="chevron">›</span>';})()}</button>`;}
      html+='</div>';
    }
  }
  const due=dueList(visible().filter(c=>!state.runs[c.id]));
  if(due.length){
    html+=`<div class="section-label">Due</div><div class="mini-list">`;
    for(const {c,info} of due){const last=lastDone(c);html+=`<button type="button" class="mini-row due ${info.tone}" data-action="open" data-id="${escape(c.id)}" ${hueStyle(c.category)}><span class="cat-icon">${categoryIcon(categoryNamed(c.category))}</span><span class="copy"><strong>${escape(c.title)}</strong><small>${escape(describeSchedule(c.schedule))} · ${last?`last done ${escape(relativeDay(last))}`:'never done'}</small></span>${dueChip(info)}</button>`;}
    html+='</div>';
  }
  html+=`<div class="row between section-head"><h2>Categories</h2>${button('categories','Edit','small quiet','aria-label="Manage categories"')}</div>`;
  if(!state.categories.length)html+=`<div class="card empty"><p>A blank slate. Make a category to get rolling.</p>${button('categories','Create a category','primary')}</div>`;
  html+='<div class="category-grid">';
  state.categories.forEach((cat,i)=>{
    const list=checklistsIn(cat.name),running=list.filter(c=>state.runs[c.id]).length;
    html+=button('category',`<span class="cat-icon">${categoryIcon(cat)}</span><strong>${escape(cat.name)}</strong><span class="count">${flowHTML(`cat-${cat.id}`,list.length)}</span>${running?`<span class="live">${running} in progress</span>`:''}`,'category-button',`data-id="${escape(cat.id)}" style="--cat:${hueFor(cat.name)};--i:${i}"`);
  });
  html+='</div>';
  html+=`<div id="tip-slot">${tipHTML(currentTip())}</div>`;
  html+=`<div class="library-line"><span class="dot ${library.busy?'busy':state.library.syncedAt&&!state.library.bundled?'ok':''}" aria-hidden="true"></span><p class="help" id="library-status">${escape(libraryLine())}</p>${button('sync',library.busy?'Syncing…':'Sync','small outline',library.busy?'disabled':'')}</div>`;
  return html;
}
// A category's checklists: loose ones first, then one section per subcategory, in order.
function groupedList(cat,list,{empties=true}={}){
  const subs=cat.subs||[],loose=list.filter(c=>!c.sub||!subs.includes(c.sub));
  let html=loose.map(checklistRow).join('');
  for(const sub of subs){
    const items=list.filter(c=>c.sub===sub);
    if(!items.length&&!empties)continue;
    html+=`<section class="sub-section" data-group><div class="sub-head"><h2>${escape(sub)}</h2><span class="sub-count">${items.length}</span>${empties?button('sub-options','•••','sub-menu',`data-id="${escape(cat.id)}" data-sub="${escape(sub)}" aria-label="${escape(sub)} options"`):''}</div>`;
    html+=items.length?items.map(checklistRow).join(''):`<p class="sub-empty">Nothing here yet. ${button('new','＋ Add a checklist','link-button',`data-category="${escape(cat.name)}" data-sub="${escape(sub)}"`)}</p>`;
    html+='</section>';
  }
  return html;
}
function categoryPage(){
  const cat=category();if(!cat){page='home';return home();}
  const list=checklistsIn(cat.name);
  let html=`${button('home','← Home','quiet back')}<header class="category-hero" ${hueStyle(cat.name)}><span class="cat-icon big">${categoryIcon(cat)}</span><div><h1>${escape(cat.name)}</h1><p class="subtitle">${list.length} checklist${list.length===1?'':'s'}</p></div></header>`;
  html+=list.length||cat.subs?.length?groupedList(cat,list):'<div class="card empty"><p>Nothing here yet. Your first checklist is one tap away.</p></div>';
  html+=`<div class="category-actions">${button('new','＋ New checklist','primary',`data-category="${escape(cat.name)}"`)}${button('new-sub','＋ Subcategory','outline')}</div>`;
  if(list.some(c=>c.source==='library'))html+='<p class="help">“Save offline” keeps a GitHub checklist on this device so it opens without internet. Checklists you create in the app are always on this device.</p>';
  return html;
}
function allPage(){
  let html=`${button('home','← Home','quiet back')}<h1>All checklists</h1><label for="search">Search</label><input id="search" type="search" placeholder="Find a checklist…" autocomplete="off"><div id="procedures">`;
  for(const cat of state.categories){
    const list=checklistsIn(cat.name);if(!list.length)continue;
    html+=`<section data-group><h2>${categoryIcon(cat)} ${escape(cat.name)}</h2>${groupedList(cat,list,{empties:false})}</section>`;
  }
  return html+'</div><p id="no-results" class="help" hidden>No matching checklists.</p>';
}

// ---------- running a checklist ----------
function headingHTML(b,vars){
  const level=Math.min(6,Math.max(2,b.level));
  return `<h${level} data-line="${b.line}" id="line-${b.line}" class="source-heading level-${b.level}">${renderInline(substitute(b.text,vars))}</h${level}>`;
}
function calcHTML(b,result){
  if(result.error)return `<div class="calc card" data-line="${b.line}" id="line-${b.line}"><span class="eyebrow">CALCULATION</span><p class="calc-error">${escape(result.error)}</p></div>`;
  const inputs=result.inputs.map(i=>calcInputHTML(i)).join('');
  const outputs=result.outputs.map(o=>`<div class="calc-output"><span>${escape(o.label)}</span><strong data-output="${escape(o.name)}">${o.error?'—':flowHTML(`out-${o.name}`,format(o.value))}</strong></div><p class="calc-error" data-output-error="${escape(o.name)}" ${o.error?'':'hidden'}>${escape(o.error||'')}</p>`).join('');
  const problems=(result.problems||[]).map(p=>`<p class="calc-error">“${escape(p.name)}”: ${escape(p.error)}</p>`).join('');
  return `<div class="calc card" data-line="${b.line}" id="line-${b.line}"><span class="eyebrow">CALCULATION</span>${result.title?`<h3>${escape(result.title)}</h3>`:''}<div class="calc-grid">${inputs}</div>${outputs}${problems}</div>`;
}
// Inputs pick their control from how they're written: a number field, a yes/no switch, or choices.
function calcInputHTML(i){
  const name=escape(i.name),label=escape(i.label),fid='calc-'+String(i.name).replace(/[^A-Za-z0-9_-]/g,'_');
  if(i.type==='bool')return `<div class="calc-field wide"><label class="switch inline calc-switch"><input type="checkbox" data-calc-bool="${name}" ${i.value?'checked':''}><span class="slider" aria-hidden="true"></span><span>${label}</span></label></div>`;
  if(i.type==='choice')return `<div class="calc-field wide"><span class="calc-label" id="${fid}-label">${label}</span><div class="choice-row" role="radiogroup" aria-labelledby="${fid}-label">${i.options.map(o=>button('calc-choice',escape(o.label),o.label===i.raw?'selected':'',`data-name="${name}" data-value="${escape(o.label)}" role="radio" aria-checked="${o.label===i.raw}"`)).join('')}</div></div>`;
  return `<div class="calc-field"><label for="${fid}" data-scrub="${escape(i.name)}" title="Drag sideways to adjust">${escape(i.label)} <span class="scrub-hint" aria-hidden="true">⇔</span></label><div class="stepper">${button('calc-step','−','',`data-name="${escape(i.name)}" data-dir="-1" aria-label="Decrease ${escape(i.label)}"`)}<input id="${fid}" data-calc="${escape(i.name)}" inputmode="decimal" autocomplete="off" value="${escape(i.raw)}" ${i.error?'aria-invalid="true"':''}>${button('calc-step','+','',`data-name="${escape(i.name)}" data-dir="1" aria-label="Increase ${escape(i.label)}"`)}</div></div>`;
}
// A JavaScript calculation card. Its inputs and results come from running the code in the sandbox.
function jsHTML(b,res){
  const open=`<div class="calc card js-calc" data-line="${b.line}" id="line-${b.line}"><span class="eyebrow">CALCULATION · JS</span>`;
  if(!res)return `${open}<p class="help">Calculating…</p></div>`;
  const inputs=res.inputs.map(calcInputHTML).join('');
  const outputs=res.outputs.map((o,k)=>`<div class="calc-output"><span>${escape(o.label)}</span><strong data-output="js-${b.line}-${k}" class="${typeof o.value==='string'?'text':''}">${o.value===null?'—':typeof o.value==='number'?flowHTML(`js-${b.line}-${k}`,format(o.value)):escape(o.value)}</strong></div>`).join('');
  return `${open}${res.title?`<h3>${escape(res.title)}</h3>`:''}<div class="calc-grid">${inputs}</div>${outputs}${res.error?`<p class="calc-error">${escape(res.error)}</p>`:''}</div>`;
}
// Re-run the open checklist's JavaScript calculations. Numbers update in place while typing;
// the page re-renders when the shape changes (new inputs, an error appears or clears).
function refreshJS({live=false}={}){
  const r=run();if(page!=='run'||!r)return;
  const id=state.active,blocks=parse(r.markdown);
  if(!blocks.some(b=>b.kind==='js')){js={id,results:{},vars:{}};return;}
  const mine=++jsSeq,saved={...(r.calc||{})};
  runJSBlocks(blocks,saved,runCalcs(blocks,saved).vars).then(out=>{
    if(mine!==jsSeq||state.active!==id)return;
    if(js.id===id&&JSON.stringify(out)===JSON.stringify({results:js.results,vars:js.vars}))return;
    const shape=o=>JSON.stringify(Object.entries(o.results).map(([l,x])=>[l,x.title,x.error,x.inputs.map(i=>[i.type,i.label,i.raw,i.options]),x.outputs.map(o=>[o.label,typeof o.value])]));
    const before=js.id===id?shape(js):null;
    js={id,...out};
    if(page!=='run')return;
    const typing=!!document.activeElement?.closest?.('[data-calc]');
    if(before===shape(out)||(live&&typing)){
      for(const [line,res] of Object.entries(out.results))res.outputs.forEach((o,k)=>{
        const el=main.querySelector(`[data-output="js-${line}-${k}"]`);if(!el)return;
        if(typeof o.value==='number'){const f=el.querySelector('.flow');if(f)setFlow(f,format(o.value));else el.innerHTML=flowHTML(`js-${line}-${k}`,format(o.value));}
        else el.textContent=o.value??'—';
      });
      if(!typing&&Object.keys(out.vars).length)render(); // refresh {{names}} in items
      return;
    }
    if(!typing)render();
  });
}
// Editor preview for JavaScript rows: runs with the starting values.
const jsPreviewTimers={};
function previewJS(i,code){
  clearTimeout(jsPreviewTimers[i]);
  jsPreviewTimers[i]=setTimeout(async()=>{
    const res=await runJS(code);const el=main.querySelector(`[data-preview="${i}"]`);if(!el)return;
    const lines=[];
    if(res.error)lines.push(`<p class="calc-error">${escape(res.error)}</p>`);
    else lines.push(`<p class="help">✓ ${res.inputs.length} input${res.inputs.length===1?'':'s'}${res.outputs.map(o=>` · ${escape(o.label)} = ${o.value===null?'—':escape(typeof o.value==='number'?format(o.value):o.value)}`).join('')}</p>`);
    for(const l of res.logs.slice(0,5))lines.push(`<p class="help mono-line">console: ${escape(l)}</p>`);
    el.innerHTML=lines.join('');
  },250);
}
function previewAllJS(){state.draft?.rows?.forEach((row,i)=>{if(row.type==='js')previewJS(i,row.text);});}
// ---------- item notes ----------
function noteFor(b){return getNote(active(),noteKey(b));}
const openNotes=new Set();   // notes expanded to show every line (this session only)
function noteHTML(b,note,r){
  const key=noteKey(b),pics=photosFor(state.active,key),done=r?.states[b.line]==='done';
  const strip=pics.length?`<div class="photo-strip">${pics.map((p,i)=>`<button type="button" class="photo-thumb" data-action="photo-view" data-photo="${escape(p.id)}" data-line="${b.line}" aria-label="Photo ${i+1} of ${pics.length}"><img src="${escape(p.thumb)}" alt="" draggable="false"></button>`).join('')}</div>`:'';
  const canAdd=feature('photos')&&pics.length<PHOTO_LIMIT;
  if(!note)return strip+(done?'':`<div class="note-line"><button type="button" class="add-note" data-action="note" data-line="${b.line}">＋ Add a note</button>${canAdd?`<button type="button" class="add-note" data-action="photo-add" data-line="${b.line}">＋ Photo</button>`:''}</div>`);
  const lines=note.text.split('\n'),more=lines.length-1,open=openNotes.has(key);
  const toggle=more?`<button type="button" class="note-more" data-action="note-expand" data-line="${b.line}" aria-expanded="${open}">${open?'Show less':`${more} more line${more===1?'':'s'}`}</button>`:'';
  return strip+`<div class="item-note" title="Your note · ${escape(relativeDay(new Date(note.updated)))}"><span class="note-body">${renderInline(open?note.text:lines[0])}</span><span class="note-links">${toggle}<button type="button" class="note-more" data-action="note" data-line="${b.line}">Edit note</button>${canAdd&&!done?`<button type="button" class="note-more" data-action="photo-add" data-line="${b.line}">＋ Photo</button>`:''}</span></div>`;
}
// ---------- item photos ----------
function pickPhoto(line){
  const b=tasks(run()).find(t=>t.line===line);if(!b)return;
  const cid=state.active,key=noteKey(b);
  const input=document.createElement('input');input.type='file';input.accept='image/*';
  input.onchange=async()=>{
    const file=input.files?.[0];if(!file)return;
    try{await addPhoto(cid,key,file);learned('photos');haptic(10);if(page==='run'&&state.active===cid){render();restorePosition();}toast('Photo added.',{type:'success',icon:'📷'});}
    catch(e){notice(e.message||'That photo couldn’t be saved.');}
  };
  input.click();
}
async function viewPhoto(id,line){
  const b=tasks(run()).find(t=>t.line===line),pics=b?photosFor(state.active,noteKey(b)):[],i=pics.findIndex(p=>p.id===id);
  if(i<0)return;
  const nav=pics.length>1?`<div class="photo-nav">${button('photo-view','‹','icon-button',`data-keep data-photo="${escape(pics[(i-1+pics.length)%pics.length].id)}" data-line="${line}" aria-label="Previous photo"`)}<span>${i+1} of ${pics.length}</span>${button('photo-view','›','icon-button',`data-keep data-photo="${escape(pics[(i+1)%pics.length].id)}" data-line="${line}" aria-label="Next photo"`)}</div>`:'';
  const html=`<figure class="photo-view"><div class="photo-frame"><img id="photo-full" src="${escape(pics[i].thumb)}" alt="Photo for ${escape(b.text)}"></div><figcaption class="help">Added ${escape(relativeDay(new Date(pics[i].created)))}</figcaption></figure>${nav}<div class="sheet-actions">${button('photo-delete','Delete photo','danger-text full',`data-photo="${escape(id)}" data-line="${line}"`)}</div>`;
  const open=document.querySelector('.sheet-layer.open .sheet-body:has(.photo-view)');
  if(open)open.innerHTML=html;else openSheet(html,{label:'Photo'});
  const url=await fullPhoto(id),img=$('#photo-full');
  if(url&&img){img.onload=()=>URL.revokeObjectURL(url);img.src=url;}
}
async function deletePhoto(id){
  const cid=state.active,p=await removePhoto(id).catch(()=>null);if(!p)return;
  const redraw=()=>{if(page==='run'&&state.active===cid){render();restorePosition();}};
  redraw();
  toast('Photo deleted.',{type:'success',action:{label:'Undo',run:async()=>{await restorePhoto(p);redraw();}}});
}
function noteSheet(line){
  const c=active(),b=tasks(run()).find(t=>t.line===line);if(!c||!b)return;
  const key=noteKey(b),note=getNote(c,key),initial=note?.text??'',vars=runCalcs(parse(run().markdown),run().calc||{}).vars;
  let removed=false;
  const html=`<h2 class="sheet-title">${note?'Your note':'Add a note'}</h2><p class="note-for">${renderInline(substitute(b.text,vars),{links:false})}</p>`+
    `<textarea id="note-text" class="note-input" rows="5" maxlength="${NOTE_LIMIT}" placeholder="Sizes, where things are, what to watch for next time…" aria-label="Note" autofocus>${escape(initial)}</textarea>`+
    `<p class="help note-meta"><span>Saved with this checklist, so it’s here every time.</span><span id="note-count"></span></p>`+
    `<div class="sheet-actions">${button('note-done',note?'Done':'Save note','primary full')}${note?button('note-delete','Delete note','danger-text full'):''}</div>`;
  const save=()=>{
    const text=$('#note-text')?.value??initial;
    if(removed||text.trim()===initial.trim())return;
    if(!text.trim()&&initial){undoable('Note deleted.',s=>setNote(s.checklists.find(x=>x.id===c.id),key,''));return;}
    if(change(s=>setNote(s.checklists.find(x=>x.id===c.id),key,text)))haptic(8);
  };
  openSheet(html,{label:'Item note',onClose:save});
  const area=$('#note-text');
  const count=()=>{const n=area.value.length,el=$('#note-count');if(el)el.textContent=n>NOTE_LIMIT*.8?`${n} / ${NOTE_LIMIT}`:'';};
  area.addEventListener('input',count);count();
  area.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();closeSheet();}});
  area.setSelectionRange(area.value.length,area.value.length);
  noteSheet.remove=()=>{removed=true;undoable('Note deleted.',s=>setNote(s.checklists.find(x=>x.id===c.id),key,''));};
}

// Timer / counter controls chosen from what the item says.
function widgetsHTML(b,r,text){
  const {timer,count}=detectWidgets(text);let html='';
  if(timer&&r.states[b.line]!=='done'){
    const t=r.timers?.[b.line],now=Date.now();
    const left=t?.end?(t.end-now)/1000:t?.remaining??timer.seconds,running=!!t?.end;
    const frac=1-left/timer.seconds;
    html+=`<button type="button" class="widget timer ${running?'running':t?'paused':''}" data-action="timer" data-line="${b.line}" data-seconds="${timer.seconds}" aria-label="${running?'Pause':'Start'} ${escape(timer.label)} timer">${ring(t?frac:0,running?'❚❚':'▶','mini')}<span data-timer-line="${b.line}">${flowHTML(`timer-${state.active}-${b.line}`,clock(left))}</span></button>`;
    if(t)html+=button('timer-reset','↺','widget icon',`data-line="${b.line}" aria-label="Reset timer"`);
  }
  if(count){
    const done=r.states[b.line]==='done',n=done?count.target:Math.min(count.target,r.counts?.[b.line]??0);
    const dots=count.target<=12?`<span class="dots" aria-hidden="true">${Array.from({length:count.target},(_,i)=>`<i class="${i<n?'on':''}"></i>`).join('')}</span>`:'';
    html+=`<button type="button" class="widget counter ${n>=count.target?'filled':''}" data-action="count" data-line="${b.line}" data-target="${count.target}" aria-label="Count one (${n} of ${count.target})">${dots}<span>${flowHTML(`count-${state.active}-${b.line}`,`${n}/${count.target}`)}</span></button>`;
    if(n>0&&!done)html+=button('count-down','−','widget icon',`data-line="${b.line}" aria-label="Count one fewer"`);
  }
  return html?`<div class="task-widgets">${html}</div>`:'';
}
function taskHTML(b,r,vars){
  const status=r.states[b.line],now=current(r)===b.line,text=substitute(b.text,vars),note=noteFor(b);
  return `<div class="task ${status==='done'?'done':''} ${note?'noted':''} ${status==='pending'?'skipped':''} ${now?'current':''}" id="line-${b.line}" data-line="${b.line}" style="margin-left:${Math.min(b.depth,8)*4}px"><button type="button" class="check" data-action="check" data-line="${b.line}" aria-pressed="${status==='done'}"><span class="box" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><span class="item-copy">${now&&b.sectionPath.length?`<span class="item-context">${escape(b.sectionPath.join(' › '))}</span>`:''}<span class="strike">${renderInline(text,{links:false})}</span></span></button><button type="button" class="pending-button" data-action="pending" data-line="${b.line}" aria-label="${status==='pending'?'Return item to checklist':'Skip for now'}" title="${status==='pending'?'Return to checklist':'Skip for now'}">${status==='pending'?'↩':'◷'}</button>${noteHTML(b,note,r)}${widgetsHTML(b,r,text)}${webLinks(text).map(link=>`<a class="external-link task-reference" data-web-link href="${escape(link.url)}" target="_blank" rel="noopener noreferrer">${escape(link.label)} ↗</a>`).join('')}</div>`;
}
function blockHTML(b,r,calc){
  const vars=calc.vars;
  if(b.kind==='task')return taskHTML(b,r,vars);
  if(b.kind==='heading')return headingHTML(b,vars);
  if(b.kind==='calc')return calcHTML(b,calc.results[b.line]);
  if(b.kind==='js')return jsHTML(b,js.id===state.active?js.results[b.line]:null);
  if(b.callout)return `<aside data-line="${b.line}" id="line-${b.line}" class="note callout ${b.callout}"><strong class="callout-label">${['caution','warning'].includes(b.callout)?'⚠':'ⓘ'} ${b.callout.toUpperCase()}</strong><div>${renderInline(substitute(b.body,vars))}</div></aside>`;
  if(b.kind==='note')return `<aside data-line="${b.line}" id="line-${b.line}" class="note">${renderInline(substitute(b.text,vars))}</aside>`;
  if(b.kind==='table'){
    const rows=b.text.split('\n').filter(l=>!/^\s*\|[\s:|\-]+\|?\s*$/.test(l));
    return `<div data-line="${b.line}" id="line-${b.line}" class="table-wrap"><table>${rows.map((l,i)=>`<tr>${l.trim().replace(/^\||\|$/g,'').split('|').map(c=>`<${i?'td':'th'}>${renderInline(substitute(c.trim(),vars))}</${i?'td':'th'}>`).join('')}</tr>`).join('')}</table></div>`;
  }
  if(b.kind==='code')return `<pre data-line="${b.line}" id="line-${b.line}">${escape(b.body)}</pre>`;
  return `<div data-line="${b.line}" id="line-${b.line}" class="source-text">${renderInline(substitute(b.text,vars))}</div>`;
}
function renderHeader(){
  const header=$('.brand'),c=active();
  header.classList.toggle('running',page==='run'&&!!c);
  const search=button('command',SEARCH_ICON,'icon-button',`aria-label="Search (${shortcut})" title="Search (${shortcut})"`);
  if(page!=='run'||!c){header.innerHTML=`<div><span class="brand-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span><strong>Cheklst</strong></div><div class="brand-tools"><span id="connection" class="status-dot ${navigator.onLine?'online':''}" title="${navigator.onLine?'Online':'Offline'}" aria-label="${navigator.onLine?'Online':'Offline'}"></span>${search}</div>`;return;}
  const r=run(),p=progressOf(r);
  header.innerHTML=`<div class="run-title-row"><h1>${escape(c.title)}</h1>${search}${feature('voice')&&p.total&&!complete(r)?button('voice',MIC_ICON,'icon-button','aria-label="Hands-free mode" title="Hands-free mode"'):''}${button('options','•••','icon-button','aria-label="Checklist options"')}</div><div class="progress" role="progressbar" aria-label="Checklist progress" aria-valuemin="0" aria-valuemax="${p.total||1}" aria-valuenow="${p.done}"><div style="width:${p.total?p.done/p.total*100:0}%"></div></div><div class="run-meta"><span class="stat">${escape(c.category)} · ${flowHTML('run-done',p.done)} of ${p.total} done${p.pending?` · ${p.pending} skipped`:''}</span><div class="mode-toggle" role="group" aria-label="View">${button('mode','☰ List',runMode==='list'?'selected':'',`data-mode="list" aria-pressed="${runMode==='list'}"`)}${button('mode','◎ Focus',runMode==='focus'?'selected':'',`data-mode="focus" aria-pressed="${runMode==='focus'}"`)}</div></div>`;
}
function scheduleStrip(c){
  const last=lastDone(c),info=dueInfo(c);
  const parts=[c.schedule?`🔁 ${describeSchedule(c.schedule)}`:'🔁 Set a repeat',last?`Last done ${relativeDay(last)}`:'Never done'];
  return `<button type="button" class="schedule-strip" data-action="schedule" data-id="${escape(c.id)}"><span>${parts.map(escape).join(' · ')}</span>${info?dueChip(info):''}</button>`;
}
function runBanners(c,r){
  const strip=scheduleStrip(c);
  if(c.retired)return strip+'<div class="note">This checklist was removed from your GitHub library. Your progress is kept until you close it.</div>';
  if(r.version!==versionOf(c)&&available(c))return strip+`<div class="note">A newer version of this checklist is saved. You’re still using the version you started with.${button('reset-one','Switch to the new version','outline full')}</div>`;
  return strip;
}
function completionHTML(){
  const next=nextChecklist(state),r=run(),p=progressOf(r),time=r.completedAt&&r.started?took(r.started,r.completedAt):'';
  return `<div class="card completion"><div class="burst" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><h2>${escape(finishTitle(r.completedAt||active().id))}</h2><p class="finish-stats">${p.done} item${p.done===1?'':'s'}${time?` · ${escape(time)}`:''}</p><p class="help">Every item in “${escape(active().title)}” is checked. Logged as done ${escape(relativeDay(lastDone(active())??new Date()))}.${nextDue(active())?` Next due ${escape(relativeDay(nextDue(active())))}.`:''}</p>${next?button('open',`Next: ${escape(next.title)} →`,'primary full',`data-id="${escape(next.id)}"`):''}${button('finish','Finish & clear progress','outline full')}${button('home','Back home','quiet full')}</div>`;
}
function runner(){
  const c=active(),r=run(),t=tasks(r),blocks=parse(r.markdown).filter(b=>!(b.kind==='heading'&&b.level===1&&b.text.trim()===c.title)),calc=runCalcs(blocks,r.calc||{});
  if(js.id===state.active)Object.assign(calc.vars,js.vars);
  let html=runBanners(c,r);
  if(runMode==='focus'&&t.length&&!complete(r))return html+focusHTML(blocks,r,calc);
  html+=blocks.map(b=>blockHTML(b,r,calc)).join('');
  if(complete(r))html+=completionHTML();
  else if(!t.length)html+=`<div class="card"><h3>No checkbox items yet.</h3><p class="help">${c.source==='device'?'Edit this checklist to add items.':'Add items in GitHub, or make an editable copy.'}</p></div>`;
  return html;
}
// Focus mode: one item at a time as a card. Swipe right = done, left = skip.
function focusHTML(blocks,r,calc){
  const line=current(r),index=blocks.findIndex(b=>b.line===line),b=blocks[index];
  let start=index-1;while(start>=0&&blocks[start].kind!=='task')start--;
  const context=blocks.slice(start+1,index).map(x=>blockHTML(x,r,calc)).join('');
  const upcoming=tasks(r).filter(x=>!r.states[x.line]&&x.line!==line).slice(0,2);
  const text=substitute(b.text,calc.vars),p=progressOf(r);
  let html=`<div class="focus">${context}<div class="focus-stack">`;
  upcoming.slice().reverse().forEach((u,i)=>{html+=`<div class="focus-peek depth-${upcoming.length-i}" aria-hidden="true">${renderInline(substitute(u.text,calc.vars),{links:false})}</div>`;});
  html+=`<article class="focus-card" data-line="${b.line}" id="line-${b.line}" aria-live="polite"><div class="focus-top"><span class="eyebrow">${b.sectionPath.length?escape(b.sectionPath.join(' › ')):`ITEM ${p.done+p.pending+1-(r.states[line]==='pending'?1:0)} OF ${p.total}`}</span>${r.states[line]==='pending'?'<span class="chip">Skipped earlier</span>':''}</div><p class="focus-text">${renderInline(text,{links:false})}</p>${noteHTML(b,noteFor(b),r)}${widgetsHTML(b,r,text)}${webLinks(text).map(link=>`<a class="external-link" data-web-link href="${escape(link.url)}" target="_blank" rel="noopener noreferrer">${escape(link.label)} ↗</a>`).join('')}<div class="focus-actions">${button('focus-skip','◷ Skip','outline',`data-line="${b.line}"`)}${button('focus-done','✓ Done','primary',`data-line="${b.line}"`)}</div><span class="swipe-tag done" aria-hidden="true">DONE</span><span class="swipe-tag skip" aria-hidden="true">SKIP</span></article></div>`;
  html+=`<p class="help center">${upcoming.length?`Up next: ${renderInline(substitute(upcoming[0].text,calc.vars),{links:false})}`:'Last one! Bring it home.'} · Swipe right for done, left to skip.</p></div>`;
  return html;
}

// Check, skip, count — every path that changes an item goes through here.
function setTask(line,action,{advance=true}={}){
  const was=complete(run()),before=progressOf(run()).done;
  // Checking an item off also stops its timer.
  if(!change(s=>{const r=s.runs[s.active];setItem(r,line,action);if(r.states[line]==='done'&&r.timers)delete r.timers[line];syncCompletion(s,s.active);}))return;
  const nowDone=run().states[line]==='done';
  const after=progressOf(run());
  if(action==='done'&&nowDone){
    haptic(10);const row=document.getElementById(`line-${line}`);row?.classList.add('just-checked');
    spark(row?.querySelector('.box')||row?.querySelector('.focus-actions .primary'));
    if(!complete(run()))chime(after.done,after.total);
    const m=milestone(before,after.done,after.total);if(m){pop(m);haptic([8,40,8]);}
  }
  if(complete(run())&&!was){celebrate();return;}
  if(!advance||runMode==='focus')return;
  const next=current(run());if(next!==null&&run().states[line])jump(automaticTarget(run()));
}
function celebrate(){
  haptic([15,60,30]);fanfare();
  const h=Number(getComputedStyle(document.documentElement).getPropertyValue('--ctx'))||palette()[0];
  confetti([h,(h+40)%360,(h+300)%360,palette()[1]]);
  requestAnimationFrame(()=>main.querySelector('.completion')?.scrollIntoView({behavior:reduced()?'instant':'smooth',block:'center'}));
}
// Drag to reorder: editor rows, categories and subcategories.
sortable(main,(group,from,to,item,{keyboard}={})=>{
  let ok=false;
  if(group==='rows'&&state.draft?.rows)ok=change(s=>{s.draft.rows=reorder(s.draft.rows,from,to);});
  else if(group==='categories')ok=change(s=>reorderCategory(s,from,to));
  else if(group.startsWith('subs:'))ok=change(s=>reorderSub(s,group.slice(5),from,to));
  if(ok){haptic(8);learned('drag');}
  if(ok&&keyboard)main.querySelectorAll(`[data-sort="${CSS.escape(group)}"]`)[to]?.querySelector('[data-sort-handle]')?.focus();
});
function bindGestures(){
  if(page!=='run')return;
  if(runMode==='list'){
    main.querySelectorAll('.task').forEach(el=>{
      const line=Number(el.dataset.line);
      swipeable(el,{
        onMove:dx=>{el.style.transform=`translateX(${dx*.85}px)`;el.dataset.swipe=dx>0?'done':'skip';el.style.setProperty('--reveal',Math.min(1,Math.abs(dx)/90));},
        onEnd:dx=>{
          const commit=Math.abs(dx)>90;el.style.transform='';delete el.dataset.swipe;
          if(commit){learned('swipe');setTask(line,dx>0?'done':'pending');}
        },
      });
    });
  }
  const card=main.querySelector('.focus-card');
  if(card){
    const line=Number(card.dataset.line);
    swipeable(card,{
      onMove:dx=>{card.style.transform=`translateX(${dx}px) rotate(${dx/22}deg)`;card.style.setProperty('--swipe-done',Math.max(0,Math.min(1,dx/110)));card.style.setProperty('--swipe-skip',Math.max(0,Math.min(1,-dx/110)));},
      onEnd:(dx,v)=>{
        if(Math.abs(dx)>110||Math.abs(v)>.6){flyOut(card,dx>0||v>0?1:-1,()=>setTask(line,dx>0||v>0?'done':'pending'));return;}
        card.style.transform='';card.style.setProperty('--swipe-done',0);card.style.setProperty('--swipe-skip',0);
      },
    });
  }
}
function flyOut(card,dir,then){
  if(reduced()){then();return;}
  card.classList.add('flying');card.style.transform=`translateX(${dir*130}%) rotate(${dir*18}deg)`;card.style.opacity='0';
  setTimeout(then,230);
}

// ---------- timers ----------
let audio;
function beep(){
  try{
    audio??=new (window.AudioContext||window.webkitAudioContext)();
    const t0=audio.currentTime;
    for(let i=0;i<3;i++){const o=audio.createOscillator(),g=audio.createGain();o.type='sine';o.frequency.value=880;g.gain.setValueAtTime(0,t0+i*.28);g.gain.linearRampToValueAtTime(.25,t0+i*.28+.02);g.gain.exponentialRampToValueAtTime(.001,t0+i*.28+.22);o.connect(g).connect(audio.destination);o.start(t0+i*.28);o.stop(t0+i*.28+.24);}
  }catch{}
}
function unlockAudio(){try{audio??=new (window.AudioContext||window.webkitAudioContext)();audio.resume?.();}catch{}}
function tickTimers(){
  if(!state||locked)return;
  const now=Date.now();
  for(const [id,r] of Object.entries(state.runs))for(const [line,t] of Object.entries(r.timers||{})){
    if(!t.end)continue;
    if(t.end<=now){fireTimer(id,Number(line));continue;}
    if(id===state.active)setFlow(document.querySelector(`[data-timer-line="${line}"] .flow`),clock((t.end-now)/1000));
  }
}
function fireTimer(id,line){
  const c=state.checklists.find(c=>c.id===id),item=tasks(state.runs[id]).find(b=>b.line===line);
  change(s=>{delete s.runs[id].timers[line];},id===state.active&&page==='run');
  beep();haptic([200,100,200]);
  toast(`Time’s up${c&&id!==state.active?` in ${c.title}`:''}: ${item?.text??'timer'}`,{type:'success',icon:'⏰',duration:12000,action:id===state.active?{label:'Check off',run:()=>{if(run()?.states[line]!=='done')setTask(line,'done');}}:{label:'Open',run:()=>open(id)}});
}
setInterval(tickTimers,500);

// ---------- calculations ----------
function updateCalcLive(name,value){
  change(s=>{const r=s.runs[s.active];r.calc??={};r.calc[name]=value;},false);
  refreshJS({live:true});
  const calc=runCalcs(parse(run().markdown),run().calc);
  for(const result of Object.values(calc.results))for(const o of result.outputs){
    const el=main.querySelector(`[data-output="${CSS.escape(o.name)}"]`);if(!el)continue;
    const note=main.querySelector(`[data-output-error="${CSS.escape(o.name)}"]`);if(note){note.hidden=!o.error;note.textContent=o.error||'';}
    if(o.error){el.textContent='—';continue;}
    const flow=el.querySelector('.flow');if(flow)setFlow(flow,format(o.value));else el.innerHTML=flowHTML(`out-${o.name}`,format(o.value));
  }
}
// Drag sideways on a calculation label to scrub its value.
let scrub=null;
main.addEventListener('pointerdown',e=>{
  const label=e.target.closest('[data-scrub]');if(!label||e.button!==0)return;
  const input=main.querySelector(`[data-calc="${CSS.escape(label.dataset.scrub)}"]`);if(!input)return;
  scrub={name:label.dataset.scrub,input,x:e.clientX,base:input.value,step:stepFor(input.value),moved:false,id:e.pointerId,label};
  label.setPointerCapture(e.pointerId);
});
main.addEventListener('pointermove',e=>{
  if(!scrub||e.pointerId!==scrub.id)return;
  const steps=Math.trunc((e.clientX-scrub.x)/10);if(!steps&&!scrub.moved)return;
  if(!scrub.moved){scrub.moved=true;scrub.label.classList.add('scrubbing');}
  e.preventDefault();
  const value=stepValue(scrub.base,steps,scrub.step);
  if(value!==scrub.input.value){scrub.input.value=value;updateCalcLive(scrub.name,value);haptic(3);}
});
const endScrub=e=>{if(!scrub||e.pointerId!==scrub.id)return;const moved=scrub.moved;scrub.label.classList.remove('scrubbing');scrub=null;if(moved){e.preventDefault();render();}};
main.addEventListener('pointerup',endScrub);main.addEventListener('pointercancel',endScrub);

// ---------- editor ----------
function startEditing({id=null,categoryName=null,subName=''}={}){
  const c=id&&state.checklists.find(c=>c.id===id&&c.source==='device');
  if(state.draft&&(state.draft.checklistId??null)===(c?.id??null)){go('edit');return;} // resume unsaved draft
  const markdown=c?latest(c).markdown:'- [ ] \n';
  const draft={checklistId:c?.id??null,title:c?.title??'',category:c?.category??categoryName??state.categories[0]?.name??UNCATEGORIZED,sub:c?.sub??subName??'',mode:'visual',rows:markdownToRows(markdown),markdown};
  if(!draft.rows.length)draft.rows=[newRow('item')];
  if(change(s=>{s.draft=draft;},false))go('edit');
}
function draftMarkdown(d){return d.mode==='visual'?rowsToMarkdown(d.rows):d.markdown;}
function editor(){
  const d=state.draft;if(!d){page='home';return home();}
  const cats=[...new Set([...state.categories.map(c=>c.name),d.category])];
  let html=`<div class="eyebrow">${d.checklistId?'EDIT CHECKLIST':'NEW CHECKLIST'}</div><label for="draft-title">Name</label><input id="draft-title" data-draft="title" value="${escape(d.title)}" placeholder="e.g. Weekend camping" autocomplete="off">`;
  html+=`<label for="draft-category">Category</label><div class="row"><select id="draft-category" data-draft="category">${cats.map(n=>`<option ${n===d.category?'selected':''}>${escape(n)}</option>`).join('')}</select>${button('new-category-inline','＋ New','outline small')}</div>`;
  const subs=[...new Set([...subsOf(state,d.category),...(d.sub?[d.sub]:[])])];
  html+=`<label for="draft-sub">Subcategory</label><div class="row"><select id="draft-sub" data-draft="sub"><option value="">None</option>${subs.map(n=>`<option ${n===d.sub?'selected':''}>${escape(n)}</option>`).join('')}</select>${button('new-sub-inline','＋ New','outline small')}</div>`;
  html+=`<div class="segmented" role="tablist">${button('mode-visual','Visual',d.mode==='visual'?'selected':'',`role="tab" aria-selected="${d.mode==='visual'}"`)}${button('mode-markdown','Markdown',d.mode==='markdown'?'selected':'',`role="tab" aria-selected="${d.mode==='markdown'}"`)}</div>`;
  if(d.mode==='markdown'){
    html+=`<textarea id="draft-markdown" class="source" data-draft="markdown" spellcheck="false">${escape(d.markdown)}</textarea><p class="help">Use <code>- [ ] item</code> for checkboxes, <code>## Heading</code> for sections, <code>&gt; note</code> for notes, and a <code>\`\`\`calc</code> block for calculations.</p>`;
  }else{
    d.rows.forEach((row,i)=>{html+=rowEditor(row,i,d.rows.length);});
    html+=`<div class="add-row">${[['item','＋ Item'],['heading','＋ Heading'],['note','＋ Note'],['calc','＋ Calculation'],['js','＋ JavaScript']].map(([t,l])=>button('add-row',l,'outline small',`data-type="${t}"`)).join('')}</div>`;
    html+='<p class="help">Tip: items that mention a time (“simmer 10 min”) get a timer, and items that start with a number (“3 pairs of socks”) get a counter.</p>';
  }
  html+=`<div class="editor-actions">${button('save-draft','Save checklist','primary full')}${button('discard-draft','Discard changes','quiet full')}</div>`;
  return html;
}
function rowEditor(row,i,count){
  const typeSelect=`<select data-row-type="${i}" aria-label="Row type">${ROW_TYPES.map(([v,l])=>`<option value="${v}" ${v===row.type?'selected':''}>${l}</option>`).join('')}</select>`;
  let body='';
  if(row.type==='js'){
    body=`<textarea class="mono" data-row="${i}" rows="8" spellcheck="false" autocapitalize="off" autocorrect="off" placeholder="${escape(JS_TEMPLATE)}">${escape(row.text)}</textarea><div class="calc-preview" data-preview="${i}"><p class="help">Running…</p></div><details class="calc-help"><summary>How JavaScript calculations work</summary><div class="help calc-doc">
<p>Plain JavaScript. It runs in a sealed sandbox: no internet, no access to your data, and it’s stopped after 1 second.</p>
<p><code>input("Label", 4)</code> number field → a number<br><code>yesno("Label", false)</code> switch → true/false<br><code>choice("Label", ["a", "b"])</code> or <code>choice("Label", {easy: 0.9, hard: 1.25}, "easy")</code> buttons → the choice or its value<br><code>show("Label", value, "name")</code> a result; with a name, write <code>{{name}}</code> in any item.<br><code>title("Card title")</code></p>
<p>Also: <code>vars.name</code> (results from other calculations), <code>round(x, digits)</code>, <code>clamp(x, lo, hi)</code>, <code>interpolate(x, x1, y1, x2, y2)</code>, all of <code>Math</code>, and <code>console.log</code> (shown here).</p></div>${button('js-template','Insert example','outline small',`data-row="${i}"`)}</details>`;
  }else if(row.type==='calc'){
    let preview='';
    try{const result=runCalcs([{kind:'calc',line:0,body:row.text}]).results[0];preview=result.error?`<p class="calc-error">${escape(result.error)}</p>`:`<p class="help">✓ ${result.inputs.length} input${result.inputs.length===1?'':'s'}, ${result.outputs.length} result${result.outputs.length===1?'':'s'}${result.outputs.map(o=>` · ${escape(o.label)} = ${o.error?escape(o.error):escape(format(o.value))}`).join('')}</p>`;}catch(e){preview=`<p class="calc-error">${escape(e.message)}</p>`;}
    body=`<textarea class="mono" data-row="${i}" rows="6" spellcheck="false" placeholder="${escape(CALC_TEMPLATE)}">${escape(row.text)}</textarea><div class="calc-preview" data-preview="${i}">${preview}</div><details class="calc-help"><summary>How calculations work</summary><div class="help calc-doc">
<p><code>input name = 10 | Label</code> a number you type in.<br><code>input name = no | Label</code> a yes/no switch (1 or 0 in formulas).<br><code>input name = moderate | Label | flat: 1, moderate: 1.1, steep: 1.25</code> pick one; its number is used.</p>
<p><code>let name = formula</code> a hidden working value.<br><code>show name = formula | Label</code> a result on the card. <code>show name | Label</code> shows a value from a <code>let</code>.</p>
<p>Formulas: <code>+ − * / ^ %</code>, parentheses, <code>&lt; &gt; &lt;= &gt;= == !=</code>, <code>and or not</code>, <code>yes no</code>.<br>Functions: <code>if(test, a, b)</code>, <code>min max clamp(x, low, high)</code>, <code>interpolate(x, x1, y1, x2, y2)</code>, <code>round(x, digits) floor ceil trunc abs sign</code>, <code>sqrt pow exp log ln</code>, <code>sin cos tan asin acos atan</code> (degrees), <code>sum avg</code>.</p>
<p>A long formula can continue on the next lines. Write <code>{{name}}</code> in any item or note to show a value there.</p></div>${button('calc-template','Insert example','outline small',`data-row="${i}"`)}</details>`;
  }else{
    const placeholder={item:'What to check or do',heading:'Section name',note:'Something to keep in mind',text:'Any Markdown'}[row.type];
    body=`<textarea data-row="${i}" rows="${row.type==='text'||row.type==='note'?3:1}" placeholder="${placeholder}">${escape(row.text)}</textarea>`;
    if(row.type==='item'){const w=detectWidgets(row.text);if(w.timer||w.count)body+=`<span class="widget-hint">${w.timer?`⏱ ${escape(clock(w.timer.seconds))} timer`:''}${w.timer&&w.count?' · ':''}${w.count?`🔢 counts to ${w.count.target}`:''}</span>`;}
    if(row.type==='note')body+=`<select data-row-callout="${i}" aria-label="Note style">${CALLOUTS.map(c=>`<option value="${c}" ${c===(row.callout||'')?'selected':''}>${c?c[0].toUpperCase()+c.slice(1):'Plain note'}</option>`).join('')}</select>`;
  }
  const indent=row.type==='item'?`${button('indent','⇤','',`data-row="${i}" data-dir="-1" aria-label="Outdent" ${row.depth?'':'disabled'}`)}${button('indent','⇥','',`data-row="${i}" data-dir="1" aria-label="Indent" ${row.depth>=4?'disabled':''}`)}`:'';
  return `<div class="editor-row type-${row.type}" data-sort="rows" style="margin-left:${(row.depth||0)*14}px">${body}<div class="tools">${gripButton('row')}${typeSelect}${indent}${button('remove-row','✕','',`data-row="${i}" aria-label="Remove row"`)}</div></div>`;
}

// ---------- categories ----------
function categoriesPage(){
  let html=`${button('home','← Home','quiet back')}<h1>Manage categories</h1><div class="card"><label for="new-category">New category</label><div class="row"><input id="new-category-icon" class="icon-input" maxlength="4" placeholder="🙂" aria-label="Icon (emoji)"><input id="new-category" placeholder="e.g. Travel, Hiking, Car" autocomplete="off"></div>${button('add-category','Add category','primary full')}</div>`;
  state.categories.forEach((cat,i)=>{
    const count=checklistsIn(cat.name).length,fromLibrary=visible().some(c=>c.source==='library'&&c.category===cat.name);
    if(editingCategory===cat.id){
      const subs=cat.subs||[];
      const subList=`<h3 class="mini-title">Subcategories</h3>${subs.length?`<div class="sub-list">${subs.map(sub=>`<div class="sub-row" data-sort="subs:${escape(cat.id)}">${gripButton(sub)}<span>${escape(sub)}</span>${button('sub-options','Edit','small quiet',`data-id="${escape(cat.id)}" data-sub="${escape(sub)}"`)}</div>`).join('')}</div>`:'<p class="help">Sections inside this category, like Kitchen and Bathroom in Home.</p>'}<div class="row"><input id="new-sub-name" placeholder="New subcategory" maxlength="60" autocomplete="off" aria-label="New subcategory name">${button('add-sub','Add','outline',`data-id="${escape(cat.id)}"`)}</div>`;
      html+=`<div class="card stack" data-sort="categories" ${hueStyle(cat.name)}><div class="row"><input id="edit-category-icon" class="icon-input" maxlength="4" value="${escape(cat.icon||'')}" placeholder="🙂" aria-label="Icon"><input id="edit-category-name" value="${escape(cat.name)}" ${fromLibrary?'readonly title="Set by the folder name in GitHub"':''}></div>${fromLibrary?'<p class="help">This name comes from a folder in your GitHub library; rename the folder there. You can change the icon here.</p>':''}${subList}<div class="row">${button('save-category','Save','primary',`data-id="${cat.id}"`)}${button('cancel','Done','outline')}</div>${fromLibrary?'':button('delete-category','Delete category','quiet danger-text',`data-id="${cat.id}"`)}</div>`;
    }else{
      const subCount=cat.subs?.length||0;
      html+=`<div class="category-row" data-sort="categories" style="--cat:${hueFor(cat.name)};--i:${i}">${gripButton(cat.name)}<span class="cat-icon">${categoryIcon(cat)}</span><span class="copy"><strong>${escape(cat.name)}</strong><small>${count} checklist${count===1?'':'s'}${subCount?` · ${subCount} subcategor${subCount===1?'y':'ies'}`:''}${fromLibrary?' · GitHub folder':''}</small></span>${button('edit-category','Edit','small outline',`data-id="${cat.id}"`)}</div>`;
    }
  });
  return html;
}

// ---------- settings ----------
function themeControl(){return `<label for="theme-choice">Appearance</label><select id="theme-choice">${[['auto','Match device'],['light','Light'],['dark','Dark']].map(([v,l])=>`<option value="${v}" ${window.cheklstTheme.preference===v?'selected':''}>${l}</option>`).join('')}</select><label class="switch inline"><input type="checkbox" id="ambient-choice" ${ambientEnabled()?'checked':''}><span class="slider" aria-hidden="true"></span><span>Colors follow the time of day</span></label><p class="help">Mornings run warm, afternoons cool and bright, evenings golden, nights deep indigo. Each category also keeps its own color.</p>`;}
const toggle=(id,on,label,help)=>`<label class="switch inline"><input type="checkbox" id="${id}" ${on?'checked':''}><span class="slider" aria-hidden="true"></span><span>${label}</span></label><p class="help">${help}</p>`;
function feelControl(){
  return `<h3>While you check things off</h3>`+
    toggle('haptics-choice',feature('haptics'),'Vibration','A little tap you can feel on each check, milestone and finish. Apple only lets web apps do this on some iOS versions (18 through 26.4), so newer iPhones may stay still.')+
    toggle('sound-choice',soundEnabled(),'Sounds','A soft tick that climbs in pitch as the list fills up, and a little tune when you finish.')+
    (awakeSupported()?toggle('awake-choice',awakeEnabled(),'Keep the screen on','The screen won’t lock while a checklist is open. Handy when your hands are busy.'):'')+
    toggle('photos-choice',feature('photos'),'Photos on items','Shows “＋ Photo” under items, so you can snap what the right part or the finished result looks like. Photos stay on this device, even with sync on.')+
    toggle('voice-choice',feature('voice'),'Hands-free mode','Shows the microphone button on checklists. It reads each item aloud and listens for “done”, “skip”, “repeat” and “stop”.')+
    toggle('tips-choice',tipsEnabled(),'Tips on Home','A friendly tip now and then about things Cheklst can do. Tips for features you already use don’t show.');
}
function settings(){
  return `<h1>Settings</h1><div class="card">${themeControl()}</div><div class="card feel">${feelControl()}</div>
  <div class="card stack" id="sync-card">${syncCard()}</div>
  <div class="card stack"><h3>GitHub library</h3><label for="library-repo">Repository (owner/name)</label><input id="library-repo" value="${escape(state.library.repo)}" placeholder="${DEFAULT_REPO}" autocomplete="off" autocapitalize="off" spellcheck="false">${button('save-repo','Save & sync','primary')}<p class="help">${escape(libraryLine())}</p><p class="help">Checklists are Markdown files in category folders of that repository. Pushing to <code>main</code> publishes them; the app picks up changes when it syncs. The repository must be public for the app to read it.</p></div>
  <div class="card stack"><h3>Offline</h3><p class="help">The app itself is cached after your first visit. Checklists you create here are always stored on this device. GitHub checklists are stored only when “Save offline” is on for them.</p><p class="help" id="offline-status">Checking…</p></div>
  <div class="card stack"><h3>Backup</h3>${button('backup','Download full backup','outline')}${button('import-backup','Restore from backup…','outline')}<p class="help">A backup includes your checklists, revisions, categories, progress, photos and offline copies.</p></div>
  <p class="help">Cheklst · build ${BUILD} · press ${shortcut} anywhere to search</p>`;
}
// ---------- sync between your devices ----------
const localTest=['localhost','127.0.0.1'].includes(location.hostname)&&localStorage.getItem('cheklst.syncURL');
const devices=createSync({
  url:localTest||SYNC_URL,
  // Another window may have saved since: never compare against an old copy.
  getState(){
    if(!state||locked)return null;
    const text=localStorage.getItem(KEY);if(text===null)return null;
    if(text!==lastSaved)try{state=validateState(JSON.parse(text));lastSaved=text;}catch{return null;}
    return state;
  },
  textOf:id=>{const c=state.checklists.find(c=>c.id===id);return c?markdownOf(c,session):null;},
  canAdopt:()=>!pointerDown&&page!=='edit'&&!document.querySelector('.sheet-layer:not(.closing),.voice,.command')&&!(main.contains(document.activeElement)&&/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)&&document.activeElement.type!=='checkbox'),
  adopt(next,{from,conflicts=[],waiting}){
    validateState(next);const text=JSON.stringify(persistable(next));localStorage.setItem(KEY,text);lastSaved=text;
    const open=active(),repo=state.library.repo;state=next;merges++;lastBusy=Date.now();
    if(page==='run'&&open&&!active())toast(`“${open.title}” was closed on your ${from??'other device'}.`,{icon:'↔'});
    const top=main.scrollTop,was=page;if(page==='run'&&!active())page='home';render();main.scrollTop=page===was?top:0;
    for(const title of conflicts)toast(`“${title}” was edited on two devices. The newest version is showing; the other is in Revision history.`,{icon:'↔',duration:9000});
    if((waiting||repo!==next.library.repo)&&navigator.onLine&&Date.now()-lastLibraryFetch>60000){lastLibraryFetch=Date.now();sync({quiet:true});}
  },
  onStatus(){
    const s=devices.status(),names=(s.peers||[]).map(p=>p.name);
    if(s.on&&knownPeers===0&&names.length)toast(`Synced with your ${names.join(' and ')}.`,{type:'success',icon:'↔'});
    knownPeers=s.on?names.length:null;
    const card=$('#sync-card');if(card)card.innerHTML=syncCard();
  },
});
let pointerDown=false,lastBusy=Date.now(),lastLibraryFetch=0,knownPeers=null,noteTimer,pollTimer;
const syncing=()=>{const s=devices.status();return s.on&&!s.paused;};
// Stamp changes right away (so "newest wins" is honest), then send them.
function syncSoon(){lastBusy=Date.now();clearTimeout(noteTimer);noteTimer=setTimeout(()=>{noteTimer=null;devices.note();if(syncing()&&navigator.onLine)devices.sync();},300);}
function noteNow(){if(noteTimer){clearTimeout(noteTimer);noteTimer=null;devices.note();if(syncing()&&navigator.onLine)devices.sync();}}
// While the app is on screen, look for changes every few seconds; less often when nothing happens.
function poll(){
  clearTimeout(pollTimer);
  if(document.hidden||!syncing())return;
  const again=()=>{const idle=Date.now()-lastBusy;pollTimer=setTimeout(poll,devices.status().problem?30000:idle<180000?5000:20000);};
  if(navigator.onLine)devices.sync().then(again,again);else again();
}
for(const [type,down] of [['pointerdown',true],['pointerup',false],['pointercancel',false]])addEventListener(type,e=>{pointerDown=down&&e.isPrimary;if(down)lastBusy=Date.now();},true);
function syncCard(){
  const s=devices.status();
  if(!s.on)return `<h3>Sync your devices</h3><p class="help">Keep your checklists, progress, notes and schedules the same on your phone, tablet and computer. Set it up on one device, then type its code on the others.</p>${button('sync-start','Set up sync','primary')}${button('sync-join','I have a code','outline')}<p class="help">Everything is encrypted on your device first, so the sync service can’t read it.</p>`;
  const ago=t=>{const m=Math.floor((Date.now()-t)/60000);return m<1?'just now':m<60?`${m} min ago`:relativeDay(new Date(t))==='today'?new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):relativeDay(new Date(t));};
  const line=s.paused?'Paused. Changes stay on this device until you turn it back on.':!navigator.onLine?'Offline. Changes are saved here and sync when you’re back online.':s.problem?`${s.problem} Your changes are safe here; it keeps trying.`:s.lastContact?s.pending?'Syncing…':`Up to date · checked ${ago(s.lastContact)}`:'Connecting…';
  return `<h3>Sync your devices</h3>${toggle('sync-choice',!s.paused,'Sync is on',escape(line)).replace('Sync is on',s.paused?'Sync is off':'Sync is on')}
    <div class="sync-devices"><div class="sync-device"><strong>${escape(s.name)}</strong><small>This device</small></div>${s.peers.map(p=>`<div class="sync-device"><strong>${escape(p.name)}</strong><small>Last seen ${ago(p.seenAt)}</small></div>`).join('')}</div>
    ${button('sync-code','Add another device','outline')}${button('sync-leave','Disconnect this device','quiet danger-text')}<p class="help">Photos and app settings stay on each device. Syncing happens while Cheklst is open.</p>`;
}
function syncCodeSheet(){
  const s=devices.status();if(!s.on)return;
  openSheet(`<h2 class="sheet-title">Your sync code</h2><p class="sync-code" data-no-drag>${escape(showCode(s.code))}</p><ol class="help sync-steps"><li>Open Cheklst from the Home Screen icon on your other device.</li><li>Go to Settings, then tap “I have a code”.</li><li>Type or paste this code.</li></ol><p class="help">Copy it here and you can often paste it straight onto a nearby Apple device. Keep it private: anyone with the code can see your checklists.</p><div class="sheet-actions">${button('sync-copy','Copy code','primary full','data-keep')}${button('close-sheet','Done','outline full')}</div>`,{label:'Your sync code'});
}
function syncJoinSheet(){
  openSheet(`<h2 class="sheet-title">Enter your sync code</h2><p class="help">On your other device: Settings, then “Add another device”.</p><input id="sync-code-input" class="sync-code" autofocus maxlength="24" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="Sync code"><p class="help">Checklists already on this device are kept and added to the others.</p><div class="sheet-actions">${button('sync-link','Connect','primary full','data-keep')}${button('close-sheet','Cancel','outline full')}</div>`,{label:'Enter your sync code'});
}

function history(){
  const c=active();if(!c||c.source!=='device')return '<p>Open a checklist created in the app first.</p>';
  return `${button('resume','← Back to checklist','quiet back')}<h1>Revision history</h1><p class="subtitle">${escape(c.title)}</p><p class="help">Restoring adds a new revision; nothing is lost. Restart the checklist to use it.</p>${c.revisions.map((r,i)=>({r,i})).reverse().map(({r,i})=>`<details><summary>Revision ${i+1} · ${escape(new Date(r.date).toLocaleString())}</summary><pre>${escape(r.markdown)}</pre>${r.id!==latest(c).id?button('restore','Restore this version','primary',`data-id="${escape(r.id)}"`):'<span class="chip">Current version</span>'}</details>`).join('')}`;
}
function confirmSheet(title,description,action,{label='Confirm',danger=true}={}){
  openSheet(`<h2 class="sheet-title">${title}</h2><p class="help">${description}</p><div class="sheet-actions">${button(action,label,danger?'danger full':'primary full')}${button('close-sheet','Cancel','outline full')}</div>`,{label:title.replace(/<[^>]+>/g,'')});
}
// ---------- hands-free ----------
function voiceItem(){
  const r=run(),c=active();if(!r||!c||complete(r))return null;
  const line=current(r),b=line===null?null:tasks(r).find(x=>x.line===line);if(!b)return null;
  const p=progressOf(r),vars=runCalcs(parse(r.markdown),r.calc||{}).vars;
  return {line,text:substitute(b.text,vars),label:`${Math.min(p.done+1,p.total)} of ${p.total} · ${c.title}`,hue:hueFor(c.category)};
}
function handsFree(){
  if(!voiceItem())return;
  learned('voice');
  startVoice({read:voiceItem,act:cmd=>{const it=voiceItem();if(it)setTask(it.line,cmd==='done'?'done':'pending',{advance:false});},onExit:()=>{if(page==='run'){render();restorePosition();}}});
}

// ---------- sharing ----------
// A readable version for people: headings, then ☐/☑ items with today's numbers filled in.
function readableText(c,r){
  const blocks=parse(r.markdown),vars=runCalcs(blocks,r.calc||{}).vars,out=[c.title,''];
  for(const b of blocks){
    if(b.kind==='heading'&&!(b.level===1&&b.text.trim()===c.title))out.push('',b.text.toUpperCase());
    else if(b.kind==='task')out.push(`${r.states[b.line]==='done'?'☑':r.states[b.line]==='pending'?'◷':'☐'} ${'  '.repeat(Math.min(b.depth||0,4))}${substitute(b.text,vars)}`);
  }
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim()+'\n\nMade with Cheklst';
}
function shareSheet(){
  const c=active(),opt=(action,icon,tone,title,sub)=>button(action,`<span class="share-icon" style="--tone:${tone}">${optIcon(icon)}</span><span class="copy"><strong>${title}</strong><small>${sub}</small></span>`,'share-option');
  openSheet(`<div class="share" ${hueStyle(c.category)}><h2 class="sheet-title">Share “${escape(c.title)}”</h2><div class="share-list">${opt('share-text','message','calc(var(--cat) + 150)','As a message','A readable list with checkmarks')}${opt('share-file','file','var(--cat)','As a file','A Markdown file for Files, Notes or GitHub')}${opt('share-copy','clipboard','calc(var(--cat) + 70)','Copy','Paste it anywhere')}</div></div>`,{label:'Share checklist'});
}
async function shareAs(kind){
  const c=active(),r=run();if(!c||!r)return;
  learned('share');
  const md=markdownOf(c,session)??r.markdown,name=`${c.title.replace(/[\\/:*?"<>|]/g,'-')}.md`;
  try{
    if(kind==='copy'){await navigator.clipboard.writeText(readableText(c,r));haptic(8);toast('Copied. Paste it anywhere.',{type:'success',icon:'📋'});return;}
    if(kind==='text'){
      if(navigator.share)await navigator.share({title:c.title,text:readableText(c,r)});
      else{await navigator.clipboard.writeText(readableText(c,r));toast('Sharing isn’t available here, so it’s copied instead.',{type:'success',icon:'📋'});}
      return;
    }
    const file=new File([md],name,{type:'text/markdown'});
    if(navigator.canShare?.({files:[file]}))await navigator.share({files:[file],title:c.title});
    else download(name,md,'text/markdown');
  }catch(e){if(e?.name!=='AbortError')notice('That didn’t share. Try Copy instead.');}
}

// Checklist options: progress up top, a dock of quick actions, the repeat schedule as a card.
const OPT_ICON={
  edit:'<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  history:'<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
  export:'<path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19h14"/>',
  share:'<path d="M12 15V4"/><path d="M8 7.5L12 3.5l4 4"/><path d="M8 11H6.5A1.5 1.5 0 0 0 5 12.5v6A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5H16"/>',
  message:'<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>',
  file:'<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
  clipboard:'<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4.5h6V7H9z"/>',
  restart:'<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/>',
  copy:'<rect x="8" y="8" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15"/>',
  offline:'<path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 11a3.5 3.5 0 0 0 1 7z"/><path d="M12 10v5"/><path d="M9.8 13l2.2 2.2 2.2-2.2"/>',
  repeat:'<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
};
const optIcon=name=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${OPT_ICON[name]}</svg>`;
function optionsSheet(){
  const c=active(),r=run(),p=progressOf(r),where=[c.category,c.sub].filter(Boolean).join(' › ');
  const started=r.started?` · started ${relativeDay(new Date(r.started))}`:'';
  let html=`<div class="opts" ${hueStyle(c.category)}><header class="opts-hero">${ring(p.total?p.done/p.total:0,`${p.done}/${p.total}`,'big opts-ring')}<h2 class="sheet-title">${escape(c.title)}</h2><p class="help">${escape(where+started)}</p></header>`;
  const dock=[];
  if(c.source==='device')dock.push(['edit','Edit','edit'],['history','History','history']);
  else dock.push(['copy','Edit','edit'],null);
  dock.push(['share','Share','share'],['reset-one','Restart','restart']);
  html+=`<div class="opts-dock">${dock.map((d,i)=>d?button(d[0],`<span class="dock-icon">${optIcon(d[2])}</span><span>${d[1]}</span>`,`dock-item tone-${i}`,`style="--i:${i}"`):`<label class="dock-item switch tone-${i}" style="--i:${i}" title="Save this checklist on this device so it works without internet"><input type="checkbox" data-offline="${escape(c.id)}" ${c.offline?'checked':''} aria-label="Save “${escape(c.title)}” offline"><span class="dock-icon">${optIcon('offline')}</span><span class="switch-label">${c.offline?'Saved offline':'Online only'}</span></label>`).join('')}</div>`;
  // Schedule card: how often, when it's due, and a strip of recent completions.
  const done=c.completions||[],last=lastDone(c),due=nextDue(c),info=dueInfo(c),recent=Math.min(done.length,7);
  const strip=Array.from({length:recent},()=>'<span class="hit"></span>').join('')+(c.schedule||due?'<span class="next"></span>':'');
  html+=button('schedule',`<span class="sched-top ${info?.tone||''}"><span class="sched-name">${optIcon('repeat')}${c.schedule?escape(describeSchedule(c.schedule)):'Doesn’t repeat'}</span><span class="sched-due">${info?escape(info.label):c.schedule?'Not done yet':'Set a repeat ›'}</span></span>${strip?`<span class="sched-strip" aria-hidden="true">${strip}</span>`:''}<span class="sched-foot">${done.length?`Done ${done.length} time${done.length===1?'':'s'} · last ${escape(relativeDay(last))}`:'Never done yet. Finishing it logs it here.'}</span>`,'opts-sched',`data-id="${escape(c.id)}"`);
  html+=`<div class="opts-end">${button('close-run','Close checklist','opts-pill')}${c.source==='device'?button('delete','Delete','opts-pill danger-pill'):''}</div></div>`;
  openSheet(html,{label:'Checklist options'});
}
const UNIT_LABEL={day:'days',week:'weeks',month:'months',year:'years'};
const sameSchedule=(a,b)=>(!a&&!b)||(!!a&&!!b&&a.every===b.every&&a.unit===b.unit);
function scheduleSheet(id){
  const c=state.checklists.find(c=>c.id===id);if(!c)return;
  const sch=c.schedule,hist=(c.completions||[]).slice(-6).reverse(),due=nextDue(c),dueValue=due?dayKey(due):'';
  const presets=[['Never',null],['Daily',{every:1,unit:'day'}],['Weekly',{every:1,unit:'week'}],['Monthly',{every:1,unit:'month'}],['Yearly',{every:1,unit:'year'}]];
  let html=`<h2 class="sheet-title">Repeat &amp; due date</h2><p class="subtitle">${escape(c.title)}</p>`;
  html+=`<div class="preset-row" role="group" aria-label="How often">${presets.map(([label,v])=>button('sched-preset',label,sameSchedule(v,sch)?'selected':'',`data-keep data-every="${v?.every??''}" data-unit="${v?.unit??''}" aria-pressed="${sameSchedule(v,sch)}"`)).join('')}</div>`;
  html+=`<input type="hidden" id="sched-on" value="${sch?1:0}"><div id="sched-fields" class="sched-fields ${sch?'':'off'}"><label for="sched-every">Repeat every</label><div class="row"><input id="sched-every" type="number" min="1" max="365" inputmode="numeric" value="${sch?.every??1}"><select id="sched-unit" aria-label="Unit">${UNITS.map(u=>`<option value="${u}" ${u===(sch?.unit??'month')?'selected':''}>${UNIT_LABEL[u]}</option>`).join('')}</select></div></div>`;
  html+=`<label for="sched-due">Next due</label><input id="sched-due" type="date" value="${dueValue}" data-initial="${dueValue}"><p class="help">${sch?'Counted from the last time you finished it. Pick a date to override just the next one.':'Optional: a one-time due date.'}</p>`;
  html+=`<div class="sheet-actions">${button('sched-save','Save','primary full',`data-keep data-id="${escape(id)}"`)}${button('sched-log','✓ Log as done today','outline full',`data-keep data-id="${escape(id)}"`)}</div>`;
  html+=`<div class="history"><h3>History</h3>${hist.length?`<p class="help">Done ${c.completions.length} time${c.completions.length===1?'':'s'}.</p><ul>${hist.map(d=>`<li><span>${escape(new Date(d).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric',year:'numeric'}))}</span><small>${escape(relativeDay(new Date(d)))}</small></li>`).join('')}</ul>`:'<p class="help">Not completed yet. Checking off every item logs it here.</p>'}</div>`;
  openSheet(html,{label:'Repeat and due date'});
}
function setScheduleFields(on){
  $('#sched-on').value=on?'1':'0';$('#sched-fields')?.classList.toggle('off',!on);
}
function updateBadge(){
  try{const n=dueList(visible(),new Date(),{within:0}).filter(x=>x.info.due).length;(n?navigator.setAppBadge?.(n):navigator.clearAppBadge?.())?.catch?.(()=>{});}catch{}
}
function newSubSheet(catName,{forDraft=false}={}){
  if(!catName)return;
  openSheet(`<h2 class="sheet-title">New subcategory</h2><p class="subtitle">In ${escape(catName)}</p><input id="sheet-sub-name" placeholder="e.g. Kitchen, Bathroom, Garage" autocomplete="off" maxlength="60" autofocus><div class="sheet-actions">${button('sheet-add-sub','Add subcategory','primary full',`data-category="${escape(catName)}" ${forDraft?'data-draft':''}`)}</div>`,{label:'New subcategory'});
}
function subSheet(catId,sub){
  const cat=state.categories.find(c=>c.id===catId);if(!cat)return;
  const count=visible().filter(c=>c.category===cat.name&&c.sub===sub).length;
  const fromLibrary=visible().some(c=>c.source==='library'&&c.category===cat.name&&c.sub===sub);
  let html=`<h2 class="sheet-title">${escape(sub)}</h2><p class="subtitle">${escape(cat.name)} · ${count} checklist${count===1?'':'s'}</p>`;
  if(fromLibrary)html+='<p class="help">This subcategory is a folder in your GitHub library. Rename or remove the folder there.</p>';
  else html+=`<label for="sheet-sub-rename">Name</label><input id="sheet-sub-rename" value="${escape(sub)}" maxlength="60" autocomplete="off"><div class="sheet-actions">${button('sub-rename','Save','primary full',`data-id="${escape(catId)}" data-sub="${escape(sub)}"`)}${button('new','＋ New checklist here','outline full',`data-category="${escape(cat.name)}" data-sub="${escape(sub)}"`)}${button('sub-delete','Delete subcategory','danger-text full',`data-id="${escape(catId)}" data-sub="${escape(sub)}"`)}</div><p class="help">Deleting keeps its checklists; they move to the top of ${escape(cat.name)}.</p>`;
  openSheet(html,{label:`${sub} options`});
}
function newCategorySheet(){
  openSheet(`<h2 class="sheet-title">New category</h2><div class="row"><input id="sheet-category-icon" class="icon-input" maxlength="4" placeholder="🙂" aria-label="Icon (emoji)"><input id="sheet-category-name" placeholder="e.g. Camping" autocomplete="off" autofocus></div><div class="sheet-actions">${button('sheet-add-category','Add category','primary full')}</div>`,{label:'New category'});
}

// ---------- command menu ----------
function commandItems(){
  const items=[];
  if(page==='run'&&run()){
    const r=run(),vars=runCalcs(parse(r.markdown),r.calc||{}).vars;
    for(const b of tasks(r)){const note=noteFor(b);if(r.states[b.line]!=='done'||note)items.push({group:'In this checklist',label:substitute(b.text,vars),hint:note?`📝 ${note.text.split('\n')[0].slice(0,60)}`:b.sectionPath.join(' › '),keywords:note?.text,icon:r.states[b.line]==='done'?'✓':r.states[b.line]==='pending'?'◷':'○',run:()=>{if(runMode==='focus')setMode('list');jumpAndFlash(b.line);}});}
  }
  for(const c of sortChecklists(visible())){
    const r=state.runs[c.id],p=r&&progressOf(r);
    const due=dueInfo(c);
    items.push({group:'Checklists',label:c.title,hint:`${c.category}${p?` · ${p.done}/${p.total}`:due&&due.tone!=='later'?` · ${due.label}`:''}`,icon:categoryNamed(c.category)?.icon||'☑',keywords:c.category,run:()=>open(c.id)});
  }
  for(const cat of state.categories)items.push({group:'Categories',label:cat.name,icon:cat.icon||'☷',hint:`${checklistsIn(cat.name).length} checklists`,run:()=>{categoryId=cat.id;go('category');}});
  const actions=[
    ['＋','New checklist','create add',()=>startEditing({categoryName:page==='category'?category()?.name:null})],
    active()&&page!=='run'&&['↩',`Resume “${active().title}”`,'continue',()=>go('run',{after:restorePosition})],
    page==='run'&&['◎',runMode==='list'?'Switch to focus mode':'Switch to list mode','view one at a time',()=>setMode(runMode==='list'?'focus':'list')],
    page==='run'&&['↺','Restart this checklist','reset',()=>restartActive()],
    ['⟳','Sync with GitHub','refresh library update',()=>sync()],
    ['☷','Manage categories','edit categories',()=>go('categories')],
    ['▦','Browse all checklists','list',()=>go('all')],
    ['⚙','Settings','preferences backup',()=>go('settings')],
    ['◐',document.documentElement.dataset.theme==='dark'?'Switch to light appearance':'Switch to dark appearance','theme dark light mode',()=>{window.cheklstTheme.set(document.documentElement.dataset.theme==='dark'?'light':'dark');render();}],
    ['⌂','Home','start',()=>go('home')],
  ].filter(Boolean);
  for(const [icon,label,keywords,fn] of actions)items.push({group:'Actions',label,icon,keywords,run:fn});
  return items;
}
function jumpAndFlash(line){jump(line);const el=document.getElementById(`line-${line}`);el?.classList.remove('flash');void el?.offsetWidth;el?.classList.add('flash');}
function setMode(mode){
  if(mode===runMode)return;
  runMode=mode;try{localStorage.setItem(MODE_KEY,mode);}catch{}
  const update=()=>{render();restorePosition();};
  viewTransition(update);
}
function restartActive(){
  const c=active();if(!available(c)){notice('The latest version isn’t on this device. Connect to the internet first.');return;}
  if(undoable('Checklist restarted.',s=>restart(s,c.id,markdownOf(c,session)),{redraw:false})){render();main.scrollTop=0;}
}

// ---------- run position ----------
function updateReturn(){
  const bar=$('#return-bar');bar.hidden=page!=='run'||runMode==='focus'||!run()||current(run())===null;
  if(bar.hidden)return;
  const pending=tasks(run()).find(t=>run().states[t.line]==='pending');
  bar.innerHTML=`<div class="row between">${button('current','↓ Next unchecked')}${pending?button('jump-pending','◷ Skipped item','','data-line="'+pending.line+'"'):''}</div>`;
}
function jump(line,smooth=true){
  const el=document.getElementById(`line-${line}`);if(!el)return;
  main.scrollTo({top:main.scrollTop+el.getBoundingClientRect().top-main.getBoundingClientRect().top-14,behavior:smooth&&!reduced()?'smooth':'instant'});
}
function restorePosition(){if(page==='run'&&run()&&runMode==='list')jump(run().position??automaticTarget(run()),false);}
function savePosition(){
  if(page!=='run'||!run()||locked||runMode!=='list')return;
  const top=main.getBoundingClientRect().top;
  const row=[...main.querySelectorAll('[data-line][id]')].find(el=>el.getBoundingClientRect().bottom>top+8);
  if(row&&run().position!==Number(row.dataset.line))change(s=>{s.runs[s.active].position=Number(row.dataset.line);},false);
}
function download(name,text,type='text/plain'){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}

// ---------- library sync ----------
async function sync({quiet=false}={}){
  if(library.busy||locked)return;
  if(!state.library.repo){if(!quiet)notice('No GitHub library set. Add one in Settings.');return;}
  library.busy=true;library.message='';if(!quiet)render();
  try{
    const pkg=await downloadLibrary(state.library.repo);
    let counts;
    if(change(s=>{counts=applyLibrary(s,pkg,session);},false)){
      const changed=counts.added+counts.updated+counts.removed;
      const parts=[counts.added&&`${counts.added} new`,counts.updated&&`${counts.updated} updated`,counts.removed&&`${counts.removed} removed`].filter(Boolean);
      if(changed||!quiet)toast(changed?`Library synced: ${parts.join(', ')}.`:'Library is up to date.',{type:'success',icon:'⟳'});
    }
  }catch(e){library.message=e.message;if(!quiet)notice(e.message);await loadBundledIfEmpty();}
  library.busy=false;if(!['edit','run'].includes(page)||!quiet)render();
}
// First run without a reachable GitHub library: show the starter checklists bundled with the app.
async function loadBundledIfEmpty(){
  if(state.library.syncedAt&&!state.library.bundled)return;
  try{const r=await fetch('./library.json');if(!r.ok)return;const pkg=await r.json();change(s=>{applyLibrary(s,{...pkg,bundled:true},session,{repo:s.library.repo});},false);}catch{}
}

// ---------- events ----------
document.addEventListener('click',e=>{
  const link=e.target.closest('a[data-web-link]');if(link){if(!navigator.onLine){e.preventDefault();notice('This link needs internet.');}else savePosition();return;}
  const b=e.target.closest('[data-action]');
  // Tapping anywhere on an item (not one of its buttons or links) checks it off.
  if(!b){const task=e.target.closest('.task');if(task&&state&&page==='run'&&!e.target.closest('input,textarea,select,label'))setTask(Number(task.dataset.line),'done');return;}
  if(b.disabled||!state)return;
  // Buttons inside a sheet close it first (input values stay readable while it animates out).
  if(b.closest('.sheet')&&!b.hasAttribute('data-keep')&&!['sheet-add-category','sheet-add-sub','sub-rename'].includes(b.dataset.action))closeSheet();
  handle(b.dataset.action,b);
});
function handle(action,b){
  const id=b.dataset.id;
  switch(action){
    case 'home':case 'all':case 'categories':case 'settings':return go(action);
    case 'category':categoryId=id;return go('category');
    case 'open':return open(id);
    case 'resume':if(active())go('run',{after:restorePosition});return;
    case 'sync':return sync();
    case 'command':learned('search');return openCommand(commandItems);
    case 'close-sheet':return;
    case 'new':return startEditing({categoryName:b.dataset.category??(page==='category'?category()?.name:null),subName:b.dataset.sub??''});
    case 'options':return optionsSheet();
    case 'schedule':learned('repeat');return scheduleSheet(id);
    case 'sched-preset':{
      const on=!!b.dataset.unit;setScheduleFields(on);
      if(on){$('#sched-every').value=b.dataset.every;$('#sched-unit').value=b.dataset.unit;}
      b.parentElement.querySelectorAll('button').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));});
      return;
    }
    case 'sched-save':{
      const c=state.checklists.find(c=>c.id===id);if(!c)return;
      const on=$('#sched-on').value==='1',schedule=on?{every:Number($('#sched-every').value),unit:$('#sched-unit').value}:null;
      const due=$('#sched-due'),key=due.value!==due.dataset.initial?(due.value||undefined):c.nextDue;
      if(change(s=>setSchedule(s.checklists.find(x=>x.id===id),schedule,key))){
        closeSheet();const info=dueInfo(state.checklists.find(x=>x.id===id));
        toast(`${describeSchedule(schedule)}${info?` · ${info.label.toLowerCase()}`:''}.`,{type:'success',icon:'🔁'});
      }
      return;
    }
    case 'sched-log':{
      const title=state.checklists.find(c=>c.id===id)?.title;
      if(undoable(`Logged “${title}” as done today.`,s=>recordCompletion(s.checklists.find(x=>x.id===id))))closeSheet();
      return;
    }
    case 'tip-done':dismissTip();return swapTip(null);
    case 'tip-next':haptic(6);return swapTip(nextTip());
    case 'tip-go':learned(b.dataset.tip);return handle(b.dataset.go,b);
    case 'mode':if(b.dataset.mode==='focus')learned('focus');return setMode(b.dataset.mode);
    case 'new-sub-inline':learned('subs');return newSubSheet(state.draft?.category,{forDraft:true});
    case 'new-sub':learned('subs');return newSubSheet(category()?.name);
    case 'sheet-add-sub':{
      const name=$('#sheet-sub-name')?.value,catName=b.dataset.category;let added;
      if(change(s=>{const cat=ensureCategory(s,catName);added=addSub(s,cat.id,name);if(b.hasAttribute('data-draft')&&s.draft)s.draft.sub=added;})){closeSheet();toast(`Added “${added}” to ${catName}.`,{type:'success'});}
      return;
    }
    case 'sub-options':return subSheet(id,b.dataset.sub);
    case 'sub-rename':{
      const name=$('#sheet-sub-rename')?.value;
      if(change(s=>renameSub(s,id,b.dataset.sub,name))){closeSheet();}
      return;
    }
    case 'sub-delete':{const sub=b.dataset.sub;let moved=0;if(undoable(`Deleted “${sub}”.`,s=>{moved=deleteSub(s,id,sub);})&&moved)toast(`${moved} checklist${moved===1?'':'s'} moved out of “${sub}”.`);return;}
    case 'add-sub':{learned('subs');
      const input=$('#new-sub-name'),name=input?.value;
      if(change(s=>addSub(s,id,name))){$('#new-sub-name')?.focus();}
      return;
    }
    case 'note':learned('notes');return noteSheet(Number(b.dataset.line));
    case 'photo-add':return pickPhoto(Number(b.dataset.line));
    case 'photo-view':return viewPhoto(b.dataset.photo,Number(b.dataset.line));
    case 'photo-delete':return deletePhoto(b.dataset.photo);
    case 'note-done':return;
    case 'note-expand':{const t=tasks(run()).find(x=>x.line===Number(b.dataset.line));if(t){const k=noteKey(t);openNotes.has(k)?openNotes.delete(k):openNotes.add(k);render();}return;}
    case 'note-delete':return noteSheet.remove?.();
    case 'cancel':editingCategory=null;render();return;
    case 'check':case 'pending':return setTask(Number(b.dataset.line),action==='check'?'done':'pending');
    case 'focus-done':case 'focus-skip':{
      const card=main.querySelector('.focus-card'),line=Number(b.dataset.line),dir=action==='focus-done'?1:-1;
      return card?flyOut(card,dir,()=>setTask(line,dir>0?'done':'pending')):setTask(line,dir>0?'done':'pending');
    }
    case 'timer':{
      unlockAudio();const line=Number(b.dataset.line),seconds=Number(b.dataset.seconds);
      return change(s=>{const r=s.runs[s.active];r.timers??={};const t=r.timers[line];const now=Date.now();
        if(t?.end)r.timers[line]={seconds,remaining:Math.max(0,(t.end-now)/1000)};
        else r.timers[line]={seconds,end:now+(t?.remaining??seconds)*1000};});
    }
    case 'timer-reset':return change(s=>{delete s.runs[s.active].timers?.[Number(b.dataset.line)];});
    case 'count':case 'count-down':{
      const line=Number(b.dataset.line),target=Number(b.dataset.target)||Infinity,r=run();
      if(action==='count'&&r.states[line]==='done'){setTask(line,'done',{advance:false});change(s=>{s.runs[s.active].counts??={};s.runs[s.active].counts[line]=0;});return;}
      const n=Math.max(0,Math.min(target,(r.counts?.[line]??0)+(action==='count'?1:-1)));
      haptic(6);
      if(!change(s=>{s.runs[s.active].counts??={};s.runs[s.active].counts[line]=n;},n<target))return;
      if(n>=target)setTask(line,'done');
      return;
    }
    case 'calc-choice':return change(s=>{const r=s.runs[s.active];r.calc??={};r.calc[b.dataset.name]=b.dataset.value;});
    case 'calc-step':{
      const input=main.querySelector(`[data-calc="${CSS.escape(b.dataset.name)}"]`);if(!input)return;
      const value=stepValue(input.value,Number(b.dataset.dir));input.value=value;updateCalcLive(b.dataset.name,value);render();
      main.querySelector(`[data-action="calc-step"][data-name="${CSS.escape(b.dataset.name)}"][data-dir="${b.dataset.dir}"]`)?.focus({preventScroll:true});
      return;
    }
    case 'current':return jump(current(run()));
    case 'jump-pending':return jumpAndFlash(Number(b.dataset.line));
    case 'reset-one':return restartActive();
    case 'close-run':{const title=active().title;if(undoable(`Closed “${title}”.`,s=>closeRun(s,s.active),{redraw:false}))go('home');return;}
    case 'finish':if(change(s=>closeRun(s,s.active),false)){go('home');toast('Nice work. Progress cleared.',{type:'success',icon:'🎉'});}return;
    case 'delete':return confirmSheet(`Delete “${escape(active().title)}”?`,`This removes the checklist and its revision history from ${syncing()?'all your synced devices':'this device'}. You can undo right after.`,'do-delete',{label:'Delete checklist'});
    case 'do-delete':{const name=active().title;if(undoable(`Deleted “${name}”.`,s=>deleteChecklist(s,s.active),{redraw:false}))go('home');return;}
    case 'copy':{const c=active();let newId;if(change(s=>{newId=copyChecklist(s,c.id,markdownOf(c,session)??run().markdown);},false)){copyPhotos(c.id,newId).catch(()=>{});startEditing({id:newId});if(c.source==='library')toast(`“${c.title}” comes from your GitHub library, so you’re editing your own copy. The original stays as it is.`,{icon:'✎',duration:7000});}return;}
    case 'edit':return startEditing({id:state.active});
    case 'history':return go('history');
    case 'restore':if(change(s=>restore(s,s.active,id)))toast('Revision restored as the newest version.',{type:'success'});return;
    case 'share':return shareSheet();
    case 'voice':return handsFree();
    case 'share-text':return shareAs('text');
    case 'share-file':return shareAs('file');
    case 'share-copy':return shareAs('copy');
    case 'export':{const c=active();return download(`${c.title.replace(/[\\/:*?"<>|]/g,'-')}.md`,markdownOf(c,session)??run().markdown,'text/markdown');}
    // editor
    case 'mode-visual':case 'mode-markdown':{
      const mode=action==='mode-visual'?'visual':'markdown';
      return change(s=>{const d=s.draft;if(d.mode===mode)return;if(mode==='markdown')d.markdown=rowsToMarkdown(d.rows);else{d.rows=markdownToRows(d.markdown);if(!d.rows.length)d.rows=[newRow('item')];}d.mode=mode;});
    }
    case 'add-row':{if(['calc','js'].includes(b.dataset.type))learned('calc');change(s=>{s.draft.rows.push(newRow(b.dataset.type));});const last=[...main.querySelectorAll('textarea[data-row]')].at(-1);last?.focus();last?.closest('.editor-row')?.classList.add('just-added');return;}
    case 'remove-row':return change(s=>{s.draft.rows.splice(Number(b.dataset.row),1);if(!s.draft.rows.length)s.draft.rows.push(newRow('item'));});
    case 'move-row':return change(s=>{s.draft.rows=moveRow(s.draft.rows,Number(b.dataset.row),Number(b.dataset.dir));});
    case 'indent':return change(s=>{const r=s.draft.rows[Number(b.dataset.row)];r.depth=Math.max(0,Math.min(4,(r.depth||0)+Number(b.dataset.dir)));});
    case 'js-template':return change(s=>{const r=s.draft.rows[Number(b.dataset.row)];r.text=r.text.trim()?r.text+'\n\n'+JS_TEMPLATE:JS_TEMPLATE;});
    case 'calc-template':return change(s=>{const r=s.draft.rows[Number(b.dataset.row)];r.text=r.text.trim()?r.text+'\n'+CALC_TEMPLATE:CALC_TEMPLATE;});
    case 'new-category-inline':return newCategorySheet();
    case 'sheet-add-category':{
      const name=$('#sheet-category-name')?.value,icon=$('#sheet-category-icon')?.value;
      if(change(s=>{const cat=addCategory(s,name,icon);if(s.draft)s.draft.category=cat.name;})){closeSheet();toast(`Added “${name.trim()}”.`,{type:'success'});}
      return;
    }
    case 'save-draft':{
      let newId;const editing=!!state.draft?.checklistId;
      if(change(s=>{s.draft.markdown=draftMarkdown(s.draft);newId=saveDraft(s);},false)){
        const r=state.runs[newId],c=state.checklists.find(c=>c.id===newId);
        // Restart automatically only if nothing has been checked yet.
        if(r&&!Object.keys(r.states).length)change(s=>restart(s,newId,latest(c).markdown),false);
        open(newId);toast(editing?'Saved a new revision.':'Checklist created.',{type:'success'});
      }return;
    }
    case 'discard-draft':{const back=state.draft?.checklistId&&state.runs[state.draft.checklistId];if(undoable('Draft discarded.',s=>{s.draft=null;},{redraw:false}))go(back?'run':'home');return;}
    // categories
    case 'add-category':{
      const name=$('#new-category').value,icon=$('#new-category-icon').value;
      if(change(s=>addCategory(s,name,icon))){$('#new-category')?.focus();toast(`Added “${name.trim()}”.`,{type:'success'});}return;
    }
    case 'edit-category':editingCategory=id;render();return;
    case 'save-category':if(change(s=>renameCategory(s,id,$('#edit-category-name').value,$('#edit-category-icon').value),false)){editingCategory=null;render();}return;
    case 'move-category':return change(s=>moveCategory(s,id,Number(b.dataset.dir)));
    case 'delete-category':{const name=state.categories.find(c=>c.id===id)?.name;let moved=0;if(undoable(`Deleted “${name}”.`,s=>{moved=deleteCategory(s,id);},{redraw:false})){editingCategory=null;render();if(moved)toast(`${moved} checklist${moved===1?'':'s'} moved to ${UNCATEGORIZED}.`);}return;}
    // settings
    case 'save-repo':{let repo;try{repo=repoName($('#library-repo').value);}catch(err){notice(err.message);return;}if(change(s=>{s.library.repo=repo;s.library.syncedAt=null;}))sync();return;}
    case 'sync-start':learned('sync');knownPeers=0;devices.link(newCode(),{creator:true});poll();return syncCodeSheet();
    case 'sync-join':return syncJoinSheet();
    case 'sync-code':return syncCodeSheet();
    case 'sync-copy':navigator.clipboard.writeText(showCode(devices.status().code)).then(()=>toast('Code copied.',{type:'success',icon:'📋'}),()=>notice('Copying isn’t available here. Type the code instead.'));return;
    case 'sync-link':{
      let code;try{code=readCode($('#sync-code-input').value);}catch(err){notice(err.message);return;}
      document.activeElement?.blur();closeSheet();learned('sync');knownPeers=0;devices.link(code).then(()=>{const s=devices.status();if(s.on&&!s.problem&&!s.peers.length)toast('Connected, but no other device is using this code yet.',{icon:'↔'});});poll();return;
    }
    case 'sync-leave':return confirmSheet('Disconnect this device?','Your checklists stay here, but changes no longer travel to or from your other devices.','do-sync-leave',{label:'Disconnect'});
    case 'do-sync-leave':devices.unlink();return;
    case 'backup':learned('backup');exportPhotos().catch(()=>[]).then(photos=>download(`Cheklst-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(photos.length?{...state,photos}:state,null,2),'application/json'));return;
    case 'import-backup':$('#backup-import').value='';$('#backup-import').click();return;
    case 'restore-backup':if(backupCandidate&&change(s=>{for(const k of Object.keys(s))delete s[k];Object.assign(s,backupCandidate);},false)){backupCandidate=null;const pics=backupPhotos;backupPhotos=null;go('home');if(pics)importPhotos(pics).then(()=>render(),e=>notice(`Photos weren’t restored: ${e.message}`));toast('Backup restored.',{type:'success'});}return;
  }
}
main.addEventListener('input',e=>{
  const t=e.target;
  if(t.id==='search'){
    const q=t.value.toLowerCase();let count=0;
    main.querySelectorAll('[data-search]').forEach(el=>{el.hidden=!el.dataset.search.toLowerCase().includes(q);if(!el.hidden)count++;});
    main.querySelectorAll('[data-group]').forEach(el=>{el.hidden=![...el.querySelectorAll('[data-search]')].some(n=>!n.hidden);});
    $('#no-results').hidden=!!count;return;
  }
  if(t.dataset.draft==='title'||t.dataset.draft==='markdown'){change(s=>{s.draft[t.dataset.draft]=t.value;},false);return;}
  if(t.dataset.row!==undefined&&t.tagName==='TEXTAREA'){
    const i=Number(t.dataset.row);change(s=>{s.draft.rows[i].text=t.value;},false);
    if(state.draft.rows[i].type==='js')previewJS(i,t.value);
    if(state.draft.rows[i].type==='calc'){const p=main.querySelector(`[data-preview="${i}"]`);if(p){const result=runCalcs([{kind:'calc',line:0,body:t.value}]).results[0];p.innerHTML=result.error?`<p class="calc-error">${escape(result.error)}</p>`:`<p class="help">✓ ${result.outputs.map(o=>`${escape(o.label)} = ${o.error?escape(o.error):escape(format(o.value))}`).join(' · ')||'No results yet'}</p>`;}}
    if(state.draft.rows[i].type==='item'){
      const row=t.closest('.editor-row'),w=detectWidgets(t.value);let hint=row.querySelector('.widget-hint');
      const text=`${w.timer?`⏱ ${clock(w.timer.seconds)} timer`:''}${w.timer&&w.count?' · ':''}${w.count?`🔢 counts to ${w.count.target}`:''}`;
      if(text&&!hint){hint=document.createElement('span');hint.className='widget-hint';t.after(hint);}
      if(hint){if(text)hint.textContent=text;else hint.remove();}
    }
    return;
  }
  if(t.dataset.calc)updateCalcLive(t.dataset.calc,t.value); // results update in place so the field keeps focus
});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.dataset.offline){
    const id=t.dataset.offline,on=t.checked;
    if(!change(s=>setOffline(s,id,on,session)))t.checked=!on;
    else{toast(on?'Saved for offline use.':'Removed from this device. It opens when online.',{type:'success',icon:on?'⤓':'☁'});document.querySelectorAll(`[data-offline="${CSS.escape(id)}"]`).forEach(el=>{el.checked=on;el.closest('.switch').querySelector('.switch-label').textContent=on?'Saved offline':'Online only';});}
    return;
  }
  if(t.dataset.calc){render();return;} // refresh {{values}} in items after editing an input
  if(t.dataset.calcBool){haptic(6);change(s=>{const r=s.runs[s.active];r.calc??={};r.calc[t.dataset.calcBool]=t.checked?'yes':'no';});return;}
  if(t.dataset.draft==='category'){change(s=>{s.draft.category=t.value;if(!subsOf(s,t.value).includes(s.draft.sub))s.draft.sub='';});return;}
  if(t.dataset.draft==='sub'){change(s=>{s.draft.sub=t.value;},false);return;}
  if(t.dataset.rowType!==undefined){const i=Number(t.dataset.rowType);change(s=>{const r=s.draft.rows[i];r.type=t.value;if(t.value==='item')r.depth??=0;if(t.value==='note')r.callout??='';});return;}
  if(t.dataset.rowCallout!==undefined){const i=Number(t.dataset.rowCallout);change(s=>{s.draft.rows[i].callout=t.value;},false);return;}
  if(t.id==='theme-choice'){try{window.cheklstTheme.set(t.value);}catch{notice('Appearance could not be saved.');}}
  if(t.id==='ambient-choice'){setAmbientEnabled(t.checked);learned('colors');}
  if(t.id==='sound-choice'){setSoundEnabled(t.checked);learned('sound');}
  if(t.id==='tips-choice')setTipsEnabled(t.checked);
  if(t.id==='awake-choice'){setAwakeEnabled(t.checked);learned('awake');}
  if(t.id==='haptics-choice'){setFeature('haptics',t.checked);if(t.checked)haptic(10);}
  if(t.id==='photos-choice')setFeature('photos',t.checked);
  if(t.id==='voice-choice')setFeature('voice',t.checked);
  if(t.id==='sync-choice'){devices.pause(!t.checked);poll();}
  if(t.id==='sched-every'||t.id==='sched-unit'){setScheduleFields(true);document.querySelectorAll('[data-action="sched-preset"]').forEach(x=>{const match=x.dataset.unit===$('#sched-unit').value&&x.dataset.every===$('#sched-every').value;x.classList.toggle('selected',match);x.setAttribute('aria-pressed',String(match));});}
});
main.addEventListener('keydown',e=>{
  // Enter in an item adds the next item, like a notes app.
  const t=e.target;
  if(e.key==='Enter'&&!e.shiftKey&&t.dataset.row!==undefined&&state.draft?.rows[Number(t.dataset.row)]?.type==='item'){
    e.preventDefault();const i=Number(t.dataset.row),depth=state.draft.rows[i].depth||0;
    change(s=>{s.draft.rows.splice(i+1,0,{...newRow('item'),depth});});
    const next=main.querySelector(`textarea[data-row="${i+1}"]`);next?.focus();next?.closest('.editor-row')?.classList.add('just-added');
  }
  if(e.key==='Enter'&&t.id==='new-category'){e.preventDefault();main.querySelector('[data-action="add-category"]').click();}
  if(e.key==='Enter'&&t.id==='new-sub-name'){e.preventDefault();main.querySelector('[data-action="add-sub"]')?.click();}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.id==='sheet-category-name'){e.preventDefault();document.querySelector('[data-action="sheet-add-category"]')?.click();return;}
  if(e.key==='Enter'&&e.target.id==='sync-code-input'){e.preventDefault();document.querySelector('[data-action="sync-link"]')?.click();return;}
  if(e.key==='Enter'&&e.target.id==='sheet-sub-name'){e.preventDefault();document.querySelector('[data-action="sheet-add-sub"]')?.click();return;}
  if(e.key==='Enter'&&e.target.id==='sheet-sub-rename'){e.preventDefault();document.querySelector('[data-action="sub-rename"]')?.click();return;}
  const typing=/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)||e.target.isContentEditable;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(state&&!locked&&!document.querySelector('.command'))openCommand(commandItems);return;}
  if(e.key==='/'&&!typing&&state&&!locked&&!document.querySelector('.sheet-layer')){e.preventDefault();openCommand(commandItems);}
});
$('#backup-import').addEventListener('change',async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>400_000_000)throw new Error('Backup is too large.');
    const raw=JSON.parse(await file.text());backupPhotos=Array.isArray(raw?.photos)?raw.photos:null;if(raw&&typeof raw==='object')delete raw.photos;
    backupCandidate=validateState(raw);
    confirmSheet(syncing()?'Replace everything on all your devices?':'Replace everything on this device?',`${syncing()?'Sync is on, so your other devices will change to match this backup. ':''}The backup has ${backupCandidate.checklists.length} checklists${backupPhotos?.length?`, ${backupPhotos.length} photos`:''} and ${backupCandidate.categories.length} categories. Download a backup of your current data first.`,'restore-backup',{label:'Replace with backup'});
  }catch(err){notice(`Backup was not loaded: ${err.message}`);}
});
main.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(savePosition,200);},{passive:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden){savePosition();noteNow();}else{tickTimers();lastBusy=Date.now();poll();}});
window.addEventListener('pagehide',()=>{savePosition();noteNow();});
window.addEventListener('online',()=>{renderHeader();sync({quiet:true});poll();});
window.addEventListener('offline',renderHeader);
window.addEventListener('storage',e=>{if(e.key===KEY&&e.newValue){try{state=validateState(JSON.parse(e.newValue));lastSaved=e.newValue;render();}catch{notice('Another window changed saved data. Close extra windows.');}}});

async function offlineStatus(){
  const el=()=>$('#offline-status');
  try{
    if(!('serviceWorker' in navigator)||!isSecureContext)throw new Error('Offline use needs HTTPS (or localhost).');
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    const persisted=await navigator.storage?.persist?.().catch(()=>false);
    if(el())el().textContent=`✓ App files cached for offline use.${persisted?' Storage is persistent.':''}`;
  }catch(e){if(el())el().textContent=e.message;}
}

async function init(){
  startAmbient();
  try{
    const saved=localStorage.getItem(KEY);
    state=saved?validateState(JSON.parse(saved)):null;lastSaved=saved;
    if(!state){
      state=newState();state.library.repo=DEFAULT_REPO;
      for(const [name,icon] of [['Travel','✈️'],['Hiking','🥾'],['Car','🚗'],['Home','🏠']])ensureCategory(state,name,{icon});
      save(state);devices.startOver();
    }
    // Saved-offline library text doubles as this session's copy.
    for(const c of state.checklists)if(c.source==='library'&&c.markdown)session[c.id]=c.markdown;
    page=active()?'run':'home';main.classList.add('entering');render();if(page==='run')restorePosition();
    setTimeout(()=>main.classList.remove('entering'),900);
    offlineStatus();tickTimers();
    loadPhotos(new Set(state.checklists.map(c=>c.id))).then(()=>{if(page==='run'){render();restorePosition();}}).catch(()=>{});
    knownPeers=devices.status().peers?.length??null;poll();
    if(navigator.onLine)sync({quiet:true});else await loadBundledIfEmpty(),render();
  }catch(e){
    locked=true;
    $('#error').textContent=`Could not open saved data. Nothing was overwritten. ${e.message}`;$('#error').hidden=false;
    main.innerHTML='<h1>Let’s keep your data safe.</h1><p class="help">Your saved data is still on this device. Download a copy, then contact support or restore it later.</p><button id="recover">Download saved data</button>';
    $('#recover').onclick=()=>download('Cheklst-recovery.txt',localStorage.getItem(KEY)??'No saved data found.');
  }
}
init();
