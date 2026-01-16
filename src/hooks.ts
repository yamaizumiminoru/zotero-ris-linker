import { createZToolkit } from "./utils/ztoolkit";

// -- Interfaces --
interface ImportSummary {
  total: number;
  processed: number;
  imported: number;
  skippedDuplicate: number;
  failed: number;
  failedFiles: { name: string; reason: string }[];
  pdfLinked: number;
  pdfMissing: number;
  pdfLinkFailed: { name: string; reason: string }[];
  cancelled: boolean;
  startTime: number;
  endTime: number;
  reportPath: string; // New field
}

interface RunContext {
  isRunning: boolean;
  abortRequested: boolean;
  summary: ImportSummary;
  progressWin: any;
  processedPdfPaths: Set<string>;
}

// -- Global State --
let currentRun: RunContext | null = null;

// -- Startup --
async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);
  Zotero.debug("[RIS-Linker] Plugin loaded");
  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  addon.data.ztoolkit = createZToolkit();
  ztoolkit.Menu.register("menuTools", {
    tag: "menuitem",
    id: "ris-linker-import-command",
    label: "RIS Linker: Import Folder",
    oncommand: "Zotero.ZoteroRISLinker.hooks.onImportCommand()",
  });
  ztoolkit.Menu.register("menuTools", {
    tag: "menuitem",
    id: "ris-linker-stop-command",
    label: "RIS Linker: Stop Import",
    oncommand: "Zotero.ZoteroRISLinker.hooks.onStopCommand()",
  });
  ztoolkit.Menu.register("menuTools", {
    tag: "menuitem",
    id: "ris-linker-force-import-command",
    label: "RIS Linker: Force Re-import Folder",
    oncommand: "Zotero.ZoteroRISLinker.hooks.onForceImportCommand()",
  });
  ztoolkit.Menu.register("menuTools", {
    tag: "menuitem",
    id: "ris-linker-clear-cache-command",
    label: "RIS Linker: Clear Cache",
    oncommand: "Zotero.ZoteroRISLinker.hooks.onClearCacheCommand()",
  });
}

async function onMainWindowUnload(win: Window): Promise<void> {
  ztoolkit.unregisterAll();
}

function onShutdown(): void {
  ztoolkit.unregisterAll();
  addon.data.alive = false;
  // @ts-expect-error
  delete Zotero[addon.data.config.addonInstance];
}

// -- Handlers --
async function onImportCommand() { await runStart(false); }
async function onForceImportCommand() { await runStart(true); }
function onStopCommand() {
  if (currentRun && currentRun.isRunning) {
    currentRun.abortRequested = true;
    if (currentRun.progressWin) currentRun.progressWin.changeHeadline("Stopping...");
  }
}
async function onClearCacheCommand() {
  const prefKey = "extensions.zotero.rislinker.importedCache";
  Zotero.Prefs.set(prefKey, "{}");
  // @ts-ignore
  Services.prompt.alert(null as any, "RIS Linker", "Cache cleared.");
}

// -- Run Logic --
async function runStart(force: boolean) {
  if (currentRun && currentRun.isRunning) {
    // @ts-ignore
    Services.prompt.alert(null as any, "RIS Linker", "Import is already running.");
    return;
  }
  const win = Zotero.getMainWindow();
  const Cc = Components.classes;
  const Ci = Components.interfaces;
  // @ts-ignore
  const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  fp.init(win, force ? "Select RIS Folder (Force Re-import)" : "Select RIS Folder", Ci.nsIFilePicker.modeGetFolder);

  try {
    const result = await new Promise<number>((resolve) => {
      fp.open({ done: (res: number) => resolve(res) });
    });
    if (result === Ci.nsIFilePicker.returnOK && fp.file) {
      await startProcessing(fp.file.path, force);
    }
  } catch (e) {
    Zotero.debug(`[RIS-Linker] FilePicker error: ${e}`);
    // @ts-ignore
    Services.prompt.alert(null as any, "RIS Linker Error", String(e));
  }
}

async function startProcessing(dirPath: string, force: boolean) {
  // @ts-ignore
  const pw = new Zotero.ProgressWindow();
  pw.changeHeadline("Initializing Import...");
  pw.show();

  currentRun = {
    isRunning: true,
    abortRequested: false,
    progressWin: pw,
    summary: {
      total: 0, processed: 0, imported: 0, skippedDuplicate: 0, failed: 0,
      failedFiles: [], pdfLinked: 0, pdfMissing: 0, pdfLinkFailed: [],
      cancelled: false, startTime: Date.now(), endTime: 0, reportPath: ""
    },
    processedPdfPaths: new Set()
  };

  try {
    await processDirectory(dirPath, force, currentRun);
  } catch (e) {
    Zotero.debug(`[RIS-Linker] Critical Error: ${e}`);
    currentRun.summary.failed++;
    currentRun.summary.failedFiles.push({ name: "CRITICAL", reason: String(e) });
  } finally {
    currentRun.isRunning = false;
    currentRun.summary.endTime = Date.now();
    await finalizeRun(currentRun);
    currentRun = null;
  }
}

async function processDirectory(dirPath: string, force: boolean, ctx: RunContext) {
  Zotero.debug(`[RIS-Linker] Scanning... Force=${force}`);
  ctx.progressWin.changeHeadline("Scanning files...");

  const collection = getTargetCollection();
  // We keep the cache for speed/legacy but PDF check is primary now.
  const cache = getImportCache();

  let children: string[] = [];
  try {
    children = await IOUtils.getChildren(dirPath);
  } catch (e) {
    throw new Error(`Failed to read directory: ${dirPath}`);
  }

  const risFiles = children.filter(path => path.endsWith(".ris") || path.endsWith(".RIS"));
  ctx.summary.total = risFiles.length;
  Zotero.debug(`[RIS-Linker] Detected RIS files: ${ctx.summary.total}`);

  // @ts-ignore
  const itemProgress = new ctx.progressWin.ItemProgress(
    "chrome://zotero/skin/tick.png", `Processing...`
  );

  // User Options: Dedup (Default OFF)
  const OPTION_DEDUP_DOI = false;
  const OPTION_DEDUP_TITLE = false;

  for (let i = 0; i < risFiles.length; i++) {
    const risPath = risFiles[i];
    const basename = PathUtils.filename(risPath).slice(0, -4);

    if (ctx.abortRequested) {
      ctx.summary.cancelled = true;
      itemProgress.setText("Cancelled.");
      break;
    }

    const percent = Math.round(((i + 1) / ctx.summary.total) * 100);
    itemProgress.setProgress(percent);
    itemProgress.setText(`Processing ${i + 1}/${ctx.summary.total}: ${basename}`);

    if (i % 20 === 0) await new Promise(r => setTimeout(r, 0));
    ctx.summary.processed++;

    try {
      let targetItem: Zotero.Item | null = null;
      let isNewImport = false;
      let targetPdf: string | null = null;

      // E. Strict Validation & Content Read
      const content = await IOUtils.readUTF8(risPath);
      if (!/^\s*TY\s*-\s*\w+/m.test(content) || !/^\s*ER\s*-\s*$/m.test(content)) {
        ctx.summary.failed++;
        ctx.summary.failedFiles.push({ name: basename, reason: "Malformed RIS (Missing TY/ER)" });
        // Zotero.debug(`[RIS-Linker] Malformed RIS: ${basename}`);
        continue;
      }

      // F. Pre-calculate PDF Path for Dedup
      const pdfPath = PathUtils.join(dirPath, basename + ".pdf");
      const pdfUpper = PathUtils.join(dirPath, basename + ".PDF");
      targetPdf = (await IOUtils.exists(pdfPath)) ? pdfPath :
        (await IOUtils.exists(pdfUpper)) ? pdfUpper : null;

      // 1. Run-Level Dedup (PDF) - Strictly skip if we've seen this PDF in this run
      if (targetPdf && ctx.processedPdfPaths.has(targetPdf)) {
        ctx.summary.skippedDuplicate++;
        Zotero.debug(`[RIS-Linker] Skip (Run Duplicate): ${basename}`);
        continue;
      }

      // 2. Library-Level Dedup (PDF) - Check if attached file exists in library
      if (!targetItem && !force && targetPdf) {
        const existingItemID = await findItemByAttachmentPath(targetPdf);
        if (existingItemID) {
          const existingItem = await Zotero.Items.getAsync(existingItemID);
          // Ensure item still exists and isn't deleted
          if (existingItem && !existingItem.deleted) {
            targetItem = existingItem;
            ctx.summary.skippedDuplicate++;
            Zotero.debug(`[RIS-Linker] Skip (Library Duplicate PDF): ${basename}`);
          }
        }
      }

      // A. Cache Check (Fallback / Speed)
      if (!targetItem && !force && cache[risPath]) {
        const cachedID = cache[risPath];
        const exists = await Zotero.Items.getAsync(cachedID);
        if (exists && !exists.deleted) {
          targetItem = exists;
          ctx.summary.skippedDuplicate++;
        }
      }

      // B. Robust Deduplication (DOI -> Normalized Title) - OPTIONAL
      if (!targetItem && !force) {
        try {
          // 1. Check DOI
          if (OPTION_DEDUP_DOI) {
            const doi = extractDOIFromRIS(content);
            if (doi) {
              const existingID = await findItemByDOI(doi, collection);
              if (existingID) {
                const existingItem = await Zotero.Items.getAsync(existingID);
                if (existingItem) {
                  targetItem = existingItem;
                  ctx.summary.skippedDuplicate++;
                  cache[risPath] = existingItem.id;
                  Zotero.debug(`[RIS-Linker] Dedup (DOI): ${doi}`);
                }
              }
            }
          }

          // 2. Check Title (Normalized)
          if (!targetItem && OPTION_DEDUP_TITLE) {
            const title = extractTitleFromRIS(content);
            if (title) {
              const existingID = await findItemByNormalizedTitle(title, collection);
              if (existingID) {
                const existingItem = await Zotero.Items.getAsync(existingID);
                if (existingItem) {
                  targetItem = existingItem;
                  ctx.summary.skippedDuplicate++;
                  cache[risPath] = existingItem.id;
                  Zotero.debug(`[RIS-Linker] Dedup (Title): ${title}`);
                }
              }
            }
          }
        } catch (err) {
          Zotero.debug(`[RIS-Linker] Dedup Error: ${err}`);
        }
      }

      // C. Import
      if (!targetItem) {
        targetItem = await importRISContent(content, collection);
        if (targetItem) {
          isNewImport = true;
          ctx.summary.imported++;
          cache[risPath] = targetItem.id;
        } else {
          ctx.summary.failed++;
          ctx.summary.failedFiles.push({ name: basename, reason: "Import returned null" });
          continue;
        }
      }

      // D. Link PDF
      if (targetItem && targetPdf) {
        // Track PDF as processed in this run
        ctx.processedPdfPaths.add(targetPdf);

        const stat = await IOUtils.stat(targetPdf);
        if (stat.type === 'directory') {
          ctx.summary.pdfLinkFailed.push({ name: basename, reason: "PDF Path is Directory" });
        } else {
          const fname = PathUtils.filename(targetPdf);
          try {
            if (isNewImport || !(await itemHasAttachment(targetItem, fname))) {
              await attachPDF(targetItem, targetPdf);
              ctx.summary.pdfLinked++;
            }
          } catch (pdfErr) {
            ctx.summary.pdfLinkFailed.push({ name: basename, reason: String(pdfErr) });
            Zotero.debug(`[RIS-Linker] PDF Link Error: ${basename} - ${pdfErr}`);
          }
        }
      } else if (targetItem && !targetPdf) {
        ctx.summary.pdfMissing++;
      }

    } catch (fErr) {
      ctx.summary.failed++;
      ctx.summary.failedFiles.push({ name: basename, reason: String(fErr) });
      Zotero.debug(`[RIS-Linker] File Error (${basename}): ${fErr}`);
    }
  }
  saveImportCache(cache);
}

// -- Reporting --
async function finalizeRun(ctx: RunContext) {
  const s = ctx.summary;
  const elapsed = ((s.endTime - s.startTime) / 1000).toFixed(1);

  // Save Report to Zotero Data Directory
  const reportsDir = PathUtils.join(Zotero.DataDirectory.dir, "RIS-Linker", "reports");
  await IOUtils.makeDirectory(reportsDir, { ignoreExisting: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `report_${timestamp}.txt`;
  const reportPath = PathUtils.join(reportsDir, filename);
  s.reportPath = reportPath;

  await writeReportFile(reportPath, s, elapsed);

  // Alert
  const title = s.cancelled ? "RIS Linker: Cancelled" : "RIS Linker: Complete";
  const msg =
    `Processed: ${s.processed}/${s.total}\n` +
    `Imported: ${s.imported}\n` +
    `Skipped (Dup): ${s.skippedDuplicate}\n` +
    `Failed: ${s.failed}\n` +
    `PDF Linked: ${s.pdfLinked}\n` +
    `Time: ${elapsed}s` +
    (s.cancelled ? "\n(Incomplete)" : "") +
    `\n\nReport saved to:\n${filename}`;

  // @ts-ignore
  Services.prompt.alert(null as any, title, msg);

  // Progress Close
  if (ctx.progressWin) {
    // @ts-ignore
    new ctx.progressWin.ItemProgress(
      s.cancelled ? "chrome://zotero/skin/cross.png" : "chrome://zotero/skin/tick.png",
      title
    );
    ctx.progressWin.startCloseTimer(5000);
  }
}

async function writeReportFile(path: string, s: ImportSummary, elapsed: string) {
  const lines = [
    "Zotero RIS Linker Report",
    "========================",
    `Date: ${new Date().toLocaleString()}`,
    `Status: ${s.cancelled ? "CANCELLED" : "COMPLETED"}`,
    `Elapsed: ${elapsed}s`,
    "",
    "Statistics",
    "----------",
    `Total found: ${s.total}`,
    `Processed: ${s.processed}`,
    `Imported: ${s.imported}`,
    `Skipped (Duplicate): ${s.skippedDuplicate}`,
    `Failed: ${s.failed}`,
    `PDF Linked: ${s.pdfLinked}`,
    `PDF Missing: ${s.pdfMissing}`,
    `PDF Link Failed: ${s.pdfLinkFailed.length}`,
    "",
    "Failures (Files)",
    "----------------",
  ];
  if (s.failedFiles.length === 0) lines.push("(None)");
  else s.failedFiles.forEach(f => lines.push(`[Import Failed] ${f.name} : ${f.reason}`));

  lines.push("", "PDF Linking Errors", "------------------");
  if (s.pdfLinkFailed.length === 0) lines.push("(None)");
  else s.pdfLinkFailed.forEach(f => lines.push(`[PDF Warning] ${f.name} : ${f.reason}`));

  const encoder = new TextEncoder();
  await IOUtils.write(path, encoder.encode(lines.join("\n")));
  Zotero.debug(`[RIS-Linker] Report written: ${path}`);
}

// -- Helpers --
function getImportCache(): Record<string, string | number> {
  try {
    const json = Zotero.Prefs.get("extensions.zotero.rislinker.importedCache");
    return (json && typeof json === 'string') ? JSON.parse(json) : {};
  } catch { return {}; }
}
function saveImportCache(cache: Record<string, string | number>) {
  Zotero.Prefs.set("extensions.zotero.rislinker.importedCache", JSON.stringify(cache));
}

function getTargetCollection(): Zotero.Collection | undefined {
  const win = Zotero.getMainWindow();
  // @ts-ignore
  return win.ZoteroPane?.getSelectedCollection();
}

// -- Text Utils --
function normalizeString(str: string): string {
  return str.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function extractDOIFromRIS(content: string): string | null {
  const match = content.match(/^DO\s+-\s+(.+)$/m);
  return match ? match[1].trim() : null;
}

function extractTitleFromRIS(content: string): string | null {
  const match = content.match(/^T[I1]\s+-\s+(.+)$/m);
  return match ? match[1].trim() : null;
}

// -- Find Logic --
async function findItemByDOI(doi: string, collection: Zotero.Collection | undefined): Promise<number | null> {
  const s = new Zotero.Search();
  // @ts-ignore
  s.libraryID = Zotero.Libraries.userLibraryID;
  s.addCondition('DOI', 'is', doi); // DOI check
  if (collection) s.addCondition('collectionID', 'is', collection.id);
  const ids = await s.search();
  return ids.length > 0 ? ids[0] : null;
}

async function findItemByNormalizedTitle(risTitle: string, collection: Zotero.Collection | undefined): Promise<number | null> {
  const s = new Zotero.Search();
  // @ts-ignore
  s.libraryID = Zotero.Libraries.userLibraryID;

  // Optimization: Search for the first 32 chars loosely to limit candidates
  // Zotero search 'contains' is case-insensitive
  const shortTitle = risTitle.substring(0, 32).replace(/[^\w\s]/g, ""); // Strip symbols for safer search? 
  // Actually, stick to simple contains for the raw title chunk
  s.addCondition('title', 'contains', risTitle.substring(0, 32));

  if (collection) s.addCondition('collectionID', 'is', collection.id);

  const ids = await s.search();
  if (ids.length === 0) return null;

  // Filter in memory with robust normalization
  const normalizedTarget = normalizeString(risTitle);

  for (const id of ids) {
    const item = await Zotero.Items.getAsync(id);
    if (item && !item.deleted) {
      const itemTitle = item.getField('title');
      if (normalizeString(itemTitle) === normalizedTarget) {
        return item.id;
      }
    }
  }
  return null;
}

async function itemHasAttachment(item: Zotero.Item, filename: string): Promise<boolean> {
  const ids = item.getAttachments();
  for (const id of ids) {
    const att = await Zotero.Items.getAsync(id);
    if (att && att.getField('title') === filename) return true;
  }
  return false;
}

async function importRISContent(content: string, collection: Zotero.Collection | undefined): Promise<Zotero.Item | null> {
  try {
    // @ts-ignore
    var t = new Zotero.Translate.Import();
    t.setString(content);
    t.setTranslator("32d59d2d-b65a-4da4-b0a3-bdd3cfb979e7");
    const items = await t.translate({ libraryID: Zotero.Libraries.userLibraryID });

    if (collection && items.length > 0) {
      // @ts-ignore
      for (const i of items) collection.addItem(i.id);
      // @ts-ignore
      await collection.saveTx();
    }
    const regular = items.filter((i: Zotero.Item) => i.isRegularItem());
    return regular.length > 0 ? regular[0] : null;
  } catch { return null; }
}

async function attachPDF(item: Zotero.Item, path: string) {
  await Zotero.Attachments.linkFromFile({
    file: path, parentItemID: item.id, contentType: 'application/pdf'
  });
  Zotero.debug(`[RIS-Linker] Linked PDF: ${item.getField('title')}`);
}

/** 
 * Find parent ItemID by looking up absolute attachment path in Zotero DB.
 * Returns null if not found.
 */
async function findItemByAttachmentPath(absPath: string): Promise<number | null> {
  try {
    const sql = "SELECT parentItemID FROM itemAttachments WHERE path=?";
    const rows = await Zotero.DB.valueQueryAsync(sql, [absPath]);
    if (rows) {
      return parseInt(rows as unknown as string);
    }
  } catch (e) {
    Zotero.debug(`[RIS-Linker] DB Lookup Error: ${e}`);
  }
  return null;
}

export default {
  onStartup, onShutdown, onMainWindowLoad, onMainWindowUnload,
  onImportCommand, onForceImportCommand, onStopCommand, onClearCacheCommand
};
