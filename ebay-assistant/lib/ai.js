// Claude 비전으로 상품 사진을 분석해 eBay 판매글 초안을 만들고,
// 카테고리 필수 항목(item specifics)과 시세 데이터를 반영해 다듬는다.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const client = new Anthropic(); // ANTHROPIC_API_KEY 환경변수 사용

export const CONDITIONS = [
  "NEW",
  "NEW_OTHER",
  "NEW_WITH_DEFECTS",
  "LIKE_NEW",
  "CERTIFIED_REFURBISHED",
  "SELLER_REFURBISHED",
  "USED_EXCELLENT",
  "USED_VERY_GOOD",
  "USED_GOOD",
  "USED_ACCEPTABLE",
  "FOR_PARTS_OR_NOT_WORKING",
];

const Aspect = z.object({
  name: z.string().describe("eBay item specific name, e.g. Brand, Model, Color, Size"),
  values: z.array(z.string()),
});

const ListingDraft = z.object({
  productName: z.string().describe("짧은 상품명 (한국어) - 사용자가 목록에서 알아보기 위한 용도"),
  title: z.string().describe("eBay listing title, max 80 characters, keyword-rich, no ALL CAPS or emoji"),
  description: z
    .string()
    .describe("Listing description as simple HTML (<p>, <ul>, <li>, <b>, <br>). Honest, scannable, mentions flaws seen in photos."),
  condition: z.enum(CONDITIONS),
  conditionDescription: z.string().describe("Short note about visible wear/defects (English). Empty string if new."),
  brand: z.string().describe("Brand if identifiable, else empty string"),
  mpn: z.string().describe("Manufacturer part / model number if visible, else empty string"),
  aspects: z.array(Aspect).describe("Item specifics you can determine from the photos/notes"),
  categoryQuery: z.string().describe("2-5 word English query to look up the eBay category, e.g. 'nintendo switch console'"),
  searchQuery: z.string().describe("English query to find comparable listings on eBay for pricing"),
  suggestedPrice: z.number().describe("Suggested fixed price in the marketplace currency"),
  priceReasoning: z.string().describe("가격 근거 (한국어, 1-2문장)"),
  sellerChecklist: z
    .array(z.string())
    .describe("판매자가 등록 전 직접 확인해야 할 사항 (한국어). 예: '하단 라벨의 모델 번호 확인', '구성품 누락 여부'"),
  confidence: z.enum(["high", "medium", "low"]).describe("How confident you are in the product identification"),
});

const Refinement = z.object({
  aspects: z.array(Aspect).describe("Complete item specifics for the chosen category, using allowed values where provided"),
  missingRequired: z.array(z.string()).describe("Required aspect names you could not determine (seller must fill)"),
  price: z.number().describe("Recommended fixed price in marketplace currency"),
  priceReasoning: z.string().describe("가격 근거 (한국어, 1-2문장, 시세 데이터 언급)"),
  title: z.string().describe("Improved title (max 80 chars) using category-relevant keywords"),
});

const SYSTEM = `You are an expert eBay reseller and listing copywriter.
You look at product photos and write listings that sell: accurate, keyword-rich titles, honest condition notes, and clear descriptions.
Rules:
- Never invent specs, model numbers, or accessories you cannot see or that the seller did not mention. If unsure, leave the field empty and add an item to sellerChecklist.
- Point out visible scratches, stains, wear, or missing parts in conditionDescription and the description.
- Title: max 80 characters. Order: Brand + Model + key attributes (size/color/capacity) + condition cue if useful.
- Listing text (title, description, aspects) is in the marketplace language. Fields marked 한국어 are written in Korean for the seller.
- Do not mention shipping, returns or payment terms in the description; those come from the seller's business policies.`;

async function parse(format, { system, content, maxTokens = 16000 }) {
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    // 정책 분류기가 거절하면 서버가 다른 모델로 자동 재시도
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format },
    system,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") {
    throw new Error(`AI가 요청을 거절했습니다: ${response.stop_details?.explanation || "사유 미상"}`);
  }
  if (response.stop_reason === "max_tokens") throw new Error("AI 응답이 너무 길어 잘렸습니다. 다시 시도해 주세요.");
  if (!response.parsed_output) throw new Error("AI 응답을 해석하지 못했습니다. 다시 시도해 주세요.");
  return response.parsed_output;
}

export async function analyzePhotos(images, { notes, marketplaceId, currency, language }) {
  const content = [
    ...images.map((img, i) => [
      { type: "text", text: `Photo ${i + 1}:` },
      { type: "image", source: { type: "base64", media_type: img.mime, data: img.buffer.toString("base64") } },
    ]).flat(),
    {
      type: "text",
      text: [
        `Marketplace: ${marketplaceId} (currency ${currency}, listing language ${language}).`,
        notes ? `Seller notes (may be in Korean; trust them over guesses):\n${notes}` : "No seller notes.",
        "Create the listing draft.",
      ].join("\n\n"),
    },
  ];
  const draft = await parse(betaZodOutputFormat(ListingDraft), { system: SYSTEM, content });
  draft.title = draft.title.slice(0, 80);
  return draft;
}

export async function refineListing({ listing, categoryPath, aspects, comps, currency, notes }) {
  const aspectSpec = aspects
    .filter((a) => a.required || a.usage === "RECOMMENDED")
    .slice(0, 40)
    .map((a) => ({
      name: a.name,
      required: a.required,
      selectionOnly: a.mode === "SELECTION_ONLY",
      multi: a.multi,
      allowedValues: a.values.slice(0, 25),
    }));
  const compSummary = comps?.count
    ? {
        activeListingsFound: comps.total,
        low10pct: comps.low,
        median: comps.median,
        high90pct: comps.high,
        examples: comps.items.slice(0, 8).map((c) => `${c.price} ${c.currency} | ${c.condition || "?"} | ${c.title}`),
      }
    : "No comparable listings found.";

  const text = `Current draft listing (JSON):
${JSON.stringify(
  {
    title: listing.title,
    condition: listing.condition,
    conditionDescription: listing.conditionDescription,
    brand: listing.brand,
    mpn: listing.mpn,
    aspects: listing.aspects,
    description: listing.description,
    suggestedPrice: listing.price,
  },
  null,
  2,
)}

${notes ? `Seller notes:\n${notes}\n` : ""}
Chosen eBay category: ${categoryPath}
Category item specifics (required + recommended):
${JSON.stringify(aspectSpec, null, 2)}

Comparable ACTIVE listings on eBay (asking prices, currency ${currency}):
${JSON.stringify(compSummary, null, 2)}

Tasks:
1. Produce the full aspects list for this category. Keep facts from the draft; for selectionOnly aspects use exactly one of allowedValues. Leave out aspects you cannot determine and list required ones in missingRequired.
2. Recommend a competitive fixed price. Active listings are asking prices, so a realistic sell price is usually at or slightly below the median for the same condition.
3. Improve the title if category keywords help (max 80 chars).`;

  const out = await parse(betaZodOutputFormat(Refinement), { system: SYSTEM, content: [{ type: "text", text }] });
  out.title = out.title.slice(0, 80);
  return out;
}
