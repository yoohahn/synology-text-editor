/*
 * Boots the mock DSM desktop the same way DSM does: read the package's
 * ui/config, find the `type: "app"` entry, resolve its Ext class and
 * appWindow, and open that AppWindow.
 */
(function () {
  'use strict';

  function resolve(name) {
    var parts = String(name).split('.');
    var current = window;
    for (var i = 0; i < parts.length; i += 1) {
      if (current == null) return undefined;
      current = current[parts[i]];
    }
    return current;
  }

  function fail(error) {
    document.documentElement.dataset.mockShell = 'error';
    // Fail loudly in the test output (the fixture treats console.error as a failure).
    console.error('native mock shell boot failed:', error);
  }

  fetch('/webman/3rdparty/simpletexteditor/config', { cache: 'no-store' })
    .then(function (response) {
      if (!response.ok) throw new Error('config request failed: HTTP ' + response.status);
      return response.json();
    })
    .then(function (config) {
      var moduleName = null;
      var appName = null;
      var appEntry = null;

      Object.keys(config).forEach(function (key) {
        var group = config[key];
        if (!group || typeof group !== 'object') return;
        Object.keys(group).forEach(function (className) {
          var entry = group[className];
          if (entry && entry.type === 'app') {
            moduleName = key;
            appName = className;
            appEntry = entry;
          }
        });
      });

      if (!appEntry) throw new Error('config has no type="app" entry');
      if (moduleName !== 'dsm-wrapper.js') {
        throw new Error('unexpected module key in config: ' + moduleName);
      }

      var AppClass = resolve(appName);
      var WindowClass = resolve(appEntry.appWindow);
      if (typeof AppClass !== 'function') throw new Error('AppInstance class not defined: ' + appName);
      if (typeof WindowClass !== 'function') throw new Error('AppWindow class not defined: ' + appEntry.appWindow);

      var appInstance = new AppClass({});
      if (appInstance.appWindowName !== appEntry.appWindow) {
        throw new Error('AppInstance.appWindowName does not match config.appWindow');
      }

      var currentWindow = null;

      function openWindow() {
        var win = new WindowClass({ appInstance: appInstance });
        win.setTitle(appEntry.title);
        currentWindow = win;
        window.mockShell.window = win;
        return win;
      }

      window.mockShell = {
        config: config,
        appEntry: appEntry,
        appInstance: appInstance,
        window: null,
        openWindow: openWindow,
        snapshot: function () {
          var frame = currentWindow ? currentWindow.el.querySelector('iframe') : null;
          return {
            open: Boolean(currentWindow && !currentWindow.destroyed),
            title: currentWindow ? currentWindow.title : null,
            dirty: Boolean(currentWindow && currentWindow.hostDirty),
            iframeSrc: frame ? frame.getAttribute('src') : null,
          };
        },
      };

      openWindow();
      document.documentElement.dataset.mockShell = 'ready';
    })
    .catch(fail);
})();
