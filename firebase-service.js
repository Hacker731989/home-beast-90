import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCJv5qBYiAPWXlF46_N4DyFE7WjQB_qFvs",
  authDomain: "home-beast-pro.firebaseapp.com",
  projectId: "home-beast-pro",
  storageBucket: "home-beast-pro.firebasestorage.app",
  messagingSenderId: "936971243120",
  appId: "1:936971243120:web:28fc1a3553566d1def6eb5",
  measurementId: "G-9ES7SWTGEX"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export function formatFirebaseError(err, lang = "ar") {
  const code = err?.code || "";
  const isAr = lang === "ar";
  if (code === "auth/unauthorized-domain") {
    return isAr
      ? "⚠️ لازم تضيف دومين موقعك (hacker731989.github.io) في Firebase → المصادقة → الإعدادات → النطاقات المعتمدة (Authorized domains) عشان تسجيل الدخول بـ Google يشتغل!"
      : "⚠️ Please add your domain (hacker731989.github.io) under Firebase → Authentication → Settings → Authorized domains.";
  }
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return isAr ? "البريد الإلكتروني أو كلمة المرور غير صحيحة." : "Invalid email or password.";
  }
  if (code === "auth/email-already-in-use") {
    return isAr ? "البريد الإلكتروني مسجّل بالفعل! جرّب تسجيل الدخول." : "This email is already registered. Try signing in.";
  }
  if (code === "auth/weak-password") {
    return isAr ? "كلمة المرور ضعيفة — اكتب 6 أحرف أو أرقام على الأقل." : "Password should be at least 6 characters.";
  }
  if (code === "auth/invalid-email") {
    return isAr ? "صيغة البريد الإلكتروني غير صحيحة." : "Please enter a valid email address.";
  }
  if (code === "auth/popup-closed-by-user") {
    return isAr ? "تم إغلاق نافذة الدخول قبل الاكتمال." : "Sign-in window was closed.";
  }
  if (code === "auth/network-request-failed") {
    return isAr ? "مشكلة في اتصال الإنترنت — تأكد من الشبكة وحاول تاني." : "Network error — please check your internet connection.";
  }
  return (isAr ? "حدث خطأ: " : "Error: ") + (err?.message || code);
}

export async function loginWithGoogle() {
  try {
    const res = await signInWithPopup(auth, googleProvider);
    return res.user;
  } catch (err) {
    if (err?.code === "auth/popup-blocked") {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function checkGoogleRedirect() {
  try {
    const res = await getRedirectResult(auth);
    return res?.user || null;
  } catch (err) {
    console.warn("Redirect check:", err);
    return null;
  }
}

export async function registerWithEmail(name, email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (name && name.trim()) {
    await updateProfile(cred.user, { displayName: name.trim() });
  }
  return cred.user;
}

export async function loginWithEmail(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function resetUserPassword(email) {
  await sendPasswordResetEmail(auth, email);
}

export async function logoutUser() {
  await signOut(auth);
}

export function subscribeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export async function loadCloudUserState(uid) {
  try {
    const ref = doc(db, "users", uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data().appState || null;
    }
    return null;
  } catch (err) {
    console.warn("Firestore load warning:", err);
    return null;
  }
}

export async function saveCloudUserState(uid, appState, userMeta = {}) {
  try {
    const ref = doc(db, "users", uid);
    await setDoc(
      ref,
      {
        appState,
        displayName: userMeta.displayName || "",
        email: userMeta.email || "",
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
    return true;
  } catch (err) {
    console.warn("Firestore save warning:", err);
    return false;
  }
}
