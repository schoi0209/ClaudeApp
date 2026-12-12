// eBay 키 확인: 앱 토큰 발급 → 카테고리 추천 API 호출 (사용자 로그인 없이 동작)
// 실행: npm run check:ebay
import * as ebay from "../lib/ebay.js";

const s = ebay.configStatus();
console.log(`환경: ${s.env} / 마켓: ${s.marketplaceId}`);
if (!process.env.EBAY_CLIENT_ID || !process.env.EBAY_CLIENT_SECRET) {
  console.error("✗ .env에 EBAY_CLIENT_ID / EBAY_CLIENT_SECRET이 없습니다.");
  process.exit(1);
}
try {
  const cats = await ebay.suggestCategories("nintendo switch");
  console.log(`✓ Client ID / Secret 정상 — 카테고리 추천 ${cats.length}개 (예: ${cats[0]?.path || "없음"})`);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(1);
}
console.log(process.env.EBAY_RUNAME ? "✓ RuName 설정됨" : "! EBAY_RUNAME이 비어 있습니다 — 계정 연결(OAuth)에 필요합니다.");
console.log(process.env.ANTHROPIC_API_KEY ? "✓ ANTHROPIC_API_KEY 설정됨" : "! ANTHROPIC_API_KEY가 비어 있습니다 — 판매글 생성에 필요합니다.");
