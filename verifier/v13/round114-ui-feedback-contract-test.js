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

/* Round 114 R-16/R-17: execute the shipping picker and stats-export callbacks. */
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
const fs=require('fs'),path=require('path'),vm=require('vm');
const H=require('./bundle-harness.js');
const root=H.root;
let passed=0,failed=0;
function check(ok,label){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label);}
}
const loaded=H.loadProductionBundle();
for(const note of loaded.notes)H.note(note);
const chess=loaded.sandbox;
const run=code=>vm.runInContext(code,chess,{filename:'round114-picker-ui.js'});
run("globalThis._r114Toasts=[];showToast=function(message){_r114Toasts.push(String(message));};");
function picker(reason,lang){
  run(`_lang=${JSON.stringify(lang)};_r114Toasts.length=0;onFilePickerError(${JSON.stringify(reason)});`);
  return run('_r114Toasts.slice()');
}
for(const lang of ['zh','en']){
  let out=picker('engine_unavailable',lang);
  check(out.length===1&&out[0]===run(`T('engine_unavailable_bridge')`),`picker engine loss uses the real ${lang} translation`);
  out=picker('no_data',lang);
  check(out.length===1&&out[0]===run(`T('file_picker_no_data')`),`picker empty result uses the real ${lang} translation`);
  for(const reason of ['picker_unavailable','io_error','content://private/provider?token=secret','java.lang.IllegalStateException: /data/user/0/secret',null,undefined]){
    out=picker(reason,lang);
    check(out.length===1&&out[0]===run(`T('file_picker_unavailable')`),`unknown picker reason collapses safely (${lang}, ${String(reason)})`);
    check(!/content:\/\/|IllegalStateException|\/data\/user|token=secret/.test(out[0]),`native picker detail is not rendered (${lang}, ${String(reason)})`);
  }
}
check(run("T('file_picker_no_data').zh")===undefined,'translation lookup returns a localized string, not a key object');
// v1.2.4 round-166 (B05a): deferred i18n key and result toast snapshots.
{
  check(run("_i18n.deferred&&typeof _i18n.deferred.zh==='string'&&_i18n.deferred.zh.length>0&&typeof _i18n.deferred.en==='string'&&_i18n.deferred.en.length>0"),
    'B05a deferred i18n key has non-empty Chinese and English entries');
  run("globalThis.__b05aToasts=[];showToast=function(message){__b05aToasts.push(String(message));};_settingsImportGen=1;_settingsImportPanelGen=0;");
  for(const [lang,expected] of [['zh','设置导入成功 [延迟生效: elo:engine stopped]'],['en','Settings imported [Deferred: elo:engine stopped]']]){
    run(`_lang=${JSON.stringify(lang)};__b05aToasts.length=0;onSettingsImported({success:true,message:'ok',keys:[{key:'elo',applied:false,deferred:'engine stopped'}]});`);
    const out=run('__b05aToasts.slice()');
    check(out.length===1&&out[0]===expected,`B05a deferred settings import result snapshot matches ${lang}`,out);
  }
}
check(run("_i18n.file_picker_no_data.zh.length>0&&_i18n.file_picker_no_data.en.length>0&&_i18n.file_picker_unavailable.zh.length>0&&_i18n.file_picker_unavailable.en.length>0&&_i18n.engine_unavailable_bridge.zh.length>0&&_i18n.engine_unavailable_bridge.en.length>0"),'all three picker messages have Chinese and English entries');

const statsHtml=fs.readFileSync(path.join(root,'src/main/assets/stats.html'),'utf8');
// Extract the project's own inline stats script for the Node vm context.
const scriptSource=_extractFirstInlineScript(statsHtml);
if(scriptSource===null)throw new Error('stats inline script not found');
const stats=H.makeSandbox();
stats.addEventListener=()=>{};stats.window.addEventListener=()=>{};
const contentEl={innerHTML:'',style:{},classList:{add(){},remove(){},toggle(){}}};
stats.document.getElementById=id=>id==='content'?contentEl:null;
vm.runInContext(scriptSource,stats,{filename:'stats.html'});
const sr=code=>vm.runInContext(code,stats,{filename:'round114-stats-export-ui.js'});
sr("globalThis._r114StatsToasts=[];_showStatsToast=function(message){_r114StatsToasts.push(String(message));};");
function statsReceipt(success,fileName,reason,lang){
  sr(`_lang=${JSON.stringify(lang)};_r114StatsToasts.length=0;onStatsHTMLExported(${success},${JSON.stringify(fileName)},${JSON.stringify(reason)});`);
  return sr('_r114StatsToasts.slice()');
}
for(const lang of ['zh','en']){
  let out=statsReceipt(true,'Regalia_stats.html','ok',lang);
  check(out.length===1&&out[0].includes('Regalia_stats.html')&&out[0].includes(lang==='zh'?'已导出到':'Exported to'),`stats success receipt is bilingual (${lang})`);
  out=statsReceipt(false,'','cancelled',lang);
  check(out.length===0,`SAF cancellation is an intentional no-op (${lang})`);
  for(const reason of ['empty_uri','no_data','io_error','content://private/provider?token=secret',undefined]){
    out=statsReceipt(false,'',reason,lang);
    const expected=lang==='zh'?'HTML 导出失败':'HTML export failed';
    check(out.length===1&&out[0]===expected,`stats failure reason has one stable ${lang} receipt (${String(reason)})`);
    check(!/content:\/\/|token=secret/.test(out[0]),`stats native/provider detail is not rendered (${lang})`);
  }
}

const main=fs.readFileSync(path.join(root,'src/main/java/com/Regalia/MainActivity.java'),'utf8');
const statsJava=fs.readFileSync(path.join(root,'src/main/java/com/Regalia/StatsActivity.java'),'utf8');
check(main.includes("onFilePickerError('engine_unavailable')")&&main.includes("onFilePickerError('no_data')"),'MainActivity emits both machine-only picker reasons');
check(!/onFilePickerError\([^'\"]/.test(main),'MainActivity never interpolates a native picker exception or URI into the callback');
for(const reason of ['cancelled','empty_uri','no_data','io_error','ok']){
  check(statsJava.includes(`'${reason}'`),`StatsActivity emits the ${reason} export receipt`);
}
// round-169 (#118): extract the exact brace block of a Java statement.
function javaBraceBlock(text,start){
  const open=text.indexOf('{',start);if(open<0)return '';
  let depth=0,i=open;
  while(i<text.length){
    const c=text[i];
    if(c==='"'||c==="'"){const q=c;i++;while(i<text.length&&text[i]!==q){if(text[i]==='\\')i++;i++;}i++;continue;}
    if(c==='/'&&text[i+1]==='/'){while(i<text.length&&text[i]!=='\n')i++;continue;}
    if(c==='/'&&text[i+1]==='*'){i+=2;while(i+1<text.length&&!(text[i]==='*'&&text[i+1]==='/'))i++;i+=2;continue;}
    if(c==='{')depth++;
    else if(c==='}'){depth--;if(depth===0)return text.slice(open+1,i);}
    i++;
  }
  return '';
}
const resultAt=statsJava.indexOf('protected void onActivityResult');
const importAt=statsJava.indexOf('requestCode == REQUEST_CODE_IMPORT_PGN',resultAt);
const exportBranch=statsJava.slice(resultAt,importAt);
// v1.2.4 round-117 (R117-16): indexOf() returns -1 for a missing statement and
//   -1 < anything holds, so the ordering check below could pass even when one of
//   the two cleanup statements had been deleted. Require the positions first.
check(exportBranch.indexOf('pendingExportHTML = null')>=0
      &&exportBranch.indexOf('_statsExportInFlight = false')>=0
      &&exportBranch.indexOf("'cancelled'")>=0,
      'StatsActivity still has both export-slot cleanup statements and the cancelled receipt');
check(exportBranch.indexOf('pendingExportHTML = null')<exportBranch.indexOf("'cancelled')")&&exportBranch.indexOf('_statsExportInFlight = false')<exportBranch.indexOf("'cancelled')"),'StatsActivity consumes and clears its one-shot export slot before every result branch');
// round-169 (#118): RESULT_CANCELED with data == null must still clear the slot.
//   Require the two cleanup statements to be unconditional direct statements of the
//   resultCode != RESULT_OK branch (not nested under an if (data != null) guard).
const cancelAt=exportBranch.indexOf('if (resultCode != RESULT_OK)');
const cancelBlock=cancelAt>=0?javaBraceBlock(exportBranch,cancelAt):'';
const cancelCode=cancelBlock.replace(/\/\/[^\n]*/g,'');
const cancelGuardPrefix=cancelCode.slice(0,cancelCode.indexOf('pendingExportHTML = null'));
check(cancelAt>=0
      &&cancelCode.indexOf('pendingExportHTML = null')>=0
      &&cancelCode.indexOf('_statsExportInFlight = false')>=0
      &&cancelCode.indexOf("'cancelled'")>=0
      &&cancelCode.indexOf('pendingExportHTML = null')<cancelCode.indexOf("'cancelled'")
      &&cancelCode.indexOf('_statsExportInFlight = false')<cancelCode.indexOf("'cancelled'")
      &&cancelCode.indexOf('_statsExportWriting = true')<0
      &&!/\bif\s*\(/.test(cancelGuardPrefix)&&!/\bdata\b/.test(cancelCode),
      'StatsActivity RESULT_CANCELED with null data clears the export slot unconditionally before the cancelled receipt',cancelCode);
check(statsJava.includes('private static final String JS_EXPORT_FAILED_RECEIPT')&&statsJava.includes("onStatsHTMLExported(false,'','io_error')"),'picker-launch and writer failures share the explicit io_error receipt');

if(failed){
  console.error(`round114-ui-feedback-contract: passed=${passed} failed=${failed}`);
  process.exitCode=1;
}else{
  console.log(`round114-ui-feedback-contract: OK passed=${passed}`);
}
