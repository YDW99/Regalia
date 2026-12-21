#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code has been AI-assisted and has been reviewed for AGPL v3 compliance.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

/* v1.2.4 round-181 regression + numeric contract suite.
 * Exercises the real bundled chess.html through bundle-harness.js and adds
 * source-level contracts for stats.html and the Java files that cannot be
 * compiled in this Linux VM (CI owns javac). No network access. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const H=require('./bundle-harness.js');
const ROOT=H.root;
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function stripJavaComments(src){
  return src.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/[^\n]*/g,'');
}
function sliceMethod(src,marker){
  const i=src.indexOf(marker);
  if(i<0)return '';
  let start=src.indexOf('{',i);
  if(start<0)return '';
  let depth=0;
  for(let p=start;p<src.length;p++){
    const ch=src[p];
    if(ch==='{')depth++;
    else if(ch==='}'){depth--;if(depth===0)return src.slice(i,p+1);}
  }
  return '';
}
function threadsDaemonized(src){
  let idx=0,n=0,ok=true;
  while(true){
    const i=src.indexOf('new Thread',idx);
    if(i<0)break;
    n++;
    const end=src.indexOf('.start()',i);
    if(end<0){ok=false;break;}
    const seg=src.slice(i,end);
    if(!/\.setDaemon\(true\)\s*;/.test(seg))ok=false;
    idx=end+7;
  }
  return {n,ok};
}

const loaded=H.loadProductionBundle();
const sb=loaded.sandbox;
const run=code=>H.run(sb,code);
const bundleHtml=fs.readFileSync(H.BUNDLE,'utf8');
const statsHtml=read('src/main/assets/stats.html');
const uiInter=read('src/main/assets/chess.src/ui-interactions.js');
const gameLogic=read('src/main/assets/chess.src/game-logic.js');
const uiJs=read('src/main/assets/chess.src/ui.js');
const aiBridge=read('src/main/assets/chess.src/ai-bridge.js');
const tablebaseJs=read('src/main/assets/chess.src/tablebase.js');
const uiGameflow=read('src/main/assets/chess.src/ui-gameflow.js');
const template=read('src/main/assets/chess.src/index.html.tpl');
const safJava=read('src/main/java/com/Regalia/SafPickerHelper.java');
const statsJava=read('src/main/java/com/Regalia/StatsActivity.java');
const mainJava=read('src/main/java/com/Regalia/MainActivity.java');
const gatewayJava=read('src/main/java/com/Regalia/JsBridgeGateway.java');
const pgnJava=read('src/main/java/com/Regalia/PgnCacheManager.java');
const cfgJava=read('src/main/java/com/Regalia/EngineConfigHelper.java');
const settingsJava=read('src/main/java/com/Regalia/EngineSettingsHelper.java');
const sfJava=read('src/main/java/com/Regalia/StockfishNative.java');

async function main(){
  // ================= A: accessibility regression batch =================
  {
    const bi=uiInter.indexOf('function _a11yBoardKey(');
    const bEnd=uiInter.indexOf('\nfunction ',bi+12);
    const bSrc=iuSlice(bi,bEnd);
    check(bSrc.includes('_a11yStep(')&&!bSrc.includes("'ArrowUp'")&&!bSrc.includes("'ArrowLeft'"),
      'A01/A02 _a11yBoardKey delegates to _a11yStep with no inline arrow branches',bSrc.slice(0,240));
    check(uiInter.includes('_a11yStep')&&run("typeof _a11yStep==='function'"),
      'A02 _a11yStep remains exported and callable');
    const kb=JSON.parse(run(`(function(){
      function mk(rr,cc){return {rr:rr,cc:cc,attrs:{'data-r':String(rr),'data-c':String(cc),'tabindex':'-1'},setAttribute:function(k,v){this.attrs[k]=v;},getAttribute:function(k){return this.attrs[k];},focus:function(){this.focused=true;}};}
      const orig=document.getElementById;
      const prev=boardFlipped;
      function trial(flip,key){
        const sqs=[];for(let vr=0;vr<8;vr++)for(let vc=0;vc<8;vc++)sqs.push(mk(flip?7-vr:vr,flip?7-vc:vc));
        const grid={querySelectorAll:function(){return sqs;}};
        document.getElementById=function(id){return id==='board-grid'?grid:null;};
        boardFlipped=flip;playerColor='white';
        const d4=sqs.find(s=>s.rr===4&&s.cc===3);
        const ok=_a11yBoardKey(d4,{key:key});
        const hit=sqs.filter(s=>s.attrs.tabindex==='0').map(s=>[s.rr,s.cc]);
        return {ok:!!ok,hit:hit,focused:!!sqs.find(s=>s.focused)};
      }
      const r={homeW:trial(false,'Home'),endW:trial(false,'End'),homeB:trial(true,'Home'),endB:trial(true,'End'),
        stepHome:JSON.parse(JSON.stringify(_a11yStep(4,3,'Home',true))),stepEnd:JSON.parse(JSON.stringify(_a11yStep(4,3,'End',true)))};
      boardFlipped=prev;document.getElementById=orig;
      return JSON.stringify(r);
    })()`));
    check(kb.homeW.ok&&kb.homeW.hit.length===1&&kb.homeW.hit[0][0]===4&&kb.homeW.hit[0][1]===0&&kb.homeW.focused,
      'A01 _a11yBoardKey Home on white orientation moves focus to a4',kb.homeW);
    check(kb.endW.ok&&kb.endW.hit.length===1&&kb.endW.hit[0][1]===7,'A01 _a11yBoardKey End on white orientation moves focus to h4',kb.endW);
    check(kb.homeB.ok&&kb.homeB.hit.length===1&&kb.homeB.hit[0][0]===4&&kb.homeB.hit[0][1]===7&&kb.stepHome.vr===4&&kb.stepHome.vc===7,
      'A01 _a11yBoardKey Home on flipped board matches _a11yStep visual-left (h4)',kb.homeB);
    check(kb.endB.ok&&kb.endB.hit.length===1&&kb.endB.hit[0][0]===4&&kb.endB.hit[0][1]===0&&kb.stepEnd.vr===4&&kb.stepEnd.vc===0,
      'A01 _a11yBoardKey End on flipped board matches _a11yStep visual-right (a4)',kb.endB);
  }
  {
    const zh=run("(function(){const pv=_lang;_lang='zh';const a=a11ySqLabel(7,4,{type:'king',color:'white'},false,false);const b=a11ySqLabel(0,4,{type:'king',color:'black'},true,false);_lang=pv;return JSON.stringify({a:a,b:b});})()");
    const o=JSON.parse(zh);
    check(/[\u4e00-\u9fff]/.test(o.a)&&!/\b(white|black)\b/i.test(o.a)&&/[\u4e00-\u9fff]/.test(o.b)&&!/\b(white|black)\b/i.test(o.b),
      'A03 a11ySqLabel zh labels are localized and do not leak white/black',o);
    const en=run("(function(){const pv=_lang;_lang='en';const a=a11ySqLabel(7,4,{type:'king',color:'white'},false,false);const b=a11ySqLabel(0,4,{type:'king',color:'black'},false,false);_lang=pv;return JSON.stringify({a:a,b:b});})()");
    const e=JSON.parse(en);
    check(/white/i.test(e.a)&&/black/i.test(e.b),'A03 a11ySqLabel en labels keep white/black',e);
  }
  {
    const keySeg=uiInter.slice(uiInter.indexOf('function _a11yOptionActivatable('),uiInter.indexOf('function _a11yTopDialog('));
    check(/mvar/.test(keySeg)&&/aria-disabled/.test(keySeg)&&/onclick/.test(keySeg),
      'A04 listbox traversal filters .mvar / aria-disabled / non-clickable options');
    const mvarLine=aiBridge.split('\n').find(l=>l.includes('class="mvar"'))||'';
    check(mvarLine.includes('aria-disabled="true"'),'A04 .mvar options are marked aria-disabled=true',mvarLine.slice(0,180));
    const seq=JSON.parse(run(`(function(){
      function opt(name,disabled,mvar,clickable){
        const attrs={'role':'option','data-a11y-key':'move:'+name,'tabindex':name==='0'?'0':'-1'};
        if(disabled)attrs['aria-disabled']='true';
        if(clickable)attrs.onclick='pick()';
        return {name:name,attrs:attrs,focused:false,
          classList:{contains:function(c){return c==='mvar'&&!!mvar;}},
          getAttribute:function(k){return Object.prototype.hasOwnProperty.call(attrs,k)?attrs[k]:null;},
          setAttribute:function(k,v){attrs[k]=v;},
          focus:function(){this.focused=true;},
          click:function(){this.clicked=true;},
          closest:function(){return list;}};
      }
      const o0=opt('0',false,false,true),mv=opt('1',false,true,false),o2=opt('2',false,false,true),dis=opt('3',true,false,true),o4=opt('4',false,false,true);
      const all=[o0,mv,o2,dis,o4];
      const list={querySelectorAll:function(){return all;}};
      const fire=function(target,key){let prevented=0;try{_a11yKeydown({key:key,target:target,defaultPrevented:false,preventDefault:function(){prevented++;}});}catch(e){}return prevented;};
      const p1=fire(o0,'ArrowDown');
      const first=[o0,mv,o2,dis,o4].filter(x=>x.attrs.tabindex==='0').map(x=>x.name);
      const p2=fire(o2,'ArrowDown');
      const second=[o0,mv,o2,dis,o4].filter(x=>x.attrs.tabindex==='0').map(x=>x.name);
      return JSON.stringify({first:first,second:second,mvarTab:mv.attrs.tabindex,disabledTab:dis.attrs.tabindex,prevented:p1+p2,focused:o4.focused});
    })()`));
    check(seq.first.length===1&&seq.first[0]==='2'&&seq.second.length===1&&seq.second[0]==='4'&&seq.mvarTab!=='0'&&seq.disabledTab!=='0'&&seq.focused,
      'A04 ArrowDown roving skips .mvar and disabled options',seq);
  }
  {
    const sel=JSON.parse(run(`(function(){
      moveRecords=[{notation:'e4'},{notation:'e5'},{notation:'Nf3'}];
      let shown=1;_a11yMoveCur=1;
      const h=_renderSidePanel('',null,null,null);
      const opts=h.match(/<span class="m[wb]"[^>]*>/g)||[];
      const chosen=opts.filter(o=>/aria-selected="true"/.test(o));
      const others=opts.filter(o=>!/aria-selected="true"/.test(o)&&!/aria-selected="false"/.test(o));
      const dom=[0,1,2].map(i=>({attrs:{'data-a11y-key':'move:'+i,tabindex:'-1','aria-selected':'false'},
        getAttribute:function(k){return this.attrs[k];},setAttribute:function(k,v){this.attrs[k]=v;},focus:function(){}}));
      _a11yMoveRoving(dom[0],dom,2);
      return JSON.stringify({n:opts.length,trueCount:chosen.length,others:others.length,moveIdx:shown,
        domTrue:dom.filter(d=>d.attrs['aria-selected']==='true').map(d=>d.getAttribute('data-a11y-key')),
        domTab:dom.filter(d=>d.attrs.tabindex==='0').map(d=>d.getAttribute('data-a11y-key'))});
    })()`));
    check(sel.n===3&&sel.trueCount===1&&sel.others===0,'A05 rendered move list has exactly one option[aria-selected=true]',sel);
    check(sel.domTrue.length===1&&sel.domTrue[0]==='move:2'&&sel.domTab.length===1&&sel.domTab[0]==='move:2',
      'A05 _a11yMoveRoving updates aria-selected and tabindex together',sel);
  }
  {
    const ring=uiJs.slice(uiJs.indexOf('if(isCastlingRook)h+=',uiJs.indexOf('function _renderBoardGrid')));
    const ringLine=(ring.match(/if\(isCastlingRook\)h\+=[^\n]*/)||[''])[0];
    check(ringLine.includes('class="castle-ring"')&&ringLine.includes('aria-hidden="true"')&&!ringLine.includes('role="img"'),
      'A06 castle-ring is a decorative aria-hidden node, not role=img',ringLine);
    const hint=JSON.parse(run("(function(){const pv=_lang;_lang='zh';const s=a11ySqLabel(7,7,{type:'rook',color:'white'},false,false,true);const t=T('castle_rook_hint');_lang=pv;return JSON.stringify({s:s,t:t});})()"));
    check(hint.s.includes(hint.t)&&hint.t.length>0,'A06 a11ySqLabel merges the castling-rook hint',hint);
    check(bundleHtml.includes('_a11yStep(')&&bundleHtml.includes('class="castle-ring" aria-hidden="true"'),
      'A07 shipped chess.html contains the rebuilt round-181 board helpers');
  }

  // ================= B: stats.html + Java small fixes =================
  {
    const rawRemoveCount=(statsHtml.match(/if\(overlay\)overlay\.remove\(\);/g)||[]).length;
    const pStart=statsHtml.indexOf('function _statsPastePGN(');
    const sStart=statsHtml.indexOf('function _statsSelectPGNFile(');
    const pSeg=statsHtml.slice(pStart,pStart+260);
    const sSeg=statsHtml.slice(sStart,sStart+260);
    check(rawRemoveCount===0&&(statsHtml.match(/overlay\.remove\(\)/g)||[]).length===1&&pSeg.includes('closeDialog(overlay);')&&sSeg.includes('closeDialog(overlay);')&&!pSeg.includes('overlay.remove()')&&!sSeg.includes('overlay.remove()'),
      'B01 both stats dialog entry points clear prior dialogs through closeDialog()',{rawRemoveCount,pSeg:pSeg.slice(0,120),sSeg:sSeg.slice(0,120)});
    const closeStart=statsHtml.indexOf('function closeDialog(overlay,restore){');
    const closeEnd=statsHtml.indexOf('\n}\n',closeStart)+3;
    const closeCode=closeStart>=0&&closeEnd>closeStart?statsHtml.slice(closeStart,closeEnd):'';
    const ctx={_statsDialogOpeners:[],document:{},focused:0,overlay:null};
    let behaviorOk=false;
    try{
      const opener={isConnected:true,focus:function(){ctx.focused++;}};
      let removed=false;
      const overlay={parentNode:{},remove:function(){removed=true;}};
      ctx.overlay=overlay;
      ctx._statsDialogOpeners.push({overlay:overlay,opener:opener});
      vm.runInNewContext(closeCode+';closeDialog(overlay);',ctx);
      behaviorOk=removed&&ctx._statsDialogOpeners.length===0&&ctx.focused===1;
    }catch(e){behaviorOk=false;}
    check(behaviorOk,'B01 closeDialog removes the opener entry and restores focus');
  }
  {
    const failIdx=safJava.indexOf('Log.e(TAG, "handleImportResult failed", e);');
    const failSeg=failIdx>=0?safJava.slice(failIdx,failIdx+900):'';
    check(/callbacks\s*==\s*null/.test(failSeg)&&safJava.includes('callbacks.escapeJsString(failedMsg)'),
      'B02 SafPickerHelper import-read failure path guards null callbacks before use',failSeg.slice(0,260));
  }
  {
    check(gatewayJava.includes('toLowerCase(Locale.ROOT)')&&!/cmdName\.toLowerCase\(\)/.test(gatewayJava),
      'B03 JsBridgeGateway lowercases with Locale.ROOT');
  }
  {
    check(pgnJava.includes('truncateDisplayName')&&pgnJava.includes('Character.isHighSurrogate')&&pgnJava.includes('substring(0, 99)'),
      'B04 PgnCacheManager truncation is surrogate-safe');
    function trunc(v){if(v.length<=100)return v;return (v.charCodeAt(99)>=0xD800&&v.charCodeAt(99)<=0xDBFF)?v.substring(0,99):v.substring(0,100);}
    const src='a'.repeat(99)+'😀';
    const out=trunc(src);
    let lone=false;
    for(let i=0;i<out.length;i++){
      const c=out.charCodeAt(i);
      if(c>=0xD800&&c<=0xDBFF){const n=out.charCodeAt(i+1);if(!(n>=0xDC00&&n<=0xDFFF))lone=true;}
      if(c>=0xDC00&&c<=0xDFFF){const p=out.charCodeAt(i-1);if(!(p>=0xD800&&p<=0xDBFF))lone=true;}
    }
    check(out.length===99&&!lone,'B04 equivalent surrogate-safe cut avoids a lone high surrogate');
  }
  {
    const mainNo=stripJavaComments(mainJava),statsNo=stripJavaComments(statsJava);
    check(!mainNo.includes('->')&&!statsNo.includes('->'),
      'B05 MainActivity/StatsActivity contain no lambda arrows outside comments');
  }
  {
    check(statsJava.includes('仅精确匹配')&&statsJava.includes('file:///android_asset/stats.html')&&!statsJava.includes('250ms')&&statsJava.includes('BACK_FALLBACK_MS = 800'),
      'B06 StatsActivity URL comment matches exact stats.html rule and no 250ms text remains');
  }
  {
    const pIdx=statsHtml.indexOf('function _statsPastePGN(');
    const seg=statsHtml.slice(pIdx,pIdx+1600);
    check(seg.includes('_showStatsPasteDialog')&&!/原生\s*prompt|阻塞\s*UI\s*线程|native paste dialog blocked/i.test(seg),
      'B07 stats paste comment describes the in-page dialog and drops stale prompt wording',seg.slice(0,260));
  }

  // ================= C: numeric contracts =================
  {
    const c=JSON.parse(run(`(function(){
      const _toasts=[];let _renders=0;const _origRender=renderEngineConfigAndUpdate;
      showToast=function(m){_toasts.push(String(m));};
      renderEngineConfigAndUpdate=function(){_renders++;};
      const origThreads=AndroidBridge.setEngineThreads,origHash=AndroidBridge.setEngineHash,origGet=AndroidBridge.getEngineSettings;
      let mode='ok',threadCalls=0,hashCalls=0;
      AndroidBridge.setEngineThreads=function(v){threadCalls++;return mode==='fail'?-1:16;};
      AndroidBridge.setEngineHash=function(v){hashCalls++;return 256;};
      AndroidBridge.getEngineSettings=function(){return JSON.stringify({threads:8,hash:64,moveOverhead:30,multiPV:1,skillLevel:20,elo:2800,limitStrength:false,ponder:false,showWDL:false,autoConfig:false,threadsMax:16,hashMaxMB:256});};
      engineSettingsData={threads:8,hash:64,moveOverhead:30,multiPV:1,skillLevel:20,elo:2800,limitStrength:false,ponder:false,showWDL:false,autoConfig:false,threadsMax:16,hashMaxMB:256};
      // C01
      _toasts.length=0;_renders=0;setConfigThreads(64);
      const c1a={val:engineSettingsData.threads,toasts:_toasts.slice(),renders:_renders,calls:threadCalls};
      _toasts.length=0;const beforeR=_renders;setConfigThreads(65);
      const c1b={val:engineSettingsData.threads,toasts:_toasts.slice(),renders:_renders-beforeR,calls:threadCalls};
      // C02
      _toasts.length=0;_renders=0;setConfigHash(4096);
      const c2={val:engineSettingsData.hash,toasts:_toasts.slice(),renders:_renders,calls:hashCalls};
      // C03
      mode='fail';_toasts.length=0;_renders=0;engineSettingsData.threads=8;setConfigThreads(9);
      const c3={val:engineSettingsData.threads,toasts:_toasts.slice(),renders:_renders,origThreads:origThreads===undefined?false:true};
      AndroidBridge.setEngineThreads=origThreads;AndroidBridge.setEngineHash=origHash;AndroidBridge.getEngineSettings=origGet;
      renderEngineConfigAndUpdate=_origRender;
      return JSON.stringify({c1a:c1a,c1b:c1b,c2:c2,c3:c3});
    })()`));
    check(c.c1a.val===16&&c.c1a.toasts.length>=1&&/16/.test(c.c1a.toasts[c.c1a.toasts.length-1])&&/范围|–|-/.test(c.c1a.toasts[c.c1a.toasts.length-1]),
      'C01 setConfigThreads(64) adopts Java16 value and toasts the clamped bound',c.c1a);
    check(c.c1b.val===16&&c.c1b.toasts.length===0&&c.c1b.renders===0,
      'C01 repeating setConfigThreads(65) at the cap is a no-op (no toast/re-render)',c.c1b);
    check(c.c2.val===256&&c.c2.toasts.length>=1&&/256/.test(c.c2.toasts[c.c2.toasts.length-1])&&/范围|–|-/.test(c.c2.toasts[c.c2.toasts.length-1]),
      'C02 setConfigHash(4096) adopts Java256 and toasts the clamped bound',c.c2);
    check(c.c3.val===8&&c.c3.toasts.some(t=>t===run("T('setting_save_failed')")),
      'C03 setter -1 shows setting_save_failed and rolls back to native old value',c.c3);
  }
  {
    const c4=JSON.parse(run(`(function(){
      function tag(h,id){const m=new RegExp('<button[^>]*id="'+id+'"[^>]*>').exec(h);return m?m[0]:'';}
      function render(over){
        showEngineConfig=true;engineConfigTab='settings';engineConfigData={name:'Stockfish 19',author:'A'};
        engineSettingsData=Object.assign({autoConfig:false,threads:8,threadsMax:64,hash:128,hashMaxMB:4096,multiPV:2,moveOverhead:30,skillLevel:10,limitStrength:false,elo:2800,ponder:false,showWDL:false},over||{});
        return renderEngineConfig();
      }
      function dis(t){return /\\bdisabled\\b/.test(t)&&/aria-disabled="true"/.test(t);}
      const hThreadsMax=render({threads:64,threadsMax:64,limitStrength:false});
      const hThreadsMin=render({threads:1,threadsMax:64,limitStrength:false});
      const hHashMax=render({hash:256,hashMaxMB:256,limitStrength:false});
      const hHashMin=render({hash:1,hashMaxMB:256,limitStrength:false});
      const hMpvMax=render({multiPV:8,limitStrength:false});
      const hMpvMin=render({multiPV:1,limitStrength:false});
      const hMoMax=render({moveOverhead:1000,limitStrength:false});
      const hMoMin=render({moveOverhead:0,limitStrength:false});
      const hSkMax=render({skillLevel:20,limitStrength:false});
      const hSkMin=render({skillLevel:0,limitStrength:false});
      const hEloMax=render({elo:3190,limitStrength:true});
      const hEloMin=render({elo:1320,limitStrength:true});
      const hSkillLocked=render({skillLevel:12,limitStrength:true});
      const skillSlice=hSkillLocked.slice(hSkillLocked.indexOf('id="cfgSkillMinus"')-120,hSkillLocked.indexOf('id="cfgSkillPlus"')+160);
      return JSON.stringify({
        threadsMax:dis(tag(hThreadsMax,'cfgThreadsPlus')),threadsMin:dis(tag(hThreadsMin,'cfgThreadsMinus')),
        hashMax:dis(tag(hHashMax,'cfgHashPlus')),hashMin:dis(tag(hHashMin,'cfgHashMinus')),
        mpvMax:dis(tag(hMpvMax,'cfgMultiPVPlus')),mpvMin:dis(tag(hMpvMin,'cfgMultiPVMinus')),
        moMax:dis(tag(hMoMax,'cfgMoveOverheadPlus')),moMin:dis(tag(hMoMin,'cfgMoveOverheadMinus')),
        skMax:dis(tag(hSkMax,'cfgSkillPlus')),skMin:dis(tag(hSkMin,'cfgSkillMinus')),
        eloMax:dis(tag(hEloMax,'cfgEloPlus')),eloMin:dis(tag(hEloMin,'cfgEloMinus')),
        lockedMin:dis(tag(hSkillLocked,'cfgSkillMinus')),lockedPlus:dis(tag(hSkillLocked,'cfgSkillPlus')),
        pointerNone:skillSlice.includes('pointer-events:none')
      });
    })()`));
    orThrow(c4.threadsMax&&c4.threadsMin&&c4.hashMax&&c4.hashMin&&c4.mpvMax&&c4.mpvMin&&c4.moMax&&c4.moMin&&c4.skMax&&c4.skMin&&c4.eloMax&&c4.eloMin,
      'C04 every stepper disables +/- at its min/max bound',c4);
    check(c4.lockedMin&&c4.lockedPlus&&!c4.pointerNone,'C05 limitStrength truly disables Skill steppers instead of pointer-events only',c4);
    check(template.includes('button:disabled{opacity:.4;cursor:default}'),'C05 disabled-button CSS exists');
  }
  {
    const focusTest=JSON.parse(run(`(function(){
      const origQS=document.querySelector,origCE=document.createElement,origActive=document.activeElement;
      let focused='';
      const newDlg={innerHTML:'',querySelector:function(sel){return sel==='#cfgThreadsPlus'?{disabled:false,focus:function(){focused='cfgThreadsPlus';}}:null;}};
      const overlay={querySelector:function(sel){return sel==='.dlg'?newDlg:null;}};
      document.querySelector=function(sel){return sel==='.dov[role="dialog"]'?overlay:null;};
      document.createElement=function(){return {innerHTML:'',querySelector:function(sel){return sel==='.dlg'?{innerHTML:'<div id="cfgThreadsPlus"></div>'}:null;}};};
      document.activeElement={id:'cfgThreadsPlus'};
      showEngineConfig=true;engineConfigTab='settings';engineConfigData={name:'Stockfish 19',author:'A'};
      engineSettingsData={autoConfig:false,threads:8,threadsMax:64,hash:128,hashMaxMB:4096,multiPV:2,moveOverhead:30,skillLevel:10,limitStrength:false,elo:2800,ponder:false,showWDL:false};
      renderEngineConfigAndUpdate();
      document.querySelector=origQS;document.createElement=origCE;document.activeElement=origActive;
      return JSON.stringify({focused:focused});
    })()`));
    check(focusTest.focused==='cfgThreadsPlus','C06 renderEngineConfigAndUpdate restores focus to the same control id',focusTest);
    const fnSrc=aiBridge.slice(aiBridge.indexOf('function renderEngineConfigAndUpdate('),aiBridge.indexOf('function _bridgeJsonQuery('));
    check(fnSrc.includes('activeElement')&&fnSrc.includes('focus('),'C06 focus preservation logic is present in the shipped helper');
  }
  {
    const elo=JSON.parse(run(`(function(){
      const _toasts=[];let _renders=0,_focused=0;const _origRender=renderEngineConfigAndUpdate;
      showToast=function(m){_toasts.push(String(m));};renderEngineConfigAndUpdate=function(){_renders++;};
      const origSet=AndroidBridge.setEngineLimitElo;const calls=[];
      AndroidBridge.setEngineLimitElo=function(en,v){calls.push([!!en,v]);return v;};
      engineSettingsData={threads:8,hash:64,moveOverhead:30,multiPV:1,skillLevel:20,elo:2800,limitStrength:true,autoConfig:false};
      function el(v){return {value:String(v),valueAsNumber:Number(v),focus:function(){_focused++;}};}
      // invalid decimal
      _toasts.length=0;const e1=el('2500.9');_commitEloInput(e1);
      const bad={val:engineSettingsData.elo,text:e1.value,toasts:_toasts.slice(),calls:calls.length,focused:_focused};
      // out-of-range integer
      _toasts.length=0;const e2=el('9999');_commitEloInput(e2);
      const high={val:engineSettingsData.elo,text:e2.value,toasts:_toasts.slice(),calls:calls.slice()};
      // empty
      _toasts.length=0;const e3=el('');_commitEloInput(e3);
      const empty={val:engineSettingsData.elo,text:e3.value,toasts:_toasts.slice()};
      // legal
      engineSettingsData.elo=2800;calls.length=0;_toasts.length=0;const e4=el('2500');_commitEloInput(e4);
      const good={val:engineSettingsData.elo,text:e4.value,toasts:_toasts.slice(),calls:calls.slice(),renders:_renders};
      AndroidBridge.setEngineLimitElo=origSet;renderEngineConfigAndUpdate=_origRender;
      return JSON.stringify({bad:bad,high:high,empty:empty,good:good,invalid:T('elo_invalid'),clamped:T('elo_clamped'),fail:T('setting_save_failed')});
    })()`));
    check(elo.bad.val===2800&&elo.bad.text==='2800'&&elo.bad.toasts.includes(elo.invalid)&&elo.bad.calls===0&&elo.bad.focused>=1,
      'C07 Elo 2500.9 is rejected with elo_invalid, restored and focused',elo.bad);
    check(elo.high.val===3190&&elo.high.text==='3190'&&elo.high.toasts.some(t=>t.includes('1320')&&t.includes('3190'))&&elo.high.calls.some(c=>c[0]===true&&c[1]===3190),
      'C07 Elo 9999 clamps to 3190 with elo_clamped toast',elo.high);
    check(elo.empty.val===3190&&elo.empty.text==='3190'&&elo.empty.toasts.includes(elo.invalid),'C07 empty Elo restores current value with elo_invalid',elo.empty);
    check(elo.good.val===2500&&elo.good.text==='2500'&&elo.good.calls.some(c=>c[0]===true&&c[1]===2500)&&elo.good.renders===0,
      'C07 legal Elo is committed through setEngineLimitElo without panel re-render',elo.good);
  }
  {
    const tc=JSON.parse(run(`(function(){
      const _toasts=[];showToast=function(m){_toasts.push(String(m));};
      dlgTimeControl={type:'fischer',baseSec:300,incrementSec:3,delaySec:3};
      function input(el,kind){return _tcFieldHandle(el,kind,false);}
      function commit(kind,el){return _tcFieldHandle(el,kind,true);}
      // 601 clamps to 600
      _toasts.length=0;const b601={value:'601',valueAsNumber:601};input(b601,'base');input(b601,'base');
      const highBase={val:dlgTimeControl.baseSec,text:b601.value,toasts:_toasts.slice(),range:T('time_control_base_range')};
      // base 0 invalid -> commit restores old 300s=5
      dlgTimeControl.baseSec=300;_toasts.length=0;const b0={value:'0',valueAsNumber:0};input(b0,'base');
      const beforeCommit={val:dlgTimeControl.baseSec,invalid:b0._tcInvalid===true||b0.getAttribute&&b0.getAttribute('aria-invalid')==='true'};
      commit('base',b0);
      const zero={before:beforeCommit,val:dlgTimeControl.baseSec,text:b0.value,toasts:_toasts.slice(),invalid:T('time_control_invalid')};
      // empty invalid
      dlgTimeControl.baseSec=300;_toasts.length=0;const be={value:'',valueAsNumber:NaN};input(be,'base');commit('base',be);
      const empty={val:dlgTimeControl.baseSec,text:be.value,toasts:_toasts.slice()};
      // inc bounds
      _toasts.length=0;const iNeg={value:'-1',valueAsNumber:-1};input(iNeg,'inc');commit('inc',iNeg);
      const incNeg={val:dlgTimeControl.incrementSec,text:iNeg.value,toasts:_toasts.slice(),range:T('time_control_inc_range')};
      _toasts.length=0;const iHigh={value:'61',valueAsNumber:61};input(iHigh,'inc');commit('inc',iHigh);
      const incHigh={val:dlgTimeControl.incrementSec,text:iHigh.value,toasts:_toasts.slice()};
      // start validation focus/abort
      dlgTimeControl={type:'fischer',baseSec:300,incrementSec:3,delaySec:3};
      const focused=[];const origGet=document.getElementById,origWith=_withPGNSaveCheck;
      document.getElementById=function(id){return id==='tcBaseInput'?{value:'',valueAsNumber:NaN,focus:function(){focused.push(id);}}:null;};
      _toasts.length=0;const valid=_validateNewGameTimeFields();
      document.getElementById=origGet;
      return JSON.stringify({highBase:highBase,zero:zero,empty:empty,incNeg:incNeg,incHigh:incHigh,
        validate:{valid:valid,toasts:_toasts.slice(),focused:focused,invalid:T('time_control_invalid')}});
    })()`));
    check(tc.highBase.val===36000&&tc.highBase.text==='600'&&tc.highBase.toasts.includes(tc.highBase.range),
      'C08 base 601 clamps to 600 and shows time_control_base_range',tc.highBase);
    check(tc.zero.before.val===300&&tc.zero.before.invalid&&tc.zero.val===300&&tc.zero.text==='5'&&tc.zero.toasts.includes(tc.zero.invalid),
      'C08 base 0 is marked invalid and commit restores the old value with time_control_invalid',tc.zero);
    check(tc.empty.val===300&&tc.empty.text==='5'&&tc.empty.toasts.includes(tc.zero.invalid),
      'C08 empty base field restores the old value and toasts',tc.empty);
    check(tc.incNeg.val===0&&tc.incNeg.text==='0'&&tc.incNeg.toasts.includes(tc.incNeg.range)&&tc.incHigh.val===60&&tc.incHigh.text==='60',
      'C08 inc -1/61 clamp to 0/60 with range toast',{neg:tc.incNeg,high:tc.incHigh});
    check(tc.validate.valid===false&&tc.validate.focused[0]==='tcBaseInput'&&tc.validate.toasts.includes(tc.validate.invalid),
      'C08 start validation aborts, toasts and focuses an invalid time field',tc.validate);
    check(uiGameflow.includes('_validateNewGameTimeFields()'),'C08 startGame calls the pre-start time-field validation');
  }
  {
    const spid=JSON.parse(run(`(function(){
      const _toasts=[];showToast=function(m){_toasts.push(String(m));};
      const origGet=document.getElementById;document.getElementById=function(){return null;};
      dlgChess960SPID=-1;
      function call(v){const el={value:String(v)};_spidHandleInput(el);return el.value;}
      _toasts.length=0;const v960=call('960');const high={val:dlgChess960SPID,text:v960,toasts:_toasts.slice()};
      _toasts.length=0;const vText=call('abc');const txt={val:dlgChess960SPID,text:vText,toasts:_toasts.slice()};
      call('def');const deb={count:_toasts.length};
      _toasts.length=0;const v518=call('518');const ok={val:dlgChess960SPID,text:v518,toasts:_toasts.slice()};
      document.getElementById=origGet;
      return JSON.stringify({high:high,txt:txt,deb:deb,ok:ok,range:T('spid_out_of_range'),invalid:T('spid_invalid')});
    })()`));
    check(spid.high.val===959&&spid.high.text==='959'&&spid.high.toasts.length===1&&spid.high.toasts[0].includes('959'),
      'C09 SPID 960 clamps to 959 with one spid_out_of_range toast',spid.high);
    check(spid.txt.val===-1&&spid.txt.text===''&&spid.txt.toasts.length===1&&spid.txt.toasts[0]===spid.invalid,
      'C09 SPID abc clears the field with spid_invalid toast',spid.txt);
    check(spid.deb.count===1,'C09 repeated invalid SPID input is debounced within the session',spid.deb);
    check(spid.ok.val===518&&spid.ok.text==='518'&&spid.ok.toasts.length===0,'C09 valid SPID 518 updates normally',spid.ok);
  }
  {
    const imp=JSON.parse(run(`(function(){
      const _toasts=[];showToast=function(m){_toasts.push(String(m));};
      const prevGen=_settingsImportGen;
      onSettingsImported({success:true,message:'Imported (1 clamped to safe ranges)',keys:[{key:'engine.threads',applied:16,clamped:true,raw:100}]});
      const modern=_toasts[_toasts.length-1]||'';
      _toasts.length=0;
      let legacyOk=true,legacyMsg='';
      try{
        onSettingsImported({success:true,message:'ok',keys:[{key:'engine.hash',applied:true,clamped:true}]});
        legacyMsg=_toasts[_toasts.length-1]||'';
      }catch(e){legacyOk=false;legacyMsg=String(e);}
      return JSON.stringify({modern:modern,legacyOk:legacyOk,legacy:legacyMsg});
    })()`));
    check(imp.modern.includes('engine.threads')&&imp.modern.includes('100')&&imp.modern.includes('16')&&imp.modern.includes('→'),
      'C10 onSettingsImported renders key raw → applied clamped detail',imp.modern);
    check(imp.legacyOk&&imp.legacy.includes('engine.hash'),'C10 legacy per-key payload without raw still shows the key name',imp);
  }
  {
    check(settingsJava.includes('"threadsMax"')&&settingsJava.includes('"hashMaxMB"')&&settingsJava.includes('EngineConfigHelper.getThreadsCap()')&&settingsJava.includes('EngineConfigHelper.getHashCapMB()'),
      'C11 EngineSettingsHelper exposes threadsMax/hashMaxMB and reuses shared cap helpers');
    check(/static\s+int\s+getThreadsCap\s*\(/.test(cfgJava)&&/static\s+int\s+getHashCapMB\s*\(/.test(cfgJava)&&[
      'setEngineThreads','setEngineHash','setEngineMoveOverhead','setEngineMultiPV','setEngineSkillLevel','setEngineLimitElo'
    ].every(n=>new RegExp('public\\s+int\\s+'+n+'\\s*\\(').test(cfgJava)),
      'C11 EngineConfigHelper has shared caps and int-returning numeric setters');
    check([
      'setEngineThreads','setEngineHash','setEngineMoveOverhead','setEngineMultiPV','setEngineSkillLevel','setEngineLimitElo'
    ].every(n=>new RegExp('public\\s+int\\s+'+n+'\\s*\\(').test(sfJava)),
      'C11 StockfishNative bridge setters return int');
  }

  // ================= D: AI move safety =================
  {
    const d1=JSON.parse(run(`(function(){
      gameState=initState();gameOver=false;reviewMode=false;setupMode=false;playerColor='white';
      const before=JSON.stringify(gameState.board);
      const bad=executeMove({row:6,col:4},{row:3,col:4},null);
      const unchanged=JSON.stringify(gameState.board)===before&&gameState.currentTurn==='white';
      const good=executeMove({row:6,col:4},{row:4,col:4},null);
      return JSON.stringify({bad:bad,unchanged:unchanged,good:good,turn:gameState.currentTurn});
    })()`));
    check(d1.bad===false&&d1.unchanged,'D01 executeMove rejects an illegal target with false and no state change',d1);
    check(d1.good===true&&d1.turn==='black','D01 executeMove returns true and advances turn for a legal move',d1);
  }
  {
    const d2=JSON.parse(run(`(function(){
      const _toasts=[];showToast=function(m){_toasts.push(String(m));};
      const st=setTimeout;
      let retries=0,ponderCalls=0;
      setTimeout=function(fn,ms){if(ms===0){fn();return 1;}return st(fn,ms);};
      const origExec=executeMove,origDo=doAIMove,origPonder=AndroidBridge.startPonder;
      executeMove=function(){return false;};
      doAIMove=function(){retries++;};
      AndroidBridge.startPonder=function(){ponderCalls++;};
      gameState=initState();gameState.currentTurn='black';gameOver=false;reviewMode=false;setupMode=false;playerColor='white';
      _aiMoveRequestId=7;_currentAiRequestId=7;_aiRetryCount=0;isAIThinking=true;_aiBarInfo='';
      const before=JSON.stringify(gameState.board);
      onBestMove('a7a5',7);
      const res={isThinking:isAIThinking,retries:retries,ponderCalls:ponderCalls,unchanged:JSON.stringify(gameState.board)===before};
      // retry cap via existing doAIMove counter owner
      doAIMove=origDo;executeMove=origExec;AndroidBridge.startPonder=origPonder;
      gameState=initState();gameState.currentTurn='black';playerColor='white';gameOver=false;reviewMode=false;setupMode=false;
      _aiRetryCount=3;isAIThinking=false;_aiBarInfo='';_needNewGameForEngine=false;
      const origPlay=playSound;playSound=function(){};
      try{doAIMove();}catch(e){}
      playSound=origPlay;
      res.capToast=_toasts.some(t=>t===T('ai_timeout'));res.capRetry=_aiRetryCount;
      setTimeout=st;
      return JSON.stringify(res);
    })()`));
    check(d2.isThinking===false&&d2.retries===1&&d2.ponderCalls===0&&d2.unchanged,
      'D02 rejected bestmove clears AI state, retries once, never starts ponder',d2);
    check(d2.capToast===true&&d2.capRetry===0,'D02 existing 3-attempt counter still surfaces ai_timeout and resets',d2);
  }
  {
    const d3=JSON.parse(run(`(function(){
      const origBook=queryECOBookMove,origLegal=_bookMoveIsLegal,origExec=executeMove,origEngine=AndroidBridge.engineGo,origReady=AndroidBridge.isEngineReady,origApply=isEcoBookAllowed,origNeed=_needNewGameForEngine;
      let execCalls=0,engineCalls=0;
      isEcoBookAllowed=function(){return true;};
      queryECOBookMove=function(){return {from:{row:6,col:4},to:{row:4,col:4},piece:{type:'pawn',color:'white'}};};
      _bookMoveIsLegal=function(){return true;};
      executeMove=function(){execCalls++;return false;};
      AndroidBridge.isEngineReady=function(){return true;};
      AndroidBridge.engineGo=function(){engineCalls++;};
      _needNewGameForEngine=false;
      gameState=initState();gameState.currentTurn='white';gameOver=false;reviewMode=false;setupMode=false;playerColor='black';isAIThinking=true;
      let threw=false;try{_requestStockfishMove();}catch(e){threw=true;}
      queryECOBookMove=origBook;_bookMoveIsLegal=origLegal;executeMove=origExec;AndroidBridge.engineGo=origEngine;AndroidBridge.isEngineReady=origReady;isEcoBookAllowed=origApply;_needNewGameForEngine=origNeed;
      return JSON.stringify({execCalls:execCalls,engineCalls:engineCalls,threw:threw});
    })()`));
    check(d3.execCalls===1&&d3.engineCalls===1,'D03 rejected ECO book move falls through to the engine search',d3);
  }
  {
    const prep=JSON.parse(run(`(function(){
      const origProbe=probeTablebase,origExec=executeMove,origReq=_requestStockfishMove,origLevel=getDispatchAILevel,origKnown=_isStrengthKnown,origPcx=pieceCountLE7,origSt=setTimeout;
      window.__r181={origProbe:origProbe,origExec:origExec,origReq:origReq,origLevel:origLevel,origKnown:origKnown,origPcx:origPcx,origSt:origSt,fallbacks:0,execs:0};
      setTimeout=function(fn,ms){if(ms===0){fn();return 1;}return origSt(fn,ms);};
      gameState=initState();gameState.currentTurn='black';gameOver=false;reviewMode=false;setupMode=false;playerColor='white';isAIThinking=false;_aiRetryCount=0;
      getDispatchAILevel=function(){return 7;};_isStrengthKnown=function(){return true;};pieceCountLE7=function(){return true;};
      probeTablebase=function(){return Promise.resolve({category:'win',moves:[{uci:'a7a5',category:'loss',dtz:0}]});};
      executeMove=function(){window.__r181.execs++;return false;};
      _requestStockfishMove=function(){window.__r181.fallbacks++;};
      setTbRetryCount(0);doAIMove();
      return JSON.stringify({started:isAIThinking});
    })()`));
    await new Promise(r=>setTimeout(r,40));
    const d4=JSON.parse(run(`(function(){
      const r=window.__r181;
      const out={fallbacks:r.fallbacks,execs:r.execs,tbLoading:(typeof _tbLoading==='boolean')?_tbLoading:null,bar:_aiBarInfo};
      probeTablebase=r.origProbe;executeMove=r.origExec;_requestStockfishMove=r.origReq;getDispatchAILevel=r.origLevel;_isStrengthKnown=r.origKnown;pieceCountLE7=r.origPcx;setTimeout=r.origSt;if(typeof _aiSafetyTimerId!=='undefined'&&_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
      return JSON.stringify(out);
    })()`));
    check(prep.started===true&&d4.execs===1&&d4.fallbacks===1&&d4.tbLoading===false&&d4.bar==='',
      'D04 rejected tablebase move clears loading state and falls back to engine search',{prep,d4});
  }
  {
    const d5=JSON.parse(run(`(function(){
      if(typeof _pickBestTablebaseMove!=='function')return JSON.stringify({missing:true});
      function pick(m){const r=_pickBestTablebaseMove(m);return r?r.uci:null;}
      return JSON.stringify({
        win:pick({category:'win',moves:[{uci:'loss1',category:'loss',dtz:-5},{uci:'loss12',category:'loss',dtz:-12},{uci:'win10',category:'win',dtz:-10},{uci:'draw1',category:'draw',dtz:0}]}),
        loss:pick({category:'loss',moves:[{uci:'w8',category:'win',dtz:8},{uci:'w14',category:'win',dtz:14},{uci:'w11',category:'win',dtz:11}]}),
        draw:pick({category:'draw',moves:[{uci:'l1',category:'loss',dtz:1},{uci:'d1',category:'draw',dtz:0},{uci:'d2',category:'draw',dtz:0}]}),
        cursed:pick({category:'cursed win',moves:[{uci:'cw',category:'cursed win',dtz:-5},{uci:'bl',category:'blessed loss',dtz:3},{uci:'dr',category:'draw',dtz:0}]}),
        missingDtz:pick({category:'win',moves:[{uci:'first',category:'loss'},{uci:'second',category:'loss'}]}),
        missingCat:pick({category:'draw',moves:[{uci:'m1'},{uci:'m2'}]}),
        empty:pick({moves:[]}),
        nul:_pickBestTablebaseMove(null)===null,
        obj:_pickBestTablebaseMove({})===null
      });
    })()`));
    check(!d5.missing&&d5.win==='loss1'&&d5.loss==='w14'&&d5.draw==='d1'&&d5.cursed==='bl'&&d5.missingDtz==='first'&&d5.missingCat===null&&d5.empty===null&&d5.nul&&d5.obj,
      'D05 _pickBestTablebaseMove keeps top-level WDL, maps child perspective, and never chooses outside the required bucket',d5);
  }

  // ================= E: Java robustness =================
  {
    const tSaf=threadsDaemonized(safJava),tStats=threadsDaemonized(statsJava);
    check(tSaf.n>=3&&tSaf.ok&&tStats.n>=2&&tStats.ok,
      'E01 all SafPickerHelper/StatsActivity worker threads set daemon before start()',{saf:tSaf,stats:tStats});
  }
  {
    const ctor=sliceMethod(safJava,'public SafPickerHelper(');
    check(ctor.length>0&&!ctor.includes('releaseStalePersistedWriteGrants()'),
      'E02 SafPickerHelper constructor no longer performs stale-grant IPC',{ctor:ctor.slice(0,260)});
    check(/AtomicBoolean\s+\w+\s*=\s*new AtomicBoolean\(false\)/.test(safJava)&&safJava.includes('compareAndSet(false, true)')&&(safJava.match(/maybeReleaseStaleWriteGrants\(\)/g)||[]).length>=2,
      'E02 stale-grant sweep is deferred once to a background entry via AtomicBoolean');
  }
  {
    const batch=sliceMethod(pgnJava,'public int deleteBatch(');
    check(batch.length>0&&(batch.match(/synchronized\s*\(CACHE_LOCK\)/g)||[]).length===1&&!batch.includes('delete(name)')&&(batch.match(/Log\.i\(/g)||[]).length<=1,
      'E03 deleteBatch uses one CACHE_LOCK block, no nested delete(name), at most one summary log',batch.slice(0,400));
  }

  console.log('round181-fix-contract: passed='+passed+' total='+(passed+failed));
  if(failed>0)process.exitCode=1;
}
function iuSlice(a,b){return uiInter.slice(a===undefined?0:a,b===undefined?uiInter.length:b);}
function orThrow(ok,label,detail){check(!!ok,label,detail);}

main().catch(function(e){console.error('round181 suite crashed:',e);process.exitCode=1;});
