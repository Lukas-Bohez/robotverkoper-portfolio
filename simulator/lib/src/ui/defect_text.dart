import '../../l10n/app_localizations.dart';

/// What a defect of the company says, in the language of the app. A defect that the robot reported itself comes with the
/// code of its problem (`E-STUCK`...), and the words for a code are ours. A defect that a person wrote, or a code that we
/// do not know, keeps the words of the company: those cannot be translated.
String defectText(AppLocalizations l10n, String summary, String? code) =>
    switch (code) {
      'E-TILT' => l10n.problemTilted,
      'E-SHAKE' => l10n.problemShaken,
      'E-STUCK' => l10n.problemStuck,
      'E-THEFT' => l10n.problemTaken,
      _ => summary,
    };
