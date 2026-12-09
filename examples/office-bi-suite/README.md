# ZIPP-Office & ZIPP-BI SoftN Examples

Self-contained `.softn` container examples demonstrating **ZIPP-Office** (`office-v0.0.1`) and **ZIPP-BI** (`bi-v0.0.1`) running inside SoftN v2 containers:

- **`OfficeBiWorkspace.softn`** — A standard HTML/JS SoftN v2 web app nesting an Excel macro workbook (`files/invoice-macros.xlsm`), an Access Mode A CRM database (`files/customer-crm-mode-a.zip`), and a FormLogic native Executive BI dashboard (`files/executive-analytics.bi.json`) inside one container using `<softn-app src="files/...">`.
- **`OfficeExcelInvoice.softn`** — Standalone `zipp-office` (`xlsm`, lazy `excel` submodule) container with live formulas, formatting ribbon, sheet tabs, SHA-256 macro trust gate, and CSV/XLSX export.
- **`OfficeAccessCrm.softn`** — Standalone `zipp-office` (`access-bundle`, lazy `access` submodule) container backed by XDB SQLite with Navigation sidebar, Forms, Tables, SQL Queries, and Reports.
- **`BiExecutiveAnalytics.softn`** — Standalone `zipp-bi` (`bi-native`) multi-page analytics dashboard with DAX time-intelligence measures, star-schema cross-filtering, interactive slicers, and XSS-safe SVG charts.

## Rebuild & Publish

```bash
node examples/office-bi-suite/build.mjs --publish
```

Stage the signed `zipp-office` and `zipp-bi` WASM packs before running locally:

```bash
npm run sync:extensions
SOFTN_WITH_EXTENSIONS=1 npm run dev
```
