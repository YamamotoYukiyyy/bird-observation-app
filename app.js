import { BirdSupabaseClient, loadSupabaseConfig } from "./supabaseClient.js";

const MEMBER_KEY = "birdCircleMember.v1";
const INVITE_CODE = "bird-circle";
const CIRCLE_ID = "circle-1";
const IMPORT_ROW_LIMIT = 500;
const WRITE_COOLDOWN_MS = 5000;

const ui = {
  joinSection: document.getElementById("join-section"),
  appSection: document.getElementById("app-section"),
  joinHelp: document.getElementById("join-help"),
  displayName: document.getElementById("display-name"),
  joinBtn: document.getElementById("join-btn"),
  tabs: Array.from(document.querySelectorAll(".tab")),
  tabPanels: {
    timeline: document.getElementById("timeline-tab"),
    post: document.getElementById("post-tab"),
    summary: document.getElementById("summary-tab")
  },
  memberStatus: document.getElementById("member-status"),
  syncStatus: document.getElementById("sync-status"),
  supabaseUrl: document.getElementById("supabase-url"),
  supabaseAnonKey: document.getElementById("supabase-anon-key"),
  connectSupabaseBtn: document.getElementById("connect-supabase-btn"),
  exportCsvBtn: document.getElementById("export-csv-btn"),
  importCsvBtn: document.getElementById("import-csv-btn"),
  csvFileInput: document.getElementById("csv-file-input"),
  timelineList: document.getElementById("timeline-list"),
  postForm: document.getElementById("post-form"),
  observationInput: document.getElementById("observation-input"),
  note: document.getElementById("note"),
  parsedSummaryChip: document.getElementById("parsed-summary-chip"),
  summaryList: document.getElementById("summary-list"),
  summaryDate: document.getElementById("summary-date"),
  toast: document.getElementById("toast")
};

const api = new BirdSupabaseClient();

const state = {
  members: [],
  posts: [],
  observations: []
};

let member = loadMember();
let toastTimer = null;
let lastWriteAt = 0;

function loadMember() {
  try {
    const raw = localStorage.getItem(MEMBER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveMember(nextMember) {
  member = nextMember;
  localStorage.setItem(MEMBER_KEY, JSON.stringify(nextMember));
}

function toDbMember(localMember) {
  return {
    id: localMember.id,
    display_name: localMember.displayName,
    circle_id: localMember.circleId,
    joined_at: localMember.joinedAt
  };
}

function fromDbMember(dbMember) {
  return {
    id: dbMember.id,
    displayName: dbMember.display_name || dbMember.displayName || "",
    circleId: dbMember.circle_id || dbMember.circleId || CIRCLE_ID,
    joinedAt: dbMember.joined_at || dbMember.joinedAt || new Date().toISOString()
  };
}

function fromDbPost(dbPost) {
  return {
    id: dbPost.id,
    circleId: dbPost.circle_id || dbPost.circleId || CIRCLE_ID,
    authorId: dbPost.author_id || dbPost.authorId || "",
    note: dbPost.note || "",
    postedAt: dbPost.posted_at || dbPost.postedAt,
    createdAt: dbPost.created_at || dbPost.createdAt,
    updatedAt: dbPost.updated_at || dbPost.updatedAt,
    location: dbPost.location ?? null
  };
}

function fromDbObservation(dbObs) {
  return {
    id: dbObs.id,
    postId: dbObs.post_id || dbObs.postId,
    species: dbObs.species,
    count: Number(dbObs.count ?? 1)
  };
}

function normalizeDigits(text) {
  return String(text || "").replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 65248)
  );
}

function parseObservations(raw) {
  const normalized = normalizeDigits(raw).replace(/\r/g, "").trim();
  if (!normalized) return { items: [], invalidTokens: [] };

  const regex = /([ァ-ヶー]+)\s*([0-9]{1,3})?/g;
  const items = [];
  const consumedRanges = [];
  let match;
  while ((match = regex.exec(normalized)) !== null) {
    const species = match[1].trim();
    const count = match[2] ? Number(match[2]) : 1;
    if (!Number.isInteger(count) || count < 1) continue;
    items.push({ species, count });
    consumedRanges.push([match.index, regex.lastIndex]);
  }

  let residue = normalized;
  consumedRanges
    .slice()
    .reverse()
    .forEach(([start, end]) => {
      residue = residue.slice(0, start) + residue.slice(end);
    });
  residue = residue.replace(/[、,\s]+/g, "");

  const invalidTokens = [];
  if (residue) {
    const chunkTokens = residue.match(/[^\s、,]+/g);
    if (chunkTokens) invalidTokens.push(...chunkTokens);
  }
  return { items, invalidTokens };
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString("ja-JP", { hour12: false });
  } catch (_) {
    return iso;
  }
}

function toLocalDateString(dateLike) {
  const date = new Date(dateLike);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function showToast(message, type = "success") {
  ui.toast.textContent = message;
  ui.toast.classList.remove("hidden", "success", "error");
  ui.toast.classList.add(type);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.classList.add("hidden");
    ui.toast.classList.remove("success", "error");
  }, 2500);
}

function canWriteNow() {
  const now = Date.now();
  if (now - lastWriteAt < WRITE_COOLDOWN_MS) {
    return false;
  }
  lastWriteAt = now;
  return true;
}

function setSyncStatus(text) {
  ui.syncStatus.textContent = `同期状態: ${text}`;
}

function render() {
  const invite = new URLSearchParams(window.location.search).get("invite");
  const isInvited = invite === INVITE_CODE;

  if (!member) {
    ui.joinSection.classList.remove("hidden");
    ui.appSection.classList.add("hidden");
    ui.joinHelp.textContent = isInvited
      ? "招待リンクを確認しました。表示名を入力して参加してください。"
      : "参加には固定招待リンクが必要です。メンバーから共有してもらってください。";
    ui.joinBtn.disabled = !isInvited;
    return;
  }

  ui.joinSection.classList.add("hidden");
  ui.appSection.classList.remove("hidden");
  ui.memberStatus.textContent = `参加中: ${member.displayName}`;

  renderTimeline();
  renderSummary();
}

function renderTimeline() {
  ui.timelineList.innerHTML = "";
  const membersById = new Map(state.members.map((m) => [m.id, m.displayName]));
  const posts = [...state.posts].sort((a, b) => b.postedAt.localeCompare(a.postedAt));
  if (posts.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "まだ投稿がありません。最初の記録を投稿してみましょう。";
    ui.timelineList.appendChild(empty);
    return;
  }

  posts.forEach((post) => {
    const observations = state.observations.filter((obs) => obs.postId === post.id);
    const speciesSummary = observations.map((obs) => `${obs.species}${obs.count}`).join("、");
    const authorName = membersById.get(post.authorId) || "不明ユーザー";
    const card = document.createElement("article");
    card.className = "post-card";
    card.innerHTML = `
      <div>${escapeHtml(speciesSummary || "-")}</div>
      ${post.note ? `<div class="muted">${escapeHtml(post.note)}</div>` : ""}
      <div class="post-meta">
        日時: ${formatDate(post.postedAt)} / 投稿者: ${escapeHtml(authorName)} / 観察件数: ${observations.length}
      </div>
      <div class="post-actions">
        <button data-edit="${post.id}">編集</button>
        <button data-delete="${post.id}">削除</button>
      </div>
    `;
    ui.timelineList.appendChild(card);
  });
}

function renderSummary() {
  const filteredPostIds = new Set(getFilteredPostIdsByDay());
  const bySpecies = new Map();
  state.observations.forEach((obs) => {
    if (!filteredPostIds.has(obs.postId)) return;
    if (!obs.species) return;
    const current = bySpecies.get(obs.species) || { sightings: 0, totalCount: 0 };
    current.sightings += 1;
    current.totalCount += Number(obs.count ?? 1);
    bySpecies.set(obs.species, current);
  });

  ui.summaryList.innerHTML = "";
  if (bySpecies.size === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "集計データはまだありません。";
    ui.summaryList.appendChild(empty);
    return;
  }

  [...bySpecies.entries()]
    .sort((a, b) => b[1].sightings - a[1].sightings)
    .forEach(([species, value]) => {
      const row = document.createElement("div");
      row.className = "summary-row";
      row.innerHTML = `
        <strong>${escapeHtml(species)}</strong>
        <span>回数: ${value.sightings} / 総数: ${value.totalCount}</span>
      `;
      ui.summaryList.appendChild(row);
    });
}

function getFilteredPostIdsByDay() {
  const dateValue = ui.summaryDate.value;
  if (!dateValue) return state.posts.map((post) => post.id);
  return state.posts
    .filter((post) => toLocalDateString(post.postedAt) === dateValue)
    .map((post) => post.id);
}

function setTab(tabName) {
  ui.tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabName);
  });
  Object.entries(ui.tabPanels).forEach(([name, panel]) => {
    panel.classList.toggle("active", name === tabName);
  });
}

async function addPost({ note, observations }) {
  if (!api.isReady) throw new Error("同期が未接続です。");
  const postedAt = new Date().toISOString();
  const postId = `post-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const post = {
    id: postId,
    circle_id: CIRCLE_ID,
    author_id: member.id,
    note,
    posted_at: postedAt,
    created_at: postedAt,
    updated_at: postedAt,
    location: null,
    created_by: member.id
  };
  const obsRows = observations.map((item, idx) => ({
    id: `obs-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
    species: item.species,
    count: item.count
  }));
  await api.createPostWithObservations(post, obsRows);
}

async function updatePost(postId) {
  if (!api.isReady) {
    showToast("同期が未接続です。", "error");
    return;
  }
  const post = state.posts.find((item) => item.id === postId);
  if (!post) return;
  const currentObservations = state.observations
    .filter((obs) => obs.postId === postId)
    .map((obs) => `${obs.species}${obs.count}`)
    .join("、");
  const nextNote = window.prompt("自由記述を編集（空欄可）", post.note || "");
  if (nextNote === null) return;
  const nextObservationRaw = window.prompt(
    "観察入力を編集（例: スズメ3、キジバト5）",
    currentObservations
  );
  if (nextObservationRaw === null) return;
  const parsed = parseObservations(nextObservationRaw);
  if (parsed.invalidTokens.length > 0) {
    showToast(`カタカナ以外があります: ${parsed.invalidTokens.join("、")}`, "error");
    return;
  }
  if (parsed.items.length === 0) {
    showToast("観察入力を確認してください。", "error");
    return;
  }
  const patchPost = {
    note: nextNote.trim(),
    updated_at: new Date().toISOString(),
    created_by: post.authorId || member.id
  };
  const obsRows = parsed.items.map((item, idx) => ({
    id: `obs-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
    species: item.species,
    count: item.count
  }));
  await api.updatePostWithObservations(postId, patchPost, obsRows);
  showToast("投稿を更新しました。");
}

async function deletePost(postId) {
  if (!api.isReady) {
    showToast("同期が未接続です。", "error");
    return;
  }
  const yes = window.confirm("この投稿を削除しますか？");
  if (!yes) return;
  await api.deletePost(postId);
  showToast("投稿を削除しました。");
}

function updateParsedChip(parsed) {
  if (parsed.invalidTokens.length > 0) {
    ui.parsedSummaryChip.textContent = `カタカナ以外: ${parsed.invalidTokens.join("、")}`;
    return;
  }
  if (parsed.items.length === 0) {
    ui.parsedSummaryChip.textContent = "未解析";
    return;
  }
  ui.parsedSummaryChip.textContent = parsed.items
    .map((item) => `${item.species}${item.count}`)
    .join("、");
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function reloadFromSupabase() {
  const all = await api.loadAllData();
  state.members = (all.members || []).map(fromDbMember);
  state.posts = (all.posts || []).map(fromDbPost);
  state.observations = (all.observations || []).map(fromDbObservation);
  render();
}

function escapeCsv(value) {
  const text = String(value ?? "");
  if (!/[",\n]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

function buildCsvRows() {
  const membersById = new Map(state.members.map((m) => [m.id, m.displayName]));
  const postById = new Map(state.posts.map((p) => [p.id, p]));
  const rows = [["observed_at", "species", "count", "note", "author_name"]];
  state.observations.forEach((obs) => {
    const post = postById.get(obs.postId);
    if (!post) return;
    rows.push([
      post.postedAt,
      obs.species,
      String(obs.count),
      post.note || "",
      membersById.get(post.authorId) || "不明ユーザー"
    ]);
  });
  return rows;
}

function downloadCsv() {
  const lines = buildCsvRows().map((row) => row.map(escapeCsv).join(","));
  const bom = "\ufeff";
  const blob = new Blob([bom, lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bird-observations-${toLocalDateString(new Date())}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"' && inQuote && next === '"') {
      cell += '"';
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (ch === "," && !inQuote) {
      row.push(cell);
      cell = "";
      continue;
    }
    if ((ch === "\n" || ch === "\r") && !inQuote) {
      if (ch === "\r" && next === "\n") i += 1;
      row.push(cell);
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }
  if (cell || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeHeader(value) {
  return String(value || "").trim().toLowerCase();
}

function parseCsvImportRows(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error("CSVが空です。");
  if (rows.length - 1 > IMPORT_ROW_LIMIT) {
    throw new Error(`CSVは1回あたり${IMPORT_ROW_LIMIT}行までです。`);
  }
  const header = rows[0].map(normalizeHeader);
  const expected = ["observed_at", "species", "count", "note", "author_name"];
  if (header.join(",") !== expected.join(",")) {
    throw new Error("CSVヘッダが不正です。");
  }
  const parsed = [];
  const errors = [];
  rows.slice(1).forEach((cols, idx) => {
    const lineNo = idx + 2;
    const observedAt = (cols[0] || "").trim();
    const species = (cols[1] || "").trim();
    const countText = normalizeDigits(cols[2] || "").trim();
    const note = (cols[3] || "").trim();
    const authorName = (cols[4] || "").trim();
    const count = Number(countText);
    if (!observedAt || Number.isNaN(new Date(observedAt).getTime())) {
      errors.push(`${lineNo}行目: observed_at が不正`);
      return;
    }
    if (!species || !/^[ァ-ヶー]+$/.test(species)) {
      errors.push(`${lineNo}行目: species が不正`);
      return;
    }
    if (!Number.isInteger(count) || count < 1) {
      errors.push(`${lineNo}行目: count が不正`);
      return;
    }
    if (!authorName) {
      errors.push(`${lineNo}行目: author_name が空`);
      return;
    }
    parsed.push({
      observed_at: new Date(observedAt).toISOString(),
      species,
      count,
      note,
      author_name: authorName
    });
  });
  return { parsed, errors };
}

async function handleCsvImport(file) {
  if (!api.isReady) {
    showToast("先にSupabase同期を開始してください。", "error");
    return;
  }
  const text = await file.text();
  const { parsed, errors } = parseCsvImportRows(text);
  if (errors.length > 0) {
    const summary = errors.slice(0, 3).join(" / ");
    showToast(`CSVエラー: ${summary}`, "error");
    return;
  }
  const existingKeys = new Set();
  const postById = new Map(state.posts.map((p) => [p.id, p]));
  const memberById = new Map(state.members.map((m) => [m.id, m.displayName]));
  state.observations.forEach((obs) => {
    const post = postById.get(obs.postId);
    if (!post) return;
    const authorName = memberById.get(post.authorId) || "";
    existingKeys.add(`${post.postedAt}|${obs.species}|${obs.count}|${authorName}`);
  });
  const filtered = parsed.filter((row) => {
    const key = `${row.observed_at}|${row.species}|${row.count}|${row.author_name}`;
    return !existingKeys.has(key);
  });
  const result = await api.importObservationRows(filtered);
  await reloadFromSupabase();
  showToast(`CSV取込: 追加${result.inserted}件 / スキップ${result.skipped + (parsed.length - filtered.length)}件`);
}

async function connectSupabase() {
  const url = ui.supabaseUrl.value.trim();
  const anonKey = ui.supabaseAnonKey.value.trim();
  if (!url || !anonKey) {
    showToast("Supabase URL と Anon Key を入力してください。", "error");
    return;
  }
  setSyncStatus("接続中");
  try {
    await api.init(url, anonKey);
    await reloadFromSupabase();
    api.subscribe(async () => {
      setSyncStatus("同期中");
      try {
        await reloadFromSupabase();
        setSyncStatus("接続中");
      } catch (_) {
        setSyncStatus("再接続中");
      }
    });
    if (member) {
      await api.upsertMember(toDbMember(member));
      await reloadFromSupabase();
    }
    setSyncStatus("接続中");
    showToast("Supabase同期を開始しました。");
  } catch (error) {
    setSyncStatus("未接続");
    showToast((error.message || "Supabase接続に失敗しました。") + " 再試行してください。", "error");
  }
}

function bindEvents() {
  ui.joinBtn.addEventListener("click", async () => {
    const displayName = ui.displayName.value.trim();
    if (!displayName) return;
    const nextMember = {
      id: `member-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      displayName,
      circleId: CIRCLE_ID,
      joinedAt: new Date().toISOString()
    };
    saveMember(nextMember);
    if (api.isReady) {
      try {
        await api.upsertMember(toDbMember(nextMember));
        await reloadFromSupabase();
      } catch (_) {
        showToast("メンバー登録の同期に失敗しました。", "error");
      }
    }
    render();
  });

  ui.tabs.forEach((tab) => {
    tab.addEventListener("click", () => setTab(tab.dataset.tab));
  });

  ui.connectSupabaseBtn.addEventListener("click", () => {
    connectSupabase();
  });

  ui.exportCsvBtn.addEventListener("click", () => {
    if (state.observations.length === 0) {
      showToast("出力するデータがありません。", "error");
      return;
    }
    downloadCsv();
    showToast("CSVを出力しました。");
  });

  ui.importCsvBtn.addEventListener("click", () => {
    ui.csvFileInput.click();
  });

  ui.csvFileInput.addEventListener("change", async () => {
    const file = ui.csvFileInput.files?.[0];
    if (!file) return;
    try {
      await handleCsvImport(file);
    } catch (error) {
      showToast(error.message || "CSV取り込みに失敗しました。", "error");
    } finally {
      ui.csvFileInput.value = "";
    }
  });

  ui.observationInput.addEventListener("input", () => {
    const parsed = parseObservations(ui.observationInput.value);
    updateParsedChip(parsed);
  });

  ui.postForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canWriteNow()) {
      showToast("連続投稿を抑止しています。5秒後に再試行してください。", "error");
      return;
    }
    const note = ui.note.value.trim();
    const parsed = parseObservations(ui.observationInput.value);
    if (parsed.invalidTokens.length > 0) {
      showToast(`鳥名はカタカナで入力してください: ${parsed.invalidTokens.join("、")}`, "error");
      return;
    }
    if (parsed.items.length === 0) {
      showToast("観察入力を確認してください。", "error");
      return;
    }
    try {
      await addPost({ note, observations: parsed.items });
      ui.postForm.reset();
      updateParsedChip({ items: [], invalidTokens: [] });
      showToast("投稿しました。");
      setTab("timeline");
      await reloadFromSupabase();
    } catch (error) {
      showToast(error.message || "投稿に失敗しました。", "error");
    }
  });

  ui.timelineList.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const editButton = target.closest("[data-edit]");
    const deleteButton = target.closest("[data-delete]");
    const editId = editButton?.getAttribute("data-edit");
    if (editId) {
      if (!canWriteNow()) {
        showToast("連続更新を抑止しています。5秒後に再試行してください。", "error");
        return;
      }
      try {
        await updatePost(editId);
        await reloadFromSupabase();
      } catch (error) {
        showToast(error.message || "編集に失敗しました。", "error");
      }
      return;
    }
    const deleteId = deleteButton?.getAttribute("data-delete");
    if (deleteId) {
      if (!canWriteNow()) {
        showToast("連続削除を抑止しています。5秒後に再試行してください。", "error");
        return;
      }
      try {
        await deletePost(deleteId);
        await reloadFromSupabase();
      } catch (error) {
        showToast(error.message || "削除に失敗しました。", "error");
      }
    }
  });

  ui.summaryDate.addEventListener("change", () => renderSummary());
}

function setupServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const isLocalHost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  if (isLocalHost) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => registration.unregister());
    });
    return;
  }
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

async function main() {
  bindEvents();
  ui.summaryDate.value = toLocalDateString(new Date());
  updateParsedChip({ items: [], invalidTokens: [] });
  const config = loadSupabaseConfig();
  ui.supabaseUrl.value = config.url;
  ui.supabaseAnonKey.value = config.anonKey;
  render();
  setSyncStatus("未接続");
  setupServiceWorker();
  if (config.url && config.anonKey) {
    await connectSupabase();
  }
}

main();
