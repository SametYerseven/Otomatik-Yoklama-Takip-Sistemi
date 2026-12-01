// ML veri toplama ekrani (DataCollectionScreen) widget testi. Native RssiLogger yerine
// 'attendance/rssi_logger' kanali sahte bir isleyiciyle yanitlanir.
//
// DIKKAT: Talha'nin bilgisayarinda calisacak; Samet'te Flutter yok, DENENMEDI.
// Calistirma (mobile klasorunde): flutter test test/data_collection_screen_test.dart

import 'package:attendance_system/screens/data_collection_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

const _channel = MethodChannel('attendance/rssi_logger');

/// Native tarafi taklit eder; her cagriyi kaydeder.
class FakeLogger {
  final calls = <MethodCall>[];
  bool recording = false;
  String location = '';
  List<Map<String, Object?>> files = [
    {'name': '20261201_090000_SM-S928B_front_row_hand.csv', 'size': 2048, 'modified': 1},
  ];

  Future<Object?> handle(MethodCall call) async {
    calls.add(call);
    final now = DateTime.now().millisecondsSinceEpoch;
    switch (call.method) {
      case 'status':
        return <String, Object?>{
          'recording': recording,
          'file': recording ? 'kayit.csv' : null,
          'rows': recording ? 12 : 0,
          'label': 0,
          'location': location,
          'carry': 'pocket',
          'startedAt': recording ? now - 65000 : 0,
          'lastRssi': recording ? -71 : null,
          'lastAt': recording ? now - 1000 : 0,
          'platform': 'android',
          'phoneModel': 'SM-S928B',
        };
      case 'files':
        // REGRESYON (DEVELOPMENT.md): platform kanalindan gelen liste sabit uzunlukta; ekran kopyalamali
        return List<Object?>.unmodifiable(files);
      case 'start':
        final args = Map<String, Object?>.from(call.arguments as Map);
        recording = true;
        location = args['location'] as String;
        return 'kayit.csv';
      case 'stop':
        recording = false;
        return <String, Object?>{'recording': false};
      case 'share':
        return null;
      case 'delete':
        final name = (call.arguments as Map)['name'];
        files = files.where((f) => f['name'] != name).toList();
        return true;
    }
    throw MissingPluginException(call.method);
  }

  Iterable<MethodCall> named(String m) => calls.where((c) => c.method == m);
}

Future<void> pumpScreen(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1200, 4000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(const MaterialApp(home: DataCollectionScreen()));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 5; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
}

/// "Kaydedilecek: label=0, location=..., carry=..." satirini okur.
Map<String, String> pendingRecord(WidgetTester tester) {
  final text = tester
      .widgetList<Text>(find.byType(Text))
      .map((t) => t.data ?? '')
      .firstWhere((s) => s.startsWith('Kaydedilecek:'));
  final out = <String, String>{};
  for (final part in text.substring('Kaydedilecek: '.length).split(', ')) {
    final kv = part.split('=');
    out[kv[0]] = kv[1];
  }
  return out;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late FakeLogger fake;

  setUp(() {
    fake = FakeLogger();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_channel, fake.handle);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_channel, null);
  });

  testWidgets('acilista durum ve dosya listesi okunur, "Kayit yok" gorunur', (tester) async {
    await pumpScreen(tester);
    expect(find.text('Kayıt yok'), findsOneWidget);
    expect(find.text('Kayıtlı dosyalar (1)'), findsOneWidget);
    expect(find.text('20261201_090000_SM-S928B_front_row_hand.csv'), findsOneWidget);
    expect(find.text('2.0 KB'), findsOneWidget);
    expect(fake.named('status'), isNotEmpty);
    expect(fake.named('files'), isNotEmpty);
    await tester.pumpWidget(const SizedBox()); // zamanlayiciyi durdur
  });

  testWidgets('konum + kapi + tasima secimi dogru label/location/carry ile start cagirir', (tester) async {
    await pumpScreen(tester);
    expect(pendingRecord(tester), {'label': '1', 'location': 'front_row', 'carry': 'hand'});

    await tester.tap(find.widgetWithText(ChoiceChip, 'Kapının hemen önü'));
    await tester.tap(find.widgetWithText(ChoiceChip, 'Kapı kapalı'));
    await tester.tap(find.widgetWithText(ChoiceChip, 'Cepte'));
    await tester.pump();
    expect(pendingRecord(tester), {'label': '0', 'location': 'door_outside_closed', 'carry': 'pocket'});

    await tester.tap(find.text('Başlat'));
    await settle(tester);
    final start = fake.named('start').single;
    expect(Map<String, Object?>.from(start.arguments as Map),
        {'label': 0, 'location': 'door_outside_closed', 'carry': 'pocket'});

    // Kayit surerken: buton "Durdur", secimler kilitli, durum karti satir sayisini gosterir
    expect(find.text('Durdur'), findsOneWidget);
    expect(find.text('Kayıt sürüyor'), findsOneWidget);
    expect(find.text('12 satır'), findsOneWidget);
    expect(tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'Ön sıra')).onSelected, isNull);
    expect(tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'Elde')).onSelected, isNull);

    await tester.tap(find.text('Durdur'));
    await settle(tester);
    expect(fake.named('stop'), hasLength(1));
    expect(find.text('Başlat'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('tum konum/kapi/tasima birlesimleri Kotlin SAFE_TEXT kuralina uyar', (tester) async {
    // RssiLogger.kt: location ve carry ^[a-z0-9_]{1,40}$ olmali, yoksa start reddedilir
    final safe = RegExp(r'^[a-z0-9_]{1,40}$');
    await pumpScreen(tester);
    final places = tester
        .widgetList<ChoiceChip>(find.byType(ChoiceChip))
        .map((c) => (c.label as Text).data!)
        .toList();
    const doors = ['Belirtme', 'Kapı açık', 'Kapı kapalı'];
    const carries = ['Elde', 'Cepte', 'Çantada', 'Masada'];
    final placeTitles = places.where((p) => !doors.contains(p) && !carries.contains(p)).toList();
    expect(placeTitles.length, greaterThanOrEqualTo(10));
    for (final place in placeTitles) {
      for (final door in doors) {
        await tester.tap(find.widgetWithText(ChoiceChip, place));
        await tester.tap(find.widgetWithText(ChoiceChip, door));
        await tester.pump();
        final r = pendingRecord(tester);
        expect(safe.hasMatch(r['location']!), isTrue, reason: '$place / $door -> ${r['location']}');
        expect(['0', '1'], contains(r['label']));
      }
    }
    for (final carry in carries) {
      await tester.tap(find.widgetWithText(ChoiceChip, carry));
      await tester.pump();
      expect(safe.hasMatch(pendingRecord(tester)['carry']!), isTrue);
    }
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('Tumunu paylas tum dosya adlarini gonderir; Sil onay ister', (tester) async {
    fake.files.add({'name': 'ikinci.csv', 'size': 512, 'modified': 2});
    await pumpScreen(tester);
    expect(find.text('Kayıtlı dosyalar (2)'), findsOneWidget);

    await tester.tap(find.text('Tümünü paylaş'));
    await settle(tester);
    final share = fake.named('share').single;
    expect((share.arguments as Map)['names'], ['20261201_090000_SM-S928B_front_row_hand.csv', 'ikinci.csv']);

    await tester.tap(find.byTooltip('Sil').last);
    await tester.pump();
    expect(find.text('Dosya silinsin mi?'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, 'Vazgeç'));
    await settle(tester);
    expect(fake.named('delete'), isEmpty);

    await tester.tap(find.byTooltip('Sil').last);
    await tester.pump();
    await tester.tap(find.widgetWithText(TextButton, 'Sil'));
    await settle(tester);
    expect((fake.named('delete').single.arguments as Map)['name'], 'ikinci.csv');
    expect(find.text('Kayıtlı dosyalar (1)'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('native taraf yoksa (MissingPluginException) acik bir mesaj gosterir, cokmez', (tester) async {
    // Isleyici null birakilirsa istek gercek platforma gider ve cevap testin sahte saatinin
    // disinda gelir (pump yetmez; 2026-12-01 Talha'da 0 widget). Bunun yerine sahte isleyici
    // MissingPluginException atar: flutter_test bunu "eklenti yok" cevabina cevirir, kanal da
    // uygulamaya MissingPluginException firlatir (gercek "native taraf yok" durumu).
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_channel, (call) async => throw MissingPluginException(call.method));
    await pumpScreen(tester);
    await settle(tester);
    expect(find.text('Bu platformda veri toplama modu henüz yok.'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('native hata (PlatformException) ekranda gosterilir', (tester) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_channel, (call) async {
      if (call.method == 'start') throw PlatformException(code: 'permission', message: 'Bluetooth izni yok');
      return fake.handle(call);
    });
    await pumpScreen(tester);
    await tester.tap(find.text('Başlat'));
    await settle(tester);
    expect(find.text('Bluetooth izni yok'), findsOneWidget);
    expect(find.text('Başlat'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
