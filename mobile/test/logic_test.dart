// Firebase'siz mantik: demo verisi kurallari, Turkce tarih yazimi, demo ayarlari, BeaconController.
//
// DIKKAT: Talha'nin bilgisayarinda calisacak; Samet'te Flutter yok, DENENMEDI.
// Calistirma (mobile klasorunde): flutter test test/logic_test.dart

import 'package:attendance_system/beacon_controller.dart';
import 'package:attendance_system/demo_data.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _lesson = Lesson(
  code: 'SE 3114',
  name: 'Test',
  teacher: 'Hoca',
  room: 203,
  weekday: DateTime.monday,
  startHour: 9,
  startMinute: 0,
  durationMinutes: 100,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('yoklama kurallari (web paneliyle ayni olmali)', () {
    test('%70 ve ustu VAR, altinda YOK (web: pct >= PASS_PERCENT)', () {
      expect(AttendanceRecord(_lesson, DateTime(2026), 70).present, isTrue);
      expect(AttendanceRecord(_lesson, DateTime(2026), 69).present, isFalse);
      expect(AttendanceRecord(_lesson, DateTime(2026), 100).present, isTrue);
      expect(AttendanceRecord(_lesson, DateTime(2026), 0).present, isFalse);
    });

    test('devamsizlik hakki 4 (14 haftanin %30u), eksiye dusmez', () {
      expect(CourseStats.maxAbsence, 4);
      expect(CourseStats.semesterWeeks, 14);
      expect(const CourseStats(_lesson, 10, 7).remainingAbsence, 1);
      expect(const CourseStats(_lesson, 10, 4).remainingAbsence, 0);
      expect(const CourseStats(_lesson, 0, 0).ratio, 1);
    });
  });

  group('demo ders programi', () {
    final monday = DateTime(2026, 11, 30); // pazartesi
    test('ders sirasinda current/lessonInRoom dogru, bitis ani haric', () {
      expect(monday.weekday, DateTime.monday);
      expect(DemoData.current(DateTime(2026, 11, 30, 9, 30))?.code, 'SE 3114');
      expect(DemoData.lessonInRoom(203, DateTime(2026, 11, 30, 9, 30))?.code, 'SE 3114');
      expect(DemoData.lessonInRoom(204, DateTime(2026, 11, 30, 9, 30)), isNull);
      expect(DemoData.current(DateTime(2026, 11, 30, 11, 50)), isNull, reason: '09:00 + 170 dk = 11:50 bitis');
      expect(DemoData.current(DateTime(2026, 11, 30, 8, 59)), isNull);
    });

    test('next sonraki dersi bulur (hafta sonundan pazartesiye)', () {
      final (lesson, at) = DemoData.next(DateTime(2026, 11, 30, 12, 0))!;
      expect(lesson.code, 'SE 3924');
      expect(at, DateTime(2026, 11, 30, 13, 0));
      final (l2, at2) = DemoData.next(DateTime(2026, 12, 5, 12, 0))!; // cumartesi
      expect(l2.weekday, DateTime.monday);
      expect(at2.isAfter(DateTime(2026, 12, 5, 12, 0)), isTrue);
    });

    test('records sadece bitmis dersleri, en yeni basta dondurur', () {
      final now = DateTime(2026, 11, 30, 12, 0);
      final r = DemoData.records(now);
      expect(r, isNotEmpty);
      for (var i = 0; i < r.length; i++) {
        expect(r[i].lesson.endOn(r[i].date).isBefore(now) || r[i].lesson.endOn(r[i].date) == now, isTrue);
        if (i > 0) expect(r[i - 1].date.isBefore(r[i].date), isFalse);
      }
    });
  });

  group('TrDate', () {
    test('sure yazimi', () {
      expect(TrDate.duration(0), '0 dk');
      expect(TrDate.duration(59), '59 dk');
      expect(TrDate.duration(60), '1 sa');
      expect(TrDate.duration(125), '2 sa 5 dk');
    });
    test('gun adlari ve goreli gun', () {
      final now = DateTime(2026, 11, 30, 10);
      expect(TrDate.day(now), 'Pazartesi');
      expect(TrDate.day(DateTime(2026, 12, 6)), 'Pazar');
      expect(TrDate.relativeDay(DateTime(2026, 11, 30, 23, 59), now), 'Bugün');
      expect(TrDate.relativeDay(DateTime(2026, 12, 1, 0, 1), now), 'Yarın');
      expect(TrDate.relativeDay(DateTime(2026, 12, 2), now), '2 Aralık Çarşamba');
      expect(TrDate.time(DateTime(2026, 1, 1, 7, 5)), '07:05');
    });
  });

  group('DemoSettings', () {
    test('kayitli ayarlari okur; demo kapaninca "sinifta goster" de kapanir', () async {
      SharedPreferences.setMockInitialValues({'demo_enabled': true, 'demo_in_class': true});
      final s = DemoSettings.instance;
      await s.load();
      expect(s.enabled.value, isTrue);
      expect(s.simulateInClass.value, isTrue);
      await s.setEnabled(false);
      expect(s.simulateInClass.value, isFalse);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool('demo_enabled'), isFalse);
      expect(prefs.getBool('demo_in_class'), isFalse);
    });
  });

  group('BeaconController', () {
    const channel = MethodChannel('attendance/beacon');
    tearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null));

    test('en guclu RSSI li beacon "su anki sinif" olur (protokol: en guclu beacon)', () {
      final c = BeaconController.instance;
      c.beacons = const [SeenBeacon(203, 1, -80, 5), SeenBeacon(204, 2, -60, 1), SeenBeacon(205, 3, -70, 2)];
      expect(c.currentRoom, 204);
      c.beacons = [];
      expect(c.currentRoom, isNull);
    });

    test('REGRESYON: gecmis listesi kanaldan sabit uzunlukta gelse de sonra eklenebilir', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'history') return List<Object?>.unmodifiable(['09:01:02  Sınıfa girdin']);
        return null;
      });
      final c = BeaconController.instance;
      await c.loadHistory();
      expect(c.history, ['09:01:02  Sınıfa girdin']);
      expect(c.enteredAt?.hour, 9);
      expect(c.enteredAt?.second, 2);
      c.history.insert(0, '09:30:00  Sınıftan çıktın'); // _onEvent boyle ekler; eskiden hata veriyordu
      expect(c.history.length, 2);
    });

    test('son olay "cikti" ise giris saati temizlenir', () async {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
        if (call.method == 'history') return ['10:00:00  Sınıftan çıktın', '09:00:00  Sınıfa girdin'];
        return null;
      });
      final c = BeaconController.instance;
      await c.loadHistory();
      expect(c.enteredAt, isNull);
    });
  });
}
