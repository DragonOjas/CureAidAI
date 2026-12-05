import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  Unsubscribe,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { ChatMessageItem, ChatSession, ReminderItem } from "@/types/chat";

function sanitizeMessageForFirestore(msg: ChatMessageItem): ChatMessageItem {
  const clean: ChatMessageItem = {
    id: msg.id,
    role: msg.role,
    content: msg.content,
    timestamp: msg.timestamp,
  };
  if (msg.structured) {
    clean.structured = {
      clinical_explanation: msg.structured.clinical_explanation,
      caregiver_action_plan: msg.structured.caregiver_action_plan,
      ...(msg.structured.biometrics
        ? { biometrics: msg.structured.biometrics }
        : {}),
    };
  }
  if (msg.image) {
    clean.image = {
      name: msg.image.name,
      previewUrl:
        msg.image.previewUrl.length > 400_000 ? "" : msg.image.previewUrl,
    };
  }
  if (msg.pdf) {
    clean.pdf = {
      name: msg.pdf.name,
      pageCount: msg.pdf.pageCount,
    };
  }
  return clean;
}

export function subscribeToUserSessions(
  uid: string,
  onUpdate: (sessions: ChatSession[]) => void
): Unsubscribe {
  if (!db) return () => {};

  const sessionsRef = collection(db, "users", uid, "sessions");
  const q = query(sessionsRef, orderBy("updatedAt", "desc"));

  return onSnapshot(q, (snapshot) => {
    const items: ChatSession[] = snapshot.docs.map(
      (docSnap) => docSnap.data() as ChatSession
    );
    onUpdate(items);
  });
}

export async function saveUserSession(
  uid: string,
  session: ChatSession
): Promise<void> {
  if (!db) return;
  const sessionDoc = doc(db, "users", uid, "sessions", session.id);
  await setDoc(sessionDoc, {
    id: session.id,
    title: session.title,
    updatedAt: session.updatedAt,
    messages: session.messages.map(sanitizeMessageForFirestore),
  });
}

export async function deleteUserSession(
  uid: string,
  sessionId: string
): Promise<void> {
  if (!db) return;
  await deleteDoc(doc(db, "users", uid, "sessions", sessionId));
}

export function subscribeToUserReminders(
  uid: string,
  onUpdate: (reminders: ReminderItem[]) => void
): Unsubscribe {
  if (!db) return () => {};

  const remindersRef = collection(db, "users", uid, "reminders");
  const q = query(remindersRef, orderBy("targetTime", "asc"));

  return onSnapshot(q, (snapshot) => {
    const items: ReminderItem[] = snapshot.docs
      .map((docSnap) => docSnap.data() as ReminderItem)
      .filter((r) => new Date(r.targetTime).getTime() > Date.now());
    onUpdate(items);
  });
}

export async function saveUserReminder(
  uid: string,
  reminder: ReminderItem
): Promise<void> {
  if (!db) return;
  await setDoc(doc(db, "users", uid, "reminders", reminder.id), reminder);
}

export async function deleteUserReminder(
  uid: string,
  reminderId: string
): Promise<void> {
  if (!db) return;
  await deleteDoc(doc(db, "users", uid, "reminders", reminderId));
}
