import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import * as ebay from "./lib/ebay.js";
import { analyzePhotos, refineListing, CONDITIONS } from "./lib/ai.js";
import * as store from "./lib/store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const APP_PASSWORD = process.env.APP_PASSWORD || "";

if (HOST !== "127.0.0.1" && HOST !== "localhost" && !APP_PASSWORD) {
  console.error("HOST를 외부에 공개하려면 APP_PASSWORD를 설정해야 합니다 (.env).");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "2mb" }));

// 선택: 휴대폰 등 다른 기기에서 접속할 때를 위한 간단한 비밀번호 보호
if (APP_PASSWORD) {
  app.use((req, res, next) => {
    if (req.path === "/auth/ebay/callback" || req.path === "/auth/ebay/declined") return next();
    const [, b64 = ""] = (req.headers.authorization || "").split(" ");
    const pass = Buffer.from(b64, "base64").toString().split(":").slice(1).join(":");
    const a = Buffer.from(pass);
    const b = Buffer.from(APP_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    res.set("WWW-Authenticate", 'Basic realm="eBay AI Assistant"').status(401).send("Authentication required");
  });
}

app.use(express.static(path.join(here, "public")));
app.use("/uploads", express.static(store.UPLOAD_DIR, { maxAge: "7d" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)),
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const settingsDefaults = {
  fulfillmentPolicyId: "",
  paymentPolicyId: "",
  returnPolicyId: "",
  merchantLocationKey: "",
  defaultQuantity: 1,
  bestOffer: false,
};
const getSettings = () => ({ ...settingsDefaults, ...store.load("settings", {}) });

// ---- Status / settings ----------------------------------------------------
app.get("/api/status", (_req, res) => {
  res.json({
    ...ebay.configStatus(),
    aiConfigured: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    conditions: CONDITIONS,
    settings: getSettings(),
  });
});

app.put("/api/settings", (req, res) => {
  const next = { ...getSettings() };
  for (const k of Object.keys(settingsDefaults)) if (k in req.body) next[k] = req.body[k];
  store.save("settings", next);
  res.json(next);
});

app.get("/api/seller-setup", wrap(async (_req, res) => res.json(await ebay.getSellerSetup())));

app.post("/api/seller-setup/opt-in", wrap(async (_req, res) => {
  await ebay.optInBusinessPolicies();
  res.json({ ok: true });
}));

app.post("/api/locations", wrap(async (req, res) => {
  const { key, name, city, stateOrProvince, postalCode, country } = req.body || {};
  if (!key || !city || !postalCode) return res.status(400).json({ error: "key, city, postalCode는 필수입니다." });
  await ebay.createLocation({ key, name: name || key, city, stateOrProvince, postalCode, country });
  res.json({ ok: true });
}));

// ---- eBay OAuth -----------------------------------------------------------
app.get("/auth/ebay/login", wrap(async (_req, res) => res.redirect(ebay.buildAuthUrl())));

app.get("/auth/ebay/callback", wrap(async (req, res) => {
  const { code, state } = req.query;
  if (!code) return res.redirect("/?auth=declined");
  ebay.checkState(state);
  await ebay.exchangeCode(String(code));
  res.redirect("/?auth=ok");
}));

app.get("/auth/ebay/declined", (_req, res) => res.redirect("/?auth=declined"));

// eBay가 https 리다이렉트만 허용해서 localhost로 돌아오지 못할 때:
// 브라우저 주소창의 URL(또는 code 값)을 붙여넣어 연결
app.post("/api/auth/manual", wrap(async (req, res) => {
  const input = String(req.body?.value || "").trim();
  let code = input;
  let state;
  if (input.includes("code=")) {
    const u = new URL(input.startsWith("http") ? input : `https://x/?${input.split("?").pop()}`);
    code = u.searchParams.get("code");
    state = u.searchParams.get("state") || undefined;
  }
  if (!code) return res.status(400).json({ error: "URL에서 code 값을 찾지 못했습니다." });
  ebay.checkState(state);
  await ebay.exchangeCode(code);
  res.json({ ok: true });
}));

app.post("/api/auth/disconnect", (_req, res) => {
  ebay.disconnect();
  res.json({ ok: true });
});

// ---- Lookups --------------------------------------------------------------
app.get("/api/categories", wrap(async (req, res) => res.json(await ebay.suggestCategories(String(req.query.q || "")))));
app.get("/api/aspects/:categoryId", wrap(async (req, res) => res.json(await ebay.itemAspects(req.params.categoryId))));
app.get("/api/comps", wrap(async (req, res) => res.json(await ebay.searchComparables(String(req.query.q || "")))));

// ---- Drafts ---------------------------------------------------------------
app.get("/api/drafts", (_req, res) => {
  res.json(
    store.listDrafts().map((d) => ({
      id: d.id,
      productName: d.ai?.productName,
      title: d.listing?.title,
      price: d.listing?.price,
      status: d.status,
      thumb: d.images?.[0] ? `/uploads/${d.images[0].file}` : null,
      listingUrl: d.result?.url || null,
      updatedAt: d.updatedAt,
    })),
  );
});

app.get("/api/drafts/:id", (req, res) => {
  const d = store.getDraft(req.params.id);
  if (!d) return res.status(404).json({ error: "초안을 찾을 수 없습니다." });
  res.json(d);
});

app.delete("/api/drafts/:id", (req, res) => {
  store.deleteDraft(req.params.id);
  res.json({ ok: true });
});

function newSku() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `AI-${d}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

// 1단계: 사진 분석 → 초안 + 카테고리 후보 + 시세
app.post("/api/drafts", upload.array("photos", 12), wrap(async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: "사진을 1장 이상 올려주세요." });
  const notes = String(req.body?.notes || "").slice(0, 4000);

  const id = crypto.randomUUID();
  const images = files.map((f, i) => {
    const ext = { "image/png": "png", "image/webp": "webp", "image/gif": "gif" }[f.mimetype] || "jpg";
    const file = `${id}-${i}.${ext}`;
    fs.writeFileSync(path.join(store.UPLOAD_DIR, file), f.buffer);
    return { file, mime: f.mimetype };
  });

  const ai = await analyzePhotos(
    files.map((f) => ({ buffer: f.buffer, mime: f.mimetype })),
    { notes, marketplaceId: ebay.MARKETPLACE_ID, currency: ebay.MARKET.currency, language: ebay.MARKET.language },
  );

  // eBay 조회는 실패해도 초안은 저장 (eBay 미연결 상태에서도 글 작성은 가능)
  const warnings = [];
  const [cats, comps] = await Promise.allSettled([
    ebay.suggestCategories(ai.categoryQuery),
    ebay.searchComparables(ai.searchQuery),
  ]);
  if (cats.status === "rejected") warnings.push(`카테고리 추천 실패: ${cats.reason.message}`);
  if (comps.status === "rejected") warnings.push(`시세 조회 실패: ${comps.reason.message}`);
  const categories = cats.status === "fulfilled" ? cats.value : [];

  const settings = getSettings();
  const draft = store.putDraft({
    id,
    sku: newSku(),
    status: "draft",
    createdAt: new Date().toISOString(),
    notes,
    images,
    ai,
    categories,
    comps: comps.status === "fulfilled" ? comps.value : null,
    warnings,
    listing: {
      title: ai.title,
      description: ai.description,
      condition: ai.condition,
      conditionDescription: ai.conditionDescription,
      brand: ai.brand,
      mpn: ai.mpn,
      aspects: ai.aspects,
      price: ai.suggestedPrice,
      priceReasoning: ai.priceReasoning,
      quantity: settings.defaultQuantity || 1,
      bestOffer: Boolean(settings.bestOffer),
      categoryId: categories[0]?.id || "",
      categoryPath: categories[0]?.path || "",
    },
  });
  res.json(draft);
}));

// 2단계: 카테고리 필수 항목 + 시세 반영해 다듬기
app.post("/api/drafts/:id/refine", wrap(async (req, res) => {
  const draft = store.getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: "초안을 찾을 수 없습니다." });
  if (req.body?.listing) draft.listing = { ...draft.listing, ...req.body.listing };
  const { categoryId, categoryPath } = draft.listing;
  if (!categoryId) return res.status(400).json({ error: "카테고리를 먼저 선택하세요." });

  const aspects = await ebay.itemAspects(categoryId);
  const out = await refineListing({
    listing: draft.listing,
    categoryPath,
    aspects,
    comps: draft.comps,
    currency: ebay.MARKET.currency,
    notes: draft.notes,
  });
  draft.aspectSpec = aspects.filter((a) => a.required || a.usage === "RECOMMENDED").slice(0, 40);
  draft.missingRequired = out.missingRequired;
  draft.listing = {
    ...draft.listing,
    title: out.title,
    aspects: out.aspects,
    price: out.price,
    priceReasoning: out.priceReasoning,
  };
  draft.refined = true;
  res.json(store.putDraft(draft));
}));

app.put("/api/drafts/:id", (req, res) => {
  const draft = store.getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: "초안을 찾을 수 없습니다." });
  draft.listing = { ...draft.listing, ...(req.body?.listing || {}) };
  if (req.body?.comps) draft.comps = req.body.comps;
  res.json(store.putDraft(draft));
});

// 3단계: eBay에 사진 업로드 → 상품/오퍼 생성 → 게시
app.post("/api/drafts/:id/publish", wrap(async (req, res) => {
  const draft = store.getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: "초안을 찾을 수 없습니다." });
  if (req.body?.listing) draft.listing = { ...draft.listing, ...req.body.listing };
  const publish = req.body?.publish !== false;

  const l = draft.listing;
  if (!l.title || l.title.length > 80) return res.status(400).json({ error: "제목은 1~80자여야 합니다." });
  if (!(Number(l.price) > 0)) return res.status(400).json({ error: "가격을 입력하세요." });

  if (!draft.ebayImageUrls?.length) {
    draft.ebayImageUrls = [];
    for (const img of draft.images) {
      const buf = fs.readFileSync(path.join(store.UPLOAD_DIR, img.file));
      draft.ebayImageUrls.push(await ebay.uploadImage(buf, img.file, img.mime));
    }
    store.putDraft(draft);
  }

  try {
    const result = await ebay.publishListing(draft, getSettings(), { publish });
    draft.offerId = result.offerId;
    draft.result = result;
    draft.status = result.listingId ? "listed" : "offer_saved";
    draft.lastError = null;
    res.json(store.putDraft(draft));
  } catch (e) {
    draft.lastError = { message: e.message, details: e.details ?? null };
    store.putDraft(draft);
    throw e;
  }
}));

// ---- Errors ---------------------------------------------------------------
app.use((err, _req, res, _next) => {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || "서버 오류", details: err.details ?? null });
});

app.listen(PORT, HOST, () => {
  const s = ebay.configStatus();
  console.log(`eBay AI Assistant → http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`  eBay: ${s.env} / ${s.marketplaceId} (${s.currency}) — ${s.configured ? "키 설정됨" : "키 미설정 (.env 확인)"}`);
});
