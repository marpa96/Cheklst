import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.matchMedia??=()=>({matches:false});
const {command,speakable}=await import('../web/voice.js');

test('spoken words map to commands', () => {
  for(const w of ['Done','done!','next','check','yep','got it','Finished'])assert.equal(command(w),'done',w);
  for(const w of ['skip','skip it','later','pass'])assert.equal(command(w),'skip',w);
  for(const w of ['repeat','say that again','what'])assert.equal(command(w),'repeat',w);
  for(const w of ['stop','exit','close','pause'])assert.equal(command(w),'stop',w);
  assert.equal(command('the weather is nice'),null);
  assert.equal(command(''),null);
});

test('markdown is cleaned up before reading aloud', () => {
  assert.equal(speakable('Check **tire** pressure [guide](https://x.y)'),'Check tire pressure guide');
  assert.equal(speakable('`code`  and   _space_'),'code and space');
});
