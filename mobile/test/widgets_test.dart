// Ortak widget'lar (lib/widgets/common.dart) ve tema renkleri.
//
// DIKKAT: Talha'nin bilgisayarinda calisacak; Samet'te Flutter yok, DENENMEDI.
// Calistirma (mobile klasorunde): flutter test test/widgets_test.dart

import 'package:attendance_system/theme.dart';
import 'package:attendance_system/widgets/common.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget wrap(Widget child) => MaterialApp(
      theme: AppTheme.light(),
      home: Scaffold(body: Center(child: SizedBox(width: 200, child: child))),
    );

void main() {
  testWidgets('RingChart degeri 0..1 araligina kirpar ve ortadaki widget gorunur', (tester) async {
    for (final (input, expected) in [(1.7, 1.0), (-0.3, 0.0), (0.42, 0.42)]) {
      await tester.pumpWidget(wrap(RingChart(value: input, color: Colors.red, center: const Text('%42'))));
      final paint = tester.widget<CustomPaint>(
          find.descendant(of: find.byType(RingChart), matching: find.byType(CustomPaint)).first);
      expect((paint.painter as dynamic).value, closeTo(expected, 1e-9), reason: 'value=$input');
      expect(find.text('%42'), findsOneWidget);
    }
  });

  testWidgets('ProgressBar dolu kismi genislik x deger; esik cizgisi sadece esik verilince', (tester) async {
    await tester.pumpWidget(wrap(const ProgressBar(value: 0.25, color: Colors.green)));
    final bars = find.descendant(of: find.byType(ProgressBar), matching: find.byType(Container));
    expect(tester.getSize(bars.at(1)).width, closeTo(50, 0.01));
    expect(find.descendant(of: find.byType(ProgressBar), matching: find.byType(Positioned)), findsNothing);

    await tester.pumpWidget(wrap(const ProgressBar(value: 3, color: Colors.green, threshold: 0.7)));
    expect(tester.getSize(bars.at(1)).width, closeTo(200, 0.01), reason: 'deger 1 ile kirpilir');
    final marker = find.descendant(of: find.byType(ProgressBar), matching: find.byType(Positioned));
    expect(marker, findsOneWidget);
    expect(tester.widget<Positioned>(marker).left, closeTo(200 * 0.7 - 1, 0.01));
  });

  testWidgets('StatusChip metni ve ikonu gosterir; SectionTitle trailing', (tester) async {
    await tester.pumpWidget(wrap(const Column(children: [
      StatusChip('Sınıfta', color: AppColors.success, icon: Icons.check),
      SectionTitle('Başlık', trailing: Text('sağ')),
      EmptyHint(icon: Icons.info, text: 'Henüz kayıt yok.'),
    ])));
    expect(find.text('Sınıfta'), findsOneWidget);
    expect(find.byIcon(Icons.check), findsOneWidget);
    expect(find.text('Başlık'), findsOneWidget);
    expect(find.text('sağ'), findsOneWidget);
    expect(find.text('Henüz kayıt yok.'), findsOneWidget);
  });

  test('AppColors.forAttendance sinirlari web panelindeki pctColor ile ayni (%70 / %80)', () {
    // web/app.js: p < 70 kirmizi, p < 80 turuncu, ustu yesil
    expect(AppColors.forAttendance(0.0), AppColors.red);
    expect(AppColors.forAttendance(0.6999), AppColors.red);
    expect(AppColors.forAttendance(0.70), AppColors.warning);
    expect(AppColors.forAttendance(0.7999), AppColors.warning);
    expect(AppColors.forAttendance(0.80), AppColors.success);
    expect(AppColors.forAttendance(1.0), AppColors.success);
  });

  test('acik ve koyu tema olusur; acik temada ana renk CBU laciverti', () {
    expect(AppTheme.light().colorScheme.primary, AppColors.navy);
    expect(AppTheme.dark().brightness, Brightness.dark);
  });
}
