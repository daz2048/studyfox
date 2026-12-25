# data/

Your private content. Never put credentials here.

| Path                    | Git     | What                                                                                           |
| ----------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `bundles/`              | tracked | `gizmo-export-<yyyymmdd>.json` + `.report.json` — normalised, text-only `ExportBundle v4`       |
| `backups/`              | tracked | `julia-studyfox-backup-<yyyymmdd-hhmm>.json` — app backups (same format, `source: "app-backup"`), each with a `.manifest.json` sidecar when written to a linked folder |
| `raw/`                  | ignored | raw responses captured from Gizmo (may contain personal data) and recon captures               |
| `media/`                | ignored | images as `<sha256>.<ext>` + `index.json` (url → sha256); also where the app saves the images of a backup when this folder is linked (B12 S4); include in your machine backup |
| `pdf/`                  | ignored | optional per-deck "Print → Save as PDF" safety copies from Gizmo                                |
| `.browser-profile/`     | ignored | Playwright profile = live Gizmo session cookies. **Treat as a secret.** Delete after the export |
| `.run/`                 | ignored | tool config discovered by recon (`config.json`) and run checkpoints                             |

Raw captures and the browser profile stay out of git history. Reviewed, content-addressed public deck
media for the built-in catalogue is stored under `../imports_gizmo_ai/media/` instead.
