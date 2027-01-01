// ===================== MODULE: ai-bridge =====================
// Engine communication layer — AndroidBridge callbacks, engine config, eval display
// Depends on: game-logic (for generateFEN, uciToCoords, etc.)
//
// Copyright (C) 2026 Regalia
//
// Engine communication patterns derived from DroidFish
// (Copyright (C) Peter Österlund, GPL v3)
// Modified by Regalia on 2026-06-15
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


// Stockfish evaluation state (declared first to avoid TDZ issues)
let _sfEval=0,_sfEvalReady=false,_evalLoading=false;
// v1.2.4 round-104 (T-10..14): cross-module write accessors. SonarJS S2703 flags bare
//   cross-module assignment as an implicit global; round-85/93 established
//   "single let + accessor". NO duplicate let — the declaration stays here.
function setSfEvalReady(v){_sfEvalReady=v;}
function setEvalLoading(v){_evalLoading=v;}
// v1.2.4 round-87 (T-14, IN-06): a review eval that was REQUESTED but never
//   DISPATCHED (the engine/bridge was not ready) is not a running search.
//   The 120s engine heartbeat excludes `!_evalLoading` so that a legitimately
//   long search is not killed -- but a request that was never sent is not
//   legitimate, and with the flag latched the heartbeat could never restart
//   a wedged engine. This flag separates the two states.
let _reviewEvalPending=false;
// v1.2.4 round-85 review-2 (SonarCloud S2703+S3504, PR #64): _engineReady is
//   read AND assigned from every module (game-logic.js, ui-interactions.js,
//   ui.js) — a top-level `let` binding IS shared across the concatenated
//   single-script bundle at runtime, but per-file static analysis sees the
//   other files' bare ASSIGNMENTS as implicit globals (S2703 BLOCKER).
//   Cross-module assignments now go through this accessor; reads stay bare
//   (legal in the single-script scope and not flagged). var was NOT an
//   option — S3504 rejects var outright.
let _engineReady=false;
function setEngineReady(v){_engineReady=v;}
// Actual search depth reached by Stockfish (0 = not yet computed)
let _sfDepth=0;
// v1.0.4 Rev33: seldepth (selective search depth / tactical depth) from Stockfish.
// Usually >= _sfDepth. 0 = not yet computed / not reported by engine.
let _sfSeldepth=0;
// WDL (Win/Draw/Loss) percentages from Stockfish UCI_ShowWDL — -1 means not available
let _sfWdlW=-1,_sfWdlD=-1,_sfWdlL=-1;
// Mate distance from White's perspective (UCI full moves): positive = White forces mate in N moves, negative = Black forces mate in N moves
// 0 = no mate detected. UCI score mate N gives full moves, not plies.
let _sfMateDistance=0;
// UCI scores are from the SIDE-TO-MOVE's perspective (not White's).
// We convert to White's perspective on receipt; this flag captures whose
// turn it was when the eval was requested, so we can negate correctly.
let _evalForBlackTurn=false;
// Review eval cache: maps reviewStep to a typed, versioned entry. `kind` is
// deliberate: cp, mate and terminal are not interchangeable numeric sentinels.
const _REVIEW_EVAL_CACHE_SCHEMA=2;
function _normaliseReviewEvalEntry(v){
  if(!v||typeof v!=='object')return null;
  if(Number.isFinite(v.schema)&&v.schema>_REVIEW_EVAL_CACHE_SCHEMA)return null;
  const out=Object.assign({},v,{schema:_REVIEW_EVAL_CACHE_SCHEMA});
  const terminal=v.kind==='terminal'||['1-0','0-1','1/2-1/2'].includes(v.result);
  if(terminal){
    if(!['1-0','0-1','1/2-1/2'].includes(v.result))return null;
    out.kind='terminal';out.result=v.result;out.mate=0;
    out.eval=v.result==='1-0'?99999:v.result==='0-1'?-99999:0;
    return out;
  }
  if(!Number.isFinite(v.eval))return null;
  out.eval=Math.trunc(v.eval);
  // v1.2.4 round-124 (T06): a legacy mate-delivered sentinel {eval:±99999,
  //   mate:0} without `kind` used to normalise to kind:'cp', so
  //   _reviewEvalWhiteValue() returned 99999 instead of 90000 and the review
  //   coloured "mate delivered" green. Convert it to the terminal entry the
  //   current writer produces. `v.kind==null` is required: {kind:'mate',mate:0}
  //   must stay rejected (round113-eval-contract-test.js).
  if(v.kind==null&&!v.result&&Math.trunc(v.mate||0)===0&&Math.abs(out.eval)>=90000){
    out.kind='terminal';out.result=out.eval>0?'1-0':'0-1';out.mate=0;
    out.mateConfirmed=true; // the ±90000 sentinel only ever meant "mate delivered"
    return out;
  }
  if(v.kind==='mate'||(Number.isFinite(v.mate)&&Math.trunc(v.mate)!==0)){
    if(!Number.isFinite(v.mate)||Math.trunc(v.mate)===0)return null;
    out.kind='mate';out.mate=Math.trunc(v.mate);
  }else{
    out.kind='cp';out.mate=0;
  }
  return out;
}
// v1.2.4 round-154 (N13/N14): `mateConfirmed` records that the BOARD proved the mate.
//   A result tag alone (resignation, timeout, agreement) must not render as '#±'.
function _terminalReviewEvalEntry(result,depth,seldepth,wdlW,wdlD,wdlL,mateConfirmed){
  return _normaliseReviewEvalEntry({kind:'terminal',result:result,
    depth:depth||0,seldepth:seldepth||0,wdlW:wdlW,wdlD:wdlD,wdlL:wdlL,
    mateConfirmed:mateConfirmed===true});
}
// v1.2.4 round-166 (B11): declare batch-write mode BEFORE the eval-cache
//   constructor runs — its startup trim calls _saveToStorage(true), which
//   reads this binding; a later `let` hit the TDZ and aborted the trim.
let _batchWriteMode=false;
let _reviewEvalCache=new function(){
  const m=new Map();
  // v1.0.7 PHASE 18: Soft cap MAX_ENTRIES=2000 with LRU eviction — see
  // _evictIfOverCap below. Normal single-game use (~80 steps) never triggers
  // eviction; the cap is a safety net for cross-session cache accumulation.
  const STORAGE_KEY='Regalia_reviewEvalCache';
  // v1.0.4 Round-5 Rev20: ROOT-CAUSE FIX for HyperOS 3 cache loss.
  //
  // FIRST-PRINCIPLES ANALYSIS:
  //   1. WebView localStorage is stored at /data/data/com.Regalia/app_webview/Local Storage/leveldb.
  //      HyperOS 3's memory manager classifies this directory as "cache" and clears it
  //      aggressively — sometimes within seconds of the app going to background.
  //   2. SharedPreferences (used by persistentGet/Set) is stored at
  //      /data/data/com.Regalia/shared_prefs/RegaliaEngine.xml — classified as user data,
  //      NOT cleared by HyperOS 3 cache management.
  //   3. BUT: persistentSet() uses SharedPreferences.Editor.apply() which is ASYNC.
  //      The write goes to an in-memory queue and is flushed to disk by a background
  //      thread. If the OS SIGKILLs the app before the flush, the data is LOST.
  //      HyperOS 3's aggressive killing means the flush often doesn't happen.
  //   4. The 500ms debounce in the old _saveToStorage meant rapid eval updates were
  //      coalesced — if the app died within 500ms of a new eval, that eval was never saved.
  //
  // FIX (this revision):
  //   - Use a DEDICATED FILE (/data/data/com.Regalia/files/eval_cache.json) instead of
  //     SharedPreferences. SharedPreferences is optimized for small primitive values;
  //     storing a multi-MB JSON blob in it slows down app startup (loads ALL keys
  //     into memory at construction) and burns memory. The dedicated file uses atomic
  //     write (tmp + fsync + rename) — crash-safe, fast, and never cleared by HyperOS 3.
  //   - Use SYNCHRONOUS writes (saveEvalCacheSync) for the file. This blocks until
  //     fsync completes — HyperOS 3 cannot kill the app fast enough to lose data.
  //   - v1.0.4 Rev21: set()/delete()/clear() trigger SYNCHRONOUS write IMMEDIATELY
  //     (no debounce). Each eval result is rare (~1/sec max), so the cost of sync
  //     write is acceptable. The previous 150ms debounce introduced a window where
  //     new eval data could be lost if HyperOS 3 SIGKILLed the app mid-debounce.
  //   - Add a _flushSync() method called from pagehide/visibilitychange/beforeunload
  //     AND from Java's onPause/onStop/onUserLeaveHint. This forces an immediate
  //     sync write before the OS can kill the app.
  //   - localStorage is still maintained as a fast in-memory read cache (it loads
  //     faster than a JNI call), but is NOT relied upon for durability.
  //
  // INSTANT RECOVERY:
  //   The cache is loaded SYNCHRONOUSLY at JS module construction. By the time
  //   any review-mode code runs, the cache is fully populated in memory. When
  //   enterReview() → requestEngineEval() is called, the cache check returns
  //   instantly (no async, no JNI round-trip). The user sees cached evals
  //   immediately, with NO "analyzing..." flash.

  // v1.2.1 round-9: Best-effort warning helper for eval-cache persistence
  // paths. Previously all catch blocks were empty (`catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}`) — silent
  // failure meant corrupted cache files, QuotaExceededError on localStorage,
  // and JNI failures were invisible. We log at `warn` (not `error`) because
  // these are non-fatal — the cache is best-effort and the app continues to
  // work (just without persistent evals).
  function _warnEvalCache(op,e){
    if(typeof console!=='undefined'&&console.warn){
      console.warn('[eval-cache] '+op+' failed:',e?.message?e.message:e);
    }
  }

  // v1.2.4 round-124 (B9): the game token and the eval payload live in ONE record
  //   with a schema version, a monotonic generation and a content checksum, so the
  //   two can never represent different versions. Every backend (primary file and
  //   both fallbacks) stores the SAME record; a read validates each candidate and
  //   keeps the highest valid generation — a failed atomic replace with a successful
  //   fallback therefore still yields the new evaluation. The separate token key is
  //   only a derived cache from here on.
  const _RECORD_SCHEMA=1;
  let _recordGeneration=0;
  let _loadedRecordToken=null;
  function _recordChecksum(entriesJson,token){
    let h=2166136261>>>0;
    const s=entriesJson+'|'+String(token==null?'':token);
    for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}
    return h>>>0;
  }
  function _buildRecord(){
    const entries=Array.from(m.entries());
    const entriesJson=JSON.stringify(entries);
    // v1.2.4 round-124 (F17/P11): the token is read through the hoisted accessor
    //   only at WRITE time — the constructor's synchronous load must not touch a
    //   binding that is declared later in the module.
    // v1.2.4 round-175 (P1-07): a missing game identity must be a no-op, never a
    //   cache purge/write based on the parseable '0:' sentinel.
    let token=(typeof _reviewGameToken==='function')?_reviewGameToken():null;
    if(token==='0:')token=null;
    if(token!==null&&typeof token!=='string')token=null;
    // v1.2.4 round-167 (K22): the constructor trim runs while _reviewGameToken() still hits its
    //   TDZ sentinel, but the record it is re-writing already carries the game it belongs to —
    //   keep that token. Legacy (pre-B9 array) records have none, so the separate token key
    //   stays the fallback in _reviewEvalCacheBindGame.
    if(token===null&&typeof _loadedRecordToken==='string')token=_loadedRecordToken;
    return JSON.stringify({recordSchema:_RECORD_SCHEMA,generation:++_recordGeneration,
      checksum:_recordChecksum(entriesJson,token),token:token,entries:entries});
  }
  function _parseRecord(raw){
    if(typeof raw!=='string'||raw==='')return null;
    let rec=null;
    try{rec=JSON.parse(raw);}catch(e){return null;}
    if(Array.isArray(rec))return {legacy:true,generation:0,token:null,entries:rec};
    if(!rec||typeof rec!=='object'||rec.recordSchema!==_RECORD_SCHEMA)return null;
    if(!Array.isArray(rec.entries)||!Number.isFinite(rec.generation)||rec.generation<0)return null;
    if(_recordChecksum(JSON.stringify(rec.entries),rec.token)!==rec.checksum)return null;
    return {legacy:false,generation:rec.generation,token:typeof rec.token==='string'?rec.token:null,entries:rec.entries};
  }
  function _readPersisted(){
    const candidates=[];
    const _push=function(raw){const r=_parseRecord(raw);if(r)candidates.push(r);};
    // Primary: the dedicated eval cache file (Rev20 — durable, fast).
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.loadEvalCacheSync){
        _push(AndroidBridge.loadEvalCacheSync());
      }
    }catch(e){_warnEvalCache('load (file path)',e);}
    // localStorage (fast in-memory, may be wiped by HyperOS)
    try{_push(localStorage.getItem(STORAGE_KEY));}catch(e){_warnEvalCache('load (localStorage path)',e);}
    // Legacy SharedPreferences-backed persistentGet (Rev17 path)
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet){
        _push(AndroidBridge.persistentGet(STORAGE_KEY));
      }
    }catch(e){_warnEvalCache('load (legacy path)',e);}
    if(!candidates.length)return null;
    candidates.sort(function(a,b){return b.generation-a.generation;});
    const best=candidates[0];
    if(best.generation>_recordGeneration)_recordGeneration=best.generation;
    _loadedRecordToken=best.token;
    return best.entries;
  }
  // Load from persisted storage on construction (instant — synchronous JNI call)
  try{
    const arr=_readPersisted();
    if(arr){
      for(const [k,v] of arr){
        const normalised=_normaliseReviewEvalEntry(v);
        // Unsupported future schemas and malformed entries fail closed. Legacy
        // cp/mate entries are migrated in memory and written as schema 2.
        if(normalised)m.set(k,normalised);
      }
    }
  }catch(e){_warnEvalCache('constructor load',e);}
  // v1.0.4 Round-5 Rev20/21/23 — consolidated v1.2.3 round-79 (RED-01): the
  //   write strategy is the Rev23 HYBRID and nothing else — set() marks the
  //   map dirty and schedules a 150ms debounce (coalescing rapid analyze-all
  //   navigation writes into one disk write), while _flushSync() (the Rev22
  //   onDestroy flush plus the pagehide/visibilitychange JS handlers) forces
  //   an immediate synchronous write and clears the pending debounce, so a
  //   HyperOS 3 SIGKILL can at most lose the 150ms coalescing window.
  //   The Rev21 "synchronous-only" interlude and its 60k-entry (~12MB)
  //   scale figures are history: the cache is now capped at MAX_ENTRIES=2000
  //   (~800KB JSON, see PHASE 18 / _evictIfOverCap below), and the stale
  //   numbers are not restated as if current.
  let _saveTimer=null;
  let _dirty=false;
  const DEBOUNCE_MS=150;
  function _saveToStorage(forceSync){
    // v1.2.3 round-44 (G11): during analyze-all batch mode, skip the per-set
    //   150ms debounce timer churn — just mark dirty; the batch-end paths call
    //   _flushSync() once. forceSync (clear()/lifecycle flush) still writes.
    if(_batchWriteMode&&!forceSync){_dirty=true;return;}
    if(_saveTimer){clearTimeout(_saveTimer);_saveTimer=null;}
    if(forceSync){
      // Synchronous write — blocks until fsync + rename complete
      if(_writeToDiskNow())_dirty=false; else _dirty=true;
      return;
    }
    // Debounced write — coalesces rapid set() calls into one disk write.
    _dirty=true;
    _saveTimer=setTimeout(function(){
      _saveTimer=null;
      if(_dirty){
        if(_writeToDiskNow())_dirty=false;
      }
    },DEBOUNCE_MS);
  }
  function _writeToDiskNow(){
    // v1.2.4 round-124 (B9): ONE record (schema + generation + checksum + token +
    //   entries) goes to the primary AND to both fallbacks, so a failed atomic
    //   replace still leaves a readable newer generation behind.
    const json=_buildRecord();
    let fileOk=false,legacyOk=false;
    // Primary: dedicated eval cache file (atomic write, fsync, never cleared by HyperOS)
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.saveEvalCacheSync){
        fileOk=AndroidBridge.saveEvalCacheSync(json)===true;
      }
    }catch(e){_warnEvalCache('save (file path)',e);}
    // localStorage as a fast in-memory read cache (best-effort)
    try{localStorage.setItem(STORAGE_KEY,json);}catch(e){_warnEvalCache('save (localStorage path)',e);}
    // Legacy SharedPreferences backing store — now ALWAYS written, so the fallback
    //   carries the same version as the primary.
    try{
      if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSetSync){
        legacyOk=AndroidBridge.persistentSetSync(STORAGE_KEY,json)===true;
      }
    }catch(e){_warnEvalCache('save (legacy path)',e);}
    return fileOk||legacyOk;
  }
  // Public flush method — called from Java onPause/onStop/onUserLeaveHint
  // and from JS pagehide/visibilitychange/beforeunload handlers.
  // v1.2.4 round-124 (B9): the token that travelled INSIDE the loaded record (null for
  //   a pre-B9 array or when nothing was loaded). The separate token key is derived.
  this.recordToken=function(){return _loadedRecordToken;};
  // v1.2.4 round-125: the in-memory cache must hold the token of the entries it now
  //   owns — a cold-start token must never outrank a completed in-memory switch.
  this.setRecordToken=function(t){_loadedRecordToken=(typeof t==='string')?t:null;};
  // v1.2.4 round-153 (O10): report DURABILITY. A caller that writes a game token after
  //   this flush must not advance it past a failed write (the old cache would then be
  //   adopted by the new token on the next start).
  this._flushSync=function(){
    if(_saveTimer){clearTimeout(_saveTimer);_saveTimer=null;}
    if(_dirty&&_writeToDiskNow())_dirty=false;
    return !_dirty;
  };
  this.get=function(k){if(m.has(k)){const v=m.get(k);m.delete(k);m.set(k,v);return v;}return undefined;};
  // v1.0.2 PERF: peek() reads without refreshing LRU order. Use this in
  // tight loops that iterate over many entries (e.g., _buildEvalTrendSVG,
  // _findCriticalMoves) — calling get() in those loops would perform N
  // delete+set operations just to read cached values, churning the Map
  // and pushing other entries toward eviction for no benefit.
  this.peek=function(k){return m.get(k);};
  this.has=k=>m.has(k);
  // v1.0.7 PHASE 18 Task 1: LRU eviction. The previous "Unlimited cache size"
  // claim (v1.0.4 Rev18) underestimated JSON persistence size (~400B/entry,
  // not ~200B), synchronous JSON.stringify blocking on a 24MB blob (100-300ms
  // on mid-tier phones), and WebView localStorage ~5MB quota — exceeding the
  // quota throws QuotaExceededError, which the code silently swallowed, so the
  // localStorage backup path would silently fail with no user feedback.
  //
  // FIRST-PRINCIPLES FIX:
  //   - MAX_ENTRIES=2000 is a SOFT cap (~800KB JSON, well under any quota).
  //     Normal single-game use (~80 steps) never triggers eviction.
  //   - Map.keys() iteration order === insertion order, and get()/set()
  //     refresh insertion order by delete+set, so iteration order === LRU
  //     order. We evict from the front (oldest first).
  //   - SKIP the entry whose key matches _reviewEvalRequestedStep — that is
  //     the step the user is currently viewing. Evicting it would cause the
  //     in-flight engine eval to "miss" the cache on its return, producing a
  //     brief "analyzing..." flash for the step the user is staring at.
  //   - TDZ safety: _reviewEvalRequestedStep is declared with `let` LATER in
  //     this module (line 323). _evictIfOverCap is a closure that only reads
  //     _reviewEvalRequestedStep at runtime (when set() is called), by which
  //     point the module has fully loaded and the binding is initialized. The
  //     typeof guard + try/catch belt-and-braces any edge case (e.g., a set()
  //     called during module init by a future refactor).
  //   - Type-robust comparison (round-60 F-5 correction): the persisted
  //     format is an array-of-pairs [[key,value],...], so numeric keys
  //     SURVIVE the JSON round-trip as numbers (the old comment's "JSON
  //     parses keys as strings" describes OBJECT formats, which this cache
  //     has never used). The String() comparison is kept as deliberate
  //     defense-in-depth against a future format change to an object map,
  //     where keys WOULD come back as strings.
  //   - Backward compat: if a persisted file from a pre-Phase-18 version has
  //     >2000 entries, the constructor loads them all (no migration needed);
  //     the next set() call triggers _evictIfOverCap and trims back to 2000.
  //   - Persistence preserves LRU order: _writeToDiskNow uses
  //     Array.from(m.entries()), so the JSON array order === LRU order, and
  //     on reload the order is restored exactly.
  const MAX_ENTRIES=2000;
  // v1.2.4 round-116 (P2-28): bumped by every mutation so readers can memoise.
  let _mutGen=0;
  function _evictIfOverCap(){
    if(m.size<=MAX_ENTRIES)return;
    let _toEvict=m.size-MAX_ENTRIES;
    const _victimKeys=[];
    for(const k of m.keys()){
      if(_toEvict<=0)break;
      // Skip the step the user is currently viewing (in-flight eval).
      let _isCurrent=false;
      try{
        if(_reviewEvalRequestedStep!==undefined&&
           String(k)===String(_reviewEvalRequestedStep)){
          _isCurrent=true;
        }
      }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      if(_isCurrent)continue;
      _victimKeys.push(k);
      _toEvict--;
    }
    for(const k of _victimKeys)m.delete(k);
    if(_victimKeys.length)_mutGen++;
  }
  // v1.0.4 Rev23: set() now uses the debounced write path (150ms coalescing).
  // _flushSync() (called from lifecycle handlers) forces an immediate write
  // before the OS can kill the app, so the debounce window is safe.
  // v1.0.7 PHASE 18 Task 1: set() now also calls _evictIfOverCap() to enforce
  // the soft MAX_ENTRIES cap. Eviction happens BEFORE the debounced save, so
  // the persisted file never exceeds the cap (after the next flush).
  this.set=function(k,v){
    const normalised=_normaliseReviewEvalEntry(v);
    if(!normalised)return false;
    if(m.has(k))m.delete(k);
    m.set(k,normalised);_evictIfOverCap();_saveToStorage(false);_mutGen++;return true;
  };
  this.delete=function(k){const r=m.delete(k);_saveToStorage(false);_mutGen++;return r;};
  Object.defineProperty(this,'size',{get:function(){return m.size;},configurable:true});
  this.clear=function(){m.clear();_saveToStorage(true);_mutGen++;};
  this.keys=()=>m.keys();
  // v1.0.7 PHASE 18 Task 1: Expose _evictIfOverCap for tests / debug introspection.
  this._evictIfOverCap=_evictIfOverCap;
  this.MAX_ENTRIES=MAX_ENTRIES;
  // v1.2.4 round-116 (P2-28): mutation generation for the memoised analyzed count.
  this._mutGen=function(){return _mutGen;};
  // v1.2.4 round-116 (P2-33): an over-cap persisted file (older build, restored
  //   backup) used to stay over the cap until the next set() — the constructor
  //   loaded every entry, so the first review session could run with an
  //   unbounded map. Trim once here, in LRU order, and persist the trimmed state
  //   so the file matches memory.
  try{
    const _before=m.size;
    _evictIfOverCap();
    if(m.size<_before){_mutGen++;_saveToStorage(true);}
  }catch(e){_warnEvalCache('constructor trim',e);}
}();
// v1.0.4 Round-5 Rev20: Expose _flushReviewEvalCache globally so Java can call it
// via evaluateJavascript("if(typeof _flushReviewEvalCache==='function')_flushReviewEvalCache()").
window._flushReviewEvalCache=function(){
  // v1.2.4 round-162 (B-03): return a boolean (false when the sync flush failed).
  try{
    if(_reviewEvalCache !== undefined&&_reviewEvalCache&&typeof _reviewEvalCache._flushSync==='function'){
      return _reviewEvalCache._flushSync()!==false;
    }
    return true;
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);return false;}
};
// Critical event handlers — flush synchronously before app can be killed
(function(){
  // v1.2.4 round-150: pagehide + visibilitychange + beforeunload can all fire for ONE
  //   backgrounding, and each one re-serialised the whole game (~1 MB for 200 plies).
  // v1.2.4 round-155 (N16/N17): performance.now() starts at page load, not at the
  //   first save — an early exit save must not be swallowed by the 1500 ms window.
  let _lastFlushAt=null;
  function _flushOnExit(){
    // v1.2.4 round-158 (N30): the eval-cache flush is a no-op while the cache is clean, so it
    //   runs on EVERY exit event — a visibilitychange flush 200 ms before pagehide must not
    //   swallow the pagehide one and lose whatever was written in between. Only the
    //   unconditional snapshot write below stays throttled.
    try{window._flushReviewEvalCache();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    const _now=(typeof performance!=='undefined'&&performance.now)?performance.now():Date.now();
    if(_lastFlushAt!==null&&_now-_lastFlushAt<1500)return;
    _lastFlushAt=_now;
    // v1.2.4 round-124 (exit save): the game snapshot goes with the eval cache, so a
    //   background kill also leaves something to recover.
    try{if(typeof window._saveRecoverySnapshot==='function')window._saveRecoverySnapshot();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    // Also flush SharedPreferences pending writes (covers persistentSet async writes)
    try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentFlush)AndroidBridge.persistentFlush();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  }
  // pagehide: fired when the page is being unloaded (mobile browsers including WebView)
  window.addEventListener('pagehide',_flushOnExit);
  // visibilitychange: fired when tab/app becomes hidden (mobile background)
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='hidden')_flushOnExit();
  });
  // beforeunload: last-resort flush (some browsers don't fire pagehide on mobile)
  window.addEventListener('beforeunload',_flushOnExit);
})();
// Track which review step the eval was requested for — allows onEngineEval to
// discard stale callbacks when the user has navigated to a different step.
let _reviewEvalRequestedStep=-1;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setReviewEvalRequestedStep(v){_reviewEvalRequestedStep=v;}
// Debounce timer for review eval — prevents rapid navigation from triggering multiple engine evals
let _reviewEvalDebounceTimer=null;
// Flag: after startGame() or importFEN(), the first engineGo call must use engineGoNewGame()
// to send ucinewgame atomically on the same thread (fixes race condition bug)
let _needNewGameForEngine=true;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setNeedNewGameForEngine(v){_needNewGameForEngine=v;}
let showAboutPage=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowAboutPage(v){showAboutPage=v;}
let showEngineConfig=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowEngineConfig(v){showEngineConfig=v;}
let showImportDialog=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowImportDialog(v){showImportDialog=v;}
// v1.0.4 Round-5 Rev27: Resign confirmation dialog state + winner color.
// _resignWinnerColor is set when the human resigns: it stores the color that
// WINS (i.e. the AI's color). Used by _gameOverStrFromStatus() and _buildPGNString()
// to produce the correct display text and PGN [Result]/[Termination] tags.
let showResignConfirm=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowResignConfirm(v){showResignConfirm=v;}
let _resignWinnerColor=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setResignWinnerColor(v){_resignWinnerColor=v;}
// v1.0.4 Rev47: Timeout winner color — stores which color WINS by timeout.
// Used by _gameOverStrFromStatus('timeout') for re-localization on language toggle.
let _timeoutWinnerColor=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setTimeoutWinnerColor(v){_timeoutWinnerColor=v;}
// v1.0.4 Round-5 Rev18: PGN cache manager dialog state
let showPGNCacheManager=false;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setShowPGNCacheManager(v){showPGNCacheManager=v;}
let _pgnCacheList=[]; // [{name, size, mtime, tags}]
// round-152 (R15): tri-state list result — a read failure must not masquerade
// as a successful empty cache. _refreshPGNCacheList resets this on every load.
let _pgnCacheListError=false;
let _pgnCacheSelected=new Set(); // set of names selected for deletion
// v1.0.4 Round-5 Rev21: Tag filter / search state for PGN cache manager.
// _pgnCacheFilter holds the currently-applied filter text (tag name or substring).
// _pgnCacheFilterInput holds the value currently in the search input box (before "apply").
// Empty string = no filter (show all entries).
let _pgnCacheFilter='';
let _pgnCacheFilterInput='';
// v1.2.4 round-162 (A6): tag selection is a separate AND-filter from the text search.
let _pgnCacheTagSel=new Set();
let _pgnCacheTagSpecial='';
function getPgnCacheTagSel(){return _pgnCacheTagSel;}
function setPgnCacheTagSel(v){_pgnCacheTagSel=(v instanceof Set)?v:new Set();}
function getPgnCacheTagSpecial(){return _pgnCacheTagSpecial;}
function setPgnCacheTagSpecial(v){_pgnCacheTagSpecial=String(v||'');}
let engineConfigData=null;
let engineSettingsData=null;
// v1.2.4 round-162 (D): the native store persists (limitStrength, elo); JS starts with
// engineSettingsData=null on a cold start, so getEffectiveAILevel() fell back to aiLevel=4
// and the first dispatch overwrote the user's saved strength with Elo 2442.
let _strengthHydrated=false;
let _strengthHydrateAttemptAt=0;
// v1.2.4 round-164: the last verified (limitStrength, elo) pair survives a failed
//   settings-panel reload. engineSettingsData stays null for the panel's loading state,
//   while dispatch still reads this cached strength instead of falling back to aiLevel.
let _verifiedStrength=null;
function _rememberVerifiedStrength(limitStrength,elo){
  if(typeof limitStrength!=='boolean'||typeof elo!=='number'||!Number.isFinite(elo)||elo<=0)return false;
  _verifiedStrength={limitStrength:limitStrength,elo:Math.round(elo)};
  _strengthHydrated=true;
  return true;
}
function _getStrengthSettings(){
  const _cur=engineSettingsData;
  if(_cur&&typeof _cur.limitStrength==='boolean'&&typeof _cur.elo==='number'&&Number.isFinite(_cur.elo)&&_cur.elo>0)return _cur;
  return _verifiedStrength||_cur||null;
}
function _isStrengthKnown(){return _strengthHydrated===true;}
// v1.2.4 round-162 (D7): true after onEngineError('engine_file_missing'); cleared by onEngineReady.
function _engineUnavailableNow(){return typeof window!=='undefined'&&window._engineUnavailable===true;}
function _resetStrengthHydrated(){_strengthHydrated=false;_strengthHydrateAttemptAt=0;_verifiedStrength=null;}
function _hydrateStrengthFromNative(force){
  if(_strengthHydrated===true)return true;
  try{
    const _now=Date.now();
    if(force!==true&&_strengthHydrateAttemptAt&&_now-_strengthHydrateAttemptAt<30000)return false;
    _strengthHydrateAttemptAt=_now;
    if(typeof AndroidBridge==='undefined'||typeof AndroidBridge.getEngineSettings!=='function')return false;
    const raw=AndroidBridge.getEngineSettings();
    if(typeof raw!=='string'||!raw)return false;
    const s=JSON.parse(raw);
    if(!s||typeof s.limitStrength!=='boolean'||typeof s.elo!=='number'||!Number.isFinite(s.elo)||s.elo<=0)return false;
    engineSettingsData=Object.assign({},engineSettingsData||{},s);
    _rememberVerifiedStrength(s.limitStrength,s.elo);
    _strengthHydrated=true;
    try{if(typeof render==='function')render();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    return true;
  }catch(e){console.warn('[AIBridge] strength hydrate failed:',e?.message?e.message:e);return false;}
}
let engineConfigTab='engine';
// v1.0.3: Cache the original PGN text from imports so the stats page can
// access the complete PGN with all headers ([FEN], [SetUp], [TimeControl],
// [%clk] comments, etc.) — not just the rebuilt move text from _buildPGNString().
// Set by importPGN/importPGNFile, cleared by startGame.
let _cachedOriginalPGN=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setCachedOriginalPGN(v){_cachedOriginalPGN=v;}
// v1.0.3: Cached FEN from setup mode — when the user sets up a custom position
// and then plays moves, this FEN is included in the exported PGN as [FEN] and
// [SetUp "1"] headers. Set by exitSetup, cleared by startGame.
let _setupFEN=null;
// v1.2.4 round-93 (Sonar PR#68 failure #16, Reliability BLOCKER): see the
//   matching note in game-logic.js. All chess.src modules share one
//   <script>; route cross-module writes through this setter so Sonar's
//   per-file analysis never sees a bare assignment to an undeclared name.
function _setSetupFEN(v){_setupFEN=v;}
// v1.0.3: Starting move number for display when a PGN with [FEN] header is
// imported (or a FEN with fullMoveNumber>1 is pasted). The move list and PGN
// export use Math.floor(i/2) + _importedStartMoveNum for the move pair number,
// so a PGN starting at FEN "... w ... 4" will display "4. Bxf7+ Kxf7 5. Ne5 ..."
// instead of "1. Bxf7+ Kxf7 2. Ne5 ...".
// Default 1 (standard initial position). Reset by startGame.
let _importedStartMoveNum=1;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setImportedStartMoveNum(v){_importedStartMoveNum=v;}
let showVariations=false; // 💬显示变例 toggle state
let _reviewAnalyzeSafetyTimer=null; // Safety timeout for reviewAnalyzeAll (prevents infinite hang)
// v1.2.3 round-57c (crash-loop terminator): wall-clock timestamp
//   (performance.now()) of the last batch step that COMPLETED (cached a
//   result — engine callback, terminal fast-path, or cache-hit skip). The
//   per-step safety timer's strike counter alone cannot terminate a
//   crash-LOOPING engine: every successful recovery (onEngineReady) resets
//   _batchConsecutiveFail, so die→recover→dispatch→die cycles never reach 3
//   strikes and the batch ghost-ran forever with zero new results. The
//   safety-timer fire handler now also terminates the batch when no step has
//   completed for 180s regardless of the strike count. Updated at batch
//   start and on every completed step; a healthy batch (each step ≤60s of
//   silence + cached) can never trip it.
let _batchLastStepCompletedAt=0;
// v1.2.4 round-161 (N09): steps completed by the CURRENT analyze-all batch, tracked
//   INDEPENDENTLY of the eval-cache cap (MAX_ENTRIES=2000). A game longer than the
//   cap evicts its oldest entries while the batch is still running, so "is it in the
//   cache" can never be the completion signal: the completion scan kept finding the
//   evicted steps again, re-dispatched them, and the batch never reached "all
//   analyzed" (the 2000-step wall). Cleared when a batch starts; the batch scans in
//   ui.js treat a cache hit OR a member of this set as done.
let _reviewBatchCompletedSteps=null;
// v1.2.3 round-56 (B1): all writes/reads use performance.now() (monotonic) —
//   Date.now() jumps on system-clock changes (NTP sync, user adjustment) and
//   could stall or false-trigger the 120s heartbeat-restart check.
let _lastEngineCallbackTime=0; // Monotonic timestamp (performance.now()) of last engine callback — used by heartbeat monitor
// v1.1.1 Phase 59 Task 59.6: Batch analyze-all session state, decoupled from
//   reviewStep (the user's view). The batch runs in the background — the user
//   can navigate freely without invalidating in-flight batch callbacks.
//   - _reviewAnalyzeStep: the step the batch is currently evaluating
//   - _reviewAnalyzeGen: generation counter; incremented on batch start/cancel.
//     Captured at request time so onEngineEval can distinguish a batch callback
//     (gen matches) from a user-nav callback (gen doesn't match).
//   - _evalRequestBatchGen: the gen captured at the MOST RECENT batch eval
//     request. Reset to 0 by user-nav requests so the batch path in
//     onEngineEval doesn't accidentally claim a user-nav callback.
//   - _reviewAnalyzeReturnStep: step to return to after the batch completes
//     (captured at batch start; user nav during batch doesn't change it).
let _reviewAnalyzeStep=-1;
// R195-02b: live-search progress snapshot. Navigation through cached steps
// overwrites _sfDepth/_sfSeldepth, so the review bar's live fallback must read
// a snapshot owned by the search that produced it (kind + step + batch gen).
let _reviewLiveDepth={batch:false,gen:-1,step:-1,depth:0,seldepth:0};

// v1.2.4 round-101 (A方案, 「已分析数」不一致): 「本局已分析数」的单一真源。
//
// 背景：通知栏与复盘界面此前用两个语义不同的量当分子 —— 通知栏用
//   _reviewAnalyzeStep+1（当前批次走到的步序，position），复盘界面用
//   _reviewEvalCache.size（缓存条目总数，count）。二者由 6 个条件触发分歧：
//   优先插队直接改写 _reviewAnalyzeStep；步骤推进与缓存写入不是同一动作；
//   PGN [eval] 注释 / 手动单步 / 终局哨兵值都会写缓存；页面重载后跨局缓存残留；
//   缓存删除与 LRU 淘汰；以及通知栏 1 秒节流 + 相同文本去重。
//
// 本函数返回「reviewStates 覆盖范围内实际有缓存的步数」，即用户真正想看到的
//   「已分析数」。它对上述 6 个条件全部免疫：
//   - 不依赖 _reviewAnalyzeStep（插队不影响）；
//   - 按 0..reviewStates.length-1 逐格 has() 计数（非批次写入也计入，符合语义）；
//   - 越界 key（跨局残留）不在范围内，不计入；
//   - 删除/淘汰后立即反映。
//
// 分母口径不变：reviewStates.length === moveRecords.length + 1（ui.js:3121-3132）。
// v1.2.4 round-116 (P2-28): the count used to be recomputed by scanning
//   0..reviewStates.length-1 on EVERY progress tick (before the notification
//   throttle), i.e. O(N) per tick for a whole analyze-all batch. It is now
//   memoised on (cache mutation generation, reviewStates length) — the cache
//   bumps its generation in set/delete/clear/evict, so a tick that arrives
//   while nothing changed costs one comparison instead of a full scan.
let _reviewAnalyzedCountCache=-1;
let _reviewAnalyzedCountGen=-1;
let _reviewAnalyzedCountLen=-1;
let _reviewAnalyzedCountSet=null;
let _reviewAnalyzedCountSetSize=-1;
// v1.2.4 round-163 (C2-2): single funnel for "this step completed in the CURRENT batch".
// Keeps the set in sync with every cache write path so LRU eviction cannot lose completion.
function _markReviewBatchStepCompleted(step){
  if(typeof step!=='number'||!Number.isInteger(step))return;
  if(step<0)return;
  const _max=(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords))?moveRecords.length:-1;
  if(_max>=0&&step>_max)return;
  if(!_reviewBatchCompletedSteps||typeof _reviewBatchCompletedSteps.add!=='function')return;
  if(!_reviewBatchCompletedSteps.has(step)){
    _reviewBatchCompletedSteps.add(step);
    _reviewAnalyzedCountCache=-1;
  }
}
function _reviewAnalyzedCount(){
  try{
    if(_reviewEvalCache===undefined||!_reviewEvalCache||typeof _reviewEvalCache.has!=='function')return 0;
    const _n=(typeof reviewStates!=='undefined'&&reviewStates&&reviewStates.length>0)?reviewStates.length:0;
    if(_n===0)return 0;
    const _gen=(typeof _reviewEvalCache._mutGen==='function')?_reviewEvalCache._mutGen():-1;
    const _set=(typeof _reviewBatchCompletedSteps!=='undefined')?_reviewBatchCompletedSteps:null;
    const _setSize=(_set&&typeof _set.size==='number')?_set.size:0;
    if(_reviewAnalyzedCountCache>=0&&_reviewAnalyzedCountGen===_gen&&_reviewAnalyzedCountLen===_n
       &&_reviewAnalyzedCountSet===_set&&_reviewAnalyzedCountSetSize===_setSize){
      return _reviewAnalyzedCountCache;
    }
    let _c=0;
    for(let i=0;i<_n;i++){
      if(_reviewEvalCache.has(i)||(_set&&typeof _set.has==='function'&&_set.has(i)))_c++;
    }
    _reviewAnalyzedCountCache=_c;_reviewAnalyzedCountGen=_gen;_reviewAnalyzedCountLen=_n;
    _reviewAnalyzedCountSet=_set;_reviewAnalyzedCountSetSize=_setSize;
    return _c;
  }catch(e){console.warn('[AIBridge] _reviewAnalyzedCount failed:',e?.message?e.message:e);return 0;}
}

// v1.2.4 round-103 (T-01/T-02/T-03): 跨对局键空间净化改为**按步失效**。
//
// round-101 的做法是「整局一个哈希 token，不匹配就 clear()」。缓存本身是**按步序**
//   为键的，所以「整局清空」会连带删掉局面并未改变的步骤 —— 三条真实数据丢失路径：
//   ① 同一局追加一步后 token 变 → 此前已分析且局面未变的步骤全被删；
//   ② importPGN() 写入 [%eval] 后 enterReview() 看到新局 token → 刚导入的评估被删；
//   ③ 升级后 token key 缺失（读出 null）→ null !== tok → 首次进复盘即清空旧缓存。
//
// 正确口径：步 i 的评估只依赖「起始局面 + 第 0..i-1 步走法」。因此
//   · 起始局面变 → 全部失效；
//   · 否则找出**首个分歧走法索引 j**，只删除 key > j。步 j 本身仍然有效 —— 它只
//     依赖第 0..j-1 步，而这些步都未变。
//
// token 格式（存在独立 key，**缓存本体的序列化格式不变**，因此无需迁移）：
//   "<起始局面哈希>:<走法哈希>,<走法哈希>,..."
// 两个 token 的公共前缀长度恰好等于两局一致的走法数 —— 这就是按步失效所需的全部信息。
const _REVIEW_GAME_TOKEN_KEY='Regalia_reviewEvalCacheGame';

// 起始局面取 reviewBaseState：enterReview()（ui.js:4643）与 importPGN()
//   （tablebase.js:1505）都先于本函数赋值。旧实现读 reviewStates[0]，但 enterReview()
//   在绑定前才执行 reviewStates=[]，所以那一分支在这条路径上恒为假 —— 起始局面
//   从未真正参与过比对。
// v1.2.4 round-159 (N35): use the canonical position key, not the 32-bit Zobrist hash —
//   computeHash ignores the Chess960 rook-file fields (round-152 R18) and is not a game-identity key.
function _reviewGameToken(){
  try{
    // v1.2.4 round-175 (P1-07): without a review base there is NO game identity to
    //   claim. Returning the parseable sentinel '0:' made _reviewEvalCacheBindGame()
    //   treat a normal-game export bind as a mismatching game and WIPE the cache.
    if(typeof reviewBaseState==='undefined'||!reviewBaseState)return null;
    let _sh='';
    if(typeof _positionKey==='function')_sh=_positionKey(reviewBaseState);
    else if(typeof computeHash==='function')_sh=String(computeHash(reviewBaseState)>>>0);
    if(!_sh)return null;
    // v1.2.4 round-169 (#22): the start position's halfmove clock is part of the game
    //   identity. Two games with the same board, side and moves but a different starting
    //   clock (e.g. 149 vs 0) have a different 75-move draw status, so a terminal draw
    //   entry cached for one must not be read back for the other. It is kept OUT of
    //   _positionKey() (FIDE repetition identity) and appended as a separate segment so
    //   the canonical start key stays intact.
    const _h=Number(reviewBaseState.halfMoveClock);
    const _hm='|h'+(Number.isFinite(_h)&&_h>0?Math.trunc(_h):0);
    const _n=(typeof moveRecords!=='undefined'&&moveRecords)?moveRecords.length:0;
    const _mv=new Array(_n);
    for(let i=0;i<_n;i++){
      const mr=moveRecords[i];
      let t='';
      if(mr){
        if(mr.notation) t=String(mr.notation);
        else if(mr.san) t=String(mr.san);
        else if(mr.from!==undefined&&mr.to!==undefined) t=String(mr.from)+String(mr.to);
      }
      let h=0;
      for(let k=0;k<t.length;k++)h=(h*31+t.charCodeAt(k))>>>0;
      _mv[i]=h;
    }
    return _sh+_hm+':'+_mv.join(',');
  }catch(e){console.warn('[AIBridge] _reviewGameToken failed:',e?.message?e.message:e);return null;}
}

// 解析 round-103 格式；缺 key 或 round-101/102 的单哈希旧格式一律返回 null，
//   由调用方决定「采用」还是「清空」。
function _parseReviewGameToken(tok){
  if(typeof tok!=='string'||tok==='')return null;
  const _i=tok.indexOf(':');
  if(_i<0)return null;
  let _s=tok.slice(0,_i);
  // v1.2.4 round-169 (#22): optional "|h<n>" start-clock segment. Tokens written before
  //   this round have none (_hm stays null) and remain parseable so the upgrade adopts them.
  let _hm=null;
  const _hp=_s.lastIndexOf('|');
  if(_hp>=0){
    if(!/^\|h\d+$/.test(_s.slice(_hp)))return null;
    _hm=Number(_s.slice(_hp+2));
    _s=_s.slice(0,_hp);
  }
  let _start;
  if(/^\d+$/.test(_s))_start=Number(_s); // legacy Zobrist hash token
  else if(/^[wb](?:[pnbrqk][WB]|\.\.){64}(?:(?:[KQkq][0-7-])|--){4}(?:--|[0-7]{2})$/.test(_s))_start=_s;
  else return null;
  const _rest=tok.slice(_i+1);
  const _mv=[];
  if(_rest!==''){
    const _parts=_rest.split(',');
    for(const _part of _parts){
      if(!/^\d+$/.test(_part))return null;
      _mv.push(Number(_part));
    }
  }
  return {start:_start,moves:_mv,halfmove:_hm};
}

function _reviewEvalCacheReadToken(){
  let _prev=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet){
      _prev=AndroidBridge.persistentGet(_REVIEW_GAME_TOKEN_KEY);
    }
  }catch(e){_prev=null;}
  if(_prev===null||_prev===undefined){
    try{_prev=localStorage.getItem(_REVIEW_GAME_TOKEN_KEY);}catch(e){_prev=null;}
  }
  return (_prev===null||_prev===undefined||_prev==='')?null:String(_prev);
}

// 记录「这份缓存属于当前这一局」。importPGN() 在**成功路径**上也调用它，使随后
//   enterReview() 看到匹配 token 而不再清空刚导入的 [%eval]（T-02）。
// v1.2.4 round-125: keep the in-memory owner in step with the persisted token, so
//   _reviewEvalCacheBindGame() compares against the game the entries belong to.
// v1.2.4 round-154 (N27/N28): the two are separate facts. The IN-MEMORY owner names the
//   game the entries in the map belong to; the PERSISTED token says what reached disk. A
//   failed flush may only hold the persisted copy back — leaving the in-memory owner on the
//   OLD game made the next bind purge again and delete the evals the new game had already
//   computed in the meantime.
function _reviewEvalCacheSetMemoryOwner(tok){
  try{if(typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache.setRecordToken==='function')_reviewEvalCache.setRecordToken(tok);}catch(e){/* best-effort */}
}
function _reviewEvalCachePersistToken(tok){
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSetSync){
      AndroidBridge.persistentSetSync(_REVIEW_GAME_TOKEN_KEY,tok);
    }
  }catch(e){/* best-effort */}
  try{localStorage.setItem(_REVIEW_GAME_TOKEN_KEY,tok);}catch(e){/* best-effort */}
}
function _reviewEvalCacheWriteToken(tok){
  _reviewEvalCacheSetMemoryOwner(tok);
  // v1.2.4 round-176 (B-03): the token must never outrun the cache it names. Flush the
  //   record first; a failed flush leaves the persisted token on the old game so the next
  //   bind still sees the mismatch and retries instead of adopting stale evals.
  let _flushed=false;
  try{_flushed=(typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&typeof _reviewEvalCache._flushSync==='function')&&_reviewEvalCache._flushSync()!==false;}catch(e){console.warn('[AIBridge] eval cache flush failed:',e?.message?e.message:e);}
  if(_flushed)_reviewEvalCachePersistToken(tok);
  return _flushed;
}

function _reviewEvalCacheBindGame(){
  try{
    if(_reviewEvalCache===undefined||!_reviewEvalCache)return;
    const _tok=_reviewGameToken();
    // v1.2.4 round-175 (P1-07): no current game identity (normal game without a
    //   review base, or a token failure) — leave the cache/token untouched.
    if(typeof _tok!=='string'||_tok===''||_tok==='0:')return;
    // v1.2.4 round-124 (B9): the record's own token is authoritative; the separate
    //   key is only a derived cache and is used when no record token exists.
    const _recTok=(typeof _reviewEvalCache.recordToken==='function')?_reviewEvalCache.recordToken():null;
    const _prev=(_recTok!==null&&_recTok!==undefined)?_recTok:_reviewEvalCacheReadToken();
    if(_prev===null){
      // T-03：升级后尚无 token key —— **采用**现有缓存并写入 token。在此处清空
      //   会静默丢掉用户已经付出引擎时间的评估。
      _reviewEvalCacheWriteToken(_tok);
      return;
    }
    const _old=_parseReviewGameToken(_prev);
    if(!_old){
      // round-101/102 的 token 是单个哈希、没有逐走法粒度，无法证明这份缓存属于
      //   哪一局。**清空**：错误评估会误导用户，缺失评估只花引擎时间。
      try{_reviewEvalCache.clear();}catch(e){console.warn('[AIBridge] eval cache purge failed:',e?.message?e.message:e);}
      // v1.2.4 round-104 (T-02): flush BEFORE the token write — see the note on
      //   the main path below. clear() already forces a sync write, but it can
      //   fail (both backends down), and then the token must not get ahead of it.
      // v1.2.4 round-153 (O10): a FAILED flush keeps the old token, so the next bind
      //   still sees the mismatch and retries the purge instead of adopting the cache.
      // v1.2.4 round-154 (N27/N28): the purge landed in memory — claim the current game
      //   there now, so a failed flush below only retries the write.
      _reviewEvalCacheSetMemoryOwner(_tok);
      let _purged=false;
      try{_purged=_reviewEvalCache._flushSync()!==false;}catch(e){console.warn('[AIBridge] eval cache flush failed:',e?.message?e.message:e);}
      if(_purged)_reviewEvalCachePersistToken(_tok);
      return;
    }
    const _cur=_parseReviewGameToken(_tok);
    // Legacy numeric token (pre-round-159 Zobrist hash): adopt the existing cache when its
    //   start hash still matches, so the format upgrade alone does not purge it.
    const _legacyStart=typeof _old.start==='number'&&typeof _cur?.start==='string'
      &&typeof computeHash==='function'&&typeof reviewBaseState!=='undefined'&&reviewBaseState
      &&String(computeHash(reviewBaseState)>>>0)===String(_old.start);
    // v1.2.4 round-169 (#22): a start whose halfmove clock differs is a different game even
    //   when board, side and moves match. Pre-round-169 tokens carry no clock (null) and are
    //   adopted once so a format upgrade does not discard cached evals.
    const _hmDiff=_old.halfmove!==null&&_cur?.halfmove!==null&&_old.halfmove!==_cur?.halfmove;
    if((_old.start!==_cur?.start||_hmDiff)&&!_legacyStart){
      try{_reviewEvalCache.clear();}catch(e){console.warn('[AIBridge] eval cache purge failed:',e?.message?e.message:e);}
    }else{
      const _a=_old.moves,_b=_cur.moves;
      const _n=Math.min(_a.length,_b.length);
      let _j=_n;
      for(let i=0;i<_n;i++){if(_a[i]!==_b[i]){_j=i;break;}}
      if(_j<_a.length||_j<_b.length){
        // 先收集再删除，避免在迭代 keys() 的同时改动 Map。
        const _drop=[];
        try{
          for(const _k of _reviewEvalCache.keys()){if(Number(_k)>_j)_drop.push(_k);}
        }catch(e){console.warn('[AIBridge] eval cache key scan failed:',e?.message?e.message:e);}
        for(const _d of _drop){
          try{_reviewEvalCache.delete(_d);}catch(e){console.warn('[AIBridge] eval cache drop failed:',e?.message?e.message:e);}
        }
      }
    }
    // v1.2.4 round-104 (T-02): the per-key delete() above only arms a 150 ms
    //   DEBOUNCE_MS save (ai-bridge.js:297), while the token write below is
    //   SYNCHRONOUS. If the app is killed before that debounce fires and without
    //   onPause / onStop / onDestroy (which would call _flushReviewEvalCache()),
    //   the disk would hold the NEW token next to the OLD cache — on the next
    //   bind the tokens match, nothing is deleted, and the review page would
    //   show the previous game's evals until the game changes. The token must
    //   never get ahead of the cache mutation, so flush first.
    // v1.2.4 round-153 (O10): the token may only advance after the cache mutation is
    //   durable; otherwise the next bind matches tokens next to the OLD cache and keeps
    //   the previous game's evals. A failed flush leaves the mismatch in place.
    // v1.2.4 round-154 (N27/N28): the mutation above already landed in MEMORY, so the
    //   in-memory owner advances here regardless — only the persisted token waits for the
    //   flush. A retry then writes instead of purging the new game's evals a second time.
    _reviewEvalCacheSetMemoryOwner(_tok);
    let _flushed=false;
    try{_flushed=_reviewEvalCache._flushSync()!==false;}catch(e){console.warn('[AIBridge] eval cache flush failed:',e?.message?e.message:e);}
    if(_flushed)_reviewEvalCachePersistToken(_tok);
  }catch(e){console.warn('[AIBridge] _reviewEvalCacheBindGame failed:',e?.message?e.message:e);}
}
// v1.1.1 Phase 65: Export annotation dialog state for handleBackPress integration
let _pgnExportDialogActive=false;
let _pgnExportDialogDismiss=null;
let _reviewAnalyzeGen=0;
let _evalRequestBatchGen=0;
// v1.2.3 round-44 (T1): per-request dispatch record for the batch analyze-all
//   path. Set at the exact engineEvalDeep dispatch point in _requestBatchEval
//   and consumed (set null) by onEngineEval's batch branch, so a LATE callback
//   from a previous step can no longer be claimed as the current step's result
//   (which cached the wrong step and could flip the eval sign via the new
//   step's _evalForBlackTurn).
let _batchLastDispatched=null; // {step, gen, fen, blackTurn} or null
// v1.2.3 round-44 (T4): consecutive batch-dispatch failure counter (safety-net
//   timeout or engine-not-ready). Reset on successful dispatch/callback; at 3
//   consecutive failures the batch is terminated instead of ghost-looping.
let _batchConsecutiveFail=0;
// v1.2.4 round-166 (B11): _batchWriteMode is declared above the eval-cache constructor.
// v1.0.4 Rev24 NEW: Human player's custom name (rename feature).
// Loaded from persistent storage at module init. When non-null, used in:
//   - Player bar display (ui.js)
//   - PGN [White "..."] / [Black "..."] tags (_buildPGNString)
//   - PGN cache archives and clipboard copies
// Persists across sessions via AndroidBridge.persistentSet('Regalia_humanName', ...).
let _humanPlayerName=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setHumanPlayerName(v){
  _humanPlayerName=v;
  // v1.2.4 round-141: importPGN persists the imported name, so the rollback accessor must
  //   put the persisted key back too -- memory-only left the imported name in storage and
  //   it came back on the next launch. persistentSet(key,null) removes the key.
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentSet)AndroidBridge.persistentSet('Regalia_humanName',v==null?null:v);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}
// v1.0.4 Rev24 NEW: Explicit player names from PGN import.
// When set (non-null), _buildPGNString uses these verbatim for [White]/[Black]
// instead of the default "你"/"AI对手". Cleared by startGame().
// v1.2.3 round-37 (SonarCloud S6645): removed `= undefined` initializers —
//   `let x;` is already undefined by default; explicit `= undefined` is
//   redundant and can mislead readers into thinking there's special semantics.
let playerWhite;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPlayerWhite(v){playerWhite=v;}
let playerBlack;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPlayerBlack(v){playerBlack=v;}
// v1.0.4 Rev24: Load _humanPlayerName from persistent storage at module init.
// This runs synchronously, so the name is available before the first render.
try{
  if(typeof AndroidBridge!=='undefined'&&AndroidBridge.persistentGet){
    const _savedName=AndroidBridge.persistentGet('Regalia_humanName');
    if(_savedName&&typeof _savedName==='string'&&_savedName.trim()){
      _humanPlayerName=_savedName.trim();
    }
  }
}catch(e){console.warn('[AIBridge] load humanPlayerName failed:',e.message);}
// Declared globals for strict compliance
let scannedEngines=[];
let _pendingSwitchPath=null;
// Cached multiPV setting from engine config — avoids JNI call per progress tick
let _cachedMultiPV=1;
// v1.2.4 round-120 (R120-01): the cap check added in R117-04 must not drop lines
//   before the cap has been synced from the persisted settings. On a cold start
//   the user can request a hint without ever opening the engine settings, so
//   _cachedMultiPV is still 1 while the native search emits index 2..N — the
//   check then silently discarded them and the hint bar showed only line 1.
let _multiPVCapSynced=false;
// v1.2.3 round-30 (robustness): generation token for onSettingsImported's
//   safety-net setTimeout closures. Incremented on each new import so any
//   pending closures from a previous import become no-ops.
let _settingsImportGen=0;
// v1.2.4 round-98 (Sonar PR#68 failure #12, Reliability BLOCKER): route the
//   cross-module increment through this accessor (round-93 pattern); the
//   single lexical binding is unchanged, per-file analysis sees only a call.
function _bumpSettingsImportGen(){_settingsImportGen=Math.trunc(_settingsImportGen)+1;return _settingsImportGen;}
// v1.2.4 round-155 (N23/N24): generation of the settings panel when the current import was
//   requested; a panel reopened during the import gets a newer one from openEngineConfig().
let _settingsImportPanelGen=0;
// v1.2.4 round-155 (N50/N51): identity (Java generation) of the settings read in flight.
let _settingsImportReadGen=0;

// ===================== HAPTIC FEEDBACK MANAGER =====================
// 5-level compatibility degradation chain for haptic feedback
// Level 1: Android 16+ (API 35+) — PWLE (Piecewise Linear Envelope) segmented vibrations
// Level 2: Android 12+ (API 31+) — Prebaked preset effects (click, heavy_click, etc.)
// Level 3: Android 8+ (API 26+)  — OneShot custom amplitude vibrations
// Level 4: Legacy                — vibrate(milliseconds)
// Level 5: No vibrator           — Silent fallback
const HapticManager = (function() {
  const THROTTLE = {
    BUTTON_PRESS: 50,
    PIECE_SELECT: 50,
    PIECE_MOVE: 35,
    PIECE_CAPTURE: 50,
    // v1.0.8 PHASE 26: piece-specific haptics (throttled like PIECE_MOVE)
    // v1.0.8 PHASE 27: added knight/bishop/rook — all six pieces now have
    //   distinct, personality-matched haptic feedback.
    PAWN_MOVE: 35,
    KNIGHT_MOVE: 45,
    BISHOP_MOVE: 40,
    ROOK_MOVE: 50,
    QUEEN_MOVE: 60,
    KING_MOVE: 60,
    SLIDER_DRAG: 35,
    TAB_SWITCH: 50,
    TOGGLE_ON: 50,
    TOGGLE_OFF: 50,
    CHECK_ALERT: 100,
    GAME_OVER: 200,
    // v1.0.8 PHASE 41: added CASTLE and PROMOTION (were missing, defaulted to 50ms)
    CASTLE: 100,
    PROMOTION: 200
  };

  let _lastFireTime = {};
  let _apiLevel = 0;
  let _hasVibrator = false;
  let _userEnabled = true;

  function _init() {
    try {
      if (typeof AndroidBridge !== 'undefined') {
        _apiLevel = AndroidBridge.getApiLevel ? AndroidBridge.getApiLevel() : 0;
        _hasVibrator = AndroidBridge.hasVibrator ? AndroidBridge.hasVibrator() : false;
        _userEnabled = AndroidBridge.isHapticEnabled ? AndroidBridge.isHapticEnabled() : true;
      }
    } catch(e) { console.warn('HapticManager init error:', e); }
  }

  function _throttle(type) {
    const now = Date.now();
    const last = _lastFireTime[type] || 0;
    const minInterval = THROTTLE[type] || 50;
    if (now - last < minInterval) return false;
    _lastFireTime[type] = now;
    return true;
  }

  function fire(type) {
    if (!_userEnabled || !_hasVibrator) return;
    if (!_throttle(type)) return;
    try {
      if (typeof AndroidBridge !== 'undefined' && AndroidBridge.performHaptic) {
        AndroidBridge.performHaptic(type);
      }
    } catch(e) { /* silent */ }
  }

  function refreshSettings() {
    // v1.0.8 PHASE 49: re-detect _hasVibrator too. The IIFE-time _init() may
    //   run before AndroidBridge is injected (the WebView's JavascriptInterface
    //   is attached synchronously, but on some ROMs the bridge object is not
    //   visible to the very first script execution). If _hasVibrator stayed
    //   false forever, haptics were permanently disabled even when the device
    //   has a vibrator and the user enabled haptics. refreshSettings is called
    //   from onEngineReady / settings import, both of which fire after the
    //   bridge is guaranteed available.
    try {
      if (typeof AndroidBridge !== 'undefined') {
        if (AndroidBridge.isHapticEnabled) _userEnabled = AndroidBridge.isHapticEnabled();
        if (AndroidBridge.hasVibrator) _hasVibrator = AndroidBridge.hasVibrator();
        if (AndroidBridge.getApiLevel) _apiLevel = AndroidBridge.getApiLevel();
      }
    } catch(e) {console.warn('[HapticManager] init failed:',e.message);}
  }

  // Initialize on creation
  _init();

  // v1.2.3 round-30 (redundant): removed `_init` from the exported API.
  //   It was only ever called once internally (above) and no external
  //   caller invoked HapticManager._init(). Keeping it exposed created dead
  //   API surface and a maintenance trap.
  return { fire, refreshSettings };
})();

// Stale eval detection: incremented by _resetEvalState() when game state changes,
// captured by requestEngineEval() when a fresh eval is requested.
// Prevents stale onEngineEval callbacks from overwriting _sfEval with wrong-position data.
// Uses monotonic counter instead of boolean to avoid race conditions in multi-thread
// environment (Java callbacks can interleave with JS main thread).
let _evalStaleGen=0;  // Generation counter — stale if onEngineEval's gen < current
let _evalRequestGen=0; // Generation at time of last requestEngineEval() call
// v1.2.3 round-44 (G1): gen of the most recent ACTUALLY DISPATCHED user-nav
//   eval. onEngineEval drops callbacks when _evalRequestGen !== this value —
//   the debounce/fast paths can bump _evalRequestGen without ever dispatching,
//   which previously let a superseded request's late callback through.
let _evalLastDispatchedGen=0;
// v1.2.3 round-52 (T5): fen of the most recent ACTUALLY DISPATCHED user-nav
//   eval — the position identity of that request. The gen-only check in
//   onEngineEval becomes an IDENTITY once a newer request has been dispatched
//   (both globals then hold the new gen), so a late callback from the
//   PREVIOUS position passed every check and was displayed (and, in review
//   mode, cached) as the new position's eval — "after a fast move the engine
//   still shows the previous move's evaluation". Java echoes the request's
//   fen back as onEngineEval's 8th param (round-49 T1); comparing it against
//   this record rejects cross-position stale callbacks deterministically.
//   Set ONLY at real dispatch points (same discipline as _evalLastDispatchedGen).
let _evalLastDispatchedFen=null;
// v1.2.3 round-52 (T5): small ring of recent REVIEW-MODE user-nav dispatches
//   ({fen, step, states}). When a fen-mismatched (superseded) callback arrives
//   in review mode, the ring identifies the step the result ACTUALLY belongs
//   to so it can still be cached there — preserving v1.1.1 Phase 59.3's
//   cache-stale-results intent without poisoning the CURRENT step's entry.
//   `states` pins each entry to its reviewStates generation (reference
//   equality), so a late callback from a previous review session can never
//   write into the new session's cache. Bounded at 8: the 300ms user-nav
//   debounce means at most a couple of dispatches can still be in flight.
let _evalRecentDispatches=[];
// v1.0.7 PHASE 19 (bug fix): Capture the mode at request time so onEngineEval
// can reject cross-mode stale callbacks. Previously, a review-mode eval callback
// still in flight after exitReview() would pass the normal-mode gen check
// (both gens equal in normal mode) and overwrite the correct game-position eval
// with the wrong review-position eval for up to 30s.
let _evalRequestReviewMode=false;
// v1.0.4 Rev44: Safety timer for eval requests — prevents eval bar from
// getting stuck at "分析中" if the engine doesn't respond.
let _evalSafetyTimerId=null;
// v1.2.3 round-58b: consecutive AUTO-RETRIES of the current manual eval after
//   true engine silence (see _armEvalSafetyTimer). Reset to 0 on every fresh
//   user-nav dispatch; the auto-retry path deliberately does NOT reset it, so
//   a wedged engine can never loop forever.
let _manualEvalAutoRetries=0;
// v1.2.3 round-58b: shared manual-eval watchdog (review 45s / normal 30s).
//   THE TIMER MEASURES TRUE ENGINE SILENCE, NOT ELAPSED TIME: onEngineProgress
//   re-arms it on every tick, so a healthy-but-slow search is never cut. When
//   it fires, the search was genuinely lost (wedged engine, swallowed
//   bestmove) — clear the stuck loading state and, in review mode,
//   auto-re-dispatch the SAME recorded search ONCE (bounded by
//   _manualEvalAutoRetries). The re-dispatch reuses _evalLastDispatchedFen and
//   keeps the gens untouched, so the retried callback passes every
//   staleness check exactly as the original would have.
function _armEvalSafetyTimer(isReview){
  if(_evalSafetyTimerId)clearTimeout(_evalSafetyTimerId);
  _evalSafetyTimerId=setTimeout(function(){
    _evalSafetyTimerId=null;
    if(!_evalLoading)return;
    console.warn('Eval safety timer: engine silent for '+(isReview?45:30)+'s, resetting'+(isReview?' + auto-retry':''));
    _evalLoading=false;_sfEvalReady=false;
    _updateAllEvalDisplays();
    if(isReview&&typeof reviewMode!=='undefined'&&reviewMode&&_manualEvalAutoRetries<1
       &&typeof _reviewEvalRequestedStep!=='undefined'&&typeof reviewStep!=='undefined'
       &&_reviewEvalRequestedStep===reviewStep
       &&typeof _engineReady!=='undefined'&&_engineReady
       &&typeof _evalLastDispatchedFen==='string'&&_evalLastDispatchedFen
       &&typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
      _manualEvalAutoRetries++;
      try{
        _evalLoading=true;
        _updateAllEvalDisplays();
        if(typeof AndroidBridge.engineEvalDeep==='function'){AndroidBridge.engineEvalDeep(_evalLastDispatchedFen);}
        else{AndroidBridge.engineEval(_evalLastDispatchedFen);}
        _armEvalSafetyTimer(true); // watchdog for the retried search
      }catch(e){console.error('eval auto-retry dispatch error:',e);_evalLoading=false;_updateAllEvalDisplays();}
    }
  },isReview?45000:30000);
}

// v1.2.4 round-176 (B-02): every discard branch of onEngineEval must settle the
//   manual-eval bookkeeping — a dropped callback delivers no result, so the loading
//   flag and the watchdog are cleared and the eval displays are refreshed. The
//   round-100 T-30 mode-mismatch branch already did this inline; the three stale
//   branches below now share this helper.
function _settleDiscardedEngineEval(){
  _evalLoading=false;
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  try{if(typeof _updateAllEvalDisplays==='function')_updateAllEvalDisplays();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}

let _toastTimer=0;
// v1.2.3 round-30 (perf): track the inner 300ms removal timer so rapid
//   showToast() calls don't leave orphaned timers that fire on already-
//   detached toast nodes (harmless but wasteful).
let _toastRemoveTimer=0;
// v1.0.8 PHASE 22 supplement: Smart toast sound — auto-detect success/error
//   from the message's i18n key pattern and play a matching sound.
//   - "已复制/已导出/已保存/copied/exported/saved" → playCopy (清脆叮声)
//   - "失败/错误/超时/不可用/拒绝/failed/error/timeout/unavailable/rejected" → playError (低沉错误音)
//   - Otherwise → no sound (avoid sound fatigue for neutral toasts)
// This avoids modifying all 76 showToast call sites; the sound is inferred
// from the message content. The detection is conservative — only plays sound
// for clearly-successful or clearly-failed operations.
function _playToastSound(msg){
  try{
    if(soundOn === undefined||!soundOn)return;
    if(typeof playSound!=='function')return;
    const m=String(msg||'');
    // Success keywords (Chinese + English i18n values)
    if(/已复制|已导出|已保存|copied|exported|saved|成功/i.test(m)){
      playSound('copy');
      return;
    }
    // Error keywords
    if(/失败|错误|超时|不可用|拒绝|无法|不能|failed|error|timeout|unavailable|rejected|unable/i.test(m)){
      playSound('error');
      return;
    }
    // Neutral toast — no sound
  }catch(e){console.warn('[Toast] showToast failed:',e.message);}
}
function showToast(msg,duration=3750){
  _playToastSound(msg);
  const old=document.getElementById('_toast');
  if(old)old.remove();
  if(_toastTimer)clearTimeout(_toastTimer);
  // v1.2.3 round-30 (perf): clear the inner removal timer too — without this,
  //   a rapid second showToast() leaves the first toast's 300ms removal timer
  //   armed, which fires on the (already-removed) first toast node.
  if(_toastRemoveTimer)clearTimeout(_toastRemoveTimer);
  const t=document.createElement('div');
  t.id='_toast';
  // v1.2.4 round-180 (A05): toast messages are announced politely by screen
  //   readers (role=status / aria-live=polite) without stealing focus.
  t.setAttribute('role','status');
  t.setAttribute('aria-live','polite');
  t.style.cssText='position:fixed;bottom:60px;left:50%;transform:translateX(-50%);background:var(--overlay-card-bg);color:var(--text);padding:10px 24px;border-radius:6px;font-size:.85rem;z-index:10000;border:1px solid var(--border2);box-shadow:var(--panel-shadow);pointer-events:none;opacity:0;transition:opacity .3s;font-family:system-ui,-apple-system,sans-serif';
  t.textContent=msg;
  document.body.appendChild(t);
  requestAnimationFrame(()=>{t.style.opacity='1'});
  _toastTimer=setTimeout(()=>{
    t.style.opacity='0';
    _toastRemoveTimer=setTimeout(()=>{
      t.remove();
      _toastRemoveTimer=0;
    },300);
    _toastTimer=0;
  },duration);
}

// Update the foreground service notification with engine process info.
// This prevents the OS from killing the engine process on aggressive
// memory managers (Xiaomi HyperOS 3, etc.) by keeping the notification
// actively updated with real-time engine status.
let _lastNotificationInfo='';
let _notificationThrottleTimer=0;
let _pendingNotificationInfo=''; // v1.0.7 PHASE 19: buffer last info during throttle window
function _updateEngineNotification(info){
  if(!info)return;
  // v1.2.4 round-155 (N18): record the pending value BEFORE the delivered-state dedup —
  //   a Ready matching the last delivered state must still cancel a pending error update.
  if(_notificationThrottleTimer){
    _pendingNotificationInfo=info;
    return;
  }
  if(info===_lastNotificationInfo)return;
  // v1.0.7 BUG FIX:
  // Previously the cache was updated BEFORE the throttle check, so when a
  // second change arrived during the throttle window we'd early-return on the
  // (already-stale) cache compare and never push the new value to the system
  // notification. After the throttle timer expired, a subsequent call with
  // the same new value would be skipped because the cache already held it —
  // the notification bar was stuck on the first value seen.
  // Fix: only update the cache when we actually push the notification.
  // Throttle: update notification at most once per second.  Do not commit
  // _lastNotificationInfo here: a throwing or absent bridge has not displayed
  // anything, so the identical info must remain eligible for a later retry.
  _notificationThrottleTimer=setTimeout(function(){
    _notificationThrottleTimer=0;
    // v1.0.7 PHASE 19: Flush any pending info that arrived during the throttle window
    if(_pendingNotificationInfo&&_pendingNotificationInfo!==_lastNotificationInfo){
      _updateEngineNotification(_pendingNotificationInfo);
    }
    _pendingNotificationInfo='';
  },1000);
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge.updateEngineNotification){
      const _delivered=AndroidBridge.updateEngineNotification('Stockfish 19 · '+info);
      // R-18: the dedup cache is a delivery receipt, not merely a last-attempt
      // marker. Commit it only after the native call returns successfully.
      // v1.2.4 round-122 (R122-08): 原生方法现在返回是否真的投递成功；显式 false（服务未运行或
      //   通知投递失败）时不提交，同一状态之后还能重试。undefined 视为旧原生实现，保持原行为。
      if(_delivered!==false)_lastNotificationInfo=info;
    }
  }catch(e){console.warn('[AIBridge] updateEngineNotification failed:',e.message);}
}

// Unified AndroidBridge call wrapper — prevents Native exceptions from hanging JS state
// @param {function} fn - Function receiving AndroidBridge object
// @param {function} [fallback] - Optional fallback when bridge unavailable
// @param {boolean} [requireEngine] - If true, only call fn when engine is ready (default: false — opt-in)
function _bridgeCall(fn,fallback,requireEngine){
  try{
    if(typeof AndroidBridge!=='undefined'){
      // v1.2.4 round-152 (R42): opt-in guard — all 18 existing callers pass false,
      //   so this change preserves behaviour while preventing future omissions from
      //   silently skipping callbacks.
      if(requireEngine!==true||(typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady())){
        return fn(AndroidBridge);
      }
    }
  }catch(e){console.error('Bridge call error:',e);}
  if(typeof fallback==='function')return fallback();
  return null;
}

// v1.2.3 round-36 (dedup + robustness): canonical "hard-stop the engine"
//   helper. Replaces 3 inline blocks (ui-gameflow.js:290-298,
//   ui-interactions.js:1488-1494, ui.js:5466-5470) that each implemented
//   the same logic with subtle inconsistencies:
//   - ui.js:5466 was MISSING the sendToEngine('stop') fallback for older
//     builds without engineStop() — the priority-stop would silently
//     no-op on those builds. This helper closes that gap.
//   - ui-interactions.js:1488 used `AndroidBridge.sendToEngine` (truthy
//     check) instead of `typeof AndroidBridge.sendToEngine==='function'`.
//     Both work in practice, but the typeof check is the project's
//     consistent pattern (per round-11 resilience design).
//   - ui-gameflow.js:290 gated on isEngineReady() first; the other two
//     didn't. This helper does NOT gate on isEngineReady() (the callers
//     that need that gate already check it before calling).
// Use this for game-over / resign / priority-preempt / clock-expiry
//   paths where the bestmove must be discarded. NOT for soft-stop during
//   normal flow.
function _engineStopHard(){
  try{
    if(typeof AndroidBridge!=='undefined'){
      if(typeof AndroidBridge.engineStop==='function'){AndroidBridge.engineStop();return;}
      if(typeof AndroidBridge.sendToEngine==='function'){AndroidBridge.sendToEngine('stop');}
    }
  }catch(e){console.warn('[AIBridge] engineStop failed:',e?.message?e.message:e);}
}

// Loading overlay for engine initialization — progress is REAL, driven by onEngineProgress callbacks
let _loadingPct=0;
// v1.0.8 PHASE 22: Light/Dark mode detection for the loading overlay's king icon.
// Dark mode (default): white king ♔ with white-piece styling (silver body + dark stroke).
// Light mode: black king ♚ with black-piece styling (dark body + light gold stroke).
// Matches the main header's king icon (see ui.js render()).
// The piece styling matches the on-board pieces exactly (same color, stroke, glow).
function _isLightMode(){
  try{
    // v1.0.8 PHASE 22 (bug fix): 优先使用 AndroidBridge.isSystemDarkMode()。
    // WebView 的 prefers-color-scheme 传递依赖 APP 主题的 isLightTheme 属性，
    // 而 APP 使用 Theme.NoTitleBar（非 DayNight），isLightTheme 不随系统切换。
    // 在某些 OEM ROM（如小米澎湃 OS 3）上，prefers-color-scheme 可能始终为 dark，
    // 导致系统全局设为浅色模式时 APP 仍显示深色。
    // 通过 AndroidBridge.isSystemDarkMode() 直接读取 UiModeManager，确保可靠切换。
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isSystemDarkMode==='function'){
      return !AndroidBridge.isSystemDarkMode();
    }
    // 回退：使用 CSS 媒体查询（适用于 AndroidBridge 不可用时，如桌面调试）
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  }catch(e){
    // 最终回退：默认深色模式（与原设计一致）
    // v1.2.3 round-37 (SonarCloud S7718): nested catch uses `error` (not
    //   `e2`) per the project's modern catch-param naming convention.
    try{
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    }catch(error){return false;}
  }
}
function _loadingKingIconHTML(){
  // v1.2.4 round-162 (A1): shared _kingGlyphHTML() from game-logic.js — one renderer
  // for board pieces, header crests and the loading overlay (full font stack,
  // weight 400, -webkit-font-variant-emoji).
  const color=_isLightMode()?'black':'white';
  return '<div style="margin-bottom:16px;line-height:1">'+_kingGlyphHTML(color,'4')+'</div>';
}
function _showLoadingOverlay(){
  // v1.2.4 round-162 (G): reset the one-way latch so a re-shown overlay can hide again.
  _loadingOverlayHiding=false;
  if(typeof window!=='undefined'&&window._loadingErrorHideTimer){clearTimeout(window._loadingErrorHideTimer);window._loadingErrorHideTimer=null;}
  if(document.getElementById('_loadingOverlay'))return;
  const lo=document.createElement('div');lo.id='_loadingOverlay';
  // v1.2.4 round-180 (A05): the loading overlay is a polite status region
  //   (named + tabindex=-1 so focus/AT can land on it without entering tab order).
  lo.setAttribute('role','status');
  lo.setAttribute('aria-label',T('loading_ui'));
  lo.setAttribute('tabindex','-1');
  // v1.0.8 PHASE 22: overlay background uses CSS var so it follows light/dark theme
  lo.style.cssText='position:fixed;inset:0;background:var(--overlay-bg);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:99999;font-family:system-ui,-apple-system,sans-serif';
  lo.innerHTML=`${_loadingKingIconHTML()}<div style="font-size:1.3rem;font-weight:900;color:var(--accent2);letter-spacing:2px;margin-bottom:12px">${T('loading_title')}</div><div id="_loadingStatus" style="color:var(--muted);font-size:.85rem;margin-bottom:20px">${T('loading_ui')}</div><div style="width:200px;height:4px;background:var(--input-bg);border-radius:2px;overflow:hidden;position:relative"><div id="_loadingBar" style="width:0%;height:100%;background:linear-gradient(90deg,var(--accent),var(--accent2));border-radius:2px;transition:width .4s cubic-bezier(.4,0,.2,1)"></div></div><div id="_loadingPct" style="color:var(--accent2);font-size:.7rem;margin-top:8px;font-weight:700;letter-spacing:1px">0%</div>`;
  document.body.appendChild(lo);
  _loadingPct=0;
}
function _updateLoadingStatus(msg,pct){
  const s=document.getElementById('_loadingStatus');
  if(s)s.textContent=msg;
  if(pct!=null){
    _loadingPct=Math.min(100,Math.max(0,Math.round(pct)));
    const b=document.getElementById('_loadingBar');
    if(b)b.style.width=_loadingPct+'%';
    const p=document.getElementById('_loadingPct');
    if(p)p.textContent=_loadingPct+'%';
  }
}
let _loadingOverlayHiding=false;
function _hideLoadingOverlay(){
  // v1.2.4 round-162 (G): this function no longer writes "engine ready / 100%".
  // The success status is written ONLY by onEngineReady(); every terminal error /
  // timeout / skip path sets its own status text before calling this.
  if(_loadingOverlayHiding){return;}_loadingOverlayHiding=true;
  const lo=document.getElementById('_loadingOverlay');
  if(lo){lo.style.opacity='0';lo.style.transition='opacity .5s';setTimeout(()=>{if(lo.parentNode)lo.remove();},500);}
  // v1.2.3 round-19: the board becomes visible once the overlay finishes
  //   fading out — fire the one-time anti-shake hint even if no render
  //   follows soon (e.g. a long first AI think). typeof guard per the
  //   cross-module convention (the helper is defined in ui.js, which loads
  //   after this module); the helper's own flag prevents double-firing.
  setTimeout(function(){
    try{if(typeof _maybeShowBoardDebounceHint==='function')_maybeShowBoardDebounceHint();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  },600);
}
// v1.0.8 PHASE 22 (bug fix): Apply system dark/light theme to <html> via
// data-theme attribute. This works on ALL devices (including Xiaomi HyperOS 3
// where prefers-color-scheme may be stuck on dark). CSS uses both
// @media(prefers-color-scheme:light) AND html[data-theme="light"] selectors.
// Called once at startup; the attribute persists for the app lifetime.
// If the system theme changes while the app is running, the user must restart
// the app (acceptable — theme changes are infrequent).
function _applySystemTheme(){
  try{
    const isLight=_isLightMode();
    document.documentElement.dataset.theme = isLight?'light':'dark'; // v1.2.3 (S7761): dataset API
  }catch(e){
    // Fallback: default dark theme (no attribute = dark :root variables)
  }
}
// Show loading overlay immediately — real progress comes from onEngineProgress callback
_applySystemTheme();
_showLoadingOverlay();

// CRITICAL FIX: Multi-layer startup protection to prevent infinite loading screen
// Layer 1: Self-init — call AndroidBridge.initEngine() when DOM is ready
// This ensures engine init starts even if onPageFinished doesn't fire properly
let _engineInitAttempted=false;
function _attemptEngineInit(){
  if(_engineInitAttempted)return;
  _engineInitAttempted=true;
  // v1.1.2 Phase 70: removed debug console.log (production cleanup)
  // Request POST_NOTIFICATIONS permission on Android 13+ before starting engine.
  // This is required for the foreground service notification that keeps the engine alive.
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.requestNotificationPermission==='function'){
      AndroidBridge.requestNotificationPermission();
    }
  }catch(e){console.warn('[AIBridge] requestNotificationPermission failed:',e.message);}
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.initEngine==='function'){
      AndroidBridge.initEngine();
      // v1.2.4 round-162 (D): hydrate the persisted strength right after the bridge
      // is confirmed present (never fabricate a fallback on failure).
      try{if(typeof _hydrateStrengthFromNative==='function')_hydrateStrengthFromNative();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    }else{
      console.warn('AndroidBridge.initEngine not available');
      // v1.2.4 round-95 (C4): the bridge was absent. Re-arm the guard so a
      //   later user-initiated Retry (or DOMContentLoaded) can actually
      //   re-enter _attemptEngineInit(). A successful call keeps the flag
      //   true, preserving startup de-duplication.
      _engineInitAttempted=false;
    }
  }catch(e){
    console.error('Engine init call failed:',e);
    _engineInitAttempted=false;
  }
}
// v1.2.4 round-100 (T-04): USER-INITIATED retry entry point.
//   _attemptEngineInit() above is the STARTUP path and is guarded by
//   _engineInitAttempted, so the immediate call + the DOMContentLoaded
//   listener + the bridge-missing fallback can never start the engine
//   twice (that de-duplication MUST be preserved).
//   The round-94 "Reconnect / Later" dialog, however, is shown when the
//   engine RE-CREATION threw (MainActivity.java:618-634) — a case where
//   AndroidBridge.initEngine() had ALREADY been called successfully at
//   startup, so _engineInitAttempted is still true and a plain
//   _attemptEngineInit() call from the dialog's Retry button was a
//   NO-OP (the user could retry forever with no effect).
//   This entry point re-arms the flag EXPLICITLY and then runs the very
//   same guarded function, so the startup de-duplication is intact and
//   the user's retry actually re-runs the initialization.
function _retryEngineInit(){
  _engineInitAttempted=false;
  _attemptEngineInit();
}
// Try immediately (for already-loaded pages) and also on DOMContentLoaded
_attemptEngineInit();
if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',_attemptEngineInit);
}else{
  _attemptEngineInit(); // DOM already ready
}

// Layer 2: Fallback — hide loading overlay after 25s even if engine hasn't responded
let _loadingFallbackTimerId=setTimeout(function(){
  _loadingFallbackTimerId=null;
  if(!_loadingOverlayHiding&&document.getElementById('_loadingOverlay')){
    console.warn('Engine init timeout (25s) — hiding loading overlay');
    // v1.2.4 round-162 (G): a timeout is NOT "engine ready" — show the timeout text first.
    try{_updateLoadingStatus(T('engine_loading_timeout'),_loadingPct);}catch(e){}
    _hideLoadingOverlay();
    // Render UI after hiding loading overlay
    render();
    if(!_engineReady) showToast(T('engine_loading_timeout'));
  }
},25000);

// Layer 3: Emergency fallback — force hide after 35s no matter what
let _emergencyFallbackTimerId=setTimeout(function(){
  _emergencyFallbackTimerId=null;
  if(document.getElementById('_loadingOverlay')){
    console.error('EMERGENCY: Force hiding loading overlay after 35s');
    _loadingOverlayHiding=true;
    const lo=document.getElementById('_loadingOverlay');
    if(lo){lo.style.opacity='0';lo.style.transition='opacity .3s';setTimeout(()=>{if(lo?.parentNode)lo.remove();},300);}
    render();
    if(!_engineReady) showToast(T('engine_init_failed'));
  }
},35000);

// Layer 4: Click to skip — allow user to dismiss loading screen manually
(function _makeLoadingClickable(){
  // v1.2.3 round-44 (#93): _showLoadingOverlay() creates the overlay element
  //   synchronously just above, so try a direct lookup FIRST and attach the
  //   click handler immediately — the old 200ms-interval-only approach left a
  //   0-200ms dead window in which taps on the overlay did nothing.
  function _attachSkipHandler(lo){
    lo.style.cursor='pointer';
    lo.title=T('click_skip_loading');
    lo.addEventListener('click',function(e){
      if(!_loadingOverlayHiding){
        // v1.1.2 Phase 70: removed debug console.log (production cleanup)
        _hideLoadingOverlay();
        showToast(T('engine_skip'));
        render();
        // Clear all fallback timers
        if(_loadingFallbackTimerId){clearTimeout(_loadingFallbackTimerId);_loadingFallbackTimerId=null;}
        if(_emergencyFallbackTimerId){clearTimeout(_emergencyFallbackTimerId);_emergencyFallbackTimerId=null;}
      }
    });
  }
  const loNow=document.getElementById('_loadingOverlay');
  if(loNow){_attachSkipHandler(loNow);return;}
  // Fallback: poll with a hard cap (25 ticks x 200ms = 5s) in case the overlay
  //   isn't in the DOM yet (e.g. _showLoadingOverlay threw before appending).
  // v1.2.3 round-30 (robustness): cap polling at 25 iterations (5s). If the
  //   loading overlay never appears, the interval would otherwise leak
  //   forever. After 5s, clear the interval regardless.
  let _ticks=0;
  const MAX_TICKS=25;
  const loCheck=setInterval(()=>{
    _ticks++;
    const lo=document.getElementById('_loadingOverlay');
    if(lo){
      clearInterval(loCheck);
      _attachSkipHandler(lo);
    }else if(_ticks>=MAX_TICKS){
      clearInterval(loCheck);
    }
  },200);
})();
// v1.0.2 FEATURE (audit): extracted PGN-building logic into _buildPGNString() so
// it can be shared by copyMoveHistory (clipboard) and exportPGNToFile (SAF file).
// v1.0.4 STANDARDIZATION: PGN output now follows the 1994 PGN spec strictly:
//   - Seven-Tag Roster (Event/Site/Date/Round/White/Black/Result) always emitted
//   - [Variant "Chess960"] + [SetUp "1"] + [FEN "..."] for Chess960 games
//   - [SetUp "1"] + [FEN "..."] for non-standard starting positions
//   - [%eval ...] annotation tags inside comments (Lichess/Chessbase convention)
//   - [%clk ...] annotation tags when clock times are available
//   - Result terminator always appended at end of movetext
//   - Tags and movetext separated by exactly one blank line (spec §3)

// v1.0.4 LATEST: Build the AI opponent's display name with difficulty level suffix.
//   Levels 1-6: "AI对手 Lv.N" (zh) / "AI Opponent Lv.N" (en)
//   Level 7 (Skill Level): "AI对手 SL" / "AI Opponent SL"
//   Level 8 (Custom): "AI对手 Custom" / "AI Opponent Custom"
// v1.0.6 NEW: When level is 7 (SL mode), append the actual Skill Level value
//   from the engine config (e.g. "SL20" when skill level is 20). This makes
//   the PGN [White]/[Black] tags and the in-game AI opponent bar carry the
//   concrete strength value, which is useful for archival and review.
function _aiOpponentNameWithLevel(){
  const baseName=T('ai_opponent');
  let levelSuffix='';
  try{
    const effLevel=(typeof getEffectiveAILevel==='function')?getEffectiveAILevel():4;
    if(effLevel>=1&&effLevel<=6){
      levelSuffix=' Lv.'+effLevel;
    }else if(effLevel===7){
      // v1.0.6: Append the actual skill level value (0-20). Default to 20
      // if engineSettingsData is unavailable (e.g. before engine init).
      let _sl=20;
      try{
        if(typeof engineSettingsData!=='undefined'&&engineSettingsData&&engineSettingsData.skillLevel!=null){
          _sl=engineSettingsData.skillLevel;
        }else if(typeof AndroidBridge!=='undefined'&&AndroidBridge.getEngineSkillLevel){
          _sl=AndroidBridge.getEngineSkillLevel();
        }
      }catch(_e){}
      levelSuffix=' SL'+_sl;
    }else if(effLevel===8){
      levelSuffix=' '+(T('manual_config')||'Custom').replace(/^⚙️\s*/,'');
    }
  }catch(e){/* fallback: no suffix */}
  return baseName+levelSuffix;
}
//   - Movetext wrapped at ~78 columns (spec recommendation)
// v1.0.4 Rev24: Added forceIncludeVariations parameter. When true, variations
// are ALWAYS included in the output PGN regardless of the showVariations UI
// toggle. This is used by _pgnCacheSaveCurrent() so the saved PGN archive
// contains the complete game record (variations + comments + eval tags).
// v1.1.1 Phase 59 Task 59.2/59.4/59.5: Helper for dedup-checking whether a
//   target text fragment (e.g. "White resigns", "[Initial position] 均势 ...")
//   is already present in either the freshly-built commentParts array OR the
//   imported mr.comment string. The check is whitespace-tolerant (collapses
//   runs of whitespace before substring matching) so minor formatting
//   differences between exports don't defeat the dedup.
//   @param {string[]} commentParts — freshly-built comment fragments
//   @param {string|undefined} importedComment — mr.comment from PGN import
//   @param {string} targetText — the text to search for
//   @returns {boolean} true if targetText is found in either source
function _commentHasText(commentParts,importedComment,targetText){
  if(!targetText)return false;
  const _normT=targetText.replace(/\s+/g,' ').trim();
  if(!_normT)return false;
  if(commentParts?.length>0){
    for(const _p of commentParts){
      if(typeof _p!=='string')continue;
      if(_p.replace(/\s+/g,' ').trim().includes(_normT))return true;
    }
  }
  if(importedComment&&typeof importedComment==='string'){
    if(importedComment.replace(/\s+/g,' ').trim().includes(_normT))return true;
  }
  return false;
}

// v1.1.1 Phase 63: Added includeAnnotations parameter.
//   When false, [%csl]/[%cal]/[%eval] tags and every-5-moves/initial-position
//   eval descriptions are OMITTED from the PGN export. Only mr.comment (free-text
//   from imported PGN) and [%emt]/[%clk] time tags are preserved.
//   When true (default), all annotations are included (same as before).
// v1.2.0 Phase 76+: Extracted game result derivation from _buildPGNString
//   to reduce cognitive complexity (SonarCloud CS02).
function _deriveGameResult(){
  if(!gameOver){
    // v1.2.4 round-158 (N16): the imported [Result] is a game attribute — it must survive even
    //   when the last move also carried an engine eval, so it is not only derivable from gameOver.
    const _ir=(typeof window!=='undefined'&&typeof window._importedGameResult==='string')?window._importedGameResult:'';
    if(_ir==='1-0'||_ir==='0-1'||_ir==='1/2-1/2')return _ir;
    return '*';
  }
  // Resign: winner is _resignWinnerColor
  if(_gameOverStatusKey !== undefined&&_gameOverStatusKey==='resign'
     &&typeof _resignWinnerColor!=='undefined'&&_resignWinnerColor){
    return (_resignWinnerColor==='white')?'1-0':'0-1';
  }
  // Timeout: winner is _timeoutWinnerColor (null when the game is drawn per
  //   FIDE 6.9 — no legal move series can mate; round-42 42-1 wording — falls
  //   through to draw below)
  if(_gameOverStatusKey !== undefined&&_gameOverStatusKey==='timeout'
     &&typeof _timeoutWinnerColor!=='undefined'&&_timeoutWinnerColor){
    return (_timeoutWinnerColor==='white')?'1-0':'0-1';
  }
  // v1.2.3 round-25: all draw_* keys (and timeout with null winner) produce
  //   '1/2-1/2' regardless of gameOver text (which may be localized).
  //   The explicit list covers all draw statuses; timeout-draw falls through
  //   to the final fallback '1/2-1/2' as well.
  if(_gameOverStatusKey !== undefined){
    if(_gameOverStatusKey==='draw_stalemate'
       ||_gameOverStatusKey==='draw_insufficient'
       ||_gameOverStatusKey==='draw_50move'
       ||_gameOverStatusKey==='draw_75move'
       ||_gameOverStatusKey==='draw_repetition'
       ||_gameOverStatusKey==='draw_5fold'
       // v1.2.4 round-86 (P0-39): player accepted the draw claim.
       ||_gameOverStatusKey==='draw_agreement'){
      return '1/2-1/2';
    }
  }
  // Checkmate: parse gameOver text (status key may not be set in legacy paths)
  if(gameOver.includes(T('white_wins'))||gameOver.includes('White wins'))return '1-0';
  if(gameOver.includes(T('black_wins'))||gameOver.includes('Black wins'))return '0-1';
  return '1/2-1/2';
}

// v1.2.0 Phase 76+: Extracted Shredder FEN detection from _buildPGNString
function _needsShredderFEN(s){
  if(!s||!s.board||!s.castlingRights)return false;
  const cr=s.castlingRights;
  if(!cr.whiteKingside&&!cr.whiteQueenside&&!cr.blackKingside&&!cr.blackQueenside)return false;
  // v1.2.4 round-189 (X-FEN parity with stats T-16): a RECORDED designated
  //   rook file that is not the a/h corner cannot be expressed in plain KQkq —
  //   Shredder letters are required. The corner checks below only look at
  //   a1/h1, so a right whose rook sits on f1/b1 was reported as NOT needing
  //   Shredder and generateFEN emitted "K"/"Q" (pointing at the h1/a1 rook)
  //   instead of the designated file; re-importing that FEN moved the right.
  if(cr.whiteKingside&&cr.whiteKingsideRookFile!=null&&cr.whiteKingsideRookFile!==7)return true;
  if(cr.whiteQueenside&&cr.whiteQueensideRookFile!=null&&cr.whiteQueensideRookFile!==0)return true;
  if(cr.blackKingside&&cr.blackKingsideRookFile!=null&&cr.blackKingsideRookFile!==7)return true;
  if(cr.blackQueenside&&cr.blackQueensideRookFile!=null&&cr.blackQueensideRookFile!==0)return true;
  if(cr.whiteKingside){
    const wr=s.board[7]?.[7];
    if(!wr||wr.type!=='rook'||wr.color!=='white')return true;
  }
  if(cr.whiteQueenside){
    const wr=s.board[7]?.[0];
    if(!wr||wr.type!=='rook'||wr.color!=='white')return true;
  }
  if(cr.blackKingside){
    const br=s.board[0]?.[7];
    if(!br||br.type!=='rook'||br.color!=='black')return true;
  }
  if(cr.blackQueenside){
    const br=s.board[0]?.[0];
    if(!br||br.type!=='rook'||br.color!=='black')return true;
  }
  // v1.2.3 round-21 (edge-case fix): the king-position signal must be gated
  //   PER COLOR together with THAT COLOR's own castling rights — not OR'ed
  //   across both kings. In standard chess a side that still holds castling
  //   rights necessarily has its king on the home square; the OPPONENT's
  //   king is irrelevant here (it may have wandered after losing its own
  //   rights). Previously, e.g. 3k4/8/8/8/8/8/8/R3K2R w KQ - 0 1 (white
  //   keeps KQ on standard squares; the black king has wandered to d8 with
  //   no black rights) returned true and the FEN-import Chess960 detection
  //   (round-20) mislabeled a fully legal standard position as Chess960
  //   (gameVariant / UCI_Chess960 / PGN Variant tag). The corner-rook
  //   checks above are already gated per individual right.
  if((cr.whiteKingside||cr.whiteQueenside)&&s.wk&&(s.wk.row!==7||s.wk.col!==4))return true;
  if((cr.blackKingside||cr.blackQueenside)&&s.bk&&(s.bk.row!==0||s.bk.col!==4))return true;
  return false;
}

// v1.2.0 Phase 76+: Extracted date formatting helper
function _formatTodayPGNDate(){
  const d=new Date();
  const m=d.getMonth()+1;
  const day=d.getDate();
  return d.getFullYear()+'.'+(m<10?'0':'')+m+'.'+(day<10?'0':'')+day;
}

// v1.2.0 Phase 76+: Extracted Shredder FEN conversion logic from _buildPGNString
function _applyShredderFENIfNeeded(supObj){
  if(typeof toShredderCastling!=='function')return;
  const needsShredder=(gameVariant !== undefined&&gameVariant==='chess960')||_needsShredderFEN(gameState);
  if(!needsShredder||!supObj.FEN)return;
  try{
    const parts=supObj.FEN.split(' ');
    if(parts.length<3)return;
    const startState=fenToState(supObj.FEN);
    if(startState){
      parts[2]=toShredderCastling(startState.castlingRights,startState.board);
      supObj.FEN=parts.join(' ');
    }
  }catch(e){
    // Shredder conversion failure is non-fatal — keep standard FEN
  }
}

// v1.2.0 Phase 76+: Extracted Seven-Tag Roster info building
function _buildStrInfo(result){
  return {
    event:typeof gameEvent!=='undefined'?gameEvent:'Regalia',
    site:typeof gameSite!=='undefined'?gameSite:'?',
    date:_formatTodayPGNDate(),
    round:'?',
    white:playerWhite!==undefined?playerWhite:(playerColor==='white'?(_humanPlayerName||T('you')):(_aiOpponentNameWithLevel())),
    black:playerBlack!==undefined?playerBlack:(playerColor==='black'?(_humanPlayerName||T('you')):(_aiOpponentNameWithLevel())),
    result:result
  };
}

// v1.2.0 Phase 76+: Extracted TimeControl tag building
function _buildTimeControlTag(){
  if(gameClocks === undefined||!gameClocks||typeof formatTimeControl!=='function')return null;
  const tcObj={
    type:gameClocks.type,
    baseSec:gameClocks.baseSec||0,
    incrementSec:gameClocks.incrementSec||0,
    delaySec:gameClocks.delaySec||0
  };
  const tcStr=formatTimeControl(tcObj);
  return (tcStr&&tcStr!=='?')?('[TimeControl "'+tcStr+'"]'):null;
}

// v1.2.0 Phase 76+: Extracted Termination tag building
function _buildTerminationTag(){
  if(_gameOverStatusKey === undefined)return null;
  if(_gameOverStatusKey==='resign')return '[Termination "Resignation"]';
  // v1.2.3 round-25 (FIDE 6.9): timeout with insufficient material is a draw,
  //   not a time forfeit. When _timeoutWinnerColor is null, the game was drawn
  //   by insufficient material (FIDE 6.9), so the Termination tag should
  //   reflect the draw, not "Time forfeit".
  // v1.2.3 round-42 (42-1): tag value corrected to strict FIDE 6.9 semantics —
  //   only ONE flag fell (not "Both"), and the draw criterion is that no
  //   possible series of legal moves can checkmate (not merely "insufficient
  //   material"). Matches the finalized banner/PGN text in game-logic.js
  //   ('pgn_timeout_draw_insufficient').
  if(_gameOverStatusKey==='timeout'){
    if(typeof _timeoutWinnerColor!=='undefined'&&_timeoutWinnerColor){
      return '[Termination "Time forfeit"]';
    }
    return '[Termination "Time forfeit draw (FIDE 6.9)"]';
  }
  // v1.2.3 round-25 (FIDE 5.2.2): dead position draws get a Termination tag.
  //   Per PGN spec, Termination values are free-form strings. "Dead position"
  //   is the most descriptive for FIDE 5.2.2 (insufficient material / impossible
  //   mate). Other draw types use their FIDE rule name.
  if(_gameOverStatusKey==='draw_insufficient')return '[Termination "Dead position"]';
  // v1.2.4 round-86 (P0-39): draw by agreement (player accepted the claim).
  if(_gameOverStatusKey==='draw_agreement')return '[Termination "Agreement"]';
  if(_gameOverStatusKey==='draw_stalemate')return '[Termination "Stalemate"]';
  if(_gameOverStatusKey==='draw_50move')return '[Termination "50-move rule"]';
  if(_gameOverStatusKey==='draw_75move')return '[Termination "75-move rule"]';
  if(_gameOverStatusKey==='draw_repetition')return '[Termination "Threefold repetition"]';
  if(_gameOverStatusKey==='draw_5fold')return '[Termination "Fivefold repetition"]';
  if(_gameOverStatusKey==='checkmate')return '[Termination "Normal"]';
  return null;
}

/**
 * Resolve the [%clk] value of a move record in a TIMED game.
 *
 * v1.2.4 round-112 (WORK-02): this used to be a nested ternary inside
 * _buildPGNString() (`(typeof mr.clockSec==='number') ? mr.clockSec :
 * ((i===moveRecords.length-1) ? (color==='white'?_clkWhite:_clkBlack) : null)`).
 * The behaviour is unchanged, the contract is now written down in one place:
 *
 *   1. A record that carries its own post-move remaining time wins. The
 *      value 0 is a VALID value (the player just flagged) and must not be
 *      treated as "missing" -- hence the explicit `typeof === 'number'` test.
 *   2. A legacy record (imported PGN, restored game -- written before
 *      recordMoveEnd() started snapshotting the clock) has no clockSec. Only
 *      the LAST move may fall back to the live clock of that colour; every
 *      other move is exported without a [%clk] tag (there is no data for it).
 *   3. Untimed games never reach this function -- the caller gates on
 *      gameClocks.
 *
 * @param {Object} mr - the move record
 * @param {number} index - 0-based index of the move
 * @param {number} total - number of move records
 * @param {string} color - 'white' | 'black'
 * @param {number|null} clkWhite - live white clock (seconds)
 * @param {number|null} clkBlack - live black clock (seconds)
 * @returns {number|null} the [%clk] value in seconds, or null for "no tag"
 */
function _resolveClkSec(mr,index,total,color,clkWhite,clkBlack){
  if(mr&&typeof mr.clockSec==='number')return mr.clockSec;
  if(index!==total-1)return null;
  return color==='white'?clkWhite:clkBlack;
}

function _buildPGNString(forceIncludeVariations, includeAnnotations){
  if(includeAnnotations===undefined)includeAnnotations=true; // default: include
  if(!moveRecords||!moveRecords.length)return '';
  // v1.2.0 Phase 76+: game result derivation extracted to _deriveGameResult()
  const result=_deriveGameResult();
  const strInfo=_buildStrInfo(result);
  const strLines=sevenTagRoster(strInfo).split('\n');
  // v1.2.4 round-108 (F-01): [ECO] / [Opening] tags for the exported PGN.
  //   buildSupplementaryTagsObject has supported ctx.eco / ctx.opening since
  //   v1.0.4 (pgn-standard.js:636-637), but no call site ever passed them — so
  //   an exported PGN could never be auto-classified by Lichess / Chessbase even
  //   though the side panel already shows the opening (ui.js:3535 renders
  //   queryECO(gameState) as the "📖 ECO 开局识别" card). Same data, never wired.
  //   The gate is the SAME one ui.js uses, and it matters: queryECO matches by
  //   move coordinates and has no _isReachableFromStandardStart check (unlike
  //   queryECOBookMove, round-100 T-26), so without _ecoEnabled + the Chess960
  //   exclusion a FEN-imported or Chess960 game would get a standard opening
  //   name attached. _ecoEnabled is false after FEN import (tablebase.js:117) and
  //   after PGN import (tablebase.js:1580); read through getEcoEnabled() so this
  //   cross-module read goes through the accessor.
  let _ecoTag=null;
  try{
    if(typeof getEcoEnabled==='function'&&getEcoEnabled()&&!(gameVariant!==undefined&&gameVariant==='chess960')){
      // round-109 (CR-3): the export path uses queryECOCompleted(), NOT queryECO() --
      // queryECO keeps the longest PREFIX-compatible line (1.e4 -> C97), which is
      // a useful guess for the side panel but misinformation in an exported tag.
      // v1.2.4 round-169 (#17): the exported movetext is built from ALL of moveRecords, so the
      //   opening must be identified from that same full move list -- queryECOCompleted(gameState)
      //   only saw the current/review position (stopping at 1.e4 exported a C20 movetext with
      //   B00). Completed-line matching in queryECOCompleted() is unchanged.
      const _ecoPos=function(v){
        if(v&&typeof v==='object'&&Number.isFinite(v.row)&&Number.isFinite(v.col))return {row:v.row,col:v.col};
        if(typeof v!=='string'||v.length<2)return null;
        const _c=v.charCodeAt(0)-97,_r=8-Number(v.charAt(1));
        return (_c>=0&&_c<8&&_r>=0&&_r<8)?{row:_r,col:_c}:null;
      };
      const _ecoHist=[];
      if(typeof moveRecords!=='undefined'&&Array.isArray(moveRecords)){
        for(let _ei=0;_ei<moveRecords.length;_ei++){
          const _emr=moveRecords[_ei];
          if(!_emr)continue;
          const _ef=_ecoPos(_emr.from),_et=_ecoPos(_emr.to);
          if(_ef&&_et)_ecoHist.push({from:_ef,to:_et});
        }
      }
      const eco=_ecoHist.length?queryECOCompleted({moveHistory:_ecoHist}):null;
      if(eco&&eco.id){_ecoTag={eco:eco.id,opening:eco.name};}
    }
  }catch(e){/* ECO 标签是可选的 —— 识别失败不应让整份导出失败 */}
  // v1.0.4: Build supplementary tags
  const supObj=buildSupplementaryTagsObject({
    variant:(gameVariant !== undefined)?gameVariant:null,
    // v1.2.3 round-18 (robustness): when _setupFEN is unavailable for a
    //   Chess960 game (e.g., an imported Chess960 PGN that omitted its [FEN]
    //   tag), fall back to the game's TRUE initial position (stateHistory[0])
    //   instead of the current mid-game gameState. Per the PGN spec the [FEN]
    //   tag must hold the position the movetext started from.
    startFEN:(typeof _setupFEN!=='undefined'&&_setupFEN)?_setupFEN:((gameVariant !== undefined&&gameVariant==='chess960'&&typeof stateHistory!=='undefined'&&stateHistory&&stateHistory.length&&stateHistory[0].state)?generateFEN(stateHistory[0].state):null),
    // v1.2.3 round-18 (bug fix): PlyCount must count actual half-moves.
    //   For black-to-move starts moveRecords[0] is an intentional null
    //   placeholder, so raw .length overcounts by one.
    plyCount:moveRecords.reduce(function(n,m){return n+(m?1:0);},0),
    // round-108 (F-01): null is skipped by supplementaryTags (falsy check), so a
    //   game with no recognised opening simply gets no [ECO]/[Opening] tag.
    eco:_ecoTag?_ecoTag.eco:null,
    opening:_ecoTag?_ecoTag.opening:null
  });
  // v1.2.0 Phase 76+: Shredder FEN conversion logic extracted
  _applyShredderFENIfNeeded(supObj);
  const supLines=supplementaryTags(supObj);
  // v1.2.0 Phase 76+: TimeControl and Termination tags extracted
  const tcTag=_buildTimeControlTag();
  if(tcTag)supLines.push(tcTag);
  const termTag=_buildTerminationTag();
  if(termTag)supLines.push(termTag);
  const allTags=strLines.concat(supLines);
  // v1.0.4: Build halfMoves array for composePGN()
  // Use _importedStartMoveNum offset for FEN-started games (preserves original move numbers)
  const _pgnMvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
  const halfMoves=[];
  // v1.0.4 EXPANSION (this round): For timed games, we need the clock-remaining
  // AFTER each move to emit [%clk]. We compute this by replaying the moves and
  // tracking the clock state.
  let _clkWhite=null,_clkBlack=null;
  if(gameClocks !== undefined&&gameClocks){
    _clkWhite=gameClocks.white.remainingSec;
    _clkBlack=gameClocks.black.remainingSec;
  }
  // v1.1.1 Phase 61: Compute the initial-position eval annotation as a
  //   SEPARATE {} comment that appears BEFORE the first move (not attached
  //   to the first move's comment). PGN spec allows comments anywhere in
  //   movetext, including before the first move. This is more semantically
  //   correct — the initial position's eval applies to the position before
  //   any moves are played.
  //   Format: "[%eval <tag>] [<Initial position>] <desc> (<score>) D<depth> SD<seldepth> (<W%>W/<D%>D/<L%>L)"
  //   The [%eval] tag is included so PGN readers that parse [%eval] can
  //   recover the initial position's eval. The [初始局面]/[Initial position]
  //   prefix labels it as the initial position annotation (for dedup on
  //   re-export).
  //   Dedup: if the first move's mr.comment already contains the initial-
  //   position annotation (from a prior export/import cycle), skip it.
  let _preMoveComment='';
  // v1.2.4 round-152 (R03): validate cache belongs to the current game before
  //   peeking. Prevents stale evals from a prior game leaking into exports.
  try{if(typeof _reviewEvalCacheBindGame==='function')_reviewEvalCacheBindGame();}catch(e){}
  // v1.1.1 Phase 63: Gate preMoveComment by includeAnnotations
  if(includeAnnotations&&_reviewEvalCache !== undefined&&_reviewEvalCache.size>0){
    const cached0=_reviewEvalCache.peek(0);
    if(cached0){
      const evalTag0=typeof formatEvalTag==='function'?formatEvalTag(cached0):'';
      const ann0=typeof formatEvalAnnotation==='function'?formatEvalAnnotation(cached0):'';
      if(ann0){
        const _initialLabel=T('pgn_initial_position');
        const _initialAnn='['+_initialLabel+'] '+ann0;
        // Dedup: check if the first move's comment already contains the
        // initial-position annotation (handles re-export of imported PGN).
        let _alreadyHasInitial=false;
        if(moveRecords[0]&&moveRecords[0].comment&&typeof _commentHasText==='function'){
          _alreadyHasInitial=_commentHasText([],moveRecords[0].comment,_initialAnn);
        }
        if(!_alreadyHasInitial){
          const parts=[];
          if(evalTag0)parts.push(evalTag0);
          parts.push(_initialAnn);
          _preMoveComment=parts.join(' ');
        }
      }
    }
  }
  for(let i=0;i<moveRecords.length;i++){
    const mr=moveRecords[i];
    if(!mr)continue;
    // Determine color: even index = White (when starting from move 1 with white to move).
    // For FEN-imported games where black moves first, the _prependBlackToMovePlaceholder()
    // mechanism in game-logic.js shifts this. We rely on the convention that moveRecords[i]
    // is the (i+1)-th half-move from the starting side.
    const color=i%2===0?'white':'black';
    // v1.0.4 Rev23: Removed dead variable `moveNum` — it was computed but never
    // read (the actual move number used below is `_moveNum`). The ternary on
    // line 641 already handles the black-start case correctly.
    // Compute move number correctly: for standard games, move N covers half-moves 2N-2 and 2N-1
    // For FEN-imported games starting at black's move N, half-moves 0..k all belong to move N, N, N+1, N+1, ...
    // v1.0.4 Rev23: `_isBlackStart` ternary is a no-op (both branches are identical),
    // but kept for readability — the formula _pgnMvStartOffset+Math.floor(i/2) works
    // for both white-start and black-start because floor(i/2) gives 0,0,1,1,2,2...
    const _moveNum=_pgnMvStartOffset+Math.floor(i/2);
    // v1.0.4 EXPANSION (this round): Build the comment with [%emt] OR [%clk]
    //   - If game is TIMED: use [%clk HH:MM:SS] (remaining clock AFTER this move)
    //   - If game is UNTIMED: use [%emt HH:MM:SS] (elapsed move time from mr.time)
    // We also include [%eval] when available, and [%csl]/[%cal] from the cache.
    let commentParts=[];
    // [%emt] for untimed games (mr.time is elapsed seconds as a string)
    if(!gameClocks&&mr.time){
      const emtTag=typeof formatEmtTag==='function'?formatEmtTag(Number.parseFloat(mr.time)):null;
      if(emtTag)commentParts.push(emtTag);
    }
    // [%clk] for timed games — the post-move REMAINING time of each move.
    // v1.2.4 round-108 (F-02): the old code emitted [%clk] for the LAST move
    //   only, because gameClocks holds just the CURRENT remaining and the
    //   per-move history was never recorded. The comment claimed the [%emt] tags
    //   from moveRecords[i].time would still cover earlier moves, but that is only
    //   true for UNTIMED games — the [%emt] branch above is gated on !gameClocks,
    //   so a timed game exported with exactly one [%clk] and nothing else. Every
    //   importer shows "unknown" for the rest, and the user loses the clock
    //   history they could see in the app.
    //   recordMoveEnd() now snapshots clock.remainingSec onto moveRecords[i]
    //   .clockSec at the moment the move completes, so every move carries its own
    //   post-move remaining. Records written before this round (imported PGNs,
    //   restored games) have no clockSec — those fall back to the previous
    //   behaviour for the final move only, so old data still exports.
    if(gameClocks){
      // v1.2.4 round-112 (WORK-02): the nested ternary became a named helper
      // with an explicit contract -- see _resolveClkSec().
      const clkSec=_resolveClkSec(mr,i,moveRecords.length,color,_clkWhite,_clkBlack);
      if(clkSec!=null&&typeof formatClkTag==='function'){
        const clkTag=formatClkTag(clkSec);
        if(clkTag)commentParts.push(clkTag);
      }
    }
    // [%eval] from cached review eval (if available)
    // v1.1.1 Phase 59 Task 59.2/59.4: Track every-5-moves & initial-position
    //   annotation strings so we can dedup against mr.comment (which may
    //   already contain them if the PGN was imported from a prior export).
    //   _pgnAddedAnnotations is a per-move Set of annotation fragments that
    //   were freshly computed from the eval cache — used by the dedup check
    //   when appending mr.comment.
    // v1.1.1 Phase 63: All annotation-type tags ([%eval], every-5-moves desc,
    //   [%csl]/[%cal]) are gated by includeAnnotations. When false, none of
    //   these are added to commentParts. [%emt]/[%clk] time tags and
    //   mr.comment free-text are NOT gated (they are not "annotations").
    const _pgnAddedAnnotations=new Set();
    if(includeAnnotations&&_reviewEvalCache !== undefined&&_reviewEvalCache.size>0){
      // moveIdx i (0-based) → post-move reviewStep = i+1. (Step 0 = initial
      // position; cacheable since v1.0.7 Phase 15, but not written to PGN
      // as a per-move [%eval] — the initial position has its own [FEN] tag.)
      // v1.0.7 PHASE 19 (perf): Use peek() not get() — PGN export is a read-only
      // operation, not a review-session access. get() would refresh LRU order,
      // pushing the current game's evals to the newest end and evicting OTHER
      // games' evals toward the back. peek() reads without side effect.
      const cached=_reviewEvalCache.peek(i+1);
      if(cached){
        const evalTag=formatEvalTag(cached);
        if(evalTag)commentParts.push(evalTag);
        // v1.1.0 Phase 58: Every-5-moves human-readable eval annotation.
        //   At moves 5, 10, 15, 20, ... (i.e. _moveNum % 5 === 0), append a
        //   {}-comment body fragment mirroring the eval bar display:
        //     "<desc> (<score>) D<depth> SD<seldepth> (<W%>W/<D%>D/<L%>L)"
        //   Language auto-selected via T() reading the global _lang variable.
        //   White-perspective (not player-perspective) so the PGN comment is
        //   unambiguous regardless of which side the human played.
        //   Placed AFTER [%eval] (structured tag stays first per PGN spec)
        //   and BEFORE free-text comment / resign/timeout annotations.
        // v1.1.1 Phase 59 Task 59.2: Dedup against mr.comment so re-exporting
        //   an imported PGN doesn't duplicate the annotation.
        if(_moveNum>0&&_moveNum%5===0){
          const ann=typeof formatEvalAnnotation==='function'?formatEvalAnnotation(cached):'';
          if(ann){
            _pgnAddedAnnotations.add(ann);
            commentParts.push(ann);
          }
        }
      }
      // v1.1.1 Phase 61: Initial-position annotation is now moved to a
      //   SEPARATE {} comment BEFORE the first move (preMoveComment), not
      //   attached to the first move's {} comment. This is more semantically
      //   correct — the initial position's eval applies to the position
      //   BEFORE any moves, not after white's first move. The preMoveComment
      //   is computed once (outside the loop) and passed to composePGN().
      //   The old i===0 block that attached the annotation to the first
      //   move's commentParts has been removed.
    }
    // v1.0.4 EXPANSION (this round): [%csl] and [%cal] from the visual annotations cache
    // v1.1.1 Phase 62 (REVERTED in v1.2.1 round-7): previously only imported
    //   annotations (imported=true) were exported. Round-7 reverts this so ALL
    //   visual annotations are exported (both auto-generated and imported),
    //   controlled solely by the includeAnnotations flag (the export dialog).
    // v1.1.1 Phase 63: gated by includeAnnotations parameter.
    if(includeAnnotations&&typeof _getVisualAnnotations==='function'){
      const va=_getVisualAnnotations(i);
      if(va){
        if(va.csl&&va.csl.length>0&&typeof formatCslTag==='function'){
          const cslTag=formatCslTag(va.csl);
          if(cslTag)commentParts.push(cslTag);
        }
        if(va.cal&&va.cal.length>0&&typeof formatCalTag==='function'){
          const calTag=formatCalTag(va.cal);
          if(calTag)commentParts.push(calTag);
        }
      }
    }
    // Also keep the legacy "{<sec>s}" inline format for backward compatibility
    // with stats.html's extractMoveTimes() — it looks for "<number>s" anywhere
    // in the comment.
    if(mr.time)commentParts.push(mr.time+'s');
    // v1.0.4 Round-5 Rev48: Preserve the free-text comment from imported PGNs.
    // mr.comment is populated by importPGN() from {} comments in the source
    // PGN. We append it AFTER all [%xxx] tags so the structured tags remain
    // at the front (some PGN readers expect [%xxx] tags first in a comment).
    // The "[var] " prefix (used for variation-internal comments) is preserved
    // as-is so downstream consumers can distinguish mainline vs variation
    // comments if needed.
    // v1.1.1 Phase 59 Task 59.2/59.4: Dedup — if mr.comment already contains
    //   one of the freshly-computed annotations (every-5-moves or
    //   initial-position), strip it from mr.comment before appending. This
    //   prevents duplicate annotations when re-exporting an imported PGN.
    //   The dedup is whitespace-tolerant (trims and collapses whitespace
    //   before comparing) so minor formatting differences don't defeat it.
    if(mr.comment){
      let _commentText=mr.comment;
      if(_pgnAddedAnnotations.size>0){
        for(const _ann of _pgnAddedAnnotations){
          const _normAnn=_ann.replace(/\s+/g,' ').trim();
          if(!_normAnn)continue;
          // Remove all occurrences of the annotation (case-sensitive, but
          // the annotation is deterministic given _lang so this is safe).
          // Use a global regex with escaped metacharacters.
          const _escAnn=_normAnn.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
          _commentText=_commentText.replace(new RegExp(_escAnn,'g'),'');
        }
        // Clean up leftover double-spaces and leading/trailing whitespace
        _commentText=_commentText.replace(/\s+/g,' ').trim();
      }
      if(_commentText){
        // Escape braces in the comment body — PGN spec forbids literal { or }
        // inside a brace comment (they would terminate the comment prematurely).
        // Replace with Unicode full-width braces (visually similar, semantically
        // distinct) so the comment text is still readable.
        const _escComment=_commentText.replace(/\{/g,'｛').replace(/\}/g,'｝');
        commentParts.push(_escComment);
      }
    }
    // v1.0.4 Rev27: On the LAST move of a resigned game, append the
    // "{White resigns.}" / "{Black resigns.}" annotation per the 元宝 PGN
    // report. The resigner is the OPPOSITE of _resignWinnerColor.
    // v1.1.1 Phase 59 Task 59.5: Use T() so the comment follows the app's
    //   global language (was hard-coded English). The i18n keys
    //   pgn_resign_white / pgn_resign_black were added in game-logic.js.
    //   Dedup: skip if mr.comment already contains the localized resign
    //   text (handles re-export of imported PGNs).
    if(_gameOverStatusKey !== undefined&&_gameOverStatusKey==='resign'
       && typeof _resignWinnerColor!=='undefined'&&_resignWinnerColor
       && i===moveRecords.length-1){
      const resignerColor=_resignWinnerColor==='white'?'black':'white';
      const _resignKey=resignerColor==='white'?'pgn_resign_white':'pgn_resign_black';
      const _resignText=T(_resignKey);
      // Dedup: check both the freshly-built commentParts and mr.comment
      const _alreadyHas=_commentHasText(commentParts,mr.comment,_resignText);
      if(!_alreadyHas)commentParts.push(_resignText);
    }
    // v1.1.0 Phase 56: On the LAST move of a timeout game, append the
    //   "{White wins by timeout}" / "{Black wins by timeout}" annotation.
    //   Per the user spec: "对于一方时间耗尽(计时赛)而导致另一方获胜，当前的PGN
    //   缺乏完善的注释，应当在最后的注释中写明：'White wins by timeout' 或
    //   'Black wins by timeout'". _timeoutWinnerColor is the side that WON
    //   (the side whose opponent's clock expired).
    // v1.1.1 Phase 59 Task 59.5: Use T() so the comment follows the app's
    //   global language (was hard-coded English). The i18n keys
    //   pgn_timeout_white_wins / pgn_timeout_black_wins were added in
    //   game-logic.js. Dedup: skip if mr.comment already contains it.
    if(_gameOverStatusKey !== undefined&&_gameOverStatusKey==='timeout'
       && i===moveRecords.length-1){
      // v1.2.3 round-25 (FIDE 6.9): if _timeoutWinnerColor is null, the game
      //   was drawn — the non-flagging side cannot checkmate by any possible
      //   series of legal moves (round-42 42-1 wording). Append the draw
      //   comment instead of the "wins by timeout" comment.
      if(typeof _timeoutWinnerColor!=='undefined'&&_timeoutWinnerColor){
        const _timeoutKey=_timeoutWinnerColor==='white'?'pgn_timeout_white_wins':'pgn_timeout_black_wins';
        const _timeoutText=T(_timeoutKey);
        const _alreadyHas=_commentHasText(commentParts,mr.comment,_timeoutText);
        if(!_alreadyHas)commentParts.push(_timeoutText);
      }else{
        const _drawText=T('pgn_timeout_draw_insufficient');
        const _alreadyHas=_commentHasText(commentParts,mr.comment,_drawText);
        if(!_alreadyHas)commentParts.push(_drawText);
      }
    }
    const comment=commentParts.length>0?commentParts.join(' '):undefined;
    // Variations: include from moveRecords[i].variations if available
    // v1.0.4 Rev24: forceIncludeVariations (used by PGN cache save) bypasses
    // the showVariations UI toggle so the saved PGN archive always contains
    // the complete game record with variations.
    // v1.2.3 round-37 (SonarCloud S6645): `let variations;` is undefined by
    //   default — no need for explicit `= undefined`. The re-assignment at
    //   line ~1388 (when filter returns empty) is kept as `= undefined` to
    //   match the consumer pattern (`if(m.variations && m.variations.length>0)`
    //   — both null and undefined are falsy, so behavior is identical).
    let variations;
    if((showVariations||forceIncludeVariations)&&mr.variations&&mr.variations.length>0){
      // v1.2.4 round-86 (work package B): de-duplication moved to the output
      //   boundary. The vmn / fiw fallbacks below are copied VERBATIM from the
      //   previous inline code (do not re-derive them here).
      variations=_normalizedVariations(mr,{vmnFallback:_moveNum,fiwFallback:(color!=='white')})
        .map(o=>({san:o.san}));
      if(variations.length===0)variations=undefined;
    }
    halfMoves.push({
      moveNum:_moveNum,
      color:color,
      san:mr.notation||'?',
      comment:comment,
      variations:variations,
      // v1.0.4 ROUND-5 REV16: NAG from eval-delta classification
      // v1.0.4 Rev29 FIX: prev delta-based mate detection was broken for Black.
      //   Old: `if(delta>=90000)return 3; if(delta<=-90000)return 4;`
      //   This used the raw White-POV delta, so a BLACK move that delivers
      //   mate (delta goes from ~0 to -90000 in White POV, which is +90000
      //   in Black's favor) was incorrectly classified as $4 (blunder).
      //   Fix: use the side-relative `md` for ALL comparisons, including
      //   the mate threshold checks. Now Black's mating move correctly
      //   gets $3 (brilliant) and White's blunder getting mated gets $4.
      nag:(function(){
        if(_reviewEvalCache === undefined||!_reviewEvalCache||_reviewEvalCache.size===0)return undefined;
        const cur=_reviewEvalCache.peek(i+1);
        const prev=_reviewEvalCache.peek(i);
        if(!cur||!prev)return undefined;
        // v1.2.4 round-160 (N14): a terminal placeholder is not a comparable score on EITHER
        //   side — comparing against its 0/±99999 placeholder invents a bogus $3/$4.
        if(!Number.isFinite(cur.eval)||!Number.isFinite(prev.eval))return undefined;
        if(prev.kind==='terminal')return undefined;
        // v1.2.4 round-145: a terminal DRAW carries the placeholder eval 0, not a score.
        //   A pre-move draw claim moves no piece but still writes that terminal entry, so
        //   classifying 0 against the previous eval stamped a bogus $4 (blunder) on the last
        //   move. '1-0'/'0-1' keep their +-99999 "mate delivered" value and their NAG.
        if(cur.result==='1/2-1/2')return undefined;
        // v1.2.4 round-155 (N19/N20): a decisive result tag (resignation/timeout) carries
        //   eval ±99999 without a board-proved mate — it is not a mate, so no $3/$4.
        if(cur.kind==='terminal'&&cur.mateConfirmed!==true)return undefined;
        // v1.2.3 round-25 (S3358): nested ternary flattened to helper.
        //   cur.mate>0 → +90000 (White mates), cur.mate<0 → -90000 (Black mates),
        //   no mate → use cur.eval directly.
        // v1.2.3 round-29 (PR52 S3358): extract _evalOrMate helper to flatten
        //   the previously-nested ternary `mate!=null?(mate>0?90000:-90000):eval`.
        // v1.2.4 round-163 (C2-3): a CONFIRMED terminal mate carries the display sentinel
        //   ±99999 (mate:0), while a foreseen mate uses ±90000. Map the confirmed mate to the
        //   same ±90000 scale HERE only: an actual mate stays $3/$4, while a foreseen conversion
        //   (prev mate 1 -> delivered mate) has delta 0 and is not mislabelled as a brilliant move.
        const _curConfirmedMate=cur.kind==='terminal'&&cur.mateConfirmed===true
          &&(cur.result==='1-0'||cur.result==='0-1');
        const curEv=_curConfirmedMate?(cur.result==='1-0'?90000:-90000):_evalOrMate(cur.mate,cur.eval);
        const prevEv=_evalOrMate(prev.mate,prev.eval);
        const delta=curEv-prevEv;
        const isW=(color==='white');
        const md=isW?delta:-delta;
        if(md>=90000)return 3;
        if(md<=-90000)return 4;
        if(md>200)return 3;
        if(md>50)return 1;
        if(md>-50)return undefined;
        if(md>-150)return 6;
        if(md>-300)return 2;
        return 4;
      })()
    });
  }
  // Compose the final PGN
  // v1.1.1 Phase 61: Pass _preMoveComment so composePGN inserts the initial-
  //   position eval annotation as a separate {} comment BEFORE the first move.
  return composePGN({
    tagPairs:allTags,
    halfMoves:halfMoves,
    result:result,
    preMoveComment:_preMoveComment||null
  });
}
// v1.1.1 Phase 63: Export dialog asking whether to include annotations.
// v1.1.1 Phase 65: Added Android back-button support (equivalent to Cancel)
//   and explicit haptic feedback on all buttons.
function _showPGNExportAnnotationDialog(callback){
  // v1.1.1 Phase 65: Track the active dialog so handleBackPress can dismiss it.
  _pgnExportDialogActive=true;
  if(typeof window!=='undefined')window._pgnExportDialogResult=undefined;
  const overlay=document.createElement('div');
  overlay.className='dov';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000;padding:10px;box-sizing:border-box';
  overlay.onclick=function(e){if(e.target===overlay){_dismiss(null);}};
  const dlg=document.createElement('div');
  dlg.className='dlg';
  dlg.style.cssText='max-width:380px;background:var(--card,#2a1a0a);border:1px solid var(--border,#4a3520);border-radius:12px;padding:20px;width:90%;color:var(--text,#f5e6c8)';
  let html='<h2 style="color:var(--accent2,#7eb8da);margin-bottom:14px;font-size:1.05rem">'+T('pgn_export_include_annotations_title')+'</h2>';
  html+='<p style="font-size:.82rem;line-height:1.6;margin-bottom:16px">'+T('pgn_export_include_annotations_msg')+'</p>';
  html+='<div style="display:flex;flex-direction:column;gap:8px">';
  html+='<button class="btn btn-p" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(true)">'+T('pgn_export_include_annotations_yes')+'</button>';
  html+='<button class="btn" style="width:100%;justify-content:center;gap:8px;padding:12px;font-size:.9rem" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(false)">'+T('pgn_export_include_annotations_no')+'</button>';
  html+='</div>';
  html+='<div style="margin-top:10px;text-align:center"><button class="btn" style="font-size:.78rem;padding:6px 14px" onclick="try{HapticManager.fire(\'BUTTON_PRESS\')}catch(_){};this.closest(\'.dov\')._cb(null)">'+T('cancel')+'</button></div>';
  dlg.innerHTML=html;
  overlay.appendChild(dlg);
  function _dismiss(result){
    _pgnExportDialogActive=false;
    if(typeof window!=='undefined')window._pgnExportDialogResult=result;
    overlay.remove();
    callback(result);
  }
  overlay._cb=_dismiss;
  // v1.1.1 Phase 65: Expose _dismiss globally so handleBackPress can call it.
  _pgnExportDialogDismiss=function(){_dismiss(null);};
  document.body.appendChild(overlay);
  try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}
function copyMoveHistory(){
  // v1.1.1 Phase 63: Ask whether to include annotations
  _showPGNExportAnnotationDialog(function(includeAnn){
    if(includeAnn===null)return; // cancelled
    const pgn=_buildPGNString(false,includeAnn);
    if(!pgn){showToast(T('no_move_records'));return}
    safeCopyToClipboard(pgn,T('pgn_copied')).catch(function(e){console.warn('[AIBridge]',e);});
  });
}
// v1.2.4 round-161 (N10): the no-SAF (clipboard) export has no native request id, so its
//   late receipt used to arrive with requestId==null and settle whichever save-then-continue
//   action was registered at that moment. Every no-SAF export now allocates a distinct JS
//   identity and announces it through the same _pgnExportStarted path as the native picker.
let _pgnExportNoSafSeq=0;
// v1.0.2 FEATURE (audit): export the current game's PGN to a user-chosen file
// via Android SAF (ACTION_CREATE_DOCUMENT). Mirrors the settings-export flow.
function exportPGNToFile(forceVariations, saveToken){
  // v1.1.1 Phase 63: Ask whether to include annotations
  _showPGNExportAnnotationDialog(function(includeAnn){
    if(includeAnn===null)return; // cancelled
    // v1.2.4 round-163 (C1-5): save-then-continue explicitly forces variations on
    //   (the global showVariations preference is never modified).
    // v1.2.4 round-163 (C1-6): refresh the save receipt snapshot immediately before
    //   building the PGN, i.e. at the same stable instant as the content itself.
    if(saveToken!==undefined&&saveToken!==null&&typeof _pgnSaveRefreshSnapshot==='function'){
      try{_pgnSaveRefreshSnapshot(saveToken);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    }
    const pgn=_buildPGNString(forceVariations===true,includeAnn);
    if(!pgn){showToast(T('no_move_records'));return}
    // v1.2.4 round-166 (CR#07): record the built PGN's clock/time/annotation
    //   completeness for the pending save receipt (same instant as construction).
    if(saveToken!==undefined&&saveToken!==null&&typeof _pgnSaveRecordBuilt==='function'){
      try{_pgnSaveRecordBuilt(saveToken,pgn,includeAnn);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    }
    // v1.2.4 round-91 (P1-8): exporting a PGN does not depend on the engine.
    //   Without requireEngine=false the whole callback was skipped while the
    //   engine was crashing / restarting / still initialising -- no picker,
    //   no clipboard copy, not even a toast.
    _bridgeCall(function(bridge){
      if(typeof bridge.openPGNExportFilePicker==='function'){
        bridge.openPGNExportFilePicker(pgn);
      }else{
        // Fallback: copy to clipboard if SAF unavailable
        // v1.2.4 round-153 (O03): the clipboard write IS the export here — report the
        //   receipt the no-SAF path would otherwise never send.
        // v1.2.4 round-154 (N29–N31): that receipt follows the ACTUAL copy result; a
        //   failed copy keeps the current game instead of letting "save then continue"
        //   discard it unexported.
        // v1.2.4 round-161 (N10): allocate a request identity BEFORE the write and pass it
        //   on the receipt. The old id-less receipt was accepted by _pgnExportReceipt
        //   unconditionally, so a late receipt from an earlier normal export settled a
        //   save-then-continue action registered after it started.
        const _noSafReqId='js-pgn-export-'+(++_pgnExportNoSafSeq);
        onPGNExportStarted(_noSafReqId);
        safeCopyToClipboard(pgn,T('pgn_copied')).then(function(copied){
          if(typeof _pgnExportReceipt==='function')_pgnExportReceipt(copied===true,_noSafReqId);
        },function(){
          if(typeof _pgnExportReceipt==='function')_pgnExportReceipt(false,_noSafReqId);
        });
      }
    },function(){
      // v1.2.4 round-155 (N21/N22): the picker threw or the bridge is absent — release the
      //   parked save-then-continue action now instead of letting it wait for the 60 s timeout.
      if(typeof _pgnExportReceipt==='function'){try{_pgnExportReceipt(false);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
    },false);
  });
}
// v1.2.4 round-155 (N12/N13): the export request identity is allocated by the native
//   picker (the JS-facing method keeps its one-argument signature) and announced before
//   any receipt, so a late receipt of an abandoned export can be told apart from the
//   request the page is currently waiting for.
function onPGNExportStarted(requestId){
  if(typeof _pgnExportStarted==='function'){try{_pgnExportStarted(requestId);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
}
// v1.0.2 FEATURE: callback for PGN export result (mirrors onSettingsExported)
function onPGNExported(success,fileName,requestId){
  if(success){
    showToast(T('pgn_exported')+': '+fileName);
  }else{
    showToast(T('pgn_export_failed'));
  }
  // v1.2.4 round-161 (N10): an id-less receipt (older APK, or a native callback that lost
  //   its id) cannot be proven to belong to the parked save-then-continue export. Only a
  //   receipt naming the pending request may settle it; anything else leaves the action
  //   waiting for its own export (or its 60 s timeout, which keeps the current game).
  if(requestId==null&&typeof _pgnExportPendingAction!=='undefined'&&_pgnExportPendingAction){
    console.warn('[AIBridge] onPGNExported: ignored an id-less receipt while a save-then-continue export is pending');
    return;
  }
  // v1.2.4 round-153 (O03): this is the ONLY success signal for a save-then-continue
  //   flow — the follow-up runs here, and a cancel/failure keeps the current game.
  if(typeof _pgnExportReceipt==='function'){try{_pgnExportReceipt(!!success,requestId);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
}
// v1.2.4 round-158 (N85): the user dismissed the picker (or the pending record was dropped) —
//   settle a parked "save then continue" WITHOUT the "export failed" toast. An older APK
//   never sends this callback, so the page then keeps its round-155 60s timeout behavior.
function onPGNExportCancelled(requestId){
  if(typeof _pgnExportReceipt==='function'){try{_pgnExportReceipt(false,requestId);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
}
// v1.0.2 NEW FEATURE: 📊统计 — open a fullscreen stats page that renders the
// current game's PGN with rich formatting + computes statistics (material
// balance per move, control map, move classifications from cached evals, etc.).
// The stats page is a separate HTML file (assets/stats.html) loaded into a new
// WebView activity by the Java side. The PGN is passed via the bridge and
// stored in a JS variable that stats.html reads on load.
function openStatsPage(bypassCompletenessCheck){
  // v1.2.1 round-11 (Bug #2 fix): In review mode, ensure ALL moves have been
  //   evaluated before opening the stats page. Previously, if the user opened
  //   📊 after navigating through only some moves, the stats page received an
  //   evals array with null entries for unanalyzed moves — causing the "move
  //   quality" / "eval trend" sections to silently skip those moves, so the
  //   completeness of stats data varied depending on which move was selected
  //   when 📊 was pressed. The stats page is meant to be a complete picture
  //   of the game; partial data is a bug, not a feature.
  //   Fix: detect uncached steps in review mode and auto-trigger analyze-all.
  //   The pending flag is read by _reviewAnalyzeAdvance()'s completion branch
  //   (in ui.js) to re-invoke openStatsPage() once every step is cached.
  //   If every step is already cached (or we're not in review mode), fall
  //   through to the normal open-stats flow.
  // v1.2.4 round-162 (N02/N04): a just-completed batch opens stats directly once; the
  // completeness gate must not demand that every step of a big game stay resident in the LRU.
  // v1.2.4 round-163 (C2-1): explicit per-call argument only — no mutable window global that a
  // later manual open could inherit after a cancelled/teardown timer.
  const _statsBypass=(bypassCompletenessCheck===true);
  if(!_statsBypass&&typeof reviewMode!=='undefined'&&reviewMode
     &&typeof reviewStates!=='undefined'&&reviewStates&&reviewStates.length>0
     &&typeof moveRecords!=='undefined'&&moveRecords){
    // Mirror reviewAnalyzeAll()'s coverage check: 0..moveRecords.length inclusive.
    const _lastStep=moveRecords.length;
    let _uncachedCount=0;
    for(let i=0;i<=_lastStep;i++){
      if(!_reviewEvalCache.has(i))_uncachedCount++;
    }
    if(_uncachedCount>0){
      // Set pending flag (consumed by _reviewAnalyzeAdvance on completion).
      // Guard against double-trigger: if a batch is already running for this
      // purpose, just show a toast and return.
      if(typeof window!=='undefined'){
        if(window._pendingOpenStats&&(typeof _reviewAnalyzeAllActive==='undefined'||_reviewAnalyzeAllActive)){
          // round-97 (BUG-02): only gate while a batch is ACTUALLY running.
          //   A stale flag left behind by a terminated batch must not block 📊.
          // Already pending — user clicked 📊 again while batch is running.
          // Show progress toast and bail out (don't open stats yet).
          try{
            const _cached=_reviewAnalyzedCount();
            const _total=_lastStep+1;
            // v1.2.1 round-16: include the 'stats will open after analysis'
            //   hint so the user knows to wait instead of clicking 📊 again.
            showToast(T('analyzing_progress')+' ('+_cached+'/'+_total+') \u2014 '+T('stats_will_open_after_analysis'));
          }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
          return;
        }
        window._pendingOpenStats=true;
        // v1.2.1 round-11 (Bug #2 fix hardening): safety timeout — if the
        //   batch never completes within the timeout (e.g., engine stuck
        //   unrecoverable, or a bug prevents the completion branch from
        //   firing), clear the pending flag so the user can retry 📊
        //   instead of being permanently locked out.
        // v1.2.3 round-56 (C1): timeout is now DYNAMIC — the hardcoded 10min
        //   misfired on long games: _uncachedCount steps at up to 60s/step
        //   (per-step safety timer) can legitimately need far more than 10min
        //   (e.g. a 150-move game with a cold engine ≈ 150×60s = 150min worst
        //   case). Scale with the actual uncached-step count (60s per step,
        //   matching the per-step safety timer), floor 10min for short games.
        const _pendingTimeoutMs=Math.max(600000,_uncachedCount*60000);
        if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);}
        window._pendingOpenStatsTimer=setTimeout(function(){
          if(window._pendingOpenStats){
            window._pendingOpenStats=false;
            console.warn('openStatsPage: pending-stats safety timeout fired ('+Math.round(_pendingTimeoutMs/60000)+'min) — batch did not complete');
            // v1.2.1 round-16: proper i18n (was previously mixed zh+en
            //   "T('analyzing_progress') + ' timed out'").
            try{showToast(T('analysis_timed_out_retry'));}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
          }
          window._pendingOpenStatsTimer=null;
        },_pendingTimeoutMs);
      }
      // v1.2.1 round-11 (Bug #2 fix): If a batch is already running (user
      //   clicked "Analyze All" manually before clicking 📊), DON'T restart
      //   it — that would corrupt the batch state. Instead, just wait for
      //   the existing batch to complete; the completion branch will see
      //   our _pendingOpenStats flag and open stats automatically.
      if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive){
        try{
          // v1.2.1 round-16: include the 'stats will open after analysis' hint.
          showToast(T('analyzing_progress')+' ('+_reviewAnalyzedCount()+'/'+(_lastStep+1)+') \u2014 '+T('stats_will_open_after_analysis'));
        }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        return; // existing batch will trigger openStatsPage on completion
      }
      // Kick off analyze-all. reviewAnalyzeAll() is exported by ui.js and
      // operates on the same _reviewEvalCache / reviewStates globals this
      // module also uses, so the batch will populate the cache correctly.
      try{
        if(typeof reviewAnalyzeAll==='function'){
          // v1.2.3 P2 (Issue #47 path 3): Split the single combined toast into
          //   two staged toasts. The previous single toast concatenated the
          //   intent ("stats will open after analysis") AFTER the progress
          //   info, so users fixated on the progress half and missed the
          //   intent. Now we show the intent FIRST (1s) so the user registers
          //   it, THEN defer reviewAnalyzeAll() so its own "analyzing_all"
          //   progress toast replaces the intent toast at ~1s — giving the
          //   user a clear intent→progress sequence. The 1s delay is short
          //   enough not to feel sluggish (analysis itself takes much longer)
          //   but long enough to read the 10-char intent message.
          showToast(T('stats_will_open_after_analysis'),1500);
          try{HapticManager.fire('BUTTON_PRESS');}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
          setTimeout(function(){
            try{reviewAnalyzeAll();}catch(e){console.error('openStatsPage: deferred analyze-all trigger failed:',e);}
          },1000);
          return; // stats will open when batch completes
        }
      }catch(e){console.error('openStatsPage: analyze-all trigger failed:',e);}
      // If we reach here, analyze-all couldn't start — fall through and open
      // stats with whatever data is cached (better than silence).
      if(typeof window!=='undefined')window._pendingOpenStats=false;
    }
  }
  // v1.0.4 Rev28: ALWAYS sync the current main/review game state to the stats
  // page. Previously, this used _cachedOriginalPGN (the text from the last
  // importPGN/importPGNFile call) which became STALE when the user played new
  // moves after importing — the stats page would show the imported PGN's moves,
  // not the current game's moves.
  //
  // Now we ALWAYS rebuild the PGN from the current moveRecords via
  // _buildPGNString(true) (forceIncludeVariations=true). This includes:
  //   - All moves in moveRecords (including post-import moves)
  //   - Variations (forced on, independent of showVariations UI toggle)
  //   - [%eval] from the review cache
  //   - [%emt]/[%clk]/[%csl]/[%cal] annotations
  //   - Seven-Tag Roster + supplementary tags ([FEN], [SetUp], [Variant],
  //     [TimeControl], [Termination] for resignations, etc.)
  //
  // The only downside: if the user imported a PGN with rich annotations that
  // _buildPGNString() doesn't preserve (e.g., custom comments, NAGs not in
  // our cache), those are lost. This is an acceptable trade-off — the stats
  // page's job is to analyze the CURRENT game, not the original import text.
  // (The original import text is still preserved in _cachedOriginalPGN for
  // the PGN cache save 📚 feature.)
  let pgn=_buildPGNString(true,true); // forceIncludeVariations=true, includeAnnotations=true
  // v1.0.3 fallback: if _buildPGNString returned empty (e.g., no moveRecords),
  // try _cachedOriginalPGN as a last resort (e.g., FEN-only imports that didn't
  // generate moveRecords but did set _cachedOriginalPGN).
  if(!pgn&&_cachedOriginalPGN){
    pgn=_cachedOriginalPGN;
  }
  if(!pgn){showToast(T('no_move_records'));return}
  // Also gather per-move eval cache data so the stats page can show
  // classification + eval trend without re-running the engine.
  const evalData=[];
  if(_reviewEvalCache !== undefined){
    for(let i=0;i<moveRecords.length;i++){
      // v1.0.2 PERF: use peek() — iterating over all moves, no need to refresh LRU.
      const c=_reviewEvalCache.peek(i+1);
      // Use !=null so mate:0 (checkmate-now) is distinct from mate:null (no mate).
      // v1.2.4 round-124 (B7-02): a terminal entry (T06: kind:'terminal') must
      //   stay terminal on the stats page — passing only eval/mate turned a
      //   stalemate into an ordinary score and fabricated a cp swing.
      evalData.push(c?{eval:c.eval||0,mate:c.mate!=null?c.mate:0,depth:c.depth||0,wdlW:c.wdlW!=null?c.wdlW:-1,wdlD:c.wdlD!=null?c.wdlD:-1,wdlL:c.wdlL!=null?c.wdlL:-1,kind:c.kind||null,result:c.result||null,mateConfirmed:c.mateConfirmed===true}:null);
    }
  }
  // v1.0.2 FIX: Also send the parsed move records (from/to/piece/captured/promotion/notation)
  // so the stats page doesn't have to re-parse the PGN string with its simplified parser.
  // The simplified parser in stats.html (applySANMove/canMoveTo) doesn't handle check
  // detection, proper disambiguation, en passant edge cases, etc. — once one move fails
  // to parse, the state doesn't advance and all subsequent moves cascade-fail. This was
  // the root cause of the "total moves cannot exceed 98" bug: real games with complex
  // middlegame/endgame moves would hit a parse failure around move 98-99 (typically a
  // disambiguation or check-evasion move the simplified parser couldn't handle), and
  // every move after that was silently dropped.
  // By sending the authoritative move records from the main app (which uses the full
  // legalMoves/moveAlg logic), the stats page can replay them correctly via its
  // executeMove() (which correctly advances state) without any SAN parsing.
  const moveData=[];
  for(let i=0;i<moveRecords.length;i++){
    const mr=moveRecords[i];
    if(!mr){
      // null placeholder (Black-to-move start) — preserve as null
      moveData.push(null);
    }else{
      moveData.push({
        from:mr.from,
        to:mr.to,
        piece:mr.piece?{type:mr.piece.type,color:mr.piece.color}:null,
        captured:mr.captured?{type:mr.captured.type,color:mr.captured.color}:null,
        promotion:mr.promotion||null,
        notation:mr.notation||'',
        // v1.2.4 round-124 (B7-01): the castling identity must travel with the
        //   record — N02 lets the player choose a plain Kg1 in Chess960 even
        //   when the castling right is present, and coordinates alone cannot
        //   tell the two apart on the stats page.
        isCastling:!!mr.isCastling
      });
    }
  }
  // v1.2.1 (round-6 bugfix): Collect ALL visual annotations (both imported
  //   and auto-generated) so the stats page can display them. Previously,
  //   _buildPGNString only exported imported=true entries (per Phase 62 design
  //   to avoid polluting PGN export with auto-generated UI aids), so the stats
  //   page's PGN-text scan never found auto-generated annotations — the visual
  //   annotations section was silently hidden for all newly-played games.
  //   Fix: send a separate visualAnnotations field with all cache entries
  //   (imported + auto-generated), keyed by moveIdx. The stats page uses this
  //   as the primary data source, falling back to PGN-text scan only if absent.
  //   (Note: round-7 reverted the Phase 62 imported-only filter in
  //   _buildPGNString, so PGN export now includes all annotations too. The
  //   visualAnnotations payload remains as the primary stats data source for
  //   consistency and forward-compatibility.)
  const vaData={};
  if(typeof _visualAnnotationsCache!=='undefined'&&_visualAnnotationsCache){
    // v1.2.1 round-11 (review P2 fix): use forEach instead of for...of so a
    //   non-Map _visualAnnotationsCache (e.g., a plain object accidentally
    //   assigned, or a null/undefined slipped past the guard) doesn't throw
    //   TypeError. forEach exists on Map and Array; if it's missing we fall
    //   back to Object.keys iteration which handles plain objects too.
    //   This makes the stats-page payload resilient to cache-shape drift.
    if(typeof _visualAnnotationsCache.forEach==='function'){
      _visualAnnotationsCache.forEach(function(v,k){
        if(k==='_initial')return; // initial-position annotation, not move-scoped
        if(!v||(!v.csl&&!v.cal))return;
        vaData[k]={csl:v.csl||[],cal:v.cal||[]};
      });
    }else{
      // Plain-object fallback (defensive — current code always uses Map)
      for(const k in _visualAnnotationsCache){
        // v1.2.4 round-170 (WebView 84 baseline): Object.hasOwn needs Chrome
        //   93+ and throws on the supported WebView 84-92 floor (same fix as
        //   state-store.js round-46 PR53 CR#8). Use the ES3-safe, shadow-proof
        //   Object.prototype.hasOwnProperty.call instead.
        if(!Object.prototype.hasOwnProperty.call(_visualAnnotationsCache,k))continue;
        if(k==='_initial')continue;
        const v=_visualAnnotationsCache[k];
        if(!v||(!v.csl&&!v.cal))continue;
        vaData[k]={csl:v.csl||[],cal:v.cal||[]};
      }
    }
  }
  let payload=JSON.stringify({pgn:pgn,evals:evalData,moveRecords:moveData,visualAnnotations:vaData,playerColor:playerColor,lang:(typeof _lang!=='undefined'?_lang:'zh'),gameVariant:(gameVariant !== undefined?gameVariant:null)});
  // v1.2.3 round-48 (ROB-2): the payload is delivered to StatsActivity as an
  //   Intent extra, which is subject to the ~1MB Binder transaction cap —
  //   an oversized payload makes StockfishNative.openStatsPage's startActivity
  //   throw TransactionTooLargeException (caught → only a Toast, the stats
  //   page silently never opens). If the payload exceeds 900KB, drop the
  //   visualAnnotations field (the stats page tolerates its absence — it
  //   falls back to the PGN-text scan, which still finds imported [%csl]/
  //   [%cal] annotations) and set a truncation marker so consumers can tell.
  // v1.2.4 round-85 (PR #64 review): the budget is now measured in the
  //   ACTUAL Parcel encoding. Android marshals the Intent's String extra as
  //   UTF-16 — 2 bytes per code unit (see _parcelStringBytes) — NOT UTF-8.
  //   The round-84 UTF-8 measurement over-blocked legitimate CJK payloads:
  //   ~400,000 Chinese characters marshal to ~800KB of Parcel bytes and FIT
  //   the Binder transaction, but measured ~1.2MB as UTF-8, so the stats
  //   page refused to open at all (the inverse of the round-48 char-count
  //   under-block). The 900KB figure stays, but as Parcel bytes with a
  //   16KB headroom carved out for the Intent's OTHER contents (component,
  //   flags, metadata, Parcel per-string headers).
  const _PARCEL_BUDGET_BYTES=900*1024;
  const _PARCEL_HEADROOM_BYTES=16*1024;
  let _payloadBytes=_parcelStringBytes(payload);
  if(_payloadBytes>_PARCEL_BUDGET_BYTES-_PARCEL_HEADROOM_BYTES){
    console.warn('openStatsPage: payload exceeds the Parcel budget ('+_payloadBytes+' UTF-16 marshalled bytes) — dropping visualAnnotations to stay under the Binder transaction limit');
    payload=JSON.stringify({pgn:pgn,evals:evalData,moveRecords:moveData,playerColor:playerColor,lang:(typeof _lang!=='undefined'?_lang:'zh'),gameVariant:(gameVariant !== undefined?gameVariant:null),visualAnnotationsTruncated:true});
    // v1.2.3 round-54 (PR56 CR#4): a pgn/evals/moveRecords payload can still
    //   exceed the Binder cap after the annotations drop — startActivity would
    //   throw TransactionTooLargeException in Java and the stats page never opens.
    //   round-179 A-04: there is no automatic clipboard fallback; tell the user
    //   instead and leave copying as an explicit action.
    _payloadBytes=_parcelStringBytes(payload);
    if(_payloadBytes>_PARCEL_BUDGET_BYTES-_PARCEL_HEADROOM_BYTES){
      console.warn('openStatsPage: payload still exceeds the Parcel budget ('+_payloadBytes+' UTF-16 marshalled bytes) after dropping annotations — not opening stats');
      // v1.2.4 round-179 (A-04 / M-08): no AUTOMATIC clipboard write. The user
      //   is told the stats page could not open; copying stays an explicit action.
      showToast(T('stats_open_failed'),2600);
      return;
    }
  }
  // v1.2.4 round-91 (P1-8): opening the stats page is a pure file/UI action.
  _bridgeCall(function(bridge){
    if(typeof bridge.openStatsPage==='function'){
      bridge.openStatsPage(payload);
    }else{
      // v1.2.4 round-179 (A-04 / M-08): bridge method missing — tell the user
      //   instead of silently writing the PGN to the clipboard for them.
      showToast(T('stats_open_failed'),2600);
    }
  },undefined,false);
}
// v1.0.2 NEW FEATURE: Stats page callbacks
function onStatsHTMLExported(success,fileName){
  if(success){
    showToast(T('stats_saved')+': '+fileName);
  }else{
    showToast(T('stats_export_failed'));
  }
}
// MainActivity owns the SAF result boundary.  Keep its receipt machine-only:
// provider details, URI strings and exception text must never reach the UI.
// Unknown/legacy values collapse to the generic picker error rather than being
// rendered as a translation key or raw native message.
function onFilePickerError(reason){
  const code=reason==='engine_unavailable'?'engine_unavailable_bridge':
    reason==='no_data'?'file_picker_no_data':'file_picker_unavailable';
  showToast(T(code));
}
// v1.2.4 round-84 (R77 FUNC-02/BUG-04): Java-side receipt for a FAILED
//   stats-page handoff (startActivity threw after the JS-side budget passed,
//   or the Activity was finishing/destroyed). Java invokes onStatsOpenFailed()
//   via postJsCallback so the web layer informs the user.
// v1.2.4 round-179 (A-04 / M-08): the receipt only informs — it must NOT
//   auto-write the game into the clipboard (privacy + surprise-copy). The
//   explicit copy controls (copyMoveHistory / copyReviewPGN) remain available.
function onStatsOpenFailed(){
  console.warn('onStatsOpenFailed: stats-page handoff failed on the Java side');
  try{
    if(typeof showToast==='function')showToast(T('stats_open_failed'),2600);
  }catch(e){console.error('onStatsOpenFailed fallback error:',e);}
}
// v1.2.4 round-84 (R77 BUG-04/UP0-ROB-05) → round-85 (PR #64 review):
//   Parcel-side string size for the Binder transaction budget. Android's
//   Parcel marshals a String extra as UTF-16 — 2 bytes per UTF-16 code unit
//   plus a small length header — so the true transaction cost is 2*length
//   bytes: NOT the UTF-8 size (a 400k-CJK-char payload is ~800KB on the
//   Parcel but ~1.2MB as UTF-8 — the round-84 UTF-8 measurement over-blocked
//   exactly that payload), and NOT the unconverted character count (the
//   round-48 bug: under-counted CJK ~3x). ASCII-heavy PGNs also marshal as
//   2-byte units — that is the physical reality of the Parcel, and it is
//   what a file/token handoff would have to respect as well. No
//   code-unit/bmp walks remain: `String.length` IS the UTF-16 code-unit
//   count, so the estimate is allocation-free and exact.
function _parcelStringBytes(s){
  if(s==null)return 0;
  // 16 bytes covers the Parcel string header (length + signature bytes) with
  // margin; the dominant cost is the 2-byte-per-code-unit payload itself.
  return 16+2*s.length;
}
// v1.2.4 round-84 (R77 FUNC-01): runtime-permission dialog results. Java's
//   MainActivity.onRequestPermissionsResult now routes the storage (3001) and
//   notification (3002) request outcomes here instead of dropping them. The
//   pending-operation auto-retry stays with the original caller (it knows
//   what to re-run); this handler guarantees the user gets bilingual
//   feedback the moment the dialog closes instead of silence.
function onPermissionResult(granted,kind){
  const _k=String(kind||'');
  try{
    if(_k==='notification'){
      showToast(granted?T('notification_permission_granted'):T('notification_permission_denied'));
    }else{
      showToast(granted?T('permission_granted_retry'):T('permission_denied'));
    }
  }catch(e){console.warn('[AIBridge]',e?.message??e);}
}
// v1.0.2 NEW FEATURE: Stats page requests to enter review mode.
// (onStatsRequestImport removed in v1.0.2 — stats page now opens SAF picker directly via statsSelectPGNFile.)
// v1.0.2 FIX: Show a toast when there are no moves to review, instead of
// silently doing nothing — the user otherwise has no feedback that the tap
// was registered but the request couldn't be honored.
function onStatsRequestReview(){
  if(moveRecords?.length>0){
    enterReview();
  }else{
    showToast(T('no_move_records'));
  }
}
function copyReviewPGN(){
  if(!moveRecords||!moveRecords.length){showToast(T('no_move_records'));return}
  copyMoveHistory();
}
function _fallbackCopy(text,successMsg){
  const ta=document.createElement('textarea');
  ta.value=text;ta.style.cssText='position:fixed;left:-9999px;top:-9999px';
  document.body.appendChild(ta);ta.select();
  let copied=false;
  try{copied=document.execCommand('copy')===true;}catch(e){copied=false;}
  finally{ta.remove();}
  if(copied){if(successMsg)showToast(successMsg);}
  // v1.2.4 round-159 (N37): no successMsg = best-effort copy after the file was already
  //   written/exported; a failure must not overwrite that receipt with "copy failed".
  else if(successMsg)showToast(T('copy_failed'));
  return copied;
}
// Unified clipboard helper — handles WebView compatibility (secure context, user gesture)
// v1.2.4 round-154 (N29–N31): resolves the REAL copy result (true/false, never a
//   rejection) — the no-SAF export path may only report its receipt after it settles.
function safeCopyToClipboard(text,successMsg){
  const fb=function(){
    try{return Promise.resolve(_fallbackCopy(text,successMsg)===true);}
    catch(e){console.warn('[AIBridge]',e?.message?e.message:e);return Promise.resolve(false);}
  };
  if(navigator.clipboard&&window.isSecureContext&&typeof navigator.clipboard.writeText==='function'){
    // A synchronous throw from writeText becomes a rejection here, so no try/catch is needed.
    return Promise.resolve().then(function(){return navigator.clipboard.writeText(text);}).then(function(){if(successMsg)showToast(successMsg);return true;},fb);
  }
  return fb();
}
// HTML-escape helper: prevents XSS when inserting dynamic text into HTML/onclick attributes
// v1.0.2 PERF (first-principles): single-pass regex with callback instead of
// 5 chained .replace() calls. The previous version allocated 5 intermediate
// strings per escape; _esc is called on every move notation, every file path,
// every ECO name, etc. during render — at 64 squares × multiple labels per
// square, this was a measurable allocation hotspot.
const _ESC_MAP={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const _ESC_RE=/[&<>"']/g;
function _esc(s){return String(s).replace(_ESC_RE,c=>_ESC_MAP[c]);}
// XSS-safe JS string escaper — for inserting paths into onclick='...' attributes
// _esc() escapes for HTML, but paths in onclick JS strings need JS-level escaping
// e.g. /sdcard/0'Brien/ — the single quote would break the onclick attribute
// v1.0.8 PHASE 32 ROBUSTNESS: also HTML-escape < > & so that a path containing
//   "<script>" cannot inject HTML. The caller wraps the value in single quotes
//   inside a double-quoted onclick attribute, so we must escape for BOTH the JS
//   string literal context AND the HTML attribute context. Previously only the
//   JS context was escaped, leaving an XSS vector via < > & in the path.
const _ESCJS_MAP={'\\':'\\\\',"'":"\\'",'"':'&quot;','\n':'\\n','\r':'\\r','<':'&lt;','>':'&gt;','&':'&amp;'};
const _ESCJS_RE=/[\\'"\n\r<>&]/g;
function _escJs(s){return String(s).replace(_ESCJS_RE,c=>_ESCJS_MAP[c]||c);}

/**
 * Format a variation for display in move records and review panel.
 * Produces PGN RAV (Recursive Annotation Variation) compliant text.
 * Supports both the new variations array format (pre-computed SAN) and
 * legacy UCI string format (with optional game state for SAN conversion).
 *
 * PGN RAV rules:
 *   - Variations are enclosed in () parentheses
 *   - After white's move, variation starts with black's: 1. e4 (1...c5 2. Nc3)
 *   - After black's move, variation starts with white's: 1. e4 e5 (2. d4 exd4)
 *
 * @param {string|Object} variation - UCI variation string, or object { san, firstMoveIsWhite }
 * @param {number} moveNum - Starting move number for the variation
 * @param {boolean} isAfterWhiteMove - True if variation is attached after a white move
 * @param {Object} [state] - Game state for SAN conversion (optional, for legacy UCI strings)
 * @returns {string} PGN RAV formatted text (no HTML wrapping)
 */
function _formatVariation(variation, moveNum, isAfterWhiteMove, state){
  if(!variation)return '';

  // New format: variation object with pre-computed SAN
  if(typeof variation==='object'&&variation.san){
    // Use the variation's own varMoveNum if available
    const vMoveNum = (variation.varMoveNum!=null) ? variation.varMoveNum : moveNum;
    const rav=_formatSANAsRAV(variation.san, vMoveNum, variation.firstMoveIsWhite);
    return rav;
  }

  // Legacy format: UCI string — convert to SAN if state provided, else use _uciToSimple
  const uciStr=typeof variation==='string'?variation:'';
  if(!uciStr)return '';
  const moves=uciStr.trim().split(/\s+/);
  if(!moves.length)return '';

  let parts=[];
  let currentIsWhite=!isAfterWhiteMove; // First variation move is the opposite side
  // After black's move, the next move is white's at moveNum+1
  // After white's move, the variation starts with black's at the same moveNum.
  let currentNum=isAfterWhiteMove ? moveNum : moveNum + 1;
  let currentState=state||null; // Walk the state for SAN conversion

  for(let i=0;i<moves.length;i++){
    const mv=moves[i];
    if(!mv||mv.length<4)continue;

    let sanMove;
    if(currentState){
      // Full SAN conversion using game state
      const result=_uciToSAN(mv, currentState);
      sanMove=result.san;
      currentState=result.postState;
    }else{
      // Fallback: simplified notation (no disambiguation/check/checkmate)
      sanMove=_uciToSimple(mv);
    }

    if(currentIsWhite){
      parts.push(currentNum+'.'+sanMove);
    }else{
      if(i===0){
        // First move of variation starting with black's move
        parts.push(currentNum+'...'+sanMove);
      }else{
        parts.push(sanMove);
      }
      currentNum++;
    }
    currentIsWhite=!currentIsWhite;
  }
  return parts.join(' ');
}

/**
 * Format a pre-computed SAN string as PGN RAV text with move numbers.
 * @param {string} sanString - Space-separated SAN moves (e.g., "e5 Nf3 Nc6")
 * @param {number} moveNum - Starting move number
 * @param {boolean} firstMoveIsWhite - True if the first SAN move is white's
 * @returns {string} PGN RAV formatted text (e.g., "1...e5 2.Nf3 Nc6")
 */
/**
 * v1.2.4 round-86 (work package B): the SINGLE normalisation + de-duplication
 * point for PGN variations.
 *
 * Why this exists: four different writers push into `mr.variations`
 *   W1  _checkPVDivergenceSANs   (ai-bridge.js)  group='multipv'  key: san
 *   W2  _attachDivergentPV        (ai-bridge.js)  group='multipv'  key: group+san
 *   W3  importPGN relocation      (tablebase.js)  group='pgn'     key: (none)
 *   W4  importPGN sweep            (tablebase.js)  (post-pass)    key: group+san
 * while BOTH consumers -- the PGN exporter (pgn-standard.js composePGN) and
 * the on-screen renderer (_formatVariationGroups) -- emit one RAV per array
 * entry with no filtering of their own.  With three different producer keys,
 * the SAME route could reach the PGN twice: W2's guard demanded
 * `group==='multipv'`, so a `group:'pgn'` entry holding the same SAN did not
 * stop it.  Reachable through the ordinary product flow (save the game to the
 * PGN cache -> reload it -> keep playing -> the engine re-derives the same
 * route).
 *
 * The invariant is therefore expressed at the OUTPUT boundary: for a given
 * move record, the emitted RAV sequence contains no two equivalent routes.
 * The producer-side guards are an optimisation (they avoid useless writes),
 * not the guarantee.
 *
 * The key is the FINAL RAV TEXT (including the "N..." prefix and move
 * numbers) -- i.e. exactly what the reader sees -- so that an entry imported
 * as `group:'pgn'` and one derived by the engine as `group:'multipv'` collapse
 * into one when they denote the same line.
 *
 * @param {Object|Array} mrOrVars  a move record, or the bare variations array
 *                                  (the display path passes an array).
 * @param {Object} ctx  {vmnFallback:number, fiwFallback:boolean}
 *   The two fallbacks MUST be copied verbatim from the call site's existing
 *   expressions -- this function deliberately performs no "owner is white ->
 *   invert" inference of its own.
 * @returns {Array<{san:string, src:Object}>} first occurrence kept, duplicates
 *   dropped.
 */
// v1.2.4 round-87 (T-13): the IDENTITY of a variation line is its final RAV
//   TEXT. `group` is a provenance marker, not part of the identity: a route
//   imported as 'pgn' and the same route derived by the engine as 'multipv'
//   denote the SAME alternative line.
//   The key computation lives in ONE helper so that the write boundary (the
//   producers) and the output boundary (_normalizedVariations) agree --
//   round-86 de-duplicated only at the output boundary, so a producer still
//   stored both copies and the duplicate survived until serialization.
//   The prefix rule is unchanged: null check, NOT `||` -- a legitimate 0 must
//   not fall back to vmn.
const _VARIATION_SKIP_GROUPS=new Set(['analysis','ponder']);

function _variationKey(v, vmnFallback, fiwFallback){
  if(!v?.san)return '';
  const vmn=(v.varMoveNum!=null)?v.varMoveNum:vmnFallback;
  const fiw=(v.firstMoveIsWhite!=null)?v.firstMoveIsWhite:fiwFallback;
  const prefix=v.prefixEllipsis?(((v.prefixEllipsisNum!=null)?v.prefixEllipsisNum:vmn)+'... '):'';
  const rav=prefix+_formatSANAsRAV(v.san,vmn,fiw);
  if(!rav)return '';
  return rav.replace(/\s+/g,' ').trim();
}

function _normalizedVariations(mrOrVars, ctx){
  const vars=Array.isArray(mrOrVars)?mrOrVars:(mrOrVars?.variations||[]);
  const out=[],seen=new Set();
  const vmnFallback=ctx.vmnFallback, fiwFallback=ctx.fiwFallback;
  for(const v of vars){
    if(!v?.san)continue;
    if(_VARIATION_SKIP_GROUPS.has(v.group))continue;
    const rav=_variationKey(v,vmnFallback,fiwFallback);
    if(!rav)continue;
    if(seen.has(rav))continue;
    seen.add(rav);
    out.push({san:rav,src:v});
  }
  return out;
}

function _formatSANAsRAV(sanString, moveNum, firstMoveIsWhite){
  if(!sanString)return '';
  const moves=sanString.trim().split(/\s+/);
  if(!moves.length)return '';
  // Strip any leading move number prefixes from individual moves (defensive —
  // should already be stripped during PGN parsing, but guard against edge cases)
  const cleanMoves=moves.map(m=>m.replace(/^\d+\.+\s*/,'')).filter(m=>m);
  if(!cleanMoves.length)return '';
  let parts=[];
  let currentIsWhite=firstMoveIsWhite;
  let currentNum=moveNum;
  for(let i=0;i<cleanMoves.length;i++){
    const sanMove=cleanMoves[i];
    if(currentIsWhite){
      parts.push(currentNum+'.'+sanMove);
    }else{
      if(i===0){
        // First move of variation starting with black's move
        parts.push(currentNum+'...'+sanMove);
      }else{
        parts.push(sanMove);
      }
      currentNum++;
    }
    currentIsWhite=!currentIsWhite;
  }
  return parts.join(' ');
}

/**
 * Format variation groups for parallel display.
 * ALL variations are 🌿 lines with unified format.
 *
 * v1.0.2 FIX: Line numbers are now assigned SEQUENTIALLY based on the order
 * of variations in the move record's variations array (1, 2, 3, ...).
 * Previously, the labels were derived from group/mpvIndex/lineNum fields,
 * which could COLLIDE — e.g., a mainline group and a multipv[0] group both
 * mapped to 线1, so when both were attached to the same move (a common case
 * after Flip, when divergent mainline + MultiPV predictions end up on the
 * same divergence-point move), the user saw two "🌿线1" labels. Sequential
 * numbering guarantees uniqueness regardless of how the variations were
 * produced.
 *
 * 'analysis' and 'ponder' groups are still skipped entirely.
 */
function _formatVariationGroups(variations, moveNum, isAfterWhiteMove){
  if(!variations||!variations.length)return '';
  // Fallback: if varMoveNum is not stored on the variation, compute it from the
  // global isAfterWhiteMove (backward compatibility with existing move records).
  const defaultVarMoveNum = isAfterWhiteMove ? moveNum : moveNum + 1;
  // v1.2.4 round-86 (work package B): the display path now goes through the
  //   SAME normalisation + de-duplication function as the PGN export path, so
  //   the 🌿 lines and the exported RAVs can no longer diverge (previously the
  //   two paths formatted the prefix and the side independently).
  //   The two fallbacks are copied VERBATIM from the pre-round-86 code:
  //     vmn  -> defaultVarMoveNum
  //     fiw  -> !isAfterWhiteMove
  //   (NOTE: the parameter is named isAfterWhiteMove but callers pass
  //    `i%2===0`, i.e. "owner is white" -- a pre-existing naming drift that is
  //    deliberately NOT changed here, so that the rendered output is
  //    byte-identical to before.)
  const norm=_normalizedVariations(variations,{
    vmnFallback:defaultVarMoveNum,
    fiwFallback:!isAfterWhiteMove
  });
  if(!norm.length)return '';
  let h='';
  // Render ALL lines with unified 🌿 format, using SEQUENTIAL line numbers
  // (1, 2, 3, ...) based on array position. This guarantees unique labels.
  for(let i=0;i<norm.length;i++){
    const line=norm[i];
    const lineNum=i+1;
    h+='<div class="mvar" role="option" aria-disabled="true" aria-selected="false" tabindex="-1"><span style="color:var(--blue,#7eb8da);font-size:.6rem;font-weight:600">🌿 '+T('line_label')+' '+lineNum+'</span> <span style="font-size:.75rem">'+_esc(line.san)+'</span></div>';
  }
  return h;
}

// Convert a single UCI move to simplified algebraic notation for variation display
// e.g. "e2e4" -> "e4", "g1f3" -> "Nf3", "e7e8q" -> "e8=Q"
/**
 * Convert a single UCI move to simplified algebraic notation.
 * @param {string} uci - UCI move string (e.g., "e2e4", "g1f3", "e7e8q")
 * @returns {string} Simplified algebraic notation (e.g., "e4", "Nf3", "e8=Q")
 */
function _uciToSimple(uci){
  if(!uci||typeof uci!=='string'||uci.length<4)return (uci!=null?String(uci):'');
  const fromCol=uci.charCodeAt(0)-97;
  const fromRow=8-Number.parseInt(uci[1]);
  const toCol=uci.charCodeAt(2)-97;
  const toRow=8-Number.parseInt(uci[3]);
  const promo=uci.length>4?uci[4]:null;
  const toFile=String.fromCodePoint(97+toCol);
  const toRank=String(8-toRow);
  // Try to determine piece type from current game state
  let pieceType='pawn';
  // v1.2.3 round-29 (PR52 S6582): collapse `gameState?.board && gameState.board[fromRow]`
  //   into the equivalent `gameState?.board?.[fromRow]` — same semantics, one
  //   fewer property access, no `&&` short-circuit noise.
  if(gameState?.board?.[fromRow]){
    const p=gameState.board[fromRow][fromCol];
    if(p)pieceType=p.type;
  }
  const pieceChar={knight:'N',bishop:'B',rook:'R',queen:'Q',king:'K',pawn:''}[pieceType]||'';
  const promoStr=promo?{q:'=Q',r:'=R',b:'=B',n:'=N'}[promo]||'':'';
  // Handle castling
  // v1.0.6: Chess960-aware. In BOTH standard chess and Chess960, the king
  // always ends on col 6 (kingside) or col 2 (queenside) after castling.
  // However, a normal king move can also land on col 6/2, so we cannot
  // rely on destination column alone. The reliable signal is the DISTANCE:
  //   - Standard chess: king always moves exactly 2 cols to castle
  //   - Chess960: king may move 1-5 cols to castle, BUT a 1-col king move
  //     to g1/c1 is ambiguous (could be a normal king move). We only
  //     treat it as castling if the king moved 2+ cols. The 1-col Chess960
  //     castling case (e.g. king at f1 castling to g1) is handled by the
  //     primary _uciToSAN() path which uses the board state, not this
  //     fallback. This _uciToSimple fallback is only used when _uciToSAN
  //     fails (state desync), so the 1-col ambiguity is acceptable.
  // v1.0.7 PHASE 4: UCI_Chess960 "king-captures-rook" format. When the
  // engine sends castling as "e1h1" (king moves to rook's square), the
  // destination column is NOT 6/2 but the rook's column. We detect this
  // case by checking if the destination square holds a same-color rook
  // (in the current gameState) and the move is on the same rank. If so,
  // we treat it as castling based on the rook's position relative to the
  // king (right of king → kingside O-O; left → queenside O-O-O).
  if(pieceType==='king'){
    // v1.0.7 PHASE 4: Check for UCI_Chess960 king-captures-rook format first.
    // v1.2.3 round-29 (PR52 S6582): collapse `gameState?.board && ...` chain.
    if(gameState?.board?.[fromRow]&&gameState.board[toRow]){
      const _fp=gameState.board[fromRow][fromCol];
      const _tp=gameState.board[toRow][toCol];
      if(_fp?.type==='king'&&_tp?.type==='rook'&&_fp.color===_tp.color&&fromRow===toRow){
        // King "captures" own rook → Chess960 castling notation.
        if(toCol>fromCol)return 'O-O';
        if(toCol<fromCol)return 'O-O-O';
      }
    }
    // Standard / post-rewrite detection: king moved 2+ cols and lands on
    // col 6 (kingside) or col 2 (queenside). This works for both standard
    // chess (e1g1) and Chess960 after uciToCoords rewrites the destination.
    if(Math.abs(toCol-fromCol)>=2){
      if(toCol===6)return 'O-O';
      if(toCol===2)return 'O-O-O';
    }
  }
  // Handle pawn moves
  if(pieceType==='pawn'){
    if(fromCol!==toCol){
      // Pawn capture
      return String.fromCodePoint(97+fromCol)+'x'+toFile+toRank+promoStr;
    }
    return toFile+toRank+promoStr;
  }
  return pieceChar+toFile+toRank;
}

/**
 * Convert a single UCI move to full SAN notation using the chess game state.
 * Uses moveAlg() from game-logic.js for proper disambiguation, captures, castling,
 * promotion (=Q), check (+), and checkmate (#) suffixes.
 * @param {string} uci - UCI move string (e.g., "e2e4", "g1f3", "e7e8q")
 * @param {Object} state - Game state object for piece lookup and legality checks
 * @returns {Object} { san: string, postState: Object } - SAN notation and resulting game state
 */
function _uciToSAN(uci, state){
  if(!uci||typeof uci!=='string'||uci.length<4||!state||!state.board) return { san: _uciToSimple(uci), postState: state };
  const fromCol=uci.charCodeAt(0)-97;
  const fromRow=8-Number.parseInt(uci[1]);
  let toCol=uci.charCodeAt(2)-97;
  let toRow=8-Number.parseInt(uci[3]);
  // Bounds check
  if(fromRow<0||fromRow>7||fromCol<0||fromCol>7||toRow<0||toRow>7||toCol<0||toCol>7)
    return { san: _uciToSimple(uci), postState: state };
  if(!state.board[fromRow]) return { san: _uciToSimple(uci), postState: state };
  const piece=state.board[fromRow][fromCol];
  // v1.2.4 round-92 (CodeRabbit 03:36, Major): remember the castling side
  //   when the Chess960 "king captures own rook" destination is rewritten.
  //   round-91 made _castleSide() authoritative on the EXPLICIT flag in
  //   960, so a flag-less rewrite here left the rook in place while the
  //   king moved to g1/c1 -- board state diverged from the rules.
  let _uciCastle=null;
  // v1.0.7 PHASE 4: UCI_Chess960 "king-captures-rook" castling format.
  // When UCI_Chess960=true, Stockfish sends castling as the king moving to
  // the ROOK's source square (e.g. "e1h1" for kingside with rook on h1).
  // We detect this case (king moves to a square occupied by a same-color
  // rook on the same rank) and rewrite the destination to the king's actual
  // castling destination (col 6 kingside, col 2 queenside). This makes the
  // downstream makeMv/moveAlg correctly detect castling via _castleSide().
  if(piece?.type==='king'&&state.board[toRow]){
    const toPiece=state.board[toRow][toCol];
    if(toPiece?.type==='rook'&&toPiece.color===piece.color&&fromRow===toRow){
      if(toCol>fromCol){
        // Kingside castling — king ends on col 6 (g1/g8)
        toCol=6;
        _uciCastle='kingside';
      }else if(toCol<fromCol){
        // Queenside castling — king ends on col 2 (c1/c8)
        toCol=2;
        _uciCastle='queenside';
      }
    }
  }
  if(!piece){
    // Piece not found — use _uciToSimple() as fallback for notation,
    // AND try to create a minimal postState by moving whatever is at from-square.
    // This prevents UCI leaks and state desync that cascades to all subsequent moves.
    const simpleNotation=_uciToSimple(uci);
    // Attempt minimal state update: if from-square is empty, try to infer piece type
    // from the move pattern (e.g., promotion suffix, castling pattern)
    const promo=uci.length>4?uci[4].toLowerCase():null;
    const inferredType=promo?{q:'queen',r:'rook',b:'bishop',n:'knight'}[promo]:null;
    if(inferredType){
      // Promotion move — the piece is a pawn
      const fromPiece={type:'pawn',color:(fromRow===1?'white':'black')}; // Row 1 = rank 7 = White pawn promoting; Row 6 = rank 2 = Black pawn promoting
      const mv={from:{row:fromRow,col:fromCol},to:{row:toRow,col:toCol},piece:fromPiece,promotion:inferredType};
      const postState=makeMv(state,mv);
      return { san: simpleNotation, postState };
    }
    return { san: simpleNotation, postState: state };
  }
  const promo=uci.length>4?uci[4].toLowerCase():null;
  const promotion=promo?{q:'queen',r:'rook',b:'bishop',n:'knight'}[promo]:null;
  const mv={from:{row:fromRow,col:fromCol},to:{row:toRow,col:toCol},piece,promotion};
  // v1.2.4 round-92: attach the flag to mv.to, mirroring uciToCoords()
  //   (PHASE 71). _castleSide() reads mv.to.castle as its PRIMARY signal;
  //   the Chess960 destination-column fallback was removed in round-91.
  if(_uciCastle)mv.to.castle=_uciCastle;
  const postState=makeMv(state,mv);
  const san=moveAlg(state,mv,postState);
  return { san, postState };
}

/**
 * Convert a UCI PV (principal variation) string to SAN notation,
 * walking through the game state move by move.
 * Each move is converted using _uciToSAN() which provides full SAN with
 * disambiguation, check/checkmate suffixes, etc.
 * @param {string} pvString - Space-separated UCI moves (e.g., "e7e5 g1f3 b8c6")
 * @param {Object} state - Starting game state for the PV
 * @returns {Object} { sanMoves: string, finalState: Object }
 *   sanMoves: Space-separated SAN moves (e.g., "e5 Nf3 Nc6")
 *   finalState: Game state after all PV moves are applied
 */
function _convertPVtoSAN(pvString, state){
  if(!pvString||!state) return { sanMoves: '', finalState: state };
  const uciMoves=pvString.trim().split(/\s+/);
  const sanParts=[];
  let currentState=state;
  for(const uci of uciMoves){
    if(!uci||uci.length<4) continue;
    const result=_uciToSAN(uci, currentState);
    sanParts.push(result.san);
    currentState=result.postState;
  }
  return { sanMoves: sanParts.join(' '), finalState: currentState };
}

// v1.0.2 PERF (first-principles): PV variation cache + fork grafting.
//
// When MultiPV returns N PV lines, they typically share a common prefix
// (e.g. PV1=e4 e5 Nf3 Nc6, PV2=e4 e5 Nf3 d5 — they share "e4 e5 Nf3").
// Naively calling _convertPVtoSAN() on each line independently re-runs
// makeMv/moveAlg for the shared prefix N times. With 8 MultiPV lines of
// 10+ moves each, this is 80+ redundant state clones + moveAlg calls.
//
// _pvCache caches the converted SAN + post-state for every UCI prefix
// encountered during a single _processDeferredVariations() call. The cache
// is keyed by `(state.hash,uciPrefix)` so the same prefix from the same
// starting state is converted exactly once. _checkPVDivergence finds the
// longest shared prefix between two PV lines so the cache lookup is maximal.
//
// The cache is cleared at the start of each _processDeferredVariations()
// call (per-search scope) to bound memory usage.
let _pvCache=new Map();

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPvCache(v){_pvCache=v;}
const _PV_CACHE_MAX=200; // Bound: ~8 PV lines × ~25 moves = 200 entries max

// Convert a PV to SAN using the prefix cache. `stateHash` is the hash of
// `state` so cache hits are correct only when both the starting state AND
// the UCI prefix match — this is critical because the same UCI prefix
// (e.g. "e2e4") applied from different states produces different SAN.
function _convertPVtoSANCached(pvString, state, stateHash){
  if(!pvString||!state) return { sanMoves: '', finalState: state };
  const uciMoves=pvString.trim().split(/\s+/).filter(m=>m?.length>=4);
  if(uciMoves.length===0) return { sanMoves: '', finalState: state };
  const sanParts=[];
  let currentState=state;
  let currentHash=stateHash||state.hash||0;
  // Walk the UCI moves; for each prefix, check the cache. On a miss, convert
  // one move and store the result. On a hit, jump directly to the cached
  // post-state and SAN.
  for(let i=0;i<uciMoves.length;i++){
    const prefix=uciMoves.slice(0,i+1).join(' ');
    const cacheKey=currentHash+'|'+prefix;
    let cached=_pvCache.get(cacheKey);
    if(cached){
      // Hit — reuse the cached SAN for this move and the cached post-state
      sanParts.push(cached.san);
      currentState=cached.postState;
      currentHash=cached.postState.hash||currentHash;
      continue;
    }
    // Miss — convert just this one move from currentState
    const uci=uciMoves[i];
    const result=_uciToSAN(uci, currentState);
    sanParts.push(result.san);
    currentState=result.postState;
    currentHash=currentState.hash||currentHash;
    // Store in cache (with bound check)
    if(_pvCache.size<_PV_CACHE_MAX){
      _pvCache.set(cacheKey,{san:result.san,postState:result.postState});
    }
  }
  return { sanMoves: sanParts.join(' '), finalState: currentState };
}

// v1.0.2 CLEANUP: Removed the dead `_checkPVDivergence(pv1Moves, pv2Moves)`
// function (which found the shared-prefix length between two PV arrays). It
// was a no-arg-namesake of the active `_checkPVDivergence()` below (which
// iterates over `_pendingEnginePVs`), and the JS second-declaration-wins rule
// silently shadowed it — every call site used 0 args, so the dead version
// was never reachable. The active `_convertPVtoSANCached()` finds shared
// prefixes via its own `_pvCache` (keyed by hash+UCI-prefix), so it does not
// need a separate prefix-length helper. Removing this eliminates the
// confusion and the misleading "finds the longest shared prefix" comment.

// ===================== STOCKFISH BRIDGE CALLBACKS =====================

// Generate FEN string from game state
// v1.0.2 PERF (first-principles): hoist the PIECE_FEN lookup table out of
// generateFEN() into module scope. The previous code allocated a fresh
// {white:{...},black:{...}} object on every generateFEN() call — and
// generateFEN is called on every AI move, every hint, and every eval
// request. Module-scope hoisting eliminates the per-call allocation.
const _PIECE_FEN={white:{king:'K',queen:'Q',rook:'R',bishop:'B',knight:'N',pawn:'P'},black:{king:'k',queen:'q',rook:'r',bishop:'b',knight:'n',pawn:'p'}};
const _DEFAULT_FEN='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/**
 * Generate a FEN string from game state.
 * @param {Object} s - Game state object with board, currentTurn, castlingRights, etc.
 * @returns {string} FEN string representation of the position
 */
function generateFEN(s){
  if(!s||!s.board)return _DEFAULT_FEN;
  if(!Array.isArray(s.board)||s.board.length!==8)return _DEFAULT_FEN;
  let fen='';
  for(let r=0;r<8;r++){
    if(!s.board[r])return _DEFAULT_FEN;
    let empty=0;
    for(let c=0;c<8;c++){
      const p=s.board[r][c];
      if(p&&_PIECE_FEN[p.color]&&_PIECE_FEN[p.color][p.type]){if(empty>0){fen+=empty;empty=0}fen+=_PIECE_FEN[p.color][p.type]}
      else{empty++}
    }
    if(empty>0)fen+=empty;
    if(r<7)fen+='/';
  }
  fen+=' '+(s.currentTurn==='white'?'w':'b');
  const cr=s.castlingRights||{};
  // v1.0.7 PHASE 4: Output Shredder-FEN (X-FEN) castling rights when:
  //   1. We're in explicit Chess960 mode (gameVariant === 'chess960' OR
  //      isChess960Mode() returns true), OR
  //   2. The position has castling rights on non-standard squares (king not
  //      on e1/e8, or a castling-rights rook not on a1/h1/a8/h8).
  // In both cases, standard KQkq notation is ambiguous (K implies rook on
  // h1, but the rook may be elsewhere). Shredder notation (file letters
  // A-H/a-h) explicitly names the rook's source file, which is the only
  // lossless way to represent the position.
  // Standard positions (king on e1/e8, rooks on a1/h1/a8/h8) continue to
  // use KQkq for backward compatibility with v1.0.6 and earlier.
  // v1.2.3 round-36 (dedup + robustness): the inline king-position +
  //   corner-rook checks were an UNFIXED copy of _needsShredderFEN() —
  //   they missed the v1.2.3 round-21 per-color gating fix (the inline
  //   king check ran for BOTH colors regardless of which side actually
  //   held castling rights, misclassifying standard positions like
  //   3k4/8/8/8/8/8/8/R3K2R w KQ - 0 1 as Chess960). Replaced with a
  //   single call to _needsShredderFEN(s), which is the canonical,
  //   field-proven implementation already used by tablebase.js for FEN
  //   import. Behavior is now byte-for-byte identical across all 4
  //   Shredder-detection sites.
  let _useShredder=false;
  const _is960=isChess960Active();
  if(_is960)_useShredder=true;
  else{
    _useShredder=_needsShredderFEN(s);
  }
  let castle;
  if(_useShredder&&typeof toShredderCastling==='function'){
    castle=toShredderCastling(cr,s.board);
  }else{
    let _std='';
    if(cr.whiteKingside)_std+='K';
    if(cr.whiteQueenside)_std+='Q';
    if(cr.blackKingside)_std+='k';
    if(cr.blackQueenside)_std+='q';
    castle=_std||'-';
  }
  fen+=' '+(castle||'-');
  let ep='-';
  if(s.enPassantTarget){const et=s.enPassantTarget;const capColor=s.currentTurn;const pd=capColor==='white'?1:-1;for(const dc of[-1,1]){const cr2=et.row+pd,cc2=et.col+dc;if(inB(cr2,cc2)&&s.board[cr2][cc2]&&s.board[cr2][cc2].type==='pawn'&&s.board[cr2][cc2].color===capColor){ep=String.fromCodePoint(97+et.col)+(8-et.row);break;}}}
  fen+=' '+ep;
  fen+=' '+(s.halfMoveClock||0);
  fen+=' '+(s.fullMoveNumber||1);
  return fen;
}

// v1.0.6 NEW: Sanitize a FEN string before sending it to the Stockfish engine.
// Stockfish tolerates most FEN quirks, but certain inconsistent castling
// rights can cause the engine to enter a degraded state where it emits no
// `info` lines and no `bestmove` (just hangs until the safety timer fires),
// then retries indefinitely. The user reported this with the FEN
// `4k3/8/8/8/8/8/8/r1K4R w q - 1 3` — black has castling right `q` (black
// queenside) but no black rook on a8, so the right is meaningless.
//
// This function strips castling rights that don't match the actual board:
//   - White Kingside (K): requires white king on e1 AND white rook on h1
//   - White Queenside (Q): requires white king on e1 AND white rook on a1
//   - Black Kingside (k): requires black king on e8 AND black rook on h8
//   - Black Queenside (q): requires black king on e8 AND black rook on a8
// For Chess960 (Shredder-FEN with letter-file castling), the validation is
// more complex and left to the engine (Stockfish handles it natively).
//
// This is a defensive measure — under normal gameplay, generateFEN() always
// produces consistent castling rights because makeMv/makeMvInPlace clear
// them when the king or rook moves. The inconsistency can only arise from:
//   1. Setup mode where the user places pieces manually
//   2. Importing a FEN with inconsistent rights (fenToState doesn't validate)
//   3. PGN import where the [FEN] tag has stale rights
function _sanitizeFenForEngine(fen){
  if(!fen||typeof fen!=='string')return fen;
  const parts=fen.trim().split(/\s+/);
  if(parts.length<2)return fen;
  // Parse board
  const rows=parts[0].split('/');
  if(rows.length!==8)return fen;
  const board=Array.from({length:8},()=>Array(8).fill(null));
  for(let r=0;r<8;r++){
    let c=0;
    for(const ch of rows[r]){
      if(ch>='1'&&ch<='8'){c+=Number.parseInt(ch);continue;}
      if(c>=8)break;
      const isWhite=ch===ch.toUpperCase();
      // v1.0.8 PHASE 24 (PERF): cache toLowerCase once instead of 6× per piece.
      const _lc=ch.toLowerCase();
      const type=_lc==='p'?'pawn':_lc==='n'?'knight':_lc==='b'?'bishop':_lc==='r'?'rook':_lc==='q'?'queen':_lc==='k'?'king':null;
      if(!type)return fen; // malformed FEN — let engine handle
      board[r][c]={type,color:isWhite?'white':'black'};
      c++;
    }
  }
  // Parse castling rights
  const crRaw=parts[2]||'-';
  if(crRaw==='-')return fen; // no castling rights — nothing to sanitize
  // v1.0.6 SIMPLIFIED: Shredder-FEN (Chess960) uses file letters (A-H for
  // white, a-h for black) instead of KQkq. If the castling field contains
  // ANY character other than K/Q/k/q/-, it's Shredder — let the engine
  // handle it (Stockfish validates Shredder natively).
  if(!/^[KQkq-]+$/.test(crRaw)){
    return fen; // Shredder-FEN or unknown format — let engine handle
  }
  // Validate standard KQkq rights
  let cr='';
  if(crRaw.includes('K')){
    // White kingside: white king on e1 (row 7, col 4) AND white rook on h1 (row 7, col 7)
    const wk=board[7][4], wr=board[7][7];
    if(wk?.type==='king'&&wk.color==='white'&&wr?.type==='rook'&&wr.color==='white'){
      cr+='K';
    }
  }
  if(crRaw.includes('Q')){
    // White queenside: white king on e1 (row 7, col 4) AND white rook on a1 (row 7, col 0)
    const wk=board[7][4], wr=board[7][0];
    if(wk?.type==='king'&&wk.color==='white'&&wr?.type==='rook'&&wr.color==='white'){
      cr+='Q';
    }
  }
  if(crRaw.includes('k')){
    // Black kingside: black king on e8 (row 0, col 4) AND black rook on h8 (row 0, col 7)
    const bk=board[0][4], br=board[0][7];
    if(bk?.type==='king'&&bk.color==='black'&&br?.type==='rook'&&br.color==='black'){
      cr+='k';
    }
  }
  if(crRaw.includes('q')){
    // Black queenside: black king on e8 (row 0, col 4) AND black rook on a8 (row 0, col 0)
    const bk=board[0][4], br=board[0][0];
    if(bk?.type==='king'&&bk.color==='black'&&br?.type==='rook'&&br.color==='black'){
      cr+='q';
    }
  }
  if(cr===crRaw)return fen; // no change needed
  parts[2]=cr||'-';
  return parts.join(' ');
}

// UCI move to internal coordinate converter (e.g., "e2e4" -> {from:{row:6,col:4},to:{row:4,col:4}})
function uciToCoords(uci){
  if(!uci||typeof uci!=='string'||uci.length<4)return null;
  const fc=uci.charCodeAt(0)-97, fr=8-Number.parseInt(uci[1]);
  const tc=uci.charCodeAt(2)-97, tr=8-Number.parseInt(uci[3]);
  if(Number.isNaN(fc)||Number.isNaN(fr)||Number.isNaN(tc)||Number.isNaN(tr))return null;
  if(fc<0||fc>7||fr<0||fr>7||tc<0||tc>7||tr<0||tr>7)return null;
  const result={from:{row:fr,col:fc},to:{row:tr,col:tc}};
  if(uci.length>=5){
    const promoMap={'q':'queen','r':'rook','b':'bishop','n':'knight'};
    result.promotion=promoMap[uci[4].toLowerCase()]||'queen';
  }
  // v1.0.7 PHASE 4: UCI_Chess960 "king-captures-rook" castling format.
  // When UCI_Chess960=true, Stockfish represents castling as the king moving
  // to the ROOK's source square (e.g. "e1h1" for kingside castling with the
  // rook on h1, or "e1b1" for queenside castling with the rook on b1) — NOT
  // to the king's final square (g1/c1). This disambiguates castling from a
  // normal king move to g1/c1 in Chess960 where the king may already be
  // close to g1/c1.
  //
  // We detect this case and rewrite the destination to the king's actual
  // castling destination (col 6 for kingside, col 2 for queenside), so that
  // downstream executeMove/makeMv correctly detect castling via _castleSide()
  // (which checks for the king landing on col 6 or col 2).
  //
  // Detection criteria (all must hold):
  //   1. The from-square holds a king of the side to move.
  //   2. The to-square holds a same-color rook (i.e. "king captures own rook").
  //   3. The king and rook are on the same rank (castling always happens on
  //      the home rank).
  //   4. The rook's column is on the king's RIGHT (→ kingside, king ends on
  //      col 6) or LEFT (→ queenside, king ends on col 2).
  //
  // This detection is SAFE for standard chess too — in standard chess, the
  // engine (with UCI_Chess960=false) sends "e1g1", which does NOT match
  // (g1 doesn't hold a rook), so we don't rewrite. The rewrite only happens
  // when the engine actually uses the Chess960 castling notation.
  // v1.2.3 round-29 (PR52 S6582): collapse `gameState?.board && ...` chain.
  if(gameState?.board?.[fr]&&gameState.board[tr]){
    const fromPiece=gameState.board[fr][fc];
    const toPiece=gameState.board[tr][tc];
    if(fromPiece?.type==='king'&&toPiece?.type==='rook'&&fromPiece.color===toPiece.color&&fr===tr){
      // King "captures" own rook on the same rank → Chess960 castling notation.
      // v1.1.2 PHASE 71 (bug fix): Attach the castle flag to `result.to` so that
      // downstream `_castleSide()` detects castling via its primary path
      // (`mv.to.castle`) instead of falling back to the distance heuristic —
      // which rejects 0-distance king moves (king already on g1/c1) and would
      // null the king in `makeMv`. This fixes Chess960 SP-IDs where the king
      // starts on its castling target square (e.g. king on g1, rook on h1 →
      // UCI "g1h1" rewritten to "g1g1" with castle='kingside').
      if(tc>fc){
        // Rook is to the right of king → kingside castling, king ends on col 6.
        // Rewrite destination to (king's row, col 6) = g1/g8.
        result.to={row:tr,col:6,castle:'kingside'};
      }else if(tc<fc){
        // Rook is to the left of king → queenside castling, king ends on col 2.
        result.to={row:tr,col:2,castle:'queenside'};
      }
      // If tc === fc this is impossible (king and rook can't share a square).
    }
  }
  return result;
}

// Callback: Engine init progress (real progress from StockfishNative.startEngine)
function onInitProgress(pct, msg){
  // v1.1.2 Phase 70: removed debug console.log (production cleanup)
  if(!_loadingOverlayHiding){
    _updateLoadingStatus(msg||(T('loading_prefix')+pct+'%'), pct);
  }
}

// Callback: Engine is restarting (Java-side auto-recovery initiated)
// CRITICAL: This is called by Java recoverEngine() before the restart begins.
// It gives JS a chance to reset stale state that would otherwise block
// doAIMove()/requestEngineEval() when onEngineReady() fires after restart.
function onEngineRestarting(){
  // v1.1.2 Phase 70: removed debug console.log (production cleanup)
  _engineReady=false;
  // v1.2.4 round-84 (R77 BUG-01/P0): the pre-crash engine's in-flight
  //   bestmove must never land on the post-restart state — invalidate the
  //   request epoch (onBestMove's identity guard then discards it).
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('engine-restarting');
  if(isAIThinking){isAIThinking=false;_aiBarInfo='';}
  if(isHintLoading){isHintLoading=false;_hintBarInfo='';}
  // v1.2.4 round-87 (T-14, IN-06): the pending marker dies with the engine.
  if(_evalLoading){_evalLoading=false;_sfEvalReady=false;_reviewEvalPending=false;}
  // v1.2.3 round-58b: the in-flight manual eval is dead with the old engine —
  //   disarm its watchdog so it can neither fire a spurious reset nor poison
  //   the in-flight dedup signal while the restart is in flight.
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
  // v1.0.2 FIX (audit): Parity with restartCurrentEngine() — clear review eval
  // cache + MultiPV state so the recovered engine's evaluations are re-fetched
  // instead of showing stale values from the pre-crash engine.
  // v1.0.4 Rev23 FIX: Do NOT call _reviewEvalCache.clear() here — that destroys
  // the ENTIRE persisted cache (all games' evals), not just the current game's.
  // The eval cache is keyed by reviewStep (a per-game index), so "stale" evals
  // from a pre-crash engine are only stale for the CURRENT game's steps. Other
  // games' evals in the cache are still valid (Stockfish is deterministic — the
  // same FEN always yields the same eval). Instead, we just reset the requested
  // step so requestEngineEval re-fetches the current step after recovery.
  _reviewEvalRequestedStep=-1;
  _multiPVLines=[];_multiPVResult=null;_lastEngineVariation=null;
  // v1.0.5 Rev56: Clear the MultiPV display cache (companion to _multiPVLines=[]).
  _clearMultiPVDisplayCache();
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  // v1.0.2 FIX: Reset AI retry counter on engine restart. Without this, if the
  // engine crashed mid-AI-move (where _aiRetryCount had already incremented to
  // 1 or 2), the next doAIMove() after recovery would increment to 2 or 3 and
  // potentially hit the 3-retry cap immediately, showing "AI timeout" even
  // though the engine just recovered.
  _aiRetryCount=0;
  render();
}

// Callback: Engine ready
function onEngineReady(){
  // v1.1.2 Phase 70: removed debug console.log (production cleanup)
  _engineReady=true;
  // v1.2.4 round-162 (D): hydrate the native strength before any eval/AI dispatch.
  // (Returning false keeps engineSettingsData null — never a fabricated 2800/4.)
  try{if(typeof _hydrateStrengthFromNative==='function')_hydrateStrengthFromNative();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  if(typeof window!=='undefined'&&window._engineUnavailable===true){try{window._engineUnavailable=false;}catch(e){}}
  try{if(typeof render==='function')render();}catch(e){}
  // v1.2.4 round-84 (R77 BUG-01/P0): a ready engine is a new epoch — any
  //   request dispatched to the pre-crash engine instance is void.
  if(typeof _invalidateAiRequest==='function')_invalidateAiRequest('engine-ready');
  // v1.2.3 round-44 (G5): removed the cumulative _engineRestartCount reset —
  //   the retry budget is now a 5-minute sliding window (_engineErrorTimestamps
  //   in onEngineError), so a recovered engine no longer regains infinite
  //   retries and a single old error no longer burns budget forever.
  // v1.0.7 PHASE 19 (bug fix): Cancel any pending error-restart timer. If the
  // engine auto-recovered (Java recoverEngine) before the 1500ms onEngineError
  // timer fired, that timer would spuriously restart an already-ready engine.
  if(window._engineErrorRestartTimer){clearTimeout(window._engineErrorRestartTimer);window._engineErrorRestartTimer=null;}
  // FIX: After engine restart (crash recovery), the engine's internal hash
  // tables are empty. We MUST send ucinewgame before the next search to
  // prevent stale data from corrupting evaluations.
  _needNewGameForEngine=true;
  // CRITICAL FIX: Clear all fallback timers — engine is ready, no need for timeouts
  if(_loadingFallbackTimerId){clearTimeout(_loadingFallbackTimerId);_loadingFallbackTimerId=null;}
  if(_emergencyFallbackTimerId){clearTimeout(_emergencyFallbackTimerId);_emergencyFallbackTimerId=null;}
  // CRITICAL FIX: Reset all stale state from pre-crash.
  // When Java-side auto-recovery restarts the engine (recoverEngine()),
  // it does NOT call onEngineError() to JS — so JS state remains stale.
  // isAIThinding stuck=true would cause doAIMove() to early-return permanently.
  // _evalLoading stuck=true would prevent re-requesting eval.
  if(isAIThinking){isAIThinking=false;_aiBarInfo='';}
  if(isHintLoading){isHintLoading=false;_hintBarInfo='';}
  if(_evalLoading){_evalLoading=false;_sfEvalReady=false;_reviewEvalPending=false;}
  // v1.2.3 round-58b: disarm the manual-eval watchdog on engine-ready too —
  //   the resume path below re-requests the eval through the normal dispatch
  //   pipeline, which arms a FRESH watchdog; a stale one must not linger.
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  // v1.0.2 FIX: Reset AI retry counter on engine ready (covers crash-recovery
  // path where onEngineRestarting → onEngineReady fires). Ensures the next
  // doAIMove() starts with a fresh retry budget.
  _aiRetryCount=0;
  // v1.2.4 round-162 (G): cancel a pending error-status delayed hide; success text below.
  if(typeof window!=='undefined'&&window._loadingErrorHideTimer){clearTimeout(window._loadingErrorHideTimer);window._loadingErrorHideTimer=null;}
  if(typeof window!=='undefined'&&window._engineUnavailable===true){window._engineUnavailable=false;}
  _updateLoadingStatus(T('engine_ready'),100);
  // Sync language preference to SharedPreferences for notification i18n
  try{if(typeof AndroidBridge!=='undefined'&&AndroidBridge.saveLangPref)AndroidBridge.saveLangPref(_lang);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // Update foreground service notification with engine ready status
  _updateEngineNotification(T('engine_ready'));
  setTimeout(function(){
    _hideLoadingOverlay();
    // v1.0.4 Rev24: If analyze-all was active when the engine crashed, RESUME
    // the batch instead of silently dropping it. The user's "interrupted at a
    // certain point" symptom was partly caused by Java-side recoverEngine()
    // firing onEngineReady without restarting the batch.
    // v1.1.1 Phase 59 Task 59.6: Use _requestBatchEval (decoupled from
    //   reviewStep) instead of requestEngineEval so the resumed batch callback
    //   is correctly identified as a batch callback (gen matches).
    // v1.2.1 round-7: removed unreachable `typeof _requestBatchEval === 'function'`
    //   guard — _requestBatchEval is always exported by this module at load time.
    if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive&&typeof reviewMode!=='undefined'&&reviewMode){
      // v1.2.3 round-44 (T4): engine recovered — reset the consecutive-failure
      //   counter so the resumed batch gets a fresh failure budget.
      _batchConsecutiveFail=0;
      try{
        // Find the next uncached step from _reviewAnalyzeStep (or step 0 if reset)
        const _resumeStep=_reviewAnalyzeStep>=0?_reviewAnalyzeStep:0;
        _requestBatchEval(_resumeStep);
        return;
      }catch(e){console.error('Analyze-all resume after engine ready failed:',e);}
    }
    // After engine auto-restart, resume the correct action based on game state.
    if(!gameOver&&!setupMode&&!reviewMode&&gameState.currentTurn!==playerColor){
      doAIMove();
    }else{
      requestEngineEval();
    }
  },300);
  // v1.2.3 round-44 (G6): (re)start the JS heartbeat after every engine-ready
  //   event. _startEngineHeartbeat is idempotent (clears any prior interval).
  try{if(typeof _startEngineHeartbeat==='function')_startEngineHeartbeat();}catch(e){console.warn('[AIBridge] heartbeat start failed:',e&&e.message||e);}
  // Refresh main UI to reflect engine ready state
  render();
}

// v1.2.4 round-176 (B-17): the invalid-bestmove retry branches return before the
//   normal ponder/MultiPV cleanup; clear the previous search's display state before
//   retrying so a late onPonderProgress cannot repopulate the bar.
function _clearBestMovePonderState(){
  _ponderGen++;
  _ponderMoveSAN='';
  _ponderBarInfo='';
  _pendingPonderMoveUCI=null;
  _multiPVLines=[];
  try{if(typeof _updateAIThinkDisplay==='function')_updateAIThinkDisplay();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  try{if(typeof _clearMultiPVDisplayCache==='function')_clearMultiPVDisplayCache();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}
// Callback: Best move received from engine (AI move)
function onBestMove(uciMove,requestId){
  // v1.1.2 Phase 67: removed leftover console.log (Phase 66 cleanup miss; mirrors onHintMove).
  // v1.1.0 Phase 54: Update heartbeat timestamp — onBestMove is proof-of-life
  // from a healthy engine. Without this, long AI thinks (>120s) falsely
  // trigger engine restart via the heartbeat monitor.
  _lastEngineCallbackTime=performance.now();
  // v1.2.4 round-154 (B35): a bestmove held by Java across a superseded request still
  //   matches the ack-synced _currentAiRequestId below. Java names the request it belongs
  //   to, so drop a move that is not the latest dispatch. A non-number/0 id (old bridge
  //   without the second argument, ponder resume) keeps the plain ack guard.
  if(typeof requestId==='number'&&requestId>0&&requestId!==_aiMoveRequestId){
    console.warn('Discarding bestmove for superseded request',requestId);
    return;
  }
  // v1.2.4 round-158 (N31/N32): 0 is the id Java stamps on a ponder search resumed by
  //   ponderhit. Any doAIMove()/invalidation after that ponder started already superseded it.
  if(requestId===0&&_aiMoveRequestId!==_ponderRequestId){
    console.warn('Discarding superseded zero-id bestmove');
    return;
  }
  // v1.0.3-p9 audit fix: check staleness BEFORE clearing the safety timer.
  // If a stale bestmove arrives, the real bestmove is still pending and the
  // safety timer must remain active to catch a potential timeout.
  if(_aiMoveRequestId!==_currentAiRequestId){console.warn('Discarding stale bestmove');return;}
  // v1.2.1: 先验证 bestmove 可解析再清理状态 —— 否则 unparseable bestmove 会让
  //   AI 卡在 "未思考、无安全计时器、但仍是 AI 回合" 的死锁状态，user 无法 undo
  //   也无法继续。验证失败时保持 safety timer 活跃以触发自动重试。
  // v1.2.1 round-7 (吉他#2 fix): 当引擎返回 '(none)' 时，先用 gameStatus()
  //   检测当前局面是否真的为终局（将杀/逼和）。如果是，直接调用 _applyGameOver
  //   触发终局流程并清理 AI 状态——避免在终局位置反复重试 3 × 360s = 18 分钟。
  //   只有在非终局位置收到 '(none)'（理论上的引擎异常）时才保持原有重试行为。
  if(!uciMove||uciMove==='(none)'||uciMove==='0000'){
    // Probe terminal position — only checkmate/stalemate legitimately produce
    // '(none)' from Stockfish. Other draw types (50-move, repetition, etc.)
    // are detected earlier by gameStatus() during move application, so we
    // only need to check for the no-legal-moves cases here.
    if(typeof gameStatus==='function'&&typeof _applyGameOver==='function'){
      const _terminalStatus=gameStatus(gameState);
      if(_terminalStatus==='checkmate'||_terminalStatus==='draw_stalemate'){
        // Genuine terminal position — apply game-over and clear AI state.
        _applyGameOver(_terminalStatus);
        if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
        isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;
        console.warn('onBestMove: engine returned',uciMove,'at terminal position',_terminalStatus,'— game over applied');
        _clearBestMovePonderState(); // round-176 (B-17)
        render();
        return;
      }
    }
    // Not a terminal position — '(none)' is spurious. Keep the existing
    // retry behavior: leave isAIThinking=true and safety timer armed so the
    // auto-retry fires. After 3 retries doAIMove() will surface ai_timeout.
    console.error('onBestMove: engine returned empty bestmove (non-terminal):',uciMove);
    _clearBestMovePonderState(); // round-176 (B-17)
    render();
    return;
  }
  const _bmCoords=uciToCoords(uciMove);
  if(!_bmCoords){
    console.error('onBestMove: failed to parse UCI move:',uciMove);
    // v1.2.1 round-11 (review P3 fix): reset isAIThinking on validation
    //   failure so the UI doesn't stay stuck in "AI thinking" state.
    // v1.2.3 round-18 (bug fix): actually FIRE the auto-retry the old comment
    //   promised — the armed 360s safety timer guards on `isAIThinking`, which
    //   we just cleared, so it would never have retried (mechanism/comment
    //   mismatch). Retry immediately instead; doAIMove() re-arms its own
    //   timer (clearing the stale one) and _aiRetryCount caps attempts at 3.
    isAIThinking=false;_aiBarInfo='';
    _clearBestMovePonderState(); // round-176 (B-17)
    render();
    setTimeout(()=>{if(!gameOver&&!reviewMode&&!setupMode&&gameState.currentTurn!==playerColor)doAIMove();},0);
    return;
  }
  if(!gameState.board[_bmCoords.from.row]||!gameState.board[_bmCoords.from.row][_bmCoords.from.col]){
    console.error('onBestMove: no piece at from square for UCI move:',uciMove);
    // v1.2.1 round-11 (review P3 fix): same reset as above.
    // v1.2.3 round-18 (bug fix): same immediate-retry fix as above.
    isAIThinking=false;_aiBarInfo='';
    _clearBestMovePonderState(); // round-176 (B-17)
    render();
    setTimeout(()=>{if(!gameOver&&!reviewMode&&!setupMode&&gameState.currentTurn!==playerColor)doAIMove();},0);
    return;
  }
  // Cancel safety timeout — engine responded (and it's the current request)
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  // v1.0.8 PHASE 22 supplement: AI-think-end sound (轻微答声) — engine found a move
  try{if(typeof playSound==='function')playSound('aiThinkEnd');}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  isAIThinking=false;_aiBarInfo='';

  // CRITICAL FIX: Always clear ponder display state at the start of onBestMove.
  // Increment _ponderGen to invalidate any in-flight onPonderProgress() callbacks
  // from the previous ponder session. Without this, old callbacks can re-populate
  // _ponderBarInfo with stale depth/nodes data after the new ponder starts.
  _ponderGen++;
  _ponderMoveSAN='';
  _ponderBarInfo='';
  _pendingPonderMoveUCI=null;
  _updateAIThinkDisplay();

  // Capture ponder move from engine's bestmove output for variation recording.
  // The Java side parses "bestmove e2e4 ponder e7e5" and stores the ponder move via
  // getLastPonderMove(). We fetch it here so we can record it as a variation.
  _lastPonderMoveFromEngine=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()&&typeof AndroidBridge.getLastPonderMove==='function'){
      const pm=AndroidBridge.getLastPonderMove();
      if(pm)_lastPonderMoveFromEngine=pm;
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}

  // Clear MultiPV progress lines for next search
  _multiPVLines=[];
  // v1.0.5 Rev56: Also clear the MultiPV display cache so the next search's
  // first progress tick is not falsely skipped by a stale-signature hit.
  _clearMultiPVDisplayCache();

  // Process variations in onMultiPVResult() (called after onBestMove)
  // v1.0.2 FIX: Removed the `moveRecords.length > 0` guard — it skipped
  // variation tracking when the AI played the very first move of the game
  // (i.e., when the player chose Black). With the guard, _pendingBestMoveInfo
  // was never set → _processDeferredVariations() early-returned → no 🌿
  // variation lines were attached to the AI's first move. The fix uses
  // lastIdx = -1 in that case, which _processDeferredVariations() correctly
  // resolves to aiMoveIdx = 0 (the AI's first move record, added by
  // executeMove below).
  const lastIdx = moveRecords.length > 0 ? moveRecords.length - 1 : -1;
  const isAfterWhiteMove=(lastIdx%2===0);
  const moveNum=Math.floor(lastIdx/2)+1;
  // Save pre-move game state for SAN conversion later
  // Deep clone gameState to prevent mutation by executeMove()
  _pendingBestMoveInfo={
    uciMove:uciMove,
    lastIdx:lastIdx,
    isAfterWhiteMove:isAfterWhiteMove,
    moveNum:moveNum,
    preMoveState:cloneS(gameState),
    ponderMove:_lastPonderMoveFromEngine,
    ponderEnabled:!!(engineSettingsData?.ponder),
    multiPVEnabled:!!(engineSettingsData?.multiPV&&engineSettingsData.multiPV>1)
  };
  // v1.0.8 PHASE 49: defensive cleanup. The Java side always fires
  //   onMultiPVResult immediately after onBestMove (same postJsCallback queue),
  //   so _processDeferredVariations() should run within milliseconds and clear
  //   _pendingBestMoveInfo. But if onMultiPVResult is ever skipped (engine
  //   crash mid-bestmove, future code path change), the pending info would
  //   leak indefinitely and the pre-move deep clone would linger in memory.
  //   This 2s self-clearing timer is a no-op in the normal path (because
  //   _processDeferredVariations sets _pendingBestMoveInfo=null first) and a
  //   safety net in the abnormal path.
  const _pbmiCaptured=_pendingBestMoveInfo;
  // v1.2.3 round-44 (G4): track the timer id — the previous anonymous timer
  //   could outlive a newer _pendingBestMoveInfo and leaked past teardown.
  if(_pbmiTimerId){clearTimeout(_pbmiTimerId);_pbmiTimerId=null;}
  _pbmiTimerId=setTimeout(function(){
    _pbmiTimerId=null;
    if(_pendingBestMoveInfo===_pbmiCaptured){
      console.warn('onBestMove: _pendingBestMoveInfo not processed within 2s, clearing');
      _pendingBestMoveInfo=null;
    }
  },2000);

  // v1.2.1: uciMove / coords / piece 已在函数入口验证（line 2242-2257），
  //   此处保留 coords 解析以提取 from/to/promotion 字段供 executeMove 使用。
  // v1.2.4 round-108 (7.1): that second parse is GONE — _bmCoords was computed
  //   at the top of this same function and nothing between the two call sites
  //   mutates gameState (only logging, the _aiSafetyTimerId cleanup, ponder-state
  //   cleanup and a getLastPonderMove() JNI read), so the two results were always
  //   identical. uciToCoords reads gameState.board to rewrite Chess960
  //   "king-takes-own-rook" castling, so this was a real second computation, not
  //   just a re-parse. Re-adding any move-applying statement between the two
  //   sites would require re-evaluating this.
  const coords=_bmCoords;
  const from=coords.from, to=coords.to;
  // v1.2.3 round-18 (bug fix): discard the bestmove if the game has already
  //   ended (timeout forfeit / resignation) while the engine was thinking.
  //   Clock expiry runs on a 1s interval and resign is user-driven, so an
  //   in-flight bestmove can arrive AFTER gameOver was set — without this
  //   guard it would be applied on top of the finished game, corrupting
  //   moveRecords and the PGN. AI state was already cleared above; skip the
  //   move, variation processing, and ponder.
  if(typeof gameOver!=='undefined'&&gameOver){
    _pendingBestMoveInfo=null;
    if(_pbmiTimerId){clearTimeout(_pbmiTimerId);_pbmiTimerId=null;} // round-176 (B-17)
    console.warn('onBestMove: discarding bestmove — game already over:',uciMove);
    render();
    return;
  }
  const _aiMoveApplied=executeMove(from,to,coords.promotion);
  // v1.2.4 round-181 (A1/A2): executeMove now returns boolean. A rejected move must
  //   not start ponder or report success; clean up this bestmove and retry through the
  //   existing retry budget (doAIMove -> _aiRetryCount cap 3 -> ai_timeout).
  if(_aiMoveApplied===false){
    isAIThinking=false;_aiBarInfo='';
    _pendingBestMoveInfo=null;
    if(_pbmiTimerId){clearTimeout(_pbmiTimerId);_pbmiTimerId=null;}
    if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
    _lastPonderMoveFromEngine=null;
    _clearBestMovePonderState();
    render();
    setTimeout(()=>{if(!gameOver&&!reviewMode&&!setupMode&&gameState.currentTurn!==playerColor)doAIMove();},0);
    return;
  }
  _aiRetryCount=0;

  // After AI moves, start Ponder if enabled and we have a ponder move
  // This allows the engine to continue analyzing while the player thinks
  // FIX: Use _lastPonderMoveFromEngine instead of calling getLastPonderMove() again,
  // since getLastPonderMove() is now a one-shot read (clears after return).
  // The ponder move was already consumed and stored in _lastPonderMoveFromEngine above.
  // FIX: Don't start ponder on game-over positions (checkmate/stalemate).
  if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()&&_lastPonderMoveFromEngine&&!gameOver){
    try{
      const ponderMove=_lastPonderMoveFromEngine;
      if(typeof AndroidBridge.startPonder==='function'){
        // Apply the ponder move to get the position the engine should analyze
        const pCoords=uciToCoords(ponderMove);
        if(pCoords&&gameState.board[pCoords.from.row]){
          const pPiece=gameState.board[pCoords.from.row][pCoords.from.col];
          if(pPiece){
            const ponderMv={from:pCoords.from,to:pCoords.to,piece:pPiece,promotion:pCoords.promotion};
            const ponderState=makeMv(gameState,ponderMv);
            const ponderFenAfterMove=generateFEN(ponderState);
            // v1.0.4 Rev31 UCI COMPLIANCE: pass current clock times to startPonder
            // so the engine's `go ponder` includes wtime/btime/winc/binc. When
            // ponderhit fires later, the engine uses these params to switch to
            // normal timed search. Without them, the engine doesn't know how
            // much time it has after ponderhit (broken timed-game ponder).
            // For untimed games (gameClocks===null), pass all zeros — Java side
            // detects this and sends plain "go ponder" (no time params).
            let _pwtime=0,_pbtime=0,_pwinc=0,_pbinc=0;
            if(gameClocks !== undefined&&gameClocks){
              // After AI's move, it's player's turn. The ponder position is
              // AFTER the predicted player move, so it's AI's turn again.
              // wtime/btime are from the CURRENT gameClocks (before player moves).
              // Use displayRemainingSec for the most accurate current value.
              const _wRem=gameClocks.white.displayRemainingSec!=null?gameClocks.white.displayRemainingSec:gameClocks.white.remainingSec;
              const _bRem=gameClocks.black.displayRemainingSec!=null?gameClocks.black.displayRemainingSec:gameClocks.black.remainingSec;
              _pwtime=Math.round(_wRem*1000);
              _pbtime=Math.round(_bRem*1000);
              if(gameClocks.type==='fischer'){
                _pwinc=Math.round((gameClocks.incrementSec||0)*1000);
                _pbinc=Math.round((gameClocks.incrementSec||0)*1000);
              }
            }
            AndroidBridge.startPonder((typeof _sanitizeFenForEngine==='function')?_sanitizeFenForEngine(ponderFenAfterMove):ponderFenAfterMove,_pwtime,_pbtime,_pwinc,_pbinc);
            // DEFERRED PONDER DISPLAY: Do NOT set _ponderMoveSAN here.
            // Previously, setting _ponderMoveSAN immediately caused the AI bar to show
            // the ponder move SAN WITHOUT progress info (since _ponderBarInfo was still
            // empty until onPonderProgress fires). This created a brief partial display.
            // FIX: _ponderMoveSAN is now set in onPonderProgress() when the first
            // progress callback arrives, ensuring BOTH values are set simultaneously.
            // Store the ponder move UCI for later SAN conversion in onPonderProgress.
            // Also record the current generation so onPonderProgress() can verify
            // it's from the current ponder session, not a stale callback.
            _ponderGen++;
            _ponderStartGen=_ponderGen;
            // v1.2.4 round-158 (N31/N32): this ponder's search is only still current while no
            //   newer AI request has been dispatched — that is what the zero-id guard checks.
            _ponderRequestId=_aiMoveRequestId;
            _pendingPonderMoveUCI=ponderMove;
          }
        }
      }
    }catch(e){console.warn('Ponder start failed:',e);}
  }
}

// Callback: Hint move received from engine
// Converts UCI move to SAN (Standard Algebraic Notation) for FIDE PGN compliant display
// Also displays the ponder move (engine's predicted reply) alongside the bestmove
function onHintMove(uciMove){
  // v1.1.2 Phase 67: removed leftover console.log (Phase 66 cleanup miss).
  // v1.1.0 Phase 54: Update heartbeat timestamp — onHintMove is proof-of-life.
  _lastEngineCallbackTime=performance.now();
  // v1.2.4 round-166 (B16): a late hint after game over must not land on the board.
  if(typeof gameOver!=='undefined'&&gameOver){
    isHintLoading=false;_hintBarInfo='';
    if(typeof setHintText==='function')setHintText('');else hintText='';
    render();
    return;
  }
  // v1.0.8 PHASE 49: discard stale hint callbacks. If isHintLoading is already
  //   false by the time onHintMove fires, the user has moved (executeMove /
  //   doAIMove) or switched modes (setup/review/new game) since the hint was
  //   requested — the engine's hint was computed for the OLD position and must
  //   not be applied to the new one. Mirrors onBestMove's _aiMoveRequestId guard.
  if(!isHintLoading){console.warn('Discarding stale hintmove');return;}
  isHintLoading=false;_hintBarInfo='';
  // Increment _ponderGen to invalidate stale onPonderProgress() callbacks
  _ponderGen++;
  _ponderBarInfo='';
  _pendingPonderMoveUCI=null;

  if(!uciMove||uciMove==='(none)'||uciMove==='0000'){
    _ponderMoveSAN='';_lastPonderMoveFromEngine=null;
    _updateAIThinkDisplay();
    hintText=T('engine_unavailable');
    render();
    return;
  }
  const coords=uciToCoords(uciMove);
  if(!coords){
    _ponderMoveSAN='';_lastPonderMoveFromEngine=null;
    _updateAIThinkDisplay();
    hintText=T('hint_request_failed');
    render();
    return;
  }
  // Generate SAN notation for the bestmove (推荐走法)
  // v1.1.2 Phase 67: P2 fix — verify coords are in-bounds before board access.
  // Although uciToCoords() returns valid coords for well-formed UCI strings,
  // a race condition (gameState mutated during async engine callback) could
  // leave us with stale coords. Bounds-check defensively.
  if(!inB(coords.from.row,coords.from.col)||!inB(coords.to.row,coords.to.col)){
    _ponderMoveSAN='';_lastPonderMoveFromEngine=null;
    _updateAIThinkDisplay();
    hintText='🔦 '+T('recommend')+': '+uciMove;
    render();
    return;
  }
  const piece=gameState.board[coords.from.row][coords.from.col];
  if(!piece){
    _ponderMoveSAN='';_lastPonderMoveFromEngine=null;
    _updateAIThinkDisplay();
    hintText='🔦 '+T('recommend')+': '+uciMove;
    render();
    return;
  }
  const mv={from:coords.from,to:coords.to,piece:piece,promotion:coords.promotion};
  const postState=makeMv(gameState,mv);
  const san=moveAlg(gameState,mv,postState);

  // Fetch ponder move from the Java side — engine may have provided "bestmove X ponder Y"
  // User requirement: "AI提示栏应该在显示推荐走法（bestmove）的同时显示预判走法（ponder）"
  _lastPonderMoveFromEngine=null;
  _ponderMoveSAN='';
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()&&typeof AndroidBridge.getLastPonderMove==='function'){
      const pm=AndroidBridge.getLastPonderMove();
      if(pm)_lastPonderMoveFromEngine=pm;
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // Convert ponder move to SAN for display alongside the hint (bestmove).
  // The ponder move is the opponent's predicted reply AFTER the recommended move.
  // For correct SAN, we must convert from the post-hint-move position (postState).
  if(_lastPonderMoveFromEngine){
    try{
      const pCoords=uciToCoords(_lastPonderMoveFromEngine);
      if(pCoords&&postState.board[pCoords.from.row]){
        const pPiece=postState.board[pCoords.from.row][pCoords.from.col];
        if(pPiece){
          const pMv={from:pCoords.from,to:pCoords.to,piece:pPiece,promotion:pCoords.promotion};
          const afterPonder=makeMv(postState,pMv);
          _ponderMoveSAN=moveAlg(postState,pMv,afterPonder);
        }
      }
    }catch(e){_ponderMoveSAN='';}
  }

  // Build hint text: show bestmove, and ponder if available
  hintText='🔦 '+T('recommend')+': '+san;
  if(_ponderMoveSAN){
    hintText+='  🔮 '+T('ponder')+': '+_ponderMoveSAN;
  }
  _updateAIThinkDisplay();
  // Auto-select recommended piece and show legal move dots
  selectedSquare=coords.from;
  legalMvs=legalMoves(gameState,selectedSquare);
  legalSet=new Set(legalMvs.map(m=>m.row*8+m.col));
  HapticManager.fire('PIECE_SELECT');
  // v1.0.8 PHASE 22 supplement: piece-select sound
  try{if(typeof playSound==='function')playSound('select');}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  _updateBoardLightweight();
  render();
}

// Callback: Engine progress update
// Score is from side-to-move's perspective (UCI convention).
// Convert to White's perspective for consistent display.
// Updated: now accepts 8 params (added wdlW, wdlD, wdlL from Stockfish UCI_ShowWDL)
// Updated: also updates eval display depth during STATE_EVAL searches
// v1.0.4 Rev33: added seldepth (9th param) for "SD" display after "D".
// seldepth (selective search depth) is the tactical depth — usually >= depth.
// Per SF18 eval best-practices doc: depth is the main iteration depth, seldepth
// reflects the actual max depth reached in tactical variations. Displayed as
// "SD<N>" right after "D<N>" to match the existing abbreviated style.
function onEngineProgress(depth,nodes,nps,scoreCp,scoreMate,wdlW,wdlD,wdlL,seldepth){
  // v1.1.0 Phase 54: Update heartbeat timestamp — onEngineProgress is proof-of-life.
  _lastEngineCallbackTime=performance.now();
  // v1.2.3 round-57 (analyze-all treadmill fix): while a batch eval is in
  //   flight (_evalRequestBatchGen armed), each progress line is proof the
  //   engine is alive and actively searching — reset the per-step safety
  //   timer so a slow-but-healthy depth-22 step is never cut at 60s.
  //   Previously the timer ignored engine activity: a >60s step (thermal
  //   throttle / memory pressure / hard position) was skipped WITHOUT caching
  //   any result, and _batchConsecutiveFail reset on every successful
  //   dispatch, so the 3-strike terminator never fired — the batch marched
  //   through all remaining steps at 60s apiece, caching nothing, while every
  //   user-visible progress indicator renders the (frozen) cached count.
  //   That was the "analyze-all stuck for an hour" bug. The timer now fires
  //   only after 60s of TRUE engine silence (wedged/dead engine) — exactly
  //   the case the safety net was designed for. Placed BEFORE the depth
  //   guards below: any progress line is proof-of-life, even a malformed one.
  if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive&&_evalRequestBatchGen!==0&&typeof _reviewAnalyzeResetSafetyTimer==='function'){
    try{_reviewAnalyzeResetSafetyTimer();}catch(e){console.warn('[AIBridge]',e&&e.message?e.message:e);}
  }
  if(depth<=0)return;
  // DEFENSE IN DEPTH: Skip unrealistic depth values (>60) that could come from
  // stale info lines due to Java state machine race condition (see StockfishNative
  // processInfoLine for root cause analysis). Prevents showing "深度:200" etc.
  if(depth>60){console.warn('onEngineProgress: skipping unrealistic depth',depth);return;}
  let infoParts=[T('depth')+':'+depth];
  // v1.0.4 Rev33: add seldepth as "SD<N>" right after depth, only if > depth
  // (seldepth == depth is redundant; seldepth < depth shouldn't happen but
  // guard against it). seldepth=0/null means the engine didn't report it.
  // v1.0.4 Rev35: AI opponent bar uses localized label (选深 / SelDepth) instead
  // of the abbreviated "SD". The eval bar (in ui.js) keeps "SD" for compactness.
  // v1.0.4 Rev36: add ':' between label and value for format consistency with
  // depth/nodes/nps (all use "label:value" format).
  if(seldepth!=null&&seldepth>0&&seldepth>depth){
    infoParts.push(T('seldepth_label')+':'+seldepth);
  }
  if(nodes!=null){const nodesStr=nodes>=1000000?(nodes/1000000).toFixed(1)+'M':nodes>=1000?Math.round(nodes/1000)+'K':String(nodes);infoParts.push(T('nodes')+':'+nodesStr);}
  if(nps!=null){const npsStr=nps>=1000000?(nps/1000000).toFixed(1)+'M/s':nps>=1000?Math.round(nps/1000)+'K/s':String(nps);infoParts.push(npsStr);}
  // Determine which side is to move: STATE_GO=AI's turn, STATE_HINT=player's turn, STATE_EVAL=eval
  // P0 FIX: When both isAIThinking and isHintLoading are false, this is STATE_EVAL —
  // use gameState.currentTurn directly. When AI is thinking, AI plays for the opposite
  // color of the player. When hint is loading, it's the player's turn.
  let isBlackToMove;
  if(isAIThinking){isBlackToMove=(playerColor==='white');}
  else if(isHintLoading){isBlackToMove=(playerColor==='black');}
  else{isBlackToMove=gameState.currentTurn==='black';}
  // Convert score to White's perspective
  const wCp=isBlackToMove?-scoreCp:scoreCp;
  const wMate=isBlackToMove?-scoreMate:scoreMate;
  let scoreStr='';
  if(scoreMate!=null){const m=Number.parseInt(wMate);scoreStr=m>0?' #+'+Math.abs(m):m<0?' #-'+Math.abs(m):(isBlackToMove?' #+0':' #-0');} // v1.2.3 (R1/R3): wMate is White-POV; mate==0 means the side to move is checkmated, so Black-to-move => White wins => '#+0'
  else if(scoreCp!=null){const pd=(wCp/100).toFixed(1);scoreStr=' '+T('eval_label')+':'+(wCp>0?'+':'')+pd;}
  if(scoreStr)infoParts.push(scoreStr.trim());
  aiThinkInfo=infoParts.join(' ');
  // Immediately sync bar info so subsequent render() uses latest values
  if(isAIThinking)_aiBarInfo=aiThinkInfo;
  if(isHintLoading)_hintBarInfo=aiThinkInfo;
  // Also update eval display depth during STATE_EVAL searches (position evaluation).
  // Previously, STATE_EVAL only stored values without dispatching onEngineProgress,
  // so the user saw "分析中" with no depth/nodes/speed info during eval searches.
  // Now Java dispatches onEngineProgress for all states, and we update the eval
  // display's depth indicator in real-time.
  // v1.2.3 round-57 (batch UX fix): also run while an analyze-all batch search
  //   is in flight (_evalRequestBatchGen armed). _requestBatchEval never sets
  //   _evalLoading (batch uses its own gen machinery), so the old gate skipped
  //   every progress tick during batch — the review eval bar's live
  //   depth/nodes/nps never updated. Now the bar ticks in real time; the
  //   score/emoji half still comes from formatEval()'s cache-first lookup of
  //   the VIEWED step, only the D/nodes/nps ticker reflects the live search.
  // v1.2.3 round-58b: a progress tick is also proof-of-life for the MANUAL
  //   eval watchdog — re-arm it so a healthy-but-slow depth-22 search (weak
  //   device, thermal throttle) is never cut at 45s/30s of ELAPSED time. The
  //   timer now measures TRUE ENGINE SILENCE only (see _armEvalSafetyTimer).
  if(_evalLoading&&_evalSafetyTimerId){
    try{_armEvalSafetyTimer(!!reviewMode);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  }
  const _batchLive=(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive&&_evalRequestBatchGen>0);
  if((_evalLoading||_batchLive)&&depth<=30){
    _sfDepth=depth;
    // v1.0.4 Rev33: also track seldepth for the eval bar's "D15 SD22" display.
    _sfSeldepth=(seldepth!=null&&seldepth>0&&seldepth<=60)?seldepth:0;
    if(nodes!=null)_lastProgressNodes=nodes;
    if(nps!=null)_lastProgressNps=nps;
    _updateEvalDisplay();
    // v1.2.3 round-57: refresh the REVIEW eval bar too (the call above only
    //   targets the normal-mode #eval-disp element).
    // v1.2.3 round-58b: tick the review bar for MANUAL single-step evals as
    //   well — but only while the user is viewing the step the search belongs
    //   to (_reviewEvalRequestedStep===reviewStep), otherwise the ticker would
    //   describe a different position's search. Previously the bar only ever
    //   ticked during analyze-all batches; a manual single-step eval showed a
    //   frozen "分析中" for the whole 5-60s search — the user reasonably read
    //   that as a hang and tapped again, restarting the analysis (see the
    //   same-position in-flight dedup in requestEngineEval).
    const _manualLive=(!_batchLive&&_evalLoading
      &&typeof reviewMode!=='undefined'&&reviewMode
      &&typeof reviewStep!=='undefined'&&typeof _reviewEvalRequestedStep!=='undefined'
      &&_reviewEvalRequestedStep===reviewStep);
    // R195-02d: record the live snapshot whenever a manual search is in flight,
    // even if the user is currently viewing another step; the UI refresh below
    // stays gated on the viewed step.
    _recordReviewLiveDepth(_batchLive,!_batchLive&&_evalLoading);
    if(_batchLive||_manualLive){try{_updateReviewEvalUI();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
  }
  if(isAIThinking||isHintLoading)_updateAIThinkDisplay();
  // Update foreground service notification with engine progress info
  // v1.0.1: Notification shows ONLY ready/analyzing/error states — no depth/speed.
  // The detailed depth/nps/score data is still shown in the in-app eval bar;
  // the notification is intentionally minimal to avoid distracting the user.
  if(isAIThinking&&depth>0){
    _updateEngineNotification(T('analyzing_ellipsis'));
  }else if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive&&depth>0){
    // v1.2.3 round-51 (BG-3): analyze-all batch in progress — surface the
    //   step progress in the foreground-service notification so the user
    //   can see the batch advancing while the app is backgrounded (the
    //   whole point of the round-51 background-analysis work: JS timers
    //   keep running via MainActivity's deferred webView.onPause, the CPU
    //   stays awake via the refreshed wake lock, and this line keeps the
    //   FGS notification "fresh" — which also signals to OEMs that the
    //   service is actively in use). Progress format: "正在分析... (k/N)".
    //   _updateEngineNotification throttles to one update per second and
    //   dedupes identical text, so this is cheap.
    try{
      // round-53 (S6582/S7741): `reviewStates?.length` keeps the cross-module
      //   typeof guard (reviewStates is declared in ui.js — the round-11
      //   degraded-module defense) while using the optional chain for the
      //   null check.
      const _bgTotal=(typeof reviewStates!=='undefined'&&reviewStates?.length)?reviewStates.length:0;
      if(_bgTotal>0){
        // v1.2.3 round-54 (PR56 CR#9) switched this to _reviewAnalyzeStep+1 to
        //   stop _reviewEvalCache.size from being inflated by cross-game cache,
        //   but it only fixed ONE side: ui.js:5812 kept using .size, so the two
        //   displays diverged permanently (and _reviewAnalyzeStep+1 is a POSITION,
        //   not a completed count — long-press prioritisation rewrites it).
        // v1.2.4 round-101 (A方案): both sides now use _reviewAnalyzedCount() —
        //   the number of steps in 0.._bgTotal-1 that actually hold a cache entry.
        //   Cross-game residue is removed at the source by _reviewEvalCacheBindGame().
        const _bgDone=Math.min(_reviewAnalyzedCount(),_bgTotal);
        _updateEngineNotification(T('analyzing_progress')+' ('+_bgDone+'/'+_bgTotal+')');
      }else{
        _updateEngineNotification(T('analyzing_ellipsis'));
      }
    }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  }
  // Ponder info: when not AI thinking, not hint loading, not eval loading, store as ponder info
  // Note: _ponderBarInfo is ONLY set by onPonderProgress(), not here.
  // onEngineProgress is for the main search; ponder progress comes via
  // a separate callback (onPonderProgress) from the Java side.
  // SAFETY: Ensure stale ponder info is never displayed during active AI/hint search
  if(isAIThinking||isHintLoading){if(_ponderMoveSAN||_ponderBarInfo){_ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;_updateAIThinkDisplay();}}
  // v1.2.4 round-94 (P1-32): the primary line is NO LONGER built here.
  //   _multiPVResult holds the PREVIOUS completed search, so feeding
  //   _multiPVResult[0].pv into the hint bar showed the score of THIS
  //   position with the PV of the LAST position. Java now emits index 1
  //   through onMultiPVProgress (StockfishNative multiPVIndex>=1), which
  //   carries the CURRENT search's PV and owns the whole _multiPVLines
  //   update. Keeping this block would overwrite that fresh line with a
  //   stale one on every progress tick.
}

// Ponder progress is decoupled from move records (never appears as variation),
// but is displayed as 🔮 row in the AI opponent bar for real-time feedback.
// v1.0.4 Rev33: added seldepth (6th param) for "SD" display after "D".
function onPonderProgress(depth,nodes,nps,scoreCp,scoreMate,seldepth){
  // v1.1.0 Phase 54: Update heartbeat timestamp — onPonderProgress is proof-of-life.
  _lastEngineCallbackTime=performance.now();
  if(depth<=0)return;
  if(depth>60)return; // Skip unrealistic depths from stale info lines
  // FIX: Generation-based staleness guard. If the ponder generation has changed
  // since this ponder session started (e.g., by requestEngineEval, executeMove,
  // or a new ponder starting), this callback is stale and must be discarded.
  // The old guard (!_pendingPonderMoveUCI && !_ponderMoveSAN) was insufficient:
  // when a new ponder starts, _pendingPonderMoveUCI is set, allowing old callbacks
  // to pass the guard. The old callback would then set _ponderMoveSAN from the
  // NEW _pendingPonderMoveUCI (correct) but set _ponderBarInfo with OLD depth/nodes
  // data from the previous search, creating a mix of new and stale data.
  if(_ponderStartGen!==_ponderGen)return;
  // FIX: Set _ponderMoveSAN on first ponder progress to ensure BOTH _ponderMoveSAN
  // and _ponderBarInfo are populated simultaneously. Previously _ponderMoveSAN was
  // set in onBestMove() while _ponderBarInfo was only set here, causing a brief
  // partial display where the ponder move showed without progress info.
  if(!_ponderMoveSAN&&_pendingPonderMoveUCI){
    try{const _pmc=_uciToSAN(_pendingPonderMoveUCI,gameState);_ponderMoveSAN=_pmc.san||'';}catch(e){_ponderMoveSAN='';}
    _pendingPonderMoveUCI=null; // One-shot: only convert once
  }
  let infoParts=[T('depth')+':'+depth];
  // v1.0.4 Rev33: add seldepth as "SD<N>" right after depth (same style as onEngineProgress).
  // v1.0.4 Rev35: AI opponent bar (ponder) uses localized label (选深 / SelDepth).
  // v1.0.4 Rev36: add ':' for format consistency.
  if(seldepth!=null&&seldepth>0&&seldepth>depth){
    infoParts.push(T('seldepth_label')+':'+seldepth);
  }
  if(nodes!=null){const nodesStr=nodes>=1000000?(nodes/1000000).toFixed(1)+'M':nodes>=1000?Math.round(nodes/1000)+'K':String(nodes);infoParts.push(T('nodes')+':'+nodesStr);}
  if(nps!=null){const npsStr=nps>=1000000?(nps/1000000).toFixed(1)+'M/s':nps>=1000?Math.round(nps/1000)+'K/s':String(nps);infoParts.push(npsStr);}
  // Ponder scores are from the side-to-move's perspective.
  // During ponder, the engine analyzes the position AFTER the player's predicted
  // move, so the side-to-move is the AI (opposite of playerColor).
  // v1.0.4 Rev36 FIX: was `(playerColor==='black')` — inverted! When player is
  // white, AI is black, ponder position is AI's turn (black) → isBlackToMove
  // should be true. Old code returned false (wrong sign on ponder score display).
  let isBlackToMove=(playerColor==='white'); // Ponder position = AI's turn; AI is black when player is white
  const wCp=isBlackToMove?-scoreCp:scoreCp;
  const wMate=isBlackToMove?-scoreMate:scoreMate;
  let scoreStr='';
  if(scoreMate!=null&&scoreMate!==0){const m=Number.parseInt(wMate);scoreStr=m>0?' #+'+Math.abs(m):m<0?' #-'+Math.abs(m):'';}
  else if(scoreCp!=null){const pd=(wCp/100).toFixed(1);scoreStr=' '+T('eval_label')+':'+(wCp>0?'+':'')+pd;}
  if(scoreStr)infoParts.push(scoreStr.trim());
  _ponderBarInfo=infoParts.join(' ');
  _updateAIThinkDisplay();
  // Update foreground service notification with ponder progress
  // v1.0.1: Ponder is also "analyzing" from the user's POV — show the same minimal state.
  _updateEngineNotification(T('analyzing_ellipsis'));
}

// Callback: Engine evaluation result
// Stockfish UCI scores are from the SIDE-TO-MOVE's perspective.
// We convert to White's perspective here using _evalForBlackTurn.
// In review mode: caches result and discards stale callbacks.
// Updated: now accepts 6 params (scoreCp, scoreMate, depth, wdlW, wdlD, wdlL)
// v1.0.4 Rev33: added seldepth (7th param) for "SD" display in eval bar.
// v1.2.3 round-49 (review-3 F1 / T1): added reqFen (8th param) — Java echoes
//   back the fen of the eval request this result belongs to (StockfishNative
//   _lastEvalFen). The batch guard below compares it against the dispatch
//   record; when the param is missing (older runtime calling the 7-arg form)
//   we fall back to the legacy re-derivation check.
// v1.2.3 round-52 (T5): the user-nav path now validates reqFen too (against
//   _evalLastDispatchedFen) — see the T5 block below. Previously a late
//   previous-position callback arriving after a newer dispatch passed the
//   gen-only check (an identity at that point) and displayed/cached the old
//   position's eval on the new one.
// v1.2.3 round-58b: cache a stale user-nav eval callback under the step it
//   was REQUESTED for (found in the _evalRecentDispatches ring by fen
//   identity), instead of dropping the engine's completed work. Extracted
//   from onEngineEval's fen-mismatch branch so the G1 gen-mismatch branch can
//   reuse it (a gen bump by a non-dispatching path — cache-hit / terminal /
//   debounce nav — used to silently throw away the in-flight search's
//   perfectly good result). The matched step's side-to-move (NOT the current
//   _evalForBlackTurn, which may belong to a newer request) drives the
//   White-POV conversion. Returns true when a cache write happened.
function _cacheStaleReviewEvalByFen(_cbFenNav,scoreCp,scoreMate,bgW,bgD,bgL,bgDepth,bgSeldepth){
  if(!reviewMode||!reviewStates||reviewStates.length===0||!_cbFenNav)return false;
  // round-53 (S4138): for-of — the loop index was unused (body only reads
  //   the element); iteration order (oldest→newest) is unchanged.
  //   (Parameter keeps the T5 name _cbFenNav so the round-53 structural
  //   verifier sentinel for this ring logic stays meaningful.)
  for(const _d of _evalRecentDispatches){
    if(_d&&_d.states===reviewStates&&_d.fen===_cbFenNav&&_d.step>=0&&_d.step<reviewStates.length){
      if(!_reviewEvalCache.has(_d.step)){
        const _mBlack=reviewStates[_d.step].state.currentTurn==='black';
        let _mW=bgW,_mD=bgD,_mL=bgL;
        if(_mBlack&&_mW>=0){const _mt=_mW;_mW=_mL;_mL=_mt;}
        let _mEval,_mMate;
        if(scoreMate!=null){
          const _mN=Number.parseInt(scoreMate,10);
          if(!Number.isNaN(_mN)){
            const _mWhiteWins=(_mBlack?_mN<=0:_mN>0);
            _mEval=_mWhiteWins?99999:-99999;
            _mMate=_mBlack?-_mN:_mN;
          }else{_mEval=_mBlack?-scoreCp:scoreCp;_mMate=0;}
        }else{_mEval=_mBlack?-scoreCp:scoreCp;_mMate=0;}
        _reviewEvalCache.set(_d.step,{eval:_mEval,mate:_mMate,wdlW:_mW,wdlD:_mD,wdlL:_mL,depth:bgDepth,seldepth:bgSeldepth});
        _markReviewBatchStepCompleted(_d.step);
        try{if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        try{if(typeof _refreshEvalTrendChart==='function')_refreshEvalTrendChart();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        // v1.2.3 round-58b: refresh the move list's per-step eval annotations
        //   too — a stale-cached step is usually visible in the list, and the
        //   user should see its score appear immediately.
        try{if(typeof _refreshReviewMoveListEvals==='function')_refreshReviewMoveListEvals();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        return true;
      }
      // v1.2.4 round-94 (P1-34): a repeated FEN can appear at several
      //   steps. The old break discarded a COMPLETED engine result just
      //   because the FIRST matching step was already cached, even when a
      //   later matching step still needed it — exactly the opposite of
      //   round-58b's "never throw away finished work" invariant.
      continue;
    }
  }
  return false;
}
function onEngineEval(scoreCp,scoreMate,depth,wdlW,wdlD,wdlL,seldepth,reqFen){
  // Update heartbeat timestamp — prevents false-positive engine death detection
  // during long eval searches (go depth 22 can take several seconds)
  _lastEngineCallbackTime=performance.now();
  // v1.0.7 PHASE 19 (bug fix): Cross-mode stale callback rejection. A review-mode
  // eval callback still in flight after exitReview() would previously pass the
  // normal-mode gen check (both gens equal in normal mode). Now we capture the
  // mode at request time and reject if the current mode doesn't match.
  if(_evalRequestReviewMode!==!!reviewMode){
    // v1.2.4 round-100 (T-30): this discard branch must SETTLE the eval
    //   bookkeeping like every other discard branch in this function (the
    //   gen-mismatch rescue, the user-nav stale path and the normal path
    //   all clear _evalLoading and disarm _evalSafetyTimerId). It used to
    //   return without doing so.
    //   The concrete failure: after exitReview() the review-mode request
    //   is still the "current" mode whenever requestEngineEval() took one
    //   of its early paths (engine not ready, setup mode, or the AI is to
    //   move) — those paths do NOT re-capture _evalRequestReviewMode. The
    //   late review callback then arrived here, returned, and left
    //   _evalLoading latched true FOREVER: the eval bar stayed stuck on
    //   "analyzing" and the engine heartbeat's `_evalRunning` exclusion
    //   (ui.js) blocked the engine restart for the rest of the session.
    _evalLoading=false;
    if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
    // Failure receipt: the discarded callback delivers no result, so the
    //   eval displays are refreshed — the bar must not keep showing the
    //   latched "analyzing" state. No BATCH receipt is sent: a batch only
    //   runs in review mode, and a mode mismatch means this callback never
    //   belonged to that batch (the batch keeps its own safety timer).
    try{_updateAllEvalDisplays();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    return; // Mode mismatch — stale callback from the other mode
  }

  // v1.1.1 Phase 59 Task 59.6: Compute eval values ONCE, up-front, so both
  //   the batch path and the user-nav path can use them for caching even when
  //   the callback is "stale" for display purposes. This fixes the root cause
  //   of "analyze-all sometimes doesn't complete all evals" — stale batch
  //   callbacks were being discarded entirely, losing the engine's work and
  //   stalling the batch until the 60s safety timer fired.
  //   Eval values use _evalForBlackTurn (captured at request time, not
  //   affected by user nav because user-nav during batch doesn't call
  //   requestEngineEval — see the block in requestEngineEval).
  const _bgWdlW=(wdlW!=null&&wdlW>=0)?wdlW:-1;
  const _bgWdlD=(wdlD!=null&&wdlD>=0)?wdlD:-1;
  const _bgWdlL=(wdlL!=null&&wdlL>=0)?wdlL:-1;
  // Flip WDL from side-to-move to White's perspective if Black is to move
  let _bgW=_bgWdlW,_bgD=_bgWdlD,_bgL=_bgWdlL;
  if(_evalForBlackTurn&&_bgW>=0){const tmp=_bgW;_bgW=_bgL;_bgL=tmp;}
  let _bgEval,_bgMate;
  if(scoreMate!=null){
    const mateN=Number.parseInt(scoreMate,10);
    if(!Number.isNaN(mateN)){
      const whiteWins=(_evalForBlackTurn?mateN<=0:mateN>0);
      _bgEval=whiteWins?99999:-99999;
      _bgMate=_evalForBlackTurn?-mateN:mateN;
    }else{
      _bgEval=_evalForBlackTurn?-scoreCp:scoreCp;
      _bgMate=0;
    }
  }else{
    _bgEval=_evalForBlackTurn?-scoreCp:scoreCp;
    _bgMate=0;
  }
  const _bgDepth=(depth&&depth<=30)?depth:0;
  const _bgSeldepth=(seldepth!=null&&seldepth>0&&seldepth<=60)?seldepth:0;

  // v1.1.1 Phase 59 Task 59.6: BATCH MODE CHECK FIRST.
  //   If the batch is active AND this callback's gen matches the batch gen,
  //   the callback belongs to the batch. Cache for _reviewAnalyzeStep and
  //   advance the batch. DO NOT fall through to the user-nav stale filter —
  //   the batch's callback is NOT stale even if the user navigated (because
  //   user-nav during batch doesn't invalidate _evalRequestBatchGen).
  //   v1.2.3 round-44 (T3): user-nav requests no longer reset
  //   _evalRequestBatchGen while a batch is active — the per-request dispatch
  //   record (_batchLastDispatched, checked below) is now the authoritative
  //   guard against mis-claimed callbacks.
  if(reviewMode&&_reviewAnalyzeAllActive&&_evalRequestBatchGen>0
     &&_evalRequestBatchGen===_reviewAnalyzeGen){
    // v1.2.3 round-44 (T1): per-request validation. The gen check alone cannot
    //   distinguish a LATE callback from a previous step (the gen globals are
    //   re-armed by every _requestBatchEval dispatch), so such a callback was
    //   claimed as the current step's result — caching the wrong step and
    //   normalizing with the NEW step's _evalForBlackTurn (possible sign flip).
    //   Require an exact match against the most recent dispatch record; the fen
    //   is re-derived for the current _reviewAnalyzeStep (same pipeline as the
    //   dispatch), so it only matches while the batch is still parked on the
    //   dispatched step. Mismatch → drop as stale: no caching, no advance.
    const _bd=_batchLastDispatched;
    // v1.2.3 round-49 (review-3 F1 / T1): the fen CARRIED BY THE CALLBACK
    //   (8th param, echoed by Java from _lastEvalFen) is the authoritative
    //   position identity of the search that produced this result. The old
    //   check re-derived _expectedFen from the CURRENT _reviewAnalyzeStep —
    //   both sides of `_bd.fen!==_expectedFen` were computed from the same
    //   current step, so the comparison was an IDENTITY: a late callback from
    //   step N arriving after the batch advanced to step N+1 passed the guard
    //   and its score was cached as step N+1's result (wrong-step data, with
    //   the new step's _evalForBlackTurn flip — possible sign inversion).
    //   Now: compare the callback's own fen against the dispatch record.
    //   Legacy fallback (reqFen undefined/'' — older runtime with the 7-arg
    //   callback): keep the old re-derivation check, documented as unable to
    //   distinguish two steps.
    const _cbFen=(typeof reqFen==='string'&&reqFen.length>0)?reqFen:null;
    const _expectedFen=(_cbFen===null&&_bd&&_reviewAnalyzeStep>=0&&_reviewAnalyzeStep<reviewStates.length)
      ?_sanitizeFenForEngine(generateFEN(reviewStates[_reviewAnalyzeStep].state)):null;
    if(!_bd||_bd.gen!==_evalRequestBatchGen||_bd.step!==_reviewAnalyzeStep||_bd.fen!==(_cbFen!==null?_cbFen:_expectedFen)){
      console.warn('[AIBridge] Stale batch eval callback dropped (step/gen/fen mismatch vs last dispatch)');
      _settleDiscardedEngineEval(); // round-176 (B-02)
      return;
    }
    // Consume the dispatch record — one dispatch admits exactly one callback.
    _batchLastDispatched=null;
    // v1.2.4 round-161 (N09): this step's result arrived, so the batch may count it as
    //   done even if the eval cache later evicts the entry (games longer than
    //   MAX_ENTRIES). Marked BEFORE the cache write: the recovery path below advances
    //   the batch too, and a step that advanced must never be re-dispatched.
    _markReviewBatchStepCompleted(_reviewAnalyzeStep);
    // v1.2.3 round-44 (T4): successful batch callback — the engine is alive
    //   and responding, so reset the consecutive-failure counter.
    _batchConsecutiveFail=0;
    // Cache for the batch's step (always, even if user navigated)
    // v1.2.3 round-44 (T6): try/catch around the cache write — a throw here
    //   must not break the batch chain (clear validation state and advance).
    try{
      if(_reviewAnalyzeStep>=0&&_reviewAnalyzeStep<reviewStates.length){
        // Don't overwrite an existing cache entry (defensive — shouldn't happen)
        if(!_reviewEvalCache.has(_reviewAnalyzeStep)){
          _reviewEvalCache.set(_reviewAnalyzeStep,{
            eval:_bgEval,mate:_bgMate,wdlW:_bgW,wdlD:_bgD,wdlL:_bgL,
            depth:_bgDepth,seldepth:_bgSeldepth
          });
        }
        // v1.2.3 round-57c: a step genuinely completed — re-arm the
        //   crash-loop wall clock (see the field's doc).
        _batchLastStepCompletedAt=performance.now();
      }
    }catch(e){
      console.error('Batch eval cache write failed:',e);
      // Clear the batch gen so a duplicate callback (rare) doesn't double-advance
      _evalRequestBatchGen=0;
      _batchLastDispatched=null;
      try{
        if(typeof _reviewAnalyzeAdvance==='function')_reviewAnalyzeAdvance();
      }catch(_e){console.error('Analyze-all advance (cache-write recovery) failed:',_e);}
      return;
    }
    // Clear the batch gen so a duplicate callback (rare) doesn't double-advance
    _evalRequestBatchGen=0;
    // Clear the eval safety timer — engine responded successfully
    if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
    // Live-refresh the analyze-all button label (progress update)
    try{if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    // Advance the batch (decoupled from reviewStep)
    try{
      if(typeof _reviewAnalyzeAdvance==='function')_reviewAnalyzeAdvance();
    }catch(e){console.error('Analyze-all advance failed:',e);}
    return;
  }

  // v1.2.3 round-52 (T5): POSITION-IDENTITY check for user-nav callbacks.
  //   The G1 gen check below compares two globals that BOTH advance with each
  //   new dispatch — so once request B is dispatched, a late callback from
  //   request A (previous position) sees _evalRequestGen ===
  //   _evalLastDispatchedGen and passes. The engine pipeline is serial, so at
  //   most one superseded user-nav eval can still be in flight; its callback
  //   carries the OLD position's fen (8th param, echoed by Java). Compare it
  //   against the fen of the most recent actual dispatch: a mismatch means
  //   the result belongs to a superseded position. Legacy runtimes (7-arg
  //   callback, reqFen missing) skip this check and fall through to G1.
  const _cbFenNav=(typeof reqFen==='string'&&reqFen.length>0)?reqFen:null;
  if(_cbFenNav!==null&&_evalLastDispatchedFen!==null&&_cbFenNav!==_evalLastDispatchedFen){
    // Stale for display — but in review mode the engine's work is still valid
    //   for the step it was requested for: cache it under THAT step (found via
    //   the dispatch ring) instead of dropping it, preserving Phase 59.3's
    //   "cache stale results" intent. The matched step's side-to-move (NOT the
    //   current _evalForBlackTurn, which belongs to the newer request) drives
    //   the White-POV conversion.
    // v1.2.3 round-58b: ring-cache logic extracted to _cacheStaleReviewEvalByFen
    //   (shared with the G1 branch below) + now refreshes the move list too.
    _cacheStaleReviewEvalByFen(_cbFenNav,scoreCp,scoreMate,_bgWdlW,_bgWdlD,_bgWdlL,_bgDepth,_bgSeldepth);
    console.warn('[AIBridge] Stale eval callback dropped (fen mismatch vs last dispatched user-nav request)');
    _settleDiscardedEngineEval(); // round-176 (B-02)
    return;
  }

  // v1.2.3 round-44 (G1): drop callbacks whose gen doesn't match the most
  //   recent ACTUALLY DISPATCHED user-nav request. The debounce, cache-hit,
  //   and terminal fast paths all bump _evalRequestGen without dispatching —
  //   previously a superseded request's late callback could pass every check
  //   below and overwrite fresher state.
  if(_evalRequestGen!==_evalLastDispatchedGen){
    // v1.2.3 round-58b (completed-work rescue): a gen mismatch with a MATCHING
    //   callback fen is NOT a superseded request — it is the last-dispatched
    //   search's OWN callback, and the gen was bumped by a non-dispatching
    //   path (cache-hit / terminal / debounce nav — see the G1 comment above).
    //   Example: tap uncached step B (search dispatched, gen N) → tap CACHED
    //   step C (gen bumped to N+1, nothing dispatched) → B's callback arrives
    //   with reqFen === _evalLastDispatchedFen. The old code dropped it here
    //   and B's 5-60s of engine work was silently thrown away — B had to be
    //   re-analyzed from scratch on the next visit, looking exactly like
    //   "analysis lost / stuck". Attribute the result by FEN via the dispatch
    //   ring and cache it under ITS OWN step (never _reviewEvalRequestedStep,
    //   which intervening navigation may have repointed). If that step is
    //   still the VIEWED step, mirror reviewGoTo's cache-restore so the bar
    //   shows the fresh result immediately. Either way the latest search has
    //   completed: settle _evalLoading and the watchdog (same reasoning as
    //   the user-nav stale path below).
    if(_cbFenNav!==null&&_evalLastDispatchedFen!==null&&_cbFenNav===_evalLastDispatchedFen){
      let _cbStep=-1;
      if(reviewMode&&reviewStates&&reviewStates.length>0){
        for(const _d of _evalRecentDispatches){
          if(_d&&_d.states===reviewStates&&_d.fen===_cbFenNav&&_d.step>=0&&_d.step<reviewStates.length){_cbStep=_d.step;break;}
        }
      }
      const _written=_cacheStaleReviewEvalByFen(_cbFenNav,scoreCp,scoreMate,_bgWdlW,_bgWdlD,_bgWdlL,_bgDepth,_bgSeldepth);
      _evalLoading=false;
      if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
      if(reviewMode&&_cbStep>=0&&_cbStep===reviewStep){
        const _c=_reviewEvalCache.get(_cbStep);
        if(_c!=null){
          _sfEval=_c.eval;_sfMateDistance=_c.mate!=null?_c.mate:0;
          _sfWdlW=_c.wdlW!=null?_c.wdlW:-1;_sfWdlD=_c.wdlD!=null?_c.wdlD:-1;_sfWdlL=_c.wdlL!=null?_c.wdlL:-1;
          _sfDepth=_c.depth!=null?_c.depth:0;_sfSeldepth=_c.seldepth!=null?_c.seldepth:0;
          _sfEvalReady=true;
          _updateAllEvalDisplays();
        }
      }
      console.warn('[AIBridge] Late eval callback cached for its original step (gen bumped by non-dispatching nav)');
      return;
    }
    console.warn('[AIBridge] Stale eval callback dropped (gen '+_evalRequestGen+' !== last dispatched '+_evalLastDispatchedGen+')');
    _settleDiscardedEngineEval(); // round-176 (B-02)
    return;
  }

  // v1.1.1 Phase 59 Task 59.3: USER-NAV STALE CALLBACK CACHING.
  //   If the callback is stale (user navigated before it completed), still
  //   cache the result for the ORIGINAL step (_reviewEvalRequestedStep).
  //   This fixes "step 0 eval not auto-loaded in chart" — when the user
  //   enters review and immediately navigates to a later step, step 0's
  //   in-flight eval was discarded, leaving the chart with no data point
  //   at step 0. Now we cache it so the chart can display it.
  //   The display variables (_sfEval etc.) are NOT updated (stale for the
  //   user's current view) — only the cache is populated.
  if(reviewMode&&_reviewEvalRequestedStep!==reviewStep){
    // v1.2.3 round-58b (state-leak fix): reaching this branch means the
    //   callback passed BOTH identity checks — the fen matched the most
    //   recent dispatch (or legacy runtime) and G1's gen equality held — so
    //   this IS the latest user-nav search's completion; no newer manual
    //   search exists. The old code returned WITHOUT clearing _evalLoading or
    //   the watchdog: _evalLoading stayed true (a lie that also poisoned the
    //   round-58b in-flight dedup signal) until some unrelated path happened
    //   to clear it, and the armed 45s watchdog later fired a spurious
    //   "engine silent" reset (and, with the new auto-retry, would have
    //   re-dispatched a search that had ALREADY completed). Settle both now.
    _evalLoading=false;
    if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
    // Stale for display, but cache for the original step
    if(_reviewEvalRequestedStep>=0&&_reviewEvalRequestedStep<reviewStates.length){
      if(!_reviewEvalCache.has(_reviewEvalRequestedStep)){
        _reviewEvalCache.set(_reviewEvalRequestedStep,{
          eval:_bgEval,mate:_bgMate,wdlW:_bgW,wdlD:_bgD,wdlL:_bgL,
          depth:_bgDepth,seldepth:_bgSeldepth
        });
        // Live-refresh the analyze-all button label (in case batch is also
        // active and watching the cache size)
        try{if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        // v1.2.3 round-58b: refresh the move list's per-step eval annotations
        //   immediately — the cached step's row is usually on screen.
        try{if(typeof _refreshReviewMoveListEvals==='function')_refreshReviewMoveListEvals();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
        // v1.1.1 Phase 59 Task 59.3: If the chart is currently displayed and
        //   step 0 just got cached, re-render the chart so the data point
        //   appears. We use a lightweight DOM update (not full render) to
        //   avoid disrupting the user's scroll position.
        try{
          if(typeof _refreshEvalTrendChart==='function'
             &&typeof reviewMode!=='undefined'&&reviewMode){
            _refreshEvalTrendChart();
          }
        }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      }
    }
    return; // Don't update display (stale for current view)
  }

  // v1.2.4 round-175 (P1-08): after _resetEvalState() the request identity no
  //   longer matches the reset epoch. A callback from the pre-reset position must
  //   never paint its score/depth/WDL onto the new position (normal mode skips the
  //   re-dispatch in requestEngineEval when it becomes the AI's turn).
  if(_evalRequestGen!==_evalStaleGen){
    console.warn('[AIBridge] Stale eval callback dropped (request gen !== reset epoch)');
    _evalLoading=false;
    if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
    return;
  }
  // Normal (non-stale) user-nav callback — update display variables
  _evalLoading=false;
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  _sfWdlW=_bgWdlW;_sfWdlD=_bgWdlD;_sfWdlL=_bgWdlL;
  // Apply the White-perspective flip to the display vars too
  if(_evalForBlackTurn&&_sfWdlW>=0){const tmp=_sfWdlW;_sfWdlW=_sfWdlL;_sfWdlL=tmp;}
  _sfEval=_bgEval;_sfMateDistance=_bgMate;
  _sfDepth=_bgDepth;_sfSeldepth=_bgSeldepth;
  _sfEvalReady=true;
  // Cache the result for review mode (now includes WDL, depth, and seldepth)
  if(reviewMode){
    _reviewEvalCache.set(reviewStep,{eval:_sfEval,mate:_sfMateDistance,wdlW:_sfWdlW,wdlD:_sfWdlD,wdlL:_sfWdlL,depth:_sfDepth,seldepth:_sfSeldepth});
  }
  _updateAllEvalDisplays();
  // v1.2.3 round-58b (Bug: move list not updated after a MANUAL single-step
  //   eval): refresh the review move list's per-step eval annotations the
  //   moment the viewed step's analysis completes. Round-57b added this only
  //   to the analyze-all advance path, so manual step-by-step analysis left
  //   the list showing stale/empty scores until some unrelated full render.
  try{
    if(reviewMode&&typeof _refreshReviewMoveListEvals==='function')_refreshReviewMoveListEvals();
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // v1.0.7 PHASE 17: Also live-refresh the "Analyze All" button label so it
  // switches to "All Analyzed" the moment the last step's eval completes —
  // whether via the batch reviewAnalyzeAll() path OR via the user manually
  // clicking through moves one-by-one. Without this, the button stayed stuck
  // at "Analyze All N (k/N)" until the next full render.
  try{
    if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // v1.2.1 round-11 (Bug #1 fix): Live-refresh the eval trend chart so the
  //   newly-cached data point appears on the line chart IMMEDIATELY when the
  //   current step's eval completes — without requiring the user to navigate
  //   to a different move to trigger a full render(). Previously the chart
  //   only refreshed on the stale-callback path (line ~2818), so the common
  //   case "user stays on the analyzed step" left the chart missing the point
  //   until the next render() was triggered by some unrelated action.
  //   The function is a no-op when not in review mode or when the chart
  //   container doesn't exist, so this call is safe in all contexts.
  try{
    if(typeof _refreshEvalTrendChart==='function')_refreshEvalTrendChart();
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}

// Callback: Engine error
function _cfgStepperRow(opts){
  const disMin=!!opts.disabled||opts.value<=opts.min;
  const disMax=!!opts.disabled||opts.value>=opts.max;
  const btn=function(id,delta,label,dis){
    return '<button id="'+id+'" class="btn" style="padding:2px 8px;min-height:28px;font-size:.9rem" onclick="'+opts.fn+'('+delta+')"'+(dis?' disabled aria-disabled="true"':'')+'>'+label+'</button>';
  };
  return '<div style="margin-bottom:'+(opts.mb||10)+'px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><span style="font-size:.8rem">'+T(opts.labelKey)+'</span><div style="display:flex;align-items:center;gap:4px">'
    +btn(opts.idBase+'Minus',opts.value-opts.step,'-',disMin)
    +'<span style="min-width:'+(opts.valWidth||24)+'px;text-align:center;font-weight:700">'+opts.value+(opts.unit||'')+'</span>'
    +btn(opts.idBase+'Plus',opts.value+opts.step,'+',disMax)
    +'</div></div><div style="font-size:.7rem;color:var(--muted)">'+opts.descHtml+'</div></div>';
}
function renderEngineConfig(){
  if(!showEngineConfig)return '';
  const info=engineConfigData||{};
  const settings=engineSettingsData;
  let h='<div id="_engineConfigOverlay" class="dov" role="dialog" aria-modal="true" aria-label="'+T('engine_config')+'" onclick="if(event.target===this){closeEngineConfig()}"><div class="dlg" style="max-width:520px"><h2>⚙️ '+T('engine_config')+'</h2>';
  // Tabs
  h+='<div style="display:flex;gap:2px;margin-bottom:14px;border-bottom:1px solid var(--border);padding-bottom:8px">';
  h+='<button class="btn btn-compact'+(engineConfigTab==='engine'?' btn-a':'')+'" onclick="HapticManager.fire(\'TAB_SWITCH\');engineConfigTab=\'engine\';renderEngineConfigAndUpdate()" style="padding:8px 14px">'+(_lang==='zh'?T('import_settings_engine'):'Engine')+'</button>';
  h+='<button class="btn btn-compact'+(engineConfigTab==='settings'?' btn-a':'')+'" onclick="HapticManager.fire(\'TAB_SWITCH\');engineConfigTab=\'settings\';renderEngineConfigAndUpdate()" style="padding:8px 14px">'+T('advanced_settings')+'</button>';
  h+='</div>';
  if(engineConfigTab==='engine'){
    // Engine info section — built-in engine only
    h+='<div class="dlg-sec"><h3>'+T('engine_info')+'</h3>';
    h+='<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:10px;font-size:.8rem;line-height:1.6">';
    h+='<div><span style="color:var(--muted)">'+T('engine_name')+': </span><span style="font-weight:700">'+_esc(info.name||'Stockfish 19')+'</span><span style="color:var(--accent);font-size:.65rem;margin-left:6px">['+T('built_in')+']</span></div>';
    h+='<div><span style="color:var(--muted)">'+T('engine_author')+': </span><span>'+_esc(info.author||'--')+'</span></div>';
    // v1.2.4 round-124 (B4): a value that was only DISPATCHED (no readyok yet) or
    //   whose write failed must not read as "in effect" — the marker says which.
    const _optState=function(st){return (st&&st!=='confirmed')?' <span style="color:#f59e0b;font-size:.7rem">('+T(st==='unconfirmed'?'engine_opt_unconfirmed':st==='failed'?'engine_opt_failed':'engine_opt_unknown')+')</span>':'';};
    if(info.threads!=null)h+='<div><span style="color:var(--muted)">'+T('engine_threads')+': </span><span>'+info.threads+'</span>'+_optState(info.threadsState)+'</div>';
    if(info.hash!=null)h+='<div><span style="color:var(--muted)">'+T('engine_hash')+': </span><span>'+info.hash+' MB</span>'+_optState(info.hashState)+'</div>';
    h+='</div></div>';
    // v1.0.8 PHASE 39: compact button row — no .btn class (min-height:40px wastes space)
    // v1.0.8 PHASE 50: added .btn-row class — opts out of the portrait grid transform
    //   (.dlg-sec > div[style*="display:flex"] → display:grid 1fr auto) that was
    //   stretching these buttons to full row width.
    h+='<div class="dlg-sec"><div class="btn-row" style="display:flex;gap:6px;flex-wrap:wrap">';
    h+='<button class="btn-compact" style="padding:4px 10px;font-size:.78rem;border-radius:4px;border:1px solid var(--border);cursor:pointer;background:var(--btn-bg);color:var(--text)" onclick="restartCurrentEngine()">'+T('engine_restart')+'</button>';
    h+='</div></div>';
  }else if(!settings){
    // v1.2.4 round-163 (B2): native settings unavailable — show a loading state instead
    //   of a fabricated 2800-Elo/100%-strength panel, and offer no writable controls.
    h+='<div class="dlg-sec"><div style="color:var(--muted);font-size:.8rem;text-align:center;padding:18px">'+_esc(T('loading_prefix')+'…')+'</div></div>';
  }else{
    // Settings tab
    const auto=!!settings.autoConfig;
    h+='<div class="dlg-sec"><h3>'+T('auto_config')+'</h3>';
    h+='<div class="toggle" role="switch" tabindex="0" aria-checked="'+(auto?'true':'false')+'" aria-label="'+T('auto_config_hardware')+'" data-a11y-key="toggle:engine_auto" onclick="toggleAutoConfig()" style="margin-bottom:6px"><span>'+T('auto_config_hardware')+'</span><div class="toggle-sw'+(auto?' on':'')+'"></div></div>';
    h+='<div style="font-size:.72rem;color:var(--muted);margin-bottom:10px">'+T('auto_config_desc')+'</div>';
    h+='</div>';
    if(!auto){
      // Manual settings
      h+='<div class="dlg-sec"><h3>'+T('manual_settings')+'</h3>';
      const _num=function(v,fb){const n=Number(v);return Number.isFinite(n)?Math.trunc(n):fb;};
      const _sThreads=_num(settings.threads,1);
      const _threadsMax=Math.max(1,_num(settings.threadsMax,64));
      const _sHash=_num(settings.hash,128);
      const _hashMax=Math.max(1,_num(settings.hashMaxMB,4096));
      const _sMpv=_num(settings.multiPV,1);
      const _sMo=(settings.moveOverhead!=null&&Number.isFinite(Number(settings.moveOverhead)))?Math.trunc(Number(settings.moveOverhead)):60;
      const _sSkill=_num(settings.skillLevel,20);
      const _skillLocked=!!settings.limitStrength;
      h+=_cfgStepperRow({idBase:'cfgThreads',labelKey:'thinking_threads',value:_sThreads,min:1,max:_threadsMax,step:1,fn:'setConfigThreads',descHtml:T('threads_rec')});
      h+=_cfgStepperRow({idBase:'cfgHash',labelKey:'hash_mb',value:_sHash,min:1,max:_hashMax,step:16,fn:'setConfigHash',valWidth:32,unit:' MB',descHtml:T('hash_rec')});
      h+=_cfgStepperRow({idBase:'cfgMultiPV',labelKey:'multipv_label',value:_sMpv,min:1,max:8,step:1,fn:'setConfigMultiPV',descHtml:T('multipv_desc')});
      h+=_cfgStepperRow({idBase:'cfgMoveOverhead',labelKey:'move_overhead_label',value:_sMo,min:0,max:1000,step:10,fn:'setConfigMoveOverhead',valWidth:36,unit:' ms',descHtml:T('move_overhead_desc')});
      h+='</div>';
    }
    // Ponder
    h+='<div class="dlg-sec"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:.8rem">'+T('ponder_hint')+'</span><div class="toggle" role="switch" tabindex="0" aria-checked="'+(settings.ponder?'true':'false')+'" aria-label="'+T('ponder_hint')+'" data-a11y-key="toggle:engine_ponder" onclick="togglePonder()"><div class="toggle-sw'+(settings.ponder?' on':'')+'"></div></div></div><div style="font-size:.7rem;color:var(--muted)">'+T('ponder_desc')+'</div></div>';
    // Show WDL
    h+='<div class="dlg-sec"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:.8rem">'+T('show_wdl_label')+'</span><div class="toggle" role="switch" tabindex="0" aria-checked="'+(settings.showWDL?'true':'false')+'" aria-label="'+T('show_wdl_label')+'" data-a11y-key="toggle:engine_wdl" onclick="toggleShowWDL()"><div class="toggle-sw'+(settings.showWDL?' on':'')+'"></div></div></div><div style="font-size:.7rem;color:var(--muted)">'+T('show_wdl_desc')+'</div></div>';
    // Skill Level
    // v1.0.6 GRAY-OUT UNIFICATION / v1.2.4 round-181 (C05): when limitStrength
    // is on the +/- controls carry the real disabled + aria-disabled attributes
    // (and the global CSS dims them), instead of a pointer-events shell that
    // left them keyboard-activatable.
    {
      const _sk=(Number.isFinite(Number(settings.skillLevel)))?Math.trunc(Number(settings.skillLevel)):20;
      const _skLocked=!!settings.limitStrength;
      const _skDesc=T('skill_level_desc')+(_skLocked?'<br><span style="color:var(--red)">'+T('skill_elo_note')+'</span>':'');
      h+=_cfgStepperRow({idBase:'cfgSkill',labelKey:'skill_level_label',value:_sk,min:0,max:20,step:1,fn:'setConfigSkillLevel',disabled:_skLocked,descHtml:_skDesc});
    }
    // Limit Elo
    h+='<div class="dlg-sec"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><span style="font-size:.8rem">'+T('limit_elo_label')+'</span><div class="toggle" role="switch" tabindex="0" aria-checked="'+(settings.limitStrength?'true':'false')+'" aria-label="'+T('limit_elo_label')+'" data-a11y-key="toggle:engine_limitelo" onclick="toggleLimitElo()"><div class="toggle-sw'+(settings.limitStrength?' on':'')+'"></div></div></div>';
    if(settings.limitStrength){
      // v1.2.4 round-128: the value is now a real number field, so a target can be typed
      //   directly; it is clamped to the engine's declared UCI_Elo range on commit.
      const _eloVal=Number.isFinite(Number(settings.elo))?Math.trunc(Number(settings.elo)):2800;
      const _elBtn=function(id,delta,label,dis){return '<button id="'+id+'" class="btn" style="padding:2px 8px;min-height:28px;font-size:.9rem" onclick="_stepConfigElo('+delta+')"'+(dis?' disabled aria-disabled="true"':'')+'>'+label+'</button>';};
      h+='<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px"><span style="font-size:.8rem">'+T('elo_target')+'</span><div style="display:flex;align-items:center;gap:4px">'
        +_elBtn('cfgEloMinus',-50,'-',_eloVal<=_ELO_MIN)
        +'<input id="cfgEloInput" type="number" min="'+_ELO_MIN+'" max="'+_ELO_MAX+'" step="10" value="'+_eloVal+'" aria-label="'+T('elo_target')+'" style="width:72px;min-height:28px;text-align:center;font-weight:700;font-size:.85rem;border-radius:6px;border:1px solid var(--border);background:var(--card);color:var(--text)" onchange="_commitEloInput(this)">'
        +_elBtn('cfgEloPlus',50,'+',_eloVal>=_ELO_MAX)
        +'</div></div>'
        +'<div style="font-size:.7rem;color:var(--muted);margin-top:4px">'+T('elo_range_note')+'</div>';
    }
    h+='</div>';
    // v1.0.8 PHASE 39: compact button row — no .btn class (min-height:40px wastes space)
    // v1.0.8 PHASE 50: added .btn-row class — opts out of the portrait grid transform
    //   (.dlg-sec > div[style*="display:flex"] → display:grid 1fr auto) that was
    //   stretching these buttons to full row width.
    h+='<div class="dlg-sec"><div class="btn-row" style="display:flex;gap:6px;flex-wrap:wrap">';
    h+='<button class="btn-compact" style="padding:4px 10px;font-size:.78rem;border-radius:4px;border:1px solid var(--border);cursor:pointer;background:var(--btn-bg);color:var(--text)" onclick="exportEngineSettings()">'+T('export_settings_btn')+'</button>';
    h+='<button class="btn-compact" style="padding:4px 10px;font-size:.78rem;border-radius:4px;border:1px solid var(--border);cursor:pointer;background:var(--btn-bg);color:var(--text)" onclick="importEngineSettings()">'+T('import_settings_btn')+'</button>';
    h+='</div></div>';
  }
  h+='<div class="dlg-btns"><button type="button" class="btn btn-s btn-compact" onclick="closeEngineConfig()" style="padding:8px 16px">'+T('close')+'</button></div>';
  h+='</div></div>';
  return h;
}
function renderEngineConfigAndUpdate(){
  const activeId=(typeof document!=='undefined'&&document.activeElement&&typeof document.activeElement.id==='string')?document.activeElement.id:'';
  const overlay=document.querySelector('.dov[role="dialog"]');
  if(overlay){
    const dlg=overlay.querySelector('.dlg');
    if(dlg){
      const h=renderEngineConfig();
      // Extract just the inner HTML (strip outer .dov wrapper)
      const temp=document.createElement('div');temp.innerHTML=h;
      const innerDlg=temp.querySelector('.dlg');
      if(innerDlg)dlg.innerHTML=innerDlg.innerHTML;
      // v1.2.4 round-181 (C06): keep keyboard focus on the same control after a stepper re-render.
      if(activeId&&typeof dlg.querySelector==='function'){
        const same=dlg.querySelector('#'+activeId);
        if(same&&!same.disabled&&typeof same.focus==='function'){
          try{same.focus({preventScroll:true});}catch(e){try{same.focus();}catch(_e){}}
        }
      }
    }
  }
}
// v1.2.3 round-80 (SonarCloud S3776): shared best-effort bridge query helper —
//   round-79's S2486 fix put both try/catch + fallback-ternary pairs inline in
//   openEngineConfig and pushed its cognitive complexity to 16 (> the 15
//   threshold). Behavior is unchanged: falsy bridge returns stay null, an
//   exception is logged (never silently swallowed) and the caller's fallback
//   value applies.
function _bridgeJsonQuery(query,fallback){
  try{
    const raw=query();
    return raw?JSON.parse(raw):null;
  }catch(e){
    console.warn('[Engine]',e?.message?e.message:e);
    return fallback;
  }
}
// v1.2.4 round-169 (#9/#18/#19): native getEngineSettings() returns "{}" when the read fails.
//   An empty/partial payload must never count as loaded settings (the panel would render
//   writable placeholder defaults) nor as a confirmed MultiPV cap. Both read entry points
//   (openEngineConfig and the onSettingsImported refresh) share this structural check.
function _isValidEngineSettings(s){
  return !!s&&typeof s==='object'&&!Array.isArray(s)
    &&Number.isFinite(s.threads)&&Number.isFinite(s.hash)
    &&Number.isFinite(s.moveOverhead)&&Number.isFinite(s.multiPV)
    &&Number.isFinite(s.elo);
}
function openEngineConfig(){
  // v1.2.4 round-153 (O11): a reopened panel invalidates the previous settings import's
  //   delayed close (100/300 ms). It removed #_engineConfigOverlay by id, so a panel the
  //   player reopened inside that window was closed under them.
  _bumpSettingsImportGen();
  showEngineConfig=true;
  engineConfigData=null;
  const _prevEngineSettings=engineSettingsData;
  if(_prevEngineSettings)_rememberVerifiedStrength(_prevEngineSettings.limitStrength,_prevEngineSettings.elo);
  engineSettingsData=null;
  // No engine scanning/import — only built-in engine info
  if(typeof AndroidBridge!=='undefined'){
    // v1.2.3 round-79 (SonarCloud S2486): best-effort bridge query — on failure
    //   we fall back to the built-in engine metadata; the exception is logged
    //   (not silently swallowed) so bridge failures remain diagnosable.
    engineConfigData=_bridgeJsonQuery(()=>AndroidBridge.getEngineInfo(),{name:'Stockfish 19',author:'T. Romstad, M. Costalba, J. Kiiski, G. Linscott'});
    const _freshSettings=_bridgeJsonQuery(()=>AndroidBridge.getEngineSettings(),null);
    if(_isValidEngineSettings(_freshSettings)){
      engineSettingsData=_freshSettings;
      _rememberVerifiedStrength(_freshSettings.limitStrength,_freshSettings.elo);
    }
  }
  // v1.2.4 round-164: if the refresh failed, keep the panel in its loading state but do NOT
  //   leave _strengthHydrated stale without a verified strength. With a cached pair the
  //   getter above still drives dispatch; without one mark strength unknown so the next
  //   dispatch cannot overwrite native settings with aiLevel.
  if(!engineSettingsData){
    if(_verifiedStrength)_strengthHydrated=true;
    else _resetStrengthHydrated();
  }
  // v1.2.4 round-163 (B2): never fabricate a 2800-Elo / 100%-strength settings object
  //   when the native read failed. Keep engineSettingsData null; the settings tab renders
  //   a loading state and mutators refuse to write a fake Elo back to native.
  // FIX: Cache multiPV setting to avoid per-tick JNI calls in onEngineProgress
  // v1.2.4 round-167 (K24): a read that yielded no valid MultiPV (a failed native read returns
  //   "{}") must keep the previously synced cap instead of clobbering it to the default 1.
  if(engineSettingsData){
    const _freshMpv=Number(engineSettingsData.multiPV);
    if(Number.isFinite(_freshMpv)&&_freshMpv>0)_cachedMultiPV=_freshMpv;
  }
  render();
}
function closeEngineConfig(){showEngineConfig=false;render();}
// Only built-in engine is supported.
// Kept as stubs for compatibility
function switchEngine(path){
  showToast(T('built_in_only'));
}
function importExternalEngine(){
  showToast(T('built_in_only'));
}
// Only settings import — engine import removed
let _fileBrowserPath='';
let _fileBrowserMode=''; // 'settings' only now
// FIX: Navigation history stack for level-by-level back navigation.
// Each entry is the path string of a previously visited directory.
// When Android back button is pressed, pop from stack to go up one level.
// When stack is empty, close the file browser.
let _fileBrowserHistory=[];
function _openSettingsFileBrowser(){
  _fileBrowserMode='settings';
  _fileBrowserHistory=[];
  // FIX: Use requireEngine=false — file browsing doesn't need engine
  _bridgeCall(function(bridge){
    try{
      const paths=JSON.parse(bridge.getDefaultPaths());
      // round-54 (PR56 CR#12): round-49's sandbox gate rejects /sdcard & the
      //   public Download/Documents dirs (isPathInSandbox only covers the
      //   internal files/cache dirs — settings import from public storage is
      //   expected to route through the SAF picker instead). Start the browser
      //   at the FIRST browsable root: internal files dir → app-specific
      //   external dir (browsable via the new isPathBrowsable gate) → SAF hint.
      _fileBrowserPath=paths.filesDir||paths.externalStorage||'';
      if(!_fileBrowserPath){
        showToast(T('settings_saf_hint'));
        if(typeof bridge.openSystemFilePicker==='function')bridge.openSystemFilePicker();
        return;
      }
    }catch(e){
      showToast(T('settings_saf_hint'));
      if(typeof bridge.openSystemFilePicker==='function')bridge.openSystemFilePicker();
      return;
    }
    _showFileBrowser();
  },null,false);
}
function _showFileBrowser(){
  // FIX: Use requireEngine=false — file browsing doesn't need engine
  _bridgeCall(function(bridge){
    try{
      const files=JSON.parse(bridge.listFiles(_fileBrowserPath));
      // Get canonical parent path from Java (avoids /path/to/dir/.. issues)
      let parentPath='';
      try{
        parentPath=bridge.getParentPath(_fileBrowserPath)||'';
      }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      let h='<div class="dov" role="dialog" aria-modal="true" aria-label="'+T('file_browse_label')+'" onclick="if(event.target===this){_closeFileBrowser()}"><div class="dlg" style="max-width:520px;max-height:80vh;overflow-y:auto">';
      h+='<h2>'+T('import_settings_title')+'</h2>';
      h+='<div style="background:var(--card);border:1px solid var(--border);border-radius:4px;padding:6px 10px;font-size:.72rem;color:var(--muted);margin-bottom:10px;word-break:break-all">'+_esc(_fileBrowserPath)+'</div>';
      // Navigation buttons
      h+='<div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap">';
      // round-54 (PR56 CR#12): /sdcard, public Download/Documents and manual
      //   paths are outside the round-49 sandbox — listFiles rejects them.
      //   Settings import from public storage goes through the SAF picker.
      h+='<button class="btn" style="font-size:.72rem;padding:3px 8px" onclick="if(typeof AndroidBridge!==\'undefined\'&&AndroidBridge.openSystemFilePicker){_closeFileBrowser();AndroidBridge.openSystemFilePicker();}">'+T('settings_saf_button')+'</button>';
      h+='</div>';
      // Parent directory — use Java-resolved parent path instead of /..
      if(parentPath&&parentPath!==_fileBrowserPath){
        h+='<button class="btn" style="width:100%;text-align:left;margin-bottom:4px;font-size:.78rem" onclick="_fileBrowserGoUp()">📁 ..</button>';
      }
      // File list
      for(const f of files){
        if(f.isDirectory){
          h+='<button class="btn" style="width:100%;text-align:left;margin-bottom:2px;font-size:.78rem" onclick="_fileBrowserGoTo(\''+_escJs(f.path)+'\')">📁 '+_esc(f.name)+'</button>';
        }else{
          const isSettings=f.name.endsWith('.txt')||f.name.endsWith('.cfg');
          const highlight=_fileBrowserMode==='settings'&&isSettings;
          h+='<button class="btn'+(highlight?' btn-a':'')+'" style="width:100%;text-align:left;margin-bottom:2px;font-size:.78rem" onclick="_fileBrowserSelect(\''+_escJs(f.path)+'\')">'+(isSettings?'📋 ':'📄 ') +_esc(f.name)+' <span style="color:var(--muted);font-size:.65rem">'+(f.size>=1048576?(f.size/1048576).toFixed(1)+'MB':(f.size/1024).toFixed(0)+'KB')+'</span></button>';
        }
      }
      if(files.length===0){h+='<div style="color:var(--muted);font-size:.78rem;text-align:center;padding:20px">'+T('empty_dir')+'</div>';}
      h+='<div class="dlg-btns"><button type="button" class="btn btn-s" onclick="_closeFileBrowser()">'+T('cancel_btn')+'</button></div>';
      h+='</div></div>';
      // Render the browser as overlay
      const existing=document.getElementById('_fileBrowserOverlay');
      if(existing)existing.remove();
      const div=document.createElement('div');
      div.id='_fileBrowserOverlay';
      div.innerHTML=h;
      document.body.appendChild(div);
    }catch(e){showToast(T('file_browse_failed'));}
  },null,false);
}
// FIX: Navigate to a subdirectory, pushing current path onto history stack
function _fileBrowserGoTo(path){
  _fileBrowserHistory.push(_fileBrowserPath);
  _fileBrowserPath=path;
  _showFileBrowser();
}
// FIX: Navigate up one level using history stack (proper back navigation)
function _fileBrowserGoUp(){
  if(_fileBrowserHistory.length>0){
    _fileBrowserPath=_fileBrowserHistory.pop();
  }else{
    // No history — use Java to get parent path
    // FIX: Use _bridgeCall instead of direct AndroidBridge reference for safety
    _bridgeCall(function(bridge){
      const parent=bridge.getParentPath(_fileBrowserPath);
      if(parent&&parent!==_fileBrowserPath){
        _fileBrowserPath=parent;
      }
    },null,false);
  }
  _showFileBrowser();
}
// FIX: Handle Android back button in file browser — go up one level or close
function _fileBrowserHandleBack(){
  if(_fileBrowserHistory.length>0){
    _fileBrowserGoUp();
    return true; // Handled — don't close browser
  }
  // No history — check if we can go to parent
  try{
    if(typeof AndroidBridge!=='undefined'){
      const parent=AndroidBridge.getParentPath(_fileBrowserPath);
      if(parent&&parent!==_fileBrowserPath){
        _fileBrowserGoUp();
        return true; // Handled — don't close browser
      }
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // No parent — close the file browser
  _closeFileBrowser();
  return true;
}
// round-54 (PR56 CR#12): _fileBrowserInputPath removed — a manually entered
//   path outside the sandbox always failed listFiles/readTextFile (round-49
//   gate). Public-storage files are handled by the SAF picker button in the
//   browser dialog.
function _fileBrowserSelect(filePath){
  const overlay=document.getElementById('_fileBrowserOverlay');
  if(overlay)overlay.remove();
  // v1.0.3 FIX: Close the settings dialog IMMEDIATELY when a file is selected
  // from the built-in browser, before the async importSettings starts.
  // The old approach waited for onSettingsImported (seconds later), during
  // which the dialog stayed open.
  showEngineConfig=false;
  var dov=document.querySelector('.dov[role="dialog"]');
  if(dov)dov.remove();
  render();
  // FIX: Use requireEngine=false — file reading doesn't need engine
  _bridgeCall(function(bridge){
    const content=bridge.readTextFile(filePath);
    // v1.2.4 round-152 (D17): removed permission_pending branch — FileIoHelper
    //   round-87 no longer returns this sentinel (T-29). too_large remains.
    if(content&&content.indexOf('"too_large"')!==-1){
      // round-56: readTextFile 1 MiB 上限哨兵 —— 设置文件正常仅 KB 级，
      //   超限说明用户选中了错误的大文件，提示其重新选择。
      showToast(T('settings_file_too_large'));
    }else if(content){
      // importSettings() is async on the Java side — onSettingsImported
      // callback will fire the success/failure toast.
      _settingsImportPanelGen=_settingsImportGen;
      bridge.importSettings(content);
    }else{
      // round-54 (PR56 CR#12): read rejected by the sandbox (round-49) or
      //   unreadable — offer the SAF picker, which has no path restrictions.
      showToast(T('settings_saf_hint'));
      if(typeof bridge.openSystemFilePicker==='function')bridge.openSystemFilePicker();
    }
  },null,false);
}
function _closeFileBrowser(){
  const overlay=document.getElementById('_fileBrowserOverlay');
  if(overlay)overlay.remove();
}
function restartCurrentEngine(){
  try{
    if(typeof AndroidBridge!=='undefined'){
      AndroidBridge.restartEngine();
      showToast(T('restarting_engine'));
      _engineReady=false; // Mark as not ready during restart
      _needNewGameForEngine=true; // Ensure ucinewgame is sent after restart
      // CRITICAL FIX: Reset stale state on manual restart
      isAIThinking=false;_aiBarInfo='';
      isHintLoading=false;_hintBarInfo='';
      _evalLoading=false;_sfEvalReady=false;
      // v1.2.3 round-58b: disarm the manual-eval watchdog on manual restart
      //   (same reasoning as onEngineRestarting/onEngineReady).
      if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
      _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
      // v1.0.2 FIX (audit): Clear review eval cache so the new engine instance's
      // evaluations are re-fetched. Without this, stale eval values from the
      // pre-restart engine remained in the cache and were displayed in review
      // mode even after the engine was replaced.
      // v1.0.4 Rev23 FIX: Do NOT clear the entire cache — that destroys all
      // games' persisted evals. Just reset the requested step so the current
      // step is re-fetched. Stockfish is deterministic, so other games' evals
      // remain valid.
      _reviewEvalRequestedStep=-1;
      // v1.0.2 FIX (audit): Clear MultiPV variation state — the old engine's
      // in-flight PV lines are invalid after restart.
      _multiPVLines=[];_multiPVResult=null;_lastEngineVariation=null;
      // v1.0.5 Rev56: Clear the MultiPV display cache too (companion to the
      // _multiPVLines=[] reset above).
      _clearMultiPVDisplayCache();
      if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
    }else{
      showToast(T('engine_unavailable_bridge'));
    }
  }catch(e){showToast(T('restart_failed')+': '+e.message);}
  // Refresh engine info after a delay
  setTimeout(function(){
    if(typeof AndroidBridge!=='undefined'){
      try{const info=AndroidBridge.getEngineInfo();engineConfigData=JSON.parse(info);renderEngineConfigAndUpdate();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    }
  },2500);
}
// v1.2.4 round-94 (P1-13): the 10 setters below are PURE PERSISTENCE —
//   Java's setters always write SharedPreferences before the isEngineReady()
//   check. Gating them on a ready engine silently DISCARDED every change made
//   while the engine was starting/restarting; the panel showed the new value
//   while prefs kept the old one, so it reverted on the next launch.
//   requireEngine=false restores the Java contract.
function _formatSettingClamped(labelKey,toastKey,value,min,max){
  const key=toastKey&&T(toastKey)!==toastKey?toastKey:'setting_clamped';
  let msg=T(key);
  if(labelKey)msg=msg.replace('{label}',T(labelKey));
  return msg.replace('{min}',String(min)).replace('{max}',String(max)).replace('{value}',String(value));
}
function _clampIntSetting(raw,fallback,min,max){
  let n;
  if(typeof raw==='number')n=raw;
  else if(typeof raw==='string'&&raw.trim()!=='')n=Number(raw);
  else n=NaN;
  if(!Number.isFinite(n))n=fallback;
  n=Math.trunc(n);
  const clamped=n<min||n>max;
  n=Math.max(min,Math.min(max,n));
  return {value:n,clamped:clamped};
}
function _reloadEngineSettingsFromNative(){
  let fresh=null;
  try{
    if(typeof AndroidBridge!=='undefined'&&AndroidBridge&&typeof AndroidBridge.getEngineSettings==='function'){
      const raw=AndroidBridge.getEngineSettings();
      const parsed=raw?JSON.parse(raw):null;
      if(_isValidEngineSettings(parsed))fresh=parsed;
    }
  }catch(e){console.warn('[Engine]',e&&e.message?e.message:e);}
  if(fresh){
    engineSettingsData=fresh;
    if(typeof _rememberVerifiedStrength==='function')_rememberVerifiedStrength(fresh.limitStrength,fresh.elo);
  }
  renderEngineConfigAndUpdate();
}
function _applyIntSetting(opts){
  if(!engineSettingsData)engineSettingsData={};
  const _oldRaw=Number(engineSettingsData[opts.key]);
  const oldVal=Number.isFinite(_oldRaw)?_oldRaw:undefined;
  const parsed=_clampIntSetting(opts.raw,opts.fallback,opts.min,opts.max);
  const v=parsed.value;
  let applied=null;
  try{
    applied=_bridgeCall(function(bridge){
      if(typeof opts.call==='function')return opts.call(bridge,v);
      return bridge[opts.bridge](v);
    },null,false);
  }catch(e){applied=null;}
  if(typeof applied==='number'){
    if(applied<0){
      showToast(T('setting_save_failed'));
      if(oldVal!==undefined)engineSettingsData[opts.key]=oldVal;
      _reloadEngineSettingsFromNative();
      return false;
    }
    const finalVal=applied;
    const changed=(oldVal===undefined)||finalVal!==oldVal;
    engineSettingsData[opts.key]=finalVal;
    if(typeof opts.after==='function')opts.after(finalVal,oldVal);
    if(changed&&(parsed.clamped||applied!==v)){
      showToast(_formatSettingClamped(opts.labelKey,opts.toastKey,finalVal,opts.min,opts.max));
    }
    if(changed&&opts.render!==false)renderEngineConfigAndUpdate();
    return changed;
  }
  // Preview or a legacy bridge returning void: keep the locally clamped value.
  const finalVal=v;
  const changed=(oldVal===undefined)||finalVal!==oldVal;
  engineSettingsData[opts.key]=finalVal;
  if(typeof opts.after==='function')opts.after(finalVal,oldVal);
  if(changed&&parsed.clamped){
    showToast(_formatSettingClamped(opts.labelKey,opts.toastKey,finalVal,opts.min,opts.max));
  }
  if(changed&&opts.render!==false)renderEngineConfigAndUpdate();
  return changed;
}
function setConfigThreads(v){
  const max=Number.isFinite(Number(engineSettingsData&&engineSettingsData.threadsMax))?Math.max(1,Math.trunc(Number(engineSettingsData.threadsMax))):64;
  _applyIntSetting({key:'threads',labelKey:'thinking_threads',raw:v,fallback:1,min:1,max:max,bridge:'setEngineThreads'});
}
function setConfigHash(v){
  const max=Number.isFinite(Number(engineSettingsData&&engineSettingsData.hashMaxMB))?Math.max(1,Math.trunc(Number(engineSettingsData.hashMaxMB))):4096;
  _applyIntSetting({key:'hash',labelKey:'hash_mb',raw:v,fallback:64,min:1,max:max,bridge:'setEngineHash'});
}
// v1.2.4 round-112 (F-05b): drop the MultiPV lines that are above the
// current MultiPV setting. Applied to BOTH the in-progress lines
// (_multiPVLines) and the final result (_multiPVResult), so a downgrade
// never leaves phantom lines behind. Entries without an index are kept
// (they cannot be attributed to a MultiPV slot).
function _pruneMultiPVLines(lines,maxIndex){
  if(!lines||!Array.isArray(lines))return lines;
  return lines.filter(function(pv){return !(pv&&typeof pv.index==='number'&&pv.index>maxIndex);});
}
function setConfigMultiPV(v){
  const _oldMultiPV=_cachedMultiPV;
  _applyIntSetting({
    key:'multiPV',labelKey:'multipv_label',raw:v,fallback:1,min:1,max:8,bridge:'setEngineMultiPV',
    after:function(finalVal){
      _cachedMultiPV=finalVal;
      _multiPVCapSynced=true;
      // v1.0.5 Rev56 / round-112 (F-05b): prune stale secondary lines on every downgrade.
      if(finalVal<_oldMultiPV){
        if(finalVal<=1){
          _multiPVLines=[];
        }else{
          _multiPVLines=_pruneMultiPVLines(_multiPVLines,finalVal);
        }
        _multiPVResult=_pruneMultiPVLines(_multiPVResult,finalVal);
        _clearMultiPVDisplayCache();
        _hintBarInfo='';
        if(typeof _updateAIThinkDisplay==='function')_updateAIThinkDisplay();
      }
    }
  });
}
function setConfigMoveOverhead(v){
  // v1.2.4 round-96 (BUG-04) / round-181 (D02): 0 is legal; invalid falls back to 30.
  _applyIntSetting({key:'moveOverhead',labelKey:'move_overhead_label',raw:v,fallback:30,min:0,max:1000,bridge:'setEngineMoveOverhead'});
}
function togglePonder(){
  const newVal=!engineSettingsData||!engineSettingsData.ponder;
  if(engineSettingsData)engineSettingsData.ponder=newVal;
  HapticManager.fire(newVal?'TOGGLE_ON':'TOGGLE_OFF');
  _bridgeCall(function(bridge){bridge.setEnginePonder(newVal);},null,false);renderEngineConfigAndUpdate();
}
function toggleShowWDL(){
  const newVal=!engineSettingsData||!engineSettingsData.showWDL;
  if(engineSettingsData)engineSettingsData.showWDL=newVal;
  HapticManager.fire(newVal?'TOGGLE_ON':'TOGGLE_OFF');
  _bridgeCall(function(bridge){bridge.setEngineShowWDL(newVal);},null,false);renderEngineConfigAndUpdate();
}
function setConfigSkillLevel(v){
  // v1.2.4 round-96 (BUG-03) / round-181 (D02): 0 is the weakest legal level.
  _applyIntSetting({key:'skillLevel',labelKey:'skill_level_label',raw:v,fallback:20,min:0,max:20,bridge:'setEngineSkillLevel'});
}
function toggleLimitElo(){
  if(!engineSettingsData)return;
  const oldVal=!!engineSettingsData.limitStrength;
  const newVal=!oldVal;
  engineSettingsData.limitStrength=newVal;
  HapticManager.fire(newVal?'TOGGLE_ON':'TOGGLE_OFF');
  const applied=_bridgeCall(function(bridge){return bridge.setEngineLimitElo(newVal,engineSettingsData?engineSettingsData.elo:2800);},null,false);
  if(typeof applied==='number'&&applied<0){
    engineSettingsData.limitStrength=oldVal;
    showToast(T('setting_save_failed'));
    _reloadEngineSettingsFromNative();
    return;
  }
  renderEngineConfigAndUpdate();
}
// v1.2.4 round-128: Stockfish declares
//   `option name UCI_Elo type spin default 1320 min 1320 max 3190` — below 1320 every
//   value plays identically and above 3190 the engine caps itself, so the page offers
//   exactly that range (see docs/wiki/Engine-Integration.md).
const _ELO_MIN=1320,_ELO_MAX=3190;
function _commitEloInput(el){
  if(!engineSettingsData)return;
  const cur=(Number.isFinite(Number(engineSettingsData.elo)))?Math.trunc(Number(engineSettingsData.elo)):2800;
  const raw=(el&&el.value!=null)?String(el.value).trim():'';
  if(raw===''){
    showToast(T('elo_invalid'));
    if(el){el.value=String(cur);try{el.focus();}catch(e){}}
    _applyConfigElo(cur,true);
    return;
  }
  const _n=(el&&typeof el.valueAsNumber==='number')?el.valueAsNumber:Number.NaN;
  if(!Number.isFinite(_n)||!Number.isInteger(_n)){
    showToast(T('elo_invalid'));
    if(el){el.value=String(cur);try{el.focus();}catch(e){}}
    return;
  }
  const inputVal=Math.trunc(_n);
  if(inputVal<_ELO_MIN||inputVal>_ELO_MAX){
    const clamped=Math.max(_ELO_MIN,Math.min(_ELO_MAX,inputVal));
    showToast(_formatSettingClamped(null,'elo_clamped',clamped,_ELO_MIN,_ELO_MAX));
    if(el)el.value=String(clamped);
    _applyConfigElo(clamped,true);
    return;
  }
  if(el)el.value=String(inputVal);
  // v1.2.4 round-136: NO re-render here — a blur caused by the close button's mousedown must not
  //   replace the button under the pointer (the click would be lost and the panel would not close).
  _applyConfigElo(inputVal,true);
}
function _applyConfigElo(v,skipRender){
  if(!engineSettingsData)return false;
  return _applyIntSetting({
    key:'elo',labelKey:'elo_target',toastKey:'elo_clamped',raw:v,fallback:2800,min:_ELO_MIN,max:_ELO_MAX,
    render:!skipRender,
    call:function(bridge,val){return bridge.setEngineLimitElo(!!engineSettingsData.limitStrength,val);}
  });
}
function setConfigElo(v){_applyConfigElo(v,false);}
// v1.2.4 round-137b: the +/- buttons must read the value that was JUST committed — the input no
//   longer re-renders the panel on blur (round-136), so a render-time literal wrote the stale value.
function _stepConfigElo(delta){
  if(!engineSettingsData)return;
  const _cur=(Number.isFinite(Number(engineSettingsData.elo)))?Number(engineSettingsData.elo):2800;
  setConfigElo(_cur+delta);
}
function toggleAutoConfig(){
  const newVal=!engineSettingsData||!engineSettingsData.autoConfig;
  // v1.2.4 round-94 (P1-11): enabling autoConfig recomputes the LIVE
  //   Threads/Hash from hardware detection. Ask first; BACK = Cancel
  //   (the negative choice, so autoConfig stays off).
  if(newVal&&typeof _showAutoConfigConfirm==='function'){
    _showAutoConfigConfirm(function(){_applyToggleAutoConfig(newVal);});
    return;
  }
  _applyToggleAutoConfig(newVal);
}
// v1.2.4 round-156 (N12/N13): the manual toggle only recomputes Threads/Hash — the
//   "Imported;" wording belongs to the settings-import flow. Additive runtime key,
//   same pattern as _registerRecoveryI18n in ui.js.
(function _registerAutoConfigManualI18n(){
  if(typeof _i18n==='undefined'||!_i18n)return;
  if(!_i18n.autoconfig_recomputed_manual)_i18n.autoconfig_recomputed_manual={
    zh:'自动配置已重新计算线程/哈希',en:'Auto config recomputed Threads/Hash'};
})();
function _applyToggleAutoConfig(newVal){
  if(engineSettingsData)engineSettingsData.autoConfig=newVal;
  HapticManager.fire(newVal?'TOGGLE_ON':'TOGGLE_OFF');
  _bridgeCall(function(bridge){bridge.setAutoConfig(newVal);},null,false);
  renderEngineConfigAndUpdate();
  // v1.2.4 round-136: the detection runs on a background thread — announce the recomputation when
  //   its result arrives (onEngineInfo), not before it was even requested.
  // v1.2.4 round-152 (F07): clear pending when turning OFF, so a late onEngineInfo
  //   after the user disabled auto-config does not pop a stale toast.
  if(typeof window!=='undefined')window._autoConfigToastPending=!!newVal;
}
// v1.2.4 round-159 (N36) → round-160 (N15): each SAF settings export attempt owns its own
//   clipboard result. Java announces a per-request id before any receipt (null = launch
//   refused) and echoes it on the receipt, so a late receipt reports ITS export only.
let _settingsExportAwaitingStart=[];
const _settingsExportAttempts={};
let _settingsExportAttemptLast=null;
// v1.2.4 round-162 (N10/N15/N20): the picker was dismissed or the record was dropped —
//   release the page-side attempt bound to THIS request id (no toast; a settings export
//   has no pending UI). Older APKs never send it, so the map simply keeps its entry.
function onSettingsExportCancelled(requestId){
  if(typeof requestId!=='string')return;
  const a=_settingsExportAttempts[requestId]||null;
  if(a){
    delete _settingsExportAttempts[requestId];
    const _i=_settingsExportAwaitingStart.indexOf(a);
    if(_i>=0)_settingsExportAwaitingStart.splice(_i,1);
  }
}
function onSettingsExportStarted(requestId){
  const a=_settingsExportAwaitingStart.shift();
  if(a&&requestId!=null)_settingsExportAttempts[requestId]=a;
}
function exportEngineSettings(){
  _bridgeCall(function(bridge){
    try{
      const txt=bridge.exportSettings();
      if(!txt){showToast(T('settings_clipboard_fallback'));return}
      // Primary: SAF file picker (ACTION_CREATE_DOCUMENT) — no permissions needed
      if(typeof bridge.openExportFilePicker==='function'){
        const attempt={copied:null,copyPromise:null};
        _settingsExportAttemptLast=attempt;
        _settingsExportAwaitingStart.push(attempt);
        try{bridge.openExportFilePicker(txt);}
        catch(e){_settingsExportAwaitingStart.pop();throw e;}
        // v1.2.4 round-161 (N15): keep the copy Promise on the attempt. A picker-launch
        //   failure can report BEFORE writeText() settles; the failure receipt then reads
        //   copied===null and claims "copy failed" although the clipboard succeeds a moment
        //   later. The receipt waits for this Promise before choosing the hint.
        attempt.copyPromise=safeCopyToClipboard(txt).then(function(copied){attempt.copied=copied===true;},function(){attempt.copied=false;});
        return;
      }
      // Fallback: try bridge-provided path first, then hardcoded path
      let saved=false;
      let savedPath='';
      try{
        const exportDir=bridge.getExportPath();
        if(exportDir){
          savedPath=exportDir+'/Regalia_engine_settings.txt';
          saved=bridge.writeTextFile(savedPath,txt);
        }
      }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      if(!saved){
        try{
          const downloadsPath='/storage/emulated/0/Download/Regalia_engine_settings.txt';
          saved=bridge.writeTextFile(downloadsPath,txt);
          if(saved) savedPath=downloadsPath;
        }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      }
      if(saved&&savedPath){
        showToast(T('settings_exported')+': '+savedPath);
        safeCopyToClipboard(txt).catch(function(e){console.warn('[AIBridge]',e);});
      }else{
        safeCopyToClipboard(txt,T('settings_clipboard_fallback')).catch(function(e){console.warn('[AIBridge]',e);});
      }
    }catch(e){showToast(T('settings_clipboard_fallback')+': '+e.message);}
  },null,false);
}
// SAF export result callback — called from Java after user picks a file location
function onSettingsExported(success,fileName,requestId){
  let a=null;
  if(typeof requestId==='string'){
    a=_settingsExportAttempts[requestId]||null;
    delete _settingsExportAttempts[requestId];
  }else if(requestId===undefined){
    a=_settingsExportAttemptLast;
  }
  if(success){
    showToast(T('settings_exported')+': '+fileName);
  }else{
    // v1.2.4 round-160 (N15): only a strictly true copy result may claim the clipboard fallback.
    // v1.2.4 round-161 (N15): the copy may still be in flight when a picker-launch failure
    //   reports — wait for the attempt's own Promise before choosing the hint. A successful
    //   export still shows its receipt immediately.
    const _copyHint=function(){
      showToast(T(a&&a.copied===true?'settings_clipboard_fallback':'copy_failed'));
    };
    if(a&&a.copyPromise&&typeof a.copyPromise.then==='function'){
      a.copyPromise.then(_copyHint,_copyHint);
    }else{
      _copyHint();
    }
  }
}
// v1.2.3 round-49 (BUG-19): SAF IMPORT-cancel callback — called from Java
//   (MainActivity.onActivityResult) when the user cancels the settings/PGN
//   import picker. It USED to have an export-side counterpart comment claiming
//   "onExportCancelled, fired by SafPickerHelper.cancelPendingExport" — but no
//   onExportCancelled function exists anywhere in the bundle (the only other hit
//   was that comment), so SafPickerHelper's receipt was a permanent no-op behind
//   its typeof guard. v1.2.4 round-108 (C-14) removed the Java-side receipt and
//   corrected this comment: there is no export-cancel notification any more, and
//   the symmetry is only in the import direction. See SafPickerHelper.
//   GLOBAL-SCOPE RULE: name must stay globally unique in the inlined bundle
//   (grep-verified unique at introduction). Log-only by design: neither
//   import chain sets a pending/"importing" flag before opening the picker
//   (importEngineSettings → bridge.openSystemFilePicker; importPGNFile →
//   AndroidBridge.openPGNFilePicker), so there is no state to clear here.
//   which: 'settings' | 'pgn'.
function onImportCancelled(which,requestId){
  // v1.2.4 round-124 (B7-06): the PGN receipt carries the id of the pick that
  //   was cancelled, so an earlier read that is still running is not discarded.
  if(which==='pgn'&&typeof onPGNImportCancelled==='function'){
    try{onPGNImportCancelled(requestId);}catch(e){console.warn('[AIBridge] cancel receipt failed:',e&&e.message?e.message:e);}
  }
}
// v1.2.4 round-155 (N50/N51): identity of the settings read currently in flight, and the
//   late-read failure receipt that the page consumes only for that identity.
function onSettingsImportReadStarted(gen){
  _settingsImportReadGen=gen;
}
function onSettingsImportReadFailed(gen,message){
  if(gen!==_settingsImportReadGen)return;
  if(typeof showToast==='function')showToast(message);
}
function importEngineSettings(){
  _settingsImportPanelGen=_settingsImportGen;
  _bridgeCall(function(bridge){
    // Primary: SAF file picker (ACTION_OPEN_DOCUMENT) — no permissions needed
    if(typeof bridge.openSystemFilePicker==='function'){
      bridge.openSystemFilePicker();
      return;
    }
    // Fallback: built-in file browser
    _openSettingsFileBrowser();
  },null,false);
}
// JS callbacks from Java
function onEngineInfo(info){
  try{engineConfigData=(typeof info==='string')?JSON.parse(info):info;
    if(typeof window!=='undefined'&&window._autoConfigToastPending){window._autoConfigToastPending=false;try{showToast(T('autoconfig_recomputed_manual'));}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}}
    // v1.0.3 FIX: Only update the config dialog if showEngineConfig is still true.
    // After settings import, onSettingsImported sets showEngineConfig=false and
    // removes the dialog overlay. But onEngineInfo may fire BEFORE onSettingsImported
    // (both are posted via postJsCallback, in order). If onEngineInfo fires first,
    // it calls renderEngineConfigAndUpdate() which updates the dialog content —
    // but this is harmless because onSettingsImported will remove the overlay next.
    // The real issue is if onEngineInfo fires AFTER onSettingsImported (e.g., from
    // a delayed engine restart). In that case, showEngineConfig is already false,
    // so we should NOT re-render the dialog.
    if(showEngineConfig){renderEngineConfigAndUpdate();}
  }catch(e){console.error('onEngineInfo error:',e);}
}
// onEngineSwitched stub — engine switching removed
// Kept as a minimal stub to prevent JS errors if Java callback fires.
function onEngineSwitched(result){
  showToast(T('built_in_only'));
}
function onSettingsImported(result){
  try{
    // v1.2.4 round-94 (P1-14 / I3): Java posts an OBJECT literal
    //   (onSettingsImported({"success":true,...})), not a JSON string.
    //   JSON.parse(object) throws SyntaxError ("[object Object]"), and the
    //   old catch swallowed it and showed "settings_import_done" — so a
    //   FAILED import was reported to the user as SUCCESS. Accept both
    //   conventions (same fix already used at onMultiPVResult below).
    const r=(typeof result==='string')?JSON.parse(result):result;
    if(!r||typeof r!=='object')throw new Error('bad import payload');
    // v1.2.4 round-163 (C3-4): capture the pre-import committed Elo and any uncommitted
    //   input draft BEFORE the success branch re-hydrates and re-renders the panel.
    const _eloBeforeImport=(engineSettingsData&&engineSettingsData.elo!==undefined&&engineSettingsData.elo!==null)
      ?String(engineSettingsData.elo):null;
    const _aeBeforeImport=(typeof document!=='undefined')?document.activeElement:null;
    const _eloNodeBeforeImport=(typeof document!=='undefined'&&typeof document.getElementById==='function')
      ?document.getElementById('cfgEloInput'):null;
    const _eloDraftBeforeImport=(_eloNodeBeforeImport&&_eloNodeBeforeImport.value!==undefined)
      ?String(_eloNodeBeforeImport.value)
      :((_aeBeforeImport&&_aeBeforeImport.id==='cfgEloInput')?String(_aeBeforeImport.value):null);
    if(r.success){
      // v1.2.4 round-162 (D): a settings import reprofiles the engine — re-hydrate strength.
      try{if(typeof _resetStrengthHydrated==='function')_resetStrengthHydrated();if(typeof _hydrateStrengthFromNative==='function')_hydrateStrengthFromNative();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      const baseMsg=T('settings_imported');
      let suffix='';
      if(r.message){
        const m=r.message.match(/\(([^)]+)\)\s*$/);
        if(m)suffix=' ('+m[1]+')';
      }
      // v1.2.4 round-84 (R77 FUNC-03): structured per-key results from Java
      //   ({keys:[{key,applied,clamped},…]}). Surface the clamped key names —
      //   the actionable detail ("which of my values were changed?") that a
      //   bare count never reveals. Guarded: the rejection/exception paths
      //   keep the legacy {success,message} shape without the array.
      if(Array.isArray(r.keys)){
        const _clampedKeys=r.keys.filter(function(k){return k?.clamped&&k?.key;}).map(function(k){
          const _raw=(typeof k.raw==='number'||typeof k.raw==='string')?k.raw:null;
          const _av=(typeof k.applied==='number'&&Number.isFinite(k.applied))?k.applied
            :((typeof k.appliedValue==='number'&&Number.isFinite(k.appliedValue))?k.appliedValue:null);
          return (_raw!==null&&_av!==null)?(k.key+' '+_raw+' → '+_av):k.key;
        });
        if(_clampedKeys.length){
          suffix+=' [clamped: '+_clampedKeys.slice(0,6).join(', ')+(_clampedKeys.length>6?'…':'')+']';
        }
        // v1.2.4 round-152 (F06): surface deferred keys (applied:false with deferred value).
        const _deferredKeys=r.keys.filter(function(k){return k?.applied===false&&k?.key&&k?.deferred;}).map(function(k){return k.key+':'+k.deferred;});
        if(_deferredKeys.length){
          suffix+=' ['+T('deferred')+': '+_deferredKeys.slice(0,6).join(', ')+(_deferredKeys.length>6?'…':'')+']';
        }
      }
      showToast(baseMsg+suffix);
      // Also remove any file-browser overlay that might still be open
      const fb=document.getElementById('_fileBrowserOverlay');
      if(fb){fb.remove();}
      // v1.2.4 round-155 (N23/N24): only close the panel this import belongs to. Reopening
      //   the settings panel bumps _settingsImportGen, so a receipt that lands afterwards
      //   must still refresh the settings but leave the new panel open.
      if(_settingsImportGen===_settingsImportPanelGen){
        // v1.0.3: Close the config dialog aggressively and immediately.
        // Set state, remove dialog from DOM directly, then render.
        showEngineConfig=false;
        // v1.2.4 round-139g: remove ONLY the engine-settings overlay. The old
        //   querySelector('.dov[role="dialog"]') took the FIRST dialog on the page, so a
        //   setup-start confirm box opened during the import was closed while its pending
        //   flag stayed set — the player could neither confirm nor leave.
        const dov=document.getElementById('_engineConfigOverlay');
        if(dov){dov.remove();}
        // v1.0.3: Safety net — force close again after 100ms AND 300ms to handle
        //   late-arriving onEngineInfo callbacks that might re-render the dialog.
        // v1.2.3 round-30 (robustness): use a generation token so a NEW
        //   onSettingsImported call (or any user action that opens another
        //   dialog) invalidates the pending safety-net closures — otherwise
        //   they would clobber a dialog the user just opened within 300ms.
        // v1.2.3 round-31 (PR52 SonarCloud S8786): replace `|0` bitwise coercion
        //   with Math.trunc for SonarCloud rule compliance. _settingsImportGen
        //   is always a non-negative integer (declared `=0` at line 420 and
        //   only incremented by 1 here), so the two are semantically equivalent
        //   in this codebase — but Math.trunc has no 32-bit truncation risk and
        //   is the SonarCloud-recommended idiom.
        const myGen=_bumpSettingsImportGen();
        // v1.2.4 round-95 (C3) used to capture the node owned by THIS import; round-139h looks the
        //   engine overlay up AT FIRE TIME by id instead — capturing the first
        //   .dov[role="dialog"] here (after the immediate removal) grabbed whatever dialog the
        //   player had opened during the import and deleted it 100/300 ms later.
        const _dropOwn=function(){
          const d=document.getElementById('_engineConfigOverlay');
          if(d)d.remove();
        };
        setTimeout(function(){
          if(myGen!==_settingsImportGen)return;
          showEngineConfig=false;
          _dropOwn();
          render();
        },100);
        setTimeout(function(){
          if(myGen!==_settingsImportGen)return;
          showEngineConfig=false;
          _dropOwn();
        },300);
      }
    }else{
      // v1.2.4 round-94 (P1-14): surface the REAL rejection reason and
      //   offer a detail dialog; never claim success on a failed import.
      // v1.2.4 round-152 (F06): list applied:false keys so the user knows which
      //   settings were not written.
      let _rej='';
      if(Array.isArray(r.keys)){
        const _rejKeys=r.keys.filter(function(k){return k?.applied===false&&k?.key;}).map(function(k){return k.key;});
        if(_rejKeys.length)_rej=' ['+_rejKeys.slice(0,6).join(', ')+(_rejKeys.length>6?'…':'')+']';
      }
      const msg=T('settings_import_fail')+': '+(r.message||'unknown')+_rej;
      showToast(msg);
      if(typeof _showImportFailureDetail==='function'){
        try{_showImportFailureDetail(msg);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      }
    }
    // v1.2.4 round-139h: refresh the cached engine info/settings and repaint in BOTH branches —
    //   a partial import still changed the preferences and the panel renders from that cache.
    // v1.2.4 round-161 (N16): record the PRE-import committed Elo first. The import replaces
    //   engineSettingsData below, so afterwards there is no way to tell "the user edited the
    //   field" from "the user merely focused it" — and restoring the old value in the latter
    //   case wrote the OLD Elo back over the imported one.
    if(typeof AndroidBridge!=='undefined'){
      try{const info=AndroidBridge.getEngineInfo();if(info)engineConfigData=JSON.parse(info);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      // v1.2.4 round-169 (#9/#18/#19): "{}" is the native read-failure placeholder. Keep the
      //   settings in their unloaded state instead of adopting it as a loaded payload.
      let _freshSettings=null;
      try{
        const s=(typeof AndroidBridge.getEngineSettings==='function')?AndroidBridge.getEngineSettings():null;
        const _parsed=s?JSON.parse(s):null;
        if(_isValidEngineSettings(_parsed))_freshSettings=_parsed;
      }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
      engineSettingsData=_freshSettings;
    }
    if(engineSettingsData){
      const _oldMultiPV=_cachedMultiPV;
      // v1.2.4 round-167 (K24): same rule as openEngineConfig — only a valid MultiPV moves the cap.
      // v1.2.4 round-169 (#9/#18/#19): only a valid MultiPV may also confirm the cap as synced;
      //   a read without one keeps the previously confirmed cap and synced flag untouched.
      const _impMpv=Number(engineSettingsData.multiPV);
      if(Number.isFinite(_impMpv)&&_impMpv>0){
        _cachedMultiPV=_impMpv;
        _multiPVCapSynced=true;
        // v1.2.4 round-158 (N33): an imported LOWER cap must drop the phantom lines above it,
        //   exactly as setConfigMultiPV() does for a UI downgrade.
        // v1.2.4 round-159 (N38/N39): a cap of 1 means MultiPV is OFF — setConfigMultiPV() drops
        //   EVERY in-progress line there, and the info bar renders _multiPVLines with no cap filter.
        if(_cachedMultiPV<_oldMultiPV){
          _multiPVLines=_cachedMultiPV<=1?[]:_pruneMultiPVLines(_multiPVLines,_cachedMultiPV);
          _multiPVResult=_pruneMultiPVLines(_multiPVResult,_cachedMultiPV);
          _clearMultiPVDisplayCache();
        }
      }
    }
    // v1.2.4 round-158 (N34/N35): an uncommitted Elo draft lives only in the input node, so the
    //   repaint must not discard it (or its focus) when the panel was reopened mid-import.
    const _eloDraft=_eloDraftBeforeImport;
    if(typeof renderInternal==='function'){
      renderInternal();
    }else{
      render();
    }
    if(_eloDraft!==null&&typeof document!=='undefined'){
      const _eloNode=document.getElementById('cfgEloInput');
      if(_eloNode){
        // v1.2.4 round-161 (N16): only an input whose value DIFFERS from the pre-import
        //   committed Elo is an actual edit. A value equal to it means the user only focused
        //   the field: the repaint already shows the imported value, so restoring the old
        //   draft (and arming a blur commit) would write the OLD Elo back over the import.
        const _edited=(_eloBeforeImport===null)||(_eloDraft!==_eloBeforeImport);
        if(_edited){
          _eloNode.value=_eloDraft;
          // v1.2.4 round-160 (N16): a programmatic write sets no dirty flag, so the restored draft
          //   never fired onchange — commit it when the edit ends (blur), not on the import receipt.
          _eloNode.addEventListener('blur',function(){_commitEloInput(_eloNode);},{once:true});
        }
        // v1.2.4 round-169 (#20): only restore focus when the Elo field held it before the import —
        //   a plain settings refresh must not steal focus from whatever the user is using.
        if(_aeBeforeImport&&_aeBeforeImport.id==='cfgEloInput'){try{_eloNode.focus();}catch(e){}}
      }
    }
  }catch(e){
    console.error('onSettingsImported payload error:',e);
    // v1.2.4 round-94: a parse/payload error is a FAILURE, not a success.
    showToast(T('settings_import_failed'));
  }
}

// MultiPV progress callback — receives secondary PV lines during search
// Used to display alternative engine suggestions in real-time
let _multiPVLines=[]; // Stores current MultiPV analysis lines

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setMultiPVLines(v){_multiPVLines=v;}
let _multiPVResult=null; // Stores the final MultiPV result from last search

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setMultiPVResult(v){_multiPVResult=v;}
function onMultiPVProgress(pvInfo){
  try{
    const info=typeof pvInfo==='string'?JSON.parse(pvInfo):pvInfo;
    // v1.2.4 round-117 (R117-04): a late callback from a search that started
    //   with a LARGER MultiPV must not re-enter the store after a downgrade. The
    //   lightweight hint path already filtered this (see _updateMultiPVDisplay),
    //   but the store and the full render (ui.js _multiPVInfoBarHtml) did not, so
    //   an index above the current cap could be displayed again. Entries without
    //   an index stay unattributable and are kept, exactly as the display filter
    //   does.
    // v1.2.4 round-120 (R120-01): only enforce the cap once it reflects the
    //   persisted setting; before the first sync the engine's own index is
    //   authoritative (see _multiPVCapSynced).
    if(_multiPVCapSynced&&info.index!=null&&(info.index<1||info.index>_cachedMultiPV))return;
    // Update or add the PV line for this index
    const idx=info.index||0;
    let found=false;
    for(let i=0;i<_multiPVLines.length;i++){
      if(_multiPVLines[i].index===idx){_multiPVLines[i]=info;found=true;break;}
    }
    if(!found)_multiPVLines.push(info);
    // v1.0.5 Rev56 PERF: Only sort when a new line was appended (found=false).
    // When an existing line was updated in-place, the array order is already
    // correct (indices don't change). The sort was previously unconditional
    // on every progress tick (10-50×/sec) — for 8 MultiPV lines, the
    // Array.sort comparison runs ~25 comparisons per call, all wasted when
    // the array was already sorted.
    if(!found){
      _multiPVLines.sort(function(a,b){return a.index-b.index;});
    }
    // Update hint display with all PV lines
    _updateMultiPVDisplay();
  }catch(e){console.error('onMultiPVProgress error:',e);}
}

// MultiPV result callback — receives final PV data when bestmove arrives
function onMultiPVResult(result,requestId){
  try{
    // v1.2.4 round-154 (B35): the PV of a superseded request must not overwrite the
    //   current search's variation or reach _processDeferredVariations().
    if(typeof requestId==='number'&&requestId>0&&requestId!==_aiMoveRequestId){
      console.warn('Discarding MultiPV result for superseded request',requestId);
      return;
    }
    // v1.2.4 round-158 (N31/N32): same zero-id rule as onBestMove. An ABSENT id (hint / eval
    //   state) stays legitimate; an explicit 0 belongs to a ponder resume.
    if(requestId===0&&_aiMoveRequestId!==_ponderRequestId){
      console.warn('Discarding MultiPV result for superseded zero-id request');
      return;
    }
    let data=typeof result==='string'?JSON.parse(result):result;
    // v1.2.4 round-131: a receipt assembled BEFORE the cap was lowered must not carry more
    //   lines than the cap — but only once the cap is actually synced.
    if(_multiPVCapSynced&&Array.isArray(data)&&_cachedMultiPV>0&&data.length>_cachedMultiPV){
      data=data.slice(0,_cachedMultiPV);
    }
    _multiPVResult=data;
    // Store the primary PV as the move's variation
    if(data?.length>0){
      const primary=data[0];
      if(primary.pv){
        // Store variation for the current/last move
        _lastEngineVariation=primary.pv;
      }
    }
    // Process deferred variations from onBestMove()
    // This is the correct place to process variations because at this point
    // _multiPVResult and _lastEngineVariation contain the CURRENT search data.
    _processDeferredVariations();
    // Update the display with final results
    _updateMultiPVDisplay();
  }catch(e){console.error('onMultiPVResult error:',e);}
}

// Process deferred variations using current PV data from onMultiPVResult().
// This function replaces the inline variation processing that was previously in onBestMove().
function _processDeferredVariations(){
  if(!_pendingBestMoveInfo)return;
  const info=_pendingBestMoveInfo;
  _pendingBestMoveInfo=null; // Clear immediately to prevent re-processing
  // v1.2.3 round-44 (G4): cancel the 2s self-clearing timer — processed.
  if(_pbmiTimerId){clearTimeout(_pbmiTimerId);_pbmiTimerId=null;}

  // v1.0.2 PERF: clear the PV cache at the start of each variation-processing
  // call. The cache is only valid within a single search's MultiPV result set;
  // keeping it across searches would bloat memory and risk stale-state hits
  // if the engine's hash happened to collide between unrelated positions.
  _pvCache.clear();

  // v1.2.3 round-18 (cleanup): removed unused `moveNum` from the destructure
  //   (superseded by aiMoveNum recomputed below from aiMoveIdx).
  const{uciMove,lastIdx,preMoveState}=info;

  // The move record at lastIdx should exist (it was the last record before the bestmove was executed)
  // But after executeMove(), a new record was added. So the record we want is at lastIdx,
  // which is now the SECOND-TO-LAST record (or the ONLY record if it was the first move).
  // Actually: onBestMove() stores _pendingBestMoveInfo BEFORE executeMove() is called.
  // executeMove() adds a new move to moveRecords. So the record at lastIdx is the
  // PREVIOUS move (the one BEFORE the AI's move). The AI's move is at lastIdx+1.
  // We want to store variations on the AI's move (the new record added by executeMove).
  const aiMoveIdx=lastIdx+1;
  if(aiMoveIdx>=moveRecords.length){
    console.warn('_processDeferredVariations: AI move record not found');
    return;
  }
  const lastRec=moveRecords[aiMoveIdx];
  if(!lastRec)return;

  // Recalculate move metadata for the AI's move record
  const aiIsAfterWhiteMove=(aiMoveIdx%2===0);
  // v1.2.3 round-18 (bug fix): apply the imported-start-move-number offset,
  //   same as the mainline (ui.js _mvStartOffset, _pgnMvStartOffset below) and
  //   the round-13 fix in tablebase.js. Previously engine-attached variations
  //   on FEN/PGN-imported games (start move N>1) were numbered from 1,
  //   contradicting the mainline numbering.
  const _dvMvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
  const aiMoveNum=Math.floor(aiMoveIdx/2)+_dvMvStartOffset;

  // After the AI's move, the next move is from the opposite side:
  //   AI played white → continuation starts with black → firstMoveIsWhite=false, varMoveNum=aiMoveNum
  //   AI played black → continuation starts with white → firstMoveIsWhite=true, varMoveNum=aiMoveNum+1
  const contFirstIsWhite=!aiIsAfterWhiteMove;
  const contVarMoveNum=aiIsAfterWhiteMove?aiMoveNum:aiMoveNum+1;

  // Get primary PV data
  // v1.0.2 FIX: Fall back to _multiPVResult[0].pv when _lastEngineVariation is
  // empty. Previously, if the bestmove didn't carry a PV (some Stockfish builds
  // omit it when MultiPV is on), the mainline variation was silently dropped.
  const primaryPV=_lastEngineVariation||(_multiPVResult?.length>0?_multiPVResult[0].pv:null);

  // --- Mainline prediction: continuation after the played move ---
  // v1.0.2 FIX: The mainline prediction should NOT be displayed immediately.
  // Instead, it should be registered for divergence tracking and only displayed
  // when the actual game moves diverge from the prediction. This matches the
  // user's requirement: "在匹配到正确位置前缓存于后台，不显示"
  let primaryStartedWithBestmove=false;
  if(primaryPV){
    const uciMoves=primaryPV.trim().split(/\s+/);
    if(uciMoves.length>0 && uciMoves[0]===uciMove){
      primaryStartedWithBestmove=true;
      // Strip bestmove, convert remaining to SAN using post-bestmove state
      const afterBestResult=_uciToSAN(uciMove,preMoveState);
      const afterBestState=afterBestResult.postState;
      const afterBestHash=afterBestState.hash||0;
      if(_pvCache.size<_PV_CACHE_MAX){
        _pvCache.set((preMoveState.hash||0)+'|'+uciMove,{san:afterBestResult.san,postState:afterBestState});
      }
      const remainingUci=uciMoves.slice(1);
      if(remainingUci.length>0){
        const sanResult=_convertPVtoSANCached(remainingUci.join(' '),afterBestState,afterBestHash);
        if(sanResult.sanMoves){
          // v1.0.2: DON'T push to variations array. Instead, register for
          // divergence tracking. The variation will be displayed at the
          // divergence point via _checkPVDivergence.
          // We store it as a pending PV with the SAN already computed.
          _pendingEngineSANs.push({
            san:sanResult.sanMoves,
            fromMoveIdx:aiMoveIdx,
            firstMoveIsWhite:contFirstIsWhite,
            varMoveNum:contVarMoveNum,
            matchedUpTo:0
          });
        }
      }
      // v1.0.8 PHASE 49: removed dead `lastRec.variation` legacy field — it
      //   was written here but never read (the review/PGN path consumes
      //   lastRec.variations, the array, via _formatVariationGroups).
    }
  }
  _lastEngineVariation=null;

  // --- MultiPV secondary variations (and primary if it didn't start with bestmove) ---
  // v1.0.2 FIX: When the primary PV didn't start with bestmove, include it in
  // the iteration as an alternative line (mpvIndex=0). Otherwise iterate from
  // index 1 as before (primary was already handled as mainline above).
  // v1.0.2 PERF: each MultiPV line is converted via _convertPVtoSANCached()
  // which transparently reuses the converted SAN + post-state of any shared
  // prefix with previously-converted lines (including the mainline above).
  // For 8 lines sharing a 5-move prefix, this saves ~35 makeMv+moveAlg calls.
  if(_multiPVResult?.length>1){
    const startIdx=primaryStartedWithBestmove?1:0;
    // Pre-compute the preMoveState hash for cache keys
    const preMoveHash=preMoveState.hash||0;
    for(let vi=startIdx;vi<_multiPVResult.length;vi++){
      const mpv=_multiPVResult[vi];
      if(!mpv.pv)continue;
      const uciMoves=mpv.pv.trim().split(/\s+/);
      if(uciMoves.length===0)continue;

      // Secondary PV's first move is an alternative to bestmove (same side)
      // — UNLESS this is the primary that didn't start with bestmove, in which
      // case its first move is also an alternative (also same side).
      // Convert the ENTIRE PV to SAN starting from preMoveState.
      const sanResult=_convertPVtoSANCached(mpv.pv,preMoveState,preMoveHash);
      if(sanResult.sanMoves){
        // v1.0.2: DON'T push MultiPV to display array either. Cache for divergence.
        _pendingEngineSANs.push({
          san:sanResult.sanMoves,
          fromMoveIdx:aiMoveIdx,
          firstMoveIsWhite:aiIsAfterWhiteMove,
          varMoveNum:aiMoveNum,
          matchedUpTo:0
        });
      }
    }
    if(!lastRec.multiPVvariations){
      lastRec.multiPVvariations=_multiPVResult;
    }
  }

  // Ponder is decoupled from move records — no ponder variation stored.
  // Ponder move is still used internally by onBestMove() to start background analysis.

  // v1.0.8 PHASE 33: removed dead `variations` array + `if(variations.length>0)` block
  //   (variations was declared but never pushed to). lastRec.variations is set by _attachDivergentPV.

  // v1.0.2 NEW FEATURE: Register the engine's primary PV for divergence tracking.
  // The PV will be compared against future actual game moves. If the game
  // diverges from the PV, the divergent portion will be attached as a variation
  // to the divergence-point move record.
  if(primaryPV&&primaryStartedWithBestmove){
    _registerEnginePVForDivergence(primaryPV,aiMoveIdx,preMoveState);
  }

  // v1.0.2 NEW FEATURE: Engine PV divergence detection.
  // After the AI's move is recorded, check if the engine's PV (stored in
  // _lastEnginePVBeforeMove) matches the actual game moves so far. If the
  // game has diverged from the PV, attach the divergent portion of the PV
  // as a variation to the move record AT THE DIVERGENCE POINT.
  // If the game hasn't diverged yet (still following the PV), cache the PV
  // for future comparison — don't display it yet.
  _checkPVDivergence();
  // v1.0.2: Also check SAN-based engine variations (mainline + MultiPV)
  _checkPVDivergenceSANs();

  // Re-render
  requestAnimationFrame(function(){render();});
}

// v1.0.2: Check pending SAN-based engine variations for divergence.
// Compare each pending variation's SAN moves against actual game moves.
// If divergence found, attach the remaining variation to the divergence-point move.
// If all match, remove (redundant). If game hasn't reached variation's start, keep cached.
function _checkPVDivergenceSANs(){
  if(_pendingEngineSANs.length===0)return;
  if(!moveRecords||moveRecords.length===0)return;
  const newPending=[];
  for(const pending of _pendingEngineSANs){
    const sanMoves=pending.san.trim().split(/\s+/).filter(s=>s);
    if(sanMoves.length===0)continue;
    let matchCount=pending.matchedUpTo||0;
    let divergeIdx=-1;
    // v1.1.0 Phase 54: Determine if this is a secondary variation (alternative
    // to the move at fromMoveIdx) or a mainline continuation (after the move).
    // Secondary: firstMoveIsWhite matches the side at fromMoveIdx → the
    //   variation's first move is an ALTERNATIVE to moveRecords[fromMoveIdx].
    //   Compare to fromMoveIdx + vi.
    // Mainline: firstMoveIsWhite is the opposite side → the variation's first
    //   move is the opponent's reply (after fromMoveIdx). Compare to fromMoveIdx + 1 + vi.
    // The old code always used fromMoveIdx+1+vi, which was wrong for secondary
    // variations — they were attached to the opponent's move with wrong side/number.
    const _fromIsWhite=(pending.fromMoveIdx%2===0);
    const _isAlternative=(pending.firstMoveIsWhite===_fromIsWhite);
    const _baseIdx=_isAlternative?pending.fromMoveIdx:pending.fromMoveIdx+1;
    for(let vi=matchCount;vi<sanMoves.length;vi++){
      const actualIdx=_baseIdx+vi;
      if(actualIdx>=moveRecords.length){
        // Game hasn't reached this point yet — keep cached
        break;
      }
      const actualMr=moveRecords[actualIdx];
      if(!actualMr||actualMr===null)continue;
      const varSAN=sanMoves[vi].replace(/[+#!?]+$/,'');
      const actualSAN=(actualMr.notation||'').replace(/[+#!?]+$/,'');
      if(varSAN===actualSAN){
        matchCount=vi+1;
      }else{
        divergeIdx=actualIdx;
        break;
      }
    }
    if(divergeIdx>=0&&divergeIdx<moveRecords.length){
      // Divergence found — attach remaining SAN to the divergence-point move
      const remainingSAN=sanMoves.slice(matchCount).join(' ');
      if(remainingSAN.length>0){
        const targetMr=moveRecords[divergeIdx];
        if(targetMr){
          if(!targetMr.variations)targetMr.variations=[];
          // v1.0.2 FIX: Skip if an identical variation (same SAN content) is
          // already attached. Without this guard, the same divergence could
          // be attached multiple times if multiple pending PVs diverged at
          // the same move with the same SAN remainder — causing duplicate
          // 🌿 line entries.
          // v1.2.4 round-87 (T-13, W3): de-duplicate by the SAME key the
          //   output boundary uses (the final RAV text), not by the raw SAN.
          //   A line imported as 'pgn' and the same line derived by the
          //   engine as 'multipv' are the same line and must not both be
          //   stored -- round-86 only removed the duplicate at serialization,
          //   so the copy was still carried in the move record.
          const isWhite=(divergeIdx%2===0);
          // Fallbacks for entries that carry no explicit move number: the
          // divergence move's own number and side. Declared BEFORE the
          // de-duplication loop below — a `const` used before its
          // declaration is a temporal-dead-zone ReferenceError.
          // v1.2.4 round-100 (T-42): the 'typeof _importedStartMoveNum'
          //   guard was a copy-paste residue — the binding is declared in
          //   THIS file (ai-bridge.js:383), so the guard could never be
          //   false. Direct comparison (behaviour-equivalent).
          const moveNumFallback=Math.floor(divergeIdx/2)+((_importedStartMoveNum>0)?_importedStartMoveNum:1);
          const isWhiteFallback=isWhite;
          const newKey=_variationKey({san:remainingSAN},moveNumFallback,isWhiteFallback);
          let alreadyExists=false;
          for(const ex of targetMr.variations){
            if(_variationKey(ex,moveNumFallback,isWhiteFallback)===newKey){alreadyExists=true;break;}
          }
          if(!alreadyExists){
            // v1.2.3 round-18 (bug fix): apply _importedStartMoveNum offset
            //   (same as round-13 fix in tablebase.js) so MultiPV variations
            //   on FEN-started games display the correct move number.
            // v1.2.4 round-100 (T-42): same-file residue — see above.
          const _mpvMvStartOffset=(_importedStartMoveNum>0)?_importedStartMoveNum:1;
            const moveNum=Math.floor(divergeIdx/2)+_mpvMvStartOffset;
            targetMr.variations.push({
              group:'multipv',
              san:remainingSAN,
              varMoveNum:moveNum,
              firstMoveIsWhite:isWhite,
              lineNum:1,
              prefixEllipsis:false,
              prefixEllipsisNum:0
            });
          }
        }
      }
      // Don't keep in pending (resolved)
    }else if(matchCount>=sanMoves.length){
      // All matched — redundant, remove
    }else{
      // Still matching or game hasn't reached — keep cached
      pending.matchedUpTo=matchCount;
      if(newPending.length<10)newPending.push(pending);
    }
  }
  _pendingEngineSANs=newPending;
}

// v1.0.2 NEW FEATURE: Engine PV divergence tracker.
// _pendingEnginePVs stores PVs from recent engine analyses that haven't yet
// diverged from the actual game. Each entry: {pvUci, fromMoveIdx, preMoveState}
// — the PV in UCI format, the moveRecords index it started from, and the
// game state at that point (for SAN conversion).
// When a new move is played, we check each pending PV: if the new move matches
// the next PV move, the PV is still being followed (advance the pointer); if
// it doesn't match, the PV has diverged — attach the remaining PV moves as a
// variation to the divergence-point move record.
// If no divergence yet, keep cached (don't display).
let _pendingEnginePVs=[];

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPendingEnginePVs(v){_pendingEnginePVs=v;}

// v1.0.2: _pendingEngineSANs stores engine variations in SAN format (already
// converted from UCI). These are the mainline + MultiPV predictions that should
// NOT be displayed immediately — they're cached until divergence.
// Each entry: {san, fromMoveIdx, firstMoveIsWhite, varMoveNum, matchedUpTo}
let _pendingEngineSANs=[];

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setPendingEngineSANs(v){_pendingEngineSANs=v;}

// Called from onBestMove (via _processDeferredVariations) to register a new
// PV for divergence tracking. The PV starts from the position BEFORE the
// bestmove was played, so the first PV move should be the bestmove itself.
function _registerEnginePVForDivergence(pvUci,fromMoveIdx,preMoveState){
  if(!pvUci||!preMoveState)return;
  // Don't track PVs that are too short (just the bestmove — no continuation)
  const moves=pvUci.trim().split(/\s+/).filter(m=>m?.length>=4);
  if(moves.length<2)return; // Need at least bestmove + 1 continuation move
  _pendingEnginePVs.push({
    pvUci:moves.join(' '),
    pvMoves:moves,
    fromMoveIdx:fromMoveIdx,
    preMoveState:cloneS(preMoveState),
    matchedUpTo:0 // index into pvMoves that has been matched (0 = bestmove)
  });
}

// Called after each move (player or AI) to check if any pending PV has
// diverged. If so, attach the divergent portion as a variation to the
// divergence-point move record.
function _checkPVDivergence(){
  if(_pendingEnginePVs.length===0)return;
  if(!moveRecords||moveRecords.length===0)return;

  const newPending=[];
  for(const pending of _pendingEnginePVs){
    // The PV started at fromMoveIdx. The bestmove (pvMoves[0]) was played as
    // moveRecords[fromMoveIdx]. Now check subsequent moves.
    // pending.matchedUpTo = how many PV moves have been matched so far.
    // Next expected: pvMoves[matchedUpTo+1] should be moveRecords[fromMoveIdx + matchedUpTo + 1]... wait, that's not quite right.
    // Actually: pvMoves[0] = bestmove = moveRecords[fromMoveIdx].
    // pvMoves[1] = opponent's predicted reply = should match moveRecords[fromMoveIdx+1] if played.
    // pvMoves[2] = our predicted next move = should match moveRecords[fromMoveIdx+2] if played.
    // So pvMoves[k] should match moveRecords[fromMoveIdx + k].
    // We check from pending.matchedUpTo+1 onwards (the first unmatched PV move).

    let stillMatching=true;
    let divergeAtIdx=-1; // moveRecords index where divergence happened
    let divergePVRemainder=[]; // remaining PV moves from divergence point

    for(let k=pending.matchedUpTo+1;k<pending.pvMoves.length;k++){
      const mrIdx=pending.fromMoveIdx+k;
      if(mrIdx>=moveRecords.length){
        // Not enough moves played yet — PV still potentially being followed
        stillMatching=true;
        break;
      }
      const mr=moveRecords[mrIdx];
      if(mr===null){
        // Placeholder — skip (treat as match for black-to-move scenarios)
        continue;
      }
      // Convert mr.from/mr.to to UCI for comparison
      const mrUci=_mrToUci(mr);
      const pvMove=pending.pvMoves[k];
      // v1.0.8 PHASE 24 (bug fix): In Chess960, castling moves have two UCI
      //   representations — the king's actual from→to (e.g. "e1g1", used by
      //   the move record) and the king-captures-rook square (e.g. "e1h1",
      //   used by the engine in PV output). Without normalization, every
      //   Chess960 castling move in a PV continuation triggers a false
      //   divergence. Skip the divergence check for castling moves in
      //   Chess960 mode (treat as match).
      if(gameVariant !== undefined&&gameVariant==='chess960'&&mr?.isCastling){
        pending.matchedUpTo=k;
        continue;
      }
      if(mrUci===pvMove){
        // Still matching — advance (round-98 Sonar #50: the trailing
        //   `continue` was a no-op at the end of the loop body).
        pending.matchedUpTo=k;
      }else{
        // Divergence! The actual move (mrUci) differs from PV move (pvMove).
        // The divergence point is at moveRecords[mrIdx].
        // The PV remainder starts from pvMoves[k] (the predicted move that
        // wasn't played).
        stillMatching=false;
        divergeAtIdx=mrIdx;
        divergePVRemainder=pending.pvMoves.slice(k);
        break;
      }
    }

    if(!stillMatching&&divergeAtIdx>=0&&divergePVRemainder.length>0){
      // Divergence detected — attach the PV remainder as a variation to the
      // divergence-point move record.
      _attachDivergentPV(divergeAtIdx,divergePVRemainder,pending);
      // Don't keep this PV in pending — it's been resolved.
    }else if(stillMatching){
      // PV is still being followed or not enough moves yet — keep tracking.
      // But cap the number of pending PVs to avoid unbounded growth.
      if(newPending.length<5)newPending.push(pending);
    }
  }
  _pendingEnginePVs=newPending;
}

// Convert a move record's from/to to UCI format (e.g., "e2e4", "e7e8q").
// v1.0.2 FIX: Map promotion piece-type names to UCI letters explicitly.
// Previously this used mr.promotion[0] which produced 'k' for knight (correct
// UCI is 'n'), causing false divergence detection for any knight-promotion
// move — the comparison `mrUci === pvMove` would always fail because the
// engine PV uses 'n' for knight promotions. This silently attached spurious
// alternative-line variations to the divergence-point move record.
function _mrToUci(mr){
  if(!mr||!mr.from||!mr.to)return '';
  const promoMap={queen:'q',rook:'r',bishop:'b',knight:'n'};
  return mr.from+mr.to+(mr.promotion?(promoMap[mr.promotion]||''):'');
}

// Attach a divergent PV as a variation to the move record at divergeAtIdx.
// divergePVRemainder is an array of UCI moves starting from the predicted
// move that wasn't played.
function _attachDivergentPV(divergeAtIdx,pvRemainder,pending){
  if(divergeAtIdx<0||divergeAtIdx>=moveRecords.length)return;
  const mr=moveRecords[divergeAtIdx];
  if(!mr)return;

  // The PV remainder starts from the predicted move that diverged.
  // We need to convert it to SAN. The starting state is the game state
  // BEFORE the move at divergeAtIdx was played.
  // pending.preMoveState is the state before pvMoves[0] (the bestmove).
  // We need to replay pvMoves[0..k-1] to get the state before pvMoves[k].
  let state=cloneS(pending.preMoveState);
  for(let i=0;i<pending.matchedUpTo+1&&i<pending.pvMoves.length;i++){
    // Replay matched PV moves to advance the state
    const uci=pending.pvMoves[i];
    const coords=uciToCoords(uci);
    if(!coords)break;
    const piece=state.board[coords.from.row][coords.from.col];
    if(!piece)break;
    const mv={from:coords.from,to:coords.to,piece,promotion:coords.promotion};
    // v1.2.1 round-9: makeMvInPlace returns null on invalid move (malformed
    // UCI, piece missing, or state desync). If we don't break here, the next
    // iteration operates on the stale (un-advanced) state, finds the wrong
    // piece at the next PV move's from-square, fails the `!piece` guard, and
    // exits the loop with state at the wrong position — producing incorrect
    // SAN for the divergent PV that gets stored in moveRecords variations
    // and exported in PGN.
    if(!makeMvInPlace(state,mv))break;
  }
  // Now state is the position before the divergent PV move.
  // The divergent PV starts with the PREDICTED move (alternative to the
  // actual move). Convert the entire remainder to SAN from this state.
  const sanResult=_convertPVtoSANCached(pvRemainder.join(' '),state,state.hash||0);
  if(!sanResult.sanMoves)return;

  // Determine the move number and side at the divergence point.
  // divergeAtIdx is the moveRecords index. The move at this index was the
  // ACTUAL move. The PV remainder's first move is an ALTERNATIVE to it
  // (same side, same move number).
  const isWhite=(divergeAtIdx%2===0);
  // v1.2.3 round-18 (bug fix): apply _importedStartMoveNum offset (same as
  //   round-13 fix in tablebase.js) so divergence variations on FEN-started
  //   games display the correct move number.
  const _divMvStartOffset=(typeof _importedStartMoveNum!=='undefined'&&_importedStartMoveNum>0)?_importedStartMoveNum:1;
  const moveNum=Math.floor(divergeAtIdx/2)+_divMvStartOffset;

  // Build the variation entry — same format as PGN variations.
  const varEntry={
    group:'multipv', // treat engine PV as MultiPV-style alternative line
    san:sanResult.sanMoves,
    varMoveNum:moveNum,
    firstMoveIsWhite:isWhite,
    mpvIndex:0, // primary alternative
    lineNum:1
  };

  // Attach to the move record. If the record already has variations, append.
  if(!mr.variations)mr.variations=[];
  // Avoid duplicates — check if an identical engine variation already exists.
  // v1.2.4 round-86 (work package B): the group requirement is dropped.
  //   `group` is a provenance marker, not part of the line's identity: a
  //   route imported as 'pgn' and the same route derived by the engine as
  //   'multipv' denote the SAME alternative line and must not both be
  //   emitted. The authoritative de-duplication is at the output boundary
  //   (_normalizedVariations); this producer-side guard is an optimisation.
  // v1.2.4 round-87 (T-13, W3): same key as the output boundary -- see the
  //   MultiPV divergence producer above.
  const newKey=_variationKey(varEntry,varEntry.varMoveNum,varEntry.firstMoveIsWhite);
  let exists=false;
  for(const v of mr.variations){
    if(_variationKey(v,varEntry.varMoveNum,varEntry.firstMoveIsWhite)===newKey){exists=true;break;}
  }
  if(!exists){
    mr.variations.push(varEntry);
  }
}

// Update display with MultiPV lines
// v1.0.5 Rev56 PERF: Added a per-line signature cache so we skip the expensive
// _convertPVtoSAN() call when a PV line's content hasn't changed since the last
// display update. Previously, _updateMultiPVDisplay was called on every
// onMultiPVProgress AND on every onEngineProgress (when _cachedMultiPV>1),
// re-converting ALL PV lines from UCI to SAN on every tick (10-50×/sec). Each
// conversion clones the game state and runs makeMv/moveAlg for every move in
// the PV — with 8 MultiPV lines of 10+ moves each, that's 80+ makeMv calls
// per tick, completely wasted when the PV content is identical to last tick.
// The signature is `(pv, scoreCp, scoreMate, index)` — if all four match the
// cached values, the line's display text is reused verbatim.
let _multiPVDisplayCache = {}; // {index: {sig, text}}
// v1.2.4 round-112 (F-05b): the SET of displayed lines is part of the
//   display-cache key. When lines are REMOVED (MultiPV downgraded 8 -> 4)
//   the surviving lines keep their signatures, so the per-line cache alone
//   reports "nothing changed" and the stale text (still containing the
//   removed lines) stays on screen. This signature detects that change and
//   forces a dirty refresh even when no single line changed.
let _multiPVDisplayIndexSig = '';
function _updateMultiPVDisplay(){
  if(_multiPVLines.length<1)return; // Show even single line when MultiPV enabled
  // v1.0.5 Round-6 Rev62 (2026.6.27) PERF: early-exit when !isHintLoading.
  // MultiPV display is only shown in the hint bar (`_hintBarInfo`), which is
  // hidden during AI thinking. Previously, every progress tick (10-50/sec)
  // during AI thinking would compute hintParts for all PV lines, build
  // signatures, and check the cache — all wasted work since `isHintLoading`
  // is false and the result is discarded at line 3044. Skip the entire
  // computation when the hint bar isn't active.
  if(typeof isHintLoading!=='undefined'&&!isHintLoading)return;
  // Build hint text with all PV lines
  let hintParts=[];
  let cacheDirty=false;
  // v1.2.4 round-112 (F-05b): keep only the lines that belong to the CURRENT
  //   MultiPV setting. The old literal upper bound (50) let the phantom
  //   lines of a larger MultiPV setting through; the real limit is
  //   _cachedMultiPV (1..8).
  const _shownLines=[];
  for(const pv of _multiPVLines){
    // v1.0.8 PHASE 49: filter out-of-range MultiPV indices defensively.
    //   pv.index comes from the engine's "info ... multipv N" line; a parser
    //   hiccup or a stale line from a previous (larger) MultiPV setting could
    //   yield an index > _cachedMultiPV, which would render a phantom line.
    if(pv.index!=null&&(pv.index<1||pv.index>_cachedMultiPV))continue;
    _shownLines.push(pv);
  }
  // The displayed line set changed (lines added OR removed) -> the cached
  //   text of the bar is stale even if every surviving line kept its
  //   signature.
  const _idxSig=_shownLines.map(pv=>pv.index).join(',');
  if(_idxSig!==_multiPVDisplayIndexSig){cacheDirty=true;_multiPVDisplayIndexSig=_idxSig;}
  for(const pv of _shownLines){
    // v1.0.5 Rev56: skip lines with no PV content — they contribute nothing
    // to the display except an empty score string, and would trigger a
    // wasteful _convertPVtoSAN('') call.
    // v1.2.3 round-41: pv.pv is a PV STRING (UCI moves), not an object —
    //   the old `pv.pv?.pv.length>0` dereferenced `.length` of the string's
    //   (undefined) .pv property and threw a TypeError, so alternative
    //   MultiPV lines never rendered. Check the string directly.
    const hasPV = pv.pv!=null&&pv.pv.length>0;
    // Build a cheap signature to detect whether this line actually changed
    // v1.2.3 (R1): engine scores are side-to-move POV; display is White-POV.
    //   Include the turn in the signature so a cached line is never reused
    //   with the wrong polarity after the turn changes.
    const _isBTM = gameState && gameState.currentTurn === 'black';
    const sig = (pv.index||0)+'|'+(_isBTM?'B':'W')+'|'+(pv.scoreCp!=null?pv.scoreCp:'')+'|'+(pv.scoreMate!=null?pv.scoreMate:'')+'|'+(hasPV?pv.pv:'');
    const cached = _multiPVDisplayCache[pv.index];
    if(cached?.sig === sig){
      // Cache hit — reuse the previously computed display text
      hintParts.push(cached.text);
      continue;
    }
    cacheDirty = true;
    // Cache miss — compute the display text for this line
    let scoreStr='';
    if(pv.scoreMate!=null){
      const m=Number.parseInt(pv.scoreMate,10);
      if(!Number.isNaN(m)){
        // v1.2.3 (R1/R3): convert mate to White-POV (#+N = White mates, #-N =
        //   Black mates); mate==0 = side to move is mated (Black => '#+0').
        const _wM=_isBTM?-m:m;
        scoreStr=_wM>0?'#+'+Math.abs(_wM):_wM<0?'#-'+Math.abs(_wM):(_isBTM?'#+0':'#-0');
      }
    }else if(pv.scoreCp!=null){
      const _wCp=_isBTM?-pv.scoreCp:pv.scoreCp;
      const pd=(_wCp/100).toFixed(1);
      scoreStr=(_wCp>0?'+':'')+pd;
    }
    // Convert PV UCI moves to SAN format (only when PV is non-empty)
    let pvPreview='';
    if(hasPV){
      try{
        // v1.2.4 round-108 (P-01): prefix-cached conversion. _convertPVtoSAN
        //   runs makeMv per PV ply, and each makeMv cloneS()s the whole state
        //   including a posCount Map copy — so displaying the FIRST FOUR SAN
        //   moves was paying for the entire 10+ ply PV. _convertPVtoSANCached
        //   (defined for exactly this, with a comment noting "8 MultiPV lines of
        //   10+ moves each = 80+ redundant state clones") was already used by
        //   _processDeferredVariations but never wired into this display path;
        //   the sig-string cache above only avoids recomputing when nothing
        //   changed, which never holds while the engine is deepening.
        //   Safe by construction: the cache key starts with the start-position
        //   hash, so a miss after executeMove advances the position falls back to
        //   the uncached result rather than returning a wrong one.
        const _conv=_convertPVtoSANCached(pv.pv,gameState,gameState.hash||0);
        pvPreview=_conv.sanMoves.split(/\s+/).slice(0,4).join(' ');
      }catch(e){
        pvPreview=pv.pv.split(/\s+/).slice(0,4).join(' ');
      }
    }
    const text=(pv.index===1?'⭐':'📌')+' '+scoreStr+(pvPreview?' '+pvPreview:'');
    hintParts.push(text);
    _multiPVDisplayCache[pv.index]={sig:sig,text:text};
  }
  // v1.0.5 Rev56: if no line changed, skip the DOM write entirely.
  // _hintBarInfo / _aiBarInfo assignment + _updateAIThinkDisplay() would
  // rebuild innerHTML even though the content is byte-identical.
  if(!cacheDirty){
    // All lines identical to last update — nothing to do.
    return;
  }
  if(isHintLoading)_hintBarInfo=hintParts.join(' | ');
  _updateAIThinkDisplay();
}

// v1.0.5 Rev56: Clear the MultiPV display cache when a new search starts
// (called from onBestMove where _multiPVLines=[] is already reset).
// Without this, the cache would retain stale signatures from the previous
// search, causing the first progress tick of the new search to be skipped
// (false cache hit).
function _clearMultiPVDisplayCache(){
  _multiPVDisplayCache = {};
  // v1.2.4 round-112 (F-05b): the index signature must be reset as well, so
  //   the next render is treated as a changed line set (dirty refresh).
  _multiPVDisplayIndexSig = '';
}

// Store the last engine variation (PV) for move records
let _lastEngineVariation=null;

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setLastEngineVariation(v){_lastEngineVariation=v;}
// Store the ponder move from engine's bestmove output
let _lastPonderMoveFromEngine=null;
// Ponder move in SAN notation for display (opponent's predicted reply)
let _ponderMoveSAN='';
// Ponder session generation counter
// Incremented whenever ponder state is invalidated (cleared) or a new ponder starts.
// Root cause of stale ponder bug: after clearing ponder state and starting a new ponder,
// _pendingPonderMoveUCI is set, which allows old onPonderProgress() callbacks to pass
// the staleness guard. The old callback then sets _ponderMoveSAN from the NEW
// _pendingPonderMoveUCI (correct) but sets _ponderBarInfo with OLD depth/nodes data,
// creating a mix of new and stale data. Fix: track a generation counter.
let _ponderGen=0;       // Incremented on every ponder state change
let _ponderStartGen=-1; // The _ponderGen value when the current ponder session started
let _ponderRequestId=-1; // round-158 (N31/N32): the _aiMoveRequestId when this ponder search started
// Deferred variation processing — onBestMove() saves state here,
// onMultiPVResult() processes variations with the CURRENT PV data.
// ROOT CAUSE: onBestMove() is called BEFORE onMultiPVResult(), so
// _lastEngineVariation and _multiPVResult contain STALE data from the
// previous search. This caused UCI leaks and wrong move numbering.
let _pendingBestMoveInfo=null;
// v1.2.3 round-44 (G4): tracked id of the 2s _pendingBestMoveInfo self-clearing
//   timer so it can be cancelled on processing / teardown (was anonymous).
let _pbmiTimerId=null;

// Receive UCI_Elo sync from Java when AI level changes.
// Updates engineSettingsData so the config panel always matches reality.
// Render after difficulty change
function onGameDifficultyChanged(limitStrength,elo){
  // v1.2.4 round-154 (B14/N33): the Java receipt confirms the selection even on a cold
  //   start, where engineSettingsData is still null. Clearing AFTER the early return left
  //   the pending level pinned for the whole game, so a later custom Elo was ignored.
  if(typeof setPendingDifficultyLevel==='function')setPendingDifficultyLevel(null);
  // v1.2.4 round-162 (D): a Java receipt carrying a valid pair proves the strength is known.
  if(!(typeof limitStrength==='boolean'&&typeof elo==='number'&&Number.isFinite(elo)&&elo>0))return;
  // v1.2.4 round-167 (K25): only a fully read settings object may be updated — an empty {}
  //   here made the panel look loaded/writable while native settings were still unread.
  _rememberVerifiedStrength(limitStrength,elo);
  if(engineSettingsData){engineSettingsData.limitStrength=limitStrength;engineSettingsData.elo=Math.round(elo);}
  // If config panel is open, refresh its display
  if(document.querySelector('.dov[role="dialog"]'))renderEngineConfigAndUpdate();
  // Re-render toolbar to reflect updated difficulty level immediately
  render();
}

function onEngineError(msg){
  // R-20: native code sends a machine code only. Unknown or legacy free-form
  // input is deliberately collapsed to the generic error instead of being
  // rendered (and potentially disclosing paths or engine diagnostics).
  const _knownEngineErrorCodes=new Set([
    'engine_init_failed','engine_start_failed','engine_restart_failed',
    'engine_busy','engine_not_ready','shutdown_in_progress',
    'engine_file_missing','engine_init_timeout','engine_init_interrupted',
    'engine_recovery_failed'
  ]);
  const _errorCode=(typeof msg==='string'&&_knownEngineErrorCodes.has(msg))?msg:'engine_error';
  const _errorText=T(_errorCode);
  console.error('Engine error:',_errorCode);
  // CRITICAL FIX: Mark engine as NOT ready — prevents JS from continuously
  // calling AndroidBridge methods on a dead engine process, which would
  // trigger infinite "Engine not ready" error loops from the Java side.
  _engineReady=false;
  // Reflect the localized, finite message in the persistent notification bar.
  try{_updateEngineNotification(T('engine_error')+': '+_errorText);}
  catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // v1.0.8 PHASE 22: Reset animation flag to prevent permanent UI freeze.
  // If an engine error occurs DURING an animation, render() and sqClick()
  // would block forever since animationInProgress is only cleared by
  // successful animation completion (_finishAnim in animateMove).
  // (v1.0.8: _landingAnimActive/_landingAnimTimer removed — now WAAPI overlay.)
  animationInProgress=false;
  // Cancel safety timeout — engine responded (with error)
  if(_aiSafetyTimerId){clearTimeout(_aiSafetyTimerId);_aiSafetyTimerId=null;}
  isAIThinking=false;_aiBarInfo='';_aiRetryCount=0;
  isHintLoading=false;_hintBarInfo='';
  // FIX: Clear stale ponder state on engine error — prevents 🔮 ponder info
  // from persisting indefinitely after engine crash (the display guard in
  // _updateAIThinkDisplay checks !isAIThinking && !isHintLoading which are
  // both true after error cleanup, so stale ponder data would still render)
  _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
  // FIX: Reset eval loading state so UI doesn't permanently show "分析中"
  _evalLoading=false;_sfEvalReady=false;
  // v1.2.3 round-58b: also disarm the manual-eval watchdog — otherwise it
  //   fires up to 45s later, and its true-silence auto-retry would dispatch
  //   a search against an engine that just errored (and poison the
  //   in-flight dedup signal in the meantime).
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  // v1.2.4 round-162 (G): show the localized ERROR text as the loading terminal state
  // (never "engine ready"), then fade out ~700 ms later. onEngineReady cancels the timer.
  try{_updateLoadingStatus(_errorText,_loadingPct);}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  if(typeof window!=='undefined'){
    if(window._loadingErrorHideTimer){clearTimeout(window._loadingErrorHideTimer);}
    window._loadingErrorHideTimer=setTimeout(function(){window._loadingErrorHideTimer=null;_hideLoadingOverlay();},700);
  }
  // v1.2.4 round-162 (G/D7): a missing engine file is a DETERMINISTIC terminal state:
  // no restart retry (it could never succeed — APK has no .so), AI entry points disabled,
  // persistent notice on the board.
  const _missingEngine=(_errorCode==='engine_file_missing');
  if(_missingEngine){
    // v1.2.4 round-163 (C3-3): a missing engine file is terminal — a previously queued
    //   JS restart timer must not fire afterwards and overwrite this state with a retry.
    try{
      if(typeof window!=='undefined'&&window._engineErrorRestartTimer){
        clearTimeout(window._engineErrorRestartTimer);
        window._engineErrorRestartTimer=null;
      }
    }catch(e){}
    try{if(typeof window!=='undefined')window._engineUnavailable=true;}catch(e){}
    try{if(typeof render==='function')render();}catch(e){}
  }
  if(showEngineConfig){renderEngineConfigAndUpdate();}
  // Clear loading fallback timers since engine responded (with error)
  if(_loadingFallbackTimerId){clearTimeout(_loadingFallbackTimerId);_loadingFallbackTimerId=null;}
  if(_emergencyFallbackTimerId){clearTimeout(_emergencyFallbackTimerId);_emergencyFallbackTimerId=null;}
  // FIX: Cancel in-flight review analyze-all to prevent hang
  // v1.0.4 Rev24: Do NOT clear _reviewAnalyzeAllActive here. If the engine
  // auto-recovers (Java recoverEngine → onEngineReady), the batch will resume.
  // The per-step safety timer (60s) covers the case where recovery fails.
  // The previous code set _reviewAnalyzeAllActive=false, silently dropping
  // the batch on any transient engine error.
  // v1.2.3 round-44 (T5): reset batch validation state so a late callback
  //   from the dead engine can no longer pass the onEngineEval batch checks
  //   (gen re-armed by _reviewAnalyzeGen++, dispatch record cleared).
  if(typeof _reviewAnalyzeGen!=='undefined')_reviewAnalyzeGen++;
  _evalRequestBatchGen=0;
  _batchLastDispatched=null;
  // v1.2.3 round-44 (G11): flush any batched cache writes (the batch resumes
  //   batch write mode on recovery via _requestBatchEval).
  _endBatchWriteMode();
  if(_reviewAnalyzeAllActive){
    // Reset the safety timer to give the engine time to recover
    if(typeof _reviewAnalyzeResetSafetyTimer==='function')_reviewAnalyzeResetSafetyTimer();
  }
  // P1 FIX: Auto-restart engine (max 2 retries) for mobile resilience
  // NOTE: Java-side recoverEngine() handles most restart cases with _restartLock.
  // This JS-side restart is a secondary safety net only. Don't over-retry here
  // because it conflicts with Java-side recovery and causes "Java exception" errors.
  // v1.2.3 round-44 (G5): sliding-window retry budget — stop the JS-side
  //   restart after 3 errors within 5 minutes (the old cumulative counter was
  //   reset by onEngineReady, so a crash-looping engine was restarted forever).
  if(!window._engineErrorTimestamps)window._engineErrorTimestamps=[];
  const _nowErr=Date.now();
  window._engineErrorTimestamps=window._engineErrorTimestamps.filter(function(ts){return _nowErr-ts<300000;});
  window._engineErrorTimestamps.push(_nowErr);
  const _engineRestartCount=window._engineErrorTimestamps.length;
  // v1.2.4 round-162 (G/D7): engine_file_missing is deterministic — skip the JS-side
  // restart retry block entirely (no toast, no restartEngine).
  if(_missingEngine){
    // leave _engineReady=false; render() above already greyed the AI entry points.
  }else if(_engineRestartCount<=3){
    showToast(T('engine_error_restart')+' ('+_engineRestartCount+'/3)...');
    // v1.0.7 PHASE 19 (bug fix): Track this timer so onEngineReady can cancel it.
    // Without this, if the engine auto-recovers (Java recoverEngine → onEngineReady)
    // before this 1500ms timer fires, the timer would call restartEngine() on an
    // already-recovered engine, causing a spurious restart and burning a retry budget.
    if(window._engineErrorRestartTimer){clearTimeout(window._engineErrorRestartTimer);}
    window._engineErrorRestartTimer=setTimeout(()=>{
      window._engineErrorRestartTimer=null;
      if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.restartEngine==='function'){
        try{AndroidBridge.restartEngine();}catch(e){
          console.error('JS restart failed (executor likely shutdown):',e);
          // Don't retry further — Java-side recovery will handle it
          // v1.2.3 round-44 (G5): exhaust the sliding-window budget to prevent
          //   further JS restart attempts.
          window._engineErrorTimestamps.push(_nowErr,_nowErr,_nowErr);
        }
      }
    },1500);
  }else{
    // v1.2.3 round-44 (G5): budget exhausted within the window — stop JS
    //   restarts and surface the unavailable hint instead of a raw error loop.
    // v1.2.3 round-57c: recovery has conclusively failed — an active batch
    //   parked on a dead engine would otherwise sit silent until the safety
    //   net grinds out 3 strikes. Terminate it NOW (its own clearer toast
    //   supersedes the generic hint, so skip the hint when terminating).
    if(typeof _reviewAnalyzeAllActive!=='undefined'&&_reviewAnalyzeAllActive
       &&typeof _terminateBatchAfterRepeatedFailures==='function'){
      try{_terminateBatchAfterRepeatedFailures('engine recovery exhausted');}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
    }else{
      showToast(T('engine_unavailable_hint'));
    }
  }
  _updateAllEvalDisplays();
  render();
}

// Request engine evaluation of current position
// In review mode: uses cache to avoid redundant engine calls, and debounces
// rapid navigation (only the latest step actually gets evaluated).
// v1.1.1 Phase 59 Task 59.6: This function is now USER-NAV ONLY. The batch
//   analyze-all path uses _requestBatchEval() (below) which is decoupled from
//   reviewStep and uses a separate generation counter so user navigation
//   doesn't invalidate in-flight batch callbacks. When batch is active,
//   user-nav eval requests are blocked (serve from cache or show "analyzing")
//   to avoid canceling the batch's in-flight engine call.
function requestEngineEval(){
  // v1.2.4 round-124 (B8-08): a pending setup start must not dispatch an evaluation
  //   from ANY entry — onEngineReady()'s delayed callback reaches here too, and the
  //   game only begins after the explicit time-control choice.
  if(typeof isSetupStartPending==='function'&&isSetupStartPending())return;
  // v1.2.3 round-58b: engine-restart window (JS _engineReady false between
  //   onEngineRestarting/onEngineError and onEngineReady). reviewGoTo no
  //   longer pre-sets the analyzing state, so without this the bar would show
  //   the PREVIOUS step's stale eval until onEngineReady re-requests. Mark the
  //   viewed step as pending instead; the eventual onEngineReady →
  //   requestEngineEval completes the real dispatch and clears this.
  if((!_engineReady||setupMode)){
    if(!_engineReady&&reviewMode&&typeof reviewStep!=='undefined'
       &&reviewStates&&reviewStep>=0&&reviewStep<reviewStates.length
       &&_reviewEvalCache.get(reviewStep)==null){
      _sfEvalReady=false;_evalLoading=true;
      // v1.2.4 round-87 (T-14, IN-06): mark the request as PENDING (not
      //   dispatched) so the heartbeat is still allowed to restart a wedged
      //   engine -- see the flag's declaration.
      _reviewEvalPending=true;
      _updateAllEvalDisplays();
    }
    return;
  }
  // CRITICAL FIX: In normal (non-review) mode, skip eval when AI is about to move.
  if(!reviewMode&&!gameOver&&gameState.currentTurn!==playerColor)return;
  // v1.0.4 ROUND-5 REV12: Check cache BEFORE _resetEvalState() to avoid
  // a brief "analyzing..." flash when returning from stats page to review.
  if(reviewMode&&reviewStates?.length>0&&reviewStep>=0&&reviewStep<reviewStates.length){
    const cachedEarly=_reviewEvalCache.get(reviewStep);
    if(cachedEarly!=null){
      _sfEval=cachedEarly.eval;_sfMateDistance=cachedEarly.mate!=null?cachedEarly.mate:0;_sfWdlW=cachedEarly.wdlW!=null?cachedEarly.wdlW:-1;_sfWdlD=cachedEarly.wdlD!=null?cachedEarly.wdlD:-1;_sfWdlL=cachedEarly.wdlL!=null?cachedEarly.wdlL:-1;_sfDepth=cachedEarly.depth!=null?cachedEarly.depth:0;_sfSeldepth=cachedEarly.seldepth!=null?cachedEarly.seldepth:0;_sfEvalReady=true;_evalLoading=false;
      _reviewEvalRequestedStep=reviewStep; // Mark as already evaluated
      if(_reviewEvalDebounceTimer){clearTimeout(_reviewEvalDebounceTimer);_reviewEvalDebounceTimer=null;}
      _evalRequestReviewMode=true; // mark mode for cross-mode rejection
      _evalStaleGen++; _evalRequestGen=_evalStaleGen; // invalidate any in-flight callback
      // v1.2.3 round-44 (T3): do NOT clear _evalRequestBatchGen while a batch
      //   is active. The batch-active check below runs AFTER this early return,
      //   so a user-nav cache hit mid-batch previously disarmed the batch's
      //   in-flight callback validation — the batch callback then leaked into
      //   the user-nav stale path (or was lost) and the batch stalled for 60s.
      if(!_reviewAnalyzeAllActive)_evalRequestBatchGen=0;
      _updateAllEvalDisplays();
      return;
    }
  }
  // v1.1.1 Phase 59 Task 59.6: If batch analyze-all is active, DON'T request a
  //   new eval for user-nav — it would cancel the batch's in-flight engine call
  //   (the engine processes evals serially; a new "stop+position+go" sequence
  //   aborts the current search). Instead, show "analyzing..." and let the
  //   batch evaluate this step in due course. The user can see batch progress
  //   via the toast.
  if(reviewMode&&_reviewAnalyzeAllActive){
    _evalLoading=true;_sfEvalReady=false;
    _evalRequestReviewMode=true;
    // v1.2.3 round-44 (T3): do NOT clear _evalRequestBatchGen here — this branch
    //   dispatches no request of its own, so clearing only disarmed the batch's
    //   IN-FLIGHT callback validation (T1) and stalled the batch for 60s.
    _updateAllEvalDisplays();
    return;
  }
  // v1.2.3 round-58b (root-cure of the single-tap "hang"): SAME-POSITION
  //   IN-FLIGHT DEDUP. If the engine is ALREADY searching this exact position
  //   (the previous tap's dispatch is still awaiting its callback — watchdog
  //   armed, gens and fen identity intact), do NOT dispatch again. A second
  //   engineEvalDeep would stopAndWait the HEALTHY search: its bestmove is
  //   swallowed by the Java stop latch (never reaches JS, never cached) and
  //   the restarted search begins again at depth 1. Before round-58b the
  //   review bar also hid all live progress for manual evals, so the user saw
  //   a frozen "分析中", tapped the same step again, and unknowingly killed
  //   and restarted the analysis — a self-reinforcing stall that looked
  //   exactly like a hang, and every restart threw away the completed work.
  //   Now the repeat tap simply re-asserts the analyzing UI and keeps
  //   waiting; the (now live-ticking) progress display shows the search is
  //   alive. Truthfulness of the in-flight signal: _evalSafetyTimerId is
  //   armed only between a manual dispatch and its callback/watchdog fire,
  //   and _evalLoading is cleared by every completion/error path.
  //   v1.2.4 round-94 (P1-33): ui.js reviewGoTo's cache-hit branch must
  //   NOT clear _evalLoading while another step's search is in flight —
  //   doing so let a second engineEvalDeep(fen3) through, aborting the
  //   healthy search and restarting it from depth 1.
  if(reviewMode&&_evalLoading&&_evalSafetyTimerId
     &&_evalLastDispatchedGen===_evalRequestGen
     &&typeof _evalLastDispatchedFen==='string'&&_evalLastDispatchedFen
     &&reviewStates&&reviewStep>=0&&reviewStep<reviewStates.length){
    let _curFen=null;
    try{_curFen=_sanitizeFenForEngine(generateFEN(reviewStates[reviewStep].state));}catch(e){_curFen=null;}
    if(_curFen!==null&&_curFen===_evalLastDispatchedFen){
      _sfEvalReady=false; // show the analyzing state, not a stale cached value
      _updateAllEvalDisplays();
      return;
    }
  }
  // P0 FIX: Reset eval state BEFORE capturing _evalRequestGen.
  _resetEvalState();
  // FIX: Stop any ongoing ponder before starting an eval search.
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isPondering==='function'&&AndroidBridge.isPondering()){
      if(typeof AndroidBridge.stopPonder==='function')AndroidBridge.stopPonder();
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
  _updateAIThinkDisplay(); // Immediately clear stale ponder from DOM
  _evalRequestGen=_evalStaleGen; // Fresh eval request — accept onEngineEval callbacks with this gen
  _evalRequestReviewMode=!!reviewMode; // v1.0.7 PHASE 19: capture mode for cross-mode rejection
  // v1.1.1 Phase 59 Task 59.6: Clear batch gen — this is a user-nav request
  _evalRequestBatchGen=0;
  if(reviewMode&&reviewStates?.length>0&&reviewStep>=0&&reviewStep<reviewStates.length){
    const _rs=reviewStates[reviewStep].state;
    const _termStatus=gameStatus(_rs);
    const _invalidateInFlight=function(){
      if(_reviewEvalDebounceTimer){clearTimeout(_reviewEvalDebounceTimer);_reviewEvalDebounceTimer=null;}
      _evalRequestReviewMode=true;
      _evalStaleGen++; _evalRequestGen=_evalStaleGen;
    };
    if(_termStatus==='checkmate'){
      const _isBlackTurn=_rs.currentTurn==='black';
      _sfEval=_isBlackTurn?99999:-99999;
      _sfMateDistance=0;_sfDepth=0;_sfSeldepth=0;
      // v1.2.4 round-153 (O12): the light refresh reads these globals while the full
      //   render reads the cache entry written below — keep both on the SAME step's WDL.
      _sfWdlW=_isBlackTurn?1000:0;_sfWdlD=0;_sfWdlL=_isBlackTurn?0:1000;
      _sfEvalReady=true;_evalLoading=false;
      _invalidateInFlight();
      // v1.2.1: 修复 WDL 反转 bug —— 此前 wdlW/wdlL 与 checkmate 方不一致。
      //   当 _isBlackTurn=true（黑被将杀，白胜）时 wdlW 应为 1000、wdlL 应为 0；
      //   与 onEngineEval 路径的 White-POV 翻转逻辑（line 2677）保持一致。
      _reviewEvalCache.set(reviewStep,_terminalReviewEvalEntry(
        _isBlackTurn?'1-0':'0-1',0,0,_isBlackTurn?1000:0,0,_isBlackTurn?0:1000,true));
      _updateAllEvalDisplays();
      return;
    }
    if(_termStatus==='draw_stalemate'||_termStatus==='draw_insufficient'||_termStatus==='draw_5fold'||_termStatus==='draw_75move'||_termStatus==='draw_50move'||_termStatus==='draw_repetition'){
      _sfEval=0;_sfMateDistance=0;_sfDepth=0;_sfSeldepth=0;
      // v1.2.4 round-153 (O12): _resetEvalState() left the WDL at -1, but the terminal
      //   entry cached below carries the draw's WDL — the light refresh must show it too.
      // v1.2.4 round-154 (B15): a draw is 0/1000/0, not 333/334/333 — the latter rendered
      //   as 33/33/33 on the WDL bar.
      _sfWdlW=0;_sfWdlD=1000;_sfWdlL=0;
      _sfEvalReady=true;_evalLoading=false;
      _invalidateInFlight();
      _reviewEvalCache.set(reviewStep,_terminalReviewEvalEntry('1/2-1/2',0,0,0,1000,0));
      _updateAllEvalDisplays();
      return;
    }
    const fen=_sanitizeFenForEngine(generateFEN(_rs));
    _evalForBlackTurn=_rs.currentTurn==='black';
    _reviewEvalRequestedStep=reviewStep;
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
      // User-nav path: 300ms debounce (rapid navigation only evaluates the final position)
      if(_reviewEvalDebounceTimer)clearTimeout(_reviewEvalDebounceTimer);
      _reviewEvalDebounceTimer=setTimeout(function(){
        _reviewEvalDebounceTimer=null;
        if(!reviewMode||reviewStep!==_reviewEvalRequestedStep)return; // stale
        _evalLoading=true;
        // v1.2.4 round-87 (T-14, IN-06): the request is dispatched now, so it
        //   is a RUNNING search and must keep blocking the heartbeat.
        _reviewEvalPending=false;
        _updateAllEvalDisplays();
        try{
          if(typeof AndroidBridge.engineEvalDeep==='function'){AndroidBridge.engineEvalDeep(fen);}
          else{AndroidBridge.engineEval(fen);}
          // v1.2.3 round-44 (G1): record the gen actually dispatched.
          _evalLastDispatchedGen=_evalRequestGen;
          // R195-02c: bind the manual live-depth snapshot at the real dispatch
          // point (not at debounce schedule time).
          _reviewLiveDepth={batch:false,gen:_evalRequestGen,step:_reviewEvalRequestedStep,depth:0,seldepth:0};
          // v1.2.3 round-52 (T5): record the dispatched position identity (fen)
          //   for onEngineEval's stale-callback check, and keep a small ring of
          //   recent review-mode dispatches so a superseded callback can still
          //   be cached under the step it belongs to.
          _evalLastDispatchedFen=fen;
          _evalRecentDispatches.push({fen:fen,step:_reviewEvalRequestedStep,states:reviewStates});
          if(_evalRecentDispatches.length>8)_evalRecentDispatches.shift();
          // v1.2.3 round-58b: a FRESH user-nav dispatch — reset the auto-retry
          //   budget (the auto-retry path in _armEvalSafetyTimer does not pass
          //   through here, so its budget stays spent until the user acts).
          _manualEvalAutoRetries=0;
        }catch(e){console.error("engineEvalDeep error:",e);_evalLoading=false;_updateAllEvalDisplays();}
        // v1.2.3 round-58b: shared watchdog — progress-aware (re-armed by
        //   every onEngineProgress tick) and auto-retrying on true silence.
        _armEvalSafetyTimer(true);
      },300);
    }else{
      // v1.2.4 round-87 (T-14, IN-06): the dispatch was SKIPPED (the bridge
      //   says the engine is not ready), yet _resetEvalState() had already
      //   latched _evalLoading=true. The flag then never cleared: the eval
      //   bar showed "analyzing" forever AND the 120s engine heartbeat (the
      //   condition includes `&&!_evalLoading`) was disabled -- so a wedged
      //   engine could never be restarted. This mirrors the normal-mode
      //   branch below (round-86 P0-25); the ready path is unchanged.
      _evalLoading=false;_sfEvalReady=false;_reviewEvalPending=false;
      _updateAllEvalDisplays();
    }
  }else{
    // v1.0.6: Sanitize the FEN before sending to the engine.
    const fen=_sanitizeFenForEngine(generateFEN(gameState));
    _evalForBlackTurn=gameState.currentTurn==='black';
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
      _evalLoading=true;
      _updateEvalDisplay();
      // v1.2.3 round-44 (G1): record the gen actually dispatched (normal-mode
      //   path — without this the G1 check would drop every normal-mode eval).
      //   v1.2.3 round-52 (T5): also record the dispatched fen — the gen
      //   record alone cannot reject a late previous-position callback once a
      //   newer request has been dispatched (both globals then hold the new
      //   gen); the fen identity can.
      try{AndroidBridge.engineEval(fen);_evalLastDispatchedGen=_evalRequestGen;_evalLastDispatchedFen=fen;}catch(e){console.error('engineEval error:',e);_evalLoading=false;_updateEvalDisplay();}
      // v1.2.3 round-58b: shared watchdog — progress-aware (a healthy slow
      //   search is never cut at 30s of elapsed time). No auto-retry in
      //   normal mode (the post-move eval re-fires on the next state change).
      _armEvalSafetyTimer(false);
    }else{
      // v1.2.4 round-86 (P0-25): the dispatch was SKIPPED (engine not ready
      //   or bridge method missing), yet _resetEvalState() had already
      //   latched _evalLoading=true. The flag then never cleared: the eval
      //   display showed "analyzing" forever AND the 120s engine heartbeat
      //   (ui.js: the heartbeat condition includes `&&!_evalLoading`) was
      //   disabled -- so a wedged engine could never be restarted.
      _evalLoading=false;_sfEvalReady=false;
      _updateEvalDisplay();
    }
  }
}

// v1.2.3 round-44 (G11): leave batch write mode and flush pending cache writes.
function _endBatchWriteMode(){
  _batchWriteMode=false;
  try{if(_reviewEvalCache&&typeof _reviewEvalCache._flushSync==='function')_reviewEvalCache._flushSync();}
  catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}

// v1.2.3 round-44 (T4): terminate the analyze-all batch after repeated dispatch
//   failures (engine dead and not recovering). Reuses the standard batch
//   cleanup path (active flag, safety timer, Java-side batch end-hook, batch
//   write mode) instead of ghost-looping forever: safety-net timeout → advance
//   → engine not ready → nothing scheduled → 60s later the net fires again …
function _terminateBatchAfterRepeatedFailures(reason){
  console.warn('[AIBridge] Analyze-all terminated after '+_batchConsecutiveFail+' consecutive failures ('+reason+')');
  if(typeof _reviewAnalyzeAllActive!=='undefined')_reviewAnalyzeAllActive=false;
  _reviewAnalyzeStep=-1;
  if(_reviewAnalyzeSafetyTimer){clearTimeout(_reviewAnalyzeSafetyTimer);_reviewAnalyzeSafetyTimer=null;}
  _batchConsecutiveFail=0;
  _evalRequestBatchGen=0;
  _batchLastDispatched=null;
  try{if(typeof _endEvalDeepBatchIfActive==='function')_endEvalDeepBatchIfActive();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  _endBatchWriteMode();
  try{if(typeof _updateReviewAnalyzeBtn==='function')_updateReviewAnalyzeBtn();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // round-97 (BUG-02): the termination path reset the batch flags but left
  //   window._pendingOpenStats / its safety timer / _evalLoading intact.
  //   openStatsPage() then kept answering "analyzing (k/N)" for up to 10 min
  //   AFTER the batch was already dead. Release all three here.
  if(typeof window!=='undefined'){
    window._pendingOpenStats=false;
    if(window._pendingOpenStatsTimer){clearTimeout(window._pendingOpenStatsTimer);window._pendingOpenStatsTimer=null;}
  }
  _evalLoading=false;
  // v1.2.4 round-150: a terminated batch used to drop a pending save silently — run it with
  //   the partial evals instead of leaving it for a later batch to fire under the old name.
  try{
    const _ps=(typeof _pendingPGNCacheSave!=='undefined')?_pendingPGNCacheSave:null;
    if(_ps&&typeof _triggerPendingPostBatchActions==='function'){
      if(typeof setPendingPGNCacheSave==='function')setPendingPGNCacheSave(null);
      _triggerPendingPostBatchActions(_ps,false);
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  try{if(typeof _updateAllEvalDisplays==='function')_updateAllEvalDisplays();}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  // v1.2.3 round-57c: clearer termination toast — progress is kept and a tap
  //   on Analyze All resumes from the breakpoint (bare 'engine_unavailable'
  //   left users thinking everything was lost).
  try{showToast(T('batch_terminated_hint'));}catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
}

// v1.1.1 Phase 59 Task 59.6: BATCH EVAL REQUEST (decoupled from reviewStep).
//   Sends an eval request for `_reviewAnalyzeStep` (the batch's own current
//   step), capturing `_reviewAnalyzeGen` so onEngineEval can identify the
//   callback as a batch callback (not user-nav). User navigation during the
//   batch does NOT invalidate this request — the engine's response is always
//   cached for `_reviewAnalyzeStep` and the batch advances.
//   This is the first-principles fix for "analyze-all sometimes doesn't
//   complete all evals": the old code conflated the batch's step with
//   reviewStep, so user-nav during batch either discarded the batch's
//   in-flight callback (stalling until the 60s safety timer) or hijacked
//   the batch's progress (re-evaluating already-cached steps).
//   @param {number} step — the review step to evaluate (0..moveRecords.length)
function _requestBatchEval(step){
  if(!_engineReady||setupMode)return;
  if(!reviewMode||!reviewStates||reviewStates.length===0)return;
  if(step<0||step>=reviewStates.length)return;
  // v1.2.3 round-44 (G11): enter batch write mode — cache set() calls during
  //   the batch only mark dirty; a single _flushSync() runs at batch end.
  _batchWriteMode=true;
  // Skip if already cached (shouldn't happen — _reviewAnalyzeAdvance skips
  // cached steps — but defensive)
  if(_reviewEvalCache.has(step)){
    // v1.2.3 round-57c: a cache-hit skip completes the step instantly —
    //   re-arm the crash-loop wall clock.
    _batchLastStepCompletedAt=performance.now();
    _markReviewBatchStepCompleted(step);
    // Advance to next step directly
    if(typeof _reviewAnalyzeAdvance==='function'){
      try{_reviewAnalyzeAdvance();}catch(e){console.error('Analyze-all advance (cached) failed:',e);}
    }
    return;
  }
  const _rs=reviewStates[step].state;
  // Terminal position fast-paths (mirrors requestEngineEval)
  const _termStatus=gameStatus(_rs);
  if(_termStatus==='checkmate'){
    const _isBlackTurn=_rs.currentTurn==='black';
    _reviewEvalCache.set(step,_terminalReviewEvalEntry(
      _isBlackTurn?'1-0':'0-1',0,0,_isBlackTurn?1000:0,0,_isBlackTurn?0:1000,true));
    _markReviewBatchStepCompleted(step);
    _batchLastStepCompletedAt=performance.now(); // v1.2.3 round-57c
    if(typeof _reviewAnalyzeAdvance==='function'){
      try{_reviewAnalyzeAdvance();}catch(e){console.error('Analyze-all advance (checkmate) failed:',e);}
    }
    return;
  }
  if(_termStatus==='draw_stalemate'||_termStatus==='draw_insufficient'||_termStatus==='draw_5fold'||_termStatus==='draw_75move'||_termStatus==='draw_50move'||_termStatus==='draw_repetition'){
    _reviewEvalCache.set(step,_terminalReviewEvalEntry('1/2-1/2',0,0,0,1000,0));
    _markReviewBatchStepCompleted(step);
    _batchLastStepCompletedAt=performance.now(); // v1.2.3 round-57c
    if(typeof _reviewAnalyzeAdvance==='function'){
      try{_reviewAnalyzeAdvance();}catch(e){console.error('Analyze-all advance (draw) failed:',e);}
    }
    return;
  }
  // Set up the batch eval request
  _reviewAnalyzeStep=step;
  _reviewAnalyzeGen++; // increment generation
  _evalRequestBatchGen=_reviewAnalyzeGen; // captured by onEngineEval
  _reviewLiveDepth={batch:true,gen:_evalRequestBatchGen,step:step,depth:0,seldepth:0};
  _evalRequestReviewMode=true; // we're in review mode
  _evalForBlackTurn=_rs.currentTurn==='black';
  _reviewEvalRequestedStep=step; // also set this so onEngineEval's stale-check doesn't discard before the batch check runs
  // Stop any ongoing ponder
  try{
    if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isPondering==='function'&&AndroidBridge.isPondering()){
      if(typeof AndroidBridge.stopPonder==='function')AndroidBridge.stopPonder();
    }
  }catch(e){console.warn('[AIBridge]',e?.message?e.message:e);}
  _ponderGen++;_ponderMoveSAN='';_ponderBarInfo='';_pendingPonderMoveUCI=null;
  // Clear any pending user-nav debounce timer
  if(_reviewEvalDebounceTimer){clearTimeout(_reviewEvalDebounceTimer);_reviewEvalDebounceTimer=null;}
  // Clear any pending eval safety timer (will set our own below)
  if(_evalSafetyTimerId){clearTimeout(_evalSafetyTimerId);_evalSafetyTimerId=null;}
  const fen=_sanitizeFenForEngine(generateFEN(_rs));
  if(typeof AndroidBridge!=='undefined'&&typeof AndroidBridge.isEngineReady==='function'&&AndroidBridge.isEngineReady()){
    try{
      if(typeof AndroidBridge.engineEvalDeep==='function'){AndroidBridge.engineEvalDeep(fen);}
      else{AndroidBridge.engineEval(fen);}
      // v1.2.3 round-44 (T1): record exactly what was dispatched so onEngineEval
      //   can reject late callbacks from a previous step (the gen-only check
      //   can't — the gen globals are re-armed by every dispatch).
      _batchLastDispatched={step:_reviewAnalyzeStep,gen:_evalRequestBatchGen,fen:fen,blackTurn:_evalForBlackTurn};
      // v1.2.3 round-44 (T4): successful dispatch — reset the failure counter.
      _batchConsecutiveFail=0;
    }catch(e){
      console.error('Batch engineEvalDeep error:',e);
      // v1.2.3 round-56 (A3): a synchronous dispatch throw previously bypassed
      //   the T4 3-strike terminator entirely — _batchConsecutiveFail was never
      //   incremented here, so a persistently throwing bridge spun the batch
      //   through every remaining step in 100ms cycles (or ghost-looped on the
      //   safety net) instead of failing loudly. Count the throw, and at 3
      //   consecutive failures terminate via the standard cleanup path (which
      //   also flushes batch write mode and resets the analyze button).
      _batchConsecutiveFail++;
      // v1.2.3 round-56 (A3): clear the STALE dispatch record. The throw above
      //   happened before this step's record was written, so _batchLastDispatched
      //   still describes the PREVIOUS step — a late callback arriving now could
      //   otherwise be claimed against it (T1 mis-claim). Null record → the T1
      //   check drops any late callback as stale.
      _batchLastDispatched=null;
      if(_batchConsecutiveFail>=3){
        _terminateBatchAfterRepeatedFailures('dispatch throw');
        return;
      }
      // On synchronous failure, advance to the next step (don't stall)
      if(typeof _reviewAnalyzeAdvance==='function'){
        // v1.2.3 round-66 (F-12): this delayed advance is the recovery path of
        //   the batch pipeline — the project's most hang-prone path (rounds
        //   57/57c/58/61). A silently swallowed retry failure destroys the
        //   diagnostic trail exactly when it is needed.
        // v1.2.3 round-67 (T5, Sonar S6582): optional chain — same semantics
        //   (_e?.message||_e === _e&&_e.message?_e.message:_e for every
        //   _e, incl. falsy throws and empty messages).
        setTimeout(function(){try{_reviewAnalyzeAdvance();}catch(_e){console.warn('[BATCH] delayed advance failed',_e?.message||_e);}},100);
      }
      return;
    }
    // Per-step safety timer (60s) — reset on each advance
    if(typeof _reviewAnalyzeResetSafetyTimer==='function'){
      _reviewAnalyzeResetSafetyTimer();
    }
  }else{
    // Engine not ready — DO NOT schedule an immediate retry. The previous
    //   logic called setTimeout(_reviewAnalyzeAdvance, 100) here, which
    //   re-entered _requestBatchEval → same not-ready branch → another
    //   100ms timer, spinning every 100ms for 60s+ doing nothing.
    //   The engine's onEngineReady callback (line 2440) already has logic
    //   to resume the batch when the engine becomes ready, so we just
    //   leave the batch paused and let that callback pick it up.
    // v1.2.3 round-30 (robustness): removed the spinning-retry timer.
    // v1.2.3 round-44 (T4): count the pause as a dispatch failure; at 3
    //   consecutive failures terminate the batch instead of ghost-looping on
    //   the 60s safety net (which also spammed a progress toast every 3 steps).
    _batchConsecutiveFail++;
    _batchLastDispatched=null; // nothing in flight — no callback may be claimed
    if(_batchConsecutiveFail>=3)_terminateBatchAfterRepeatedFailures('engine not ready');
  }
}

// Update eval display with Stockfish score
// During search (_evalLoading): shows depth/nodes/speed progress
// After search (_sfEvalReady): shows final eval with depth and WDL
let _lastProgressNodes=null;
let _lastProgressNps=null;
// P4: Build eval display innerHTML string — shared by main and review eval displays.
// Avoids duplicating WDL/progress/depth formatting logic in two places.
function _evalBarAriaLabel(e){
  if(!e)return '';
  const scorePart=(e.score&&e.score!=='--')?('; '+T('white_eval')+': '+e.score):'';
  return T('player_eval')+': '+(e.emoji||'')+' '+(e.desc||'')+scorePart;
}
function _setAriaLabel(el,text){
  if(el&&typeof el.setAttribute==='function'){try{el.setAttribute('aria-label',text);}catch(_e){}}
}
// Shared depth/seldepth/progress/WDL fragments for both main eval bar and review bar.
function _fmtEvalCompact(v,unit){
  if(v>=1000000)return (v/1000000).toFixed(1)+'M'+unit;
  if(v>=1000)return Math.round(v/1000)+'K'+unit;
  return String(v)+unit;
}
function _evalDepthHtml(dVal,sdVal){
  if(dVal<=0)return '';
  let sdHtml='';
  if(sdVal>dVal)sdHtml='<span style="font-size:.65rem;color:var(--muted);margin-left:2px">SD'+sdVal+'</span>';
  return '<span style="font-size:.65rem;color:var(--muted);margin-left:4px">D'+dVal+'</span>'+sdHtml;
}
function _evalProgressHtml(dVal,opts){
  if(opts.omitProgress===true)return '';
  if(!(_evalLoading||opts.progress) || dVal<=0)return '';
  const parts=[];
  if(_lastProgressNodes!=null)parts.push(_fmtEvalCompact(_lastProgressNodes,''));
  if(_lastProgressNps!=null)parts.push(_fmtEvalCompact(_lastProgressNps,'/s'));
  if(!parts.length)return '';
  return '<span style="font-size:.6rem;color:var(--muted);margin-left:3px">'+parts.join(' ')+'</span>';
}
function _evalWdlNums(opts){
  const wdlObj=(opts.wdl&&typeof opts.wdl==='object')?opts.wdl:null;
  const wW=wdlObj?wdlObj.w:_sfWdlW, wD=wdlObj?wdlObj.d:_sfWdlD, wL=wdlObj?wdlObj.l:_sfWdlL;
  if(!Number.isFinite(wW)||!Number.isFinite(wD)||!Number.isFinite(wL))return null;
  if(wW<0||wD<0||wL<0)return null;
  const total=wW+wD+wL;
  if(total<=0)return null;
  return {wW:wW,wD:wD,wL:wL,total:total};
}
function _evalWdlHtml(opts){
  if(opts.omitWdl===true)return '';
  const n=_evalWdlNums(opts);
  if(!n)return '';
  // WDL is player-perspective (win/draw/loss for the named player).
  const _blackP=(typeof playerColor!=='undefined'&&playerColor==='black');
  const wP=Math.round((_blackP?n.wL:n.wW)/n.total*100);
  const dP=Math.round(n.wD/n.total*100);
  const lP=Math.round((_blackP?n.wW:n.wL)/n.total*100);
  return '<span style="font-size:.65rem;color:var(--muted);margin-left:4px" title="'+_esc(T('wdl_player_hint'))+'">'+T('wdl_win_short')+wP+'%/'+T('wdl_draw_short')+dP+'%/'+T('wdl_loss_short')+lP+'%</span>';
}
function _evalBarExtrasHTML(opts){
  opts=opts||{};
  const dVal=(typeof opts.depth==='number'&&Number.isFinite(opts.depth))?Math.trunc(opts.depth):_sfDepth;
  const sdVal=(typeof opts.seldepth==='number'&&Number.isFinite(opts.seldepth))?Math.trunc(opts.seldepth):0;
  return {depthStr:_evalDepthHtml(dVal,sdVal),progressStr:_evalProgressHtml(dVal,opts),wdlStr:_evalWdlHtml(opts)};
}
function _reviewBatchLive(){
  return _reviewAnalyzeAllActive&&_evalRequestBatchGen>0;
}
function _reviewLiveStepActive(batchLive){
  if(batchLive)return _reviewAnalyzeStep===reviewStep;
  return _evalLoading&&_reviewEvalRequestedStep===reviewStep;
}
function _reviewCachedEntry(){
  return reviewMode&&_reviewEvalCache?_reviewEvalCache.peek(reviewStep):null;
}
function _reviewCachedWdl(ce){
  if(ce.kind==='terminal')return null;
  if(!Number.isFinite(ce.wdlW)||!Number.isFinite(ce.wdlD)||!Number.isFinite(ce.wdlL))return null;
  if(ce.wdlW<0||ce.wdlD<0||ce.wdlL<0)return null;
  return {w:ce.wdlW,d:ce.wdlD,l:ce.wdlL};
}
function _reviewFillCachedOpts(o,ce){
  if(ce.kind!=='terminal'){
    if(Number.isFinite(ce.depth)&&ce.depth>0)o.depth=Math.trunc(ce.depth);
    if(Number.isFinite(ce.seldepth)&&ce.seldepth>0)o.seldepth=Math.trunc(ce.seldepth);
  }
  const wdl=_reviewCachedWdl(ce);
  if(wdl){o.wdl=wdl;delete o.omitWdl;}
}
function _recordReviewLiveDepth(batchLive,manualInFlight){
  if(batchLive){
    _reviewLiveDepth={batch:true,gen:_evalRequestBatchGen,step:_reviewAnalyzeStep,depth:_sfDepth,seldepth:_sfSeldepth};
    return;
  }
  if(!manualInFlight||!reviewMode)return;
  // R195-02c: ignore progress from an older search while a new manual request
  // is still waiting in the 300ms debounce (request gen != dispatched gen).
  if(_evalRequestGen!==_evalLastDispatchedGen)return;
  _reviewLiveDepth={batch:false,gen:_evalRequestGen,step:_reviewEvalRequestedStep,depth:_sfDepth,seldepth:_sfSeldepth};
}
function _reviewLiveDepthForViewed(batchLive){
  const live=_reviewLiveDepth;
  if(live.batch!==batchLive||live.step!==reviewStep)return {depth:0,seldepth:0};
  if(batchLive&&live.gen!==_evalRequestBatchGen)return {depth:0,seldepth:0};
  if(!batchLive&&live.gen!==_evalRequestGen)return {depth:0,seldepth:0};
  return live;
}
function _reviewEvalBarExtraOpts(){
  const batchLive=_reviewBatchLive();
  const liveStep=_reviewLiveStepActive(batchLive);
  // R196-03: progress (and omitProgress) must follow the VIEWED step's live search,
  // never batchLive or a global _evalLoading from another step; cached steps keep
  // their own depth/seldepth/WDL via _reviewFillCachedOpts.
  const o={progress:liveStep,omitProgress:!liveStep,omitWdl:true,depth:0,seldepth:0};
  const ce=_reviewCachedEntry();
  if(ce)_reviewFillCachedOpts(o,ce);
  else if(liveStep){
    // R195-02: a live search for the viewed step contributes its own snapshot
    // (not navigation's cached _sfDepth/_sfSeldepth) during analyze-all and manual eval.
    const live=_reviewLiveDepthForViewed(batchLive);
    o.depth=live.depth;
    o.seldepth=live.seldepth;
  }
  return o;
}
function _reviewEvalBarParts(){
  const o=_reviewEvalBarExtraOpts();
  return _evalBarExtrasHTML(o);
}
function _buildEvalHTML(e,opts){
  opts=opts||{};
  let s='<span class="ev-e">'+e.emoji+'</span><span>'+e.desc+'</span><span style="color:var(--muted)">('+e.score+')</span>';
  if(opts.sf19){s+='<span style="font-size:.55rem;color:var(--accent);margin-left:4px;border:1px solid rgba(212,160,23,.3);padding:1px 4px;border-radius:3px;background:rgba(212,160,23,.08)">SF19</span>';}
  const parts=_evalBarExtrasHTML(opts);
  s+=parts.depthStr;
  s+=parts.progressStr;
  s+=parts.wdlStr;
  // v1.2.4 round-179 (B-02 / #8): escape gameResult on output.
  if(e.gameResult)s+='<span style="color:var(--muted)">'+_esc(e.gameResult)+'</span>';
  if(opts.delta)s+=opts.delta;
  return s;
}
// v1.2.4 round-116 (P2-27): progress ticks arrive several times per second and
//   each one rebuilt the eval bar / review bar / AI bar DOM. Writing innerHTML
//   with an identical string still tears down and re-creates the subtree (and
//   resets any CSS transition / text selection inside it), so the value is
//   compared first and the DOM is only touched when it actually changed.
function _setHtmlIfChanged(el,html){
  if(el.__r116Html===html)return false;
  el.__r116Html=html;
  el.innerHTML=html;
  return true;
}
function _setTextIfChanged(el,text){
  if(el.__r116Text===text)return false;
  el.__r116Text=text;
  el.textContent=text;
  return true;
}
function _updateEvalDisplay(){
  const el=document.getElementById('eval-disp');
  if(!el)return;
  // Make eval bar clickable to open engine config (when not in setup/gameOver)
  if(!setupMode&&!gameOver&&!reviewMode){
    el.style.cursor='pointer';
    el.title=T('click_engine_config');
    el.onclick=function(){openEngineConfig();};
  }else{
    el.style.cursor='default';
    el.onclick=null;
  }
  // When AI is thinking: eval bar shows "即将分析" — engine search info
  // (depth/nodes/speed) is displayed ONLY in the AI bar, not the eval bar
  if(isAIThinking){
    _setHtmlIfChanged(el,'<span class="ev-e">⏳</span><span>'+T('analyzing')+'</span>');
    _setAriaLabel(el,T('player_eval')+': '+T('analyzing'));
    return;
  }
  const e=formatEval();
  // P4 SIMPLIFY: Use shared helper for consistent eval display formatting
  _setHtmlIfChanged(el,_buildEvalHTML(e,{sf19:true}));
  _setAriaLabel(el,_evalBarAriaLabel(e));
}

// Update review mode eval display (lightweight DOM update, no full render)
// Uses formatEval() for consistent emoji/desc/score display, plus eval delta
function _updateReviewEvalUI(){
  if(!reviewMode)return;
  const el=document.getElementById('review-eval-bar');
  if(!el)return;
  const e=formatEval();
  let deltaStr='';
  if(reviewStep>0&&e.delta)deltaStr=' '+e.delta;
  const opts=_reviewEvalBarExtraOpts();
  opts.delta=deltaStr;
  _setHtmlIfChanged(el,_buildEvalHTML(e,opts));
  _setAriaLabel(el,_evalBarAriaLabel(e));
}
// v1.2.3 round-29 (PR52 S3358): extract the "mate-or-eval" selection so callers
//   don't write nested ternaries. Returns a numeric eval score (centipawns,
//   White-POV): mate>0 → +90000, mate<0 → -90000, no mate → fallback eval.
//   The ±90000 sentinel is reserved for internal mate classification and
//   trend-chart normalization; it is never displayed as an ordinary cp delta.
// v1.2.3 round-31 (PR52 CodeRabbit): treat mate===0 as "no active mate" and
//   return fallbackEval. The codebase stores mate:0 in several distinct
//   scenarios — (a) onEngineEval fallback when scoreMate is null/NaN,
//   (b) stale-cache / game-over cache entries, (c) the evalData builder at
//   line ~1628 which coerces null → 0 with `c.mate!=null?c.mate:0`. The
//   previous code's `if(mate==null)` only caught null/undefined and let
//   mate===0 fall through to `mate>0?90000:-90000`, which evaluated `0>0` as
//   false and returned -90000 — incorrectly marking every "no active mate"
//   position as a black-mating position. This matches stats.html's existing
//   truthy-check pattern `e.mate ? (e.mate>0?90000:-90000) : e.eval`.
function _evalOrMate(mate,fallbackEval){
  if(!mate)return fallbackEval;
  return mate>0?90000:-90000;
}
// v1.2.4 round-113: one evaluation view-model for the full review renderer,
// its lightweight DOM refresh, and every reviewed move row. Cache entries are
// passed as COMPLETE objects so mate metadata is never lost at a call boundary.
// Scores and numeric deltas are always White-POV; emoji/desc remain player-POV;
// moverImprovement is internal quality-classification data only.
function _reviewEvalKind(e){
  if(!e)return'unknown';
  if(e.kind==='terminal'||['1-0','0-1','1/2-1/2'].includes(e.result))return'terminal';
  if(e.kind==='mate'||(Number.isFinite(e.mate)&&Math.trunc(e.mate)!==0))return'mate';
  return'cp';
}
function _reviewEvalMateLabel(e){
  if(!e||!Number.isFinite(e.eval))return null;
  if(_reviewEvalKind(e)==='terminal'){
    // v1.2.4 round-154 (N14): only a board-confirmed mate is a mate label; a decisive
    //   result tag (resignation / timeout) is shown as the bare result text.
    if(e.result==='1-0')return e.mateConfirmed===true?'#+':'1-0';
    if(e.result==='0-1')return e.mateConfirmed===true?'#-':'0-1';
    return'½–½';
  }
  const md=Number.isFinite(e.mate)?Math.trunc(e.mate):0;
  if(md!==0)return (md>0?'#+':'#-')+Math.abs(md);
  // Legacy terminal entries are display-migrated without treating their
  // sentinel as centipawns. New writes always carry kind/result explicitly.
  if(Math.abs(e.eval)>=90000)return e.eval>0?'#+':'#-';
  return null;
}
// v1.2.4 round-158 (N16/N17): the imported Result tag is a game attribute, so the review shows
//   it beside the LAST move even when that move already carries an engine evaluation.
function _reviewImportedResultLabel(step){
  if(typeof moveRecords==='undefined'||!moveRecords||step!==moveRecords.length)return '';
  const _e=(typeof _reviewEvalCache!=='undefined'&&_reviewEvalCache&&_reviewEvalCache.peek)?_reviewEvalCache.peek(step):null;
  if(_e&&_reviewEvalKind(_e)==='terminal')return ''; // the score already shows the result
  const _r=(_e&&_e.gameResult)||(typeof window!=='undefined'&&window._importedGameResult);
  if(_r==='1/2-1/2')return '½–½';
  return (_r==='1-0'||_r==='0-1')?_r:'';
}
function _reviewEvalWhiteValue(e){
  if(!e||!Number.isFinite(e.eval))return null;
  const kind=_reviewEvalKind(e);
  if(kind==='terminal')return e.result==='1-0'?90000:e.result==='0-1'?-90000:0;
  if(kind==='mate')return e.mate>0?90000:-90000;
  return Math.trunc(e.eval);
}
function _buildReviewEvalViewModel(after,before,isMoverWhite){
  if(!after||!Number.isFinite(after.eval))return null;
  const evalCp=Math.trunc(after.eval);
  const mateLabel=_reviewEvalMateLabel(after);
  const whiteValue=_reviewEvalWhiteValue(after);
  const playerSign=(typeof playerColor!=='undefined'&&playerColor==='black')?-1:1;
  const playerEvalCp=playerSign*whiteValue;
  let score;
  if(mateLabel){score=mateLabel;}
  else{
    const raw=evalCp/100;
    score=Math.abs(evalCp)===0?'0.0':(raw>0?'+':'')+raw.toFixed(1);
  }
  const vm={
    evalCp:evalCp,playerEvalCp:playerEvalCp,score:score,
    emoji:posEmoji(playerEvalCp),desc:posDesc(playerEvalCp),
    deltaCp:null,moverImprovement:null,classificationDeltaCp:null,
    deltaText:'',deltaKind:'',mateGood:null
  };
  if(_reviewEvalKind(after)==='terminal'&&typeof evalPlayerEntryReport==='function'){
    const _tr=evalPlayerEntryReport(after,typeof playerColor!=='undefined'?playerColor:'white');
    if(_tr){vm.emoji=_tr.emoji;vm.desc=T(_tr.descKey);}
  }
  if(!before||!Number.isFinite(before.eval))return vm;
  const beforeCp=Math.trunc(before.eval);
  const beforeMate=_reviewEvalMateLabel(before);
  const beforeValue=_reviewEvalWhiteValue(before);
  // v1.2.4 round-120 (R120-23): a terminal DRAW (stalemate, dead position,
  //   agreement) yields the label '½–½', which is TRUTHY — so the mate branch
  //   below claimed "→将杀 / →Mate" (the red mate arrow) for a STALEMATE.
  //   Only a real mate may enter the mate branch; a draw terminal that did not
  //   come out of a mate is reported as a terminal result with no delta.
  const _afterIsDrawTerminal=(mateLabel==='½–½');
  // v1.2.4 round-154 (N14): a decisive result the board did not confirm as mate keeps its
  //   "1-0" / "0-1" score and never gets a mate arrow or a cp delta.
  const _afterIsUnconfirmedResult=(_reviewEvalKind(after)==='terminal'&&after.mateConfirmed!==true&&!_afterIsDrawTerminal);
  const _beforeIsMate=(beforeMate!==null&&beforeMate!=='½–½');
  if(_afterIsUnconfirmedResult){
    vm.deltaKind='terminal';
    vm.deltaText='';
    vm.mateGood=null;
    return vm;
  }
  if(_afterIsDrawTerminal&&!_beforeIsMate){
    vm.deltaKind='terminal';
    vm.deltaText='';
    vm.mateGood=null;
    return vm;
  }
  if(mateLabel||beforeMate){
    vm.deltaKind='mate';
    // No cp delta is manufactured across evaluation domains. For a genuine
    // mate→mate transition with the same winning side, retain the real UCI
    // move-distance improvement: #+3→#+1 is +2 for White, while #-3→#-1 is
    // -2 for White (and therefore +2 for a Black mover).
    const afterKind=_reviewEvalKind(after),beforeKind=_reviewEvalKind(before);
    if(afterKind==='mate'&&beforeKind==='mate'){
      const a=Math.trunc(after.mate),b=Math.trunc(before.mate);
      if((a>0&&b>0)||(a<0&&b<0)){
        const whiteStepImprovement=a>0?Math.abs(b)-Math.abs(a):Math.abs(a)-Math.abs(b);
        vm.mateStepDelta=whiteStepImprovement;
        vm.moverImprovement=isMoverWhite?whiteStepImprovement:-whiteStepImprovement;
        vm.mateGood=whiteStepImprovement===0?null:playerSign*whiteStepImprovement>0;
      }else{
        const whiteOutcomeImprovement=a>0?1:-1;
        vm.mateGood=playerSign*whiteOutcomeImprovement>0;
      }
    }else{
      const internal=whiteValue-beforeValue;
      // v1.2.4 round-123 (R123-23): internal===0 → 同一方的终局与将杀是同一个分值
      //   （白方 #+1 → 终局 1-0，两边都是 90000）：变化量为零时保持中性色，不能按
      //   「没变好」染红（完成将杀会被显示成「局势恶化」）。非零变化沿用玩家视角配色。
      vm.mateGood=internal===0?null:(playerSign*internal>0);
    }
    if(mateLabel&&!beforeMate)vm.deltaText=T('checkmate_arrow');
    else if(!mateLabel&&beforeMate)vm.deltaText=T('escape_mate');
    else vm.deltaText='('+beforeMate+'→'+mateLabel+')';
    return vm;
  }
  // Integer-centipawn arithmetic prevents floating-point residue and -0.00.
  const delta=evalCp-beforeCp;
  const abs=(Math.abs(delta)/100).toFixed(2);
  vm.deltaKind='cp';
  vm.deltaCp=delta;
  vm.classificationDeltaCp=delta;
  vm.moverImprovement=isMoverWhite?delta:-delta;
  vm.deltaText='('+(delta>0?'+':delta<0?'−':'')+abs+')';
  return vm;
}
function _formatReviewEvalDelta(vm,fontSize){
  if(!vm||!vm.deltaText)return '';
  const fs=fontSize?'font-size:'+fontSize+';':'';
  const playerSign=(typeof playerColor!=='undefined'&&playerColor==='black')?-1:1;
  let color='var(--muted)';
  if(vm.deltaKind==='cp'&&vm.deltaCp!==0){
    // Number semantics never flip. Colour alone reports whether the change
    // favours the player, preserving the established player-facing UX.
    color=playerSign*vm.deltaCp>0?'#27ae60':'#c0392b';
  }else if(vm.deltaKind==='mate'&&vm.mateGood!==null){
    color=vm.mateGood?'#27ae60':'#c0392b';
  }
  return '<span style="color:'+color+';'+fs+'">'+vm.deltaText+'</span>';
}
// Compatibility wrapper: new callers supply full cache entries, not bare cp.
function _formatEvalDelta(after,before,fontSize){
  return _formatReviewEvalDelta(_buildReviewEvalViewModel(after,before,true),fontSize);
}
function _resetEvalState(){_sfMateDistance=0;_sfWdlW=-1;_sfWdlD=-1;_sfWdlL=-1;_sfDepth=0;_sfSeldepth=0;_sfEvalReady=false;_evalLoading=true;_evalStaleGen++;_lastProgressNodes=null;_lastProgressNps=null;_ponderGen++;_ponderBarInfo='';_ponderMoveSAN='';_pendingPonderMoveUCI=null;_updateAIThinkDisplay();}
function _updateAllEvalDisplays(){_updateEvalDisplay();_updateReviewEvalUI();}

// Update AI thinking display (AI bar and hint area are INDEPENDENT)
// AI bar: shows search info when AI is thinking, shows 🔮 ponder info when pondering
// Hint area: only shows search info when hint is loading
// v1.2.4 round-85 review-2 (SonarCloud S3504+S2703, PR #64): `let` (was
//   `var`) — these three bars are assigned from ui.js/ui-interactions.js/
//   game-logic.js cross-module. A top-level `let` binding IS shared across
//   the concatenated single-script bundle at runtime, and per-file static
//   analysis flags only bare ASSIGNMENTS to undeclared names (S2703), not
//   reads — so the pre-round-85 per-module `var` re-declarations are gone
//   (var triggered S3504) and cross-module WRITES that are new code route
//   through setHintBarInfo() below; older untouched assignment lines keep
//   resolving to these same bindings.
let _aiBarInfo='';

// v1.2.4 round-103 (T-13): cross-module write accessors for the PGN-import
//   rollback manifest. round-100 (T-32) drove snapshot+restore from ONE
//   manifest, but its setters used bare cross-module assignment - SonarJS
//   S2703 reads that per-file as an implicit global. round-85/93 established
//   "single let + accessor" for cross-module writes; the manifest now follows
//   it. NO duplicate let is introduced: the declaration stays in this module
//   and only the write is re-routed.
function setAiBarInfo(v){_aiBarInfo=v;}
let _hintBarInfo='';
let _ponderBarInfo='';
function setHintBarInfo(v){_hintBarInfo=v;}
let _pendingPonderMoveUCI=null; // Stored UCI ponder move awaiting first onPonderProgress for deferred SAN conversion
function _updateAIThinkDisplay(){
  // v1.0.4 Rev36: Engine search info now goes in #ai-search-info (line 2,
  // right-aligned) instead of inline in .tind on line 1. The .tind on line 1
  // now only shows the compact "思考中..." / "Thinking..." status.
  if(isAIThinking){
    _aiBarInfo=aiThinkInfo;
    // Update line 2: engine search real-time info (depth/seldepth/nodes/nps).
    // v1.0.4 Rev36: Don't show the "thinking" placeholder on line 2 — line 1's
    // .tind already shows it. Only show actual search data (contains ":" which
    // the placeholder doesn't). This avoids redundant duplicate display.
    const searchEl=document.getElementById('ai-search-info');
    if(searchEl){
      const isPlaceholder=(!_aiBarInfo||_aiBarInfo===T('thinking')||_aiBarInfo===T('analyzing')||_aiBarInfo===T('analyzing_ellipsis'));
      _setTextIfChanged(searchEl,isPlaceholder?'':(_aiBarInfo||''));
    }
  }else{
    // Clear search info when not thinking
    const searchEl=document.getElementById('ai-search-info');
    if(searchEl)_setTextIfChanged(searchEl,'');
  }
  // v1.2.3 round-41: when MultiPV lines are active, the hint bar's ⭐/📌
  //   line text is rendered from _multiPVLines in the same tick — do not
  //   overwrite it here with the raw aiThinkInfo search string.
  if(isHintLoading&&!(_cachedMultiPV>1&&_multiPVLines.length>0)){
    _hintBarInfo=aiThinkInfo;
    const el=document.getElementById('hint-search-info');
    if(el){_setTextIfChanged(el,_hintBarInfo||T('thinking'));el.style.display='block';}
  }
  // Update ponder info in AI bar (line 3) — always stable small font right-aligned
  // Only display ponder info when BOTH ponder move (SAN) and ponder bar info exist.
  // When no ponder info, show nothing (not even the 🔮 icon).
  const ponderEl=document.getElementById('ai-ponder-info');
  if(ponderEl){
    if(!isAIThinking&&!isHintLoading&&!hintText&&_ponderMoveSAN&&_ponderBarInfo&&!gameOver&&!setupMode&&!reviewMode){
      _setTextIfChanged(ponderEl,'🔮 '+_ponderMoveSAN+' '+_ponderBarInfo);
    }else{
      _setTextIfChanged(ponderEl,'');
    }
  }
}


// ---- Exports ----
// v1.2.1 round-9: Removed 9 names that are NOT defined in this file's scope
// (they live in ui.js): formatEval, playSound, handleBackPress, scanEngines,
// copyFEN, copyReviewFEN, importFEN, _startEngineHeartbeat,
// _cleanupEventListeners. In source-module mode the previous list would
// throw SyntaxError; in bundled mode build-chess.py strips the whole
// `export {...}` line via regex, so there was no production impact, but
// the list was misleading. Verified each removal by grep — none of these
// symbols are declared in ai-bridge.js.
export {_applyToggleAutoConfig,showToast,onPGNExportStarted,onSettingsExportStarted,onSettingsImportReadStarted,onSettingsImportReadFailed,_bridgeCall,_showLoadingOverlay,_updateLoadingStatus,_hideLoadingOverlay,_attemptEngineInit,onInitProgress,onEngineReady,onBestMove,onHintMove,onEngineProgress,onPonderProgress,onEngineEval,onEngineInfo,onEngineSwitched,onSettingsImported,onSettingsExported,onSettingsExportCancelled,onImportCancelled,onPGNExported,onStatsHTMLExported,onFilePickerError,onStatsRequestReview,onGameDifficultyChanged,onEngineError,onMultiPVProgress,onMultiPVResult,copyMoveHistory,copyReviewPGN,exportPGNToFile,openStatsPage,renderEngineConfig,renderEngineConfigAndUpdate,openEngineConfig,closeEngineConfig,switchEngine,importExternalEngine,restartCurrentEngine,setConfigThreads,setConfigHash,setConfigMultiPV,setConfigMoveOverhead,togglePonder,toggleShowWDL,setConfigSkillLevel,toggleLimitElo,setConfigElo,toggleAutoConfig,exportEngineSettings,importEngineSettings,requestEngineEval,_requestBatchEval,_showPGNExportAnnotationDialog,_pgnExportDialogActive,_pgnExportDialogDismiss,_updateEvalDisplay,_updateReviewEvalUI,_resetEvalState,_updateAllEvalDisplays,_formatVariationGroups,_commentHasText,
// v1.2.3 round-18: added generateFEN/uciToCoords/_esc — defined in this
//   module and previously (incorrectly) exported from game-logic.js.
generateFEN,uciToCoords,_esc};
