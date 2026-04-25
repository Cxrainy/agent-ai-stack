(function () {
  if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.__dashboardBridge__) return;

  var listeners = new Map();
  var callbackMap = new Map();
  var eventListenerMap = new Map();

  function callbackId(callback, once) {
    var id = crypto.getRandomValues(new Uint32Array(1))[0];
    var name = "_" + id;
    Object.defineProperty(window, name, {
      value: function (payload) {
        if (once) unregisterCallback(id);
        return callback && callback(payload);
      },
      writable: false,
      configurable: true,
    });
    callbackMap.set(id, name);
    return id;
  }

  function unregisterCallback(id) {
    var name = callbackMap.get(id);
    if (name) {
      try { delete window[name]; } catch (_) {}
      callbackMap.delete(id);
    }
  }

  function removeEventListener(event, eventId) {
    var item = eventListenerMap.get(eventId);
    if (!item) return;
    if (!event || item.event === event) {
      var group = listeners.get(item.event);
      if (group) group.delete(item.handler);
      eventListenerMap.delete(eventId);
    }
  }

  function unregisterListener(event, eventId) {
    removeEventListener(event, eventId);
    unregisterCallback(eventId);
  }

  function emitLocal(event, payload) {
    (listeners.get(event) || new Set()).forEach(function (handler) {
      try { handler({ id: handler.__tauriEventId, event: event, payload: payload }); } catch (e) { console.warn(e); }
    });
  }

  function handlePlugin(cmd, args) {
    args = args || {};
    if (cmd === "plugin:event|listen") {
      var event = args.event;
      var handler = window["_" + args.handler];
      if (event && handler) {
        handler.__tauriEventId = args.handler;
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(handler);
        eventListenerMap.set(args.handler, { event: event, handler: handler });
      }
      return args.handler;
    }
    if (cmd === "plugin:event|unlisten") {
      removeEventListener(args.event, args.eventId);
      unregisterCallback(args.eventId);
      return undefined;
    }
    if (cmd === "plugin:event|emit" || cmd === "plugin:event|emit_filter") {
      emitLocal(args.event, args.payload);
      return undefined;
    }
    if (cmd.startsWith("plugin:window|")) {
      if (/is_(maximized|minimized|fullscreen)/.test(cmd)) return false;
      if (/is_(focused|visible)/.test(cmd)) return true;
      return undefined;
    }
    if (cmd === "set_window_theme") return undefined;
    if (cmd === "plugin:app|version") return "web";
    if (cmd === "plugin:app|name") return "CC Switch";
    if (cmd === "plugin:app|tauri_version") return "2.8.0";
    if (cmd === "plugin:path|home_dir") return "/home/node";
    if (cmd === "plugin:path|app_config_dir" || cmd === "get_config_dir") return "/home/node/.cc-switch";
    if (cmd === "plugin:clipboard-manager|write_text") {
      try { navigator.clipboard && navigator.clipboard.writeText(args.text || ""); } catch (_) {}
      return undefined;
    }
    if (cmd === "plugin:clipboard-manager|read_text") return "";
    if (cmd.startsWith("plugin:dialog|")) return null;
    if (cmd.startsWith("plugin:fs|") || cmd.startsWith("plugin:shell|")) return undefined;
    if (cmd === "plugin:updater|check") return null;
    return "__HTTP__";
  }

  async function invoke(cmd, args) {
    var local = handlePlugin(cmd, args);
    if (local !== "__HTTP__") return local;
    var response = await fetch("/api/tauri/" + encodeURIComponent(cmd), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args == null ? {} : args),
    });
    if (!response.ok) throw new Error(await response.text());
    var text = await response.text();
    if (!text || text === "null") return undefined;
    try {
      var data = JSON.parse(text);
      if ((cmd === "get_providers" || cmd === "load_providers") && data && data.providers) return data.providers;
      return data;
    } catch (_) { return text; }
  }

  async function listen(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return function () { listeners.get(event)?.delete(handler); };
  }

  async function emit(event, payload) {
    emitLocal(event, payload);
  }

  function convertFileSrc(path) { return path || ""; }

  var internals = {
    __dashboardBridge__: true,
    invoke: invoke,
    ipc: invoke,
    transformCallback: callbackId,
    unregisterCallback: unregisterCallback,
    unregisterListener: unregisterListener,
    convertFileSrc: convertFileSrc,
    listen: listen,
    emit: emit,
    metadata: { currentWindow: { label: "main" }, windows: [{ label: "main" }] },
  };

  window.__TAURI_INTERNALS__ = internals;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: unregisterListener,
  };
  window.__TAURI__ = {
    invoke: invoke,
    transformCallback: callbackId,
    unregisterCallback: unregisterCallback,
    convertFileSrc: convertFileSrc,
    listen: listen,
    emit: emit,
    core: internals,
  };
})();
