// Test stub: pretends a signed-in learner so ide-ui.js can run without Firebase.
export async function requireRole() { return { uid: "u1", role: "student", displayName: "Test Learner", classId: "c1", teacherUid: "t1", schoolId: "s1", districtId: "d1" }; }
export async function logout() { globalThis.__LOGOUTS = (globalThis.__LOGOUTS ?? 0) + 1; }
