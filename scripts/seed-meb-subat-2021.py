import base64, json, os, shutil, sqlite3, sys, uuid
import numpy as np
import pymupdf
from PIL import Image

SRC_PDF = r'C:\Users\user\Downloads\02_SUBAT_SAYISAL_ORNEK_SORULAR_63358.pdf'
ROOT = r'C:\Users\user\OneDrive\Desktop\Matematik Akademik'
DB = os.path.join(ROOT, 'data', 'app.db')
IMG_DIR = os.path.join(ROOT, 'public', 'uploads', 'questions', 'meb_subat_2021')
IMG_URL = '/uploads/questions/meb_subat_2021'
TEACHER_ID = '170c1e8f-52b4-440e-b605-ec974fa1d56b'  # Yasin Öğretmen (12 Aralık PDF'ini yükleyen hesap)
TITLE = 'MEB Matematik Örnek Sorular (Şubat 2021)'
FILE_NAME = '02_SUBAT_SAYISAL_ORNEK_SORULAR_MAT.pdf'
ANSWER_KEY = '1.C 2.B 3.D 4.C 5.B 6.B 7.B 8.D 9.B 10.B'

# (no, sayfa [MAT pdf içinde], konu id, konu adı, zorluk, soru tipi, cevap, metin, şıklar, çözüm)
Q = [
 (1, 2, 'top_uslu_ifadeler', 'Üslü İfadeler', 3, 'yeni_nesil', 'C',
  "Bir dönem kullanılan kağıt paraların arka yüzlerinde Mehmet Akif Ersoy, Fatih Sultan Mehmet, Mimar Sinan, Mevlâna Celaleddin Rumi portrelerinden biri ya da İzmir Saat Kulesi resmi bulunmaktaydı. Barış Manço 'Anahtar' şarkısında bu paraların değerleri için: 'Beş Akif bir saat kulesi, İki kule bir Fatih, Beş Fatih bir Mevlâna, İki Mevlâna bir Sinan' demiştir.\nHasan Amca evi satın almak için üzerinde Mimar Sinan portresi olan kağıt paralardan 2⁹ tane ödemiştir. Buna göre aynı dönemde üzerinde Mehmet Akif Ersoy portresi olan kağıt paralardan kaç tane ödemesi gerekirdi?",
  {'A': '5,12 · 10⁵', 'B': '2,56 · 10⁵', 'C': '5,12 · 10⁴', 'D': '2,56 · 10⁴'},
  "Paraları Akif cinsinden yazalım:\n• 1 Saat Kulesi = 5 Akif\n• 1 Fatih = 2 Kule = 10 Akif\n• 1 Mevlâna = 5 Fatih = 50 Akif\n• 1 Sinan = 2 Mevlâna = 100 Akif\n\n2⁹ Sinan = 512 · 100 = 51 200 Akif = 5,12 · 10⁴\n\nCevap: C"),
 (2, 2, 'top_cebirsel_ifadeler', 'Cebirsel İfadeler ve Özdeşlikler', 3, 'geometrik_gorsel', 'B',
  "Aras, Şekil 1'de verilen (ön yüzü x cm'ye 2x cm olan) dikdörtgenler prizması biçimindeki boş meyve suyu kutusunu geniş yüzeylerinden bastırarak Şekil 2'deki hâle getirmiştir. Şekil 2'de yan yüzler her iki yanda 2 cm, üstte ve altta 2 cm genişlikte açılmıştır.\nBuna göre meyve suyu kutusunun Şekil 2'deki hâlinin dikdörtgen biçimindeki ön yüzünün santimetrekare cinsinden alanı aşağıdaki cebirsel ifadelerden hangisine özdeştir?",
  {'A': '4(x² + 6x + 8)', 'B': '2(x² + 6x + 8)', 'C': '4(x² + 3x + 2)', 'D': '2(x² + 3x + 2)'},
  "Kutu bastırılınca yan yüzler ve üst/alt yüzler ikiye katlanıp her kenara 2 cm ekler.\n• Yeni en: x + 2 + 2 = x + 4\n• Yeni boy: 2x + 2 + 2 = 2x + 4\n\nAlan = (x + 4)(2x + 4) = 2x² + 12x + 16 = 2(x² + 6x + 8)\n\nCevap: B"),
 (3, 3, 'top_karekoklu_ifadeler', 'Kareköklü İfadeler', 3, 'geometrik_gorsel', 'D',
  "Çevresi 60√2 cm olan dikdörtgen biçimindeki bir karton 50 eş kareye bölünüp bu karelerden bazıları kırmızıya boyanmıştır. Yanlışlıkla bir kısmı yırtılan kartonun kalan bölümünde 5 satır görünmekte ve 7 kare kırmızıdır.\nKarton üzerinde boyanan tüm karelerin alanları toplamı 160 cm² olduğuna göre kartonun yırtılan kısmında kaç tane boyanmış kare vardır?",
  {'A': '3', 'B': '9', 'C': '11', 'D': '13'},
  "Karton 5 satır kare içeriyor, 50 kare olduğuna göre 10 sütun vardır.\nBir karenin kenarı a ise çevre = 2(10a + 5a) = 30a = 60√2 → a = 2√2 cm.\nBir karenin alanı = (2√2)² = 8 cm².\nBoyalı kare sayısı = 160 ÷ 8 = 20.\nKalan bölümde görünen boyalı kareler: 1 + 2 + 1 + 1 + 2 = 7.\nYırtılan kısımdaki boyalı kare = 20 − 7 = 13\n\nCevap: D"),
 (4, 3, 'top_karekoklu_ifadeler', 'Kareköklü İfadeler', 3, 'geometrik_gorsel', 'C',
  "Bir havuzun etrafına her birinin alanı √0,0625 m² olan kare biçimindeki 200 tane taş tek sıra hâlinde, aralarında boşluk olmadan dizilmiştir.\nBuna göre köşeleri A, B, C, D olarak isimlendirilen (taşların dış köşelerinden oluşan) dikdörtgen biçimindeki bölgenin çevresinin uzunluğu kaç metredir?",
  {'A': '98', 'B': '100', 'C': '102', 'D': '104'},
  "Bir taşın alanı √0,0625 = 0,25 m² → kenarı √0,25 = 0,5 m.\nTek sıra hâlinde dizilen n taşlık bir çerçevenin dış çevresi (n + 4) taş kenarı kadardır (köşe taşları dış çevreye 2 kenar verir).\nDış çevre = (200 + 4) · 0,5 = 102 m\n\nCevap: C"),
 (5, 4, 'top_veri_analizi', 'Veri Analizi', 4, 'grafik_tablo', 'B',
  "A, B, C barajlarının 2020 yılı doluluk oranları: Ocak 2020'de A %30, B %20, C %25; Aralık 2020'de A %10, B %15, C %20.\nOcak 2020'de barajlardaki toplam su miktarının dağılımını gösteren daire grafiğinde A dilimi 90°, B dilimi 120°, C dilimi 150°'dir.\nBuna göre Aralık 2020'deki toplam su miktarının barajlara göre dağılımını gösteren daire grafiğinde A barajını gösteren dilimin merkez açısı kaç derecedir?",
  {'A': '30', 'B': '45', 'C': '60', 'D': '75'},
  "Su miktarı = kapasite × doluluk oranı.\nOcak: A: K_A · 30 ∝ 90 → K_A ∝ 3; B: K_B · 20 ∝ 120 → K_B ∝ 6; C: K_C · 25 ∝ 150 → K_C ∝ 6.\nAralık su miktarları: A = 3 · 10 = 30, B = 6 · 15 = 90, C = 6 · 20 = 120 → toplam 240.\nA'nın merkez açısı = 30/240 · 360° = 45°\n\nCevap: B"),
 (6, 4, 'top_veri_analizi', 'Veri Analizi', 3, 'grafik_tablo', 'B',
  "Bir pizzacı 1 Şubat'ta büyük, orta ve küçük boy pizza menülerinden onar tane satmış ve toplam 1440 TL gelir elde etmiştir. Gelirin dağılımını gösteren daire grafiğinde Orta Boy 120°, Büyük Boy 160°, Küçük Boy kalan dilimdir.\nPizzacı fiyatlarını değiştirmeden şubat ayı boyunca %45'i orta boy, %30'u büyük boy olmak üzere toplam 400 menü satmıştır.\nBuna göre pizzacının şubat ayı boyunca küçük boy pizza menüsü satışından elde ettiği toplam gelir kaç liradır?",
  {'A': '2800', 'B': '3200', 'C': '3600', 'D': '4000'},
  "Küçük boy dilimi = 360° − 120° − 160° = 80°.\nKüçük boy geliri = 1440 · 80/360 = 320 TL → 10 menü olduğundan 1 menü 32 TL.\nŞubatta küçük boy oranı = %100 − %45 − %30 = %25 → 400 · 0,25 = 100 menü.\nGelir = 100 · 32 = 3200 TL\n\nCevap: B"),
 (7, 5, 'top_karekoklu_ifadeler', 'Kareköklü İfadeler', 4, 'yeni_nesil', 'B',
  "Her birinin genişliği 12√5 cm olan özdeş kutular 3,2 metre uzunluğundaki bir rafa şekildeki gibi dizilmiştir: üst üste yatırılmış 3 kutunun yanına bir kutu dik olarak konulmakta ve bu düzen tekrarlanmaktadır.\nBuna göre bu rafa dizilen kutu sayısı en çok kaçtır? (1 m = 100 cm)",
  {'A': '31', 'B': '35', 'C': '36', 'D': '39'},
  "Yatay duran 3 kutunun yüksekliği, dik duran kutunun uzun kenarına (12√5) eşittir → kutunun kısa kenarı 12√5 ÷ 3 = 4√5 cm.\nBir grup (3 yatay + 1 dik = 4 kutu) genişliği: 12√5 + 4√5 = 16√5 = √1280 ≈ 35,78 cm.\n320 ÷ 35,78 ≈ 8,9 → 8 tam grup = 32 kutu, kaplanan genişlik ≈ 286,2 cm, kalan ≈ 33,8 cm.\nKalan yere 3 yatay kutu daha sığar (12√5 ≈ 26,8 cm), geriye ≈ 7 cm kalır; dik kutu (4√5 ≈ 8,9 cm) sığmaz.\nToplam = 32 + 3 = 35\n\nCevap: B"),
 (8, 5, 'top_olasilik', 'Basit Olayların Olma Olasılığı', 4, 'yeni_nesil', 'D',
  "Bir kutuda renkleri dışında özdeş yirmişer tane sarı, mavi ve yeşil renkli yapboz parçası vardır. Duru bu kutudan 20 tane yapboz parçası alıp bir yapı oluşturmuştur. Yapıdaki sarı, mavi ve yeşil parçaların sayıları farklı asal sayılardır.\nBuna göre kutuda kalan yapboz parçaları arasından rastgele seçilen bir parçanın renginin yeşil olma olasılığı en az kaçtır?",
  {'A': '9/20', 'B': '17/40', 'C': '3/8', 'D': '7/40'},
  "Üç farklı asalın toplamı 20 (çift) olmalı; üç tek asalın toplamı tek olacağından biri 2 olmalıdır.\n2 + p + q = 20 → p + q = 18 → (5, 13) veya (7, 11).\nYeşil olasılığının en az olması için Duru en çok yeşil almalı: 13 yeşil.\nKutuda kalan: 60 − 20 = 40 parça, kalan yeşil = 20 − 13 = 7.\nOlasılık = 7/40\n\nCevap: D"),
 (9, 6, 'top_cebirsel_ifadeler', 'Cebirsel İfadeler ve Özdeşlikler', 3, 'geometrik_gorsel', 'B',
  "Düz bir rafın üzerine özdeş 5 vazo aralarında eşit mesafe (x² + 10 cm) olacak biçimde aynı doğrultuda dizilmiştir. Vazoların yüksekliği 4x + 3 cm'dir. Kare prizma biçimindeki bu vazoların dikdörtgen biçimindeki yüzeylerinin alanları 16x² − 9 santimetrekaredir.\nVazoların biri rafın en solunda, biri ise en sağında durduğuna göre bu rafın santimetre cinsinden uzunluğu aşağıdakilerden hangisine özdeştir?",
  {'A': '(2x + 3)²', 'B': '(2x + 5)²', 'C': '(4x + 1)²', 'D': '(4x + 5)²'},
  "16x² − 9 = (4x − 3)(4x + 3). Yükseklik 4x + 3 olduğundan vazonun genişliği 4x − 3 cm.\nRaf uzunluğu = 5 vazo + 4 boşluk = 5(4x − 3) + 4(x² + 10)\n= 20x − 15 + 4x² + 40 = 4x² + 20x + 25 = (2x + 5)²\n\nCevap: B"),
 (10, 6, 'top_karekoklu_ifadeler', 'Kareköklü İfadeler', 4, 'geometrik_gorsel', 'B',
  "Kare biçimindeki yüzeylerinin alanları 5 dm² olan sarı ve 7 dm² olan mavi kartonlar dikdörtgen biçimindeki bir levhanın etrafına dizilmiştir: üst kenarda 7 mavi, sol kenarda 3 mavi, alt kenarda 8 sarı, sağ kenarda 4 sarı karton vardır.\nBu levhanın eni ve boyu desimetre cinsinden birer tam sayı olduğuna göre çevresi kaç desimetredir?",
  {'A': '54', 'B': '52', 'C': '50', 'D': '48'},
  "Sarı kartonun kenarı √5 ≈ 2,24 dm, mavi kartonun kenarı √7 ≈ 2,65 dm.\nEn (w): Üstteki 7 mavi levhadan taşar, alttaki 8 sarı levhanın içinde kalır → 8√5 < w < 7√7 → 17,89 < w < 18,52 → w = 18.\nBoy (h): Soldaki 3 mavi levhanın içinde kalır, sağdaki 4 sarı levhadan taşar → 3√7 < h < 4√5 → 7,94 < h < 8,94 → h = 8.\nÇevre = 2(18 + 8) = 52 dm\n\nCevap: B"),
]

# MAT pdf: kapak (orijinal s.1) + matematik sayfaları (orijinal s.3-7)
MAT_PAGES = [0, 2, 3, 4, 5, 6]


def build_math_pdf():
    src = pymupdf.open(SRC_PDF)
    out = pymupdf.open()
    for i in MAT_PAGES:
        out.insert_pdf(src, from_page=i, to_page=i)
    data = out.tobytes(garbage=3, deflate=True)
    return data, len(MAT_PAGES)


def crop_questions():
    os.makedirs(IMG_DIR, exist_ok=True)
    src = pymupdf.open(SRC_PDF)
    for k, page_idx in enumerate([2, 3, 4, 5, 6]):  # her sayfada 2 soru
        q1, q2 = 2 * k + 1, 2 * k + 2
        pix = src[page_idx].get_pixmap(dpi=180)
        img = Image.frombytes('RGB', [pix.width, pix.height], pix.samples)
        gray = np.mean(np.array(img), axis=2)
        top = int(pix.height * (0.12 if page_idx == 2 else 0.07))  # 1. sayfada başlığı atla
        bot = int(pix.height * 0.91)
        left, right = int(pix.width * 0.035), int(pix.width * 0.99)
        # Soru numaralarının sol kenar sütununda en geniş beyaz bandı bul (filigran açık renkli)
        rows = np.mean(gray[top:bot, left:right], axis=1)
        h = len(rows)
        white = rows > 235
        best, start, inb = None, 0, False
        for r in range(int(h * 0.30), int(h * 0.75)):
            if white[r] and not inb:
                inb, start = True, r
            elif not white[r] and inb:
                inb = False
                if best is None or r - start > best[1] - best[0]:
                    best = (start, r)
        split = top + ((best[0] + best[1]) // 2 if best else h // 2)
        img.crop((left, top, right, split)).save(os.path.join(IMG_DIR, f'q_{q1}.png'), optimize=True)
        img.crop((left, split, right, bot)).save(os.path.join(IMG_DIR, f'q_{q2}.png'), optimize=True)
        print(f'sayfa {page_idx + 1}: S{q1}/S{q2} ayrım y={split}')


def main():
    backup = DB + '.bak_before_subat2021'
    if not os.path.exists(backup):
        shutil.copy2(DB, backup)
        print('Yedek:', backup)

    pdf_bytes, page_count = build_math_pdf()
    crop_questions()

    conn = sqlite3.connect(DB)
    c = conn.cursor()
    existing = c.execute('SELECT id FROM pdf_documents WHERE title = ?', (TITLE,)).fetchone()
    doc_id = existing[0] if existing else str(uuid.uuid4())

    c.execute(
        """INSERT OR REPLACE INTO pdf_documents (id, teacher_id, title, file_name, file_path, file_type, subject, grade_level, topic, publisher,
           file_size_mb, page_count, description, answer_key, question_count, is_archived, created_at, file_data)
           VALUES (?, ?, ?, ?, ?, 'deneme', 'Matematik', 'LGS', ?, 'MEB', ?, ?, ?, ?, 10, 0, datetime('now'), ?)""",
        (doc_id, TEACHER_ID, TITLE, FILE_NAME, f'/api/pdf-documents/{doc_id}/file',
         'Karma (Üslü, Kareköklü, Cebirsel, Veri Analizi, Olasılık)',
         round(len(pdf_bytes) / (1024 * 1024), 2), page_count,
         'MEB ÖDSGM 2020-2021 Şubat ayı sayısal örnek sorular, matematik (10 soru).',
         ANSWER_KEY, base64.b64encode(pdf_bytes).decode('ascii')))

    c.execute('DELETE FROM pdf_question_solutions WHERE pdf_id = ?', (doc_id,))
    c.execute('DELETE FROM pdf_extracted_questions WHERE pdf_id = ?', (doc_id,))
    for no, page, topic_id, topic_name, diff, qtype, ans, text, opts, sol in Q:
        opt_line = '   '.join(f'{k}) {v}' for k, v in opts.items())
        c.execute("INSERT INTO pdf_question_solutions (pdf_id, question_no, question_text, solution_text, topic_name, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
                  (doc_id, no, f'{text}\n{opt_line}', sol, topic_name))
        c.execute("""INSERT INTO pdf_extracted_questions (id, pdf_id, question_no, page_no, question_text, options_json, correct_answer, primary_topic_id,
                     difficulty, question_type, image_url, approval_status, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', datetime('now'))""",
                  (f'meb_subat21_q_{no}', doc_id, no, page, text, json.dumps(opts, ensure_ascii=False), ans, topic_id, diff, qtype,
                   f'{IMG_URL}/q_{no}.png'))
    conn.commit()
    print('PDF id:', doc_id)
    print('Sorular:', c.execute('SELECT count(*) FROM pdf_extracted_questions WHERE pdf_id=?', (doc_id,)).fetchone()[0],
          'Çözümler:', c.execute('SELECT count(*) FROM pdf_question_solutions WHERE pdf_id=?', (doc_id,)).fetchone()[0])
    conn.close()


if __name__ == '__main__':
    main()
