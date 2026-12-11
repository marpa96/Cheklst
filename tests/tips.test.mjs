import test from 'node:test';
import assert from 'node:assert/strict';

const data=new Map();
globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
const {TIPS,currentTip,dismissTip,nextTip,learned,tipsEnabled,setTipsEnabled}=await import('../web/tips.js');
const H=3600e3;

test('one tip a day, the same one until the day turns over', () => {
  data.clear();
  const first=currentTip(0);
  assert.equal(first.id,TIPS[0].id);
  assert.equal(currentTip(5*H).id,first.id,'stable within the day');
  assert.notEqual(currentTip(21*H).id,first.id,'new tip the next day');
});

test('"Got it" hides tips until tomorrow; "Another" swaps now', () => {
  data.clear();
  currentTip(0);
  assert.equal(nextTip(H).id,TIPS[1].id);
  assert.equal(currentTip(2*H).id,TIPS[1].id);
  dismissTip(3*H);
  assert.equal(currentTip(4*H),null);
  assert.ok(currentTip(24*H),'back the next day');
});

test('using a feature retires its tip for good', () => {
  data.clear();
  learned('focus');learned('swipe');
  assert.equal(currentTip(0).id,'notes');
  for(const t of TIPS)learned(t.id);
  assert.equal(currentTip(100*H),null,'nothing left to teach');
});

test('every tip is unique and actions point at real places', () => {
  assert.equal(new Set(TIPS.map(t=>t.id)).size,TIPS.length);
  for(const t of TIPS)if(t.action)assert.ok(['command','categories','settings'].includes(t.action)&&t.cta,t.id);
});

test('tips can be switched off', () => {
  data.clear();
  setTipsEnabled(false);
  assert.equal(tipsEnabled(),false);
  assert.equal(currentTip(0),null);
  setTipsEnabled(true);
  assert.ok(currentTip(0));
});

test('tips that do not apply are skipped', async () => {
  data.clear();
  const tip=TIPS.find(t=>t.id==='homescreen');
  assert.ok(tip.hide,'home screen tip can hide itself');
  globalThis.navigator??={};
  Object.defineProperty(globalThis.navigator,'standalone',{value:true,configurable:true});
  for(const t of TIPS)if(t.id!=='homescreen')learned(t.id);
  assert.equal(currentTip(0),null,'installed already, nothing to show');
  Object.defineProperty(globalThis.navigator,'standalone',{value:false,configurable:true});
  assert.equal(currentTip(30*H)?.id,'homescreen');
});
