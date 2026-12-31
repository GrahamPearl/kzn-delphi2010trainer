const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const serviceAccountPath = process.env.SERVICE_ACCOUNT_PATH || "./service-account.json";
const serviceAccount = require(serviceAccountPath);

initializeApp({
  credential: cert(serviceAccount),
});

const auth = getAuth();
const db = getFirestore();

async function seedAdmin() {
  const username = "admin";
  const authEmail = `${username}@inft.local`;
  const contactEmail = "pearlg@hhs.co.za";
  const password = process.env.ADMIN_PASSWORD;
  const districtId = process.env.DISTRICT_ID || "default";

  if (!password || password.length < 8) {
    throw new Error("Set ADMIN_PASSWORD (at least 8 characters) before running.");
  }

  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(authEmail);
    console.log(`Auth user already exists: ${userRecord.uid}`);
  } catch (err) {
    if (err.code === "auth/user-not-found") {
      userRecord = await auth.createUser({
        email: authEmail,
        password,
        displayName: contactEmail,
        disabled: false,
      });
      console.log(`Created Auth user: ${userRecord.uid} (${authEmail})`);
    } else {
      throw err;
    }
  }

  await db.collection("users").doc(userRecord.uid).set(
    {
      role: "admin",
      username,
      displayName: contactEmail,
      email: contactEmail,
      districtId,
      mustChangePassword: false,
      disabled: false,
    },
    { merge: true }
  );

  console.log(`Wrote Firestore profile at users/${userRecord.uid}`);
}

seedAdmin().catch((err) => {
  console.error("Failed to create admin account:", err);
  process.exitCode = 1;
});