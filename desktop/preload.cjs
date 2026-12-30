const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set(['state', 'start', 'stop', 'open-host', 'open-tv', 'copy-lan', 'copy-code', 'show-code', 'data', 'clear-data', 'remove-all-data', 'notices']);
contextBridge.exposeInMainWorld('gameLauncher', Object.freeze({
  invoke(action, payload) {
    if (!actions.has(action)) return Promise.reject(new Error('Недоступная команда.'));
    return ipcRenderer.invoke('launcher:action', action, payload);
  },
  onState(listener) {
    if (typeof listener !== 'function') return () => {};
    const callback = (_event, state) => listener(state);
    ipcRenderer.on('launcher:state', callback);
    return () => ipcRenderer.removeListener('launcher:state', callback);
  },
}));