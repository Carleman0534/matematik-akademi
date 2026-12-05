// Öğrenci sonucunu geri alma (examResultDelete.ts) testleri: gerçek sql.js veritabanında, submit-student-exam'ın yazdığı kayıt biçimiyle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { deleteStudentResult, previewStudentResult, reverseTopicRow, tallyByTopic, topicKey } from './examResultDelete.ts';
import { clearTeacherEntry, isTeacherEntered, markTeacherEntry } from './teacherEntry.ts';

const SCHEMA = `
CREATE TABLE exams (id TEXT PRIMARY KEY, title TEXT);
CREATE TABLE pdf_documents (id TEXT PRIMARY KEY, title TEXT);
CREATE TABLE exam_results (id TEXT PRIMARY KEY, exam_id TEXT, student_id TEXT, correct_count INT, wrong_count INT, blank_count INT, net_score REAL, completed_at TEXT);
CREATE TABLE exam_answers (id TEXT PRIMARY KEY, session_id TEXT, exam_result_id TEXT, question_no INT, student_answer TEXT, is_correct INT, topic_name TEXT);
CREATE TABLE questions (id TEXT PRIMARY KEY, student_id TEXT);
CREATE TABLE question_attempts (id TEXT PRIMARY KEY, question_id TEXT);
CREATE TABLE review_schedules (id TEXT PRIMARY KEY, question_id TEXT);
CREATE TABLE smart_mistake_analyses (id TEXT PRIMARY KEY, student_id TEXT, exam_id TEXT, question_id TEXT);
CREATE TABLE post_exam_evaluations (id TEXT PRIMARY KEY, exam_id TEXT, student_id TEXT);
CREATE TABLE student_topic_performance (id TEXT PRIMARY KEY, student_id TEXT, topic_id TEXT, mastery_score REAL, solved_count INT, correct_count INT, wrong_count INT, status TEXT);
CREATE TABLE exam_assignments (id TEXT PRIMARY KEY, exam_id TEXT, student_id TEXT, assigned_by TEXT, due_at TEXT, status TEXT, UNIQUE(exam_id, student_id));
CREATE TABLE exam_sessions (id TEXT PRIMARY KEY, exam_id TEXT, student_id TEXT, started_at TEXT, deadline TEXT NOT NULL, submitted_at TEXT, current_q INT, pending_answers TEXT, pending_duration INT, progress_json TEXT, progress_count INT, transferred_at TEXT, UNIQUE(exam_id, student_id));
CREATE TABLE exam_events (id TEXT PRIMARY KEY, exam_id TEXT, student_id TEXT, performed_by TEXT, event_type TEXT, details TEXT);
`;

type Db = Awaited<ReturnType<typeof initSqlJs>>['Database']['prototype'];
const count = (db: Db, sql: string, p: (string | number)[] = []) => { const r = db.exec(sql, p); return Number(r[0]?.values[0][0] ?? 0); };

// submit-student-exam'ın bir öğrenci için yazdığı kayıtlar (cevaplar: 1 yanlış, 2 doğru, 3 boş; konu: 1-2 Üslü, 3 Olasılık)
function submitLike(db: Db, exam: string, stu: string, opt: { assignedBy: string; due?: string | null; keepSessionUnstarted?: boolean }) {
  const result = `result_${exam}_${stu}`;
  db.run('INSERT OR IGNORE INTO exams (id, title) VALUES (?, ?)', [exam, 'Deneme']);
  db.run('INSERT OR REPLACE INTO exam_assignments (id, exam_id, student_id, assigned_by, due_at, status) VALUES (?, ?, ?, ?, ?, ?)',
    [`assign_${exam}_${stu}`, exam, stu, opt.assignedBy, opt.due ?? null, 'completed']);
  db.run('INSERT OR REPLACE INTO exam_sessions (id, exam_id, student_id, started_at, deadline, submitted_at, current_q, pending_answers, progress_json, progress_count) VALUES (?, ?, ?, ?, ?, ?, 3, NULL, \'{"1":"A"}\', 1)',
    [`sess_${exam}_${stu}`, exam, stu, opt.keepSessionUnstarted ? null : '2026-12-01 10:00:00', '2026-12-01 10:00:00', '2026-12-01 10:00:00']);
  db.run('INSERT INTO exam_results VALUES (?, ?, ?, 1, 1, 1, 0.67, ?)', [result, exam, stu, '2026-12-01 10:00:00']);
  const ans: [number, string | null, number | null, string][] = [[1, 'A', 0, 'Üslü İfadeler'], [2, 'B', 1, 'Üslü İfadeler'], [3, null, null, 'Olasılık']];
  for (const [no, a, ok, topic] of ans) {
    db.run('INSERT INTO exam_answers VALUES (?, ?, ?, ?, ?, ?, ?)', [`ans_${result}_${no}`, `sess_${exam}_${stu}`, result, no, a, ok, topic]);
    if (ok !== 1) {
      db.run('INSERT INTO questions VALUES (?, ?)', [`wrong_${stu}_${exam}_q${no}`, stu]);
      db.run('INSERT INTO question_attempts VALUES (?, ?)', [`att_${exam}_${stu}_${no}`, `wrong_${stu}_${exam}_q${no}`]);
      db.run('INSERT INTO smart_mistake_analyses VALUES (?, ?, ?, ?)', [`sma_${stu}_${exam}_q${no}`, stu, exam, `q_${no}`]);
    }
  }
  db.run('INSERT INTO post_exam_evaluations VALUES (?, ?, ?)', [`eval_${exam}_${stu}`, exam, stu]);
}

test('konu hesabı: submit ile aynı anahtar; katkı geri alınır, kalan yoksa satır silinir', () => {
  assert.equal(topicKey(null), 'lgs_matematik');
  assert.equal(topicKey('Olasılık'), 'olasılık');
  assert.equal(topicKey('Çarpanlar ve Katlar'), 'çarpanlar_ve_katlar');
  const t = tallyByTopic([
    { questionNo: 1, isCorrect: 0, studentAnswer: 'A', topicName: 'Üslü İfadeler' },
    { questionNo: 2, isCorrect: 1, studentAnswer: 'B', topicName: 'Üslü İfadeler' },
    { questionNo: 3, isCorrect: null, studentAnswer: null, topicName: 'Olasılık' },
  ]);
  assert.deepEqual(t[topicKey('Üslü İfadeler')], { total: 2, correct: 1, wrong: 1 });
  assert.deepEqual(t[topicKey('Olasılık')], { total: 1, correct: 0, wrong: 0 });
  assert.deepEqual(reverseTopicRow({ solved: 10, correct: 7, wrong: 3 }, { total: 2, correct: 1, wrong: 1 }), { solved: 8, correct: 6, wrong: 2, mastery: 75 });
  assert.equal(reverseTopicRow({ solved: 2, correct: 1, wrong: 1 }, { total: 2, correct: 1, wrong: 1 }), null);
  assert.deepEqual(reverseTopicRow({ solved: 1, correct: 0, wrong: 0 }, { total: 5, correct: 3, wrong: 1 }), null); // eksiye düşmez
});

test('sonuç silme: öğretmenin atadığı deneme sıfırlanır, yalnızca bu öğrenci+deneme temizlenir', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(SCHEMA);
  // Aynı sınav, iki öğrenci; kimlikler LIKE joker karakteriyle (_) çakışabilecek biçimde seçildi
  submitLike(db, 'exam_1', 'student_a', { assignedBy: 'teacher1', due: '2026-12-20T20:00:00.000Z' });
  submitLike(db, 'exam_1', 'studentXa', { assignedBy: 'teacher1' });
  submitLike(db, 'exam_2', 'student_a', { assignedBy: 'teacher1' }); // aynı öğrencinin başka denemesi
  const topic = (stu: string) => [`perf_${stu}_${topicKey('Üslü İfadeler')}`, stu, 'x', 90, 6, 5, 1, 'good'] as const;
  db.run('INSERT INTO student_topic_performance VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [...topic('student_a')]); // 2 deneme + önceki çalışmalar
  db.run('INSERT INTO student_topic_performance VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [`perf_student_a_olasılık`, 'student_a', 'y', 0, 1, 0, 0, 'good']);

  const before = previewStudentResult(db, 'exam_1', 'student_a');
  assert.equal(before.exists, true);
  assert.deepEqual([before.correctCount, before.wrongCount, before.blankCount, before.answerCount], [1, 1, 1, 3]);
  assert.equal(before.wrongPoolCount, 2, 'LIKE joker karakteri başka öğrencinin kayıtlarını saymamalı');
  assert.equal(before.assignedBy, 'teacher1');

  const s = deleteStudentResult(db, 'exam_1', 'student_a', 'teacher1');
  assert.deepEqual(s, { results: 1, answers: 3, wrongPoolQuestions: 2, mistakeAnalyses: 2, evaluations: 1, topicRowsUpdated: 1, topicRowsRemoved: 1, assignment: 'reset' });

  // Silinenler
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_results WHERE student_id = 'student_a' AND exam_id = 'exam_1'"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_answers WHERE exam_result_id = 'result_exam_1_student_a'"), 0);
  // Tam kimliklerle denetle (LIKE'ın "_" jokeri çakışan öğrenci kimliğini de eşler)
  assert.equal(count(db, "SELECT COUNT(*) FROM questions WHERE id IN ('wrong_student_a_exam_1_q1', 'wrong_student_a_exam_1_q2', 'wrong_student_a_exam_1_q3')"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM question_attempts WHERE question_id IN ('wrong_student_a_exam_1_q1', 'wrong_student_a_exam_1_q3')"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM smart_mistake_analyses WHERE student_id = 'student_a' AND exam_id = 'exam_1'"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM post_exam_evaluations WHERE student_id = 'student_a' AND exam_id = 'exam_1'"), 0);
  // Konu istatistiği: 6 → 4 çözülmüş, 5 → 4 doğru, 1 → 0 yanlış, başarı yeniden hesaplanır; katkısı kalmayan satır silinir
  const perf = db.exec(`SELECT solved_count, correct_count, wrong_count, mastery_score FROM student_topic_performance WHERE id = 'perf_student_a_${topicKey('Üslü İfadeler')}'`)[0].values[0];
  assert.deepEqual(perf, [4, 4, 0, 100]);
  assert.equal(count(db, "SELECT COUNT(*) FROM student_topic_performance WHERE id = 'perf_student_a_olasılık'"), 0);
  // Deneme yeniden çözülebilir: atama 'assigned', oturum başlamamış, son tarih atamadaki tarih, taslaklar temiz
  assert.equal(db.exec("SELECT status FROM exam_assignments WHERE exam_id = 'exam_1' AND student_id = 'student_a'")[0].values[0][0], 'assigned');
  assert.deepEqual(db.exec("SELECT started_at, submitted_at, deadline, progress_json, progress_count FROM exam_sessions WHERE exam_id = 'exam_1' AND student_id = 'student_a'")[0].values[0],
    [null, null, '2026-12-20T20:00:00.000Z', null, 0]);
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_events WHERE event_type = 'result_deleted' AND student_id = 'student_a'"), 1);

  // Dokunulmayanlar: çakışan kimlikli öğrenci, aynı öğrencinin başka denemesi, exams satırı
  for (const [stu, exam] of [['studentXa', 'exam_1'], ['student_a', 'exam_2']]) {
    assert.equal(count(db, 'SELECT COUNT(*) FROM exam_results WHERE student_id = ? AND exam_id = ?', [stu, exam]), 1, `${stu}/${exam} sonucu korunmalı`);
    assert.equal(count(db, 'SELECT COUNT(*) FROM exam_answers WHERE exam_result_id = ?', [`result_${exam}_${stu}`]), 3);
    assert.equal(count(db, 'SELECT COUNT(*) FROM questions WHERE id IN (?, ?)', [`wrong_${stu}_${exam}_q1`, `wrong_${stu}_${exam}_q3`]), 2);
    assert.equal(count(db, 'SELECT COUNT(*) FROM post_exam_evaluations WHERE student_id = ? AND exam_id = ?', [stu, exam]), 1);
  }
  assert.equal(count(db, "SELECT COUNT(*) FROM exams WHERE id = 'exam_1'"), 1);

  // Silinmiş sonuç artık yok; ikinci silme zararsız
  assert.equal(previewStudentResult(db, 'exam_1', 'student_a').exists, false);
  assert.equal(deleteStudentResult(db, 'exam_1', 'student_a', 'teacher1').results, 0);
});

test('sonuç silme: sonuç kaydedilirken otomatik oluşan ("system") atama ve oturum tamamen kaldırılır', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(SCHEMA);
  submitLike(db, 'exam_9', 'stu_1', { assignedBy: 'system' });
  const s = deleteStudentResult(db, 'exam_9', 'stu_1', 'teacher1');
  assert.equal(s.assignment, 'removed');
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_assignments WHERE exam_id = 'exam_9'"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_sessions WHERE exam_id = 'exam_9'"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_results WHERE exam_id = 'exam_9'"), 0);
});

test('öğretmen girişi işareti: işaretli ya da hiç başlatılmamış teslim geçici sayılır; öğrencinin kendi sonucu sayılmaz', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(SCHEMA);
  const session = (id: string, stu: string, started: string | null, submitted: string | null) =>
    db.run('INSERT INTO exam_sessions (id, exam_id, student_id, started_at, deadline, submitted_at, current_q) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [id, 'ex', stu, started, 'x', submitted]);
  session('s1', 'oturumsuz', null, null);                                   // henüz teslim yok
  session('s2', 'ogrenci_kendi', '2026-12-01 10:00:00', '2026-12-01 10:30:00'); // öğrencinin kendi sonucu
  session('s3', 'isaretli', '2026-12-01 10:00:00', '2026-12-01 10:30:00');      // başlatılmış ama öğretmen girdi (işaretli)
  session('s4', 'eski_kayit', null, '2026-12-01 10:30:00');                    // işaret yok, hiç başlatılmamış: yedek kural
  markTeacherEntry(db, 'ex', 'isaretli', 'teacher1');
  assert.equal(isTeacherEntered(db, 'ex', 'oturumsuz'), false);
  assert.equal(isTeacherEntered(db, 'ex', 'ogrenci_kendi'), false, 'öğrencinin kendi sonucu değiştirilemez');
  assert.equal(isTeacherEntered(db, 'ex', 'isaretli'), true);
  assert.equal(isTeacherEntered(db, 'ex', 'eski_kayit'), true);
  assert.equal(isTeacherEntered(db, 'ex', 'hic_oturum_yok'), false);

  // İşaret tek: tekrar işaretlemek çoğaltmaz; temizleyince geçici sayılmaz
  markTeacherEntry(db, 'ex', 'isaretli', 'teacher2');
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_events WHERE student_id = 'isaretli' AND event_type = 'teacher_entry'"), 1);
  clearTeacherEntry(db, 'ex', 'isaretli');
  assert.equal(isTeacherEntered(db, 'ex', 'isaretli'), false);

  // Sonuç silinince işaret de kalkar: sonradan gelen öğrenci sonucu yanlışlıkla geçici sayılmaz
  markTeacherEntry(db, 'ex', 'ogrenci_kendi', 'teacher1');
  assert.equal(isTeacherEntered(db, 'ex', 'ogrenci_kendi'), true);
  deleteStudentResult(db, 'ex', 'ogrenci_kendi', 'teacher1');
  assert.equal(count(db, "SELECT COUNT(*) FROM exam_events WHERE student_id = 'ogrenci_kendi' AND event_type = 'teacher_entry'"), 0);
});

test('sonuç silme: anahtarsız teslim edilmiş (puanlanmamış) cevaplar da sonuç sayılır ve temizlenir', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(SCHEMA);
  db.run("INSERT INTO exam_assignments VALUES ('a1', 'ex', 'st', 'teacher1', NULL, 'in_progress')");
  db.run("INSERT INTO exam_sessions (id, exam_id, student_id, started_at, deadline, submitted_at, current_q, pending_answers) VALUES ('s1', 'ex', 'st', '2026-12-01 10:00:00', 'x', '2026-12-01 10:30:00', 1, '{\"1\":\"A\"}')");
  assert.equal(previewStudentResult(db, 'ex', 'st').exists, true);
  deleteStudentResult(db, 'ex', 'st', 'teacher1');
  assert.deepEqual(db.exec("SELECT submitted_at, pending_answers, started_at FROM exam_sessions WHERE id = 's1'")[0].values[0], [null, null, null]);
  assert.equal(previewStudentResult(db, 'ex', 'st').exists, false);
});
