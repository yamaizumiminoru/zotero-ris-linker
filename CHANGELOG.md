# Changelog

All notable changes to this project will be documented in this file.

## [v0.1.0] - 2026-01-16

### Added
- Initial release of RIS Linker plugin for Zotero 7.
- **Bulk Import**: Select a folder to import all `.ris` files contained within.
- **Auto-Link PDF**: Automatically matches and attaches PDF files with the same basename as the RIS file (e.g., `paper.ris` -> `paper.pdf`).
- **Duplicate Prevention**: Skips import if the specific PDF path is already attached to an item in the library.
- **Reporting**: Generates a detailed import report (success/skip/fail counts) in the Zotero data directory.
