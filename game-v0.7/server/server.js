/* 独立中继服务器 CLI：node server/server.js [port] [bind]
   供没有开游戏主机的玩家单独架服务器；游戏内“开房”走 Electron 主进程内置同一模块。 */
'use strict';
const { createRelay } = require('./relay');
const port = parseInt(process.argv[2], 10) || 44595;
const bind = process.argv[3] || '::';
const relay = createRelay(function (s) { console.log('[MC龙之崛起] ' + s); });

relay.start(port, bind).then(function (r) {
  console.log('\nMC龙之崛起 联机中继已开启。把下面任一地址告诉好友（在游戏“联机→加入”里填 IP 与端口）：\n');
  r.urls.forEach(function (u) { console.log('  ' + u); });
  console.log('\n本机端口: ' + r.port + '，绑定: ' + r.bind + '。按 Ctrl+C 关闭。\n');
}).catch(function (err) {
  console.error('启动失败: ' + err.message);
  process.exit(1);
});

process.on('SIGINT', function () { relay.stop().then(function () { process.exit(0); }); });
