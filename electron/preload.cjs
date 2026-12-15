const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('pinToolDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
});
