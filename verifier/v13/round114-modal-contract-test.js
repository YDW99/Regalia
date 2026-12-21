#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for GPL v3 compliance.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

/* Round 114 R-28/R-29: real-bundle modal focus, dismissal and theme contracts. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const {execFileSync}=require('child_process');
const H=require('./bundle-harness.js');
const arg=process.argv.indexOf('--git-rev');
const rev=arg>=0?process.argv[arg+1]:null;
if(arg>=0&&!rev)throw new Error('--git-rev requires a revision');
// Baseline mode replaces only the two owners of the recovery/modal contract.
// It is an isolated production-JS A/B fixture, not a complete old APK/bundle.
const overrides={};
if(rev){
  for(const name of ['ui.js','ui-interactions.js']){
    overrides[name]=execFileSync('git',['show',rev+':src/main/assets/chess.src/'+name],
      {cwd:H.root,encoding:'utf8',maxBuffer:16*1024*1024});
  }
}
const BASELINE_SOURCE=rev?H.extractInlineScript(H.assembleBundleHtml(overrides)):null;
let passed=0,failed=0;
function check(ok,label){if(ok){passed++;console.log('PASS '+label);}else{failed++;console.log('FAIL '+label);}}

class FakeNode{
  constructor(tag,doc){
    this.tagName=String(tag||'div').toUpperCase();this.ownerDocument=doc;
    this.parentNode=null;this.children=[];this.attributes=new Map();this.listeners=new Map();
    this.style={};this.dataset={};this.className='';this.disabled=false;this.value='';this.checked=false;
    this.tabIndex=this.tagName==='BUTTON'?0:-1;this.textContent='';this.title='';this._innerHTML='';
    this.clientHeight=100;this.clientWidth=100;this.focusCalls=0;
    const self=this;
    this.classList={add(...xs){self.className=Array.from(new Set((self.className+' '+xs.join(' ')).trim().split(/\s+/))).join(' ');},
      remove(...xs){self.className=self.className.split(/\s+/).filter(x=>x&&!xs.includes(x)).join(' ');},
      toggle(x){self.classList.contains(x)?self.classList.remove(x):self.classList.add(x);},
      contains(x){return self.className.split(/\s+/).includes(x);}};
  }
  setAttribute(k,v){this.attributes.set(k,String(v));if(k==='tabindex')this.tabIndex=parseInt(v,10);if(k==='disabled')this.disabled=true;}
  getAttribute(k){return this.attributes.has(k)?this.attributes.get(k):null;}
  hasAttribute(k){return this.attributes.has(k);}
  appendChild(child){if(child.parentNode)child.parentNode.removeChild(child);this.children.push(child);child.parentNode=this;return child;}
  removeChild(child){const i=this.children.indexOf(child);if(i>=0)this.children.splice(i,1);child.parentNode=null;return child;}
  remove(){if(this.parentNode)this.parentNode.removeChild(this);if(this.ownerDocument.activeElement===this)this.ownerDocument.activeElement=this.ownerDocument.body;}
  get isConnected(){if(this===this.ownerDocument.body)return true;let p=this;while(p){if(p===this.ownerDocument.body)return true;p=p.parentNode;}return false;}
  contains(node){for(let p=node;p;p=p.parentNode)if(p===this)return true;return false;}
  focus(){this.ownerDocument.activeElement=this;this.focusCalls++;}
  click(){this.dispatchEvent({type:'click',target:this});}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,[]);this.listeners.get(type).push(fn);}
  removeEventListener(type,fn){const a=this.listeners.get(type)||[];const i=a.indexOf(fn);if(i>=0)a.splice(i,1);}
  dispatchEvent(event){
    if(!event.target)event.target=this;if(!event.preventDefault)event.preventDefault=()=>{event.defaultPrevented=true;};
    if(!event.stopPropagation)event.stopPropagation=()=>{event.cancelBubble=true;};
    for(const fn of (this.listeners.get(event.type)||[]).slice())fn.call(this,event);
    if(event.type==='click'&&typeof this.onclick==='function')this.onclick.call(this,event);
    if(!event.cancelBubble&&this.parentNode)this.parentNode.dispatchEvent(event);
    return !event.defaultPrevented;
  }
  closest(selector){const cls=selector.startsWith('.')?selector.slice(1):null;for(let p=this;p;p=p.parentNode)if(cls&&p.classList.contains(cls))return p;return null;}
  querySelectorAll(selector){
    const out=[];const wantData=/\[data-r94="(\d+)"\]/.exec(selector);
    function walk(n){for(const c of n.children){if(wantData){if(c.getAttribute('data-r94')===wantData[1])out.push(c);}else if(c.tagName==='BUTTON')out.push(c);walk(c);}}
    walk(this);return out;
  }
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  set innerHTML(html){
    this._innerHTML=String(html);this.children=[];
    const re=/<button\b([^>]*)>/gi;let m;
    while((m=re.exec(this._innerHTML))){
      const b=new FakeNode('button',this.ownerDocument),attrs=m[1],ar=/([:\w-]+)="([^"]*)"/g;let a;
      while((a=ar.exec(attrs))){if(a[1]==='class')b.className=a[2];else b.setAttribute(a[1],a[2]);}
      this.appendChild(b);
    }
  }
  get innerHTML(){return this._innerHTML;}
  getContext(){return null;}
}

function makeDomSandbox(){
  const sandbox=H.makeSandbox(),doc=sandbox.document;
  doc.createElement=tag=>new FakeNode(tag,doc);
  doc.createTextNode=()=>new FakeNode('#text',doc);
  doc.body=new FakeNode('body',doc);doc.activeElement=doc.body;
  doc.getElementById=()=>null;doc.querySelector=()=>null;doc.querySelectorAll=()=>[];
  return sandbox;
}
function key(node,keyValue,shift){
  node.dispatchEvent({type:'keydown',key:keyValue,shiftKey:!!shift,target:node.ownerDocument.activeElement,
    preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.cancelBubble=true;}});
}
function load(){
  const sandbox=makeDomSandbox();
  const loaded=BASELINE_SOURCE?
    (vm.runInContext(BASELINE_SOURCE,sandbox,{filename:'recovery-modal.baseline.js'}),{sandbox,source:BASELINE_SOURCE}):
    H.loadProductionBundle(sandbox);
  H.run(sandbox,"globalThis._r114Negative=0;globalThis._r114Positive=0;globalThis._r114Exit=0;globalThis._r114Restart=0;globalThis._r114Restore=0;render=function(){};exitSetup=function(){_r114Restart++;};_restoreSetupEntrySnap=function(){_r114Restore++;};_seedSetupMarkersFromState=function(){};AndroidBridge.exitApp=function(){_r114Exit++;};");
  return loaded;
}
function installRecoveryClock(s){
  let seq=0;const timers=new Map();
  s.setTimeout=(fn,delay)=>{const id=++seq;timers.set(id,{fn,delay:Number(delay)||0});return id;};
  s.clearTimeout=id=>{timers.delete(id);};
  return {
    size:()=>timers.size,
    fireAll(){for(const [id,t] of Array.from(timers)){timers.delete(id);t.fn();}},
    pending:()=>Array.from(timers.values()).map(t=>t.delay)
  };
}
function previous(s){const p=s.document.createElement('button');s.document.body.appendChild(p);p.focus();return p;}
function buttons(overlay){return overlay.querySelectorAll('button');}
function checkFocusCycle(s,overlay,label){
  const bs=buttons(overlay),doc=s.document;
  check(bs.length>=2&&doc.activeElement===bs[0],label+': first button receives initial focus');
  bs[bs.length-1].focus();key(overlay,'Tab',false);
  check(doc.activeElement===bs[0],label+': Tab wraps from last to first');
  key(overlay,'Tab',true);
  check(doc.activeElement===bs[bs.length-1],label+': Shift+Tab wraps from first to last');
}
function checkClosed(s,overlay,prior,label){
  check(!overlay.isConnected,label+': overlay is removed');
  check(s.document.activeElement===prior,label+': prior focus is restored');
}

// The three production constructors must share the helper and themed classes.
const ui=overrides['ui-interactions.js']||fs.readFileSync(path.join(H.root,'src/main/assets/chess.src/ui-interactions.js'),'utf8');
const tpl=fs.readFileSync(path.join(H.root,'src/main/assets/chess.src/index.html.tpl'),'utf8');
for(const name of ['_r94ShowDialog','_showSetupModifiedDialog','_showExitConfirmDialog']){
  const start=ui.indexOf('function '+name+'(');
  const next=ui.indexOf('\nfunction ',start+10),body=ui.slice(start,next<0?ui.length:next);
  check(start>=0&&body.includes('_openModal(')&&body.includes('_closeModal('),name+': shared open/close helper is used');
  check(body.includes("className='dov app-modal'")&&!body.includes('background:rgba(0,0,0,.7)')&&!body.includes('dlg.style.cssText'),name+': hard-coded overlay/card theme is removed');
}
check(tpl.includes('.app-modal>.dlg')&&/\.dov\{[^}]*background:var\(--overlay-bg\)/.test(tpl),'shared modal classes inherit the production theme tokens');

// Shared R94 dialog: Escape and Android BACK both execute only the negative choice.
{
  const {sandbox:s}=load(),p=previous(s);
  H.run(s,"_r94ShowDialog({titleKey:'cancel',text:'choices',negative:function(){_r114Negative++;},buttons:[{key:'cancel',primary:true,action:function(){_r114Positive++;}},{key:'cancel',action:function(){_r114Positive++;}}]})");
  const ov=H.run(s,'_r94DialogNode');
  checkFocusCycle(s,ov,'R94');key(ov,'Escape',false);checkClosed(s,ov,p,'R94 Escape');
  check(H.run(s,'_r114Negative')===1&&H.run(s,'_r114Positive')===0,'R94 Escape executes one negative and no positive action');
  const p2=previous(s);H.run(s,"_r94ShowDialog({titleKey:'cancel',text:'choices',negative:function(){_r114Negative++;},buttons:[{key:'cancel',action:function(){_r114Positive++;}},{key:'cancel'}]})");
  const ov2=H.run(s,'_r94DialogNode');
  H.run(s,'handleBackPress()');checkClosed(s,ov2,p2,'R94 Android BACK');
  check(H.run(s,'_r114Negative')===2&&H.run(s,'_r114Positive')===0,'R94 Android BACK is also the negative choice');
  const p3=previous(s);H.run(s,"_r94ShowDialog({titleKey:'cancel',text:'choices',negative:function(){_r114Negative++;},buttons:[{key:'cancel'},{key:'cancel'}]})");
  const ov3=H.run(s,'_r94DialogNode');
  H.run(s,'_r94ForceRemoveDialog()');checkClosed(s,ov3,p3,'R94 forced teardown');
  check(H.run(s,'_r114Negative')===2,'R94 forced teardown does not invent a user choice');
}

// Setup-modified dialog: cancellation must neither restart nor restore.
{
  const {sandbox:s}=load(),p=previous(s);
  H.run(s,"_showSetupModifiedDialog({fen:'entry fen'});");const ov=s.window._setupExitDialogOverlay;
  checkFocusCycle(s,ov,'setup-modified');key(ov,'Escape',false);checkClosed(s,ov,p,'setup-modified Escape');
  check(H.run(s,'_r114Restart+_r114Restore')===0&&s.window._setupEntrySnap&&s.window._setupEntrySnap.fen==='entry fen','setup-modified Escape keeps setup and re-arms only the snapshot');
  const p2=previous(s);H.run(s,"_showSetupModifiedDialog({fen:'entry fen'});");const ov2=s.window._setupExitDialogOverlay;
  H.run(s,'handleBackPress()');checkClosed(s,ov2,p2,'setup-modified Android BACK');
  check(H.run(s,'_r114Restart+_r114Restore')===0,'setup-modified Android BACK never accepts restart/restore');
}

// Exit confirmation: BACK/Escape stay in the app; affirmative action alone exits.
{
  const {sandbox:s}=load(),p=previous(s);
  H.run(s,'_showExitConfirmDialog();');const ov=s.window._exitConfirmDialogOverlay;
  checkFocusCycle(s,ov,'exit-confirm');key(ov,'Escape',false);checkClosed(s,ov,p,'exit-confirm Escape');
  check(H.run(s,'_r114Exit')===0,'exit-confirm Escape does not exit');
  const p2=previous(s);H.run(s,'_showExitConfirmDialog();');const ov2=s.window._exitConfirmDialogOverlay;
  H.run(s,'handleBackPress()');checkClosed(s,ov2,p2,'exit-confirm Android BACK');
  check(H.run(s,'_r114Exit')===0,'exit-confirm Android BACK does not exit');
  H.run(s,'_showExitConfirmDialog();');s.window._exitConfirmDialogOverlay._cb(true);
  check(H.run(s,'_r114Exit')===1,'explicit affirmative exit choice still invokes the Android bridge once');
}

// R-07: recovery owns only the exact dialog instance it created. An occupied
// shared framework rejects the prompt without arming recovery state; a stale
// timeout cannot tear down a foreign dialog that replaced a detached overlay.
{
  const {sandbox:s}=load();
  H.run(s,"localStorage.setItem('Regalia_recovery','occupied');globalThis.__r114Snap={gameState:{board:[]}};");
  const blocker=H.run(s,"_r94ShowDialog({titleKey:'cancel',text:'blocker',buttons:[{key:'cancel'}]});_r94DialogNode");
  const shown=H.run(s,'_showRecoveryPrompt(__r114Snap)');
  check(!!blocker&&blocker.isConnected&&shown===false,'R-07 occupied shared dialog rejects recovery prompt creation');
  check(H.run(s,'_r94DialogNode')===blocker&&blocker.isConnected,'R-07 rejected recovery leaves the existing dialog untouched');
  check(H.run(s,'!_recovery.active&&_recovery.snapshot===null&&_recovery.dialogNode===null&&_recovery.timerId===0'),
    'R-07 rejected recovery never arms active state or a timeout');
  check(H.run(s,"localStorage.getItem('Regalia_recovery')===null"),'R-07 rejected recovery fails closed and clears the stale snapshot');
  H.run(s,'handleBackPress()');
}
{
  const {sandbox:s}=load(),clock=installRecoveryClock(s);
  H.run(s,"localStorage.setItem('Regalia_recovery','timeout');globalThis.__r114Snap={gameState:{board:[]}};");
  const owned=H.run(s,'_showRecoveryPrompt(__r114Snap);_r94DialogNode');
  check(!!owned&&owned.isConnected&&H.run(s,'_recovery.active')&&clock.size()===1,
    'R-07 successful recovery creation owns one dialog and one timeout');
  // Simulate external DOM teardown without running a recovery decision. The
  // next shared dialog is then a different owner, not the recovery overlay.
  owned.remove();
  const foreign=H.run(s,"_r94ShowDialog({titleKey:'cancel',text:'foreign',negative:function(){_r114Negative++;},buttons:[{key:'cancel'}]});_r94DialogNode");
  check(!!foreign&&foreign!==owned&&foreign.isConnected,'R-07 a foreign successor has a distinct live dialog identity');
  clock.fireAll();
  check(foreign.isConnected&&H.run(s,'_r94DialogNode')===foreign,
    'R-07 stale recovery timeout cannot remove the foreign successor');
  check(H.run(s,'!_recovery.active&&_recovery.snapshot===null&&_recovery.dialogNode===null&&_recovery.timerId===0'),
    'R-07 stale timeout still settles only the recovery state');
  check(H.run(s,"localStorage.getItem('Regalia_recovery')===null&&_r114Negative===0"),
    'R-07 stale timeout clears recovery storage without inventing a foreign choice');
  H.run(s,'handleBackPress()');
  check(!foreign.isConnected&&H.run(s,'_r114Negative')===1,
    'R-07 Android BACK after the stale timeout dismisses the foreign dialog negatively');
}

// Labels follow the production language rather than a test-side translation table.
{
  const {sandbox:s}=load();
  H.run(s,"_lang='zh';_showExitConfirmDialog();");const zh=s.window._exitConfirmDialogOverlay.getAttribute('aria-label');
  const zhExpected=H.run(s,"T('exit_confirm_title')");H.run(s,'handleBackPress()');
  H.run(s,"_lang='en';_showExitConfirmDialog();");const en=s.window._exitConfirmDialogOverlay.getAttribute('aria-label');
  const enExpected=H.run(s,"T('exit_confirm_title')");H.run(s,'handleBackPress()');
  check(zh===zhExpected&&en===enExpected&&zh!==en,'dialog accessible labels use live Chinese and English production i18n');
}


// ------------------------------------------------- round-163 modal / BACK / exit-save
// C1-2: a second explicit exit inside six seconds still runs its own save and its
// own failure confirmation; a single dialog settles at most once.
{
  const {sandbox:s}=load();
  const c=installRecoveryClock(s);
  H.run(s,`
    globalThis.__exitSaves=0;globalThis.__exitMode='fail';
    window._saveRecoverySnapshot=function(){__exitSaves++;return {attempted:true,nativeOk:false,localOk:false};};
    globalThis.__exitCalls=0;AndroidBridge.exitApp=function(){__exitCalls++;};
  `);
  H.run(s,'_showExitConfirmDialog();');
  check(!!s.window._exitConfirmDialogOverlay,'C1-2 first exit confirmation opens');
  // Double affirmative click in the same dialog runs the save only once.
  H.run(s,"const _ov=_exitConfirmDialogOverlay;_ov._cb(true);_ov._cb(true);");
  check(H.run(s,'__exitSaves')===1&&H.run(s,'__exitCalls')===0,'C1-2 one exit dialog settles once and a failed save opens the second confirmation instead of exiting');
  check(!!s.window._exitSaveFailDialogOverlay,'C1-2 failed save shows the exit-save-failed confirmation');
  // BACK on the failed confirmation = Cancel (stay in the game), no exit.
  const failOv=s.window._exitSaveFailDialogOverlay;
  H.run(s,'handleBackPress()');
  check(!failOv.isConnected&&s.window._exitSaveFailDialogDismiss===null&&H.run(s,'__exitCalls')===0,'C1-2 BACK on the save-failed confirmation cancels and stays in the game');
  // Immediately (inside any old 6 s window) a second explicit exit must save + confirm again.
  H.run(s,'_showExitConfirmDialog();_exitConfirmDialogOverlay._cb(true);');
  check(H.run(s,'__exitSaves')===2&&!!s.window._exitSaveFailDialogOverlay&&H.run(s,'__exitCalls')===0,'C1-2 a second explicit exit within the old suppression window still saves and confirms again');
  // Explicit "exit anyway" exits once; calling the same failed dialog twice never double-exits.
  H.run(s,"const _f=_exitSaveFailDialogOverlay;_f._cb(true);_f._cb(true);");
  check(H.run(s,'__exitCalls')===1&&s.window._exitSaveFailDialogOverlay===null,'C1-2 exit-anyway exits exactly once and clears its overlay');
  // Cancel path on the first dialog must not suppress a later exit either.
  H.run(s,'_showExitConfirmDialog();_exitConfirmDialogOverlay._cb(false);');
  check(H.run(s,'__exitCalls')===1&&s.window._exitConfirmDialogOverlay===null,'C1-2 cancelling the first exit dialog exits nothing and leaves no stale dialog');
  H.run(s,'_showExitConfirmDialog();_exitConfirmDialogOverlay._cb(true);');
  check(H.run(s,'__exitSaves')===3&&!!s.window._exitSaveFailDialogOverlay,'C1-2 after a cancelled exit, the next explicit exit still runs its save and failure confirmation');
  // v1.2.4 round-166 (CR#03): a THROW while building the snapshot is a save failure too.
  H.run(s,"_exitSaveFailDialogOverlay._cb(false);");
  H.run(s,"window._saveRecoverySnapshot=function(){throw new Error('snapshot fixture');};");
  H.run(s,"_showExitConfirmDialog();_exitConfirmDialogOverlay._cb(true);");
  check(!!s.window._exitSaveFailDialogOverlay&&H.run(s,'__exitCalls')===1,
        'CR#03 a snapshot-build throw enters the second exit confirmation instead of exiting silently');
}

// B4: resetting the game removes a save-failed overlay and clears its BACK hook.
{
  const {sandbox:s}=load();
  H.run(s,`
    _showExitSaveFailedDialog();
    globalThis.__b4Overlay=window._exitSaveFailDialogOverlay;
    window._resetGameUIState();
    globalThis.__b4After={connected:__b4Overlay&&__b4Overlay.isConnected,dismiss:window._exitSaveFailDialogDismiss,overlay:window._exitSaveFailDialogOverlay};
  `);
  check(H.run(s,'__b4After.connected===false&&__b4After.dismiss===null&&__b4After.overlay===null'),'B4 reset removes the save-failed overlay and clears its dismiss/BACK hook',H.run(s,'__b4After'));
}

// C1-3: Android BACK on the setup-start dialog runs the cancel branch: stays in
// setup mode, keeps pieces/history/time-control selection, starts no clocks.
{
  const {sandbox:s}=load();
  H.run(s,`
    dlgPlayerColor='white';dlgChess960=false;dlgChess960SPID=-1;dlgBookMoves=false;dlgOpeningId=null;
    dlgTimeControl={type:'off',baseSec:300,incrementSec:0,delaySec:0};_startGameImpl();
    setupMode=true;gameState=initState();setupErrors=[];_setupFEN=generateFEN(gameState);
    moveRecords=[{notation:'old'}];
    window._setupStartCfg={type:'fischer',baseSec:600,incrementSec:5,delaySec:0};
    window._setupStartBaseDraft='10';window._setupStartIncDraft='5';
    globalThis.__c13Before={mode:setupMode,moves:moveRecords.length,board:JSON.stringify(gameState.board),clocks:gameClocks};
    _askSetupGameStart();
    globalThis.__c13Overlay=window._setupStartOverlay;
  `);
  const ov=s.window.__c13Overlay;
  check(!!ov&&ov.isConnected,'C1-3 the setup-start dialog opens as a connected overlay');
  // round-169 (#111): observe doAIMove and clock-interval registration across BACK.
  H.run(s,"globalThis.__c13Ai=0;window.__c13ClockIntervals=0;doAIMove=function(){__c13Ai++;};const __c13OrigSI=setInterval;setInterval=function(fn,ms){window.__c13ClockIntervals++;return __c13OrigSI(fn,ms);};");
  H.run(s,'handleBackPress()');
  const after=H.run(s,'({mode:setupMode,moves:moveRecords.length,board:JSON.stringify(gameState.board),cfg:JSON.stringify(window._setupStartCfg),base:_setupStartBaseDraft,inc:_setupStartIncDraft,overlay:window._setupStartOverlay,pending:isSetupStartPending(),clocksSame:gameClocks===__c13Before.clocks,connected:__c13Overlay.isConnected,ai:__c13Ai,clockIntervals:__c13ClockIntervals})');
  check(after.connected===false&&after.overlay===null,'C1-3 BACK closes the setup-start dialog');
  check(after.mode===true&&after.moves===1&&after.board===H.run(s,'__c13Before.board'),'C1-3 BACK-cancel keeps the setup panel, pieces and history untouched');
  check(after.pending===false&&after.clocksSame===true&&after.ai===0&&after.clockIntervals===0&&!s.window._setupStartOverlay,'C1-3 BACK-cancel starts no clock or AI and leaves no pending start flag',after);
  check(after.cfg===JSON.stringify({type:'fischer',baseSec:600,incrementSec:5,delaySec:0})&&after.base==='10'&&after.inc==='5','C1-3 BACK-cancel preserves the time-control selection and drafts');
}

console.log('round114-modal-contract: passed='+passed+' failed='+failed+(rev?' rev='+rev:''));
if(failed)process.exitCode=1;
