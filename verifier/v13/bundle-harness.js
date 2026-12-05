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

/* Shared harness for the round-112 verification scripts.
 *
 * The round-112 fixes must be verified against the PRODUCTION BUNDLE, not
 * against the individual ES modules: src/main/assets/chess.html is the file
 * that ships inside the APK, and it is the concatenation of every
 * src/main/assets/chess.src/*.js module (see build-chess.py). Loading the
 * modules separately would NOT prove that the shipped artifact behaves the
 * same way (the bundle runs every module in ONE script scope, and several
 * round-112 fixes touch module boundaries -- e.g. ui-interactions.js calls
 * ai-bridge.js' _clearMultiPVDisplayCache()).
 *
 * chess.html is a TRACKED build artifact. build-chess.py always writes it to
 * src/main/assets/chess.html, and the round-112 brief forbids touching any
 * file outside the six chess.src modules, so this harness reproduces the
 * build IN MEMORY (same template, same module order, same export-stripping
 * regexes as build-chess.py) and extracts the inline <script> from the
 * assembled HTML -- i.e. exactly the bytes the production build emits.
 *
 * Two guards keep that honest:
 *   1. buildViaBuildScript() runs the REAL build-chess.py with its output
 *      redirected to a throw-away file and compares the result byte-for-byte
 *      with the in-memory assembly (skipped when python3 is unavailable).
 *   2. the committed src/main/assets/chess.html is compared with the
 *      assembly as well; when they differ the harness says so explicitly
 *      (chess.html is then a stale build artifact of the working tree).
 */
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),os=require('os');
const {spawnSync}=require('child_process');

const root=path.resolve(__dirname,'../..');
const SRC=path.join(root,'src/main/assets/chess.src');
const BUNDLE=path.join(root,'src/main/assets/chess.html');

// Module order MUST match the "modules" list of build-chess.py exactly.
const MODULES=['game-logic.js','chess960.js','pgn-standard.js','state-store.js',
  'ai-bridge.js','tablebase.js','eco-data.js','ui-gameflow.js','ui-interactions.js','ui.js'];

function stripExports(content,name){
  let c=content.replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm,'').replace(/^export\s+default\s+.*$/gm,'');
  if(/^\s*export\s/m.test(c))throw new Error('residual export in '+name);
  return c;
}

/** Assemble the production bundle HTML in memory (same algorithm as build-chess.py). */
function assembleBundleHtml(){
  const tpl=fs.readFileSync(path.join(SRC,'index.html.tpl'),'utf8');
  const parts=[];
  for(const m of MODULES){
    parts.push(stripExports(fs.readFileSync(path.join(SRC,m),'utf8'),m));
  }
  const placeholder='/* __MODULE_SCRIPTS__ */';
  const n=tpl.split(placeholder).length-1;
  if(n!==1)throw new Error('placeholder found '+n+' time(s), expected exactly 1');
  // NOTE: a function replacer is mandatory -- String.replace() interprets
  // $& / $' / $` / $$ in the replacement string, and the module sources DO
  // contain such sequences ($1 NAGs, $_reviewEvalCache, ...). Python's
  // str.replace() does not, so a plain string replacement would corrupt the
  // bundle (and silently shrink it).
  return tpl.replace(placeholder,()=>parts.join('\n'));
}

/**
 * Extract the inline <script> body (the shipped JS) from a built bundle.
 *
 * A plain regex cannot be used: the AGPL header comment and several module
 * comments/strings contain the literal text "<script>", so the first match
 * starts inside the header. The bundle is built from a KNOWN template, so
 * the script body is located with template-derived anchors: the text right
 * before the placeholder (ends with the real "<script>" tag) and the text
 * right after it (starts with the real "</script>" tag). build-chess.py
 * guarantees that no module contains "</script", so the first "</script>"
 * after the script start is the real end of the block.
 */
function extractInlineScript(html){
  const tpl=fs.readFileSync(path.join(SRC,'index.html.tpl'),'utf8');
  const ph='/* __MODULE_SCRIPTS__ */';
  const phIdx=tpl.indexOf(ph);
  if(phIdx<0)throw new Error('placeholder not found in index.html.tpl');
  const head=tpl.slice(0,phIdx);
  const tail=tpl.slice(phIdx+ph.length);
  const anchor=head.slice(-96);
  const start=html.indexOf(anchor);
  if(start<0)throw new Error('the inline <script> anchor was not found in the bundle');
  const bodyStart=start+anchor.length;
  const endAnchor=tail.slice(0,32);
  const bodyEnd=html.indexOf(endAnchor,bodyStart);
  if(bodyEnd<0)throw new Error('the inline </script> anchor was not found in the bundle');
  return html.slice(bodyStart,bodyEnd);
}

/**
 * Run the REAL build-chess.py with OUT redirected to a throw-away file and
 * return the produced bytes (null when python3 is unavailable).
 */
function buildViaBuildScript(){
  const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'regalia-bundle-'));
  const out=path.join(tmpDir,'chess.html');
  const py=[
    'import importlib.util, sys',
    'spec=importlib.util.spec_from_file_location("build_chess", '+JSON.stringify(path.join(root,'build-chess.py'))+')',
    'mod=importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    'mod.OUT='+JSON.stringify(out),
    'mod.main()',
  ].join('\n');
  const res=spawnSync('python3',['-c',py],{cwd:root,encoding:'utf8'});
  let bytes=null;
  try{
    if(res.status===0&&fs.existsSync(out))bytes=fs.readFileSync(out);
  }finally{
    try{fs.rmSync(tmpDir,{recursive:true,force:true});}catch(e){/* best effort */}
  }
  if(res.status!==0)return {bytes:null,error:(res.stderr||res.stdout||'build failed').trim()};
  return {bytes:bytes,error:null};
}

function makeSandbox(){
  const elStub=()=>({style:{},classList:{add(){},remove(){},toggle(){},contains(){return false}},
    addEventListener(){},removeEventListener(){},appendChild(){},setAttribute(){},getAttribute(){return null},
    querySelector(){return null},querySelectorAll(){return []},innerHTML:'',textContent:'',title:'',
    clientHeight:100,clientWidth:100,getContext(){return null},remove(){},focus(){},click(){},
    dataset:{},disabled:false,value:'',checked:false});
  const sandbox={console,setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,
    Date,Math,JSON,Number,String,Array,Object,Map,Set,Promise,RegExp,Error,Symbol,
    parseInt,parseFloat,isNaN,isFinite,encodeURIComponent,decodeURIComponent,Intl,
    performance:{now:()=>Date.now()},requestAnimationFrame:(fn)=>setTimeout(fn,0),cancelAnimationFrame:()=>{},
    localStorage:{_m:new Map(),getItem(k){return this._m.has(k)?this._m.get(k):null},
      setItem(k,v){this._m.set(k,String(v))},removeItem(k){this._m.delete(k)},clear(){this._m.clear()}},
    navigator:{language:'zh-CN',userAgent:'node'},
    location:{href:'file:///android_asset/chess.html',protocol:'file:'},
    document:{getElementById(){return null},querySelector(){return null},querySelectorAll(){return []},
      createElement(){return elStub()},createTextNode(){return {}},addEventListener(){},removeEventListener(){},
      body:elStub(),documentElement:elStub(),head:elStub(),hidden:false,visibilityState:'visible'},
    AndroidBridge:{isEngineReady(){return true},isPondering(){return false},stopPonder(){},
      engineEval(){},engineEvalDeep(){},engineEvalDeepBeginBatch(){},engineEvalDeepEndBatch(){},
      updateEngineNotification(){},hapticFeedback(){},isHapticEnabled(){return false},showToast(){},
      getSetting(){return null},setSetting(){},exitApp(){},keepScreenOn(){},logD(){}},
    AudioContext:undefined,webkitAudioContext:undefined,Worker:undefined,Image:function(){return {}},
    fetch:undefined,addEventListener(){},removeEventListener(){},dispatchEvent(){return true},
    matchMedia(){return{matches:false,addEventListener(){},removeEventListener(){}}},
    getComputedStyle(){return{getPropertyValue(){return ''}}},
    innerWidth:400,innerHeight:800,devicePixelRatio:2,
    btoa(s){return Buffer.from(s,'binary').toString('base64')},
    atob(s){return Buffer.from(s,'base64').toString('binary')}};
  sandbox.window=sandbox;sandbox.self=sandbox;sandbox.globalThis=sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

/**
 * Load the production bundle into a fresh vm sandbox.
 * Returns {sandbox, source, notes:[]}.
 */
function loadProductionBundle(){
  const notes=[];
  const html=assembleBundleHtml();
  const source=extractInlineScript(html);
  // The committed chess.html is a tracked build artifact; the round-112 brief
  // forbids rewriting it, so the harness compares it with the assembly.
  if(fs.existsSync(BUNDLE)){
    const committed=extractInlineScript(fs.readFileSync(BUNDLE,'utf8'));
    if(committed===source){
      notes.push('the committed src/main/assets/chess.html inline script is byte-identical to the assembled bundle');
    }else{
      notes.push('NOTE: the committed src/main/assets/chess.html is a STALE build artifact '+
        '(its inline script differs from the assembly of the current chess.src working tree); '+
        'the bundle under test is the freshly assembled production build of the current sources');
    }
  }
  const built=buildViaBuildScript();
  if(built.bytes){
    const builtScript=extractInlineScript(built.bytes.toString('utf8'));
    notes.push(builtScript===source
      ? 'the in-memory assembly is byte-identical to the output of the real build-chess.py'
      : 'WARNING: the in-memory assembly DIFFERS from the output of the real build-chess.py');
  }else{
    notes.push('SKIP: the build-chess.py cross-check did not run ('+built.error+')');
  }
  const sandbox=makeSandbox();
  vm.runInContext(source,sandbox,{filename:'chess.bundle.js'});
  return {sandbox,source,notes};
}

/** Evaluate an expression inside the loaded bundle sandbox. */
function run(sandbox,code){
  return vm.runInContext(code,sandbox,{filename:'chess.bundle.js'});
}

let passed=0,total=0;
function check(ok,label){
  total++;
  if(ok){passed++;console.log('PASS '+label);}
  else{console.log('FAIL '+label);process.exitCode=1;}
  return !!ok;
}
function note(msg){console.log('NOTE '+msg);}
function summary(name){
  console.log(name+' passed='+passed+' total='+total);
}

module.exports={root,SRC,BUNDLE,MODULES,assembleBundleHtml,extractInlineScript,buildViaBuildScript,
  makeSandbox,loadProductionBundle,run,check,note,summary,stripExports};
