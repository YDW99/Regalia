#!/usr/bin/env node
// Copyright (C) 2026 Regalia
//
// AI-GEN: AI assisted
// This code was AI-assisted and has been reviewed for AGPL v3 compliance.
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

/* v1.2.4 round-182 accessibility-contrast switch contracts.
 * Locks the product-approved F3 follow-up: a visible high-contrast switch on
 * both chess.html and stats.html, persisted via localStorage + SharedPreferences,
 * synchronized across pages, and reflected in documentElement.dataset.a11yContrast. */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const H=require('./bundle-harness.js');
const ROOT=H.root;
const KEY='Regalia_a11y_contrast';
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function extractBlock(src,marker){
  const i=src.indexOf(marker);
  if(i<0)return '';
  const start=src.indexOf('{',i);
  if(start<0)return '';
  let depth=0,inStr=null,inLine=false,inBlock=false,esc=false;
  for(let p=start;p<src.length;p++){
    const ch=src[p],nx=src[p+1];
    if(inLine){if(ch==='\n')inLine=false;continue;}
    if(inBlock){if(ch==='*'&&nx==='/'){inBlock=false;p++;}continue;}
    if(inStr){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch===inStr)inStr=null;continue;}
    if(ch==='/'&&nx==='/'){inLine=true;p++;continue;}
    if(ch==='/'&&nx==='*'){inBlock=true;p++;continue;}
    if(ch==='\''||ch==='"'||ch==='`'){inStr=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'){depth--;if(depth===0)return src.slice(i,p+1);}
  }
  return '';
}
function extractFunction(src,name){
  return extractBlock(src,'function '+name+'(');
}
function sandboxWith(pre){
  const sb=H.makeSandbox();
  if(pre&&pre.storage)for(const k of Object.keys(pre.storage))sb.localStorage.setItem(k,pre.storage[k]);
  if(pre&&pre.bridge)Object.assign(sb.AndroidBridge,pre.bridge);
  return sb;
}
function loadWith(pre){
  const sb=sandboxWith(pre);
  H.loadProductionBundle(sb);
  return sb;
}
function run(sb,code){return H.run(sb,code);}

const bundleHtml=fs.readFileSync(H.BUNDLE,'utf8');
const statsHtml=read('src/main/assets/stats.html');
const gameLogic=read('src/main/assets/chess.src/game-logic.js');
const uiJs=read('src/main/assets/chess.src/ui.js');
const uiInter=read('src/main/assets/chess.src/ui-interactions.js');
const template=read('src/main/assets/chess.src/index.html.tpl');
const statsJava=read('src/main/java/com/Regalia/StatsActivity.java');
const mainJava=read('src/main/java/com/Regalia/MainActivity.java');
const sfJava=read('src/main/java/com/Regalia/StockfishNative.java');

// ================= A: main page (chess.html / chess.src) =================
check(gameLogic.includes("'contrast':{zh:'高对比度',en:'High contrast'}")&&
      gameLogic.includes("'contrast_on':")&&gameLogic.includes("'contrast_off':")&&
      gameLogic.includes("'contrast_state_on':")&&gameLogic.includes("'contrast_state_off':"),
  'A01 chess.src i18n defines bilingual contrast labels and state/toast text');
check(template.includes('html[data-a11y-contrast="off"]')&&template.includes('html[data-theme="light"][data-a11y-contrast="off"]'),
  'A02 main page keeps the round-180 contrast-off CSS fallback blocks');
{
  const sb=loadWith();
  const init=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})"));
  check(init.on===true&&init.attr==='on','A03 fresh load defaults high contrast ON and mirrors dataset.a11yContrast="on"',init);
  const h=run(sb,"_buildRenderHTML(_computeRenderState()).h");
  const m=/<button[^>]*id="btnContrast"[^>]*>/.exec(h);
  const tag=m?m[0]:'';
  check(!!m&&/role="switch"/.test(tag)&&/aria-checked="true"/.test(tag)&&/aria-label="高对比度"/.test(tag)&&/onclick="toggleA11yContrast\(\)"/.test(tag),
    'A04 header top actions expose a visible role=switch button #btnContrast',tag);
  const btnHtml=m?h.slice(m.index,h.indexOf('</button>',m.index)):'';
  check(btnHtml.includes('高对比度')&&btnHtml.includes('(开)'),
    'A05 contrast switch has a visible localized text label and state text');
  // v1.2.4 round-186 (UI-1): ◒ icon, moved left of the language button inside
  // .hdr-top-actions, same hdr-btn-lg sizing class, absent from .hdr-tools.
  const inner=run(sb,"_a11yContrastBtnInner()");
  check(inner.includes('◒')&&!inner.includes('◐')&&!inner.includes('font-size'),
    'A25 main contrast button inner uses ◒ at button font size (no ◐ / no oversized inline span)',inner);
  const topWrap=/<div class="hdr-top-actions">([\s\S]*?)<\/div>/.exec(h);
  const wrapHtml=topWrap?topWrap[1]:'';
  const iC=wrapHtml.indexOf('id="btnContrast"'),iL=wrapHtml.indexOf('onclick="toggleLang()"');
  const toolsStart=h.indexOf('<div class="hdr-tools"');
  const toolsHtml=toolsStart>=0?h.slice(toolsStart,h.indexOf('</header>')):'';
  check(!!topWrap&&iC>=0&&iL>iC&&!/id="btnContrast"/.test(toolsHtml),
    'A26 #btnContrast is inside .hdr-top-actions immediately left of toggleLang() and not in .hdr-tools',{iC,iL});
  check(/class="hdr-btn-lg"/.test(tag)&&!/class="btn"/.test(tag)&&/white-space:nowrap/.test(tag),
    'A27 #btnContrast shares the language button hdr-btn-lg class and stays nowrap',tag);
  check(bundleHtml.includes('◒')&&!bundleHtml.includes('◐')&&statsHtml.includes('◒')&&!statsHtml.includes('◐'),
    'A28 main bundle and stats.html both use ◒ with no remaining ◐ glyph');
  const en=run(sb,"(function(){const pv=_lang;_lang='en';const out=_buildRenderHTML(_computeRenderState()).h;_lang=pv;return out;})()");
  const enBlock=/<div class="hdr-top-actions">([\s\S]*?)<\/div>/.exec(en);
  check(!!enBlock&&enBlock[1].includes('◒')&&enBlock[1].includes('High contrast')&&/\((On|Off)\)/.test(enBlock[1])
    &&enBlock[1].indexOf('id="btnContrast"')<enBlock[1].indexOf('onclick="toggleLang()"'),
    'A29 English render keeps ◒ High contrast (On/Off) left of the language button',enBlock?enBlock[1]:'');
}
{
  const syncCalls=[];
  const sb=loadWith({bridge:{persistentSetSync:function(k,v){syncCalls.push([k,v]);return true;}}});
  const hasToggle=run(sb,"typeof toggleA11yContrast==='function'");
  check(hasToggle===true,'A06 toggleA11yContrast is defined in the production bundle');
  if(hasToggle){
    run(sb,"HapticManager.fire=function(){};showToast=function(){};toggleA11yContrast()");
    const off=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,ls:localStorage.getItem('"+KEY+"'),store:(typeof Store!=='undefined'&&Store.getState?Store.getState().a11yContrastOn:null)})"));
    check(off.on===false&&off.attr==='off','A07 toggling off updates runtime state and documentElement.dataset.a11yContrast="off"',off);
    check(off.ls==='off','A08 toggling off persists localStorage["'+KEY+'"]="off"',off.ls);
    check(syncCalls.length===1&&syncCalls[0][0]===KEY&&syncCalls[0][1]==='off','A09 toggling off writes SharedPreferences via persistentSetSync',syncCalls);
    check(off.store===false,'A10 Store state a11yContrastOn follows the toggle',off.store);
    const h=run(sb,"_buildRenderHTML(_computeRenderState()).h");
    check(/<button[^>]*id="btnContrast"[^>]*aria-checked="false"/.test(h),'A11 rendered switch aria-checked becomes false after toggling off');
    run(sb,"toggleA11yContrast()");
    const on=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,ls:localStorage.getItem('"+KEY+"')})"));
    check(on.on===true&&on.attr==='on'&&on.ls==='on','A12 toggling back on restores on/state/localStorage',on);
    check(syncCalls.length===2&&syncCalls[1][1]==='on','A13 toggling back on persists "on" via persistentSetSync',syncCalls);
  }else{
    for(const l of ['A07 toggling off updates runtime state and documentElement.dataset.a11yContrast="off"','A08 toggling off persists localStorage','A09 toggling off writes SharedPreferences via persistentSetSync','A10 Store state a11yContrastOn follows the toggle','A11 rendered switch aria-checked becomes false after toggling off','A12 toggling back on restores on/state/localStorage','A13 toggling back on persists "on" via persistentSetSync'])check(false,l,'missing helper');
  }
}
{
  const sb=loadWith({storage:{[KEY]:'off'}});
  const r=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})"));
  check(r.on===false&&r.attr==='off','A14 startup reads localStorage "off" and applies dataset.a11yContrast="off"',r);
  const h=run(sb,"_buildRenderHTML(_computeRenderState()).h");
  check(/<button[^>]*id="btnContrast"[^>]*aria-checked="false"/.test(h),'A15 startup OFF renders switch aria-checked=false');
}
{
  const sb=loadWith({bridge:{persistentGet:function(k){return k===KEY?'off':null;}}});
  const r=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,ls:localStorage.getItem('"+KEY+"')})"));
  check(r.on===false&&r.attr==='off'&&r.ls==='off','A16 startup falls back to SharedPreferences when localStorage is empty and rehydrates it',r);
}
{
  const sb=loadWith({storage:{[KEY]:'on'},bridge:{persistentGet:function(k){return k===KEY?'off':null;}}});
  const r=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})"));
  check(r.on===false&&r.attr==='off','A17 SharedPreferences value wins over a stale localStorage value on startup',r);
}
{
  let persisted='off';
  const sb=loadWith({bridge:{persistentGet:function(k){return k===KEY?persisted:null;}}});
  const hasSync=run(sb,"typeof _syncA11yContrastFromStore==='function'");
  check(hasSync===true,'A18 _syncA11yContrastFromStore is defined for resume/storage synchronization');
  if(hasSync){
    run(sb,"_syncA11yContrastFromStore()");
    const off=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})"));
    check(off.on===false&&off.attr==='off','A19 _syncA11yContrastFromStore adopts an external OFF change',off);
    persisted='on';
    run(sb,"_syncA11yContrastFromStore()");
    const on=JSON.parse(run(sb,"JSON.stringify({on:a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})"));
    check(on.on===true&&on.attr==='on','A20 _syncA11yContrastFromStore adopts an external ON change',on);
  }else{
    check(false,'A19 _syncA11yContrastFromStore adopts an external OFF change');
    check(false,'A20 _syncA11yContrastFromStore adopts an external ON change');
  }
}
check(bundleHtml.includes("addEventListener('visibilitychange'")&&bundleHtml.includes("addEventListener('storage'")&&bundleHtml.includes('_syncA11yContrastFromStore'),
  'A21 bundle installs visibilitychange/storage sync listeners');
check(mainJava.includes('onResume()')&&mainJava.includes('_syncA11yContrastFromStore'),'A22 MainActivity.onResume asks the page to resync the persisted contrast preference');
check(bundleHtml.includes('data-a11y-contrast')&&bundleHtml.includes(".dataset.a11yContrast")&&template.includes('html[data-a11y-contrast="off"]'),'A23 main bundle references dataset.a11yContrast runtime attribute');
check(/function\s+toggleA11yContrast\s*\(/.test(uiInter)&&/id="btnContrast"/.test(uiJs),'A24 source modules contain the toggle handler and header switch');

// ================= B: stats.html =================
check(statsHtml.includes('html[data-a11y-contrast="off"]')&&statsHtml.includes('html[data-theme="light"][data-a11y-contrast="off"]'),
  'B01 stats.html keeps the round-180 contrast-off CSS fallback blocks');
check(/function\s+_a11yContrastBtnInner\(\)\{[\s\S]*?◒[\s\S]*?\}/.test(statsHtml)&&!statsHtml.includes('◐'),
  'B01b stats.html contrast helper renders ◒ and the old ◐ glyph is gone');
{
  const hdr=statsHtml.slice(statsHtml.indexOf('<header class="hdr">'),statsHtml.indexOf('</header>'));
  const m=/<button[^>]*id="btnContrast"[^>]*>/.exec(hdr);
  const tag=m?m[0]:'';
  check(!!m&&/role="switch"/.test(tag)&&/aria-checked="true"/.test(tag)&&/onclick="toggleA11yContrast\(\)"/.test(tag),
    'B02 stats header exposes a visible role=switch button #btnContrast',tag);
  check(statsHtml.includes("'contrast':{zh:'高对比度',en:'High contrast'}")&&
        statsHtml.includes("'contrast_state_on':")&&statsHtml.includes("'contrast_state_off':"),
    'B03 stats i18n defines contrast label and state strings');
}
{
  const names=['_normalizeA11yContrastValue','_readA11yContrastPreference','_applyA11yContrast','_persistA11yContrastPreference','_refreshA11yContrastButton','_a11yContrastBtnInner','_syncA11yContrastFromStore','toggleA11yContrast'];
  const code='const A11Y_CONTRAST_STORAGE_KEY="'+KEY+'";\n'+names.map(n=>extractFunction(statsHtml,n)).filter(Boolean).join('\n');
  const missing=names.filter(n=>!extractFunction(statsHtml,n));
  check(missing.length===0,'B04 stats.html defines all contrast switch helpers',missing);
  function makeStatsCtx(opts,codeToRun){
    const o=opts||{};
    const store=Object.assign({},o.storage||{});
    const calls=[];
    const children=[];
    const button={attrs:{},innerHTML:'',setAttribute(k,v){this.attrs[k]=String(v);},getAttribute(k){return this.attrs[k]||null;}};
    function removeChild(el){const i=children.indexOf(el);if(i>=0)children.splice(i,1);}
    const ctx={
      _lang:o.lang||'zh',_a11yContrastOn:true,
      localStorage:{getItem(k){return Object.prototype.hasOwnProperty.call(store,k)?store[k]:null;},setItem(k,v){store[k]=String(v);},removeItem(k){delete store[k];}},
      AndroidBridge:o.bridge,
      document:{
        documentElement:{dataset:{}},
        getElementById(id){
          if(id==='btnContrast')return button;
          for(const el of children)if(el.id===id)return el;
          return null;
        },
        createElement(tag){
          const el={tagName:tag,id:'',attrs:{},style:{},textContent:'',removed:false,
            setAttribute(k,v){this.attrs[k]=String(v);},
            remove(){this.removed=true;removeChild(el);}};
          return el;
        },
        body:{appendChild(el){children.push(el);return el;}}
      },
      T(k){
        const t={contrast:'高对比度',contrast_state_on:'开',contrast_state_off:'关',
                 contrast_on:{zh:'高对比度已开启',en:'High contrast on'},
                 contrast_off:{zh:'高对比度已关闭',en:'High contrast off'}};
        const v=t[k];
        if(v==null)return k;
        if(typeof v==='string')return v;
        return v[ctx._lang]||v.zh;
      },
      HapticManager:{fire(){}},showToast(){},
      setTimeout(fn,ms){ctx._lastTimerMs=ms;return 1;},
      clearTimeout(){},
      _store:store,_calls:calls,_button:button,_children:children
    };
    vm.createContext(ctx);
    vm.runInContext(codeToRun||code,ctx);
    return ctx;
  }
  if(missing.length===0){
    const c1=makeStatsCtx({});
    const d=JSON.parse(vm.runInContext("_syncA11yContrastFromStore();JSON.stringify({on:_a11yContrastOn,attr:document.documentElement.dataset.a11yContrast})",c1));
    check(d.on===true&&d.attr==='on','B05 stats defaults high contrast ON and applies dataset.a11yContrast="on"',d);
    vm.runInContext("_applyA11yContrast(false)",c1);
    const off=JSON.parse(vm.runInContext("JSON.stringify({on:_a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,aria:_button.getAttribute('aria-checked'),html:_button.innerHTML})",c1));
    check(off.on===false&&off.attr==='off'&&off.aria==='false','B06 stats _applyA11yContrast(false) syncs dataset and switch aria-checked',off);
    check(/高对比度/.test(off.html)&&/关/.test(off.html),'B07 stats switch keeps visible label and OFF state text',off.html);

    const bridgeCalls=[];
    const c2=makeStatsCtx({bridge:{getA11yContrastPref(){return null;},setA11yContrastPref(v){bridgeCalls.push(v);return true;}}});
    vm.runInContext("toggleA11yContrast()",c2);
    const t2=JSON.parse(vm.runInContext("JSON.stringify({on:_a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,ls:_store['"+KEY+"']})",c2));
    check(t2.on===false&&t2.attr==='off'&&t2.ls==='off','B08 stats toggle off updates dataset and localStorage',t2);
    check(bridgeCalls.length===1&&bridgeCalls[0]==='off','B09 stats toggle off persists via AndroidBridge.setA11yContrastPref',bridgeCalls);
    vm.runInContext("toggleA11yContrast()",c2);
    const t3=JSON.parse(vm.runInContext("JSON.stringify({on:_a11yContrastOn,attr:document.documentElement.dataset.a11yContrast,ls:_store['"+KEY+"']})",c2));
    check(t3.on===true&&t3.attr==='on'&&t3.ls==='on'&&bridgeCalls[1]==='on','B10 stats toggle back on syncs dataset/localStorage/bridge',{t3,bridgeCalls});

    const c3=makeStatsCtx({storage:{[KEY]:'on'},bridge:{getA11yContrastPref(){return 'off';},setA11yContrastPref(){return true;}}});
    const b3=JSON.parse(vm.runInContext("JSON.stringify({pref:_readA11yContrastPreference(),ls:_store['"+KEY+"']})",c3));
    check(b3.pref===false&&b3.ls==='off','B11 stats prefers SharedPreferences over stale localStorage and rehydrates localStorage',b3);
    const c4=makeStatsCtx({storage:{[KEY]:'off'}});
    check(vm.runInContext("_readA11yContrastPreference()",c4)===false,'B12 stats falls back to localStorage "off" when AndroidBridge is absent');
    const c5=makeStatsCtx({storage:{[KEY]:'bogus'}});
    check(vm.runInContext("_readA11yContrastPreference()",c5)===true,'B13 stats ignores invalid persisted values and defaults ON');

    // v1.2.4 round-185 contrast Toast behavior (real _showStatsToast on a stub DOM)
    const toastCode='let _statsToastTimer=0;\n'+code+'\n'+extractFunction(statsHtml,'_showStatsToast');
    const c6=makeStatsCtx({},toastCode);
    vm.runInContext("toggleA11yContrast()",c6);
    const t6=JSON.parse(vm.runInContext("JSON.stringify({n:_children.length,id:_children[0]&&_children[0].id,text:_children[0]&&_children[0].textContent,role:_children[0]&&_children[0].attrs.role})",c6));
    check(t6.n===1&&t6.id==='_statsToast'&&t6.text==='高对比度已关闭'&&t6.role==='status',
      'B16 stats toggle-off shows a single bilingual status Toast',t6);
    vm.runInContext("var __oldBanner=_children[0];toggleA11yContrast()",c6);
    const t7=JSON.parse(vm.runInContext("JSON.stringify({n:_children.length,replaced:_children.length===1&&_children[0]!==__oldBanner,text:_children[0]&&_children[0].textContent})",c6));
    check(t7.n===1&&t7.replaced&&t7.text==='高对比度已开启',
      'B17 a second stats toggle replaces the previous Toast instead of stacking',t7);
    vm.runInContext("_lang='en';toggleA11yContrast()",c6);
    const t8=JSON.parse(vm.runInContext("JSON.stringify({n:_children.length,text:_children[0]&&_children[0].textContent})",c6));
    check(t8.n===1&&t8.text==='High contrast off',
      'B18 stats contrast Toast follows the active English locale',t8);
  }else{
    for(const l of ['B05 stats defaults high contrast ON and applies dataset.a11yContrast="on"','B06 stats _applyA11yContrast(false) syncs dataset and switch aria-checked','B07 stats switch keeps visible label and OFF state text','B08 stats toggle off updates dataset and localStorage','B09 stats toggle off persists via AndroidBridge.setA11yContrastPref','B10 stats toggle back on syncs dataset/localStorage/bridge','B11 stats prefers SharedPreferences over stale localStorage and rehydrates localStorage','B12 stats falls back to localStorage "off" when AndroidBridge is absent','B13 stats ignores invalid persisted values and defaults ON','B16 stats toggle-off shows a single bilingual status Toast','B17 a second stats toggle replaces the previous Toast instead of stacking','B18 stats contrast Toast follows the active English locale'])check(false,l,'missing helpers');
  }
}
check(statsHtml.includes("addEventListener('visibilitychange'")&&statsHtml.includes('_syncA11yContrastFromStore'),'B14 stats page installs visibilitychange sync');
check(/function\s+_updateButtonText\(\)[\s\S]*?btnContrast/.test(statsHtml),'B15 stats _updateButtonText localizes the contrast switch on language change');

// ================= C: Java persistence bridge =================
{
  const gi=statsJava.indexOf('getA11yContrastPref');
  const si=statsJava.indexOf('setA11yContrastPref');
  check(gi>0&&si>0&&/@JavascriptInterface\s+public\s+String\s+getA11yContrastPref\s*\(/.test(statsJava)&&/@JavascriptInterface\s+public\s+boolean\s+setA11yContrastPref\s*\(\s*String\s+value\s*\)/.test(statsJava),
    'C01 StatsActivity exposes @JavascriptInterface get/setA11yContrastPref');
  const getBlock=extractBlock(statsJava,'public String getA11yContrastPref(');
  const setBlock=extractBlock(statsJava,'public boolean setA11yContrastPref(');
  check(getBlock.includes('"RegaliaEngine"')&&getBlock.includes('"kv_Regalia_a11y_contrast"')&&getBlock.includes('getString'),
    'C02 StatsActivity reads kv_Regalia_a11y_contrast from RegaliaEngine SharedPreferences');
  check(setBlock.includes('"RegaliaEngine"')&&setBlock.includes('"kv_Regalia_a11y_contrast"')&&setBlock.includes('.commit()')&&setBlock.includes('"on"')&&setBlock.includes('"off"'),
    'C03 StatsActivity validates on/off and commits kv_Regalia_a11y_contrast synchronously');
  check(sfJava.includes('private static final String KV_PREFIX = "kv_";')&&sfJava.includes('String key')&&sfJava.includes('persistentSetSync'),
    'C04 StockfishNative KV prefix matches the StatsActivity preference key');
  const statsSrc=read('src/main/assets/stats.html');
  const readFn=extractFunction(statsSrc,'_readA11yContrastPreference');
  const persistFn=extractFunction(statsSrc,'_persistA11yContrastPreference');
  check(readFn.includes('getA11yContrastPref')&&persistFn.includes('setA11yContrastPref')&&persistFn.includes('localStorage.setItem'),
    'C05 stats JS bridges the same key through get/setA11yContrastPref and localStorage');
}

console.log('round182-a11y-contrast: passed='+passed+' total='+(passed+failed));
if(failed)process.exitCode=1;