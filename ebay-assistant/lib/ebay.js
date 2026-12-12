// eBay REST API 클라이언트: OAuth, Media(사진), Taxonomy(카테고리), Browse(시세),
// Account(비즈니스 정책), Inventory(상품/오퍼/게시)
import crypto from "node:crypto";
import { load, save } from "./store.js";

const ENV = (process.env.EBAY_ENV || "sandbox").toLowerCase() === "production" ? "production" : "sandbox";
const HOSTS = {
  production: { api: "https://api.ebay.com", auth: "https://auth.ebay.com", media: "https://apim.ebay.com" },
  sandbox: { api: "https://api.sandbox.ebay.com", auth: "https://auth.sandbox.ebay.com", media: "https://apim.sandbox.ebay.com" },
}[ENV];

export const MARKETPLACES = {
  EBAY_US: { currency: "USD", language: "en-US", country: "US", site: "ebay.com" },
  EBAY_AU: { currency: "AUD", language: "en-AU", country: "AU", site: "ebay.com.au" },
  EBAY_GB: { currency: "GBP", language: "en-GB", country: "GB", site: "ebay.co.uk" },
  EBAY_CA: { currency: "CAD", language: "en-CA", country: "CA", site: "ebay.ca" },
  EBAY_DE: { currency: "EUR", language: "de-DE", country: "DE", site: "ebay.de" },
};
export const MARKETPLACE_ID = MARKETPLACES[process.env.EBAY_MARKETPLACE_ID] ? process.env.EBAY_MARKETPLACE_ID : "EBAY_AU";
export const MARKET = MARKETPLACES[MARKETPLACE_ID];

const SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
];

const CLIENT_ID = process.env.EBAY_CLIENT_ID || "";
const CLIENT_SECRET = process.env.EBAY_CLIENT_SECRET || "";
const RUNAME = process.env.EBAY_RUNAME || "";

export class EbayError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function configStatus() {
  return {
    env: ENV,
    marketplaceId: MARKETPLACE_ID,
    currency: MARKET.currency,
    configured: Boolean(CLIENT_ID && CLIENT_SECRET && RUNAME),
    connected: Boolean(load("ebay_token", null)?.refresh_token),
    connectedAt: load("ebay_token", null)?.obtained_at || null,
  };
}

// 네트워크 오류(DNS, 방화벽 등)를 알아보기 쉬운 메시지로 변환
async function netFetch(url, init) {
  try {
    return await fetch(url, init);
  } catch (e) {
    throw new EbayError(`eBay 서버(${new URL(url).host})에 연결할 수 없습니다: ${e.cause?.code || e.message}`, 502);
  }
}

// ---- OAuth ---------------------------------------------------------------
function basicAuth() {
  return "Basic " + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
}

export function buildAuthUrl() {
  if (!CLIENT_ID || !RUNAME) throw new EbayError(".env에 EBAY_CLIENT_ID / EBAY_RUNAME을 설정하세요.", 400);
  const state = crypto.randomBytes(16).toString("hex");
  save("oauth_state", { state, createdAt: Date.now() });
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: RUNAME, // eBay는 실제 URL이 아니라 RuName을 받습니다
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    prompt: "login",
  });
  return `${HOSTS.auth}/oauth2/authorize?${params}`;
}

export function checkState(state) {
  const saved = load("oauth_state", null);
  // 수동 붙여넣기 흐름에서는 state가 없을 수 있으므로, 있을 때만 검증
  if (state && saved?.state !== state) throw new EbayError("OAuth state가 일치하지 않습니다. 다시 연결해 주세요.", 400);
}

async function tokenRequest(form) {
  const res = await netFetch(`${HOSTS.api}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: basicAuth(), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new EbayError(`eBay 토큰 요청 실패: ${json.error_description || json.error || res.status}`, res.status, json);
  }
  return json;
}

export async function exchangeCode(code) {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: RUNAME });
  const now = Date.now();
  save("ebay_token", {
    access_token: t.access_token,
    expires_at: now + (t.expires_in - 120) * 1000,
    refresh_token: t.refresh_token,
    refresh_expires_at: now + (t.refresh_token_expires_in || 0) * 1000,
    obtained_at: new Date(now).toISOString(),
  });
}

export function disconnect() {
  save("ebay_token", null);
}

async function userToken() {
  const tok = load("ebay_token", null);
  if (!tok?.refresh_token) throw new EbayError("eBay 계정이 연결되지 않았습니다. 설정에서 'eBay 연결'을 눌러주세요.", 401);
  if (tok.access_token && Date.now() < tok.expires_at) return tok.access_token;
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: tok.refresh_token, scope: SCOPES.join(" ") });
  tok.access_token = t.access_token;
  tok.expires_at = Date.now() + (t.expires_in - 120) * 1000;
  save("ebay_token", tok);
  return tok.access_token;
}

let appTokenCache = null;
async function appToken() {
  if (appTokenCache && Date.now() < appTokenCache.expires_at) return appTokenCache.token;
  const t = await tokenRequest({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" });
  appTokenCache = { token: t.access_token, expires_at: Date.now() + (t.expires_in - 120) * 1000 };
  return appTokenCache.token;
}

// ---- Generic request ------------------------------------------------------
async function call(method, path, { body, auth = "user", host = HOSTS.api, headers = {}, raw = false } = {}) {
  const token = auth === "app" ? await appToken() : await userToken();
  const isForm = body instanceof FormData;
  const res = await netFetch(host + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Accept-Language": MARKET.language,
      "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE_ID,
      ...(body && !isForm ? { "Content-Type": "application/json", "Content-Language": MARKET.language } : {}),
      ...headers,
    },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  if (raw) return res;
  const text = await res.text();
  const json = text ? safeJson(text) : null;
  if (!res.ok) {
    const errs = json?.errors || json?.warnings || [];
    const msg = errs.map((e) => e.longMessage || e.message).filter(Boolean).join(" / ") || `HTTP ${res.status}`;
    throw new EbayError(`eBay API 오류 (${method} ${path.split("?")[0]}): ${msg}`, res.status, json ?? text);
  }
  return { status: res.status, json, headers: res.headers };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

// ---- Media API: 사진을 eBay Picture Services(EPS)에 업로드 -------------------
export async function uploadImage(buffer, filename, mime) {
  const form = new FormData();
  form.append("image", new Blob([buffer], { type: mime }), filename);
  const { json, headers } = await call("POST", "/commerce/media/v1_beta/image/create_image_from_file", {
    host: HOSTS.media,
    body: form,
  });
  if (json?.imageUrl) return json.imageUrl;
  // 응답 본문에 URL이 없으면 Location 헤더의 이미지 리소스를 조회
  const location = headers.get("location");
  if (!location) throw new EbayError("eBay 이미지 업로드 응답에 이미지 위치가 없습니다.", 502);
  const pathOnly = new URL(location, HOSTS.media).pathname;
  const { json: img } = await call("GET", pathOnly, { host: HOSTS.media });
  if (!img?.imageUrl) throw new EbayError("eBay 이미지 URL을 받지 못했습니다.", 502, img);
  return img.imageUrl;
}

// ---- Taxonomy API: 카테고리 추천 & 필수 항목(aspects) ----------------------
let treeId = null;
async function categoryTreeId() {
  if (treeId) return treeId;
  const { json } = await call(
    "GET",
    `/commerce/taxonomy/v1/get_default_category_tree_id?marketplace_id=${MARKETPLACE_ID}`,
    { auth: "app" },
  );
  treeId = json.categoryTreeId;
  return treeId;
}

export async function suggestCategories(query) {
  const id = await categoryTreeId();
  const { json } = await call(
    "GET",
    `/commerce/taxonomy/v1/category_tree/${id}/get_category_suggestions?q=${encodeURIComponent(query)}`,
    { auth: "app" },
  );
  return (json?.categorySuggestions || []).slice(0, 8).map((s) => ({
    id: s.category.categoryId,
    name: s.category.categoryName,
    path: [...(s.categoryTreeNodeAncestors || [])]
      .reverse()
      .map((a) => a.categoryName)
      .concat(s.category.categoryName)
      .join(" > "),
  }));
}

export async function itemAspects(categoryId) {
  const id = await categoryTreeId();
  const { json } = await call(
    "GET",
    `/commerce/taxonomy/v1/category_tree/${id}/get_item_aspects_for_category?category_id=${encodeURIComponent(categoryId)}`,
    { auth: "app" },
  );
  return (json?.aspects || []).map((a) => ({
    name: a.localizedAspectName,
    required: Boolean(a.aspectConstraint?.aspectRequired),
    usage: a.aspectConstraint?.aspectUsage, // RECOMMENDED | OPTIONAL
    mode: a.aspectConstraint?.aspectMode, // FREE_TEXT | SELECTION_ONLY
    multi: a.aspectConstraint?.itemToAspectCardinality === "MULTI",
    values: (a.aspectValues || []).slice(0, 40).map((v) => v.localizedValue),
  }));
}

// ---- Browse API: 비슷한 상품 시세 -----------------------------------------
export async function searchComparables(query, conditionHint) {
  const params = new URLSearchParams({ q: query, limit: "30" });
  if (conditionHint) params.set("filter", `conditions:{${conditionHint}}`);
  const { json } = await call("GET", `/buy/browse/v1/item_summary/search?${params}`, { auth: "app" });
  const items = (json?.itemSummaries || [])
    .filter((i) => i.price?.value)
    .map((i) => ({
      title: i.title,
      price: Number(i.price.value),
      currency: i.price.currency,
      condition: i.condition,
      url: i.itemWebUrl,
      image: i.image?.imageUrl,
    }));
  const prices = items.map((i) => i.price).sort((a, b) => a - b);
  const pick = (p) => (prices.length ? prices[Math.min(prices.length - 1, Math.floor(p * prices.length))] : null);
  return {
    count: items.length,
    total: json?.total ?? items.length,
    low: pick(0.1),
    median: pick(0.5),
    high: pick(0.9),
    items: items.slice(0, 12),
  };
}

// ---- Account API: 비즈니스 정책 / 판매 위치 ---------------------------------
export async function getSellerSetup() {
  const q = `?marketplace_id=${MARKETPLACE_ID}`;
  const [f, p, r, l] = await Promise.allSettled([
    call("GET", `/sell/account/v1/fulfillment_policy${q}`),
    call("GET", `/sell/account/v1/payment_policy${q}`),
    call("GET", `/sell/account/v1/return_policy${q}`),
    call("GET", `/sell/inventory/v1/location?limit=100`),
  ]);
  const val = (s, key, map) => (s.status === "fulfilled" ? (s.value.json?.[key] || []).map(map) : []);
  const errors = [f, p, r, l].filter((s) => s.status === "rejected").map((s) => s.reason.message);
  return {
    fulfillment: val(f, "fulfillmentPolicies", (x) => ({ id: x.fulfillmentPolicyId, name: x.name })),
    payment: val(p, "paymentPolicies", (x) => ({ id: x.paymentPolicyId, name: x.name })),
    return: val(r, "returnPolicies", (x) => ({ id: x.returnPolicyId, name: x.name })),
    locations: val(l, "locations", (x) => ({
      key: x.merchantLocationKey,
      name: x.name || x.merchantLocationKey,
      city: x.location?.address?.city,
    })),
    errors,
  };
}

export async function createLocation({ key, name, city, stateOrProvince, postalCode, country }) {
  await call("POST", `/sell/inventory/v1/location/${encodeURIComponent(key)}`, {
    body: {
      name,
      merchantLocationStatus: "ENABLED",
      locationTypes: ["WAREHOUSE"],
      location: { address: { city, stateOrProvince, postalCode, country: country || MARKET.country } },
    },
  });
}

// 셀러 계정이 비즈니스 정책에 가입되어 있지 않으면 정책 API가 실패합니다.
export async function optInBusinessPolicies() {
  await call("POST", "/sell/account/v1/program/opt_in", { body: { programType: "SELLING_POLICY_MANAGEMENT" } });
}

// ---- Inventory API: 상품 → 오퍼 → 게시 --------------------------------------
function aspectsObject(aspects) {
  const out = {};
  for (const a of aspects || []) {
    const vals = (a.values || []).map((v) => String(v).trim()).filter(Boolean);
    if (a.name && vals.length) out[a.name] = vals;
  }
  return out;
}

export async function publishListing(draft, settings, { publish = true } = {}) {
  const l = draft.listing;
  const sku = draft.sku;
  const steps = [];
  if (!l.categoryId) throw new EbayError("카테고리를 선택해 주세요.", 400);
  if (!draft.ebayImageUrls?.length) throw new EbayError("eBay에 업로드된 사진이 없습니다.", 400);
  for (const k of ["fulfillmentPolicyId", "paymentPolicyId", "returnPolicyId", "merchantLocationKey"]) {
    if (!settings[k]) throw new EbayError(`설정에서 ${k} 를 선택해 주세요.`, 400);
  }

  // 1) Inventory item
  const aspects = aspectsObject(l.aspects);
  const product = {
    title: l.title,
    description: l.description,
    aspects,
    imageUrls: draft.ebayImageUrls,
  };
  if (l.brand) product.brand = l.brand;
  if (l.mpn) product.mpn = l.mpn;
  const item = {
    availability: { shipToLocationAvailability: { quantity: Number(l.quantity) || 1 } },
    condition: l.condition,
    product,
  };
  if (l.conditionDescription && l.condition !== "NEW") item.conditionDescription = l.conditionDescription;
  await call("PUT", `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, { body: item });
  steps.push("inventory_item");

  // 2) Offer (있으면 업데이트, 없으면 생성)
  const offer = {
    sku,
    marketplaceId: MARKETPLACE_ID,
    format: "FIXED_PRICE",
    availableQuantity: Number(l.quantity) || 1,
    categoryId: String(l.categoryId),
    listingDescription: l.description,
    listingPolicies: {
      fulfillmentPolicyId: settings.fulfillmentPolicyId,
      paymentPolicyId: settings.paymentPolicyId,
      returnPolicyId: settings.returnPolicyId,
      ...(l.bestOffer ? { bestOfferTerms: { bestOfferEnabled: true } } : {}),
    },
    pricingSummary: { price: { value: Number(l.price).toFixed(2), currency: MARKET.currency } },
    merchantLocationKey: settings.merchantLocationKey,
  };
  let offerId = draft.offerId;
  if (!offerId) {
    try {
      const { json } = await call("GET", `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${MARKETPLACE_ID}`);
      offerId = json?.offers?.[0]?.offerId;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  if (offerId) {
    await call("PUT", `/sell/inventory/v1/offer/${offerId}`, { body: offer });
    steps.push("offer_updated");
  } else {
    const { json } = await call("POST", "/sell/inventory/v1/offer", { body: offer });
    offerId = json.offerId;
    steps.push("offer_created");
  }

  // 3) Publish
  let listingId = null;
  if (publish) {
    const { json } = await call("POST", `/sell/inventory/v1/offer/${offerId}/publish`, { body: {} });
    listingId = json.listingId;
    steps.push("published");
  }
  const viewHost = ENV === "sandbox" ? "https://sandbox.ebay.com" : `https://www.${MARKET.site}`;
  return { sku, offerId, listingId, steps, url: listingId ? `${viewHost}/itm/${listingId}` : null };
}
