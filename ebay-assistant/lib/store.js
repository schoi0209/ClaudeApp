// 아주 단순한 JSON 파일 저장소 (개인용 단일 사용자 앱이므로 DB 없이 충분)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(here, "..", "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function file(name) {
  return path.join(DATA_DIR, `${name}.json`);
}

export function load(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), "utf8"));
  } catch {
    return fallback;
  }
}

export function save(name, value) {
  const target = file(name);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, target);
}

// ---- Drafts -------------------------------------------------------------
export function listDrafts() {
  return Object.values(load("drafts", {})).sort((a, b) =>
    (b.updatedAt || "").localeCompare(a.updatedAt || ""),
  );
}

export function getDraft(id) {
  return load("drafts", {})[id] || null;
}

export function putDraft(draft) {
  const all = load("drafts", {});
  draft.updatedAt = new Date().toISOString();
  all[draft.id] = draft;
  save("drafts", all);
  return draft;
}

export function deleteDraft(id) {
  const all = load("drafts", {});
  const draft = all[id];
  delete all[id];
  save("drafts", all);
  for (const img of draft?.images || []) {
    fs.rm(path.join(UPLOAD_DIR, img.file), { force: true }, () => {});
  }
}
