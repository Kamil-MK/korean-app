import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCA11FdDoNWrM92hA_cxY2sHw33xy2nlsg",
  authDomain: "hahanguego.firebaseapp.com",
  projectId: "hahanguego",
  storageBucket: "hahanguego.firebasestorage.app",
  messagingSenderId: "243756080093",
  appId: "1:243756080093:web:b7534eeae5867e8616f434",
  measurementId: "G-1GK29SXDWE"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});

const googleProvider = new GoogleAuthProvider();
let currentUser = null;
let syncDebounceTimer = null;
let isHydratingFromCloud = false;

function setSyncStatus(text, color = "var(--text-light)") {
  const el = document.getElementById("firebase-sync-status");
  if (el) {
    el.textContent = text;
    el.style.color = color;
  }
}

function updateAuthUI(user) {
  const loggedOutBox = document.getElementById("auth-logged-out");
  const loggedInBox = document.getElementById("auth-logged-in");
  const emailLabel = document.getElementById("auth-user-email");
  const guestBanner = document.getElementById("guest-login-banner");

  if (user) {
    if (loggedOutBox) loggedOutBox.classList.add("hidden");
    if (loggedInBox) loggedInBox.classList.remove("hidden");
    if (emailLabel) emailLabel.textContent = user.email || user.displayName || user.uid;
    if (guestBanner) guestBanner.classList.add("hidden");
  } else {
    if (loggedInBox) loggedInBox.classList.add("hidden");
    if (loggedOutBox) loggedOutBox.classList.remove("hidden");
    if (emailLabel) emailLabel.textContent = "";
    if (guestBanner) guestBanner.classList.remove("hidden");
    setSyncStatus("Tryb lokalny (zaloguj się, aby synchronizować w chmurze).");
  }
}

function buildCloudPayload(user) {
  const state = window.__getAppState ? window.__getAppState() : {};
  const studyLog = typeof window.loadStudyLog === "function" ? window.loadStudyLog() : {};

  // Celowo pomijamy apiKey oraz dawne pola GitHuba
  const safeState = {
    dailyLimit: state.dailyLimit ?? 5,
    settings: state.settings || { hardMode: false },
    stats: state.stats || { storiesReadCount: 0, totalWordsRead: 0 },
    words: state.words || [],
    decks: state.decks || [{ id: 'default', name: 'Ogólna' }],
    flashcards: state.flashcards || [],
    grammarFlashcards: state.grammarFlashcards || [],
    grammarProductionCards: state.grammarProductionCards || [],
    library: state.library || [],
    grammarTree: state.grammarTree || [],
    history: state.history || {},
    sessionStats: state.sessionStats || {
      date: typeof window.getLocalToday === "function" ? window.getLocalToday() : "",
      again: [],
      hard: [],
      good: [],
      easy: []
    }
  };

  return {
    profile: {
      email: user.email || "",
      displayName: user.displayName || ""
    },
    state: safeState,
    dailyStudyLog: studyLog,
    updatedAt: Date.now()
  };
}

async function pushToCloudNow() {
  if (!currentUser || isHydratingFromCloud) return;
  try {
    setSyncStatus("Synchronizacja z chmurą...", "var(--text-dark)");
    const userRef = doc(db, "users", currentUser.uid);
    const payload = buildCloudPayload(currentUser);
    await setDoc(userRef, payload, { merge: true });
    setSyncStatus(`Zsynchronizowano: ${new Date().toLocaleTimeString("pl-PL")}`, "var(--success)");
  } catch (err) {
    console.error("Firestore save error:", err);
    setSyncStatus(`Błąd zapisu: ${err.message}`, "var(--danger)");
  }
}

function scheduleCloudSave() {
  if (!currentUser || isHydratingFromCloud) return;
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    pushToCloudNow();
  }, 500);
}

async function pullFromCloud(user) {
  isHydratingFromCloud = true;
  try {
    setSyncStatus("Pobieranie danych konta...", "var(--text-dark)");
    const userRef = doc(db, "users", user.uid);
    const snap = await getDoc(userRef);

    if (snap.exists()) {
      const data = snap.data();
      const currentLocal = window.__getAppState ? window.__getAppState() : {};
      const preservedApiKey = currentLocal.apiKey || "";

      if (data.state && typeof window.__setAppState === "function") {
        window.__setAppState({
          ...currentLocal,
          ...data.state,
          apiKey: preservedApiKey
        });
      }

      if (data.dailyStudyLog && typeof window.saveStudyLog === "function") {
        window.saveStudyLog(data.dailyStudyLog, true);
      }

      if (typeof window.ensureDataStructures === "function") window.ensureDataStructures();
      if (typeof window.saveState === "function") window.saveState(true);
      if (typeof window.refreshAllViewsAfterSync === "function") window.refreshAllViewsAfterSync();

      setSyncStatus(`Dane konta wczytane (${new Date().toLocaleTimeString("pl-PL")})`, "var(--success)");
    } else {
      isHydratingFromCloud = false;
      await pushToCloudNow();
      return;
    }
  } catch (err) {
    console.error("Firestore load error:", err);
    setSyncStatus(`Błąd pobierania: ${err.message}`, "var(--danger)");
  } finally {
    isHydratingFromCloud = false;
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  updateAuthUI(user);
  if (user) {
    await pullFromCloud(user);
  }
});

window.firebaseSync = {
  scheduleCloudSave,
  syncNow: pushToCloudNow,

  async loginWithGoogle() {
    try {
      setSyncStatus("Otwieranie logowania Google...", "var(--text-dark)");
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setSyncStatus(`Błąd logowania Google: ${err.message}`, "var(--danger)");
    }
  },

  async loginWithEmail() {
    const email = document.getElementById("auth-email")?.value.trim();
    const pass = document.getElementById("auth-password")?.value;
    if (!email || !pass) return alert("Podaj adres e-mail i hasło.");
    try {
      setSyncStatus("Logowanie...", "var(--text-dark)");
      await signInWithEmailAndPassword(auth, email, pass);
    } catch (err) {
      setSyncStatus(`Błąd logowania: ${err.message}`, "var(--danger)");
    }
  },

  async registerWithEmail() {
    const email = document.getElementById("auth-email")?.value.trim();
    const pass = document.getElementById("auth-password")?.value;
    if (!email || !pass || pass.length < 6) {
      return alert("Podaj poprawny e-mail i hasło (min. 6 znaków).");
    }
    try {
      setSyncStatus("Tworzenie konta...", "var(--text-dark)");
      await createUserWithEmailAndPassword(auth, email, pass);
    } catch (err) {
      setSyncStatus(`Błąd rejestracji: ${err.message}`, "var(--danger)");
    }
  },

  async logout() {
    try {
      await signOut(auth);
      currentUser = null;
      updateAuthUI(null);
    } catch (err) {
      setSyncStatus(`Błąd wylogowania: ${err.message}`, "var(--danger)");
    }
  }
};
