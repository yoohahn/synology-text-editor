/*
 * Minimal ExtJS + SYNO.SDS.AppInstance/AppWindow stand-ins for the local
 * native-window test harness. They implement only the API surface used by
 * package/ui/dsm-wrapper.js so Playwright can run the real wrapper without
 * DSM's proprietary ExtJS bundle.
 */
(function () {
  'use strict';

  var idCounter = 0;
  var windowCounter = 0;

  function getPath(name) {
    var parts = String(name).split('.');
    var current = window;
    for (var i = 0; i < parts.length; i += 1) {
      if (current == null) return undefined;
      current = current[parts[i]];
    }
    return current;
  }

  function setPath(name, value) {
    var parts = String(name).split('.');
    var current = window;
    for (var i = 0; i < parts.length - 1; i += 1) {
      current[parts[i]] = current[parts[i]] || {};
      current = current[parts[i]];
    }
    current[parts[parts.length - 1]] = value;
    return value;
  }

  window.SYNO = window.SYNO || {};
  window.SYNO.SDS = window.SYNO.SDS || {};

  window.Ext = {
    ns: function (name) {
      var parts = String(name).split('.');
      var current = window;
      for (var i = 0; i < parts.length; i += 1) {
        current[parts[i]] = current[parts[i]] || {};
        current = current[parts[i]];
      }
      return current;
    },

    id: function (el, prefix) {
      idCounter += 1;
      return (prefix || 'ext-gen') + idCounter;
    },

    apply: function (target) {
      if (!target) target = {};
      for (var i = 1; i < arguments.length; i += 1) {
        var source = arguments[i];
        if (!source) continue;
        for (var key in source) {
          if (Object.prototype.hasOwnProperty.call(source, key)) target[key] = source[key];
        }
      }
      return target;
    },

    define: function (name, definition) {
      var Base = getPath(definition.extend);
      if (typeof Base !== 'function') {
        throw new Error('Ext.define: missing base class "' + definition.extend + '"');
      }

      function Ctor() {
        var args = Array.prototype.slice.call(arguments);
        if (typeof definition.constructor === 'function') definition.constructor.apply(this, args);
        else Base.apply(this, args);
      }

      Ctor.prototype = Object.create(Base.prototype);
      Ctor.prototype.constructor = Ctor;
      Ctor.prototype.callParent = function (args) {
        return Base.apply(this, args || []);
      };
      // ExtJS 3-era Ext.extend exposes the superclass prototype statically.
      Ctor.superclass = Base.prototype;
      Object.keys(definition).forEach(function (key) {
        if (key !== 'extend' && key !== 'constructor') Ctor.prototype[key] = definition[key];
      });
      setPath(name, Ctor);
      return Ctor;
    },
  };

  // Base SYNO.SDS.AppInstance: only records construction in this harness.
  window.SYNO.SDS.AppInstance = function AppInstance() {};

  // Base SYNO.SDS.AppWindow: renders a simple window with a title bar and
  // body (the wrapper supplies the iframe markup), and supports the Ext
  // event methods and close/beforeclose contract the wrapper relies on.
  window.SYNO.SDS.AppWindow = function AppWindow(config) {
    this.listeners = {};
    this.destroyed = false;
    this.title = '';
    this.windowConfig = config || {};
    this.render(this.windowConfig);
  };

  window.SYNO.SDS.AppWindow.prototype.on = function (eventName, handler, scope) {
    if (!this.listeners[eventName]) this.listeners[eventName] = [];
    this.listeners[eventName].push({ handler: handler, scope: scope });
  };

  window.SYNO.SDS.AppWindow.prototype.fireEvent = function (eventName) {
    var args = [this].concat(Array.prototype.slice.call(arguments, 1));
    var listeners = (this.listeners[eventName] || []).slice();
    var result;
    for (var i = 0; i < listeners.length; i += 1) {
      var entry = listeners[i];
      var value = entry.handler.apply(entry.scope || this, args);
      if (value === false) result = false;
    }
    return result !== false;
  };

  window.SYNO.SDS.AppWindow.prototype.render = function (config) {
    var win = this;
    windowCounter += 1;

    var section = document.createElement('section');
    section.className = 'mock-window';
    section.id = windowCounter === 1 ? 'mock-window' : 'mock-window-' + windowCounter;
    section.dataset.windowNumber = String(windowCounter);

    var bar = document.createElement('header');
    bar.className = 'mock-window-bar';
    var title = document.createElement('strong');
    title.className = 'mock-window-title';
    title.id = windowCounter === 1 ? 'mock-window-title' : 'mock-window-title-' + windowCounter;
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'mock-window-close';
    close.id = windowCounter === 1 ? 'mock-window-close' : 'mock-window-close-' + windowCounter;
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close mock DSM window');
    close.addEventListener('click', function () {
      win.close();
    });
    bar.appendChild(title);
    bar.appendChild(close);

    var body = document.createElement('div');
    body.className = 'mock-window-body';
    body.innerHTML = typeof config.html === 'string' ? config.html : '';
    section.appendChild(bar);
    section.appendChild(body);
    document.getElementById('mock-windows').appendChild(section);

    this.el = section;
    this.titleEl = title;
    this.titleId = title.id;
    this.bodyEl = body;
  };

  window.SYNO.SDS.AppWindow.prototype.setTitle = function (value) {
    this.title = String(value == null ? '' : value);
    if (this.titleEl) this.titleEl.textContent = this.title;
    return this;
  };

  window.SYNO.SDS.AppWindow.prototype.close = function () {
    if (this.destroyed) return false;
    if (this.fireEvent('beforeclose') === false) return false;
    this.fireEvent('close');
    this.destroyed = true;
    this.fireEvent('destroy');
    if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
    return true;
  };
})();
