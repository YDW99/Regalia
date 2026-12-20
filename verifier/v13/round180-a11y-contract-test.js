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

/* v1.2.4 round-180 accessibility contracts (static/behavioral, no browser).
 * Locks the WCAG 2.1 AA repair against the real built bundle, stats.html,
 * Java sources and AndroidManifest.xml. Chromium/axe evidence is produced
 * separately by round180-a11y-chromium.py. */
'use strict';

// v1.2.4 round-185 (round-185): scan for the first
// inline <script> block without a backtracking HTML-parsing regexp.
function _extractFirstInlineScript(html){
  const source=String(html||'');
  const lower=source.toLowerCase();
  let cursor=0;
  while(cursor<lower.length){
    const open=lower.indexOf('<script',cursor);
    if(open<0)return null;
    const boundary=lower.charAt(open+7);
    if(boundary && !' \t\r\n\f>/'.includes(boundary)){cursor=open+7;continue;}
    const tagEnd=lower.indexOf('>',open+7);
    if(tagEnd<0)return null;
    const attrs=lower.slice(open+7,tagEnd).replace(/\s+/g,'');
    if(attrs.includes('src=')){cursor=tagEnd+1;continue;}
    const close=lower.indexOf('</script',tagEnd+1);
    if(close<0)return null;
    const closeEnd=lower.indexOf('>',close+8);
    if(closeEnd<0)return null;
    return source.slice(tagEnd+1,close);
  }
  return null;
}
const fs=require('fs'),path=require('path');
const H=require('./bundle-harness.js');
const ROOT=H.root;
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function lum(hex){
  const m=/^#?([0-9a-f]{6})$/i.exec(String(hex||'').trim());
  if(!m)return NaN;
  const n=parseInt(m[1],16);
  const ch=[(n>>16)&255,(n>>8)&255,n&255].map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);});
  return 0.2126*ch[0]+0.7152*ch[1]+0.0722*ch[2];
}
function ratio(a,b){const l1=lum(a),l2=lum(b);if(isNaN(l1)||isNaN(l2))return 0;const hi=Math.max(l1,l2),lo=Math.min(l1,l2);return (hi+0.05)/(lo+0.05);}
function divDelta(html){return (html.match(/<div\b/g)||[]).length-(html.match(/<\/div>/g)||[]).length;}

const loaded=H.loadProductionBundle();
const sb=loaded.sandbox;
const run=code=>H.run(sb,code);
for(const n of loaded.notes)H.note&&H.note(n);
const bundleHtml=fs.readFileSync(H.BUNDLE,'utf8');
const statsHtml=read('src/main/assets/stats.html');
const mainJava=read('src/main/java/com/Regalia/MainActivity.java');
const statsJava=read('src/main/java/com/Regalia/StatsActivity.java');
const manifest=read('src/main/AndroidManifest.xml');

// ================= A: chess.src =================
// A01 grid/row/gridcell structure and balanced markup
{
  const r=JSON.parse(run(`(function(){const g=_renderBoardGrid('',false,null);return JSON.stringify({rows:(g.match(/role="row"/g)||[]).length,cells:(g.match(/role="gridcell"/g)||[]).length,grid:/role="grid"[^>]*aria-label="[^"]+"/.test(g)});})()`));
  check(r.rows===8&&r.cells===64&&r.grid,'A01 board grid has 8 role=row wrappers and 64 gridcells',r);
  const gd=run("(function(){const g=_renderBoardGrid('',false,null);return (g.match(/<div\\b/g)||[]).length-(g.match(/<\\/div>/g)||[]).length;})()");
  check(gd===2,'A01 _renderBoardGrid leaves exactly the flex row and .bwrap open',gd);
  const spo=JSON.parse(run("(function(){setupMode=true;const h=_renderBoardGrid('',false,null)+_renderSetupPanel('');setupMode=false;return JSON.stringify({d:(h.match(/<div\\b/g)||[]).length-(h.match(/<\\/div>/g)||[]).length,pos:h.indexOf('class=\"setup-panel\"')>h.indexOf('id=\"board-grid\"')});})()"));
  check(spo.d===2&&spo.pos,'A01 setup panel renders inside .bwrap after the board grid',spo);
  const play=run("_buildRenderHTML(_computeRenderState()).h");
  check(divDelta(play)===0,'A01 play-mode full render has balanced div tags',{delta:divDelta(play)});
  const setupBal=run("(function(){setupMode=true;const h=_buildRenderHTML(_computeRenderState()).h;setupMode=false;return (h.match(/<div\\b/g)||[]).length-(h.match(/<\\/div>/g)||[]).length;})()");
  check(setupBal===0,'A01 setup-mode full render has balanced div tags',{delta:setupBal});
  const revBal=run("(function(){reviewMode=true;reviewStates=[{state:initState()}];reviewStep=0;const h=_buildRenderHTML(_computeRenderState()).h;reviewMode=false;return (h.match(/<div\\b/g)||[]).length-(h.match(/<\\/div>/g)||[]).length;})()");
  check(revBal===0,'A01 review-mode full render has balanced div tags',{delta:revBal});
  const sbBal=run("(function(){showNewGameDialog=true;const h=_buildRenderHTML(_computeRenderState()).h;showNewGameDialog=false;return [(h.match(/<div\\b/g)||[]).length-(h.match(/<\\/div>/g)||[]).length,(h.match(/role=\"dialog\"/g)||[]).length];})()");
  check(sbBal[0]===0&&sbBal[1]>=1,'A01 new-game dialog render has balanced div tags',sbBal);
}
// A02 cell labels, roving tab stop, aria-selected
{
  const r=JSON.parse(run(`(function(){const g=_renderBoardGrid('',false,null);const cells=g.match(/<div class="sq[^"]*"[^>]*role="gridcell"[^>]*>/g)||[];const labels=cells.map(c=>{const m=/aria-label="([^"]+)"/.exec(c);return m?m[1]:'';});return JSON.stringify({n:cells.length,named:labels.filter(x=>/[a-h][1-8]/.test(x)).length,tab0:(g.match(/tabindex="0"/g)||[]).length,sel:(g.match(/aria-selected=/g)||[]).length,inert:/<span class="lbl"[^>]*aria-hidden="true"/.test(g)&&/<span class="pc [^"]+"[^>]*aria-hidden="true"/.test(g)});})()`));
  check(r.n===64&&r.named===64,'A02 all 64 squares carry a spoken aria-label with file+rank',r);
  check(r.tab0===1,'A02 the board exposes exactly one roving tabindex=0 cell',r);
  check(r.sel===64,'A02 every gridcell carries aria-selected',r);
  check(r.inert===true,'A02 board coordinate labels and piece glyphs are aria-hidden',r);
  const revTab0=run("(function(){reviewMode=true;reviewStates=[{state:initState()}];reviewStep=0;const h=_buildRenderHTML(_computeRenderState()).h;reviewMode=false;const m=h.slice(h.indexOf('<div class=\"bwrap\">'),h.indexOf('<div class=\"card\">'));return (m.match(/tabindex=\"0\"/g)||[]).length;})()");
  check(revTab0===0,'A02 covered main board has no tabindex=0 while in review mode',{revTab0});
}
// A03 landmarks
{
  const h=run("_buildRenderHTML(_computeRenderState()).h");
  check((h.match(/<header\b/g)||[]).length===1&&(h.match(/<main\b/g)||[]).length===1,'A03 page has exactly one header and one main landmark');
  check(h.indexOf('class="skip-link"')<h.indexOf('<header')&&h.indexOf('class="skip-link"')>=0,'A03 skip link is the first child of #app');
  check((h.match(/class="skip-link"/g)||[]).length===1,'B06 skip link is emitted exactly once');
  const skipRv=run("(function(){reviewMode=true;reviewStates=[{state:initState()}];reviewStep=0;const h=_buildRenderHTML(_computeRenderState()).h;reviewMode=false;return (h.match(/class=\"skip-link\"/g)||[]).length;})()");
  check(skipRv===0,'B06 skip link is not emitted while review mode is active',{skipRv});
  const tail=h.slice(h.indexOf('</main>'));
  check(h.indexOf('</main>')>h.indexOf('class="panel"'),'A03 the side panel is inside the single main landmark');
  const rv=JSON.parse(run(`(function(){reviewMode=true;reviewStates=[{state:initState()}];reviewStep=0;const h=_buildRenderHTML(_computeRenderState()).h;reviewMode=false;return JSON.stringify({dlg:/<div class="review-overlay" role="dialog" aria-modal="true" aria-labelledby="rvTitle"/.test(h),inert:/<header class="hdr"[^>]*inert aria-hidden="true"/.test(h)&&/<main class="main" inert aria-hidden="true"/.test(h)});})()`));
  check(rv.dlg===true,'A03 review overlay is a labelled modal dialog',rv);
  check(rv.inert===true,'A03 header and main are inert+aria-hidden while review overlay is open',rv);
}
// A04 labelled form controls
{
  const h=run("(function(){showNewGameDialog=true;const h=_renderDialogs('');showNewGameDialog=false;return h;})()");
  check(/<select id="timeControlType" aria-label="[^"]+"/.test(h),'A04 #timeControlType select has an aria-label');
  check(/<select id="ecoFamily" aria-label="[^"]+"/.test(h),'A04 #ecoFamily select has an aria-label');
  const setupSrc=String(run("_askSetupGameStart"));
  const m=/<select id="setupStartType"[^>]*>/.exec(setupSrc);
  check(!!m&&!/aria-label=/.test(m[0]),'A04 #setupStartType is labelled by <label for> and NOT by aria-label',m&&m[0]);
  const inputs=run(`(function(){const old=JSON.parse(JSON.stringify(dlgTimeControl));const found=[];for(const tp of ['fischer','bronstein']){dlgTimeControl.type=tp;showNewGameDialog=true;const d=_renderDialogs('');showNewGameDialog=false;const m=d.match(/<input type="number"[^>]*>/g)||[];m.forEach(x=>found.push(x));}dlgTimeControl.type=old.type;return found;})()`);
  check(inputs.length>=3&&inputs.every(i=>/aria-label="[^"]+"/.test(i)&&/inputmode="numeric"/.test(i)&&/autocomplete="off"/.test(i)),'A04 new-game time-control numeric inputs are labelled',inputs);
}
// A05 live regions
{
  const r=JSON.parse(run(`(function(){
    const cap=[];const orig=document.createElement;const origBody=document.body.appendChild;
    document.createElement=function(tag){const el={tag:tag,attrs:{},style:{},setAttribute:function(k,v){this.attrs[k]=v;},getAttribute:function(k){return this.attrs[k]||null;},remove(){},appendChild(){},querySelector(){return null;},querySelectorAll(){return [];},innerHTML:'',textContent:''};cap.push(el);return el;};
    document.body.appendChild=function(){};
    showToast('hello',5);
    document.getElementById=function(){return null;};
    _showLoadingOverlay();
    document.createElement=orig;document.body.appendChild=origBody;
    return JSON.stringify(cap.map(e=>({tag:e.tag,attrs:e.attrs})));
  })()`));
  const toast=r.find(x=>x.attrs.role==='status'&&x.attrs['aria-live']==='polite'&&x.tag==='div');
  check(!!toast,'A05 showToast creates a role=status aria-live=polite node',r);
  const loading=r.find(x=>x.tag==='div'&&x.attrs.tabindex==='-1'&&x.attrs.role==='status');
  check(!!loading&&!!loading.attrs['aria-label'],'A05 loading overlay exposes role=status, aria-label and tabindex=-1',r);
}
// A06 switches & toggles
{
  const h=run("(function(){showNewGameDialog=true;const h=_renderDialogs('');showNewGameDialog=false;return h;})()");
  const toggles=h.match(/<div class="toggle"[^>]*>/g)||[];
  check(toggles.length>=2&&toggles.every(t=>/role="switch"/.test(t)&&/tabindex="0"/.test(t)&&/aria-checked="(true|false)"/.test(t)&&/aria-label="[^"]+"/.test(t)),'A06 every New-Game toggle is a keyboard-focusable ARIA switch',toggles);
  for(const k of ['toggle:newgame_chess960','toggle:newgame_book','toggle:engine_auto','toggle:engine_ponder','toggle:engine_wdl','toggle:engine_limitelo','toggle:review_chart','toggle:review_variations','toggle:side_variations']){
    check(bundleHtml.includes('data-a11y-key="'+k+'"'),'A06 toggle key present: '+k);
  }
  const cfg=run("(function(){const _tab=engineConfigTab,_set=engineSettingsData;engineConfigTab='settings';engineSettingsData={autoConfig:false,ponder:false,showWDL:false,limitStrength:false};showEngineConfig=true;const s=renderEngineConfig();showEngineConfig=false;engineConfigTab=_tab;engineSettingsData=_set;return s;})()");
  const et=(cfg.match(/<div class="toggle"[^>]*>/g)||[]);
  check(et.length>=4&&et.every(t=>/role="switch"/.test(t)&&/aria-checked=/.test(t)),'A06 engine-config toggles are ARIA switches',{n:et.length,snippet:cfg.slice(0,80)});
}
// A07 move list + variations
{
  const empty=run("(function(){moveRecords=[];return _renderSidePanel('',null,null,null);})()");
  check(/class="mlist" role="group"/.test(empty)&&!/class="mlist"[^>]*tabindex="0"/.test(empty),'A07 empty move history is role=group with no tab stop');
  const r=JSON.parse(run(`(function(){moveRecords=[{notation:'e4'},{notation:'e5'},{notation:'Nf3'}];const h=_renderSidePanel('',null,null,null);const m=h.match(/class="mlist"[^>]*>/);const opts=h.match(/class="m[wb]"[^>]*>/g)||[];return JSON.stringify({listbox:m?/role="listbox"/.test(m[0]):false,opts:opts.length,tab0:opts.filter(o=>/tabindex="0"/.test(o)).length,named:opts.every(o=>/role="option"/.test(o)&&/aria-selected="(true|false)"/.test(o)&&/data-a11y-key="move:/.test(o))&&opts.filter(o=>/aria-selected="true"/.test(o)).length===1});})()`));
  check(r.listbox&&r.opts===3&&r.tab0===1&&r.named,'A07 move history is a listbox of roving role=option moves',r);
  check(/class="mvar"[^>]*role="option"|role="option"[^>]*class="mvar"/.test(bundleHtml),'A07 variation moves carry role=option');
}
// A08 king glyphs and inline styles
{
  const kw=run("_KING_W_HTML"),kb=run("_KING_B_HTML");
  check(/aria-hidden="true"/.test(kw)&&/aria-hidden="true"/.test(kb),'A08 header king glyphs are aria-hidden');
  check(/--king-w-color/.test(kw)&&/--king-b-color/.test(kb),'A08 header king glyphs use theme colour variables',{kw,kb});
  const styleHits=(bundleHtml.match(/style="[^"]*aria-[a-z-]+=/g)||[]);
  check(styleHits.length===0,'A08 no aria-* attribute is accidentally emitted inside an inline style attribute',styleHits.slice(0,3));
}

// ================= B: focus / keyboard =================
// B01 focus keys + Escape dispatch
{
  const r=JSON.parse(run(`(function(){const a=_a11yKeyOf({id:'btnImport'});const b=_a11yKeyOf({getAttribute:function(k){return k==='data-a11y-key'?'toggle:engine_wdl':null;}});return JSON.stringify({a:a,b:b,hasSave:typeof _saveFocus,hasRestore:typeof _restoreFocus,hasArm:typeof _a11yArmRenderedDialogs});})()`));
  check(r.a==='id:btnImport'&&r.b==='k:toggle:engine_wdl','B01 _a11yKeyOf encodes id: and k: focus keys stably',r);
  const kd=run("String(_a11yKeydown)");
  check(/e\.key==='Escape'\|\|e\.key==='Esc'/.test(kd)&&/handleBackPress\(\)/.test(kd)&&/aria-modal/.test(kd),'B01 Escape on a rendered dialog dispatches handleBackPress()');
  check(bundleHtml.includes("addEventListener('keydown',_a11yKeydown)"),'B01 global keydown listener is installed');
}
// B02 Tab wrap in rendered dialogs
{
  check(typeof run("_a11yTabWrap")==='function'&&typeof run("_a11yTopDialog")==='function','B02 _a11yTabWrap / _a11yTopDialog are exported helpers');
  const arm=run("String(renderInternal)");
  check(arm.includes('_a11yArmRenderedDialogs()'),'B02 renderInternal arms initial focus inside rendered dialogs');
  const src=run("String(_a11yTabWrap)");
  check(/shiftKey/.test(src)&&/preventDefault/.test(src)&&/focus\(/.test(src),'B02 _a11yTabWrap wraps Tab/Shift+Tab inside the top dialog');
  // behavioral: wrap with fake dialog
  const wrap=JSON.parse(run(`(function(){
    const focused=[];const mk=function(k){return {focus:function(){focused.push(k);},disabled:false,tabIndex:0,getAttribute:function(){return null;}};};const first=mk('first'),last=mk('last');
    const box={contains:function(x){return x===first||x===last;},querySelector:function(){return null;},querySelectorAll:function(){return [first,last];},focus:function(){focused.push('box');}};
    const dlg={querySelector:function(sel){return sel==='.dlg'?box:null;},getAttribute:function(){return 'false';}};
    const orig=document.activeElement;const origQ=document.querySelectorAll;
    document.querySelectorAll=function(){return [dlg];};
    let prevented=0;const ev={key:'Tab',shiftKey:false,defaultPrevented:false,preventDefault:function(){prevented++;}};
    Object.defineProperty(box,'_items',{value:[first,last],writable:true});
    // activeElement is body => should jump to first
    const ok=_a11yTabWrap(ev);
    document.querySelectorAll=origQ;
    return JSON.stringify({ok,focused,prevented,hadOk:ok});
  })()`));
  check(wrap.ok&&wrap.prevented===1,'B02 _a11yTabWrap wraps when focus is outside the dialog',wrap);
  const wrap6=JSON.parse(run(`(function(){
    const made=function(k){return {focus:function(){made.focused.push(k);},disabled:false,tabIndex:0,getAttribute:function(){return null;}};};
    made.focused=[];const first=made('first'),middle=made('middle'),last=made('last');
    const box={contains:function(x){return x===first||x===middle||x===last;},querySelector:function(){return null;},querySelectorAll:function(){return [first,middle,last];},focus:function(){made.focused.push('box');}};
    const dlg={querySelector:function(sel){return sel==='.dlg'?box:null;},getAttribute:function(){return 'false';}};
    const desc=Object.getOwnPropertyDescriptor(document,'activeElement');let cur=document.body;
    try{Object.defineProperty(document,'activeElement',{configurable:true,get:function(){return cur;}});}catch(_e){}
    const invoke=function(shift,active){
      cur=active;made.focused.length=0;let prevented=0;
      const ev={key:'Tab',shiftKey:shift,defaultPrevented:false,preventDefault:function(){prevented++;}};
      const ok=_a11yTabWrap(ev,dlg);
      return {ok:!!ok,prevented:prevented,focused:made.focused.slice()};
    };
    const res={
      tabOutside:invoke(false,document.body),
      tabLast:invoke(false,last),
      tabMiddle:invoke(false,middle),
      shiftFirst:invoke(true,first),
      shiftOutside:invoke(true,document.body),
      shiftMiddle:invoke(true,middle)
    };
    try{if(desc)Object.defineProperty(document,'activeElement',desc);}catch(_e){}
    return JSON.stringify(res);
  })()`));
  check(wrap6.tabOutside.ok&&wrap6.tabOutside.focused[0]==='first'&&wrap6.tabLast.ok&&wrap6.tabLast.focused[0]==='first'&&!wrap6.tabMiddle.ok&&wrap6.shiftFirst.ok&&wrap6.shiftFirst.focused[0]==='last'&&wrap6.shiftOutside.ok&&wrap6.shiftOutside.focused[0]==='last'&&!wrap6.shiftMiddle.ok,'B02 _a11yTabWrap six-group Tab/Shift+Tab behavior',wrap6);
  const topSrc=run("String(_a11yTopDialog)");
  check(!/for\(let i=list\.length-1;i>=0;i--\)\{\s*const el=list\[i\];\s*if\(el&&el\.getAttribute&&el\.getAttribute\('aria-hidden'\)!=='true'\)return el;/.test(topSrc)&&/_appModalStates/.test(topSrc),'B02 _a11yTopDialog skips overlays owned by _appModalStates',topSrc.slice(0,300));
}
// B03 focus restore
{
  const r=JSON.parse(run(`(function(){
    const focused=[];const el={focus:function(){focused.push(1);}};
    const orig=document.getElementById;document.getElementById=function(id){return id==='target1'?el:null;};
    const ok=_restoreFocus('id:target1');
    document.getElementById=orig;
    return JSON.stringify({ok:ok,focused:focused.length});
  })()`));
  check(r.ok===true&&r.focused===1,'B03 _restoreFocus refocuses a rebuilt control by id: key',r);
  const s=run("String(renderInternal)");
  check(/const _a11yFocus=_saveFocus\(\)/.test(s)&&/_restoreFocus\(_a11yFocus\)/.test(s),'B03 renderInternal saves focus before innerHTML and restores after');
}
// B04 board keyboard model (black perspective flip)
{
  const r=JSON.parse(run(`(function(){
    function mk(rr,cc){return {rr:rr,cc:cc,attrs:{'data-r':String(rr),'data-c':String(cc),'tabindex':'-1'},setAttribute:function(k,v){this.attrs[k]=v;},getAttribute:function(k){return this.attrs[k];},focus:function(){this.focused=true;}};}
    const sqs=[];for(let vr=0;vr<8;vr++)for(let vc=0;vc<8;vc++)sqs.push(mk(7-vr,7-vc)); // rendered in flipped (black) visual order
    const grid={querySelectorAll:function(){return sqs;}};
    const orig=document.getElementById;document.getElementById=function(id){return id==='board-grid'?grid:null;};
    const prevColor=playerColor,prevFlip=boardFlipped;
    playerColor='black';boardFlipped=false;
    const d4=sqs.find(function(s){return s.rr===4&&s.cc===3;});
    const ok1=_a11yBoardKey(d4,{key:'ArrowUp'});
    const upFocus=sqs.filter(s=>s.attrs.tabindex==='0').map(s=>[s.rr,s.cc]);
    // ArrowRight from d4
    sqs.forEach(s=>s.attrs.tabindex='-1');
    const ok2=_a11yBoardKey(d4,{key:'ArrowRight'});
    const rtFocus=sqs.filter(s=>s.attrs.tabindex==='0').map(s=>[s.rr,s.cc]);
    playerColor=prevColor;boardFlipped=prevFlip;document.getElementById=orig;
    return JSON.stringify({ok1,ok2,upFocus,rtFocus});
  })()`));
  check(r.ok1&&r.upFocus.length===1&&r.upFocus[0][0]===5&&r.upFocus[0][1]===3,'B04 black orientation: ArrowUp from d4 moves focus to d3',r);
  check(r.ok2&&r.rtFocus.length===1&&r.rtFocus[0][0]===4&&r.rtFocus[0][1]===2,'B04 black orientation: ArrowRight from d4 moves focus to c4',r);
}
// B04 pure _a11yStep: 4 orientations x 6 keys = 24 combinations
const expByFlip={
 false:{ArrowUp:{vr:3,vc:3},ArrowDown:{vr:5,vc:3},ArrowLeft:{vr:4,vc:2},ArrowRight:{vr:4,vc:4},Home:{vr:4,vc:0},End:{vr:4,vc:7}},
 true:{ArrowUp:{vr:5,vc:3},ArrowDown:{vr:3,vc:3},ArrowLeft:{vr:4,vc:4},ArrowRight:{vr:4,vc:2},Home:{vr:4,vc:7},End:{vr:4,vc:0}}
};
for(const playerColor of ['white','black']){
  for(const boardFlipped of [false,true]){
    const flip=(playerColor==='black')!==boardFlipped;
    for(const key of ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End']){
      const got=JSON.parse(run(`JSON.stringify(_a11yStep(4,3,${JSON.stringify(key)},${flip}))`));
      const want=expByFlip[flip][key];
      check(got&&got.vr===want.vr&&got.vc===want.vc,'B04 _a11yStep '+playerColor+'/'+boardFlipped+' '+key,got);
    }
  }
}
check(run("_a11yStep(7,0,'ArrowDown',false)")===null&&run("_a11yStep(0,0,'ArrowUp',false)")===null,'B04 _a11yStep returns null at board edges');
{
  const o=JSON.parse(run("(function(){const q=document.querySelector;document.querySelector=function(sel){return sel.indexOf('data-r')>=0?{fakeCell:true}:null;};const el=_a11yResolveKey('cell:4,3');document.querySelector=q;return JSON.stringify({key:_a11yKeyOf({className:'sq',getAttribute:function(n){return n==='data-r'?'4':n==='data-c'?'3':null;}}),found:!!(el&&el.fakeCell)});})()"));
  check(o.key==='cell:4,3'&&o.found===true,'B03 cell: focus keys round-trip through _a11yKeyOf/_a11yResolveKey',o);
}
// B05 review focus + trap
{
  check(typeof run("_a11yReviewFocus")==='function','B05 review focus helper exists');
  const s=run("String(_a11yReviewTrap)");
  check(/Tab/.test(s)&&/_a11yTabWrap/.test(s),'B05 review overlay reuses the shared Tab trap');
  const r=run(`(function(){reviewMode=true;reviewStates=[{state:initState()}];reviewStep=0;const h=_buildRenderHTML(_computeRenderState()).h;reviewMode=false;return /id="rvTitle"/.test(h)&&/aria-labelledby="rvTitle"/.test(h);})()`);
  check(r===true,'B05 review overlay is labelled by #rvTitle (aria-dialog-name)');
}
// B06 rendered dialog initial focus
{
  const r=JSON.parse(run(`(function(){
    const focused=[];const btn={focus:function(){focused.push('btn');},disabled:false,getAttribute:function(){return null;},tabIndex:0};
    const box={querySelectorAll:function(){return [btn];},hasAttribute:function(){return true;},setAttribute:function(){},focus:function(){focused.push('box');},querySelector:function(){return null;}};
    const dlg={querySelector:function(sel){return sel==='.dlg'?box:null;},contains:function(){return false;},getAttribute:function(){return 'false';}};
    const origAll=document.querySelectorAll;const origActive=Object.getOwnPropertyDescriptor(document,'activeElement');
    document.querySelectorAll=function(){return [dlg];};
    let active=document.body;Object.defineProperty(document,'activeElement',{configurable:true,get:function(){return active;}});
    const ok=_a11yArmRenderedDialogs();
    document.querySelectorAll=origAll;
    if(origActive)Object.defineProperty(document,'activeElement',origActive);
    return JSON.stringify({ok:ok,focused:focused});
  })()`));
  check(r.ok===true&&r.focused[0]==='btn','B06 _a11yArmRenderedDialogs focuses the first control in a rendered dialog',r);
}

// ================= C: contrast tokens =================
{
  function token(blockRe,name){const m=new RegExp(blockRe+'[^}]*--'+name+':(#[0-9a-fA-F]{6})').exec(bundleHtml);return m?m[1]:null;}
  const darkMuted=token(':root\\{color-scheme:dark light;','muted');
  const darkBg=token(':root\\{color-scheme:dark light;','bg');
  const darkCard=token(':root\\{color-scheme:dark light;','card');
  const lightMuted=token('html\\[data-theme="light"\\]\\{','muted');
  const lightBg=token('html\\[data-theme="light"\\]\\{','bg');
  const lightCard=token('html\\[data-theme="light"\\]\\{','card');
  const lightPlaceholder=token('html\\[data-theme="light"\\]\\{','placeholder');
  const btnG=token(':root\\{color-scheme:dark light;','btn-g-bg');
  check(darkMuted&&ratio(darkMuted,darkBg)>=4.5,'C11 dark --muted on --bg >= 4.5:1',{darkMuted,darkBg,r:ratio(darkMuted,darkBg)});
  check(darkMuted&&ratio(darkMuted,darkCard)>=4.5,'C11 dark --muted on --card >= 4.5:1',{darkMuted,darkCard,r:ratio(darkMuted,darkCard)});
  check(!lightMuted||ratio(lightMuted,lightBg)>=4.5,'C11 light --muted on --bg >= 4.5:1',{lightMuted,lightBg,r:ratio(lightMuted,lightBg)});
  check(!lightMuted||ratio(lightMuted,lightCard)>=4.5,'C11 light --muted on --card >= 4.5:1',{lightMuted,lightCard,r:ratio(lightMuted,lightCard)});
  check(!lightPlaceholder||ratio(lightPlaceholder,lightBg)>=4.5,'C11 light --placeholder on --bg >= 4.5:1',{lightPlaceholder,lightBg,r:ratio(lightPlaceholder,lightBg)});
  check(btnG&&ratio('#ffffff',btnG)>=4.5,'C11 white on --btn-g-bg >= 4.5:1',{btnG,r:ratio('#ffffff',btnG)});
  const focus=bundleHtml.includes(':focus-visible');
  check(focus&&bundleHtml.includes('.sq:focus-visible')&&bundleHtml.includes('.skip-link:focus'),'C11/B07 focus-visible + skip-link styles are shipped');
}

// ================= D: stats.html =================
{
  check(/<html lang="zh-CN">/.test(statsHtml),'D01 stats html starts with lang="zh-CN"');
  const sc=_extractFirstInlineScript(statsHtml);
  check(sc.includes("document.documentElement.lang=(_lang==='zh'?'zh-CN':'en')"),'D01 stats script synchronises document.documentElement.lang');
  check(/<header class="hdr">/.test(statsHtml)&&/<\/header>\s*<div class="content"/.test(statsHtml),'D01 stats header is a real <header> landmark');
  check((statsHtml.match(/<button\b/g)||[]).length===(statsHtml.match(/<button type="button"/g)||[]).length,'D02 all static stats buttons are type="button"',{buttons:(statsHtml.match(/<button\b/g)||[]).length,typed:(statsHtml.match(/<button type="button"/g)||[]).length});
  check(sc.includes('id="main" tabindex="-1"')&&/innerHTML='<main id="main" tabindex="-1">'\+h\+'<\/main>'/.test(sc),'D01 stats render wraps #content in <main id="main" tabindex="-1">');
  check(/role="listbox" aria-label="'\+_escFEN\(T\('pgn_text'\)\)\+'"/.test(sc),'D03 stats PGN display is a labelled listbox');
  check(sc.includes(`data-move-idx="'+_vKey+'"`)&&sc.includes(`data-move-idx="'+_mKey+'"`)&&sc.includes(`aria-selected="'+(_vSel?'true':'false')+'"`),'D03 stats move/variation options carry unique keys and aria-selected');
  check(!/prompt\s*\(/.test(sc)&&sc.includes('function _showStatsPasteDialog'),'D05 stats no longer calls prompt(); in-page paste dialog used');
  check((sc.match(/openDialog\(overlay\)/g)||[]).length>=4,'D04 all four stats dialogs call openDialog',{n:(sc.match(/openDialog\(overlay\)/g)||[]).length});
  const d=statsHtml;
  check(/--muted:#b99a6e/.test(d)&&/--comment:#8fb3e6/.test(d)&&/--variation:#a9a9b8/.test(d),'D06 stats dark tokens raised to AA values');
  check(/html\[data-theme="light"\]\{[^}]*--muted:#2e2e38[^}]*--accent:#3a3a42[^}]*--accent2:#143a5c[^}]*--comment:#1c456b/.test(d),'D07 stats light tokens raised to AA values');
  check(d.includes('.stat-item .value.white{color:var(--val-white)}')&&d.includes('--fen-bg:'),'D08 stats statistic values and FEN panel use theme tokens');
  check(d.includes('--pgn-piece:#8a8aa0')&&d.includes('--pgn-piece:#5c5c74')&&d.includes('color:var(--pgn-piece)'),'D09 stats PGN piece symbols use a dedicated token');
  check(/const lit=86-intensity\*10;/.test(sc)&&/class="heat-cell"/.test(sc)&&/--heat-fg:#1a0a0a/.test(d),'D09 stats heatmap uses bright tiles with dark inherited text');
  check(/role="img" aria-label="'\+_escFEN\(_boardLbl\)\+'"/.test(sc)&&/role="img" aria-label="'\+_escFEN\(_evalLbl\)\+'"/.test(sc)&&/role="img" aria-label="'\+_escFEN\(_matLbl\)\+'"/.test(sc)&&/role="img" aria-label="'\+_escFEN\(_timeLbl\)\+'"/.test(sc),'D10 stats board and three charts have role=img + aria-label');
  check((sc.match(/aria-label="'\+T\('nav_(first|prev|next|last)_aria'\)\+'"/g)||[]).length===4,'D10 stats four nav buttons carry aria-label');
  check(sc.includes("banner.setAttribute('role','status')")&&sc.includes("banner.setAttribute('aria-live','polite')"),'D10 stats toasts are polite status regions');
  check(/if\(document\.querySelector\('\.dov\[role="dialog"\]'\)\)return;/.test(sc)&&/closest\('button,a,\[role="option"\],\[role="button"\]'\)/.test(sc),'D10 Backspace is ignored while a dialog is open or focus is on a control/move');
  check(sc.includes("e.key==='Escape'")&&sc.includes("if(e.key==='Tab')")&&sc.includes('_statsFocusables(dlg)'),'D04 stats dialog Esc close + Tab trap are wired');
  check(/const _statsA11yMoveKey|function _statsA11yMoveKey/.test(sc)&&sc.includes("if(e.key==='Enter'||e.key===' ')")&&sc.includes("e.key==='ArrowDown'"),'D03 stats move options support Enter/Space and arrow roving');
}

// ================= E: Java + Manifest =================
{
  check(mainJava.includes('private static final int BACK_FALLBACK_MS = 800;'),'E06 MainActivity BACK_FALLBACK_MS is 800ms');
  check(statsJava.includes('private static final int BACK_FALLBACK_MS = 800;')&&statsJava.includes('}, BACK_FALLBACK_MS);')&&!statsJava.includes('}, 250);'),'E06 StatsActivity shares the 800ms BACK fallback constant');
  check(mainJava.includes('setTextZoom(Math.round(100 *')&&statsJava.includes('setTextZoom(Math.round(100 *'),'E01 both Activities apply system fontScale to WebView textZoom');
  check(mainJava.includes('if (newConfig.fontScale != _lastFontScale)')&&statsJava.includes('if (newConfig.fontScale != _lastFontScale)'),'E01 both Activities handle fontScale in onConfigurationChanged');
  check(mainJava.includes('setAccessibilityPaneTitle')&&mainJava.includes('"Chess board"')&&statsJava.includes('"Statistics"'),'E05 both Activities set a localised accessibility pane title');
  check(mainJava.includes('Button retryBtn')&&mainJava.includes('recreate()')&&mainJava.includes('layout.addView(retryBtn)'),'E06 fallback page includes a retry Button');
  const m=manifest;
  const actCfg=(m.match(/android:configChanges="[^"]*fontScale[^"]*"/g)||[]).length;
  const activities=(m.match(/<activity\b/g)||[]).length;
  check(actCfg===activities&&activities>=2,'E01 every activity configChanges includes fontScale',{actCfg,activities});
  check(/<activity\s+android:name="com\.Regalia\.StatsActivity"[\s\S]*?android:resizeableActivity="true"/.test(m),'E01 StatsActivity declares resizeableActivity="true"');
}

// ================= G: no preview artefacts =================
{
  check(!bundleHtml.includes('_PREVIEW_PGN')&&!/preview-only/i.test(bundleHtml),'G bundle contains no preview-only PGN fixture');
  check(!statsHtml.includes('_PREVIEW_PGN')&&!/a11y prototype preview-only/i.test(statsHtml),'G stats.html contains no preview-only PGN fixture');
}

// ================= G: documentation/live manifest (source-level) =================
{
  const lm=read('verifier/LIVE-MANIFEST.md');
  check(lm.includes('verifier/v13/round180-a11y-contract-test.js'),'G LIVE-MANIFEST classifies round180-a11y-contract-test.js');
  check(fs.existsSync(path.join(ROOT,'docs/wiki/Accessibility.md')),'G docs/wiki/Accessibility.md exists');
  const side=read('docs/wiki/_Sidebar.md');
  check(side.includes('Accessibility'),'G wiki sidebar links Accessibility');
}

console.log('round180-a11y-contract: passed='+passed+' total='+(passed+failed));
if(failed>0)process.exitCode=1;
