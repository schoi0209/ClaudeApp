const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const CONDITION_KO = {
  NEW: "새 상품", NEW_OTHER: "새 상품(개봉/박스 없음)", NEW_WITH_DEFECTS: "새 상품(하자 있음)", LIKE_NEW: "거의 새것",
  CERTIFIED_REFURBISHED: "인증 리퍼", SELLER_REFURBISHED: "판매자 리퍼", USED_EXCELLENT: "중고 - 최상",
  USED_VERY_GOOD: "중고 - 아주 좋음", USED_GOOD: "중고 - 좋음", USED_ACCEPTABLE: "중고 - 보통",
  FOR_PARTS_OR_NOT_WORKING: "부품용/고장",
};
const STATUS_KO = { draft: "초안", offer_saved: "eBay 초안 저장됨", listed: "등록 완료" };

let status = null;
let photos = []; // { blob, url }
let current = null; // 편집 중인 draft

// ---------- 공통 ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || `HTTP ${res.status}`);
    err.details = json.details;
    throw err;
  }
  return json;
}

function toast(msg, ms = 2800) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add("hidden"), ms);
}

function show(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  if (view === "drafts") loadDrafts();
  if (view === "settings") loadSettings();
  window.scrollTo(0, 0);
}
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => show(b.dataset.view)));

async function loadStatus() {
  status = await api("/api/status");
  const c = $("#conn");
  if (!status.configured) { c.textContent = "eBay 키 미설정"; c.className = "pill warn"; }
  else if (!status.connected) { c.textContent = `${status.env} · 미연결`; c.className = "pill warn"; }
  else { c.textContent = `${status.env} · ${status.marketplaceId}`; c.className = "pill ok"; }
  $("#currency").textContent = status.currency;
  $("#f-condition").innerHTML = status.conditions.map((k) => `<option value="${k}">${CONDITION_KO[k] || k} (${k})</option>`).join("");
}

// ---------- 사진 선택 & 리사이즈 ----------
async function resize(file, max = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((r) => canvas.toBlob((b) => r(b || file), "image/jpeg", 0.88));
}

async function addFiles(list) {
  for (const f of list) {
    if (photos.length >= 12) { toast("사진은 최대 12장입니다."); break; }
    const blob = await resize(f);
    photos.push({ blob, url: URL.createObjectURL(blob) });
  }
  renderThumbs();
}
$("#camera").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };
$("#gallery").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };

function renderThumbs() {
  $("#thumbs").innerHTML = photos
    .map((p, i) => `<div class="thumb"><img src="${p.url}"><button data-i="${i}" title="삭제">×</button>${i === 0 ? '<span class="badge">대표</span>' : ""}</div>`)
    .join("");
  $("#thumbs").querySelectorAll("button").forEach((b) => (b.onclick = () => {
    URL.revokeObjectURL(photos[b.dataset.i].url);
    photos.splice(b.dataset.i, 1);
    renderThumbs();
  }));
  $("#generate").disabled = photos.length === 0;
}

// ---------- 생성 ----------
function progress(steps, active) {
  const el = $("#progress");
  el.classList.remove("hidden");
  el.innerHTML = steps
    .map((s, i) => `<div class="step ${i < active ? "done" : i === active ? "active" : ""}">${i < active ? "✓" : i === active ? '<span class="spinner"></span>' : "•"} ${s}</div>`)
    .join("");
}

$("#generate").onclick = async () => {
  const steps = ["사진 분석 & 판매글 작성", "카테고리 · 시세 조회", "필수 항목 · 가격 다듬기"];
  $("#generate").disabled = true;
  try {
    progress(steps, 0);
    const fd = new FormData();
    photos.forEach((p, i) => fd.append("photos", p.blob, `photo-${i}.jpg`));
    fd.append("notes", $("#notes").value);
    let draft = await api("/api/drafts", { method: "POST", body: fd });
    progress(steps, 2);
    if (draft.listing.categoryId) {
      try {
        draft = await api(`/api/drafts/${draft.id}/refine`, { method: "POST", body: {} });
      } catch (e) {
        draft.warnings = [...(draft.warnings || []), `다듬기 실패: ${e.message}`];
      }
    }
    progress(steps, 3);
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    photos = [];
    renderThumbs();
    $("#notes").value = "";
    $("#progress").classList.add("hidden");
    openDraft(draft);
  } catch (e) {
    $("#progress").innerHTML = `<div class="hint error">${esc(e.message)}</div>`;
  } finally {
    $("#generate").disabled = photos.length === 0;
  }
};

// ---------- 편집 ----------
function openDraft(d) {
  current = d;
  const l = d.listing;
  show("edit");
  $("#edit-status").textContent = STATUS_KO[d.status] || d.status;
  $("#edit-status").className = `pill ${d.status === "listed" ? "ok" : "blue"}`;
  $("#edit-warnings").innerHTML = (d.warnings || []).map((w) => `<div class="hint warn">${esc(w)}</div>`).join("");
  $("#edit-photos").innerHTML = d.images.map((img, i) => `<div class="thumb"><img src="/uploads/${img.file}">${i === 0 ? '<span class="badge">대표</span>' : ""}</div>`).join("");
  $("#ai-meta").textContent = `${d.ai?.productName || ""} · AI 확신도: ${({ high: "높음", medium: "보통", low: "낮음" })[d.ai?.confidence] || "-"} · SKU ${d.sku}`;

  $("#f-title").value = l.title || "";
  $("#f-condition").value = l.condition;
  $("#f-condDesc").value = l.conditionDescription || "";
  $("#f-quantity").value = l.quantity || 1;
  $("#f-brand").value = l.brand || "";
  $("#f-mpn").value = l.mpn || "";
  $("#f-price").value = l.price ?? "";
  $("#f-bestOffer").checked = Boolean(l.bestOffer);
  $("#price-reason").textContent = l.priceReasoning || "";
  $("#f-desc").value = l.description || "";
  $("#desc-preview").classList.add("hidden");
  updateTitleCount();
  renderCategories();
  renderAspects();
  renderComps();
  renderChecklist();
  const miss = d.missingRequired || [];
  $("#missing").classList.toggle("hidden", !miss.length);
  $("#missing").textContent = miss.length ? `필수 항목을 채워주세요: ${miss.join(", ")}` : "";
  setResult(d);
}

function setResult(d) {
  const err = $("#edit-error");
  err.classList.toggle("hidden", !d.lastError);
  err.textContent = d.lastError ? `등록 실패: ${d.lastError.message}` : "";
  const ok = $("#edit-result");
  ok.classList.toggle("hidden", !d.result);
  if (d.result) {
    ok.innerHTML = d.result.listingId
      ? `🎉 eBay에 등록되었습니다! <a href="${esc(d.result.url)}" target="_blank" rel="noopener">리스팅 보기 (#${esc(d.result.listingId)})</a>`
      : `eBay에 게시 전 오퍼로 저장되었습니다 (offerId ${esc(d.result.offerId)}). '🚀 eBay에 등록'으로 게시할 수 있습니다.`;
  }
}

function updateTitleCount() {
  const n = $("#f-title").value.length;
  $("#title-count").textContent = `${n}/80`;
  $("#title-count").style.color = n > 80 ? "var(--red)" : "";
}
$("#f-title").oninput = updateTitleCount;

function renderCategories() {
  const l = current.listing;
  const cats = [...(current.categories || [])];
  if (l.categoryId && !cats.some((c) => c.id === l.categoryId)) cats.unshift({ id: l.categoryId, path: l.categoryPath || l.categoryId });
  $("#f-category").innerHTML = cats.length
    ? cats.map((c) => `<option value="${esc(c.id)}">${esc(c.path)} (${esc(c.id)})</option>`).join("")
    : `<option value="">카테고리 없음 - 검색하세요</option>`;
  $("#f-category").value = l.categoryId || "";
}

$("#f-category").onchange = async () => {
  const opt = $("#f-category").selectedOptions[0];
  current.listing.categoryId = opt.value;
  current.listing.categoryPath = opt.textContent.replace(/ \(\d+\)$/, "");
  if (confirm("카테고리가 바뀌었습니다. AI로 필수 항목을 다시 채울까요?")) refine();
};

$("#cat-search").onclick = async () => {
  const q = prompt("카테고리 검색어 (영어)", current.ai?.categoryQuery || "");
  if (!q) return;
  try {
    const cats = await api(`/api/categories?q=${encodeURIComponent(q)}`);
    if (!cats.length) return toast("결과가 없습니다.");
    current.categories = cats;
    current.listing.categoryId = cats[0].id;
    current.listing.categoryPath = cats[0].path;
    renderCategories();
    toast("카테고리 후보를 불러왔습니다. 선택 후 'AI 다시 다듬기'를 눌러주세요.");
  } catch (e) { toast(e.message); }
};

function renderAspects() {
  const spec = new Map((current.aspectSpec || []).map((a) => [a.name, a]));
  const missing = new Set(current.missingRequired || []);
  const rows = [...(current.listing.aspects || [])];
  // 필수 항목인데 아직 없는 것은 빈 행으로 추가
  for (const [name, a] of spec) if (a.required && !rows.some((r) => r.name === name)) rows.push({ name, values: [] });
  $("#aspects").innerHTML = rows
    .map((r) => {
      const a = spec.get(r.name);
      const listId = a?.values?.length ? `dl-${btoa(unescape(encodeURIComponent(r.name))).replace(/=/g, "")}` : "";
      return `<tr class="${a?.required ? "req" : ""} ${missing.has(r.name) && !r.values.length ? "missing" : ""}">
        <td><input class="a-name" value="${esc(r.name)}" ${a?.required ? 'title="필수 항목"' : ""}></td>
        <td><input class="a-val" value="${esc((r.values || []).join(", "))}" ${listId ? `list="${listId}"` : ""} placeholder="${a?.required ? "필수" : ""}">
          ${listId ? `<datalist id="${listId}">${a.values.map((v) => `<option value="${esc(v)}">`).join("")}</datalist>` : ""}</td>
        <td><button title="삭제">×</button></td></tr>`;
    })
    .join("");
  $("#aspects").querySelectorAll("button").forEach((b) => (b.onclick = () => b.closest("tr").remove()));
}
$("#add-aspect").onclick = () => {
  current.listing.aspects = collect().aspects;
  current.listing.aspects.push({ name: "", values: [] });
  renderAspects();
};

function renderComps() {
  const c = current.comps;
  if (!c || !c.count) { $("#comps").innerHTML = `<p class="muted small">비슷한 상품 시세 데이터가 없습니다.</p>`; return; }
  const cur = c.items[0]?.currency || status.currency;
  $("#comps").innerHTML = `
    <div class="comps">
      <div><span class="muted small">하위 10%</span><b>${c.low}</b></div>
      <div><span class="muted small">중간값</span><b>${c.median}</b></div>
      <div><span class="muted small">상위 10%</span><b>${c.high}</b></div>
    </div>
    <details><summary>현재 판매 중인 비슷한 상품 ${c.total}개 중 ${c.items.length}개 보기 (${esc(cur)})</summary>
      <div class="comp-list">${c.items.map((i) => `<a href="${esc(i.url)}" target="_blank" rel="noopener"><span>${i.price} ${esc(i.currency)}</span><span>${esc(i.condition || "")} · ${esc(i.title)}</span></a>`).join("")}</div>
    </details>`;
}

function renderChecklist() {
  const items = current.ai?.sellerChecklist || [];
  $("#checklist-card").classList.toggle("hidden", !items.length);
  $("#checklist").innerHTML = items.map((t) => `<label class="checklist-item"><input type="checkbox"> ${esc(t)}</label>`).join("");
}

function collect() {
  const aspects = [...$("#aspects").querySelectorAll("tr")]
    .map((tr) => ({
      name: tr.querySelector(".a-name").value.trim(),
      values: tr.querySelector(".a-val").value.split(",").map((v) => v.trim()).filter(Boolean),
    }))
    .filter((a) => a.name);
  return {
    title: $("#f-title").value.trim(),
    categoryId: current.listing.categoryId,
    categoryPath: current.listing.categoryPath,
    condition: $("#f-condition").value,
    conditionDescription: $("#f-condDesc").value.trim(),
    quantity: Number($("#f-quantity").value) || 1,
    brand: $("#f-brand").value.trim(),
    mpn: $("#f-mpn").value.trim(),
    price: Number($("#f-price").value),
    bestOffer: $("#f-bestOffer").checked,
    description: $("#f-desc").value,
    aspects,
  };
}

$("#toggle-preview").onclick = () => {
  const p = $("#desc-preview");
  const showing = p.classList.toggle("hidden");
  if (!showing) {
    // 미리보기는 샌드박스 iframe으로 렌더링 (스크립트 실행 방지)
    p.innerHTML = "";
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "");
    f.style.cssText = "width:100%;height:360px;border:0";
    f.srcdoc = `<body style="font-family:Arial,sans-serif;font-size:14px">${$("#f-desc").value}</body>`;
    p.appendChild(f);
  }
  $("#f-desc").classList.toggle("hidden", !showing);
  $("#toggle-preview").textContent = showing ? "미리보기" : "편집";
};

async function withBusy(btn, label, fn) {
  const old = btn.textContent;
  document.querySelectorAll(".actions button").forEach((b) => (b.disabled = true));
  btn.textContent = label;
  try { await fn(); }
  catch (e) {
    $("#edit-error").classList.remove("hidden");
    $("#edit-error").textContent = e.message + (e.details ? `\n\n${JSON.stringify(e.details, null, 2).slice(0, 1500)}` : "");
    $("#edit-error").scrollIntoView({ behavior: "smooth", block: "center" });
  } finally {
    btn.textContent = old;
    document.querySelectorAll(".actions button").forEach((b) => (b.disabled = false));
  }
}

$("#save").onclick = () => withBusy($("#save"), "저장 중…", async () => {
  openDraft(await api(`/api/drafts/${current.id}`, { method: "PUT", body: { listing: collect() } }));
  toast("저장했습니다.");
});

function refine() {
  return withBusy($("#refine"), "AI 작업 중…", async () => {
    openDraft(await api(`/api/drafts/${current.id}/refine`, { method: "POST", body: { listing: collect() } }));
    toast("필수 항목과 가격을 다시 다듬었습니다.");
  });
}
$("#refine").onclick = refine;

async function publish(publishNow) {
  const l = collect();
  if (!status.connected) return toast("먼저 설정에서 eBay 계정을 연결하세요.");
  const s = status.settings;
  if (!s.fulfillmentPolicyId || !s.paymentPolicyId || !s.returnPolicyId || !s.merchantLocationKey) {
    toast("설정에서 배송/결제/반품 정책과 상품 위치를 먼저 선택하세요.");
    return show("settings");
  }
  if (publishNow) {
    const ok = confirm(
      `${status.env === "production" ? "⚠️ 실제 eBay에 공개 등록됩니다." : "샌드박스(테스트)에 등록합니다."}\n\n` +
        `제목: ${l.title}\n가격: ${l.price} ${status.currency} × ${l.quantity}\n상태: ${CONDITION_KO[l.condition] || l.condition}\n카테고리: ${l.categoryPath}\n\n등록할까요?`,
    );
    if (!ok) return;
  }
  const btn = publishNow ? $("#publish") : $("#offer-only");
  await withBusy(btn, publishNow ? "등록 중…" : "저장 중…", async () => {
    const d = await api(`/api/drafts/${current.id}/publish`, { method: "POST", body: { listing: l, publish: publishNow } });
    openDraft(d);
    toast(publishNow ? "eBay에 등록되었습니다! 🎉" : "eBay에 초안(오퍼)으로 저장했습니다.");
  });
  // 실패 시 서버에 저장된 lastError 반영
}
$("#publish").onclick = () => publish(true);
$("#offer-only").onclick = () => publish(false);

$("#delete").onclick = async () => {
  if (!confirm("이 초안을 삭제할까요? (eBay에 이미 등록된 리스팅은 삭제되지 않습니다)")) return;
  await api(`/api/drafts/${current.id}`, { method: "DELETE" });
  show("drafts");
};
$("#back").onclick = () => show("drafts");

// ---------- 목록 ----------
async function loadDrafts() {
  const list = await api("/api/drafts");
  $("#draft-list").innerHTML = list.length
    ? list.map((d) => `<div class="item" data-id="${d.id}">
        <img src="${d.thumb || ""}" alt="">
        <div><div class="t">${esc(d.title || d.productName || "(제목 없음)")}</div>
        <div class="s">${esc(STATUS_KO[d.status] || d.status)} · ${d.price ?? "-"} ${esc(status?.currency || "")} · ${new Date(d.updatedAt).toLocaleString("ko-KR")}</div></div>
      </div>`).join("")
    : `<div class="card muted">아직 초안이 없습니다. '📸 새 상품'에서 시작하세요.</div>`;
  $("#draft-list").querySelectorAll(".item").forEach((el) => (el.onclick = async () => openDraft(await api(`/api/drafts/${el.dataset.id}`))));
}

// ---------- 설정 ----------
function fillSelect(sel, items, value, label) {
  sel.innerHTML = `<option value="">— 선택 —</option>` + items.map((i) => `<option value="${esc(i.id ?? i.key)}">${esc(label(i))}</option>`).join("");
  sel.value = value || "";
}

async function loadSettings() {
  await loadStatus();
  $("#env-info").innerHTML = `환경: <b>${status.env}</b> · 마켓: <b>${status.marketplaceId}</b> (${status.currency}) · ` +
    (status.connected ? `연결됨 (${new Date(status.connectedAt).toLocaleString("ko-KR")})` : "연결 안 됨") +
    (status.aiConfigured ? "" : `<div class="hint warn">ANTHROPIC_API_KEY가 설정되지 않았습니다.</div>`) +
    (status.configured ? "" : `<div class="hint warn">.env에 EBAY_CLIENT_ID / EBAY_CLIENT_SECRET / EBAY_RUNAME을 설정하세요.</div>`);
  const s = status.settings;
  $("#s-qty").value = s.defaultQuantity || 1;
  $("#s-bestOffer").checked = Boolean(s.bestOffer);
  if (!status.connected) {
    ["#s-fulfillment", "#s-payment", "#s-return", "#s-location"].forEach((id) => ($(id).innerHTML = `<option>eBay 연결 후 표시됩니다</option>`));
    return;
  }
  try {
    const setup = await api("/api/seller-setup");
    $("#setup-errors").innerHTML = setup.errors.map((e) => `<div class="hint warn">${esc(e)}</div>`).join("");
    fillSelect($("#s-fulfillment"), setup.fulfillment, s.fulfillmentPolicyId, (i) => i.name);
    fillSelect($("#s-payment"), setup.payment, s.paymentPolicyId, (i) => i.name);
    fillSelect($("#s-return"), setup.return, s.returnPolicyId, (i) => i.name);
    fillSelect($("#s-location"), setup.locations, s.merchantLocationKey, (i) => `${i.name}${i.city ? ` (${i.city})` : ""}`);
    // 하나뿐이면 자동 선택
    for (const [sel, arr] of [["#s-fulfillment", setup.fulfillment], ["#s-payment", setup.payment], ["#s-return", setup.return], ["#s-location", setup.locations]]) {
      if (!$(sel).value && arr.length === 1) $(sel).value = arr[0].id ?? arr[0].key;
    }
  } catch (e) {
    $("#setup-errors").innerHTML = `<div class="hint error">${esc(e.message)}</div>`;
  }
}

$("#reload-setup").onclick = loadSettings;
$("#save-settings").onclick = async () => {
  await api("/api/settings", {
    method: "PUT",
    body: {
      fulfillmentPolicyId: $("#s-fulfillment").value,
      paymentPolicyId: $("#s-payment").value,
      returnPolicyId: $("#s-return").value,
      merchantLocationKey: $("#s-location").value,
      defaultQuantity: Number($("#s-qty").value) || 1,
      bestOffer: $("#s-bestOffer").checked,
    },
  });
  await loadStatus();
  toast("설정을 저장했습니다.");
};
$("#opt-in").onclick = async () => {
  try { await api("/api/seller-setup/opt-in", { method: "POST" }); toast("신청했습니다. 반영까지 시간이 걸릴 수 있습니다."); }
  catch (e) { toast(e.message, 5000); }
};
$("#create-location").onclick = async () => {
  try {
    await api("/api/locations", {
      method: "POST",
      body: {
        key: $("#loc-key").value.trim(), name: $("#loc-name").value.trim(), city: $("#loc-city").value.trim(),
        stateOrProvince: $("#loc-state").value.trim(), postalCode: $("#loc-postal").value.trim(),
        country: $("#loc-country").value.trim().toUpperCase() || undefined,
      },
    });
    toast("위치를 만들었습니다.");
    loadSettings();
  } catch (e) { toast(e.message, 5000); }
};
$("#disconnect").onclick = async () => {
  if (!confirm("eBay 연결을 해제할까요?")) return;
  await api("/api/auth/disconnect", { method: "POST" });
  loadSettings();
};
$("#manual-submit").onclick = async () => {
  try {
    await api("/api/auth/manual", { method: "POST", body: { value: $("#manual-code").value } });
    $("#manual-code").value = "";
    toast("eBay 계정이 연결되었습니다.");
    loadSettings();
  } catch (e) { toast(e.message, 5000); }
};

// ---------- 시작 ----------
(async () => {
  await loadStatus().catch((e) => toast(e.message));
  const q = new URLSearchParams(location.search);
  if (q.get("auth") === "ok") { toast("eBay 계정이 연결되었습니다! 정책을 선택해 주세요."); show("settings"); }
  if (q.get("auth") === "declined") toast("eBay 연결이 취소되었습니다.");
  if (q.has("auth")) history.replaceState(null, "", "/");
})();
