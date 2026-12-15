"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname,"../../public/theme.js"),"utf8");
function boot({ saved = null, dark = false, blocked = false } = {}) {
  const events = {}, documentEvents = {}, mediaEvents = {};
  const attrs = {}, root = {dataset:{}, classList:{ toggle(name, enabled) { root.dark = enabled; } }};
  const button = {setAttribute(key,value){attrs[key]=value;}};
  const document = {documentElement:root,querySelectorAll:()=>[button], addEventListener:(name,fn)=>documentEvents[name]=fn};
  const media = {matches:dark,addEventListener:(name,fn)=>mediaEvents[name]=fn};
  const localStorage={getItem(){if(blocked)throw Error("blocked");return saved;},setItem(key,value){if(blocked)throw Error("blocked");saved=value;}};
  const window={matchMedia:()=>media,addEventListener:(name,fn)=>events[name]=fn};
  vm.runInNewContext(source,{window,document,localStorage,Set});
  return {root,attrs,button,media, theme:window.HCMVTheme, documentEvents,events,mediaEvents, get saved(){return saved;},set saved(v){saved=v;}};
}
test("theme starts with system preference and updates until explicitly set",()=>{
  const app=boot({dark:true});
  assert.equal(app.root.dataset.theme,"dark");
  assert.equal(app.root.dark,true);
  assert.equal(app.attrs["aria-pressed"],"true");
  app.media.matches=false; app.mediaEvents.change();
  assert.equal(app.theme.get(),"light");
  let notifications=0;const unsub=app.theme.subscribe(()=>notifications++);
  app.theme.toggle();
  assert.equal(app.saved,"dark");
  assert.equal(app.theme.get(),"dark");
  app.media.matches=true;app.mediaEvents.change();
  assert.equal(notifications,1);
  unsub(); app.theme.toggle();assert.equal(notifications,1);
});
test("saved mode survives reload and manual selection synchronizes across tabs",()=>{
  const app=boot({saved:"light",dark:true});
  assert.equal(app.theme.get(),"light");
  app.documentEvents.click({target:{closest:()=>true}});
  assert.equal(app.saved,"dark");
  assert.equal(app.attrs["aria-pressed"],"true");
  assert.equal(boot({saved:app.saved}).theme.get(),"dark");
  app.saved="light"; app.events.storage({key:"hcmv-theme"});
  assert.equal(app.theme.get(),"light");
  app.saved=null;app.events.storage({key:null});
  assert.equal(app.theme.get(),"dark");
});
test("theme still operates if browser storage is unavailable",()=>{
  const app=boot({blocked:true,dark:false});
  app.theme.toggle();
  assert.equal(app.root.dataset.theme,"dark");
});
