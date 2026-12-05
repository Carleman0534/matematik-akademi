// "Öğretmenin öğrenci adına girdiği sonuç" işareti.
//
// Öğretmen hızlı cevap girişiyle bir öğrencinin sonucunu kaydettiğinde bu sonuç GEÇİCİ sayılır: öğrenci denemeyi
// kendisi gönderirse onun cevapları öğretmenin girdiği sonucun yerine geçer. Öğrencinin KENDİ sonucu ise korunur
// (ikinci gönderim reddedilir), böylece öğrenci kendi sonucunu tekrar tekrar değiştiremez.
//
// İşaret, exam_events tablosunda 'teacher_entry' olayıdır. Eski kayıtlar için (işaret yokken) yedek kural:
// oturum teslim edilmiş ama hiç başlatılmamışsa (started_at boş) bu sonucu yalnızca öğretmen girmiş olabilir,
// çünkü öğrenci denemeyi açarken oturum başlatılır.
import type { Database } from 'sql.js';

export const TEACHER_ENTRY_EVENT = 'teacher_entry';

type Param = string | number | null;

function first<T>(db: Database, sql: string, params: Param[]): T | null {
  const st = db.prepare(sql);
  st.bind(params);
  const row = st.step() ? (st.getAsObject() as unknown as T) : null;
  st.free();
  return row;
}

export function markTeacherEntry(db: Database, examId: string, studentId: string, teacherId: string): void {
  clearTeacherEntry(db, examId, studentId); // aynı çift için tek işaret
  try {
    db.run('INSERT INTO exam_events (id, exam_id, student_id, performed_by, event_type, details) VALUES (?, ?, ?, ?, ?, ?)',
      [globalThis.crypto.randomUUID(), examId, studentId, teacherId, TEACHER_ENTRY_EVENT, JSON.stringify({ at: new Date().toISOString() })]);
  } catch { /* olay tablosu yoksa yedek kural geçerli olur */ }
}

export function clearTeacherEntry(db: Database, examId: string, studentId: string): void {
  try { db.run('DELETE FROM exam_events WHERE exam_id = ? AND student_id = ? AND event_type = ?', [examId, studentId, TEACHER_ENTRY_EVENT]); } catch { /* yok say */ }
}

// Bu öğrencinin bu denemedeki teslim edilmiş sonucu öğretmenin girdiği (geçici) bir sonuç mu?
export function isTeacherEntered(db: Database, examId: string, studentId: string): boolean {
  const sess = first<{ submitted_at: string | null; started_at: string | null }>(
    db, 'SELECT submitted_at, started_at FROM exam_sessions WHERE exam_id = ? AND student_id = ? LIMIT 1', [examId, studentId]);
  if (!sess || !sess.submitted_at) return false;
  let marked = false;
  try {
    marked = Boolean(first(db, 'SELECT 1 AS x FROM exam_events WHERE exam_id = ? AND student_id = ? AND event_type = ? LIMIT 1', [examId, studentId, TEACHER_ENTRY_EVENT]));
  } catch { marked = false; }
  if (marked) return true;
  return !sess.started_at; // yedek kural: hiç başlatılmamış ama teslim edilmiş
}
