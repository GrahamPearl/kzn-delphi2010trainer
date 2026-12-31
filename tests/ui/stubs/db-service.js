// Test stub: reads task packs from disk and records "saved" submissions in memory.
import { readFileSync } from "node:fs";
export const MAX_SUBMISSIONS = 3;
const rd = (f) => JSON.parse(readFileSync(new URL(`../data/tasks/${f}`, import.meta.url), "utf8"));
export const loadTaskManifest = async () => rd("manifest.json");
export const loadTaskPack = async (f) => rd(f);
export async function findTask(id, mod) { for (const x of rd("manifest.json").modules) { if (mod && x.moduleId !== mod) continue; const pack = rd(x.file); const task = pack.tasks.find((t) => t.id === id); if (task) return { pack, task }; } return null; }
export const store = { saved: [], reviews: [], myReview: null };
export const getMySubmission = async () => null;
export const listMySubmissions = async () => [];
export const saveSubmission = async (p, meta, snap, suite, o) => { store.saved.push({ meta, suite, submit: !!o.submit, code: snap.unitCode }); return { attemptCount: o.submit ? 1 : 0, finalScorePct: suite?.scorePct ?? null }; };
export const getMyReview = async () => store.myReview;
export const saveReview = async (p, meta, pkg) => { store.reviews.push({ meta, pkg }); return { expireAt: new Date(Date.now() + 7 * 864e5), diffStats: { added: 1, removed: 0 } }; };
