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

/* Round 114: execute the shipped handleBackPress() layer-priority matrix.
 *
 * This is production-JS VM evidence, not Android WebView/emulator/device
 * evidence. Side-effect owners are instrumented so each press proves exactly
 * which visible layer was dismissed and that multi-choice BACK stays negative.
 * The actual modal DOM/focus behavior and the Java dispatch/ack path have their
 * own runtime contracts.
 */
'use strict';
const H=require('./bundle-harness.js');
const {sandbox:s}=H.loadProductionBundle(H.makeSandbox());
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
s.__backElements=Object.create(null);
s.document.getElementById=id=>s.__backElements[id]||null;
H.run(s,`
  globalThis.__back={render:0,partial:0,exit:0,r94:0,export:0,setupDialog:0,
    draw:0,save:0,cache:0,browser:0,review:0,setup:0,root:0};
  render=function(){__back.render++;};
  _pgnPartialEvalDialogDismiss=function(){__back.partial++;_pgnPartialEvalDialogActive=false;};
  _r94DialogDismiss=function(){__back.r94++;_r94DialogVisible=false;};
  _pgnExportDialogDismiss=function(){__back.export++;_pgnExportDialogActive=false;};
  _declineDrawClaim=function(){__back.draw++;showDrawClaimPrompt=false;};
  _savePGNCancel=function(){__back.save++;showSavePGNPrompt=false;};
  _pgnCacheClose=function(){__back.cache++;showPGNCacheManager=false;};
  _fileBrowserHandleBack=function(){__back.browser++;};
  exitReview=function(){__back.review++;reviewMode=false;};
  exitSetup=function(){__back.setup++;setupMode=false;};
  _showExitConfirmDialog=function(){__back.root++;};
`);
function reset(){
  for(const key of Object.keys(s.__back))s.__back[key]=0;
  s.__backElements=Object.create(null);
  H.run(s,`
    _pgnPartialEvalDialogActive=false;_pgnExportDialogActive=false;
    _r94DialogVisible=false;_r94DialogNode=null;_r94DialogNegative=null;
    pendingPromotion=null;showDrawClaimPrompt=false;showSavePGNPrompt=false;
    showPGNCacheManager=false;showResignConfirm=false;showEngineConfig=false;
    showNewGameDialog=false;showAboutPage=false;showImportDialog=false;
    setupMode=false;setupMarkerMode=null;setupPiece=null;setupColor=null;
    reviewMode=false;window._exitConfirmDialogDismiss=null;
    window._setupExitDialogDismiss=null;
  `);
}
function press(setup,expect,label){
  reset();H.run(s,setup);H.run(s,'handleBackPress()');
  check(H.run(s,expect),label,s.__back);
}
function counts(){return JSON.parse(JSON.stringify(s.__back));}

press(`_pgnPartialEvalDialogActive=true;_r94DialogVisible=true;showDrawClaimPrompt=true;`,
  `__back.partial===1&&__back.r94===0&&__back.draw===0&&_r94DialogVisible&&showDrawClaimPrompt`,
  'BACK dismisses only the topmost partial-evaluation layer');
press(`window._exitConfirmDialogDismiss=function(){__back.exit++;window._exitConfirmDialogDismiss=null;};_r94DialogVisible=true;`,
  `__back.exit===1&&__back.r94===0&&_r94DialogVisible`,
  'BACK dismisses exit confirmation before covered shared dialogs');
press(`_r94DialogVisible=true;_pgnExportDialogActive=true;`,
  `__back.r94===1&&__back.export===0&&_pgnExportDialogActive`,
  'BACK shared-dialog choice is routed before export annotation');
press(`_pgnExportDialogActive=true;window._setupExitDialogDismiss=function(){__back.setupDialog++;};`,
  `__back.export===1&&__back.setupDialog===0`,
  'BACK cancels export annotation before the covered setup dialog');
press(`window._setupExitDialogDismiss=function(){__back.setupDialog++;window._setupExitDialogDismiss=null;};pendingPromotion={from:{row:1,col:0}};`,
  `__back.setupDialog===1&&pendingPromotion!==null`,
  'BACK setup-modified cancellation does not dismiss a covered promotion');

reset();
H.run(s,`pendingPromotion={from:{row:1,col:0},to:{row:0,col:0}};showDrawClaimPrompt=true;handleBackPress();`);
check(H.run(s,'pendingPromotion===null&&showDrawClaimPrompt&&__back.draw===0&&__back.render===1'),
  'BACK closes the visible promotion layer before a draw claim',counts());
H.run(s,'handleBackPress()');
check(H.run(s,'!showDrawClaimPrompt&&__back.draw===1'),'second BACK declines the draw claim negatively',counts());

press(`showSavePGNPrompt=true;showPGNCacheManager=true;`,
  `__back.save===1&&!showSavePGNPrompt&&showPGNCacheManager&&__back.cache===0`,
  'BACK Save-PGN means Cancel, never Yes or No');
press(`showPGNCacheManager=true;showResignConfirm=true;`,
  `__back.cache===1&&!showPGNCacheManager&&showResignConfirm`,
  'BACK closes only the PGN cache layer');
press(`showResignConfirm=true;showEngineConfig=true;`,
  `!showResignConfirm&&showEngineConfig&&__back.render===1`,
  'BACK cancels resignation without accepting it');
press(`showDrawClaimPrompt=true;showSavePGNPrompt=true;`,
  `__back.draw===1&&!showDrawClaimPrompt&&showSavePGNPrompt&&__back.save===0`,
  'BACK draw-claim branch precedes the covered Save-PGN prompt');

reset();
s.__backElements._fileBrowserOverlay={id:'browser'};
H.run(s,'showEngineConfig=true;handleBackPress();');
check(H.run(s,'__back.browser===1&&showEngineConfig&&__back.render===0'),
  'BACK file browser outranks the covered engine configuration',counts());
delete s.__backElements._fileBrowserOverlay;
H.run(s,'handleBackPress()');
check(H.run(s,'!showEngineConfig&&__back.render===1'),'next BACK closes engine configuration',counts());

press(`showNewGameDialog=true;`,`!showNewGameDialog&&__back.render===1&&__back.root===0`,'BACK closes new-game dialog');
press(`showAboutPage=true;`,`!showAboutPage&&__back.render===1&&__back.root===0`,'BACK closes About page');
press(`showImportDialog=true;`,`!showImportDialog&&__back.render===1&&__back.root===0`,'BACK closes import dialog');

reset();
H.run(s,`setupMode=true;setupMarkerMode='castle';setupPiece={type:'pawn'};setupColor='white';handleBackPress();`);
check(H.run(s,`setupMarkerMode===null&&setupPiece!==null&&setupColor==='white'&&setupMode&&__back.setup===0`),
  'setup BACK level 1 cancels only marker mode',counts());
H.run(s,'handleBackPress()');
check(H.run(s,`setupPiece===null&&setupColor==='white'&&setupMode&&__back.setup===0`),
  'setup BACK level 2 cancels only piece selection',counts());
H.run(s,'handleBackPress()');
check(H.run(s,`setupColor===null&&setupMode&&__back.setup===0`),
  'setup BACK level 3 cancels only color selection',counts());
H.run(s,'handleBackPress()');
check(H.run(s,'__back.setup===1&&!setupMode&&!reviewMode'),'setup BACK level 4 requests setup exit',counts());

press(`reviewMode=true;`,`__back.review===1&&!reviewMode&&__back.root===0`,'BACK exits review before root exit confirmation');
reset();s.__backElements._loadingOverlay={id:'loading'};H.run(s,'handleBackPress();handleBackPress();');
check(H.run(s,'__back.root===0&&__back.render===0'),'BACK during startup loading remains a deliberate safe no-op',counts());
press('',`__back.root===1&&__back.render===0`,'root BACK opens exit confirmation instead of silently exiting');

console.log('round114-back-runtime-contract: passed='+passed+' failed='+failed);
if(failed)process.exitCode=1;
