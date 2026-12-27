const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = ['ready', 'say', 'stop', 'talk', 'quiet', 'approve', 'photo', 'settings', 'solid', 'drag', 'state', 'save', 'install-voice', 'enrol', 'forget-voice', 'google', 'forget-skill', 'forget-fact', 'touch', 'seats', 'music', 'quit', 'uninstall', 'processes', 'usage', 'local-models', 'teach-name', 'forget-name'];

contextBridge.exposeInMainWorld('deskcom', {
  call: (channel, ...args) => (CHANNELS.includes(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error('Unknown call'))),
  onStage: (listener) => ipcRenderer.on('stage', (_event, message) => listener(message)),
  onNews: (listener) => ipcRenderer.on('news', (_event, message) => listener(message)),
});

// The sound line to the voice process goes straight to the page.
ipcRenderer.on('voice-port', (event) => window.postMessage('voice-port', location.origin, event.ports));
