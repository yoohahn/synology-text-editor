/*
 * Native DSM desktop wrapper for TextEditor.
 *
 * A plain `.url` registration is opened by DSM in a separate browser tab or
 * pop-up (and DSM 7.2 dropped support for iframe `legacy` apps). Registering
 * an ExtJS AppInstance + AppWindow instead gives the app a real DSM desktop
 * window with the usual drag, resize, minimize, maximize and close controls.
 * The window hosts the existing standalone page in an iframe and forwards
 * close requests so unsaved edits are guarded before the window disappears.
 */
(function () {
  var APP_TITLE = 'TextEditor';
  var APP_URL = '/webman/3rdparty/simpletexteditor/index.html';
  var MESSAGE_PREFIX = 'simpletexteditor:';

  Ext.ns('SYNO.SDS.SimpleTextEditor');

  Ext.define('SYNO.SDS.SimpleTextEditor.AppInstance', {
    extend: 'SYNO.SDS.AppInstance',
    appWindowName: 'SYNO.SDS.SimpleTextEditor.AppWindow',

    constructor: function () {
      // DSM's ExtJS 3.4 shim implements callParent via Function.caller,
      // which returns null for strict-mode functions. Call the superclass
      // constructor explicitly instead (the classic ExtJS 3 pattern).
      SYNO.SDS.SimpleTextEditor.AppInstance.superclass.constructor.apply(this, arguments);
    }
  });

  Ext.define('SYNO.SDS.SimpleTextEditor.AppWindow', {
    extend: 'SYNO.SDS.AppWindow',

    constructor: function (config) {
      var self = this;
      var frameId = Ext.id(null, 'simpletexteditor-frame-');
      var frameUrl = APP_URL + '?_ts=' + new Date().getTime();

      self.frameId = frameId;
      self.hostDirty = false;
      self.allowClose = false;

      self.onHostMessage = function (event) {
        if (event.origin !== window.location.origin) return;
        var frame = document.getElementById(self.frameId);
        if (!frame || event.source !== frame.contentWindow) return;
        var data = event.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === MESSAGE_PREFIX + 'state') {
          self.hostDirty = Boolean(data.dirty);
          if (typeof data.title === 'string' && data.title && typeof self.setTitle === 'function') {
            self.setTitle(data.title);
          }
        } else if (data.type === MESSAGE_PREFIX + 'close-confirmed') {
          self.allowClose = true;
          self.close();
        }
      };

      config = Ext.apply(
        {
          resizable: true,
          maximizable: true,
          minimizable: true,
          width: 1280,
          height: 820,
          minWidth: 760,
          minHeight: 520,
          layout: 'fit',
          border: false,
          showHelp: false,
          html:
            '<iframe id="' +
            frameId +
            '" title="' +
            APP_TITLE +
            '" src="' +
            frameUrl +
            '" frameborder="0" style="display:block;width:100%;height:100%;border:0;"></iframe>'
        },
        config
      );

      SYNO.SDS.SimpleTextEditor.AppWindow.superclass.constructor.call(this, config);

      // Returning false from beforeclose keeps the DSM window (and its iframe)
      // open. The app then shows its own Save / Discard / Cancel dialog and
      // answers with `close-confirmed`, which closes the window for real.
      self.on('beforeclose', function () {
        if (self.allowClose || !self.hostDirty) return true;
        self.postToApp({ type: MESSAGE_PREFIX + 'request-close' });
        return false;
      });

      // If the whole DSM browser tab is closed or reloaded while the editor is
      // dirty, let the browser ask before unloading the host page as well.
      self.onHostBeforeUnload = function (event) {
        if (self.allowClose || !self.hostDirty) return undefined;
        event.preventDefault();
        event.returnValue = '';
        return '';
      };

      self.on('destroy', function () {
        window.removeEventListener('message', self.onHostMessage, false);
        window.removeEventListener('beforeunload', self.onHostBeforeUnload, false);
        self.teardownClickToFront();
      });

      window.addEventListener('message', self.onHostMessage, false);
      window.addEventListener('beforeunload', self.onHostBeforeUnload, false);

      // A click inside an iframe never reaches DSM's window-activation
      // handler. Make the iframe click-through while the window is inactive
      // so clicking it raises the DSM window first (same workaround used by
      // other DSM 7 native AppWindow packages).
      if (self.rendered) {
        self.setupClickToFront();
      } else {
        self.on('afterrender', self.setupClickToFront, self, { single: true });
        // The mock/older hosts may render synchronously inside callParent
        // without setting `rendered`; setup is idempotent.
        self.setupClickToFront();
      }
    },

    postToApp: function (message) {
      var frame = document.getElementById(this.frameId);
      if (frame && frame.contentWindow) {
        frame.contentWindow.postMessage(message, window.location.origin);
      }
    },

    setupClickToFront: function () {
      if (this.frameDom) return;
      var frame = document.getElementById(this.frameId);
      if (!frame) return;

      var self = this;
      var winEl = self.el && self.el.dom ? self.el.dom : self.el;
      self.frameDom = frame;
      self.setFrameActive = function (active) {
        if (self.frameDom) self.frameDom.style.pointerEvents = active ? '' : 'none';
      };

      self.on('activate', function () {
        self.setFrameActive(true);
      });
      self.on('deactivate', function () {
        self.setFrameActive(false);
      });
      if (winEl && winEl.addEventListener) {
        winEl.addEventListener(
          'mousedown',
          function () {
            self.setFrameActive(true);
          },
          false
        );
      }

      self.onDocMouseDown = function (event) {
        if (winEl && event.target && !winEl.contains(event.target)) {
          self.setFrameActive(false);
        }
      };
      document.addEventListener('mousedown', self.onDocMouseDown, true);
    },

    teardownClickToFront: function () {
      if (this.onDocMouseDown) {
        document.removeEventListener('mousedown', this.onDocMouseDown, true);
        this.onDocMouseDown = null;
      }
      if (this.frameDom && this.frameDom.style) {
        this.frameDom.style.pointerEvents = '';
      }
      this.frameDom = null;
    }
  });
})();
