"use strict";
const IMPORT_KEY = "mayuan_import_v1";
const BANK_KEY = "quiz_selected_bank_20261224";
const UI_PREFS_KEY = "quiz_ui_prefs_v1";
const $ = (id) => document.getElementById(id);
const modeNames = {sequence: "顺序练习", random: "随机练习", wrong: "错题本", starred: "我的收藏"};
const banks = {
  coa: {file: "./coa-questions.json", name: "计组期末", title: "计算机组成原理 · 期末选择与判断", source: "腾讯文档背题汇总：58 道单选 + 31 道判断（原95题去重），保留原题号、选项顺序及文档标答；勘误见答题反馈。"},
  network: {
    file: "./network-questions.json",
    name: "互联原题",
    title: "网络互联 · 学习通",
    source: "学习通理论作业 39 题，按平台答案计分。配图已转成文字，题目有歧义时请看解析。",
  },
  mock: {
    file: "./network-mock.json",
    name: "互联模拟",
    title: "网络互联 · 考前模拟",
    source: "根据课件与实验编写。按试卷筛选 A、B 或 C 卷，每卷 10 道单选、5 道多选。多选须全部选对。",
  },
  cloud: {
    file: "./cloud-questions.json",
    name: "云计算",
    title: "云计算选择题",
    source: "题目来自《学习通选择题》。参考答案根据课程资料和作答反馈整理。",
  },
  mayuan: {
    file: "./questions.json",
    name: "马原",
    title: "马原历年选择题",
    source: "题目摘自历年试卷，答案为整理后的参考答案。请以任课教师给出的答案为准。",
  },
  imported: {name: "我的题库", title: "我的题库", source: ""},
};
let questions = [], byId = new Map(), state, storageKey = "", activeBank = "coa";
let importedBank;
let uiPrefs = {theme: null, instantSingle: false};
let restartConfirmTimer = null;

function freshState() {
  return {mode:"sequence",year:"all",type:"all",search:"",index:0,order:[],round:{},drafts:{},history:{},wrong:[],starred:[],modeProgress:{},randomOrder:[]};
}
function loadUiPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_PREFS_KEY));
    if (raw && typeof raw === "object") {
      if (raw.theme === "dark" || raw.theme === "light") uiPrefs.theme = raw.theme;
      if (typeof raw.instantSingle === "boolean") uiPrefs.instantSingle = raw.instantSingle;
    }
  } catch {}
}
function saveUiPrefs() {
  try { localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs)); } catch {}
}
function resolveTheme() {
  if (uiPrefs.theme === "dark" || uiPrefs.theme === "light") return uiPrefs.theme;
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = $("themeColorMeta");
  if (meta) meta.setAttribute("content", theme === "dark" ? "#151412" : "#f4f1ea");
  const btn = $("themeBtn");
  if (btn) btn.setAttribute("aria-label", theme === "dark" ? "切换到浅色纸面" : "切换到深色护眼模式");
}
function notice(message, error = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
  $("notice").hidden = !message;
}
function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { $("saveStatus").textContent = "存储空间不足，本次进度暂未保存"; notice("浏览器无法保存进度。可以继续练习，请勿关闭页面。",true); }
}
function validateBank(data) {
  const list = Array.isArray(data) ? data : data?.questions;
  if (!Array.isArray(list) || !list.length || list.length > 10000) throw new Error("题库应包含 1–10000 道题目。");
  const ids = new Set();
  return list.map((q, i) => {
    const prefix = "第 " + (i+1) + " 题：";
    if (!q || typeof q !== "object" || !["single","multiple"].includes(q.type)) throw new Error(prefix+"题型须为 single 或 multiple。");
    if (!Number.isSafeInteger(q.id) || q.id <= 0 || ids.has(q.id)) throw new Error(prefix+"id 须为不重复的正整数。");
    ids.add(q.id);
    if (typeof q.question !== "string" || !q.question.trim()) throw new Error(prefix+"缺少题干。");
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8) throw new Error(prefix+"选项数量应为 2–8。");
    const keys = q.options.map(o => o?.key);
    if (new Set(keys).size !== keys.length || q.options.some(o => !/^[A-H]$/.test(o?.key) || typeof o.text !== "string" || !o.text.trim())) throw new Error(prefix+"选项须包含唯一的 A–H 标识和文字。");
    if (!Array.isArray(q.answer) || new Set(q.answer).size !== q.answer.length || q.answer.some(k => !keys.includes(k))) throw new Error(prefix+"答案必须对应现有选项。");
    const ungraded = q.answerStatus === "ungraded";
    if (ungraded ? q.answer.length !== 0 : (q.type === "single" ? q.answer.length !== 1 : q.answer.length < 2)) {
      throw new Error(prefix+"答案数量与题型不符。");
    }
    const result = {id:q.id,type:q.type,question:q.question,options:q.options.map(o=>({key:o.key,text:o.text})),answer:[...q.answer].sort()};
    for (const key of ["topic","year","source","explanation","note","answerSource","answerStatus","sourceHash"]) if(typeof q[key]==="string") result[key]=q[key];
    for (const key of ["number","page"]) if(Number.isSafeInteger(q[key]) && q[key]>0) result[key]=q[key];
    result.references = Array.isArray(q.references) ? q.references.filter(r=>r && typeof r.title==="string" && typeof r.url==="string" && /^https:\/\//.test(r.url)).map(r=>({title:r.title,url:r.url})) : [];
    return result;
  });
}
function fingerprint(bank) {
  let hash = 2166136261;
  const content = bank.map(q => [q.id, q.type, q.question, q.options.map(o => [o.key, o.text]), [...q.answer].sort()]);
  for (const ch of JSON.stringify(content)) hash = Math.imul(hash ^ ch.charCodeAt(0),16777619);
  return (hash>>>0).toString(16);
}
function shuffle(items) {
  const copy = [...items];
  for(let i=copy.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1)); [copy[i],copy[j]]=[copy[j],copy[i]];}
  return copy;
}
function groupFor(question) {
  return question.topic || question.year || "未分组";
}
function isCodeOption(text) {
  return /^(?:docker\s+[a-z]|FROM$|RUN$|CMD$|ENTRYPOINT$|COPY$|ADD$|WORKDIR$|EXPOSE$|-p\s+\d+|-v\s+\S+|--[a-z-]+|\w+\s+(?:inbound|outbound)\s+)/i.test(text.trim());
}
function matching() {
  const query = state.search.trim().toLocaleLowerCase();
  return questions.filter(q =>
    (state.year==="all" || groupFor(q)===state.year) &&
    (state.type==="all" || q.type===state.type) &&
    (!query || (q.question+" "+q.options.map(o=>o.text).join(" ")).toLocaleLowerCase().includes(query)) &&
    (state.mode!=="wrong" || state.wrong.includes(q.id)) &&
    (state.mode!=="starred" || state.starred.includes(q.id))
  );
}
function updateOrder(restart = false) {
  const currentId = current()?.id;
  const ids = matching().map(q => q.id);
  if (state.mode === "random") {
    if (restart || !state.randomOrder.length) state.randomOrder = shuffle(questions.map(q => q.id));
    const matches = new Set(ids);
    state.order = state.randomOrder.filter(id => matches.has(id));
  } else {
    state.order = ids;
  }
  state.index = restart ? 0 : Math.max(0, state.order.indexOf(currentId));
  save();
  render();
}
function newRound() {
  for (const id of state.order) {
    delete state.round[id];
    delete state.drafts[id];
  }
  updateOrder(true);
}
function readProgress(saved) {
  const round = {};
  const drafts = saved.drafts && typeof saved.drafts === "object" && !Array.isArray(saved.drafts) ? {...saved.drafts} : {};
  for (const [id, result] of Object.entries(saved.round || {})) {
    const q = byId.get(Number(id));
    if (q && Array.isArray(result?.selected) && result.selected.length && result.selected.every(key => q.options.some(option => option.key === key))) {
      if (result.correct === null && q.answer.length) drafts[id] = result.selected;
      else round[id] = {selected: result.selected, correct: q.answer.length ? equalAnswers(result.selected, q.answer) : null};
    }
  }
  return {round, drafts};
}
function migrateDedupProgress(prior, byId) {
  const keep = id => byId.has(Number(id));
  const filterMap = obj => Object.fromEntries(Object.entries(obj || {}).filter(([id])=>keep(id)));
  const order=prior.order.filter(keep);
  const priorIndex=Number.isInteger(prior.index)?Math.min(Math.max(0,prior.index),prior.order.length):0;
  return {...prior, order, index:Math.min(order.length,prior.order.slice(0,priorIndex).filter(keep).length),
    round:filterMap(prior.round), drafts:filterMap(prior.drafts), history:filterMap(prior.history),
    wrong:Array.isArray(prior.wrong)?prior.wrong.filter(keep):[],
    starred:Array.isArray(prior.starred)?prior.starred.filter(keep):[],
    randomOrder:Array.isArray(prior.randomOrder)?prior.randomOrder.filter(keep):[],
    modeProgress:Object.fromEntries(Object.entries(prior.modeProgress||{}).map(([mode,p])=>[mode,{round:filterMap(p?.round),drafts:filterMap(p?.drafts)}]))
  };
}
function syncBankControls() {
  $("bankSelect").querySelector('[value="imported"]').hidden = !importedBank;
  $("bankSelect").value = activeBank;
  document.querySelectorAll("[data-bank]").forEach(btn => {
    const isImported = btn.dataset.bank === "imported";
    if (isImported) btn.hidden = !importedBank;
    const isCurrent = btn.dataset.bank === activeBank;
    btn.classList.toggle("active", isCurrent);
    btn.setAttribute("aria-current", isCurrent ? "page" : "false");
  });
}
function activate(bank, bankId) {
  questions=bank; activeBank=bankId; byId=new Map(bank.map(q=>[q.id,q]));
  storageKey="mayuan_progress_v1_"+fingerprint(bank);
  let saved, migrated = false;
  try {
    let raw = localStorage.getItem(storageKey);
    // The corrected answer changes the built-in cloud bank's fingerprint.
    if (raw === null && bankId === "cloud" && storageKey === "mayuan_progress_v1_c5242458") {
      raw = localStorage.getItem("mayuan_progress_v1_712400a1");
      migrated = raw !== null;
    }
    if (raw === null && bankId === "coa" && storageKey === "mayuan_progress_v1_e73e23a0") {
      const prior=JSON.parse(localStorage.getItem("mayuan_progress_v1_bb72bc78"));
      if(prior && Array.isArray(prior.order)){
        raw=JSON.stringify(migrateDedupProgress(prior, byId));
        migrated=true;
      }
    }
    saved = JSON.parse(raw);
  } catch {}
  state=freshState();
  const validOrder = saved && Array.isArray(saved.order) &&
    saved.order.every(id=>byId.has(id)) && new Set(saved.order).size===saved.order.length;
  if(validOrder) {
    Object.assign(state, readProgress(saved));
    if (saved.history && typeof saved.history === "object" && !Array.isArray(saved.history)) state.history = saved.history;
    for(const key of ["wrong","starred"]) if(Array.isArray(saved[key])) state[key]=[...new Set(saved[key].filter(id=>byId.has(id)))];
    state.mode=Object.hasOwn(modeNames,saved.mode)?saved.mode:"sequence";
    state.type=["all","single","multiple"].includes(saved.type)?saved.type:"all";
    state.year=typeof saved.year==="string"?saved.year:"all";
    state.search=typeof saved.search==="string"?saved.search:"";
    state.order=saved.order;
    state.index=Number.isInteger(saved.index)?Math.max(0,Math.min(saved.index,state.order.length)):0;
    for (const mode of Object.keys(modeNames)) {
      if (mode !== state.mode && saved.modeProgress?.[mode]) state.modeProgress[mode] = readProgress(saved.modeProgress[mode]);
    }
    const randomOrder = new Set(Array.isArray(saved.randomOrder) ? saved.randomOrder : []);
    if (randomOrder.size === questions.length && questions.every(q => randomOrder.has(q.id))) {
      state.randomOrder = [...randomOrder];
    } else if (state.mode === "random") {
      const savedIds = new Set(state.order);
      state.randomOrder = [...state.order, ...shuffle(questions.map(q => q.id).filter(id => !savedIds.has(id)))];
    }
  }
  syncBankControls();
  $("exportBtn").disabled=false;
  document.title = banks[activeBank].title + " | 刷题簿";
  $("sourceNote").textContent = banks[activeBank].source;
  $("sourceNote").hidden = !banks[activeBank].source;
  $("searchInput").value=state.search;
  const groupValid = renderGroups();
  const types = new Set(questions.map(q => q.type));
  $("typeFilter").hidden = types.size === 1;
  if (types.size === 1) state.type = "all";
  resetRestartConfirm();
  if (!validOrder || !groupValid) updateOrder();
  else {
    if (migrated) save();
    render();
  }
}
function renderGroups() {
  const groups = new Map();
  for (const question of questions) {
    const group = groupFor(question);
    groups.set(group, (groups.get(group) || 0) + 1);
  }
  const label = activeBank === "coa" ? "题型" : activeBank === "mock" ? "试卷" : ["cloud","network"].includes(activeBank) ? "章节" : activeBank === "mayuan" ? "年份" : "分组";
  $("groupFilter").hidden = groups.size <= 1;
  $("yearSelectWrap").hidden = groups.size <= 1;
  $("yearSelect").hidden = groups.size <= 1;
  $("groupLabel").textContent = activeBank === "mayuan" ? "年份" : label;
  $("yearSelect").setAttribute("aria-label", label);
  $("yearSelect").replaceChildren();
  const yearList = $("yearList");
  yearList.replaceChildren();
  for (const [group, count] of [["all", questions.length], ...groups]) {
    const name = group === "all" ? "全部" : group;
    const selectName = group === "all" ? "全部" + label + " (" + count + ")" : group + " (" + count + ")";
    $("yearSelect").add(new Option(selectName, group));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "year-button";
    button.dataset.year = group;
    const title = document.createElement("span");
    const total = document.createElement("span");
    title.textContent = name;
    total.textContent = count;
    button.append(title, total);
    button.addEventListener("click", () => changeFilter("year", group));
    yearList.append(button);
  }
  if (state.year === "all" || groups.has(state.year)) return true;
  state.year = "all";
  return false;
}
function setMode(mode) {
  if (state.mode === mode) return;
  state.modeProgress[state.mode] = {round: state.round, drafts: state.drafts};
  Object.assign(state, state.modeProgress[mode] || {round: {}, drafts: {}});
  delete state.modeProgress[mode];
  state.mode = mode;
}
function changeFilter(key, value) {
  if (state[key] === value) return;
  if (key === "mode") setMode(value);
  else state[key] = value;
  if (key === "year" && activeBank === "mock") syncBankLink();
  resetRestartConfirm();
  updateOrder();
}
function current(){return state && byId.get(state.order[state.index]);}
function equalAnswers(a,b){return a.length===b.length && b.every(key => a.includes(key));}
function selectOption(key){
  const q=current(); if(!q || state.round[q.id] || !q.options.some(o=>o.key===key)) return;
  let selected=state.drafts[q.id]||[];
  selected=q.type==="single"?[key]:selected.includes(key)?selected.filter(k=>k!==key):[...selected,key].sort();
  state.drafts[q.id]=selected;
  if (q.type === "single" && uiPrefs.instantSingle) {
    submit();
    return;
  }
  save();
  renderQuestion();
  document.querySelector('[data-option="'+key+'"]')?.focus({preventScroll:true});
}
function submit(){
  const q=current(), selected=q && state.drafts[q.id];
  if(!q || state.round[q.id] || !selected?.length) return;
  const result={selected:[...selected],correct:q.answer.length ? equalAnswers(selected,q.answer) : null};
  state.round[q.id]=result;
  delete state.drafts[q.id];
  if (result.correct !== null) {
    const review = state.modeProgress.wrong;
    if (!result.correct && !state.wrong.includes(q.id) && review) {
      delete review.round[q.id];
      delete review.drafts[q.id];
    }
    state.history[q.id]=result;
    state.wrong=state.wrong.filter(id=>id!==q.id);
    if(!result.correct) state.wrong.push(q.id);
  }
  save();render();
  $("feedback").focus({preventScroll: true});
  $("feedback").scrollIntoView({block: "nearest"});
}
function go(index){
  state.index=Math.max(0,Math.min(index,state.order.length));save();render();
  if(current()) $("questionText").focus({preventScroll: true});
  else $("emptyTitle").focus({preventScroll: true});
}
function toggleStar() {
  const q = current();
  if (!q) return;
  state.starred = state.starred.includes(q.id)
    ? state.starred.filter(id => id !== q.id)
    : [...state.starred, q.id];
  save();
  render();
}
function resetRestartConfirm() {
  if (restartConfirmTimer) {
    clearTimeout(restartConfirmTimer);
    restartConfirmTimer = null;
  }
  const btn = $("restartBtn");
  if (btn) {
    btn.classList.remove("confirming");
    btn.textContent = "再练本组";
  }
}
function updateMobileFilterBadge() {
  const activeCount = (state.year !== "all" ? 1 : 0) + (state.type !== "all" ? 1 : 0) + (uiPrefs.instantSingle ? 1 : 0);
  $("filterToggleLabel").textContent = activeCount ? "筛选 (" + activeCount + ")" : "筛选";
  $("clearSearchBtn").hidden = !state.search;
}
function render(){
  $("modeTitle").textContent = modeNames[state.mode];
  document.querySelectorAll("[data-mode]").forEach(b=>{b.classList.toggle("active",b.dataset.mode===state.mode);b.setAttribute("aria-pressed",String(b.dataset.mode===state.mode));});
  document.querySelectorAll("[data-type]").forEach(b=>{b.classList.toggle("active",b.dataset.type===state.type);b.setAttribute("aria-pressed",String(b.dataset.type===state.type));});
  for (const button of $("yearList").children) {
    const active = button.dataset.year === state.year;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  $("yearSelect").value=state.year;
  $("wrongCount").textContent=state.wrong.length;
  $("starCount").textContent=state.starred.length;
  $("restartBtn").disabled=!state.order.length;
  updateMobileFilterBadge();
  renderSheet();
  renderQuestion();
}
function renderSheet(){
  const total=state.order.length;
  const results=state.order.map(id=>state.round[id]).filter(Boolean);
  const done=results.length, scored=results.filter(result=>result.correct!==null).length;
  const correct=results.filter(result=>result.correct===true).length;
  const wrong=scored - correct;
  $("completionText").textContent=total ? "已完成 "+done+" / "+total+" 题" : "暂无题目";
  $("mobileSheetBadge").textContent=total ? done+"/"+total : "";
  $("progressBar").style.width = (total ? done / total * 100 : 0) + "%";
  $("sheetProgress").setAttribute("aria-valuemax", total || 1);
  $("sheetProgress").setAttribute("aria-valuenow", done);
  $("sessionSummary").hidden = !scored;
  $("sessionSummary").textContent = scored ? "答对 " + correct + " · 待巩固 " + wrong + " · 正确率 " + Math.round(correct/scored*100) + "%" : "";
  $("ungradedLegend").hidden = scored === done;
  const starredSet = new Set(state.starred);
  const grid = $("questionGrid");
  const cells = document.createDocumentFragment();
  state.order.forEach((id,i)=>{
    const q=byId.get(id),result=state.round[id],b=document.createElement("button");
    const kind = result ? result.correct === null ? "ungraded" : result.correct ? "correct" : "wrong" : "";
    const status = { ungraded: "不计分", correct: "答对", wrong: "待巩固" }[kind] || "未答";
    b.type = "button";
    b.textContent=i+1;
    b.className=kind;
    if (starredSet.has(id)) b.classList.add("starred");
    b.setAttribute("aria-label","第 "+(i+1)+" 题，"+status+(starredSet.has(id)?"，已收藏":"")+"，"+groupFor(q));
    if (i === state.index) {
      b.classList.add("current");
      b.setAttribute("aria-current", "step");
    }
    b.addEventListener("click", () => {
      if ($("sheetDialog").open) $("sheetDialog").close();
      go(i);
    });
    cells.append(b);
  });
  grid.replaceChildren(cells);
  revealCurrentCell();
}
function revealCurrentCell() {
  const grid = $("questionGrid");
  const active = grid.children[state.index];
  if (active && grid.clientHeight) {
    const viewport = grid.getBoundingClientRect();
    const cell = active.getBoundingClientRect();
    if (cell.bottom > viewport.bottom) grid.scrollTop += cell.bottom - viewport.bottom + 4;
    else if (cell.top < viewport.top) grid.scrollTop += cell.top - viewport.top - 4;
  }
}
function openSheet() {
  if (!state?.order.length) return;
  const dialog = $("sheetDialog");
  dialog.append($("answerSheet"));
  dialog.showModal();
  revealCurrentCell();
}
function showEmpty(title, text, stats = null){
  $("quizPanel").hidden=true;
  $("emptyPanel").hidden=false;
  $("emptyTitle").textContent=title;
  $("emptyText").textContent=text;
  const statsEl = $("completionStats");
  statsEl.replaceChildren();
  if (stats && stats.scored > 0) {
    const accuracy = Math.round((stats.correct / stats.scored) * 100);
    const items = [
      {value: accuracy + "%", label: "本组正确率", cls: accuracy >= 80 ? "is-good" : accuracy < 60 ? "is-bad" : ""},
      {value: String(stats.correct), label: "答对题数", cls: "is-good"},
      {value: String(stats.wrong), label: "待巩固", cls: stats.wrong > 0 ? "is-bad" : ""},
    ];
    for (const item of items) {
      const cell = document.createElement("div");
      cell.className = "stat-cell";
      const val = document.createElement("span");
      val.className = "stat-value" + (item.cls ? " " + item.cls : "");
      val.textContent = item.value;
      const lbl = document.createElement("span");
      lbl.className = "stat-label";
      lbl.textContent = item.label;
      cell.append(val, lbl);
      statsEl.append(cell);
    }
    statsEl.hidden = false;
  } else {
    statsEl.hidden = true;
  }
  const showWrongBtn = Boolean(stats && stats.wrong > 0 && state.mode !== "wrong" && state.wrong.length > 0);
  $("emptyWrongBtn").hidden = !showWrongBtn;
  $("emptyAction").hidden = false;
  $("emptyAction").className = showWrongBtn ? "ghost-btn" : "ink-btn";
  $("emptySheetBtn").hidden = !state?.order.length;
  $("emptyAction").textContent = state?.order.length ? "重练本组" : "返回全部题目";
}
function formatChoiceLabel(q, keys) {
  if (activeBank === "coa" && q.topic === "判断题") {
    return keys.map(k => k === "A" ? "正确 (T)" : "错误 (F)").join("、");
  }
  return keys.join("、");
}
function renderQuestion(){
  const q=current();
  if(!q){
    if(!state.order.length){
      const empty=state.mode==="wrong"?"当前范围没有错题":state.mode==="starred"?"当前范围没有收藏":"没有匹配的题目";
      showEmpty(empty,state.mode==="wrong"?"做错的题会自动收进错题本，重新答对后移出。":state.mode==="starred"?"点击题目右上角的「收藏」可将易错题收入此处。":"试试调整章节、题型筛选或更换搜索词。");
    }else{
      const results=state.order.map(id=>state.round[id]).filter(Boolean);
      const done=results.length;
      const scored=results.filter(r=>r.correct!==null).length;
      const correct=results.filter(r=>r.correct===true).length;
      const wrong=scored - correct;
      showEmpty(
        done===state.order.length?"本组练习已完成":"已到达本组末尾",
        done===state.order.length?"可在答题卡逐题回看解析，或针对错题进行巩固。":"本组还有 "+(state.order.length-done)+" 道题未作答，可在答题卡中直接跳转。",
        {scored, correct, wrong}
      );
    }
    return;
  }
  $("quizPanel").hidden=false;$("emptyPanel").hidden=true;
  const result=state.round[q.id],selected=result?.selected||state.drafts[q.id]||[];
  const isJudge = activeBank==="coa" && q.topic==="判断题";
  const typeLabel = isJudge ? "判断题" : q.type==="multiple" ? "多选题" : "单选题";
  $("typeText").textContent=typeLabel;
  $("typeText").classList.toggle("is-multiple", q.type==="multiple");
  $("sourceText").textContent = activeBank==="coa"? "原文第 "+q.number+" 题" : q.topic || [q.year, q.number && "原卷第 "+q.number+" 题", q.page && "第 "+q.page+" 页"].filter(Boolean).join(" · ");
  $("sourceText").title=q.source||"";
  $("questionText").textContent=q.question;
  $("selectHint").hidden = Boolean(result) || q.type !== "multiple";
  const starred=state.starred.includes(q.id);
  $("starBtn").setAttribute("aria-pressed",String(starred));
  $("starBtn").setAttribute("aria-label",starred?"取消收藏本题":"收藏本题");
  $("starBtn").querySelector("span").textContent=starred?"已收藏":"收藏";
  $("optionsList").replaceChildren();
  for(const option of q.options){
    const b=document.createElement("button");b.type="button";b.className="option-button";b.dataset.option=option.key;
    b.disabled=Boolean(result);b.setAttribute("aria-pressed",String(selected.includes(option.key)));
    b.classList.toggle("selected",selected.includes(option.key));
    const correct=Boolean(result)&&q.answer.includes(option.key),wrong=result?.correct===false&&selected.includes(option.key)&&!correct;
    b.classList.toggle("is-correct",correct);b.classList.toggle("is-wrong",wrong);
    const key = document.createElement("span");
    const text = document.createElement(isCodeOption(option.text) ? "code" : "span");
    key.className = "option-key";
    key.textContent = isJudge ? (option.key==="A"?"T":"F") : option.key;
    text.className = "option-text";
    text.textContent = option.text;
    b.append(key, text);
    if(correct||wrong){
      const badge=document.createElement("span");
      badge.className="option-state";
      badge.textContent=correct?"正确答案":"你的选择";
      b.append(badge);
    }
    b.addEventListener("click",()=>selectOption(option.key));
    $("optionsList").append(b);
  }
  $("feedback").hidden=!result;
  if(result){
    $("feedback").classList.toggle("wrong",result.correct === false);
    $("feedback").classList.toggle("ungraded",result.correct === null);
    $("resultText").textContent=result.correct === null ? "本题不计分" : result.correct ? "回答正确" : "回答有误";
    $("answerText").textContent="你选 "+formatChoiceLabel(q, selected)+(q.answer.length ? " · 参考 "+formatChoiceLabel(q, q.answer) : "");
    $("explanationText").textContent=q.explanation||"";
    $("questionNote").textContent=q.note||"";
    $("questionNote").hidden=!q.note;
    $("answerSource").textContent=q.answerSource||"答案由导入题库提供";
    $("referenceLinks").replaceChildren();
    for(const ref of q.references){
      const a=document.createElement("a");
      a.textContent="核对资料："+ref.title;
      a.href=ref.url;
      a.target="_blank";
      a.rel="noopener noreferrer";
      $("referenceLinks").append(a);
    }
  }
  $("prevBtn").disabled=state.index===0;
  const pad = state.order.length >= 100 ? 3 : 2;
  $("progressText").textContent=String(state.index+1).padStart(pad,"0")+" / "+String(state.order.length).padStart(pad,"0");
  $("submitBtn").hidden=Boolean(result);
  $("submitBtn").disabled=!selected.length;
  $("nextBtn").hidden=!result;
  $("nextBtn").querySelector("span").textContent=state.index===state.order.length-1?"查看小结":"下一题";
}
async function loadBank(bankId){
  if (bankId === "imported") return importedBank;
  const response=await fetch(banks[bankId].file,{cache:"no-cache"});
  if(!response.ok)throw new Error("题库请求失败（"+response.status+"）");
  return validateBank(await response.json());
}
async function switchBank(bankId) {
  $("bankSelect").disabled = true;
  document.querySelectorAll("[data-bank]").forEach(btn => { btn.disabled = true; });
  try {
    const bank = await loadBank(bankId);
    activate(bank, bankId);
    try { localStorage.setItem(BANK_KEY, bankId); } catch {}
  } finally {
    $("bankSelect").value = activeBank;
    $("bankSelect").disabled = false;
    document.querySelectorAll("[data-bank]").forEach(btn => { btn.disabled = false; });
  }
}
function isBuiltIn(id) {
  return Object.hasOwn(banks, id) && Boolean(banks[id].file);
}
function syncBankLink() {
  const url = new URL(location.href);
  if (activeBank === "imported") url.searchParams.delete("bank");
  else url.searchParams.set("bank", activeBank);
  if (activeBank === "mock" && state.year !== "all") url.searchParams.set("paper", state.year[0]);
  else url.searchParams.delete("paper");
  history.replaceState(null, "", url);
}
async function boot(){
  loadUiPrefs();
  applyTheme(resolveTheme());
  $("instantToggle").checked = uiPrefs.instantSingle;
  try{
    let data;
    let savedBank;
    try {
      data = localStorage.getItem(IMPORT_KEY);
      savedBank = localStorage.getItem(BANK_KEY);
    } catch { notice("浏览器未开放本地存储，进度可能无法保存。",true); }
    if(data){
      try { importedBank = validateBank(JSON.parse(data)); }
      catch { notice("上次导入的题库无法读取。",true); }
    }
    const params = new URLSearchParams(location.search);
    const requested = params.get("bank");
    const bankId = isBuiltIn(requested) ? requested : isBuiltIn(savedBank) ? savedBank :
      savedBank === "imported" && importedBank ? "imported" : "coa";
    await switchBank(bankId);
    if (bankId === "mock" && params.has("paper")) {
      const paper = questions.find(q => q.topic[0] === params.get("paper"))?.topic;
      if (paper && paper !== state.year) changeFilter("year", paper);
    }
  }catch(error){showEmpty("题库暂时无法加载","请检查网络后重试，也可以通过右上角导入本地 JSON 题库。");$("emptyAction").textContent="重新加载";}
}

document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>{if(state)changeFilter("mode",b.dataset.mode);}));
document.querySelectorAll("[data-type]").forEach(b=>b.addEventListener("click",()=>{if(state)changeFilter("type",b.dataset.type);}));
document.querySelectorAll("[data-bank]").forEach(b=>b.addEventListener("click",async()=>{
  if (b.dataset.bank === activeBank) return;
  try { await switchBank(b.dataset.bank); syncBankLink(); notice(""); }
  catch { notice("题库加载失败，请检查网络后再试。",true); }
}));
$("bankSelect").addEventListener("change",async e=>{
  try { await switchBank(e.target.value); syncBankLink(); notice(""); }
  catch { notice("题库加载失败，请检查网络后再试。",true); }
});
$("yearSelect").addEventListener("change",e=>{if(state)changeFilter("year",e.target.value);});
$("searchInput").addEventListener("input",e=>{if(state)changeFilter("search",e.target.value);});
$("clearSearchBtn").addEventListener("click",()=>{
  if (!state) return;
  $("searchInput").value = "";
  changeFilter("search", "");
  $("searchInput").focus();
});
$("filterToggleBtn").addEventListener("click",()=>{
  const drawer = $("filterDrawer");
  const open = drawer.classList.toggle("is-open");
  $("filterToggleBtn").setAttribute("aria-expanded", String(open));
});
$("themeBtn").addEventListener("click",()=>{
  const next = resolveTheme() === "dark" ? "light" : "dark";
  uiPrefs.theme = next;
  saveUiPrefs();
  applyTheme(next);
});
$("instantToggle").addEventListener("change",e=>{
  uiPrefs.instantSingle = e.target.checked;
  saveUiPrefs();
  if (state) updateMobileFilterBadge();
});
$("submitBtn").addEventListener("click",submit);
$("prevBtn").addEventListener("click",()=>go(state.index-1));
$("nextBtn").addEventListener("click",()=>go(state.index+1));
$("starBtn").addEventListener("click",toggleStar);
$("restartBtn").addEventListener("click",()=>{
  const btn = $("restartBtn");
  if (!btn.classList.contains("confirming")) {
    btn.classList.add("confirming");
    btn.textContent = "确认清空本组？";
    restartConfirmTimer = setTimeout(resetRestartConfirm, 4000);
    return;
  }
  resetRestartConfirm();
  newRound();
});
$("emptyWrongBtn").addEventListener("click",()=>{
  if (!state) return;
  changeFilter("mode", "wrong");
});
$("emptyAction").addEventListener("click",()=>{
  if (!questions.length) { boot(); return; }
  if (!state.order.length) {
    setMode("sequence");
    Object.assign(state,{year:"all",type:"all",search:""});
    if (activeBank === "mock") syncBankLink();
    $("searchInput").value="";
    updateOrder();
  } else {
    newRound();
  }
});
document.querySelectorAll("[data-open-sheet]").forEach(button => button.addEventListener("click", openSheet));
$("closeSheetBtn").addEventListener("click", () => $("sheetDialog").close());
$("sheetDialog").addEventListener("close", () => {
  if (!$("sheetDialog").open) $("studyLayout").append($("answerSheet"));
});
$("sheetDialog").addEventListener("click", e => {
  if (e.target === $("sheetDialog")) $("sheetDialog").close();
});
document.addEventListener("click", e => {
  const menu = $("fileMenu");
  if (menu.open && !menu.contains(e.target)) menu.open = false;
});
matchMedia("(max-width: 820px)").addEventListener("change", event => {
  if (!event.matches && $("sheetDialog").open) $("sheetDialog").close();
});
$("importBtn").addEventListener("click",()=>$("importFile").click());
$("importFile").addEventListener("change",async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>10*1024*1024)throw new Error("文件过大，请选择小于 10 MB 的 JSON 题库。");
    const bank=validateBank(JSON.parse((await file.text()).replace(/^\uFEFF/,"")));
    localStorage.setItem(IMPORT_KEY,JSON.stringify(bank));
    importedBank = bank;
    await switchBank("imported");
    syncBankLink();
    notice("已导入 "+bank.length+" 道题，保存在此浏览器。");
    $("fileMenu").open=false;
  }catch(error){notice("导入失败："+(error instanceof SyntaxError?"文件不是有效的 JSON。":error.message)+" 当前题库未更改。",true);}
  finally{e.target.value="";}
});
$("exportBtn").addEventListener("click",()=>{
  const blob=new Blob([JSON.stringify(questions,null,2)],{type:"application/json;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=banks[activeBank].title+"_"+questions.length+"题.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$("fileMenu").open=false;
});
document.addEventListener("keydown",e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||$("sheetDialog").open||e.target.closest("input,select,textarea,summary")||!current())return;
  const q = current();
  const key=e.key.toUpperCase();
  if (activeBank === "coa" && q.topic === "判断题" && (key === "T" || key === "F")) {
    e.preventDefault();
    selectOption(key === "T" ? "A" : "B");
    return;
  }
  if(/^[A-H]$/.test(key)){e.preventDefault();selectOption(key);return;}
  if(/^[1-8]$/.test(key)){
    const idx = Number(key) - 1;
    if (q.options[idx]) { e.preventDefault(); selectOption(q.options[idx].key); return; }
  }
  if(key === "S"){e.preventDefault();toggleStar();return;}
  if(e.key === "ArrowLeft" && state.index > 0){e.preventDefault();go(state.index-1);return;}
  if(e.key === "ArrowRight" && state.index < state.order.length - 1){e.preventDefault();go(state.index+1);return;}
  if(e.key==="Enter" && (e.target===document.body||e.target.id==="questionText"||e.target.id==="feedback"||e.target.closest(".option-button"))){e.preventDefault();state.round[q.id]?go(state.index+1):submit();}
});
if("serviceWorker" in navigator){
  window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js").catch(()=>{}));
}
boot();
