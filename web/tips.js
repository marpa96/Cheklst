// Friendly tips on Home: one at a time, a new one each day, and never about
// something you already use. Using a feature quietly retires its tip.

export const TIPS=[
  {id:'focus',icon:'🎯',title:'Try Focus mode',text:'Open a checklist and tap ◎ Focus. You get one item at a time, big and calm. Swipe right when it’s done.'},
  {id:'swipe',icon:'👉',title:'Swipe to check',text:'In a list, swipe an item right to check it off, or left to skip it for later. Skipped items wait for you at the end.'},
  {id:'notes',icon:'📝',title:'Leave yourself notes',text:'Tap “Add a note” under any item. Things like “filter is model X-200” stick around for next time.'},
  {id:'repeat',icon:'🔁',title:'Make chores come back',text:'Tap ••• on a checklist, then the schedule card. Set it weekly, monthly, whatever. Home tells you when it’s due.'},
  {id:'voice',icon:'🎙️',title:'Go hands-free',text:'Tap the microphone at the top of a checklist. Cheklst reads each item out loud, and you just say “done” or “skip”. Perfect when your hands are full.'},
  {id:'photos',icon:'📷',title:'Snap it, don’t forget it',text:'Tap “＋ Photo” under any item to keep a picture with it, like the right filter or how the cables go. Photos stay on this device.'},
  {id:'sync',icon:'↔️',title:'Phone, tablet and computer, in step',text:'Turn on sync and check things off on whichever device is closest. The others catch up.',action:'settings',cta:'Set it up'},
  {id:'share',icon:'📤',title:'Share a list',text:'Tap ••• on a checklist, then Share. Send it as a message with checkmarks, as a file, or just copy it. Great for packing with a friend.'},
  {id:'homescreen',icon:'📲',title:'Put Cheklst on your Home Screen',text:'In Safari, tap Share, then Add to Home Screen. It opens full screen like an app, and the icon shows a red number when something’s due.',hide:()=>globalThis.navigator?.standalone||globalThis.matchMedia?.('(display-mode: standalone)').matches},
  {id:'awake',icon:'☀️',title:'Your screen stays on',text:'While a checklist is open, the screen won’t dim or lock, so you can follow along with messy hands. You can change that in Settings.',action:'settings',cta:'Open Settings'},
  {id:'search',icon:'⚡',title:'Jump anywhere',text:'Tap the search bar to find any checklist, item or action in a couple of letters.',action:'command',cta:'Try it'},
  {id:'subs',icon:'🗂️',title:'Organize with subcategories',text:'Split a category into smaller groups, like Kitchen and Bathroom inside Home.',action:'categories',cta:'Set them up'},
  {id:'sound',icon:'🔔',title:'Hear your progress',text:'Turn on sounds and each check plays a soft note that climbs as the list fills up. Finishing gets a little tune.',action:'settings',cta:'Open Settings'},
  {id:'multi',icon:'🧺',title:'Juggle a few at once',text:'Start as many checklists as you like. Each one keeps its place and waits for you on Home.'},
  {id:'drag',icon:'✋',title:'Drag to rearrange',text:'In the editor, grab the ⋮⋮ handle to move items and headings. It works for categories too.'},
  {id:'calc',icon:'🧮',title:'Checklists can do math',text:'Add a Calculation in the editor for things like how much water to pack. The answer updates as you type.'},
  {id:'undo',icon:'↩️',title:'Oops-proof',text:'Closed or deleted something by mistake? Look for Undo at the bottom of the screen for a few seconds.'},
  {id:'colors',icon:'🌇',title:'Notice the colors?',text:'The app’s colors shift with the time of day: warm mornings, golden evenings, deep blue nights.'},
  {id:'backup',icon:'💾',title:'Keep a backup',text:'Download a backup now and then, just in case.',action:'settings',cta:'Open Settings'},
];

const KEY='cheklst.tips.v1',DAY=20*3600e3; // "a day" is 20 hours, so a morning habit sees a fresh tip
const mem=new Map();
const store={
  get(){try{return JSON.parse(localStorage.getItem(KEY))||{};}catch{return mem.get(KEY)||{};}},
  set(v){try{localStorage.setItem(KEY,JSON.stringify(v));}catch{mem.set(KEY,v);}},
};
const read=()=>{const s=store.get();return {current:s.current??null,shownAt:s.shownAt??0,seen:s.seen??[],learned:s.learned??[],off:!!s.off};};

export const tipsEnabled=()=>!read().off;
export function setTipsEnabled(on){store.set({...read(),off:!on});}

// The next tip: one you haven't seen and don't use; then repeats of ones you still don't use.
function pick(s,after=null){
  const open=TIPS.filter(t=>!s.learned.includes(t.id)&&t.id!==after&&!t.hide?.());
  return open.find(t=>!s.seen.includes(t.id))||open[0]||null;
}
// The tip to show right now, or null. Stays the same until dismissed or a day passes.
export function currentTip(now=Date.now()){
  const s=read();if(s.off)return null;
  let tip=TIPS.find(t=>t.id===s.current&&!s.learned.includes(t.id));
  if(!tip&&s.current&&now-s.shownAt<DAY)return null; // dismissed today: rest until tomorrow
  if(!tip||now-s.shownAt>=DAY){tip=pick(s,tip?.id);if(!tip)return null;store.set({...s,current:tip.id,shownAt:now,seen:[...new Set([...s.seen,tip.id])]});}
  return tip;
}
// "Got it": hide for the rest of the day.
export function dismissTip(now=Date.now()){const s=read();store.set({...s,current:'__rest',shownAt:now});}
// "Another one": swap to the next tip right away.
export function nextTip(now=Date.now()){
  const s=read(),tip=pick(s,s.current);
  if(tip)store.set({...s,current:tip.id,shownAt:now,seen:[...new Set([...s.seen,tip.id])]});
  return tip;
}
// Called when you use a feature: its tip never shows again.
export function learned(id){const s=read();if(!s.learned.includes(id))store.set({...s,learned:[...s.learned,id]});}
