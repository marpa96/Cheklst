import test from 'node:test';
import assert from 'node:assert/strict';
import {milestone,took,subline,finishTitle} from '../web/fun.js';

test('milestones fire once at halfway and the final stretch', () => {
  assert.equal(milestone(4,5,10),'Halfway there');
  assert.equal(milestone(5,6,10),null);
  assert.equal(milestone(6,7,10),'Three to go');
  assert.equal(milestone(8,9,10),'Last one!');
  assert.equal(milestone(9,10,10),null,'finishing has its own celebration');
  assert.equal(milestone(1,2,3),null,'short lists stay quiet');
  assert.equal(milestone(5,4,10),null,'unchecking never pops');
});

test('took describes how long a run lasted', () => {
  const at=m=>new Date(Date.UTC(2026,0,1,10)+m*60000).toISOString();
  assert.equal(took(at(0),at(0.4)),'in under a minute');
  assert.equal(took(at(0),at(14)),'in 14 min');
  assert.equal(took(at(0),at(60)),'in 1 hr');
  assert.equal(took(at(0),at(65)),'in 1 hr 5 min');
  assert.equal(took(at(0),at(60*24*3)),'over 3 days');
  assert.equal(took(at(10),at(0)),'');
});

test('subline puts what needs you first, then a steady mood line', () => {
  const due=[{info:{tone:'overdue'}},{info:{tone:'today'}}];
  assert.match(subline({phaseName:'morning',running:1,due}),/1 going, 2 due/);
  assert.match(subline({phaseName:'morning',running:0,due}),/overdue/);
  const day=new Date(2026,11,11);
  assert.equal(subline({phaseName:'evening',running:0,due:[],today:day}),subline({phaseName:'evening',running:0,due:[],today:day}));
  assert.equal(finishTitle('a'),finishTitle('a'));
});
