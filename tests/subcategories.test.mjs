import test from 'node:test';
import assert from 'node:assert/strict';
import {newState,addCategory,addSub,renameSub,deleteSub,reorderSub,reorderCategory,reorder,setSub,subsOf,saveDraft,validateState,deleteCategory,copyChecklist} from '../web/core.js';
import {applyLibrary} from '../web/library.js';

function setup(){
  const s=newState(),home=addCategory(s,'Home','🏠');
  s.draft={title:'Clean fridge',category:'Home',sub:'Kitchen',markdown:'- [ ] a'};
  const id=saveDraft(s);
  return {s,home,id};
}

test('saving a draft with a subcategory creates it',()=>{
  const {s,id}=setup();
  assert.deepEqual(subsOf(s,'Home'),['Kitchen']);
  assert.equal(s.checklists.find(c=>c.id===id).sub,'Kitchen');
  validateState(s);
});

test('add, rename, reorder and delete subcategories',()=>{
  const {s,home,id}=setup();
  addSub(s,home.id,'Bathroom');addSub(s,home.id,'Garage');
  assert.throws(()=>addSub(s,home.id,'kitchen'),/already/);
  assert.throws(()=>addSub(s,home.id,'  '),/Name/);
  reorderSub(s,home.id,2,0);
  assert.deepEqual(home.subs,['Garage','Kitchen','Bathroom']);
  renameSub(s,home.id,'Kitchen','Kitchen & pantry');
  assert.equal(s.checklists.find(c=>c.id===id).sub,'Kitchen & pantry');
  assert.equal(deleteSub(s,home.id,'Kitchen & pantry'),1);
  assert.equal(s.checklists.find(c=>c.id===id).sub,undefined);
  assert.deepEqual(home.subs,['Garage','Bathroom']);
  validateState(s);
});

test('moving a checklist between subcategories; copies keep theirs',()=>{
  const {s,home,id}=setup();
  setSub(s,id,'Bathroom');
  assert.deepEqual(home.subs,['Kitchen','Bathroom']);
  setSub(s,id,'');
  assert.equal(s.checklists.find(c=>c.id===id).sub,undefined);
  setSub(s,id,'Kitchen');
  const copy=copyChecklist(s,id,'- [ ] a');
  assert.equal(s.checklists.find(c=>c.id===copy).sub,'Kitchen');
});

test('deleting a category clears subcategories on the moved checklists',()=>{
  const {s,home,id}=setup();
  deleteCategory(s,home.id);
  const c=s.checklists.find(c=>c.id===id);
  assert.equal(c.category,'Uncategorized');assert.equal(c.sub,undefined);
  validateState(s);
});

test('reordering lists and categories',()=>{
  assert.deepEqual(reorder(['a','b','c','d'],0,2),['b','c','a','d']);
  assert.deepEqual(reorder(['a','b','c','d'],3,1),['a','d','b','c']);
  assert.deepEqual(reorder(['a','b'],0,5),['a','b']);
  const s=newState();addCategory(s,'A');addCategory(s,'B');addCategory(s,'C');
  reorderCategory(s,2,0);
  assert.deepEqual(s.categories.map(c=>c.name),['C','A','B']);
});

test('validation rejects bad subcategory data',()=>{
  const {s,home}=setup();
  home.subs=['Kitchen','kitchen'];assert.throws(()=>validateState(s),/subcategories/);
  home.subs=[''];assert.throws(()=>validateState(s),/subcategories/);
  home.subs=['Kitchen'];s.checklists[0].sub=5;assert.throws(()=>validateState(s),/subcategory/);
});

test('library subfolders become subcategories and can’t be renamed in the app',()=>{
  const s=newState(),item=(n,sub)=>({id:'lib-'+String(n).padStart(16,'0'),path:`Home/${sub?sub+'/':''}${n}.md`,title:'T'+n,category:'Home',...(sub?{subcategory:sub}:{}),sequence:null,markdown:'- [ ] x',hash:'h'+n});
  applyLibrary(s,{format:'cheklst-library-v1',categories:['Home'],subcategories:{Home:['Kitchen','Bathroom']},checklists:[item(1,'Kitchen'),item(2,'Bathroom'),item(3)]});
  const home=s.categories.find(c=>c.name==='Home');
  assert.deepEqual(home.subs,['Kitchen','Bathroom']);
  assert.equal(s.checklists.find(c=>c.title==='T1').sub,'Kitchen');
  assert.equal(s.checklists.find(c=>c.title==='T3').sub,undefined);
  assert.throws(()=>renameSub(s,home.id,'Kitchen','Cooking'),/GitHub/);
  assert.throws(()=>deleteSub(s,home.id,'Kitchen'),/GitHub/);
  assert.throws(()=>setSub(s,s.checklists[0].id,'Bathroom'),/folder/);
  // Your own order and your own subcategories survive a sync; moving a file out of a folder clears it.
  addSub(s,home.id,'Garage');reorderSub(s,home.id,1,0);
  applyLibrary(s,{format:'cheklst-library-v1',categories:['Home'],subcategories:{Home:['Kitchen','Bathroom']},checklists:[item(1),item(2,'Bathroom'),item(3)]});
  assert.deepEqual(home.subs,['Bathroom','Kitchen','Garage']);
  assert.equal(s.checklists.find(c=>c.title==='T1').sub,undefined);
  validateState(s);
});
