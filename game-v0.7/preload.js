/* 安全桥接：向渲染进程暴露桌面向能力 */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mcDesktop', {
  isElectron: true,
  hostStart: (port, bind) => ipcRenderer.invoke('host:start', port, bind),
  hostStop: () => ipcRenderer.invoke('host:stop'),
  hostStatus: () => ipcRenderer.invoke('host:status'),
  platform: () => ipcRenderer.invoke('sys:platform'),
  onMenuAbout: (cb) => ipcRenderer.on('menu:about', () => cb()),
  onMenuOpen: (cb) => ipcRenderer.on('menu:open', () => cb()),
  onMenuPause: (cb) => ipcRenderer.on('menu:pause', () => cb()),
  onMenuOTA: (cb) => ipcRenderer.on('menu:ota', () => cb()),
  otaCheck: () => ipcRenderer.invoke('ota:check'),
  otaDownload: (url, name) => ipcRenderer.invoke('ota:download', url, name),
  // v0.7：检测并打开本机 Minecraft（Java 版 / 基岩版，按版本选择启动）
  mcDetect: () => ipcRenderer.invoke('mc:detect'),
  mcLaunch: (req) => ipcRenderer.invoke('mc:launch', req),
  mcOpenFolder: (which) => ipcRenderer.invoke('mc:open-folder', which),
  mcOpenSite: () => ipcRenderer.invoke('mc:open-site'),
  onMenuMc: (cb) => ipcRenderer.on('menu:mc', () => cb()),
  onMcProgress: (cb) => ipcRenderer.on('mc:progress', (e, p) => cb(p))
});
