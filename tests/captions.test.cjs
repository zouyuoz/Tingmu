const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../extension/captions.js','utf8');
const CaptionWindow = vm.runInNewContext(source + '\nCaptionWindow');
function send(win, time, seq, final, text) { win.push({seq, final, text}, time); }
function rows(win) { return Array.from(win.visible, item => item.shown.text); }

test('a queued revision keeps its original 500 ms deadline', () => {
  const w = new CaptionWindow();
  send(w,0,1,false,'昨天');
  send(w,2200,1,true,'昨天跟誰出去？');
  send(w,2210,2,false,'跟');
  assert.deepEqual(rows(w),['昨天跟誰出去？','跟']);
  send(w,2350,2,true,'跟海嫄');
  send(w,2360,3,false,'去了');
  send(w,2550,3,true,'一起去吃飯了');
  assert.equal(w.tick(2859),2860);
  assert.deepEqual(rows(w),['昨天跟誰出去？','跟海嫄']);
  w.tick(2860);
  assert.deepEqual(rows(w),['跟海嫄','一起去吃飯了']);
  w.tick(5900);
  assert.deepEqual(rows(w),['一起去吃飯了']);
});
test('only the newest draft is shown and final bypasses throttle', () => {
  const w = new CaptionWindow();
  send(w,0,1,false,'a');
  send(w,150,1,false,'ab');
  send(w,320,1,false,'abc');
  assert.equal(w.tick(900),950);
  assert.deepEqual(rows(w),['a']);
  w.tick(950);
  assert.deepEqual(rows(w),['abc']);
  send(w,999,1,true,'done');
  send(w,1050,1,false,'old');
  assert.deepEqual(rows(w),['done']);
  w.tick(4300);
  assert.deepEqual(rows(w),[]);
});
test('side captions show queued and incoming drafts immediately', () => {
  const w = new CaptionWindow();
  send(w,0,1,false,'a');
  send(w,100,1,false,'ab');
  assert.deepEqual(rows(w),['a']);
  w.setRolling(true,200);
  assert.deepEqual(rows(w),['ab']);
  send(w,250,1,false,'abc');
  assert.deepEqual(rows(w),['abc']);
  send(w,300,1,false,'abcd');
  assert.deepEqual(rows(w),['abcd']);
  w.setRolling(false,350);
  send(w,400,1,false,'abcde');
  assert.deepEqual(rows(w),['abcd']);
  assert.equal(w.tick(1249),1250);
  w.tick(1250);
  assert.deepEqual(rows(w),['abcde']);
});
test('long finals have extra reading time and seeking clears queues', () => {
  const w = new CaptionWindow();
  send(w,0,1,true,'字'.repeat(34));
  send(w,100,2,true,'二');
  w.tick(3900);
  assert.equal(rows(w)[0].length,34);
  send(w,3910,3,true,'三');
  send(w,3920,4,true,'四');
  assert.equal(w.waiting.length,1);
  w.reset();
  w.tick(5900);
  assert.deepEqual(rows(w),[]);
  send(w,6000,1,true,'全新影片');
  assert.deepEqual(rows(w),['全新影片']);
});
test('release earlier than the deadline wins and each waiter has its own deadline',()=>{
  const w=new CaptionWindow();
  send(w,0,1,true,'一');
  send(w,1500,2,true,'二');
  send(w,2000,3,true,'三');
  assert.equal(w.tick(2100),2200);
  w.tick(2200);
  assert.deepEqual(rows(w),['二','三']);
  send(w,2300,4,true,'四');
  send(w,2450,5,true,'五');
  assert.equal(w.tick(2800),2950);
  assert.deepEqual(rows(w),['三','四']);
  w.tick(2950);
  assert.deepEqual(rows(w),['四','五']);
});
