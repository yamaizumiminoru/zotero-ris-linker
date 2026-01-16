# RIS Linker for Zotero 7

**RIS Linker** is a Zotero 7 plugin designed to streamline the bulk import of bibliographic data (`.ris`) while automatically linking corresponding PDF files.

(Zotero 7 用の RIS 一括インポート＆PDF自動リンクプラグインです)

## Features

- **Bulk Import**: Select a folder to import all `.ris` files at once.
- **Auto-Link PDF**: Automatically attaches a PDF if it exists with the same filename in the same folder (e.g., `MyPaper.ris` imports metadata, then links `MyPaper.pdf`).
- **Smart Deduplication**: Skips processing if the specific PDF path is already linked to an existing Zotero item, allowing for safe re-runs on growing collections.
- **Privacy Focused**: All processing is local. No data is sent to the internet.
- **Detailed Report**: Saves a log of imported, skipped, and failed items to your Zotero data directory.

## Installation

1.  Go to the [Releases](https://github.com/yamaizumiminoru/zotero-ris-linker/releases) page.
2.  Download the latest `.xpi` file (e.g., `zotero-ris-linker.xpi`).
3.  Open Zotero 7.
4.  Go to **Tools** -> **Add-ons**.
5.  Click the gear icon (top right) -> **Install Add-on From File...**.
6.  Select the downloaded `.xpi` file.
7.  Restart Zotero if prompted.

## Usage

1.  **Prepare your files**: Place your `.ris` files and `.pdf` files in the same folder. Ensure they share the same basename.
    *   Example:
        *   `Research_Paper_A.ris`
        *   `Research_Paper_A.pdf`
2.  In Zotero, go to **Tools** -> **RIS Linker: Import Folder**.
3.  Select the folder containing your files.
4.  The plugin will process the files. A progress bar will show the status.
    *   You can cancel the operation at any time.
5.  Once complete, a summary popup will appear, and a detailed report will be saved to your Zotero data directory (`<ZoteroData>/RIS-Linker/reports/`).

### Related Projects

- **RIS Generator**: A tool to generate RIS files from PDFs using AI.
    - [https://github.com/yamaizumiminoru/ris-generator](https://github.com/yamaizumiminoru/ris-generator) (Placeholder)

## Known Issues

- **Plugin Disappears after Restart**: In rare cases, the plugin menu items may not appear after restarting Zotero.
    - **Workaround**: Re-installing the `.xpi` or checking your specific profile path usually resolves this. This is being investigated.

## Troubleshooting

- **PDF not linked?**: Ensure the PDF has the **exact same filename** as the `.ris` file (case-sensitive on some systems).
- **Import skipped?**: If you have imported this PDF before using this tool, it will be skipped to prevent duplicates.
- **Error messages**: Check the generated text report in the Zotero data directory for specific error details.

## Compatibility

- Tested on **Zotero 7.0.30** (Windows 11).
- Should work on macOS and Linux (Zotero 7+ required).

## License

[MIT](LICENSE)
