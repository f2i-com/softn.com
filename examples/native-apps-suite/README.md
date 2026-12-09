# ZIPP-.NET, ZIPP-Android & ZIPP-iOS SoftN Examples

Self-contained `.softn` container examples demonstrating **ZIPP-.NET** (`dotnet-v0.0.2`), **ZIPP-Android** (`android-v0.0.2`), and experimental **ZIPP-iOS** (`ios-v0.0.2`) running inside SoftN v2 containers:

## Custom Showcase Apps

- **`DotnetBudgetStudio.softn`** — Custom compiled C# .NET 4.8 WinForms studio (`src/dotnet/SoftNBudgetStudio.cs` → `SoftNBudgetStudio.exe`) featuring an interactive Expense Ledger (`DataGridView`, KPI header, budget `ProgressBar`, add/filter/delete), a live GDI+ Vector Sketch Pad with spend bar chart & color swatches, and an Equipment Loan & Australian GST calculator.
- **`AndroidPocketPulse.softn`** — Custom compiled Android APK (`src/android/` → `pocket-pulse.apk`) tracking daily habits and spend in real Android `SQLiteOpenHelper` tables + `SharedPreferences` across Habits, Spend, and SQLite tabs.
- **`IosFocusPulse.softn`** — Custom ARM64 Objective-C / UIKit IPA (`src/ios/FocusPulse/main.m` → `FocusPulse.ipa`, compiled with `zipp-ios build`) with a live `NSTimer` Pomodoro countdown (`25m / 15m / 5m`), `NSUserDefaults` daily goal progress bar, and interactive checklist (experimental `zipp-ios` opt-in required).

## Additional Standalone & Multi-Runtime Examples

- **`DotnetCrm.softn`** — Standalone `zipp-dotnet` C# WinForms CRM (`CsDataBindCrm.exe`).
- **`DotnetOrderCalc.softn`** — Standalone `zipp-dotnet` VB.NET Order Calculator (`VbCalcEntryForm.exe`).
- **`AndroidNotes.softn`** — Standalone `zipp-android` Notes & SQLite APK (`notes-sqlite.apk`).
- **`IosPacking.softn`** — Standalone experimental `zipp-ios` multi-screen `UINavigationController` + `UIScrollView` packing list (`PackingApp.ipa`).
- **`IosCounter.softn`** — Standalone experimental `zipp-ios` ARM64 UIKit Counter IPA (`CounterApp.ipa`).
- **`NativeAppsHub.softn`** — SoftN v2 web container nesting `SoftNBudgetStudio.exe`, `pocket-pulse.apk`, and `FocusPulse.ipa` side-by-side via `<softn-app src="files/...">`.

## Rebuild & Publish

```bash
node examples/native-apps-suite/build.mjs --publish
```
