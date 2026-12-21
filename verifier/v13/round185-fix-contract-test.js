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

/* v1.2.4 round-185 fix contracts.
 * A: F-11 single Chess960-aware castling generator (no dead standard fallback);
 * B: F-09 reusable CharsetEncoder/CharBuffer/ByteBuffer chunk writer;
 * C: CodeQL closure — scanner helpers, canonical cacheFile boundary, stats toast;
 * D: bundle pins/documentation/no residue. */
'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),vm=require('vm');
const ROOT=path.resolve(__dirname,'../..');
const H=require('./bundle-harness.js');
let passed=0,failed=0;
function check(ok,label,detail){
  if(ok){passed++;console.log('PASS '+label);}
  else{failed++;console.log('FAIL '+label+(detail===undefined?'':' :: '+JSON.stringify(detail)));}
}
function read(rel){return fs.readFileSync(path.join(ROOT,rel),'utf8');}
function readBuf(rel){return fs.readFileSync(path.join(ROOT,rel));}
function between(src,start,end){const a=src.indexOf(start),b=src.indexOf(end,a+start.length);return a<0||b<0?'':src.slice(a,b);}
function extractNamedFunction(src,name){
  const marker='function '+name+'(';
  const i=src.indexOf(marker);
  if(i<0)return '';
  const open=src.indexOf('{',i);
  if(open<0)return '';
  let depth=0,inStr=null,inLine=false,inBlock=false,esc=false;
  for(let p=open;p<src.length;p++){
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


function extractBodyAt(src,marker){
  const i=src.indexOf(marker);
  if(i<0)return '';
  const open=src.indexOf('{',i);
  if(open<0)return '';
  let depth=0,inStr=null,inLine=false,inBlock=false,esc=false;
  for(let p=open;p<src.length;p++){
    const ch=src[p],nx=src[p+1];
    if(inLine){if(ch==='\n')inLine=false;continue;}
    if(inBlock){if(ch==='*'&&nx==='/'){inBlock=false;p++;}continue;}
    if(inStr){if(esc){esc=false;continue;}if(ch==='\\'){esc=true;continue;}if(ch===inStr)inStr=null;continue;}
    if(ch==='/'&&nx==='/'){inLine=true;p++;continue;}
    if(ch==='/'&&nx==='*'){inBlock=true;p++;continue;}
    if(ch==='\''||ch==='\"'||ch==='`'){inStr=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'){depth--;if(depth===0)return src.slice(i,p+1);}
  }
  return '';
}

// ---------------------------------------------------------------- 185-A
{
  const game=read('src/main/assets/chess.src/game-logic.js');
  check(!game.includes("typeof isChess960CastlingLegal==='function'"),'A01 F-11 dead isChess960CastlingLegal typeof guard is removed');
  check(!game.includes('Fallback (only used if chess960.js failed to load)'),'A02 F-11 duplicated standard-chess castling fallback is removed');
  const block=between(game,'if(r===hr){','\nelse{const dirs=');
  check((block.match(/isChess960CastlingLegal\(s,co,'kingside'\)/g)||[]).length===1
      &&(block.match(/isChess960CastlingLegal\(s,co,'queenside'\)/g)||[]).length===1
      &&!block.includes('sqAttackedFast'),
    'A03 F-11 kingside/queenside call the single Chess960 rule with no inline attack fallback');
  const bundle=readBuf('src/main/assets/chess.html');
  const actual=crypto.createHash('sha256').update(bundle).digest('hex');
  const archive=read('verifier/v13/source_archive.py');
  const m=/BUNDLE_SHA256 = "([0-9a-f]{64})"/.exec(archive);
  check(!!m&&m[1]===actual,'A04 committed bundle SHA-256 matches verifier/v13/source_archive.py',{actual,pinned:m&&m[1]});
  const sb=H.makeSandbox();
  H.loadProductionBundle(sb);
  const res=H.run(sb,`(function(){
    function blank(){const b=Array.from({length:8},()=>Array(8).fill(null));return b;}
    const s=initState();s.board[7][5]=null;s.board[7][6]=null;const base=[];
    for(const m of pseudoMoves(s,{row:7,col:4}))if(m.castle)base.push(m.col+':'+m.castle);
    const c=initState();c.board=blank();c.wk={row:7,col:1};c.castlingRights={whiteKingside:true,whiteQueenside:false,blackKingside:false,blackQueenside:false,whiteKingsideRookFile:0};
    c.board[7][1]={type:'king',color:'white'};c.board[7][0]={type:'rook',color:'white'};c.board[0][4]={type:'king',color:'black'};
    const c960=[];for(const m of pseudoMoves(c,{row:7,col:1}))if(m.castle)c960.push(m.col+':'+m.castle);
    return {base,c960};
  })()`);
  check(res.base.join(',')==='6:kingside','A05 standard initial position still emits kingside castling',res.base);
  check(res.c960.join(',')==='6:kingside','A06 Chess960 king b1/rook a1 still castles kingside through the single path',res.c960);
  check(game.includes('chess960.js is always concatenated into the same inline'),'A07 F-11 provenance comment records why the fallback is unreachable');
}

// ---------------------------------------------------------------- 185-B
{
  const atomic=read('src/main/java/com/Regalia/AtomicFileStore.java');
  const payload=extractBodyAt(atomic,'private static void writeTempPayload(File temp, String value, long maxBytes)');
  check(atomic.includes('CharsetEncoder')&&payload.includes('StandardCharsets.UTF_8.newEncoder()'),'B01 F-09 uses StandardCharsets.UTF_8.newEncoder()');
  check(payload.includes('CharBuffer.wrap(value)')&&payload.includes('ByteBuffer.allocate((CHUNK_CHARS + 1) * 3)'),'B02 F-09 reuses one CharBuffer view and one output ByteBuffer per call');
  check(!payload.includes('value.substring(')&&!payload.includes('StandardCharsets.UTF_8.encode('),'B03 F-09 chunk loop no longer allocates substring or per-chunk ByteBuffer');
  check(payload.includes('CHUNK_CHARS = 8192')&&payload.includes('Character.isHighSurrogate')&&payload.includes('Character.isLowSurrogate'),'B04 F-09 preserves 8192-unit chunks and cross-boundary surrogate scanning');
  check(payload.includes('.onMalformedInput(CodingErrorAction.REPLACE)')&&payload.includes(".replaceWith(new byte[]{(byte) '?'})")&&payload.includes('encoder.reset()'),'B05 F-09 keeps UTF-8 replacement (?) and per-chunk encoder reset');
  check(payload.includes('result.isOverflow()')&&payload.includes('result.isError()')&&payload.includes('result.throwException()'),'B06 F-09 guards encode/flush overflow and coder errors');
  check(payload.includes('stream.write(output.array(), output.arrayOffset() + output.position(), chunkBytes)'),'B07 F-09 writes exactly the flipped ByteBuffer slice');
  check(payload.includes('written > maxBytes')&&payload.includes('Payload exceeds the write cap (')&&payload.includes('stream.getFD().sync()'),'B08 F-09 preserves cumulative byte cap and fsync semantics');
  check(atomic.includes('File canonicalTarget = target.getCanonicalFile();')&&atomic.includes('return new PreparedWrite(temp, canonicalTarget, parent);'),'B09 AtomicFileStore canonicalizes the target once before deriving temp paths');
}

// ---------------------------------------------------------------- 185-C
{
  const files=['verifier/runs/round96-behavior-checks.js','verifier/v13/round113-eval-contract-test.js','verifier/v13/round114-heatmap-contract-test.js','verifier/v13/round114-stats-tactics-contract-test.js','verifier/v13/round114-ui-feedback-contract-test.js','verifier/v13/round176-fix-contract-test.js','verifier/v13/round180-a11y-contract-test.js'];
  let noRegex=true,noSuppress=true,helpers=true;
  for(const f of files){
    const src=read(f);
    if(src.includes('<script\\b[^>]*>')||/<script\\b\[\^>\]\*>/i.test(src))noRegex=false;
    if(src.includes('codeql[js/bad-html-filtering-regexp]'))noSuppress=false;
    if(!src.includes('function _extractFirstInlineScript(html)'))helpers=false;
  }
  check(noRegex,'C01 seven verifier files no longer carry the backtracking <script> regexp');
  check(noSuppress,'C02 obsolete bad-html-filtering suppressions are removed');
  check(helpers,'C03 seven verifier files define the scanner helper locally');
  let scannerOk=true,scanErr='';
  try{
    const src=read(files[0]);
    const fn=extractNamedFunction(src,'_extractFirstInlineScript');
    const ctx={};vm.createContext(ctx);vm.runInContext(fn+';globalThis.fn=_extractFirstInlineScript;',ctx);
    const a=ctx.fn('<script src="x.js"></script><SCRIPT data-x="1">var a=1;</SCRIPT >');
    const b=ctx.fn('<p>no script</p>');
    const c=ctx.fn('<script>var x=1;</script\t>');
    scannerOk=a==='var a=1;'&&b===null&&c==='var x=1;';
    if(!scannerOk)scanErr=JSON.stringify({a,b,c});
  }catch(e){scannerOk=false;scanErr=String(e&&e.message||e);}
  check(scannerOk,'C04 scanner skips external scripts, accepts attributes/uppercase and whitespace in </script >',scanErr);
  const pgn=read('src/main/java/com/Regalia/PgnCacheManager.java');
  const helper=extractBodyAt(pgn,'private File cacheFile(String safeName, String suffix)');
  const pgnCtor=extractBodyAt(pgn,'public PgnCacheManager(Context context)');
  // v1.2.4 round-186 (P3-3): canonical cache dir is computed once in the constructor and
  // reused; each candidate is still canonicalized and checked against that parent.
  check(pgn.includes('private final File canonicalCacheDir;')
    &&pgnCtor.includes('.getCanonicalFile()')&&pgnCtor.includes('canonicalCacheDir =')
    &&!helper.includes('cacheDir.getCanonicalFile()')
    &&helper.includes('new File(canonicalCacheDir, safeName + suffix).getCanonicalFile()')
    &&helper.includes('canonicalCacheDir.equals(candidate.getParentFile())'),
    'C05 PgnCacheManager caches canonicalCacheDir and still enforces canonical child containment');
  check(helper.includes('".".equals(safeName)')&&helper.includes('"..".equals(safeName)')&&helper.includes('safeName.indexOf(\'/\')')&&helper.includes('safeName.indexOf(\'\\\\\')')&&helper.includes("safeName.indexOf('\\0')"),'C06 cacheFile rejects dot segments, separators and NUL bytes');
  check(!pgn.includes('new File(getCacheDir()')&&!pgn.includes('new File(cacheDir,'),'C07 every PGN-cache child path routes through cacheFile');
  check((pgn.match(/cacheFile\((?:safe|safeName|oldSafe|newSafe), "(?:\.pgn|\.tags\.json)"\)/g)||[]).length>=12,'C08 public save/get/delete/rename/tags/clear sites call cacheFile');
  const fio=read('src/main/java/com/Regalia/FileIoHelper.java');
  check(fio.includes('private static File canonicalTarget(String path) throws IOException')&&fio.includes('if (!candidate.isAbsolute())'),'C09 FileIoHelper canonicalizes absolute user-selected paths');
  const main=read('src/main/java/com/Regalia/MainActivity.java');
  check(main.includes('android.util.Base64.encodeToString')&&main.includes("new TextDecoder('utf-8').decode(_u)")&&!main.includes('JSONObject.quote(importedPGN)'),'C10 stats handoff transports PGN as Base64 + TextDecoder, never raw JS interpolation');
  const stats=read('src/main/assets/stats.html');
  check(stats.includes("'contrast_on':{zh:'高对比度已开启',en:'High contrast on'}")&&stats.includes("'contrast_off':{zh:'高对比度已关闭',en:'High contrast off'}"),'C11 stats page has bilingual contrast Toast strings');
  check(/function toggleA11yContrast\(\)\{[\s\S]*?_showStatsToast\(T\(on\?'contrast_on':'contrast_off'\)\)/.test(stats),'C12 stats contrast toggle shows confirmation Toast');
  check(stats.includes('if(old)old.remove();')&&stats.includes('banner.id=\'_statsToast\''),'C13 stats Toast replaces the previous banner instead of stacking');
}

// ---------------------------------------------------------------- 185-D
{
  const expected=['README.md','BUILDING.md','PRIVACY.md','PATCH-NOTES.md','.github/README.md','Manual/README.license','Manual/Regalia-v1.2.4-manual-zh.html','Manual/Regalia-v1.2.4-manual-en.html','LICENSES/README.md','docs/wiki/Architecture.md','docs/wiki/Known-Issues.md','assets/README.license','src/main/README.license','src/main/assets/README.license','src/main/assets/chess.src/README.license','src/main/java/com/Regalia/README.license','verifier/README.license','verifier/README.md'];
  const actual=crypto.createHash('sha256').update(readBuf('src/main/assets/chess.html')).digest('hex');
  const stale=expected.filter(f=>!read(f).includes(actual));
  check(stale.length===0,'D01 all contract-reference documents pin the round-185 bundle SHA-256',stale);
  check(read('verifier/v13/source_archive.py').includes(actual)&&read('verifier/v11/source_archive.py').includes(actual),'D02 both source_archive.py pin the round-185 bundle');
  const gate=read('verifier/v13/source-gate.py');
  const helperHash=crypto.createHash('sha256').update(readBuf('verifier/v13/source_archive.py')).digest('hex');
  check(gate.includes(helperHash),'D03 v13 source-gate trusted helper pin matches source_archive.py');
  const delivery=read('README.md');
  check(delivery.includes('round-185')&&read('PATCH-NOTES.md').includes('round-185')&&read('BUILDING.md').includes('round-185')&&read('PRIVACY.md').includes('round-185'),'D04 round-185 is recorded in README/PATCH-NOTES/BUILDING/PRIVACY');
  const manualZh=read('Manual/Regalia-v1.2.4-manual-zh.html'),manualEn=read('Manual/Regalia-v1.2.4-manual-en.html');
  check((manualZh.match(/round-185/g)||[]).length>=1&&(manualEn.match(/round-185/g)||[]).length>=1,'D05 both manuals include round-185 changelog text');
  check(manualZh.includes('高对比度')&&manualEn.includes('High contrast'),'D06 both manuals document the high-contrast switch');
  const workflows=fs.readdirSync(path.join(ROOT,'.github/workflows')).filter(x=>/\.ya?ml$/.test(x));
  check(workflows.length===13,'D07 workflow count remains 13 with no temporary workflow');
  check(!fs.existsSync(path.join(ROOT,'upload.zip')),'D08 repository root has no stale upload.zip');
  const javaFiles=fs.readdirSync(path.join(ROOT,'src/main/java/com/Regalia')).filter(x=>x.endsWith('.java'));
  check(javaFiles.length===21,'D09 Java production file count is 21 (round-186 adds WebViewHardening)');
}

console.log('round185-fix-contract: passed='+passed+' failed='+failed+' total='+(passed+failed));
if(failed)process.exitCode=1;
