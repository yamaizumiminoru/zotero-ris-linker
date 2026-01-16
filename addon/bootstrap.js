var chromeHandle;

function install(data, reason) { }

async function startup({ id, version, resourceURI, rootURI }, reason) {
  Zotero.debug('[RIS-Linker] startup begin');
  Zotero.debug('[RIS-Linker] rootURI: ' + rootURI);

  try {
    var aomStartup = Components.classes[
      "@mozilla.org/addons/addon-manager-startup;1"
    ].getService(Components.interfaces.amIAddonManagerStartup);

    var manifestURI = Services.io.newURI(rootURI + "manifest.json");
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "zotero-ris-linker", rootURI + "content/"],
    ]);

    // Setup context
    const ctx = { rootURI };
    ctx._globalThis = ctx;
    ctx.Zotero = Zotero;
    ctx.Services = Services;
    ctx.Components = Components;

    // Load from root (Proven Working Strategy)
    let loadURI = rootURI + "zoteroRISLinker.js";
    loadURI = loadURI.replace(/([^:]\/)\/\//g, "$1/");

    Zotero.debug('[RIS-Linker] Loading script from: ' + loadURI);

    try {
      Services.scriptloader.loadSubScript(loadURI, ctx);
      Zotero.debug('[RIS-Linker] Script loaded successfully');
    } catch (e) {
      Zotero.debug('[RIS-Linker] Failed to load script: ' + e);
      // If this fails, the menu won't work, but we are removing the debug menu now.
    }

    await Zotero.uiReadyPromise;

    // Standard hook
    if (Zotero.ZoteroRISLinker && Zotero.ZoteroRISLinker.hooks) {
      await Zotero.ZoteroRISLinker.hooks.onStartup();
    }

    Zotero.debug('[RIS-Linker] startup done');
  } catch (e) {
    Zotero.debug(`[RIS-Linker] Startup Error: ${e}\n${e.stack}`);
  }
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) return;

  try {
    if (Zotero.ZoteroRISLinker && Zotero.ZoteroRISLinker.hooks) {
      await Zotero.ZoteroRISLinker.hooks.onShutdown();
    }

    if (chromeHandle) {
      chromeHandle.destruct();
      chromeHandle = null;
    }
  } catch (e) {
    Zotero.debug('[RIS-Linker] Shutdown Error: ' + e);
  }
}

function uninstall(data, reason) { }
