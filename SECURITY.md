# Sicherheitsrichtlinie

## Sicherheitslücken melden

Bitte melde vermutete Sicherheitslücken **nicht** über öffentliche Issues, Pull
Requests oder Diskussionen, sondern vertraulich:

- **E-Mail:** `security@example.org` *(Platzhalter; vor der Veröffentlichung durch
  die echte Kontaktadresse ersetzen)*
- oder über die private Schwachstellenmeldung des GitHub-Repositorys (Reiter
  „Security“ → „Report a vulnerability“), sofern sie aktiviert ist.

Hilfreich sind:

- betroffene Version (Image-Tag oder Commit),
- betroffene Komponente bzw. Route,
- Schritte zum Nachvollziehen oder ein Proof of Concept,
- die Auswirkung, die du erwartest (zum Beispiel Zugriff auf fremde Daten oder Rechteausweitung).

Bitte teste nur gegen eigene Installationen und greife nicht auf fremde Daten zu.
Veröffentliche Details erst, wenn eine Korrektur bereitsteht oder wir uns auf
einen Termin verständigt haben.

## Unterstützte Versionen

Sicherheitskorrekturen erscheinen auf dem Branch `main` und damit im Image
`ghcr.io/leviora-studio/orlina` (Tag `latest` bzw. der nächste Versions-Tag).
Betreibende sollten regelmäßig auf den aktuellen Stand aktualisieren; siehe
Abschnitt [Betrieb](README.md#betrieb) der README.

## Hinweise für Betreibende

Die Sicherheit einer Installation hängt auch vom Betrieb ab. Pflichten und
bekannte Kompromisse stehen im Abschnitt [Sicherheit der README](README.md#sicherheit),
bewusste Designentscheidungen im Abschnitt „Sicherheits-/Design-Entscheidungen“
von [`CLAUDE.md`](CLAUDE.md).
